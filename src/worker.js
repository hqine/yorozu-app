import { demoMember, kojimaDemoApi, requireDemo } from "./kojima-demo.js";
import { intakeRunner } from "./intake-runner.js";
import { adminRoute } from "./admin.js";
import { listMailCandidates, pollArrangements, reviewCandidatePdf } from "./mail-candidates.js";
import { mailAdmin } from "./import-mail.js";
import { mapRoute } from "./map.js";
import { officeRoles, officePair, requireAdmin } from "./office-auth.js";
import { officeApi, officePreview } from "./office.js";
import { reportsRoute } from "./reports.js";
import { bodyOf, dateIsValid, hashToken, InputError, json, rows } from "./shared.js";

const sessionLifetime = 8 * 60 * 60;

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
    roles: officeRoles(member,env),
    demo: demoMember(member,env),
    isAdmin: officeRoles(member,env).admin,
  };
}

function credential(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 8192 && /^[!-~]+$/.test(value);
}

async function lineResponse(url, options) {
  const response = await fetch(url, { ...options, redirect:"manual" });
  if (response.status >= 500 || response.status === 429) {
    throw new InputError("LINE認証に一時的に接続できません。", 503);
  }
  return response.ok ? response.json() : null;
}

async function verifyLineIdentity(body, env) {
  if (credential(body.idToken)) {
    const identity = await lineResponse("https://api.line.me/oauth2/v2.1/verify", {
      method:"POST",
      body:new URLSearchParams({id_token:body.idToken,client_id:env.LINE_CHANNEL_ID}),
    });
    if (typeof identity?.sub === "string" && identity.aud === env.LINE_CHANNEL_ID) return identity.sub;
  }
  if (credential(body.accessToken)) {
    const token = await lineResponse("https://api.line.me/oauth2/v2.1/verify?" +
      new URLSearchParams({access_token:body.accessToken}));
    if (token?.client_id === env.LINE_CHANNEL_ID && Number.isFinite(token.expires_in) && token.expires_in > 0) {
      const profile = await lineResponse("https://api.line.me/v2/profile", {
        headers:{Authorization:"Bearer " + body.accessToken},
      });
      if (typeof profile?.userId === "string" && profile.userId) return profile.userId;
    }
  }
  throw new InputError("LINE認証に失敗しました。LINEアプリから開き直してください。",401);
}

async function login(request, env) {
  const body = await bodyOf(request);
  if (!credential(body.idToken) && !credential(body.accessToken)) {
    throw new InputError("LINEの認証情報を取得できませんでした。",400);
  }
  const lineUserId = await verifyLineIdentity(body,env);
  const findMember = env.DB.prepare(
    "SELECT * FROM members WHERE line_user_id = ? AND active = 1",
  ).bind(lineUserId);
  let member = await findMember.first();
  if (!member && env.ADMIN_LINE_USER_ID && lineUserId === env.ADMIN_LINE_USER_ID) {
    await env.DB.prepare(`INSERT OR IGNORE INTO members (id,line_user_id,name,seniority)
      VALUES (?,?,?,1)`).bind(crypto.randomUUID(), lineUserId, "ハイネ").run();
    member = await findMember.first();
  }
  if (!member) {
    return json({ error: "登録済みのメンバーのみ利用できます。" }, 403);
  }
  return issueSession(request,env,member,lineUserId);
}

async function issueSession(request,env,member,verifiedLineId = null) {
  const token = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const previousToken = readToken(request);
  const now = Math.floor(Date.now() / 1000);
  const statements = [
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT INTO sessions (token_hash,member_id,expires_at,verified_line_user_id) VALUES (?,?,?,?)").bind(
      await hashToken(token), member.id, now + sessionLifetime, verifiedLineId,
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
    `SELECT members.*,sessions.verified_line_user_id
     FROM sessions JOIN members ON members.id = sessions.member_id
     WHERE token_hash = ? AND expires_at > ? AND members.active = 1`,
  ).bind(await hashToken(token), Math.floor(Date.now() / 1000)).first();
}

