import { bodyOf, hashToken, InputError, json, rows, str } from "./shared.js";
import { officeRoles, requireAdmin } from "./office-auth.js";
import { gmail, gmailReady, gmailToken } from "./mail.js";
import { mailAdmin } from "./import-mail.js";
import { arrangementFields, extractArrangement } from "./arrangement-fields.js";
import { officeGoogleToken, officeSheet, sheetsReady } from "./office-sheets.js";
import { checkPrivate, driveReady, loadPreservedPdf, preservePdf } from "./office-drive.js";

const workDate = "2026-12-05";
const scenes = [{id:"demo-a",site:"デモ現場 A",start:"09:00",address:"デモ用住所 A"},
  {id:"demo-b",site:"デモ現場 B",start:"13:00",address:"デモ用住所 B"}];
const now = () => Math.floor(Date.now()/1000);

async function target(env) {
  const id = env.OFFICE_GMAIL_MESSAGE_ID;
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(id ?? "")) throw new InputError("対象のGmailメッセージIDが未設定です。",503);
  const response = await gmail(await gmailToken(env,"READ"),"messages/"+id+"?format=metadata&metadataHeaders=Subject");
  if (!response.ok) throw new InputError("指定メールを取得できません。",503);
  const title = (await response.json()).payload?.headers?.find(({name}) => name.toLowerCase() === "subject")?.value ?? "";
  const plain = title.normalize("NFKC").replace(/\s/g,"").replace(/,/g,"、");
  if (!plain.includes("服部、小島") || !plain.includes("手配分") ||
      !/(?:12\/0?5(?!\d)|12月0?5日|2026-12-05)/.test(plain)) {
    throw new InputError("対象メールの件名と作業日を確認してください。",409);
  }
  return {id,title,original:"https://mail.google.com/mail/u/0/#all/"+id};
}

async function source(env,mail,url,attachment) {
  const query = new URLSearchParams({id:mail.id});
  if (attachment !== null && attachment !== undefined) query.set("attachment",attachment);
  return (await mailAdmin(new Request(url.origin+"/?"+query),env,"mail")).json();
}

async function privateSheet(env,token) {
  if (!driveReady(env)) throw new InputError("非公開テスト用Driveは未接続です。",503);
  await checkPrivate(env.OFFICE_TEST_SHEET_ID,token);
  return officeSheet(env,token);
}

async function savePdf(request,env,url) {
  const data = await bodyOf(request);
  const mail = await target(env);
  const holder = crypto.randomUUID();
  const time = now();
  const lock = await env.DB.prepare(`INSERT INTO office_import_lock VALUES (?,?,?)
    ON CONFLICT(message_id) DO UPDATE SET holder=excluded.holder,expires_at=excluded.expires_at
    WHERE office_import_lock.expires_at<=?`).bind(mail.id,holder,time+300,time).run();
  if (!lock.meta.changes) throw new InputError("保存中です。少し待って再度お試しください。",409);
  try {
    const token = await officeGoogleToken(env);
    const db = await privateSheet(env,token);
    const caseId = "office-"+(await hashToken(mail.id)).slice(0,24);
    if (db.row && db.row[0] !== caseId) throw new InputError("案件IDが一致しません。",409);
    if (data.confirmed === true) {
      if (!db.row) throw new InputError("取り込みを保存してから確認してください。",409);
      const corrected = Object.fromEntries(Object.keys(arrangementFields)
        .map((field) => [field,str(data.corrected?.[field] ?? "",1000)]));
      await db.write([...db.row.slice(0,6),JSON.stringify(corrected),"確認済み",new Date().toISOString()]);
      return json({id:caseId});
    }
    if (db.row) return json({id:caseId,existing:true});
    const original = await source(env,mail,url);
    if (!original.pdfs.length || original.pdfs.length > 3 || original.pdfs.some(({size}) => size > 5*1024*1024)) {
      throw new InputError("添付PDFは1〜3件、各5 MB以下が対象です。原本を要確認。",422);
    }
    await checkPrivate(env.OFFICE_TEST_DRIVE_FOLDER_ID,token,true);
    const pdfFiles = [];
    const pdfWarnings = [];
    const texts = [];
    for (const file of original.pdfs) {
      const submitted = Array.isArray(data.pdfs) && data.pdfs.find(({id}) => id === file.id);
      const text = str(submitted?.text ?? "",16000);
      const id = await preservePdf(env,token,mail.id,file,(attachment) => source(env,mail,url,attachment));
      pdfFiles.push({name:file.name,id:file.id,size:file.size,url:"https://drive.google.com/file/d/"+id+"/view"});
      texts.push({label:"PDF "+file.name,text});
      if (!text.trim() || submitted?.warning) pdfWarnings.push(file.name+"：PDF抽出結果を要確認");
    }
    const extracted = {...extractArrangement([{label:"件名",text:mail.title},{label:"本文",text:original.text},...texts]),pdfFiles,pdfWarnings};
    const serialized = JSON.stringify(extracted);
    if (serialized.length > 45000) throw new InputError("抽出結果が長すぎます。",413);
    await db.write([caseId,mail.id,mail.title,workDate,pdfFiles.map(({url}) => url).join("\n"),serialized,"{}","未確認",new Date().toISOString()]);
    return json({id:caseId});
  } finally {
    await env.DB.prepare("DELETE FROM office_import_lock WHERE message_id=? AND holder=?").bind(mail.id,holder).run();
  }
}

