import assert from "node:assert/strict";
import {readdirSync,readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import worker from "../src/worker.js";
import {hashToken} from "../src/shared.js";

const sql = new DatabaseSync(":memory:");
sql.exec("PRAGMA foreign_keys=ON");
for (const file of readdirSync("migrations").filter(file => file.endsWith(".sql")).sort()) {
  sql.exec(readFileSync("migrations/"+file,"utf8"));
}
function statement(query,params) {
  const prepared = sql.prepare(query);
  return {
    first:async () => prepared.get(...params),
    all:async () => ({results:prepared.all(...params)}),
    run:async () => ({meta:prepared.run(...params)}),
    bind:(...args) => statement(query,args),
  };
}
const DB = {
  prepare:(query) => statement(query,[]),
  async batch(items) {
    sql.exec("BEGIN");
    try {
      const result = [];
      for (const item of items) result.push(await item.run());
      sql.exec("COMMIT");
      return result;
    } catch (error) { sql.exec("ROLLBACK"); throw error; }
  },
};
const identity = Object.fromEntries(["root","clerk","worker","other","extra","inactive"].map((id,index) => [id,"U"+String(index).repeat(32)]));
const cookies = {};
const names = {root:"管理者",clerk:"事務班",worker:"作業員A",other:"作業員B",extra:"作業員C",inactive:"未承認"};
for (const id in identity) {
  sql.prepare("INSERT INTO members (id,name,line_user_id,seniority,active,role_office) VALUES (?,?,?,1,?,?)")
    .run(id,names[id],identity[id],+(id !== "inactive"),+(id === "clerk"));
  const token = crypto.randomUUID()+"-"+crypto.randomUUID();
  sql.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(await hashToken(token),id,Math.floor(Date.now()/1000)+3600,identity[id]);
  cookies[id] = "__Host-yorozu="+token;
}
const env = {
  DB, LINE_CHANNEL_ID:"123", ADMIN_LINE_USER_ID:identity.root, OFFICE_PAIR_KEY:"ab".repeat(32),
  OFFICE_GMAIL_MESSAGE_ID:"target", GMAIL_READ_CLIENT_ID:"gmail", GMAIL_READ_CLIENT_SECRET:"secret",
  GMAIL_READ_REFRESH_TOKEN:"mock", OFFICE_TEST_SHEET_ID:"test-sheet", OFFICE_TEST_DRIVE_FOLDER_ID:"test-folder",
  OFFICE_SHEETS_CLIENT_ID:"sheets", OFFICE_SHEETS_CLIENT_SECRET:"secret", OFFICE_SHEETS_REFRESH_TOKEN:"mock",
  ASSETS:{fetch:(url) => new Response(new URL(url).pathname)},
};
const header = ["案件ID","メールID","件名","作業日","PDF原本参照","抽出値","修正値","確認状態","更新日時"];
const fixturePath = process.env.OFFICE_PDF_FIXTURE;
const fixture = fixturePath ? readFileSync(fixturePath) : Buffer.from("%PDF-1.4\n% mock attachment\n");
env.KOJIMA_DEMO_LINE_USER_ID = identity.clerk;
env.KOJIMA_DEMO_CASE = JSON.stringify({
  mailId:"demo-mail",importStatus:"confirmed",site:"匿名デモ現場",location:"匿名デモ住所",members:["検証員A","検証員B"],
  timeNote:"PDFには9:00の記載。メールでは開始時刻未連絡。",mailBody:"模擬メール本文",pdfName:"demo.pdf",
});
env.KOJIMA_DEMO_PDF = fixture;

let row, subject = "12/5(土) 服部、小島 手配分", writes = 0, gmailCalls = 0, uploads = 0, publicFolder = false;
const networkFetch = globalThis.fetch;
globalThis.fetch = async (input,init) => {
  const url = new URL(input);
  if (url.hostname === "127.0.0.1" && process.argv.includes("--browser")) return networkFetch(input,init);
  if (url.hostname === "api.line.me") return Response.json({aud:"123",sub:identity[init.body.get("id_token")]});
  if (url.hostname === "oauth2.googleapis.com") return Response.json({access_token:init.body.get("client_id")});
  if (url.hostname === "sheets.googleapis.com") {
    assert.match(url.pathname,/\/test-sheet\//);
    if (init.method === "PUT") {
      assert.equal(url.searchParams.get("valueInputOption"),"RAW");
      [row] = JSON.parse(init.body).values;
      writes++;
      return Response.json({});
    }
    return Response.json({values:row ? [header,row] : [header]});
  }
  if (url.hostname === "www.googleapis.com") {
    assert.equal(init.headers.Authorization,"Bearer sheets");
    const tail = url.pathname.split("/").at(-1);
    if (init.method === "POST") {
      assert.match(url.pathname,/upload\/drive\/v3\/files/);
      const raw = Buffer.from(await init.body.arrayBuffer());
      assert.ok(raw.includes(fixture));
      assert.ok(raw.includes('"parents":["test-folder"]'));
      uploads++;
      return Response.json({id:"test-file"});
    }
    if (url.searchParams.get("alt") === "media") return new Response(fixture);
    if (tail === "generateIds") return Response.json({ids:["test-file"]});
    if (tail === "test-file" && !uploads) return new Response(null,{status:404});
    return Response.json({ownedByMe:true,trashed:false,parents:["test-folder"],
      mimeType:tail === "test-folder" ? "application/vnd.google-apps.folder" : "application/pdf",
      permissions:[{type:tail === "test-folder" && publicFolder ? "anyone" : "user",role:"owner"}]});
  }
  assert.equal(url.hostname,"gmail.googleapis.com");
  assert.equal(init.headers.Authorization,"Bearer gmail");
  assert.equal(init.method,undefined);
  assert.match(url.pathname,/\/messages\/target(?:$|\/attachments\/mockpdf$)/);
  gmailCalls++;
  if (url.pathname.endsWith("/mockpdf")) return Response.json({data:fixture.toString("base64url")});
  return Response.json({payload:{headers:[{name:"Subject",value:subject}],parts:[
    {mimeType:"text/plain",body:{data:Buffer.from("現場名：本文現場").toString("base64url")}},
    {mimeType:"application/pdf",filename:"test.pdf",body:{attachmentId:"mockpdf",size:fixture.length}},
  ]}});
};
const origin = "https://office.test";
const prefix = "/api/office/";
async function call(path,cookie,payload,source=origin,bindings=env) {
  const headers = {Origin:source};
  if (cookie) headers.Cookie = cookies[cookie] ?? cookie;
  return worker.fetch(new Request(origin+path,{
    headers,...(payload === undefined ? {} : {method:"POST",body:JSON.stringify(payload)}),
  }),bindings);
}

assert.equal((await call("/office")).status,401);
assert.equal((await call("/office","worker")).status,403);
assert.equal((await call("/office","inactive")).status,401);
assert.equal(await (await call("/office","clerk")).text(),"/office-shell");
assert.equal((await call("/office-shell.html")).status,404);
assert.equal((await call(prefix+"pdf/source")).status,401);
assert.equal((await call(prefix+"pdf/source?attachment=mockpdf","worker")).status,403);
assert.equal((await call("/api/admin/roles","clerk")).status,403);
assert.equal(gmailCalls,0);
assert.equal((await call("/admin")).status,401);
assert.equal((await call("/api/admin/status")).status,401);
for (const id of ["worker","clerk"]) {
  assert.equal((await call("/admin",id)).status,403);
  assert.equal((await call("/api/admin/status",id)).status,403);
  assert.equal((await call("/api/admin/members",id,{id:"other",remove:true})).status,403);
}
assert.equal((await call("/api/session",null,{memberId:"root"})).status,400);
assert.equal((await call("/admin","root")).status,200);
assert.equal((await call("/api/admin/status","root")).status,200);
sql.prepare("UPDATE sessions SET verified_line_user_id=NULL WHERE member_id='root'").run();
assert.equal((await call("/admin","root")).status,401);
assert.equal((await call("/api/admin/status","root")).status,401);
sql.prepare("UPDATE sessions SET verified_line_user_id=? WHERE member_id='root'").run(identity.root);


const pairing = await call(prefix+"pair/start",null,{});
const pairCookie = pairing.headers.get("set-cookie").split(";")[0];
const {url,code} = await pairing.json();
const challenge = new URL(url).searchParams.get("challenge");
assert.equal(challenge.split(".")[0].slice(-6),code);
assert.equal((await call(prefix+"pair/redeem",pairCookie,{})).status,202);
assert.equal((await call(prefix+"pair/approve","worker",{challenge})).status,403);
assert.equal((await call(prefix+"pair/approve","clerk",{challenge}, "https://other.test")).status,403);
assert.equal((await call(prefix+"pair/approve","clerk",{challenge:challenge.replace(/\.\d{10}\./,".1000000000.")})).status,410);
assert.equal((await call(prefix+"pair/approve","clerk",{challenge})).status,200);
assert.equal((await call(prefix+"pair/redeem",null,{})).status,410);
const redeem = await call(prefix+"pair/redeem",pairCookie,{});
assert.equal(redeem.status,200);
const pcSession = redeem.headers.getSetCookie()[0].split(";")[0];
assert.equal((await call("/office",pcSession)).status,200);
assert.equal((await call(prefix+"pair/approve","clerk",{challenge})).status,409);
assert.equal((await call(prefix+"pair/redeem",pairCookie,{})).status,202);

assert.equal((await call("/api/session",null,{idToken:"inactive"})).status,403);
assert.equal((await call("/api/session",null,{idToken:"clerk"})).status,200);
const change = (id,worker,office,admin) => call("/api/admin/roles","root",{id,worker,office,admin});
assert.equal((await change("clerk",true,false,false)).status,200);
assert.equal((await call("/office",pcSession)).status,403);
assert.equal((await call(prefix+"pdf/source",pcSession)).status,403);
assert.equal((await change("clerk",true,true,false)).status,200);
assert.equal((await call("/office","root")).status,403);
assert.equal((await call(prefix+"roles",pcSession)).status,404);
assert.equal((await call("/api/admin/office-connections",pcSession)).status,403);
assert.equal((await change("clerk",true,true,true)).status,200);
assert.equal((await call("/admin",pcSession)).status,401);
assert.equal((await call("/api/admin/roles",pcSession)).status,401);
const verified = await call("/api/session",null,{idToken:"clerk"});
assert.equal(verified.status,200);
const adminSession = verified.headers.getSetCookie()[0].split(";")[0];
assert.equal((await call("/admin",adminSession)).status,200);
assert.equal((await call("/admin/",adminSession)).status,200);
assert.equal((await call("/office",adminSession)).status,200);
assert.equal((await call("/api/admin/office-connections",adminSession)).status,200);
assert.equal((await call("/api/admin/unlock",adminSession,{})).status,404);
assert.equal((await call("/api/admin/roles",adminSession,{id:"worker",worker:true,office:true,admin:false},"https://other.test")).status,403);
assert.equal((await call("/api/admin/members",adminSession,{id:"root",remove:true})).status,400);
assert.equal((await change("clerk",true,true,false)).status,200);
assert.equal((await call("/admin",adminSession)).status,403);
assert.equal((await call("/api/admin/roles",adminSession)).status,403);
assert.equal((await call("/api/admin/members",adminSession,{id:"other",remove:true})).status,403);
assert.equal((await call("/office",adminSession)).status,200);


assert.deepEqual(await (await call(prefix+"status",pcSession,undefined,origin,{...env,OFFICE_TEST_SHEET_ID:""})).json(),{pdf:false});
subject = "違うメール";
assert.equal((await call(prefix+"pdf/source",pcSession)).status,409);
subject = "12/5(土) 服部、小島 手配分";
assert.deepEqual((await (await call(prefix+"pdf/source?id=other",pcSession)).json()).pdfs,
  [{name:"test.pdf",id:"mockpdf",size:fixture.length}]);
assert.equal((await (await call(prefix+"pdf/source?attachment=mockpdf",pcSession)).json()).data,fixture.toString("base64url"));
const draft = {pdfs:[{id:"mockpdf",text:"現場名：PDF現場",warning:true}]};
publicFolder = true;
assert.equal((await call(prefix+"pdf/save",pcSession,draft)).status,503);
assert.equal(uploads,0);
publicFolder = false;
assert.equal((await call(prefix+"pdf/save",pcSession,draft)).status,200);
assert.equal(row[7],"未確認");
assert.equal((await call(prefix+"pdf/original?attachment=mockpdf","worker")).status,403);
assert.deepEqual(Buffer.from(await (await call(prefix+"pdf/original?attachment=mockpdf",pcSession)).arrayBuffer()),fixture);
assert.equal(row[4],"https://drive.google.com/file/d/test-file/view");
assert.deepEqual(JSON.parse(row[5]).fields.site_name.evidence.map(({source}) => source),["本文","PDF test.pdf"]);
assert.equal(JSON.parse(row[5]).fields.site_name.value,null);
assert.equal(JSON.parse(row[5]).pdfWarnings.length,1);
assert.equal((await (await call(prefix+"pdf/save",pcSession,draft)).json()).existing,true);
assert.equal(uploads,1);
assert.equal(writes,1);
assert.equal((await call(prefix+"pdf/save",pcSession,{confirmed:true,corrected:{site_name:"修正現場"}})).status,200);
assert.equal(row[7],"確認済み");
assert.equal(JSON.parse(row[6]).site_name,"修正現場");
for (const id of ["worker","other"]) {
  assert.equal((await call("/office",id)).status,403);
  assert.equal((await call(prefix+"demo/preview",id)).status,403);
  assert.deepEqual(await (await call("/api/jobs?from=2026-12-01&through=2026-12-31",id)).json(),[]);
}
assert.equal((await call(prefix+"demo/issue",pcSession,{scene:"demo-a",memberIds:["worker","other"]})).status,404);
assert.equal((await call(prefix+"calendar/publish",pcSession,{id:"DEMO-001"})).status,404);
assert.equal(sql.prepare("SELECT count(*) AS count FROM office_demo_assignments").get().count,0);
assert.equal((await call("/office/preview")).status,401);
assert.equal((await call("/office/preview","worker")).status,403);
assert.equal(sql.prepare("SELECT count(*) AS count FROM jobs").get().count,0);
assert.equal(writes,2);
for (const path of ["/demo/office","/demo/today","/demo/calendar","/demo/report",
  "/api/demo/case","/api/demo/source","/api/demo/source?attachment=original"]) {
  assert.equal((await call(path)).status,401);
  assert.equal((await call(path,"worker")).status,403);
  assert.equal((await call(path,"root")).status,403);
  assert.equal((await call(path,"clerk")).status,200);
}
assert.equal((await call("/api/demo/case",pcSession)).status,401);
assert.equal((await call("/api/demo/case","clerk",{})).status,405);
const {job,candidate,saved} = await (await call("/api/demo/case","clerk")).json();
assert.equal(saved,true);
assert.equal(candidate.id,job.id);
assert.equal(job.work_date,"2026-12-05");
assert.equal(job.start_time,"");
assert.equal(job.planned_end_time,"");
assert.deepEqual(job.members.map(({name}) => name),["検証員A","検証員B"]);
assert.deepEqual(Buffer.from(await (await call("/api/demo/source?attachment=original","clerk")).arrayBuffer()),fixture);

console.log("Office: roles, pairing, PDF, Drive/Sheets deduplication and recipient isolation passed");

if (process.argv.includes("--browser")) {
  const {testOfficeBrowser} = await import("./office-browser.mjs");
  assert.ok(fixturePath,"Set OFFICE_PDF_FIXTURE to an anonymized text PDF.");
  await testOfficeBrowser({
    cookie:cookies.clerk,
    adminCookie:cookies.root,
    fetch:(request,assets) => worker.fetch(request,{...env,ASSETS:assets}),
    reset:() => { row = undefined; },
    getRow:() => row,
  });
}
