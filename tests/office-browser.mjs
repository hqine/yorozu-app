import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {createServer} from "node:http";
import {extname,join,resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

const mime = {".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css"};
const root = resolve("public");
const pdf = resolve(".wrangler/office-pdf-js/package");
const chromePath = process.env.OFFICE_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

async function staticAsset(url) {
  const path = new URL(url instanceof Request ? url.url : url).pathname;
  const base = path.startsWith("/local-pdf/") ? pdf : root;
  const filename = resolve(base,"."+(path === "/" ? "/index.html" : path).replace(/^\/local-pdf/,"") +
    (["/office-shell","/office-login"].includes(path) ? ".html" : ""));
  if (!filename.startsWith(base+"/")) return new Response(null,{status:404});
  try {
    let body = await readFile(filename);
    if (path === "/") body = body.toString().replace(/<script src="https:\/\/static\.line-scdn\.net[^>]+><\/script>/,"");
    if (path === "/pdf-browser.js") {
      body = body.toString().replace("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/","/local-pdf/");
    }
    return new Response(body,{headers:{"Content-Type":mime[extname(filename)] ?? "application/octet-stream"}});
  } catch { return new Response(null,{status:404}); }
}

export async function testOfficeBrowser({cookie,adminCookie,fetch:handler,reset,getRow}) {
  const server = createServer(async (request,response) => {
    const url = new URL(request.url,"http://"+request.headers.host);
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    const result = url.pathname.startsWith("/local-pdf/") ? await staticAsset(url) :
      await handler(new Request(url,{method:request.method,headers:request.headers,
        body:parts.length ? Buffer.concat(parts) : undefined}),{fetch:staticAsset});
    response.writeHead(result.status,Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const base = "http://127.0.0.1:"+server.address().port;
  const profile = await mkdtemp(resolve(".wrangler/office-browser-"));
  const chrome = spawn(chromePath,["--headless","--no-first-run","--disable-background-networking",
    "--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
  let socket;
  async function until(task,label) {
    for (let attempt=0;attempt<100;attempt++) {
      const result = await task();
      if (result) return result;
      await delay(100);
    }
    throw new Error("Timeout: " + label);
  }
  try {
    const port = await until(async () => {
      try { return (await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]; }
      catch { return null; }
    },"Chrome startup");
    const [tab] = await (await globalThis.fetch("http://127.0.0.1:"+port+"/json/list")).json();
    socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve,reject) => { socket.onopen=resolve; socket.onerror=reject; });
    let id = 0;
    const pending = new Map();
    socket.onmessage = ({data}) => {
      const message = JSON.parse(data);
      if (!pending.has(message.id)) return;
      const {resolve,reject} = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    };
    function send(method,params = {}) {
      return new Promise((resolve,reject) => {
        pending.set(++id,{resolve,reject});
        socket.send(JSON.stringify({id,method,params}));
      });
    }
    async function evaluate(expression) {
      const result = await send("Runtime.evaluate",{expression,returnByValue:true});
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
      return result.result.value;
    }
    async function click(label) {
      await until(() => evaluate(`(() => {
        const button = [...document.querySelectorAll("button")].find(node =>
          node.offsetWidth && !node.disabled && node.textContent === ${JSON.stringify(label)});
        if (!button) return false;
        button.click();
        return true;
      })()`),label).catch(async (error) => {
        throw new Error(error.message + "\n" + await evaluate("document.body?.innerText"));
      });
    }
    const [name,value] = cookie.split("=");
    assert.equal((await send("Network.setCookie",{name,value,url:base,secure:true,httpOnly:true,path:"/"})).success,true);
    for (const [width,mobile] of [[1100,false],[390,true]]) {
      reset();
      await send("Emulation.setDeviceMetricsOverride",{width,height:850,deviceScaleFactor:1,mobile});
      await send("Page.navigate",{url:base+"/office"});
      await click("① PDF確認");
      await click("指定メールを取り込む");
      await click("test.pdf");
      await until(() => evaluate("Boolean(document.querySelector('canvas')?.width)"),"PDF canvas");
      const columns = await evaluate("getComputedStyle(document.querySelector('.review')).gridTemplateColumns.split(' ').length");
      assert.equal(columns,mobile ? 1 : 2);
      if (mobile) {
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.review > :nth-child(2)')).display"),"none");
        await click("入力欄");
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.review > :first-child')).display"),"none");
      }
      await evaluate(`document.querySelector('textarea').value = "ブラウザ修正 ${width}"`);
      await click("確認済みにする");
      await until(() => getRow()?.[7] === "確認済み","Sheets confirmation");
      assert.equal(JSON.parse(getRow()[6]).site_name,"ブラウザ修正 "+width);
      assert.ok(JSON.parse(getRow()[5]).fields.site_name.evidence.some(({source}) => source === "PDF test.pdf"));
      console.log("Browser PDF review passed: "+width+" px");
    }
    for (const [width,mobile] of [[1100,false],[390,true]]) {
      await send("Emulation.setDeviceMetricsOverride",{width,height:850,deviceScaleFactor:1,mobile});
      await send("Page.navigate",{url:base+"/office"});
      await click("③ メンバー手配");
      if (mobile) {
        await until(() => evaluate("document.body.innerText.includes('デモ手配確定済み')"),"persisted confirmation");
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.office-calendar-grid')).gridTemplateColumns.split(' ').length"),1);
        continue;
      }
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.office-calendar-grid')).gridTemplateColumns.split(' ').length"),7);
      assert.equal(await evaluate("document.querySelectorAll('.office-calendar-grid .office-calendar-case').length"),3);
      assert.equal(await evaluate("document.querySelector('.office-calendar-undated').textContent.includes('デモ現場 D')"),true);
      await click("デモ現場 D");
      assert.equal(await evaluate("document.querySelector('input[type=date]').value"),"");
      await click("次の月");
      assert.equal(await evaluate("document.querySelectorAll('.office-calendar-grid .office-calendar-case').length"),0);
      await click("前の月");
      await click("デモ現場 A");
      assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'デモ手配を確定').disabled"),true);
      await evaluate("document.querySelector('fieldset input').click()");
      await click("仮割り振りを保存");
      await waitForSavedDraft();
      await evaluate("document.querySelector('form > label.check input').click()");
      await click("仮割り振りを保存");
      await until(() => evaluate("document.querySelector('[aria-label=案件詳細]').textContent.includes('DEMO-001 · 公開待ち')"),"review-ready status");
      await click("デモ手配を確定");
      await until(() => evaluate("document.querySelector('[aria-label=案件詳細]').textContent.includes('DEMO-001 · デモ手配確定済み')"),"confirmed demo");

    }
    async function waitForSavedDraft() {
      await until(() => evaluate("document.querySelector('.office-calendar-day li').textContent.includes('仮割り振り済み')"),"saved draft");
    }
    console.log("Browser office calendar passed: 1100 px and 390 px");
    await send("Emulation.clearDeviceMetricsOverride");
    await send("Page.navigate",{url:base+"/demo/office"});
    await click("① PDF確認");
    await click("demo.pdf");
    await until(() => evaluate("Boolean(document.querySelector('canvas')?.width)"),"demo PDF canvas");
    for (const menu of ["③ メンバー手配","④ 完了報告確認","⑤ 売上・メンバー実績確認"]) await click(menu);
    await click("③ メンバー手配");
    await click("デモ現場 A");
    const target = await evaluate("[...document.links].find(a => a.textContent === '作業員側のデモで見る').href");
    await send("Page.navigate",{url:target});
    await until(() => evaluate("[...document.querySelectorAll('#screen .job-card')].some(card=>card.textContent.includes('デモ現場 A'))"),"confirmed worker demo");
    await send("Page.navigate",{url:base+"/demo/today?date=2026-12-05"});
    await until(() => evaluate("!!document.querySelector('#screen .job-card') || [...document.querySelectorAll('button')].some(b=>b.textContent==='デモ日付：12/5')"),"demo date");
    if (!await evaluate("!!document.querySelector('#screen .job-card')")) await click("デモ日付：12/5");
    await until(() => evaluate("document.querySelector('#screen .job-card').textContent.includes('匿名デモ住所')"),"demo job card");
    await send("Page.navigate",{url:base+"/demo/calendar?date=2026-12-05"});
    await until(() => evaluate("[...document.querySelectorAll('#screen .job-card')].some(card=>card.textContent.includes('匿名デモ現場'))"),"demo calendar job");
    assert.equal(await evaluate("document.querySelector('#screen details.panel .job-card').closest('details').querySelector('summary').textContent"),"2026-12-05");
    await send("Page.navigate",{url:base+"/demo/report"});
    await until(() => evaluate("Boolean(document.querySelector('.report-form'))"),"demo report");
    assert.equal(await evaluate("[...document.querySelector('select[name=job]').options].some(o=>o.textContent==='デモ現場 A')"),true);
    await evaluate(`(() => {
      const select = document.querySelector("select[name=job]");
      select.value = [...select.options].find(o => o.textContent === "匿名デモ現場").value;
      select.dispatchEvent(new Event("change"));
    })()`);
    assert.equal(await evaluate("document.querySelector('input[name=startTime]').value"),"");
    assert.equal(await evaluate("document.querySelector('input[name=endTime]').value"),"");
    assert.equal(await evaluate("document.querySelectorAll('.report-form input[type=radio]:checked').length"),0);
    assert.equal(await evaluate("document.querySelector('.report-send button').disabled"),true);
    assert.equal(await evaluate("document.querySelectorAll('.report-form input[type=checkbox]:checked').length"),2);
    console.log("Browser demo PDF, today, calendar and report passed");

    await send("Page.navigate",{url:base+"/admin"});
    await until(() => evaluate("document.body?.innerText.includes('管理者権限が必要')"),"office-only admin denial");
    const adminValue = adminCookie.split("=")[1];
    assert.equal((await send("Network.setCookie",{name,value:adminValue,url:base,secure:true,httpOnly:true,path:"/"})).success,true);
    await send("Page.navigate",{url:base+"/admin"});
    await until(() => evaluate("Boolean(document.querySelector('select[name=section]'))"),"admin menu");
    await evaluate(`(() => {
      const select = document.querySelector("select[name=section]");
      select.value = "roles";
      select.dispatchEvent(new Event("change"));
    })()`);
    await until(() => evaluate("document.body?.innerText.includes('権限を保存')"),"admin roles screen");
    console.log("Browser admin area and office-only denial passed");

    await send("Network.deleteCookies",{name,url:base});
    await send("Page.navigate",{url:base+"/office"});
    await click("スマホでPCログインを承認");
    await until(() => evaluate(`Boolean(document.querySelector('img[src^="data:image/gif"]')?.naturalWidth)`),"generated QR image");
    console.log("Browser-generated PC pairing QR passed");
  } finally {
    socket?.close();
    chrome.kill();
    if (chrome.exitCode === null && chrome.signalCode === null) await once(chrome,"exit");
    server.close();
    await rm(profile,{recursive:true,force:true,maxRetries:3});
  }
}
