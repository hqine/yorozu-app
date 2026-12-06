import { mailAdmin } from "./import-mail.js";
import { pendingPdf, reviewCandidatePdf } from "./mail-candidates.js";
import { hashToken, InputError, json } from "./shared.js";

async function authorized(request,env) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const expected = env.ARRANGEMENT_RUNNER_TOKEN_HASH;
  if (!token || !/^[a-f0-9]{64}$/.test(expected ?? "")) return false;
  const actual = await hashToken(token);
  let diff = 0;
  for (let i=0;i<64;i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function intakeRunner(request,env,url) {
  if (!await authorized(request,env)) throw new InputError("利用権限がありません。",401);
  const route = url.pathname;
  if (request.method === "GET" && route === "/api/intake-runner/next") {
    const candidate = await env.DB.prepare(`SELECT message_id FROM mail_candidates WHERE ${pendingPdf}
      ORDER BY received_at,message_id LIMIT 1`).first();
    return json({id:candidate?.message_id ?? null});
  }
  if (request.method === "POST" && route === "/api/intake-runner/result") {
    return reviewCandidatePdf(request,env,{automatic:true});
  }
  if (request.method === "GET" && route === "/api/intake-runner/pdf") {
    const id = url.searchParams.get("id");
    if (!id || !await env.DB.prepare(`SELECT 1 FROM mail_candidates WHERE message_id=? AND ${pendingPdf}`).bind(id).first()) {
      throw new InputError("読み取り待ちの候補が見つかりません。",404);
    }
    const response = await mailAdmin(request,env,"mail");
    if (url.searchParams.has("attachment")) return response;
    const {pdfs} = await response.json();
    return json({pdfs});
  }
  throw new InputError("ページが見つかりません。",404);
}
