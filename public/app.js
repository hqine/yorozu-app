import { confirmedCalendarJobs } from "./office-calendar.js?v=worker-demo-1";
import { action, api, el, label, control, select, message, run, tokyoToday, jobQuery, yesNo } from "./ui.js";
import { reportContent } from "./report-format.js";
import { mountMap } from "./map-screen.js?v=map-backgrounds-2";
import { mountAdmin } from "./admin-screen.js";

const screens = [
  ["/report","現場完了報告", reportScreen],
  ["/today","今日の現場", todayScreen],
  ["/calendar","カレンダー", calendarScreen],
  ["/qa","Q&A", qaScreen],
  ["/sites","現場情報", sitesScreen],
  ["/map","周辺マップ", mountMap],
];
const demoMode = location.pathname.startsWith("/demo/");
const demoScreens = screens.filter(([path]) => ["/today","/calendar","/report"].includes(path));
const main = document.querySelector("#screen");
const menu = document.querySelector("#menu");
const menuToggle = document.querySelector("#menu-toggle");
let member;
let dispose;
let revision = 0;

function closeMenu() {
  menu.hidden = true;
  menuToggle.setAttribute("aria-expanded", "false");
}

menuToggle.addEventListener("click", () => {
  menu.hidden = !menu.hidden;
  menuToggle.setAttribute("aria-expanded", String(!menu.hidden));
  if (!menu.hidden) menu.querySelector("a")?.focus();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !menu.hidden) { closeMenu(); menuToggle.focus(); }
});
document.addEventListener("click", (event) => {
  if (!menu.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
});
window.addEventListener("popstate", () => render());

async function render() {
  if (!member) return;
  const current = ++revision;
  dispose?.();
  dispose = null;
  closeMenu();
  const available = demoMode ? demoScreens.map(([path,...entry]) => ["/demo"+path,...entry]) :
    member.roles?.worker === false ? [] : [...screens];
  if (!demoMode && member.isAdmin) available.push(["/admin","管理者エリア",mountAdmin]);
  const [path, title, mount] = available.find(([path]) => path === location.pathname.replace(/\/$/,"")) ?? available[0] ??
    ["/","よろず社内ポータル",(content) => {
      content.append(member.roles?.office ? el("a",{href:"/office"},"事務作業を開く") : el("p",{},"利用できる画面がありません。"));
    }];
  menu.replaceChildren(...available.map(([href,name]) => el("a", {
    href, "aria-current": href === path ? "page" : null,
    onclick: (event) => {
      if (demoMode || href === "/admin" || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (location.pathname !== href) history.pushState({}, "", href);
      render();
    },
  }, name)));
  if (demoMode || member.demo) menu.append(el("a",{href:"/demo/office"},"事務デモ"));
  if (demoMode) menu.append(el("a",{href:"/today"},"通常のポータル"));
  if (!demoMode && member.roles?.office) menu.append(el("a",{href:"/office"},"事務作業"));
  document.title = "よろず社内ポータル";
  const content = el("div");
  document.querySelector("#page-title").textContent = title;
  main.replaceChildren(content);
  main.focus({ preventScroll: true });
  try {
    const demoCase = demoMode ? await api("/api/demo/case") : null;
    if (demoCase && !demoCase.saved) throw new Error("確定済みデモ手配が保存されていません。");
    const savedJobs = demoCase ? confirmedCalendarJobs() : [];
    const jobs = demoCase ? [demoCase.job,...savedJobs] : [];
    const requested = new URLSearchParams(location.search).get("date");
    const selected = jobs.find(({work_date}) => work_date === requested) ?? savedJobs.at(-1) ?? jobs[0];
    const demo = selected ? {work_date:selected.work_date,jobs} : null;
    if (demo) main.prepend(el("p",{class:"badge"},"小島本人限定 · 事務デモ"));
    const cleanup = await mount(content, member, demo);
    if (current === revision) dispose = cleanup;
    else cleanup?.();
  } catch (error) { if (current === revision) content.replaceChildren(el("p", { class: "error", role: "alert" }, error.message)); }
}

async function start() {
  menuToggle.disabled = true;
  try {
    member = await api("/api/session");
    await finishLogin();
    return;
  } catch (error) {
    if (error.status !== 401) throw error;
  }
  const config = await api("/api/config");
  if (!config.liffId) throw new Error("LINE連携は未設定です。");
  if (!window.liff) throw new Error("LINE認証を読み込めませんでした。");
  await window.liff.init({ liffId: config.liffId });
  if (!window.liff.isLoggedIn()) {
    main.replaceChildren(el("h1", {}, "よろず社内ポータル"), action("LINEでログイン", () => window.liff.login({
      redirectUri: location.origin + location.pathname,
    }), { class: "primary" }));
    return;
  }
  const idToken = window.liff.getIDToken();
  try {
    member = await api("/api/session", { idToken });
  } catch (error) {
    if (![400,401].includes(error.status)) throw error;
    const accessToken = window.liff.getAccessToken();
    if (!accessToken) throw error;
    member = await api("/api/session", { accessToken });
  }
  await finishLogin();
}

async function finishLogin() {
  document.querySelector("#identity").textContent = member.name;
  menuToggle.disabled = false;
  await render();
}

function groupBy(items, keyOf) {
  const grouped = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }
  return grouped;
}

function jobCard(job, own, filterMember) {
  const people = job.members.map((person) => filterMember
    ? action(person.name,() => filterMember(person),{class:"member-link chip"})
    : el("span",{class:"chip"},person.name));
  return el("article",{class:own ? "card own job-card" : "card job-card"},
    el("div",{class:"card-top"},own && el("span",{class:"badge"},"自分の現場"),el("strong",{},[job.start_time,job.planned_end_time].filter(Boolean).join("〜"))),
    el("h3",{},job.site_name),el("p",{class:"muted"},"住所：" + (job.location || "未登録")),
    job.engineer && el("p",{class:"muted"},"担当エンジニア：" + job.engineer),
    job.instructions && el("p",{class:"muted"},"注意事項：" + job.instructions),
    el("div",{class:"row"},people.length ? people : "メンバー未登録"));
}

async function todayScreen(root,user,demo) {
  if (demo) {
    const actual = tokyoToday();
    const list = el("div");
    function show(date) {
      const visible = demo.jobs.filter(({work_date}) => work_date === date);
      list.replaceChildren(el("p",{class:"muted"},date),
        ...(visible.length ? visible.map((job) => jobCard(job,true)) : [el("p",{class:"card"},"この日のデモ現場はありません。")]));
    }
    if (actual !== demo.work_date) {
      const [,month,day] = demo.work_date.split("-").map(Number);
      const label = "デモ日付："+month+"/"+day;
      let showingDemo = true;
      const toggle = action("実際の日付を見る",() => {
        showingDemo = !showingDemo;
        show(showingDemo ? demo.work_date : actual);
        toggle.textContent = showingDemo ? "実際の日付を見る" : label;
      });
      root.append(el("p",{class:"badge"},label),toggle);
    }
    root.append(list);
    show(demo.work_date);
    return;
  }
  const date = tokyoToday();
  const jobs = await api(jobQuery(date));
  const isOwn = (job) => job.members.some(({id}) => id === user.id);
  const ownJobs = jobs.filter(isOwn);
  const otherJobs = jobs.filter((job) => !isOwn(job));
  const own = ownJobs.length ? ownJobs.map((job) => jobCard(job,true)) :
    [el("p",{class:"card"},"今日の担当現場はありません。")];
  const others = el("div",{id:"today-others",hidden:true},otherJobs.map((job) => jobCard(job,false)),
    el("p",{class:"muted"},`今日の現場は全部で${jobs.length}件です。`));
  const toggle = action("今日の全現場を見る",() => {
    others.hidden = !others.hidden;
    toggle.textContent = others.hidden ? "今日の全現場を見る" : "自分の現場に戻る";
    toggle.setAttribute("aria-expanded",String(!others.hidden));
  },{class:"full-width","aria-controls":"today-others","aria-expanded":"false"});
  root.append(el("p",{class:"muted"},date),...own,toggle,others);
  try {
    const demo = await api("/api/office/demo/preview");
    if (demo.length) root.append(el("p",{},el("a",{href:"/office/preview"},"本人用デモを見る")));
  } catch (error) {
    if (error.status !== 403) console.warn("デモ表示を確認できませんでした。");
  }
}

async function calendarScreen(root,user,demo) {
  const date = demo?.work_date ?? tokyoToday();
  const month = control("month",date.slice(0,7),"month",{"aria-label":"表示する月"});
  const status = el("p",{role:"status"});
  const cards = el("div");
  const grid = el("div");
  const filter = el("div",{class:"row"});
  let filtered;
  let jobs = [];
  let serial = 0;
  let displayedMonth = month.value;
  const openDates = new Set([date]);

  function redraw() {
    const visible = filtered ? jobs.filter((job) => job.members.some(({ id }) => id === filtered.id)) : jobs;
    const byDay = groupBy(visible,(job) => job.work_date);
    const [year,m] = displayedMonth.split("-").map(Number);
    const first = new Date(displayedMonth + "-01T00:00:00Z");
    const last = new Date(Date.UTC(year,m,0)).getUTCDate();
    const dates = new Map();
    filter.replaceChildren(...(filtered ? [el("span",{},filtered.name),action("絞り込みを解除",() => {
      filtered = null; redraw();
    })] : []));
    cards.replaceChildren(...[...byDay].map(([day,entries]) => {
      const detail = el("details",{
        class:"panel",open:openDates.has(day),
        ontoggle:(event) => {
          if (!event.target.isConnected) return;
          if (event.target.open) openDates.add(day);
          else openDates.delete(day);
        },
      },el("summary",{},day),entries.map((job) => jobCard(job,false,(person) => {
        filtered = person; redraw();
      })));
      dates.set(day,detail);
      return detail;
    }));
    if (!visible.length) cards.append(el("p",{class:"card"},"予定はありません。"));

    const cells = Array.from({length:first.getUTCDay()},() => el("td",{"aria-hidden":"true"}));
    for (let day=1; day<=last; day++) {
      const key = displayedMonth + "-" + String(day).padStart(2,"0");
      const count = byDay.get(key)?.length ?? 0;
      const dayCell = count ? action(String(day),() => {
        const detail = dates.get(key);
        detail.open = true;
        detail.querySelector("summary").focus();
        detail.scrollIntoView({block:"nearest"});
      },{"aria-label":`${m}月${day}日、現場${count}件`}) : el("span",{},day);
      if (count) dayCell.append(el("small",{},`${count}件`));
      cells.push(el("td",{"aria-current":key === date ? "date" : null},dayCell));
    }
    while (cells.length % 7) cells.push(el("td",{"aria-hidden":"true"}));
    const weeks = [];
    for (let i=0; i<cells.length; i+=7) weeks.push(el("tr",{},cells.slice(i,i+7)));
    grid.replaceChildren(el("table",{class:"month-calendar"},el("caption",{},`${year}年${m}月`),
      el("thead",{},el("tr",{},[..."日月火水木金土"].map((name) => el("th",{scope:"col"},name)))),
      el("tbody",{},weeks)));
  }

  async function load() {
    if (!/^\d{4}-\d{2}$/.test(month.value)) return;
    const version = ++serial;
    displayedMonth = month.value;
    jobs = [];
    redraw();
    message(status,"読み込み中…");
    try {
      const [year,m] = displayedMonth.split("-").map(Number);
      const last = String(new Date(Date.UTC(year,m,0)).getUTCDate()).padStart(2,"0");
      const result = demo ? demo.jobs.filter(({work_date}) => work_date.startsWith(displayedMonth+"-")) :
        await api(jobQuery(displayedMonth + "-01",displayedMonth + "-" + last));
      if (version === serial) { jobs = result; message(status); redraw(); }
    } catch (error) { if (version === serial) message(status,error.message,true); }
  }

  function move(delta) {
    const [year,m] = displayedMonth.split("-").map(Number);
    const next = new Date(Date.UTC(year,m-1+delta,1)).toISOString().slice(0,7);
    if (!/^\d{4}-\d{2}$/.test(next)) return;
    month.value = next;
    load();
  }
  month.addEventListener("change",load);
  root.append(el("details",{class:"panel",open:true},el("summary",{},"月間カレンダー"),el("div",{class:"row"},action("前月",() => move(-1)),month,action("翌月",() => move(1)),
    action("今月",() => { month.value = date.slice(0,7); load(); })),grid),filter,status,el("h2",{},"日付ごとの現場"),cards);
  await load();
}

async function qaScreen(root) {
  const questions = await api("/api/qa");
  const search = control("search","","search",{placeholder:"キーワードで探す","aria-label":"Q&Aを検索"});
  const categories = [...new Set(questions.map((item) => item.category).filter(Boolean))];
  const chips = el("div",{class:"row",role:"group","aria-label":"カテゴリ"});
  const results = el("div",{class:"qa-results","aria-live":"polite"});
  let category = "";
  function redraw() {
    const term = search.value.trim().toLocaleLowerCase("ja");
    const visible = questions.filter((item) => (!category || item.category === category) &&
      [item.question,item.answer].join(" ").toLocaleLowerCase("ja").includes(term));
    results.replaceChildren(...visible.map((item) => el("article",{class:"card qa-card"},
      item.category && el("span",{class:"badge"},item.category),
      el("h3",{},"Q. " + item.question),el("p",{},el("strong",{},"A. "),item.answer))));
    if (!visible.length) results.append(el("p",{class:"muted"},"該当する質問はありません。"));
  }
  for (const name of categories) {
    chips.append(action(name,(event) => {
      category = category === name ? "" : name;
      for (const button of chips.children) button.setAttribute("aria-pressed",String(button === event.currentTarget && Boolean(category)));
      redraw();
    },{class:"chip","aria-pressed":"false"}));
  }
  const form = el("form",{role:"search",class:"search-row",onsubmit:(event) => {event.preventDefault(); redraw();}},
    search,el("button",{type:"submit",class:"primary"},"検索"));
  search.addEventListener("input",redraw);
  root.append(form,chips,results);
  redraw();
}

async function sitesScreen(root) {
  const sites = await api("/api/sites");
  const categories = [...new Set(sites.map((site) => site.category).filter(Boolean))];
  const category = select("category",[["","すべて"],...categories.map((name) => [name,name])],"");
  const results = el("div",{class:"site-cards"});
  function draw() {
    results.replaceChildren();
    const visible = category.value ? sites.filter((site) => site.category === category.value) : sites;
    for (const [id,entries] of groupBy(visible,(site) => site.id)) {
      const first = entries[0];
      const define = (title,value) => [el("dt",{},title),el("dd",{},value || "未登録")];
      results.append(el("article",{class:"card",id:"site-" + id},el("h2",{},first.name),
        el("dl",{},define("住所",first.location),define("現場の注意点",first.cautions)),
        entries.filter((note) => note.contractor_name || note.personality || note.compatibility || note.product_known != null || note.product_notes || note.content)
          .map((note) => el("dl",{class:"site-facts"},
            note.content && define(note.category || "内容",note.content),
            note.contractor_name && define("施工職人さん",note.contractor_name),
            note.personality && define("人柄",note.personality),note.compatibility && define("メンバーとの相性",note.compatibility),
            note.product_known != null && define("商品",note.product_known ? "既知" : "未知"),
            note.product_notes && define("商品の注意点",note.product_notes)))));
    }
    if (!visible.length) results.append(el("p",{class:"card"},"現場情報はありません。"));
  }
  category.addEventListener("change",draw);
  root.append(label("カテゴリ",category),results);
  draw();
}

async function reportScreen(root, user, demo) {
  const date = demo?.work_date ?? tokyoToday();
  const [jobs, people, state] = demo ? [demo.jobs,[],{reports:[],sendEnabled:false}] : await Promise.all([api(jobQuery(date)),api("/api/members"),api("/api/reports")]);
  if (!jobs.length) {
    root.append(el("p", { class:"card" }, "今日の現場はありません。"));
    if (!state.sendEnabled) root.append(el("p", { class:"muted" }, "Gmail送信 未接続"));
    return;
  }
  const preferred = (demo ? jobs.findLast(({work_date}) => work_date === date) :
    jobs.find((job) => job.members.some(({id}) => id === user.id))) ?? jobs[0];
  const jobSelect = select("job", jobs.map((job) => [job.id,job.site_name]), preferred.id);
  const panel = el("div");
  jobSelect.setAttribute("aria-label","報告する現場を選択");
  if (demo) root.append(el("p",{class:"muted"},"メンバーは手配時の予定です。実際の作業時刻・作業内容は未入力です。"));
  root.append(panel);
  function binary(name,title) {
    const inputs = [...yesNo].reverse().map(([value,text]) => {
      const input = el("input",{type:"radio",name,value,checked:!demo && value === 0});
      return [input,el("label",{},input,el("span",{},text))];
    });
    return {
      get value() { return inputs.find(([input]) => input.checked)?.[0].value; },
      node:el("div",{class:"report-options",role:"group","aria-label":title},inputs.map(([,node]) => node)),
    };
  }
  function show() {
    const job = jobs.find((item) => item.id === jobSelect.value);
    const everyone = new Map(people.map((person) => [person.id,person]));
    for (const person of job.members) if (!everyone.has(person.id)) everyone.set(person.id,person);
    const ordered = [...everyone.values()].sort((a,b) =>
      (a.seniority ?? Infinity) - (b.seniority ?? Infinity) || a.name.localeCompare(b.name,"ja") || a.id.localeCompare(b.id));
    const subject = el("p",{class:"report-subject-value"});
    const preview = el("pre");
    const status = el("p", { role:"status" });
    const name = control("siteName",job.site_name,"text",{ readonly:true });
    const start = control("startTime",demo ? "" : job.start_time,"time",{ required:true });
    const lunch = control("lunchBreak","","text",{ maxlength:100 });
    const wait = binary("countertopWait","天板乗せ待機");
    const end = control("endTime","","time",{ required:true });
    const unpacking = binary("unpackingAssistance","開梱・施工補助");
    const countertop = binary("countertopAssistance","天板乗せ");
    const craftsman = control("craftsman","","text",{maxlength:300});
    const bath = binary("bathtubAssistance","浴槽（洗い場乗せ）");
    const notes = control("notes","","textarea",{ maxlength:10000 });
    const checked = new Set(ordered.filter((person) => job.members.some(({id}) => id === person.id)).map(({id}) => id));
    const memberInputs = ordered.map((person) => el("input",{ type:"checkbox",value:person.id,checked:checked.has(person.id) }));
    memberInputs.forEach((input,index) => input.addEventListener("input",() => {
      const {id} = ordered[index];
      if (input.checked) checked.add(id);
      else checked.delete(id);
    }));
    const already = state.reports.find((report) => report.job_id === job.id && report.delivery_state !== "draft");
    const button = el("button", { class:"primary", type:"submit", disabled: !state.sendEnabled || Boolean(already) }, "Gmailで送信");
    const connection = demo ? "事務デモでは送信できません。" : already ? (already.delivery_state === "sent" ? "送信済み" : "送信結果をGmailで確認してください。") :
      state.sendEnabled ? "" : "未接続";
    const id = crypto.randomUUID();
    function fields() {
      const selected = [...checked].map((id) => everyone.get(id));
      return {
        id,jobId:job.id, workDate:demo ? job.work_date : date, siteName:job.site_name, startTime:start.value, lunchBreak:lunch.value,
        countertopWait:wait.value, endTime:end.value, unpackingAssistance:unpacking.value,
        bathtubAssistance:bath.value, countertopAssistance:countertop.value, craftsman:craftsman.value, notes:notes.value,
        memberNames:selected.map((person) => person.name),memberIds:selected.map((person) => person.id),
      };
    }
    function update() {
      const content = reportContent(fields(),{demo:Boolean(demo)});
      subject.textContent = content.subject;
      preview.textContent = "件名：" + content.subject + "\n\n" + content.body;
    }
    const form = el("form", {
      class:"report-form", oninput:update, onsubmit: async (event) => {
        event.preventDefault();
        if (demo || !window.confirm("この内容で完了報告をGmailで送信しますか？")) return;
        let sent = false;
        await run(button, status, async () => {
          await api("/api/reports", fields());
          state.reports.push({ job_id:job.id,delivery_state:"sent" });
          sent = true;
          message(status,"送信しました。");
        });
        if (sent) button.disabled = true;
      },
    },
    el("section",{class:"report-subject"},el("h2",{},"件名"),subject),
    el("div",{class:"report-rows"},
      demo || jobs.length > 1 ? label("現場名",jobSelect) : label("現場名",name),
      label("開始時間",start),label("昼休憩時間",lunch),
      el("div",{class:"report-line"},el("strong",{},"天板乗せ待機"),wait.node),label("終了時間",end)),
    el("section",{class:"report-rows"},
      el("h2",{},"追加作業"),
      el("div",{class:"report-line"},el("strong",{},"開梱・施工補助"),unpacking.node),
      el("div",{class:"report-line"},el("strong",{},"天板乗せ"),countertop.node),
      el("div",{class:"report-line"},el("strong",{},"浴槽（洗い場乗せ）"),bath.node)),
    el("div",{class:"report-box"},label("職人名記入",craftsman)),
    el("div",{class:"report-box"},label("その他：",notes)),
    el("p",{class:"report-sign"},"住設搬入よろず"),
    el("section",{class:"report-box"},el("h2",{},"メンバー"),
      el("div",{class:"row"},ordered.map((person,i) => el("label",{class:"check chip"},memberInputs[i],person.name)))),
    el("section",{class:"report-box"},el("h2",{},"報告文プレビュー"),preview),
    el("div",{class:"report-send"},button,el("span",{class:"muted"},connection),status));
    const context = el("details",{class:"panel"},el("summary",{},"確定済みの手配を確認"),jobCard(job,false));
    panel.replaceChildren(form,context);
    update();
  }
  jobSelect.addEventListener("change",show);
  show();
}

start().catch((error) => main.replaceChildren(el("h1", {}, "よろず社内ポータル"), el("p", { class:"error", role:"alert" }, error.message)));
