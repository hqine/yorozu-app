import { bodyOf, encoder, hashToken, InputError, json } from "./shared.js";

const pairingLifetime = 180;
const cookie = "__Host-yorozu-pair";
const seconds = () => Math.floor(Date.now()/1000);
const pairCookie = (value,age) => `${cookie}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;

export function officeRoles(member,env) {
  const root = Boolean(member && env.ADMIN_LINE_USER_ID && member.line_user_id === env.ADMIN_LINE_USER_ID);
  const admin = Boolean(root || member?.role_admin);
  return {worker:Boolean(member && (member.role_worker ?? 1)),office:Boolean(member?.role_office),admin,root};
}

export function requireAdmin(member,env) {
  if (!member) throw new InputError("LINEでログインしてください。",401);
  if (!officeRoles(member,env).admin) throw new InputError("管理者権限が必要です。",403);
  if (!member.line_user_id || member.verified_line_user_id !== member.line_user_id) {
    throw new InputError("管理者エリアを開くにはLINEで本人確認してください。",401);
  }
}

async function signature(value,env) {
  if (!/^[a-f0-9]{64}$/.test(env.OFFICE_PAIR_KEY ?? "")) throw new InputError("PCログインは未設定です。",503);
  const key = await crypto.subtle.importKey("raw",encoder.encode(env.OFFICE_PAIR_KEY),
    {name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
  return {key,data:encoder.encode("office-pair:" + value)};
}

async function newPair(request,env) {
  const secret = crypto.randomUUID() + "-" + crypto.randomUUID();
  const hash = await hashToken(secret);
  const until = seconds()+pairingLifetime;
  const value = hash + "." + until;
  const {key,data} = await signature(value,env);
  const proof = encodeHex(new Uint8Array(await crypto.subtle.sign("HMAC",key,data)));
  const url = new URL("/office/authorize",request.url);
  url.searchParams.set("challenge",value+"."+proof);
  return json({url:url.href,code:hash.slice(-6),expiresAt:until},200,{"Set-Cookie":pairCookie(secret,pairingLifetime)});
}

const encodeHex = (bytes) => Array.from(bytes, n => n.toString(16).padStart(2,"0")).join("");

async function approve(request,env,member) {
  if (!officeRoles(member,env).office) throw new InputError("事務作業の権限がありません。",403);
  const {challenge} = await bodyOf(request);
  const match = /^([a-f0-9]{64})\.(\d{10})\.([a-f0-9]{64})$/.exec(challenge);
  const now = seconds();
  if (!match || +match[2] <= now || +match[2] > now+pairingLifetime) throw new InputError("QRコードの期限が切れました。",410);
  const [,hash,until,proof] = match;
  const {key,data} = await signature(hash+"."+until,env);
  if (!await crypto.subtle.verify("HMAC",key,Uint8Array.from(proof.match(/../g), v => parseInt(v,16)),data)) {
    throw new InputError("QRコードを確認してください。",403);
  }
  const [,result] = await env.DB.batch([
    env.DB.prepare("DELETE FROM office_pairs WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT OR IGNORE INTO office_pairs (challenge,member_id,expires_at) VALUES (?,?,?)").bind(hash,member.id,+until),
  ]);
  if (!result.meta.changes) throw new InputError("このQRコードは承認済みです。",409);
  return json({ok:true});
}

async function redeem(request,env,issueSession) {
  const secret = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-yorozu-pair=([a-f0-9-]{73})(?:;|$)/)?.[1];
  if (!secret) throw new InputError("PCでQRコードを再表示してください。",410);
  const pair = await env.DB.prepare(`UPDATE office_pairs SET used=1 WHERE challenge=? AND used=0 AND expires_at>?
    RETURNING member_id`).bind(await hashToken(secret),seconds()).first();
  if (!pair) return json({waiting:true},202);
  const member = await env.DB.prepare("SELECT * FROM members WHERE id=? AND active=1").bind(pair.member_id).first();
  if (!officeRoles(member,env).office) throw new InputError("事務作業の権限がありません。",403);
  const response = await issueSession(request,env,member);
  response.headers.append("Set-Cookie",pairCookie("",0));
  return response;
}

export async function officePair(request,env,path,getMember,issueSession) {
  if (request.method !== "POST") throw new InputError("許可されていない操作です。",405);
  if (path === "start") return newPair(request,env);
  if (path === "approve") return approve(request,env,await getMember(request,env));
  if (path === "redeem") return redeem(request,env,issueSession);
  throw new InputError("ページが見つかりません。",404);
}
