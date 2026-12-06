import { mountOfficeCalendar } from "./office-calendar.js?v=worker-demo-1";
import { api as request } from "./ui.js";
import { openBrowserPdf, browserPdfText } from "./pdf-browser.js";
const app = document.querySelector("#app");
const kojima = location.pathname.startsWith("/demo");
const preview = /^\/office\/preview\/?$/.test(location.pathname);
const names = {
  site_name:"現場名", work_date:"作業日", start_time:"開始予定", planned_end_time:"終了予定",
  location:"住所", assigned_names:"割り振りメンバー", engineer:"担当エンジニア", instructions:"注意事項",
};
const sections = {"①":"PDF確認","③":"メンバー手配","④":"完了報告確認","⑤":"売上・メンバー実績確認"};
const notice = node("p");
notice.setAttribute("role","status");

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, task) {
  const control = node("button",text,"button");
  control.type = "button";
  control.onclick = async () => {
    control.disabled = true;
    notice.textContent = "";
    try { await task(); }
    catch (error) { notice.textContent = error.message; }
    finally { control.disabled = false; }
  };
  return control;
}

function api(path,payload) {
  return request("/api/office/"+path,payload);
}

async function openPdf(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error("PDFが5 MBを超えています。");
  const query = new URLSearchParams({attachment:file.id});
  if (file.preserved || file.binary) {
    const path = file.binary ? "/api/demo/source?" : "/api/office/pdf/original?";
    const blob = await request(path + query,undefined,{blob:true});
    return openBrowserPdf(new Uint8Array(await blob.arrayBuffer()));
  }
  const {data} = file.demo ? await request("/api/demo/source?" + query) : await api("pdf/source?" + query);
  return openBrowserPdf(data);
}

async function extractPdf(file) {
  const doc = await openPdf(file);
  try {
    if (doc.numPages > 20) throw new Error("PDFが20ページを超えています。");
    const text = await browserPdfText(doc);
    if (text.length > 16000) throw new Error("PDFの抽出テキストが16,000文字を超えています。");
    return {id:file.id,text,warning:!text.trim()};
  } finally { await doc.destroy(); }
}

function sourcePanel(panel, source) {
  panel.replaceChildren(node("h3","原本"), node("p",source.title));
  const link = node("a","Gmailで原本を開く");
  link.href = source.original;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  panel.append(link);
  if (source.text) {
    const body = node("details");
    body.append(node("summary","メール本文"),node("pre",source.text));
    panel.append(body);
  }
  const viewer = node("div");
  panel.append(viewer);
  for (const file of source.pdfs) {
    panel.insertBefore(button(file.name,async () => {
      const doc = await openPdf(file);
      const viewport = node("div");
      async function render(pageNumber) {
        const page = await doc.getPage(pageNumber);
        const size = page.getViewport({scale:1.4});
        const canvas = node("canvas");
        canvas.width = Math.ceil(size.width);
        canvas.height = Math.ceil(size.height);
        await page.render({canvasContext:canvas.getContext("2d"),viewport:size}).promise;
        const navigation = node("div",undefined,"actions");
        for (const [label, target] of [["前のページ",pageNumber-1],["次のページ",pageNumber+1]]) {
          const control = button(label,() => render(target));
          control.disabled = target < 1 || target > doc.numPages;
          navigation.append(control);
        }
        viewport.replaceChildren(node("p",pageNumber + " / " + doc.numPages),navigation,canvas);
      }
      const oldDoc = viewer.pdfDocument;
      viewer.pdfDocument = doc;
      viewer.replaceChildren(viewport);
      await oldDoc?.destroy();
      await render(1);
    }),viewer);
  }
}

