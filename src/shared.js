export const encoder = new TextEncoder();

export function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function hashToken(token) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function dateIsValid(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function today() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
}

export function str(value, limit = 300) {
  if (typeof value !== "string" || value.length > limit) throw new InputError("入力内容を確認してください。");
  return value;
}

export function required(value, limit) {
  const result = str(value, limit).trim();
  if (!result) throw new InputError("必須項目を入力してください。");
  return result;
}

export function choice(value, options) {
  if (!options.includes(value)) throw new InputError("選択内容を確認してください。");
  return value;
}

export function number(value, min, max, integer = false) {
  if (value === "" || value == null || !["string", "number"].includes(typeof value)) throw new InputError("数値を入力してください。");
  const result = Number(value);
  if (!Number.isFinite(result) || result < min || result > max || (integer && !Number.isInteger(result))) {
    throw new InputError("数値の範囲を確認してください。");
  }
  return result;
}

export async function bodyOf(request) {
  const source = await request.text();
  if (source.length > 100000) throw new InputError("入力が大きすぎます。", 413);
  let body;
  try { body = JSON.parse(source); } catch { throw new InputError("入力形式を確認してください。"); }
  if (!body || Array.isArray(body) || typeof body !== "object") throw new InputError("入力形式を確認してください。");
  return body;
}

export async function rows(env, sql, ...values) {
  const { results } = await env.DB.prepare(sql).bind(...values).all();
  return results;
}

export async function settings(env, ...keys) {
  return Object.fromEntries((await rows(env,
    `SELECT key, value FROM settings WHERE key IN (${keys.map(() => "?").join(",")})`, ...keys
  )).map(({ key, value }) => [key, value]));
}
