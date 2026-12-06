import { requireAdmin } from "./office-auth.js";
import { adminOfficeSettings } from "./office.js";
import { bulkColumns, parseBulk } from "./bulk.js";
import { bodyOf, choice, dateIsValid, InputError, json, number, required, rows, settings, str } from "./shared.js";

const optional = (value) => str(value ?? "", 4000).trim() || null;
const flag = (value) => number(value, 0, 1, true);
const nullableFlag = (value) => value == null || value === "" ? null : flag(value);
const nullableChoice = (value, options) => value == null || value === "" ? null : choice(value, options);
const fee = (value) => nullableChoice(value, ["free", "paid"]);
const prefectures = ["東京都","神奈川県","埼玉県","千葉県","茨城県","栃木県","群馬県"];
const coordinates = { latitude: (v) => number(v, -90, 90), longitude: (v) => number(v, -180, 180) };
const entities = {
  members: { name: required, line_user_id: (v) => v ? validateLine(v) : null, home_station: optional, seniority: (v) => number(v, 0, 100000, true), active: flag },
  sites: { name: required, location: optional, nearest_station: optional, cautions: optional, active: flag },
  categories: { name: required, active: flag },
  question_categories: { name: required, active: flag },
  questions: { question: required, answer: (v) => str(v ?? "", 8000), category_id: optional, awaiting_answer: flag },
  site_note_categories: { name: required, active: flag },
  site_notes: { category_id: optional, content: optional, site_id: required, contractor_name: optional, personality: optional, compatibility: optional, product_known: nullableFlag, product_notes: optional },
  smoking_spots: { name: required, ...coordinates, source_url: httpsUrl, certainty: (v) => choice(v, ["confirmed", "probable", "possibly_removed"]), free_public: flag, fee, setting: (v) => nullableChoice(v, ["indoor", "outdoor"]), cigarette: nullableFlag, heated: nullableFlag, prefecture: (v) => choice(v, prefectures), fallback: flag },
  restrooms: { name: required, ...coordinates, kind: (v) => choice(v, ["public", "park", "convenience_store"]), opening_hours: optional, fee, access_notes: optional, cleanliness: optional },
  stations: { name: required, ...coordinates },
};

function validateLine(value) {
  if (typeof value !== "string" || !/^U[0-9a-f]{32}$/i.test(value)) throw new InputError("LINEユーザーIDを確認してください。");
  return value;
}

function httpsUrl(value) {
  try {
    const url = new URL(required(value, 2000));
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    return url.href;
  } catch { throw new InputError("HTTPSのURLを入力してください。"); }
}