async function pdfScreen(panel) {
  panel.append(node("h2","① PDF確認"),node("p","対象：12/5(土) 服部、小島 手配分"));
  const status = kojima ? {pdf:true} : await api("status");
  if (!status.pdf) {
    panel.append(node("p","PDF確認は未接続です。管理者に接続状況の確認を依頼してください。"));
    return;
  }
  const review = node("div",undefined,"review");
  const original = node("section",undefined,"card");
  const values = node("section",undefined,"card");
  review.append(original,values);
  const controls = node("div",undefined,"office-mobile-tabs");
  const sourceTab = button("原本",() => showSide("source"));
  const valuesTab = button(kojima ? "取り込み候補" : "入力欄",() => showSide("values"));
  function showSide(side) {
    review.dataset.side = side;
    sourceTab.setAttribute("aria-pressed",String(side === "source"));
    valuesTab.setAttribute("aria-pressed",String(side === "values"));
  }
  controls.append(sourceTab,valuesTab);
  showSide(kojima ? "values" : "source");
  panel.append(controls,review);
  if (kojima) {
    const {job,sourceReady,candidate,saved} = await request("/api/demo/case");
    values.append(node("h3","取り込み候補"),node("p","メールID："+candidate.mailId),
      node("p",candidate.status+" · "+(saved ? "確定済みデモ手配として保存済み" : "未保存")),
      node("p","案件ID："+candidate.id),node("h3","原文から確認した内容"));
    for (const [label,value] of Object.entries({
      "現場名（メール本文・PDF）":job.site_name,"作業日（メール本文・PDF）":job.work_date,
      "住所（PDF）":job.location,"割り振りメンバー（メール件名）":job.members.map(({name}) => name).join("、"),
      "開始時刻":job.start_time,"終了時刻":job.planned_end_time,
    })) values.append(node("h4",label),node("p",value || "要確認"));
    if (job.instructions) values.append(node("p",job.instructions));
    if (sourceReady) {
      original.append(node("h3","メール本文・PDF原本"));
      const source = await request("/api/demo/source");
      sourcePanel(original,{...source,pdfs:source.pdfs.map((file) => ({...file,demo:true}))});
    } else original.append(node("p","メール原本・PDFは未接続です。"));
    return;
  }
  async function load(keepOriginal = false) {
    const {row} = await api("pdf/saved");
    values.replaceChildren(node("h3","抽出結果・修正"));
    if (!row) {
      original.replaceChildren(node("h3","原本"),button("指定メールを取り込む",async () => {
        const source = await api("pdf/source");
        if (source.pdfs.length > 3) throw new Error("添付PDFが3件を超えています。");
        const pdfs = [];
        for (const file of source.pdfs) {
          try { pdfs.push(await extractPdf(file)); }
          catch (error) { pdfs.push({id:file.id,text:"",warning:true}); }
        }
        await api("pdf/save",{pdfs});
        await load();
      }));
      return;
    }
    const extracted = JSON.parse(row[5]);
    const corrected = JSON.parse(row[6]);
    if (!keepOriginal) {
      const source = {
        title:row[2],original:"https://mail.google.com/mail/u/0/#all/"+encodeURIComponent(row[1]),
        pdfs:(extracted.pdfFiles ?? []).map((file) => ({...file,preserved:true})),
      };
      sourcePanel(original,source);
      original.append(button("メール本文を表示",async () => {
        source.text = (await api("pdf/source")).text;
        sourcePanel(original,source);
      }));
    }
    values.append(node("p",row[0] + " · " + row[7]));
    if (extracted.issues.some(({kind}) => kind === "change")) values.append(node("p","変更・取消の記載があります。要確認"));
    for (const warning of extracted.pdfWarnings ?? []) values.append(node("p",warning));
    const inputs = {};
    for (const [key,label] of Object.entries(names)) {
      const field = extracted.fields[key];
      values.append(node("h4",label),node("p",field.value ?? "要確認"));
      for (const evidence of field.evidence) values.append(node("p",evidence.source + "：" + evidence.raw));
      const wrapper = node("label",label + "（確認値）");
      const input = node("textarea");
      input.rows = key === "instructions" ? 3 : 1;
      input.maxLength = 1000;
      input.value = row[7] === "確認済み" ? corrected[key] ?? "" : field.value ?? "";
      inputs[key] = input;
      wrapper.append(input);
      values.append(wrapper);
    }
    values.append(button("確認済みにする",async () => {
      await api("pdf/save",{confirmed:true,corrected:Object.fromEntries(
        Object.entries(inputs).map(([key,input]) => [key,input.value]))});
      await load(true);
      notice.textContent = "確認済みとして保存しました。";
    }));
  }
  await load();
}

function placeholder(panel,number) {
  const fields = number === "④" ?
    ["LINEの完了報告","実際の参加者・作業時間","要対応（遅刻・破損）","残業証明の確認"] :
    ["会社の売上","メンバー別の稼働・給与確認"];
  for (const field of fields) {
    const card = node("section",undefined,"card");
    card.append(node("h3",field),node("p","未実装"));
    panel.append(card);
  }
}

async function start() {
  const back = node("a","LINEポータルに戻る");
  back.href = "/today";
  if (preview) {
    const scenes = await api("demo/preview");
    const container = node("section",undefined,"portal-preview");
    container.append(back,node("h1","今日の現場"),node("p","デモ"));
    for (const {name,site,start,address} of scenes) {
      const card = node("article",undefined,"card own job-card");
      const top = node("div",undefined,"card-top");
      top.append(node("span","自分の現場","badge"),node("strong",start));
      const members = node("div",undefined,"row");
      members.append(node("span",name,"chip"));
      card.append(top,node("h3",site),node("p","住所：" + address,"muted"),members);
      container.append(card);
    }
    app.replaceChildren(container);
    return;
  }
  await (kojima ? request("/api/demo/case") : api("status"));
  const nav = node("nav");
  nav.setAttribute("aria-label","事務メニュー");
  const content = node("div");
  const links = sections;
  const logout = button("ログアウト",async () => {
    await request("/api/logout",{});
    location.replace(kojima ? "/demo/office" : "/office");
  });
  const session = node("div",undefined,"actions");
  if (kojima) {
    for (const [path,title] of [["today","今日の現場"],["calendar","カレンダー"],["report","現場完了報告"]]) {
      const link = node("a",title);
      link.href = "/demo/"+path;
      session.append(link);
    }
    back.textContent = "通常のポータル";
  }
  session.append(back,logout);
  app.replaceChildren(session,node("h1",kojima ? "小島本人限定 · 事務デモ" : "事務作業"),nav,notice,content);
  for (const [number,title] of Object.entries(links)) {
    const control = button(number+" "+title,async () => {
      for (const item of nav.children) item.removeAttribute("aria-current");
      control.setAttribute("aria-current","page");
      const panel = node("section");
      content.replaceChildren(panel);
      if (number === "①") return pdfScreen(panel);
      panel.append(node("h2",number+" "+title));
      if (number === "③") {
        if (kojima) {
          const {job} = await request("/api/demo/case");
          const entry = node("section",undefined,"card");
          entry.append(node("h3","確定済みデモ手配"),node("p",job.site_name+" · "+job.work_date),
            node("p",job.id),node("p",job.members.map(({name}) => name).join("、")));
          panel.append(entry);
        }
        return mountOfficeCalendar(panel);
      }
      placeholder(panel,number);
    });
    nav.append(control);
  }
  if (kojima) nav.firstElementChild.click();
}

start().catch((error) => app.replaceChildren(node("p",error.message)));
