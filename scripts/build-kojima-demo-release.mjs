import { copyFile, readFile, writeFile, mkdir } from "node:fs/promises";

const stage = ".wrangler/kojima-release";
const privateFiles = ".wrangler/kojima-private";
const read = (path) => readFile(path,"utf8");
const write = (path,data) => writeFile(path,data,{mode:0o600});
const assets = stage+"/public";
const base = stage+"/baseline";
await mkdir(base,{recursive:true,mode:0o700});
for (const file of ["app.js","index.html"]) {
  try { await read(base+"/"+file); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    await copyFile(assets+"/"+file,base+"/"+file);
  }
}
function replaceOnce(source,pattern,value) {
  if (source.split(pattern).length !== 2) throw new Error("稼働中の配信コードとの照合が必要です。");
  return source.replace(pattern,value);
}

const index = await read(base+"/index.html");
const originalApp = await read(base+"/app.js");
await write(assets+"/index.html",replaceOnce(index,'src="/app.js?v=map-backgrounds-2"', 'src="/app.js?v=kojima-entry-2"'));
await write(assets+"/app.js",replaceOnce(originalApp,'  document.title = "よろず社内ポータル";',`  if (member.demo) menu.append(el("a",{href:"/demo/office"},"事務デモ"));
  document.title = "よろず社内ポータル";`));
await write(assets+"/demo-index.html",replaceOnce(index,'src="/app.js?v=map-backgrounds-2"','src="/demo-app.js?v=3"'));
await write(assets+"/demo-app.js",(await read("public/app.js")).replace("./report-format.js","./demo-report-format.js"));
await copyFile("public/report-format.js",assets+"/demo-report-format.js");
for (const file of ["office-shell.html","office-login.html","office-login.js","office.js","office-calendar.js","office.css","pdf-browser.js"]) {
  await copyFile("public/"+file,assets+"/"+file);
}
await write(stage+"/legacy.mjs",(await read(privateFiles+"/live-worker.mjs"))+"\nexport { getMember };\n");
await copyFile(privateFiles+"/source.pdf",stage+"/source.pdf");
const {line_user_id} = JSON.parse(await read(privateFiles+"/identity.json"));
if (!/^U[0-9a-f]{32}$/i.test(line_user_id)) throw new Error("LINE識別子を確認してください。");
const snapshot = await read(privateFiles+"/case.json");
JSON.parse(snapshot);
await write(stage+"/secrets.json",JSON.stringify({KOJIMA_DEMO_CASE:snapshot,KOJIMA_DEMO_LINE_USER_ID:line_user_id}));

await write(stage+"/worker.mjs",`
import legacy, { getMember } from "./legacy.mjs";
import pdf from "./source.pdf";
import { demoMember, requireDemo, kojimaDemoApi } from "../../src/kojima-demo.js";
import { InputError, json } from "../../src/shared.js";

const pages = new Map([
  ["/demo","/office-shell"],["/demo/office","/office-shell"],
  ["/demo/today","/demo-index"],["/demo/calendar","/demo-index"],["/demo/report","/demo-index"],
]);

async function legacyMember(request,env) {
  const member = await getMember(request,env);
  // The deployed portal issues these sessions exclusively after server-side LINE verification.
  return member && {...member,verified_line_user_id:member.line_user_id};
}

export default {
  ...legacy,
  async fetch(request,env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\\/$/,"");
    try {
      if (/^\\/(?:demo-index|office-shell|office-login)(?:\\.html)?$/.test(path)) {
        return json({error:"ページが見つかりません。"},404);
      }
      if (url.pathname.startsWith("/api/demo/")) {
        return await kojimaDemoApi(request,{...env,KOJIMA_DEMO_PDF:pdf},await legacyMember(request,env),url);
      }
      if (path === "/demo" || path.startsWith("/demo/")) {
        if (!pages.has(path) || request.method !== "GET") return json({error:"ページが見つかりません。"},404);
        let asset = pages.get(path);
        let status = 200;
        try { requireDemo(await legacyMember(request,env),env); }
        catch (error) {
          if (error.status !== 401) throw error;
          asset = "/office-login";
          status = 401;
        }
        const response = await env.ASSETS.fetch(new URL(asset,url));
        const headers = new Headers(response.headers);
        headers.set("Cache-Control","no-store");
        headers.set("Referrer-Policy","no-referrer");
        headers.set("X-Frame-Options","DENY");
        return new Response(response.body,{status:response.ok ? status : response.status,headers});
      }
      const response = await legacy.fetch(request,env);
      if (path !== "/api/session" || !response.ok || !env.KOJIMA_DEMO_LINE_USER_ID) return response;
      const profile = await response.clone().json();
      const member = await env.DB.prepare("SELECT line_user_id FROM members WHERE id=? AND active=1").bind(profile.id).first();
      if (!demoMember(member,env)) return response;
      return Response.json({...profile,demo:true},{status:response.status,headers:response.headers});
    } catch (error) {
      if (error instanceof InputError) return json({error:error.message},error.status);
      return json({error:"事務デモを読み込めませんでした。"},503);
    }
  },
};
`);
await write(stage+"/wrangler.toml",`
name = "yorozu-app"
main = "worker.mjs"
compatibility_date = "2026-11-30"
workers_dev = true
keep_vars = true

[assets]
directory = "public"
binding = "ASSETS"
run_worker_first = ["/api/*", "/demo", "/demo/*", "/demo-index*", "/office-shell*", "/office-login*"]

[[d1_databases]]
binding = "DB"
database_name = "yorozu-app"
database_id = "911aa0cb-03d2-4a37-bc1d-f15549fe82a9"

[[rules]]
type = "Data"
globs = ["**/*.pdf"]
fallthrough = true
`);