export async function officePreview(env,member) {
  if (!officeRoles(member,env).worker) return [];
  const assigned = await rows(env,"SELECT scene_id FROM office_demo_assignments WHERE member_id=? AND expires_at>?",member.id,now());
  return scenes.filter(({id}) => assigned.some(({scene_id}) => scene_id === id)).map(({id,...scene}) => ({...scene,name:member.name}));
}

export async function officeApi(request,env,path,member,url) {
  if (path === "demo/preview" && request.method === "GET") {
    const preview = await officePreview(env,member);
    if (!preview.length) throw new InputError("表示できる本人用デモはありません。",403);
    return json(preview);
  }
  const roles = officeRoles(member,env);
  if (!roles.office) throw new InputError("事務作業の権限がありません。",403);
  if (path === "status" && request.method === "GET") return json({
    pdf:sheetsReady(env) && driveReady(env) && gmailReady(env,"READ") && Boolean(env.OFFICE_GMAIL_MESSAGE_ID),
  });
  if (path === "pdf/saved" && request.method === "GET") {
    const {row} = await privateSheet(env,await officeGoogleToken(env));
    return json({row:row ?? null});
  }
  if (path === "pdf/original" && request.method === "GET") {
    const attachment = str(url.searchParams.get("attachment") ?? "",300);
    if (!/^[A-Za-z0-9_-]+$/.test(attachment) || !driveReady(env)) throw new InputError("PDFの参照を確認してください。",400);
    return loadPreservedPdf(env,await officeGoogleToken(env),env.OFFICE_GMAIL_MESSAGE_ID ?? "",attachment);
  }
  if (path === "pdf/source" && request.method === "GET") {
    const mail = await target(env);
    return json({...mail,...await source(env,mail,url,url.searchParams.get("attachment"))});
  }
  if (path === "pdf/save" && request.method === "POST") return savePdf(request,env,url);
  throw new InputError("ページが見つかりません。",404);
}

export async function adminOfficeSettings(request,env,member,section) {
  requireAdmin(member,env);
  if (section === "office-connections" && request.method === "GET") return json({
    sheets:sheetsReady(env),drive:driveReady(env),gmail:gmailReady(env,"READ") && Boolean(env.OFFICE_GMAIL_MESSAGE_ID),
    pc:/^[a-f0-9]{64}$/.test(env.OFFICE_PAIR_KEY ?? ""),
  });
  if (section === "roles" && request.method === "GET") return json(await rows(env,`SELECT id,name,role_worker,role_office,
    role_admin,COALESCE(line_user_id=?,0) AS root FROM members WHERE active=1 ORDER BY seniority,name,id`,env.ADMIN_LINE_USER_ID ?? ""));
  if (section === "roles" && request.method === "POST") {
    const {id,worker,office,admin} = await bodyOf(request);
    if ([worker,office,admin].some((role) => typeof role !== "boolean")) throw new InputError("権限を選択してください。");
    const result = await env.DB.prepare(`UPDATE members SET role_worker=?,role_office=?,role_admin=? WHERE id=? AND active=1
      AND (line_user_id IS NULL OR line_user_id<>? OR id=?)`)
      .bind(+worker,+office,+admin,str(id,120),env.ADMIN_LINE_USER_ID ?? "",member.id).run();
    if (!result.meta.changes) throw new InputError("この作業者の権限は変更できません。",409);
    return json({ok:true});
  }
  throw new InputError("ページが見つかりません。",404);
}
