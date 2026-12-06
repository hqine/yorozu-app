import { InputError } from "./shared.js";

const origin = "https://www.googleapis.com";
const api = origin + "/drive/v3/files";
export const driveReady = (env) => /^[\w-]{5,120}$/.test(env.OFFICE_TEST_DRIVE_FOLDER_ID ?? "");

export async function checkPrivate(id,token,isFolder = false) {
  const headers = {Authorization:"Bearer " + token};
  const response = await fetch(api + "/" + encodeURIComponent(id) +
    "?fields=id,mimeType,trashed,ownedByMe,permissions(type,role)",{headers,redirect:"manual"});
  if (!response.ok) throw new InputError("テスト用Drive・スプレッドシートの接続を確認してください。",503);
  const file = await response.json();
  if (!file.ownedByMe || file.trashed || !Array.isArray(file.permissions) ||
      file.permissions.some(({type}) => type !== "user") ||
      (isFolder && file.mimeType !== "application/vnd.google-apps.folder")) {
    throw new InputError("テスト用Googleファイルの所有者と制限付き共有を確認してください。",503);
  }
}

export async function preservePdf(env,token,mailId,file,load) {
  const selection = env.DB.prepare("SELECT drive_id FROM office_pdf_files WHERE message_id=? AND attachment_id=?")
    .bind(mailId,file.id);
  let reservation = await selection.first();
  const auth = {Authorization:"Bearer " + token};
  if (!reservation) {
    const result = await fetch(api + "/generateIds?count=1&space=drive",{headers:auth,redirect:"manual"});
    if (!result.ok) throw new InputError("テスト用Driveの認可を確認してください。",503);
    const id = (await result.json()).ids?.[0];
    if (!/^[\w-]+$/.test(id ?? "")) throw new InputError("DriveのファイルIDを取得できません。",503);
    await env.DB.prepare("INSERT OR IGNORE INTO office_pdf_files VALUES (?,?,?)").bind(mailId,file.id,id).run();
    reservation = await selection.first();
  }
  const id = reservation.drive_id;
  const probe = await fetch(api + "/" + id + "?fields=id,trashed,parents,mimeType",{headers:auth,redirect:"manual"});
  if (probe.ok) {
    const info = await probe.json();
    if (info.trashed || info.mimeType !== "application/pdf" || !info.parents?.includes(env.OFFICE_TEST_DRIVE_FOLDER_ID)) {
      throw new InputError("テスト用Driveの原本を確認してください。",409);
    }
    await checkPrivate(id,token);
    return id;
  }
  if (probe.status !== 404) throw new InputError("テスト用Driveの原本を確認してください。",503);
  const {data} = await load(file.id);
  const boundary = "yorozu_" + crypto.randomUUID();
  const bytes = Uint8Array.fromBase64(data,{alphabet:"base64url"});
  const pdf = new Blob([
    "--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify({id,name:file.name,mimeType:"application/pdf",parents:[env.OFFICE_TEST_DRIVE_FOLDER_ID]}),
    "\r\n--"+boundary+"\r\nContent-Type: application/pdf\r\n\r\n",bytes,"\r\n--"+boundary+"--",
  ]);
  const result = await fetch(origin + "/upload/drive/v3/files?uploadType=multipart&fields=id",{
    method:"POST",redirect:"manual",headers:{...auth,"Content-Type":"multipart/related; boundary="+boundary},body:pdf,
  });
  if (!result.ok && result.status !== 409) throw new InputError("PDFをテスト用Driveに保存できませんでした。",503);
  await checkPrivate(id,token);
  return id;
}

export async function loadPreservedPdf(env,token,mailId,attachmentId) {
  const file = await env.DB.prepare("SELECT drive_id FROM office_pdf_files WHERE message_id=? AND attachment_id=?")
    .bind(mailId,attachmentId).first();
  if (!file) throw new InputError("保存済みのPDFが見つかりません。",404);
  await checkPrivate(file.drive_id,token);
  const response = await fetch(api+"/"+encodeURIComponent(file.drive_id)+"?alt=media",{
    headers:{Authorization:"Bearer "+token},redirect:"manual",
  });
  if (!response.ok) throw new InputError("テスト用Driveの原本を取得できませんでした。",503);
  return new Response(response.body,{headers:{
    "Content-Type":"application/pdf","Content-Disposition":"attachment","Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff",
  }});
}
