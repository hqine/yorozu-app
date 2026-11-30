const sessionLifetime = 8 * 60 * 60;
const encoder = new TextEncoder();

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

async function hashToken(token) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sessionCookie(token, maxAge) {
  return `__Host-yorozu=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

function readToken(request) {
  return request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-yorozu=([a-f0-9-]{73})(?:;|$)/)?.[1];
}

function profile(member, env) {
  return {
    id: member.id,
    name: member.name,
    isAdmin: Boolean(env.ADMIN_LINE_USER_ID && member.line_user_id === env.ADMIN_LINE_USER_ID),
  };
}

async function login(request, env) {
  const body = await request.json().catch(() => null);
  if (typeof body?.idToken !== "string" || !body.idToken || body.idToken.length > 8192) {
    return json({ error: "LINEの認証情報を取得できませんでした。" }, 400);
  }
  const verification = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    body: new URLSearchParams({ id_token: body.idToken, client_id: env.LINE_CHANNEL_ID }),
  });
  if (!verification.ok) {
    if (verification.status >= 500 || verification.status === 429) {
      return json({ error: "LINE認証に一時的に接続できません。" }, 503);
    }
    return json({ error: "LINE認証に失敗しました。" }, 401);
  }
  const identity = await verification.json();
  if (typeof identity.sub !== "string" || identity.aud !== env.LINE_CHANNEL_ID) {
    return json({ error: "LINE認証に失敗しました。" }, 401);
  }
  const member = await env.DB.prepare(
    "SELECT id, name, line_user_id FROM members WHERE line_user_id = ? AND active = 1",
  ).bind(identity.sub).first();
  if (!member) {
    return json({ error: "登録済みのメンバーのみ利用できます。" }, 403);
  }
  const token = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const previousToken = readToken(request);
  const now = Math.floor(Date.now() / 1000);
  const statements = [
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(
      await hashToken(token), member.id, now + sessionLifetime,
    ),
  ];
  if (previousToken) {
    statements.push(env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hashToken(previousToken)));
  }
  await env.DB.batch(statements);
  return json(profile(member, env), 200, { "Set-Cookie": sessionCookie(token, sessionLifetime) });
}

async function getMember(request, env) {
  const token = readToken(request);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT members.id, members.name, members.line_user_id
     FROM sessions JOIN members ON members.id = sessions.member_id
     WHERE token_hash = ? AND expires_at > ? AND members.active = 1`,
  ).bind(await hashToken(token), Math.floor(Date.now() / 1000)).first();
}

async function getJobs(url, env) {
  const from = url.searchParams.get("from");
  const through = url.searchParams.get("through") ?? from;
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const start = Date.parse(from);
  const end = Date.parse(through);
  if (!datePattern.test(from) || !datePattern.test(through) ||
      !Number.isFinite(start) || !Number.isFinite(end) ||
      new Date(start).toISOString().slice(0, 10) !== from ||
      new Date(end).toISOString().slice(0, 10) !== through ||
      end < start || end - start > 30 * 86400000) {
    return json({ error: "31日以内の日付範囲を指定してください。" }, 400);
  }
  const { results } = await env.DB.prepare(
    `SELECT jobs.id, work_date, start_time, sites.name AS site_name,
            nearest_station, location, contractor_company, jobs.contractor_name,
            members.id AS member_id, members.name AS member_name
     FROM jobs JOIN sites ON sites.id = jobs.site_id
     LEFT JOIN assignments ON assignments.job_id = jobs.id
     LEFT JOIN members ON members.id = assignments.member_id
     WHERE work_date BETWEEN ? AND ? AND jobs.archived = 0
     ORDER BY work_date, start_time, jobs.id, assignments.position`,
  ).bind(from, through).all();
  const jobs = new Map();
  for (const { member_id, member_name, ...row } of results) {
    if (!jobs.has(row.id)) jobs.set(row.id, { ...row, members: [] });
    if (member_id !== null) jobs.get(row.id).members.push({ id: member_id, name: member_name });
  }
  return json([...jobs.values()]);
}

async function route(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/health") {
    return json({ ok: true });
  }
  if (!env.DB || !env.LINE_CHANNEL_ID) {
    return json({ error: "LINE・データベースの接続設定が必要です。" }, 503);
  }
  if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
    return json({ error: "リクエストを確認できませんでした。" }, 403);
  }
  if (request.method === "POST" && url.pathname === "/api/session") {
    return login(request, env);
  }
  if (request.method === "POST" && url.pathname === "/api/logout") {
    const token = readToken(request);
    if (token) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
    }
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  }
  if (request.method === "GET" && url.pathname === "/api/session") {
    const member = await getMember(request, env);
    return member ? json(profile(member, env)) : json({ error: "LINEからログインしてください。" }, 401);
  }
  if (request.method === "GET" && url.pathname === "/api/jobs") {
    if (!await getMember(request, env)) return json({ error: "LINEからログインしてください。" }, 401);
    return getJobs(url, env);
  }
  return json({ error: "ページが見つかりません。" }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch {
      return json({ error: "処理に失敗しました。時間をおいて再度お試しください。" }, 503);
    }
  },
};
