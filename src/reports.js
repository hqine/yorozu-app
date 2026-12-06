import { reportContent } from "../public/report-format.js";
import { bodyOf, InputError, json, number, required, rows, settings, str, today } from "./shared.js";
import { gmailReady, gmailToken, sendMail } from "./mail.js";

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function reportsRoute(request, env, member) {
  const { report_recipient } = await settings(env, "report_recipient");
  const sendEnabled = Boolean(report_recipient && gmailReady(env, "SEND"));
  if (request.method === "GET") {
    const reports = await rows(env, `SELECT r.id,r.job_id,r.delivery_state FROM completion_reports r
      JOIN jobs j ON j.id=r.job_id WHERE r.member_id=? AND j.work_date=?`, member.id, today());
    return json({ sendEnabled, reports });
  }
  if (!sendEnabled) throw new InputError("Gmailは未接続です。", 409);
  const input = await bodyOf(request);
  const id = required(input.id, 36);
  if (!/^[\da-f-]{36}$/.test(id)) throw new InputError("報告IDを確認してください。");
  const db = env.DB;
  const job = await db.prepare(`SELECT j.*,s.name AS site_name FROM jobs j JOIN sites s ON s.id=j.site_id
    WHERE j.id=? AND j.work_date=? AND j.archived=0`).bind(required(input.jobId), today()).first();
  if (!job) throw new InputError("当日の現場が見つかりません。", 404);
  const previous = await db.prepare("SELECT member_id,job_id,delivery_state FROM completion_reports WHERE id=?")
    .bind(id).first();
  if (previous) {
    if (previous.member_id !== member.id || previous.job_id !== job.id) throw new InputError("報告IDが競合しています。", 409);
    if (previous.delivery_state === "sent") return json({ ok: true });
    throw new InputError("送信結果をGmailで確認してください。", 409);
  }
  const flag = (value) => number(value, 0, 1, true);
  if (!timePattern.test(input.startTime) || !timePattern.test(input.endTime)) throw new InputError("開始・終了時間を入力してください。");
  if (!Array.isArray(input.memberIds) || input.memberIds.length > 30) throw new InputError("メンバーを確認してください。");
  const ids = [...new Set(input.memberIds.map((value) => required(value)))];
  const foundMembers = ids.length ? await rows(env,
    `SELECT m.id,m.name FROM members m LEFT JOIN assignments a ON a.job_id=? AND a.member_id=m.id
     WHERE (m.active=1 OR a.member_id IS NOT NULL) AND m.id IN (${ids.map(() => "?").join(",")})
     ORDER BY m.seniority,m.name,m.id`, job.id, ...ids) : [];
  if (foundMembers.length !== ids.length) throw new InputError("メンバーを確認してください。");
  const memberById = new Map(foundMembers.map((item) => [item.id,item]));
  const members = ids.map((id) => memberById.get(id));
  const fields = {
    workDate: job.work_date,
    siteName: job.site_name,
    startTime: input.startTime,
    lunchBreak: str(input.lunchBreak ?? "", 100),
    countertopWait: flag(input.countertopWait),
    endTime: input.endTime,
    unpackingAssistance: flag(input.unpackingAssistance),
    bathtubAssistance: flag(input.bathtubAssistance),
    countertopAssistance: flag(input.countertopAssistance),
    craftsman: str(input.craftsman ?? "",300),
    notes: str(input.notes ?? "", 10000),
    memberNames: members.map((person) => person.name),
  };
  const { subject, body } = reportContent(fields);
  const token = await gmailToken(env, "SEND");
  const claim = await db.prepare(`INSERT OR IGNORE INTO completion_reports
    (id,job_id,member_id,subject,start_time,lunch_break,countertop_wait,end_time,unpacking_assistance,bathtub_assistance,notes,body,countertop_assistance,craftsman_name,delivery_state)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,'sending'
    WHERE NOT EXISTS (SELECT 1 FROM completion_reports WHERE job_id=? AND member_id=? AND delivery_state IN ('sending','sent','uncertain'))`)
    .bind(id, job.id, member.id, subject, fields.startTime, fields.lunchBreak, fields.countertopWait,
      fields.endTime, fields.unpackingAssistance, fields.bathtubAssistance, fields.notes, body, fields.countertopAssistance, fields.craftsman, job.id, member.id).run();
  if (!claim.meta.changes) throw new InputError("この現場の報告は送信済みか、送信結果の確認が必要です。", 409);
  try {
    const statements = members.map((person, position) => db.prepare("INSERT INTO completion_report_members VALUES (?,?,?)")
      .bind(id, person.id, position));
    if (statements.length) await db.batch(statements);
  } catch (error) {
    await db.prepare("DELETE FROM completion_reports WHERE id=?").bind(id).run();
    throw error;
  }
  let result;
  try { result = await sendMail(token, report_recipient, subject, body); } catch { /* The delivery result is unknown. */ }
  if (!result?.ok) {
    if (result && result.status < 500 && result.status !== 408) {
      await db.prepare("DELETE FROM completion_reports WHERE id=?").bind(id).run();
      throw new InputError("Gmailが送信を受け付けませんでした。認可と宛先を確認してください。", 503);
    }
    await db.prepare("UPDATE completion_reports SET delivery_state='uncertain' WHERE id=?").bind(id).run();
    throw new InputError("送信結果を確認できません。再送の前にGmailを確認してください。", 503);
  }
  const sent = (await result.json()).id;
  if (!sent) throw new InputError("送信結果をGmailで確認してください。", 503);
  await db.prepare("UPDATE completion_reports SET delivery_state='sent',sent_message_id=? WHERE id=?").bind(sent, id).run();
  return json({ ok: true });
}
