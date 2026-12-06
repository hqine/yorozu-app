import { InputError, encoder } from "./shared.js";

function gmailClient(env, scope) {
  const id = env[`GMAIL_${scope}_CLIENT_ID`];
  const secret = env[`GMAIL_${scope}_CLIENT_SECRET`];
  return id || secret ? [id,secret] : [env.GOOGLE_CLIENT_ID,env.GOOGLE_CLIENT_SECRET];
}

export function gmailReady(env, scope) {
  return gmailClient(env,scope).every(Boolean) && Boolean(env[`GMAIL_${scope}_REFRESH_TOKEN`]);
}

export async function gmailToken(env, scope) {
  if (!gmailReady(env, scope)) throw new InputError("Gmailは未接続です。", 409);
  const [clientId,clientSecret] = gmailClient(env,scope);
  const result = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: env["GMAIL_" + scope + "_REFRESH_TOKEN"],
      grant_type: "refresh_token",
    }),
  });
  if (!result.ok) throw new InputError("Gmailの認可を確認してください。", 503);
  const token = (await result.json()).access_token;
  if (!token) throw new InputError("Gmailの認可を確認してください。", 503);
  return token;
}

export async function gmail(token, path, init = {}) {
  return fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, {
    ...init,
    headers: { Authorization: "Bearer " + token, ...init.headers },
  });
}

function base64(text) {
  const bytes = encoder.encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function decodeMailText(value) {
  const text = value.replaceAll("-", "+").replaceAll("_", "/");
  return new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
}

export async function sendMail(token, recipient, subject, body) {
  const encodedSubject = Array.from(subject.matchAll(/.{1,10}/gu), ([part]) => "=?UTF-8?B?" + base64(part) + "?=").join("\r\n ");
  const message = [
    "To: " + recipient,
    "Subject: " + encodedSubject,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64(body).match(/.{1,76}/g).join("\r\n"),
  ].join("\r\n");
  return gmail(token, "messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64(message).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "") }),
  });
}