async function getJobs(url, env) {
  const from = url.searchParams.get("from");
  const through = url.searchParams.get("through") ?? from;
  if (!dateIsValid(from) || !dateIsValid(through) ||
      through < from || Date.parse(through) - Date.parse(from) > 30 * 86400000) {
    return json({ error: "31日以内の日付範囲を指定してください。" }, 400);
  }
  const { results } = await env.DB.prepare(
    `SELECT jobs.id, work_date, start_time, sites.name AS site_name,
            nearest_station, COALESCE(jobs.job_address,sites.location) AS location, contractor_company, jobs.contractor_name, jobs.planned_end_time, jobs.engineer, jobs.instructions,
            members.id AS member_id, members.name AS member_name, members.seniority
     FROM jobs JOIN sites ON sites.id = jobs.site_id
     LEFT JOIN assignments ON assignments.job_id = jobs.id
     LEFT JOIN members ON members.id = assignments.member_id
     WHERE work_date BETWEEN ? AND ? AND jobs.archived = 0
     ORDER BY work_date, start_time, jobs.id, assignments.position`,
  ).bind(from, through).all();
  const jobs = new Map();
  for (const { member_id, member_name, seniority, ...row } of results) {
    if (!jobs.has(row.id)) jobs.set(row.id, { ...row, members: [] });
    if (member_id !== null) jobs.get(row.id).members.push({ id: member_id, name: member_name, seniority });
  }
  return json([...jobs.values()]);
}

async function officePage(request,env,url) {
  if (request.method !== "GET") throw new InputError("許可されていない操作です。",405);
  const path = url.pathname.replace(/\/$/,"");
  if (!["/office","/office/authorize","/office/preview"].includes(path)) {
    throw new InputError("ページが見つかりません。",404);
  }
  const member = await getMember(request,env);
  let asset = "/office-login";
  let status = 401;
  if (member) {
    const access = path === "/office/preview" ? (await officePreview(env,member)).length : officeRoles(member,env).office;
    if (!access) throw new InputError("閲覧権限がありません。",403);
    if (path !== "/office/authorize") asset = "/office-shell";
    status = 200;
  }
  const page = await env.ASSETS.fetch(new URL(asset,url));
  const headers = new Headers(page.headers);
  headers.set("Cache-Control","no-store");
  headers.set("Referrer-Policy","no-referrer");
  headers.set("X-Frame-Options","DENY");
  return new Response(page.body,{status:page.ok ? status : page.status,headers});
}

