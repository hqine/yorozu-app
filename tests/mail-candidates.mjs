import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {extractPdf} from "../scripts/arrangement-pdf.mjs";
import {listMailCandidates, pollArrangements, reviewCandidatePdf} from "../src/mail-candidates.js";
import {hashToken} from "../src/shared.js";
import {extractArrangement} from "../src/arrangement-fields.js";

const folder = process.argv[2] ?? ".wrangler";
const attachment = readFileSync(folder + "/arrangement-test.pdf").toString("base64url");
const image = readFileSync(folder + "/arrangement-image.pdf").toString("base64url");
const initial = process.cpuUsage();
const text = await extractPdf(attachment);
const elapsed = process.cpuUsage(initial);
const start = process.cpuUsage();
await extractPdf(attachment);
const warm = process.cpuUsage(start);
console.log(`PDF CPU in Node, cold ${(elapsed.user+elapsed.system)/1000} ms, warm ${(warm.user+warm.system)/1000} ms`);
assert.match(text,/現場名：匿名現場/);
assert.equal(await extractPdf(image),"");

const sql = new DatabaseSync(":memory:");
sql.exec("PRAGMA foreign_keys=ON");
for (const migration of ["0001_initial","0002_screens","0003_map_indexes","0004_bulk_import","0005_report_and_site_categories","0006_mail_candidates"]) {
  sql.exec(readFileSync(`migrations/${migration}.sql`,"utf8"));
}
function bind(query,params) {
  return {
    first: async () => sql.prepare(query).get(...params),
    all: async () => ({results:sql.prepare(query).all(...params)}),
    run: async () => ({meta:sql.prepare(query).run(...params)}),
  };
}
const DB = {
  prepare: (query) => ({...bind(query,[]),bind:(...params) => bind(query,params)}),
  async batch(statements) {
    sql.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sql.exec("COMMIT");
      return results;
    } catch (error) { sql.exec("ROLLBACK"); throw error; }
  },
};
const env = {DB,ARRANGEMENT_MAIL_FROM:"dispatch@example.test",ARRANGEMENT_MAIL_SUBJECT:"工事手配",
  GMAIL_READ_CLIENT_ID:"local",GMAIL_READ_CLIENT_SECRET:"local",GMAIL_READ_REFRESH_TOKEN:"local"};
const ids = ["ordinary","rescheduled","broken","image"];
globalThis.fetch = async (url,init) => {
  const target = new URL(url);
  if (target.host === "oauth2.googleapis.com") return Response.json({access_token:"test"});
  assert.equal(target.host,"gmail.googleapis.com");
  assert.equal(init.method,undefined,"no Gmail writes or sends");
  if (target.pathname.endsWith("/messages")) {
    assert.match(target.searchParams.get("q"),/from:dispatch@example\.test subject:"工事手配"/);
    return Response.json({messages:ids.map((id) => ({id}))});
  }
  if (target.pathname.includes("/attachments/")) {
    const id = target.pathname.split("/").at(-3);
    return Response.json({data:id === "broken" ? "?" : id === "image" ? image : attachment});
  }
  const id = target.pathname.split("/").at(-1);
  const subject = id === "rescheduled" ? "工事手配 日程変更" : "工事手配";
  const body = id === "rescheduled" ? "作業日：2026年12月5日" : "現場名：匿名現場";
  return Response.json({internalDate:"1796250000000",payload:{
    headers:[{name:"From",value:"配車 <dispatch@example.test>"},{name:"Subject",value:subject}],
    parts:[
      {mimeType:"text/plain",body:{data:Buffer.from(body).toString("base64url")}},
      {mimeType:"application/pdf",filename:"anonymous.pdf",body:{size:2048,attachmentId:"pdf"}},
    ],
  }});
};
for (let i=0;i<5;i++) await pollArrangements(env,1796251000 + i*300,extractPdf);
const candidates = await (await listMailCandidates(env)).json();
assert.equal(candidates.length,4);
const get = (id) => candidates.find(({message_id}) => message_id === id);
assert.equal(get("ordinary").issues.length,0);
assert.equal(get("ordinary").fields.planned_end_time.value,"10:30");
assert.deepEqual(get("ordinary").fields.site_name.evidence.map(({source}) => source),["本文","PDF 1 anonymous.pdf"]);
assert.equal(get("rescheduled").fields.work_date.value,null);
assert.ok(get("rescheduled").issues.some(({kind}) => kind === "change"));
assert.ok(get("rescheduled").issues.some(({kind}) => kind === "ambiguous"));
assert.ok(get("broken").issues.some(({kind}) => kind === "pdfFailure"));
assert.ok(get("image").issues.some(({kind}) => kind === "noText"));
assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM jobs").get().count,0);
assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM mail_candidates").get().count,4);
assert.equal(extractArrangement([{label:"本文",text:"作業日：12/4"}]).fields.work_date.value,null);