function entityStatement(env, table, input, actorId, newId) {
  const validators = entities[table];
  const fields = Object.keys(validators).filter((field) => table !== "site_notes" || Object.hasOwn(input,field) || ["site_id","category_id","content","contractor_name","product_known"].includes(field));
  const values = fields.map((field) => validators[field](input[field]));
  const db = env.DB;
  const id = input.id == null || input.id === "" ? null : required(input.id);
  const rootId = env.ADMIN_LINE_USER_ID;
  const rootEdit = table === "members" && rootId && input.line_user_id === rootId;
  if (rootEdit && (!id || id !== actorId || !Number(input.active))) {
    throw new InputError("初期管理者のLINE IDと有効状態は固定です。");
  }
  if (table === "questions" && (Number(input.awaiting_answer) || !String(input.answer ?? "").trim())) {
    throw new InputError("確定した回答を入力してください。");
  }
  if (table === "site_notes" && (!id || input.category_id || input.content)) {
    required(input.category_id ?? "");
    required(input.content ?? "",4000);
  }
  if (id) {
    if (rootEdit) {
      return db.prepare(`UPDATE members SET ${fields.map((key) => key + " = ?").join(", ")}
        WHERE id = ? AND line_user_id = ?`).bind(...values,id,rootId);
    }
    if (table === "members" && rootId) {
      return db.prepare(`UPDATE members SET ${fields.map((key) => key + " = ?").join(", ")}
        WHERE id = ? AND (line_user_id IS NULL OR line_user_id <> ?)`).bind(...values,id,rootId);
    }
    return db.prepare(`UPDATE ${table} SET ${fields.map((key) => key + " = ?").join(", ")} WHERE id = ?`).bind(...values,id);
  }
  const columns = table === "categories" ? fields : ["id", ...fields];
  const args = table === "categories" ? values : [newId ?? (table === "members" ? required(input.new_id,100) : crypto.randomUUID()), ...values];
  return db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${args.map(() => "?").join(",")})`).bind(...args);
}

function siteNoteLocation(env, input) {
  if (!Object.hasOwn(input,"location") && !Object.hasOwn(input,"cautions")) return null;
  const fields = ["location","cautions"].filter((key) => Object.hasOwn(input,key));
  return env.DB.prepare(`UPDATE sites SET ${fields.map((key) => key + "=?").join(",")} WHERE id=?`)
    .bind(...fields.map((key) => optional(input[key])),required(input.site_id));
}

function jobFields(input) {
  if (!dateIsValid(input.work_date) || typeof input.start_time !== "string" ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.start_time)) throw new InputError("現場日と開始時間を確認してください。");
  if (!Array.isArray(input.members) || input.members.length > 30) throw new InputError("割り振りは30人までです。");
  return [...new Set(input.members.map((id) => required(id,100)))];
}

async function bulkImport(request,env,member) {
  const { section, source, commit } = await bodyOf(request);
  const entries = parseBulk(section,str(source,60000));
  const fingerprint = await hashToken(JSON.stringify([section,entries]));
  const db = env.DB;
  if (await db.prepare("SELECT 1 FROM bulk_imports WHERE fingerprint=?").bind(fingerprint).first()) {
    return json({ entries, imported:0, duplicate:true });
  }
  const statements = [];
  let activeMembers;
  let siteIds;
  let questionIds;
  let noteCategoryIds;
  if (section === "jobs") {
    activeMembers = new Set((await rows(env,"SELECT id FROM members WHERE active=1")).map(({id}) => id));
  }
  if (section === "jobs" || section === "site_notes") {
    siteIds = new Set((await rows(env,"SELECT id FROM sites WHERE active=1")).map(({id}) => id));
  }
  if (section === "questions") {
    questionIds = new Set((await rows(env,"SELECT id FROM question_categories WHERE active=1")).map(({id}) => id));
  }
  if (section === "site_notes") {
    noteCategoryIds = new Set((await rows(env,"SELECT id FROM site_note_categories WHERE active=1")).map(({id}) => id));
  }
  for (const [index,entry] of entries.entries()) {
    try {
      const { id,...input } = entry;
      if (section === "members" || section === "sites") input.active = input.active || "1";
      if (section === "questions") {
        input.awaiting_answer = input.awaiting_answer || "0";
        if (input.category_id && !questionIds.has(input.category_id.trim())) throw new InputError("カテゴリIDが見つかりません。");
      }
      if (noteCategoryIds && !noteCategoryIds.has(input.category_id?.trim())) throw new InputError("現場情報のカテゴリIDが見つかりません。");
      if (siteIds && !siteIds.has(input.site_id?.trim())) throw new InputError("有効な現場IDが見つかりません。");
      if (section === "jobs") {
        input.members = (input.members ?? "").split(/[|、]/).map((value) => value.trim()).filter(Boolean);
        const ids = jobFields(input);
        if (ids.some((id) => !activeMembers.has(id))) throw new InputError("有効なメンバーIDが見つかりません。");
        const job = crypto.randomUUID();
        statements.push(db.prepare("INSERT INTO jobs(id,site_id,work_date,start_time,contractor_company,contractor_name) VALUES(?,?,?,?,?,?)")
          .bind(job,required(input.site_id),input.work_date,input.start_time,optional(input.contractor_company),optional(input.contractor_name)));
        if (ids.length) statements.push(db.prepare(`INSERT INTO assignments(job_id,member_id,position)
          SELECT ?,id,row_number() OVER (ORDER BY seniority,name,id)-1 FROM members
          WHERE id IN (SELECT value FROM json_each(?))`).bind(job,JSON.stringify(ids)));
      } else {
        const newId = section === "members" || section === "sites" ? required(id,100) : undefined;
        statements.push(entityStatement(env,section,input,member.id,newId));
        const location = section === "site_notes" && siteNoteLocation(env,input);
        if (location) statements.push(location);
      }
    } catch (error) {
      if (error instanceof InputError) throw new InputError(`${index+1}件目　${error.message}`);
      throw error;
    }
  }
  if (commit !== true) return json({ entries });
  statements.push(db.prepare("INSERT INTO bulk_imports(fingerprint) VALUES(?)").bind(fingerprint));
  await db.batch(statements);
  return json({ entries, imported:entries.length });
}

async function saveJob(env, input) {
  const id = input.id ? required(input.id) : crypto.randomUUID();
  const sourceId = optional(input.source_message_id);
  if (!input.id && sourceId) {
    const candidate = await env.DB.prepare("SELECT status,issues FROM mail_candidates WHERE message_id=?").bind(sourceId).first();
    const issues = candidate ? JSON.parse(candidate.issues) : [];
    if (issues.some(({kind}) => kind === "change")) {
      throw new InputError("変更・取消の候補です。既存の手配を確認し、必要な変更を個別に行ってください。",409);
    }
    if (issues.some(({kind}) => kind === "pdfPending")) throw new InputError("添付PDFを読み取ってから原文と照合してください。",409);
    if (candidate && (input.reviewed !== "yes" || !["ready","failed"].includes(candidate.status))) {
      throw new InputError("原文と照合してから確定してください。",409);
    }
  }
  const end = optional(input.planned_end_time);
  if (end && !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) throw new InputError("終了予定時刻を確認してください。");
  const newSite = !input.site_id && !input.id && Boolean(input.source_message_id);
  const site = newSite ? crypto.randomUUID() : required(input.site_id);
  const ids = jobFields(input);
  const existing = input.id && await env.DB.prepare("SELECT id FROM jobs WHERE id = ? AND archived = 0").bind(id).first();
  if (input.id && !existing) throw new InputError("手配が見つかりません。", 404);
  const db = env.DB;
  const people = ids.length ? await rows(env,
    `SELECT id FROM members WHERE id IN (${ids.map(() => "?").join(",")}) AND
     (active = 1 OR EXISTS(SELECT 1 FROM assignments WHERE job_id = ? AND member_id = members.id))
     ORDER BY seniority, name, id`, ...ids, id) : [];
  if (ids.length !== people.length) throw new InputError("メンバーを確認してください。");
  const values = [site, input.work_date, input.start_time, optional(input.contractor_company), optional(input.contractor_name), sourceId, end, optional(input.engineer), optional(input.instructions), optional(input.job_address)];
  const statements = existing ? [
    db.prepare("UPDATE jobs SET site_id=?,work_date=?,start_time=?,contractor_company=?,contractor_name=?,source_message_id=?,planned_end_time=?,engineer=?,instructions=?,job_address=? WHERE id=?").bind(...values, id),
    db.prepare("DELETE FROM assignments WHERE job_id=?").bind(id),
  ] : [
    db.prepare("INSERT INTO jobs (site_id,work_date,start_time,contractor_company,contractor_name,source_message_id,planned_end_time,engineer,instructions,job_address,id) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(...values, id),
  ];
  if (newSite) {
    statements.unshift(db.prepare("INSERT INTO sites (id,name,location,nearest_station) VALUES (?,?,?,?)")
      .bind(site, required(input.new_site_name), optional(input.new_site_location), optional(input.new_site_station)));
  }
  statements.push(...people.map((person, index) => db.prepare("INSERT INTO assignments VALUES (?,?,?)").bind(id, person.id, index)));
  await db.batch(statements);
  return json({ ok: true });
}

async function exportCsv(env) {
  const entries = await rows(env, `SELECT j.work_date,s.name AS site,s.location,s.nearest_station,m.id AS member_id,
    m.name,m.home_station,j.start_time AS scheduled_start,r.start_time,r.lunch_break,r.end_time,r.notes AS report_notes
    FROM jobs j JOIN sites s ON s.id=j.site_id JOIN assignments a ON a.job_id=j.id JOIN members m ON m.id=a.member_id
    LEFT JOIN completion_reports r ON r.job_id=j.id AND r.member_id=m.id
    WHERE j.archived=0 ORDER BY j.work_date,j.start_time,a.position`);
  const cell = (value) => {
    const text = String(value ?? "");
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const headings = ["日付","現場名","場所","現場最寄り","メンバーID","名前","自宅最寄り駅","予定開始","実開始","昼休憩","終了","備考"];
  const csv = [headings, ...entries.map(Object.values)].map((row) => row.map(cell).join(",")).join("\r\n");
  return new Response("\ufeff" + csv, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": 'attachment; filename="yorozu-jobs.csv"',
    "Cache-Control": "no-store",
  }});
}

export async function adminRoute(request, env, pathname, member, extras) {
  requireAdmin(member,env);
  const section = pathname.slice("/api/admin/".length);
  if (section === "status" && request.method === "GET") return json({ok:true});
  if (["roles","office-connections"].includes(section)) return adminOfficeSettings(request,env,member,section);
  if (section === "bulk-columns" && request.method === "GET") return json(bulkColumns);
  if (section === "bulk" && request.method === "POST") return bulkImport(request,env,member);
  if (section === "csv" && request.method === "GET") return exportCsv(env);
  if (section === "settings") {
    if (request.method === "GET") return json(await settings(env, "external_url", "external_memo", "report_recipient"));
    const input = await bodyOf(request);
    const recipient = optional(input.report_recipient);
    if (recipient && !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(recipient)) throw new InputError("送信先メールアドレスを確認してください。");
    const values = { external_url: input.external_url ? httpsUrl(input.external_url) : "", external_memo: optional(input.external_memo) ?? "", report_recipient: recipient ?? "" };
    await env.DB.batch(Object.entries(values).map(([key, value]) => env.DB.prepare(
      "INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).bind(key, value)));
    return json({ ok: true });
  }
  if (section === "jobs") {
    if (request.method === "POST") {
      const input = await bodyOf(request);
      if (input.archive) {
        await env.DB.prepare("UPDATE jobs SET archived=1 WHERE id=?").bind(required(input.id)).run();
        return json({ ok: true });
      }
      return saveJob(env, input);
    }
    const jobs = await rows(env, "SELECT * FROM jobs WHERE archived=0 ORDER BY work_date DESC,start_time");
    const assignments = await rows(env, "SELECT a.* FROM assignments a JOIN jobs j ON j.id=a.job_id WHERE j.archived=0 ORDER BY position");
    const byJob = new Map();
    for (const assignment of assignments) {
      if (!byJob.has(assignment.job_id)) byJob.set(assignment.job_id, []);
      byJob.get(assignment.job_id).push(assignment.member_id);
    }
    return json(jobs.map((job) => ({ ...job, members: byJob.get(job.id) ?? [] })));
  }
  if (Object.hasOwn(entities, section)) {
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      if (["smoking_spots","restrooms","stations"].includes(section) && params.has("page")) {
        const page = number(params.get("page"), 0, 1000, true);
        const query = str(params.get("q") ?? "", 100);
        const matches = await rows(env, `SELECT * FROM ${section}
          WHERE instr(name, ?) > 0 OR ? = '' ORDER BY name,id LIMIT 41 OFFSET ?`, query, query, page * 40);
        return json({ entries: matches.slice(0,40), more: matches.length > 40 });
      }
      return json(await rows(env, `SELECT * FROM ${section} ORDER BY id`));
    }
    const input = await bodyOf(request);
    if (input.remove === true && ["questions","site_notes"].includes(section)) {
      const result = await env.DB.prepare(`DELETE FROM ${section} WHERE id=?`).bind(required(input.id)).run();
      if (!result.meta.changes) throw new InputError("対象が見つかりません。",404);
      return json({ok:true});
    }
    if (input.remove === true && ["members","sites","question_categories","site_note_categories","categories"].includes(section)) {
      const id = required(input.id);
      if (section === "members" && (id === member.id || (env.ADMIN_LINE_USER_ID && await env.DB.prepare(
        "SELECT 1 FROM members WHERE id=? AND line_user_id=?").bind(id,env.ADMIN_LINE_USER_ID).first()))) {
        throw new InputError("この管理者は無効化できません。");
      }
      const result = await env.DB.prepare(`UPDATE ${section} SET active=0 WHERE id=?`).bind(id).run();
      if (!result.meta.changes) throw new InputError("対象が見つかりません。",404);
      return json({ok:true});
    }
    if (section === "questions") input.awaiting_answer = 0;
    if (["questions","site_notes"].includes(section) && input.category_id) {
      const table = section === "questions" ? "question_categories" : "site_note_categories";
      if (!await env.DB.prepare(`SELECT id FROM ${table} WHERE id=? AND active=1`).bind(required(input.category_id)).first()) {
        throw new InputError("有効なカテゴリを選んでください。");
      }
    }
    const change = entityStatement(env,section,input,member.id);
    const location = section === "site_notes" && siteNoteLocation(env,input);
    if (location && input.id && !await env.DB.prepare("SELECT 1 FROM site_notes WHERE id=?").bind(required(input.id)).first()) {
      throw new InputError("対象が見つかりません。",404);
    }
    const result = location ? (await env.DB.batch([change,location]))[0] : await change.run();
    if (!result.meta.changes) throw new InputError("対象が見つかりません。",404);
    return json({ok:true});
  }
  return extras(request, env, section);
}