async function route(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/api/health") {
    return json({ ok: true });
  }
  if (url.pathname === "/demo" || url.pathname.startsWith("/demo/")) {
    const path = url.pathname.replace(/\/$/,"");
    if (request.method !== "GET" || !["/demo","/demo/office","/demo/today","/demo/calendar","/demo/report"].includes(path)) {
      throw new InputError("ページが見つかりません。",404);
    }
    let status = 200;
    let asset = ["/demo","/demo/office"].includes(path) ? "/office-shell" : "/";
    try { requireDemo(await getMember(request,env),env); }
    catch (error) {
      if (error.status !== 401) throw error;
      status = 401;
      asset = "/office-login";
    }
    const page = await env.ASSETS.fetch(new URL(asset,url));
    const headers = new Headers(page.headers);
    headers.set("Cache-Control","no-store");
    headers.set("Referrer-Policy","no-referrer");
    headers.set("X-Frame-Options","DENY");
    return new Response(page.body,{status:page.ok ? status : page.status,headers});
  }
  if (["/admin","/admin/"].includes(url.pathname)) {
    if (request.method !== "GET") throw new InputError("許可されていない操作です。",405);
    let asset = "/";
    let status = 200;
    try { requireAdmin(await getMember(request,env),env); }
    catch (error) {
      if (error.status !== 401) throw error;
      asset = "/office-login";
      status = 401;
    }
    const page = await env.ASSETS.fetch(new URL(asset,url));
    const headers = new Headers(page.headers);
    headers.set("Cache-Control","no-store");
    headers.set("X-Frame-Options","DENY");
    return new Response(page.body,{status:page.ok ? status : page.status,headers});
  }
  if (url.pathname === "/office" || url.pathname.startsWith("/office/")) return officePage(request,env,url);
  if (/^\/office-(?:shell|login)(?:\.html)?\/?$/.test(url.pathname)) throw new InputError("ページが見つかりません。",404);
  if (!url.pathname.startsWith("/api/")) {
    if (env.ASSETS && request.method === "GET") {
      if (["/","/report","/today","/calendar","/qa","/sites","/map"].includes(url.pathname)) {
        return env.ASSETS.fetch(new URL("/", url));
      }
      return env.ASSETS.fetch(request);
    }
    throw new InputError("ページが見つかりません。", 404);
  }
  if (request.method === "GET" && url.pathname === "/api/config") {
    return json({ liffId: env.LINE_LIFF_ID ?? "" });
  }
  if (!["GET", "POST"].includes(request.method)) throw new InputError("許可されていない操作です。", 405);
  if (!env.DB || !env.LINE_CHANNEL_ID) {
    return json({ error: "LINE・データベースの接続設定が必要です。" }, 503);
  }
  if (url.pathname.startsWith("/api/intake-runner/")) return intakeRunner(request,env,url);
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
  if (url.pathname.startsWith("/api/office/pair/")) {
    return officePair(request,env,url.pathname.slice("/api/office/pair/".length),getMember,issueSession);
  }
  const member = await getMember(request, env);
  if (!member) throw new InputError("LINEからログインしてください。", 401);
  if (url.pathname === "/api/session" && request.method === "GET") return json(profile(member, env));
  if (url.pathname.startsWith("/api/demo/")) return kojimaDemoApi(request,env,member,url);
  if (url.pathname.startsWith("/api/office/")) {
    return officeApi(request,env,url.pathname.slice("/api/office/".length),member,url);
  }
  if (!officeRoles(member,env).worker && !url.pathname.startsWith("/api/admin/")) {
    throw new InputError("作業員の権限がありません。",403);
  }
  if (url.pathname === "/api/jobs" && request.method === "GET") return getJobs(url, env);
  if (url.pathname === "/api/members" && request.method === "GET") return json(await rows(env,
    "SELECT id,name,seniority FROM members WHERE active=1 ORDER BY seniority,name,id"));
  if (url.pathname === "/api/qa" && request.method === "GET") return json(await rows(env,
    "SELECT q.*,c.name AS category FROM questions q LEFT JOIN question_categories c ON q.category_id=c.id WHERE q.awaiting_answer=0 AND length(trim(q.answer))>0 ORDER BY c.name,q.question"));
  if (url.pathname === "/api/sites" && request.method === "GET") return json(await rows(env,
    `SELECT s.id,s.name,s.location,s.nearest_station,s.cautions,n.contractor_name,n.personality,n.compatibility,n.product_known,n.product_notes,n.content,c.name AS category
    FROM sites s LEFT JOIN site_notes n ON n.site_id=s.id LEFT JOIN site_note_categories c ON c.id=n.category_id AND c.active=1 WHERE s.active=1 ORDER BY s.name,n.contractor_name`));
  if (url.pathname === "/api/reports") return reportsRoute(request, env, member);
  if (url.pathname.startsWith("/api/map/")) return mapRoute(request, env, url.pathname, member);
  if (url.pathname.startsWith("/api/admin/")) {
    return adminRoute(request, env, url.pathname, member,
      (request,env,section) => {
        if (section === "mail-candidates" && request.method === "GET") return listMailCandidates(env);
        if (section === "mail-candidate-pdf" && request.method === "POST") return reviewCandidatePdf(request,env);
        return mailAdmin(request,env,section);
      });
  }
  return json({ error: "ページが見つかりません。" }, 404);
}

export default {
  async scheduled(controller,env) {
    await pollArrangements(env,Math.floor(controller.scheduledTime / 1000));
  },
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof InputError) return json({ error: error.message }, error.status);
      if (/UNIQUE constraint failed/.test(error?.message)) return json({ error: "同じIDや名前のデータが登録されています。" }, 409);
      if (/FOREIGN KEY constraint failed/.test(error?.message)) return json({ error: "関連データの選択を確認してください。" }, 400);
      return json({ error: "処理に失敗しました。時間をおいて再度お試しください。" }, 503);
    }
  },
};
