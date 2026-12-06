import { decodeMailText, gmail, gmailReady, gmailToken } from "./mail.js";
import { bodyOf, InputError, json, str } from "./shared.js";

export function partsOf(part) {
  if (!part) return [];
  if (part.parts) return part.parts.flatMap(partsOf);
  return [part];
}

const fieldPatterns = {
  site_name: /^(?:現場名|物件名|工事名)[：: \t]+(.+)$/m,
  location: /^(?:住所|現場住所|現場場所)[：: \t]+(.+)$/m,
  nearest_station: /^最寄り(?:駅)?[：: \t]+(.+)$/m,
  work_date: /^(?:作業日|納品日|搬入日|日付)[：: \t]+(\d{4})[年\/.-](\d{1,2})[月\/.-](\d{1,2})/m,
  start_time: /^(?:開始時間|搬入時間|納品時間)[：: \t]+(\d{1,2})[:：](\d{2})/m,
  contractor_company: /^(?:会社名|施工会社|職人会社)[：: \t]+(.+)$/m,
  contractor_name: /^(?:職人名|職人さん|担当者)[：: \t]+(.+)$/m,
  assigned_names: /^(?:メンバー|割り振り|作業員)[：: \t]+(.+)$/m,
};

function parseMail(text) {
  const extracted = {};
  for (const [key, regex] of Object.entries(fieldPatterns)) {
    const match = text.match(regex);
    if (!match) continue;
    extracted[key] = key === "work_date" ? match.slice(1).map((value) => value.padStart(2, "0")).join("-") :
      key === "start_time" ? match.slice(1).map((value) => value.padStart(2, "0")).join(":") : match[1].trim();
  }
  return extracted;
}

export function mailText(parts) {
  const plain = parts.filter((part) => part.mimeType === "text/plain" && part.body?.data)
    .map((part) => decodeMailText(part.body.data)).join("\n").slice(0, 40000);
  const text = plain || parts.filter((part) => part.mimeType === "text/html" && part.body?.data)
    .map((part) => decodeMailText(part.body.data).slice(0,100000)
      .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,"")
      .replace(/<br\b[^>]*>|<\/(?:p|div|tr|li)>/gi,"\n")
      .replace(/<\/td>/gi," ").replace(/<[^>]+>/g,"")
      .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/g,(value) => ({
        "&nbsp;":" ","&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&#39;":"'"}[value])))
    .join("\n").slice(0,40000);
  return text;
}

export async function mailAdmin(request, env, section) {
  if (section === "mail-parse" && request.method === "POST") return json(parseMail(str((await bodyOf(request)).text, 85000)));
  if (section === "mail-status") return json({ connected: gmailReady(env, "READ"), sendAuthorized: gmailReady(env, "SEND") });
  if (section !== "mail") throw new InputError("ページが見つかりません。", 404);
  const query = new URL(request.url).searchParams;
  const token = await gmailToken(env, "READ");
  const messageId = query.get("id");
  if (!messageId) {
    const q = query.get("q")?.trim();
    if (!q || q.length > 250) throw new InputError("Gmailの検索条件を入力してください。");
    const response = await gmail(token, "messages?" + new URLSearchParams({ q, maxResults: "20" }));
    if (!response.ok) throw new InputError("Gmailを検索できませんでした。", 503);
    const { messages = [] } = await response.json();
    return json(await Promise.all(messages.map(async ({ id }) => {
      const response = await gmail(token, `messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=Date`);
      if (!response.ok) throw new InputError("メールの情報を取得できませんでした。", 503);
      const { payload } = await response.json();
      const header = (name) => payload.headers.find((item) => item.name.toLowerCase() === name)?.value;
      const imported = await env.DB.prepare("SELECT 1 FROM jobs WHERE source_message_id=?").bind(id).first();
      return { id, subject: header("subject"), date: header("date"), imported: Boolean(imported) };
    })));
  }
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(messageId)) throw new InputError("メールIDを確認してください。");
  const attachment = query.get("attachment");
  if (attachment && !/^[A-Za-z0-9_-]{1,2048}$/.test(attachment)) throw new InputError("添付IDを確認してください。");
  const response = await gmail(token, "messages/" + messageId);
  if (!response.ok) throw new InputError("メールの内容を取得できませんでした。", 503);
  const message = await response.json();
  const parts = partsOf(message.payload);
  const pdfs = parts.filter((part) => part.mimeType === "application/pdf" && part.body?.attachmentId);
  if (attachment) {
    const pdf = pdfs.find((part) => part.body.attachmentId === attachment);
    if (!pdf || pdf.body.size > 5 * 1024 * 1024) throw new InputError("5 MB以下のPDFを選んでください。");
    const attachmentResponse = await gmail(token, `messages/${messageId}/attachments/${attachment}`);
    if (!attachmentResponse.ok) throw new InputError("PDFを取得できませんでした。", 503);
    const { data } = await attachmentResponse.json();
    return json({ data });
  }
  const text = mailText(parts);
  return json({ id: messageId, text, pdfs: pdfs.map((part) => ({ name: part.filename, id: part.body.attachmentId, size: part.body.size })) });
}
