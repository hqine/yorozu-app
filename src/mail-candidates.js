import { extractArrangement } from "./arrangement-fields.js";
import { partsOf, mailText } from "./import-mail.js";
import { gmail, gmailReady, gmailToken } from "./mail.js";
import { bodyOf, InputError, json, settings } from "./shared.js";

export const pendingPdf = `status='ready' AND EXISTS (
  SELECT 1 FROM json_each(issues) WHERE json_extract(value,'$.kind')='pdfPending'
) AND NOT EXISTS (SELECT 1 FROM jobs WHERE source_message_id=mail_candidates.message_id)`;

const pdfLimit = 256 * 1024;

function header(message,name) {
  return message.payload?.headers?.find((item) => item.name.toLowerCase() === name)?.value ?? "";
}

async function fetchJson(token,path) {
  const response = await gmail(token,path);
  if (!response.ok) throw new Error("Gmail request failed");
  return response.json();
}

async function enqueue(env,token,sender,subject,now) {
  const config = await settings(env,"intake_cursor");
  const saved = config.intake_cursor ? JSON.parse(config.intake_cursor) : {};
  const signature = JSON.stringify([sender,subject]);
  // Start at enablement, then use stable, paginated time windows with an overlap.
  const cursor = saved.signature === signature ? saved : {signature,after:now-300};
  const before = cursor.before ?? now;
  const q = `from:${sender} subject:"${subject}" after:${Math.max(0,cursor.after-60)} before:${before+1}`;
  const params = new URLSearchParams({ q, maxResults:"20" });
  if (cursor.page) params.set("pageToken",cursor.page);
  let result;
  try { result = await fetchJson(token,"messages?" + params); }
  catch (error) {
    if (!cursor.page) throw error;
    // If Gmail invalidates a page token, re-scan the same window on the next tick.
    await env.DB.prepare("UPDATE settings SET value=? WHERE key='intake_cursor'")
      .bind(JSON.stringify({signature,after:cursor.after,before})).run();
    throw error;
  }
  const db = env.DB;
  const statements = (result.messages ?? []).filter(({id}) => /^[A-Za-z0-9_-]{1,120}$/.test(id))
    .map(({id}) => db.prepare("INSERT OR IGNORE INTO mail_candidates(message_id,status) VALUES(?,'pending')").bind(id));
  const next = result.nextPageToken ? {signature,after:cursor.after,before,page:result.nextPageToken} : {signature,after:before};
  statements.push(db.prepare("INSERT INTO settings VALUES('intake_cursor',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(JSON.stringify(next)));
  await db.batch(statements);
}

export async function pollArrangements(env, now = Math.floor(Date.now()/1000), extractPdf) {
  const sender = env.ARRANGEMENT_MAIL_FROM?.trim().toLowerCase();
  const subject = env.ARRANGEMENT_MAIL_SUBJECT?.trim();
  if (!gmailReady(env,"READ") || !sender || !/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(sender) ||
      !subject || subject.length > 100 || /["\\\r\n]/.test(subject)) return;
  const db = env.DB;
  await db.prepare("UPDATE mail_candidates SET status='failed',issues=json_insert(issues,'$[#]',json(?)) WHERE status='processing' AND attempted_at<?")
    .bind(JSON.stringify({kind:"interrupted"}),now-240).run();
  const token = await gmailToken(env,"READ");
  await enqueue(env,token,sender,subject,now);
  const pending = await db.prepare(`UPDATE mail_candidates SET status='processing',attempted_at=?
    WHERE message_id=(SELECT c.message_id FROM mail_candidates c WHERE c.status='pending'
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE source_message_id=c.message_id) ORDER BY c.rowid LIMIT 1)
    AND status='pending' RETURNING message_id`).bind(now).first();
  if (!pending) return;
  const id = pending.message_id;
  try {
    const message = await fetchJson(token,"messages/" + encodeURIComponent(id));
    const title = header(message,"subject");
    const from = header(message,"from").trim();
    const mailbox = (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
    if (mailbox !== sender || !title.includes(subject)) {
      await db.prepare("UPDATE mail_candidates SET status='ignored' WHERE message_id=?").bind(id).run();
      return;
    }
    await db.prepare("UPDATE mail_candidates SET subject=?,received_at=? WHERE message_id=?")
      .bind(title.slice(0,500),Number(message.internalDate) || null,id).run();
    const parts = partsOf(message.payload);
    const sources = [{label:"件名",text:title},{label:"本文",text:mailText(parts)}];
    const issues = [];
    const pdfs = parts.filter((part) => part.mimeType?.toLowerCase() === "application/pdf" || /\.pdf$/i.test(part.filename ?? ""));
    if (!pdfs.length) issues.push({kind:"noPdf"});
    const base = extractArrangement(sources);
    await db.prepare("UPDATE mail_candidates SET fields=?,issues=? WHERE message_id=?")
      .bind(JSON.stringify(base.fields),JSON.stringify(base.issues),id).run();
    for (const [index,pdf] of pdfs.entries()) {
      if (!extractPdf) {
        issues.push({kind:"pdfPending"});
        break;
      }
      const source = `PDF ${index+1} ${pdf.filename ?? ""}`.slice(0,180);
      if (index > 0 || !(pdf.body?.size > 0 && pdf.body.size <= pdfLimit)) {
        issues.push({kind:"limited",source});
        continue;
      }
      try {
        const {data} = pdf.body.attachmentId ? await fetchJson(token,`messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`) : pdf.body;
        const text = await extractPdf(data);
        if (!text) issues.push({kind:"noText",source});
        else sources.push({label:source,text:text.slice(0,40000)});
      } catch {
        issues.push({kind:"pdfFailure",source});
      }
    }
    const result = extractArrangement(sources);
    await db.prepare("UPDATE mail_candidates SET status='ready',fields=?,issues=? WHERE message_id=? AND status='processing'")
      .bind(JSON.stringify(result.fields),JSON.stringify([...issues,...result.issues]),id).run();
  } catch {
    await db.prepare("UPDATE mail_candidates SET status='failed',issues=? WHERE message_id=? AND status='processing'")
      .bind(JSON.stringify([{kind:"mailFailure"}]),id).run();
  }
}

export async function listMailCandidates(env) {
  const {results} = await env.DB.prepare(`SELECT message_id,subject,received_at,status,fields,issues FROM mail_candidates c
    WHERE c.status IN ('ready','failed','processing','pending') AND NOT EXISTS
      (SELECT 1 FROM jobs WHERE source_message_id=c.message_id)
    ORDER BY COALESCE(received_at,attempted_at*1000,0) DESC LIMIT 30`).all();
  return json(results.map((row) => ({...row,fields:JSON.parse(row.fields),issues:JSON.parse(row.issues)})));
}

// Text is extracted in the unlocked administrator's browser using the existing PDF reader.
export async function reviewCandidatePdf(request,env,{automatic=false}={}) {
  const {id,pdfs} = await bodyOf(request);
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(id) || !Array.isArray(pdfs) || pdfs.length > 3) {
    throw new InputError("メールとPDFを指定してください。");
  }
  const db = env.DB;
  const candidate = await db.prepare(`SELECT status FROM mail_candidates WHERE message_id=?
    ${automatic ? "AND " + pendingPdf : ""}`).bind(id).first();
  if (automatic && !candidate) return json({ok:true,skipped:true});
  if (!candidate || !["ready","failed"].includes(candidate.status)) throw new InputError("取り込み候補が見つかりません。",404);
  const token = await gmailToken(env,"READ");
  const mail = await fetchJson(token,"messages/" + encodeURIComponent(id));
  const parts = partsOf(mail.payload);
  const attached = parts.filter((part) => part.mimeType === "application/pdf" && part.body?.attachmentId);
  const sources = [{label:"件名",text:header(mail,"subject")},{label:"本文",text:mailText(parts)}];
  const issues = [];
  for (const [index,part] of attached.entries()) {
    const source = `PDF ${index+1} ${part.filename ?? ""}`.slice(0,180);
    const item = pdfs.find((entry) => entry?.id === part.body.attachmentId);
    if (!item) issues.push({kind:"limited",source});
    else if (typeof item.text !== "string" || item.text.length > 18000) issues.push({kind:"pdfFailure",source});
    else if (!item.text.trim()) issues.push({kind:"noText",source});
    else sources.push({label:source,text:item.text});
  }
  if (!attached.length) issues.push({kind:"noPdf"});
  const result = extractArrangement(sources);
  const saved = await db.prepare(`UPDATE mail_candidates SET status='ready',fields=?,issues=? WHERE message_id=?
    ${automatic ? "AND " + pendingPdf : ""}`)
    .bind(JSON.stringify(result.fields),JSON.stringify([...issues,...result.issues]),id).run();
  return json({ok:true,skipped:automatic && !saved.meta.changes});
}