// Verify the deployable Free configuration avoids server-side PDF processing.
ids.push("browser");
await pollArrangements(env,1796253000);
const afterPoll = await (await listMailCandidates(env)).json();
assert.ok(afterPoll.find(({message_id}) => message_id === "browser").issues.some(({kind}) => kind === "pdfPending"));
const review = new Request("http://localhost/test",{method:"POST",body:JSON.stringify({id:"browser",pdfs:[{id:"pdf",text}]})});
assert.equal((await reviewCandidatePdf(review,env)).status,200);
assert.equal((await (await listMailCandidates(env)).json()).find(({message_id}) => message_id === "browser").fields.engineer.value,"検証員B");
assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM jobs").get().count,0);
console.log("normal, duplicate, date change, failed/image PDF, browser review: passed");

const {adminRoute} = await import("../src/admin.js");
const administrator = {id:"admin-test",line_user_id:"line-test",verified_line_user_id:"line-test"};
env.ADMIN_LINE_USER_ID = administrator.line_user_id;
sql.prepare("INSERT INTO members (id,line_user_id,name,seniority) VALUES(?,?,?,?)")
  .run(administrator.id,administrator.line_user_id,"検証管理者",1);
const confirm = (source_message_id,reviewed) => adminRoute(new Request("http://localhost/api/admin/jobs",{
  method:"POST",
  body:JSON.stringify({source_message_id,reviewed,new_site_name:"匿名現場",new_site_location:"架空町1",
    work_date:"2026-12-04",start_time:"08:30",planned_end_time:"10:30",engineer:"検証員B",instructions:"養生確認",members:[]}),
}),env,"/api/admin/jobs",administrator);
await assert.rejects(confirm("ordinary",undefined),/原文と照合/);
assert.equal((await confirm("ordinary","yes")).status,200);
await assert.rejects(confirm("ordinary","yes"),/UNIQUE constraint/);
await assert.rejects(confirm("rescheduled","yes"),/変更・取消/);
const job = sql.prepare("SELECT work_date,planned_end_time,engineer,instructions FROM jobs").get();
assert.deepEqual({...job},{work_date:"2026-12-04",planned_end_time:"10:30",engineer:"検証員B",instructions:"養生確認"});
assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM sites").get().count,1);
console.log("review required, explicit confirmation, no overwrite or duplicate: passed");

const {default:worker} = await import("../src/worker.js");
const {runIntake} = await import("../scripts/mail-intake-runner.mjs");
ids.push("automatic");
await pollArrangements(env,1796253300);
const runnerToken = "c".repeat(64);
env.ARRANGEMENT_RUNNER_TOKEN_HASH = await hashToken(runnerToken);
env.LINE_CHANNEL_ID = "fixture";
const prefix = "https://test.example/api/intake-runner/";
assert.equal((await worker.fetch(new Request(prefix + "next"),env)).status,401);
const api = async (route,data) => {
  const response = await worker.fetch(new Request(prefix + route,{
    method:data ? "POST" : "GET",
    headers:{Authorization:"Bearer " + runnerToken},
    body:data ? JSON.stringify(data) : undefined,
  }),env);
  assert.equal(response.status,200);
  return response.json();
};
assert.equal(await runIntake(api),1);
assert.equal(await runIntake(api),0);
assert.equal((await api("result",{id:"automatic",pdfs:[]})).skipped,true);
const automatic = (await (await listMailCandidates(env)).json()).find(({message_id}) => message_id === "automatic");
assert.equal(automatic.fields.engineer.value,"検証員B");
assert.equal(automatic.issues.length,0);
assert.equal(sql.prepare("SELECT COUNT(*) AS count FROM jobs").get().count,1);
console.log("authenticated external runner automatically completes PDF candidates without writing jobs: passed");
