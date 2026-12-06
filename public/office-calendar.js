import { action, el, label, run, tokyoToday } from "./ui.js";

const storageKey = "yorozu-office-calendar-demo-v1";
export function confirmedCalendarJobs() {
  const entries = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
  return entries.filter(({confirmed}) => confirmed).map((entry) => ({
    id:entry.id,site_name:entry.title,work_date:entry.date,instructions:entry.request,
    members:entry.members.map((name,index) => ({id:"demo-member-"+name,name,seniority:index})),
  }));
}

const members = ["小島","デモ作業員A","デモ作業員B"];
const weekdays = ["日","月","火","水","木","金","土"];
const statusOf = (entry) => entry.confirmed ? "デモ手配確定済み" : entry.ready ? "公開待ち" : entry.members.length ? "仮割り振り済み" : "未手配";

function fixtures(month) {
  return [
    {id:"DEMO-001",title:"デモ現場 A",date:month+"-05",request:"住設機器の搬入依頼",members:[],ready:false},
    {id:"DEMO-002",title:"デモ現場 B",date:month+"-12",request:"搬入と開梱の依頼",members:[members[0]],ready:false},
    {id:"DEMO-003",title:"デモ現場 C",date:month+"-12",request:"住設機器の搬入依頼",members:[members[1]],ready:true},
    {id:"DEMO-004",title:"デモ現場 D",date:"",request:"搬入希望日を先方と調整中",members:[],ready:false},
  ];
}

export function mountOfficeCalendar(panel) {
  let month = tokyoToday().slice(0,7);
  const cases = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") ?? fixtures(month);
  const calendar = el("section",{"aria-label":"作業予定日別"});
  const undated = el("section");
  const confirmed = el("section");
  const detail = el("section",{"aria-label":"案件詳細"});
  const status = el("p",{role:"status"});
  let selectedId;

  function monthShift(offset) {
    const [year,index] = month.split("-").map(Number);
    month = new Date(Date.UTC(year,index-1+offset,1)).toISOString().slice(0,7);
    render();
  }

  function caseButton(entry) {
    return action(entry.title,() => openCase(entry),{
      class:"office-calendar-case",
      "aria-pressed":String(selectedId === entry.id),
    });
  }

  function listCases(items) {
    return items.map((entry) => el("li",{},caseButton(entry),el("span",{class:"chip"},statusOf(entry))));
  }

  function render() {
    const [year,index] = month.split("-").map(Number);
    const count = new Date(Date.UTC(year,index,0)).getUTCDate();
    const firstDay = new Date(Date.UTC(year,index-1,1)).getUTCDay();
    const dates = new Map();
    for (const entry of cases) {
      if (entry.confirmed || entry.date.slice(0,7) !== month) continue;
      if (!dates.has(entry.date)) dates.set(entry.date,[]);
      dates.get(entry.date).push(entry);
    }
    const cells = Array.from({length:Math.ceil((firstDay+count)/7)*7},(_,i) => {
      const day = i-firstDay+1;
      if (day < 1 || day > count) return el("div",{class:"office-calendar-blank","aria-hidden":"true"});
      const date = month+"-"+String(day).padStart(2,"0");
      const entries = dates.get(date) ?? [];
      return el("div",{class:"office-calendar-day", "data-empty":String(!entries.length)},
        el("time",{datetime:date},day+"日"),el("ul",{},listCases(entries)));
    });
    calendar.replaceChildren(el("div",{class:"actions office-calendar-month"},
      action("前の月",() => monthShift(-1)),
      el("h3",{"aria-live":"polite"},year+"年"+index+"月"),
      action("次の月",() => monthShift(1))),
    el("div",{class:"office-calendar-grid"},
      weekdays.map((day) => el("div",{class:"office-calendar-weekday","aria-hidden":"true"},day)),cells),
    !dates.size && el("p",{class:"muted"},"この月に未確定の現場はありません。"));
    const done = cases.filter(({confirmed}) => confirmed);
    confirmed.replaceChildren(el("h3",{},"確定済みデモ手配"),done.length ? el("ul",{class:"office-calendar-undated"},listCases(done)) : el("p",{},"確定済みのデモ手配はありません。"));
    const pending = cases.filter(({date}) => !date);
    undated.replaceChildren(el("h3",{},"日程未定"),pending.length ?
      el("ul",{class:"office-calendar-undated"},listCases(pending)) : el("p",{},"日程未定の依頼はありません。"));
  }

  function persist(entry,updated) {
    sessionStorage.setItem(storageKey,JSON.stringify(cases.map((item) => item.id === entry.id ? updated : item)));
    Object.assign(entry,updated);
    if (entry.date) month = entry.date.slice(0,7);
    openCase(entry,false);
  }

  function openCase(entry,focus = true) {
    selectedId = entry.id;
    render();
    const heading = el("h3",{tabindex:-1},entry.title);
    if (entry.confirmed) {
      status.textContent = "";
      detail.replaceChildren(heading,el("p",{},entry.id+" · "+statusOf(entry)),el("p",{},entry.date),
        el("p",{},entry.request),el("p",{},entry.members.join("、")),
        el("a",{href:"/demo/today?date="+encodeURIComponent(entry.date)},"作業員側のデモで見る"),status);
      if (focus) { heading.focus({preventScroll:true}); detail.scrollIntoView({block:"nearest"}); }
      return;
    }
    const date = el("input",{type:"date",value:entry.date});
    const request = el("textarea",{rows:3,maxlength:1000,value:entry.request});
    const stage = el("input",{type:"checkbox",checked:entry.ready});
    const selection = members.map((name) => ({
      name,input:el("input",{type:"checkbox",checked:entry.members.includes(name)}),
    }));
    const team = el("fieldset",{},el("legend",{},"仮割り振りメンバー"),selection.map(({name,input}) =>
      el("label",{class:"check"},input,name)));
    const save = el("button",{type:"submit",class:"primary"},"仮割り振りを保存");
    const confirm = action("デモ手配を確定",(event) => run(event.currentTarget,status,() => {
      persist(entry,{...entry,confirmed:true});
      status.textContent = "デモ手配を確定しました。";
      detail.querySelector("h3").focus();
    }),{disabled:!entry.date || !entry.members.length});
    const form = el("form",{onsubmit:(event) => {
      event.preventDefault();
      run(save,status,() => {
        const chosen = selection.filter(({input}) => input.checked).map(({name}) => name);
        if (stage.checked && (!date.value || !chosen.length)) throw new Error("公開待ちにするには作業予定日とメンバーを選んでください。");
        if (!request.value.trim()) throw new Error("依頼内容を入力してください。");
        const updated = {...entry,date:date.value,request:request.value.trim(),members:chosen,ready:stage.checked};
        persist(entry,updated);
        detail.querySelector("button[type=submit]").focus();
        status.textContent = statusOf(entry)+"として保存しました。";
      });
    }},label("作業予定日",date),label("依頼内容",request),team,
    el("label",{class:"check"},stage,"公開待ちにする"),
    el("div",{class:"actions"},save,confirm));
    form.addEventListener("input",() => { confirm.disabled = true; });
    status.textContent = "";
    detail.replaceChildren(heading,el("p",{},entry.id+" · "+statusOf(entry)),form,status);
    if (focus) { heading.focus({preventScroll:true}); detail.scrollIntoView({block:"nearest"}); }
  }

  panel.append(el("h3",{},"未確定カレンダー"),
    el("p",{class:"muted"},"デモ案件です。作業予定日とメンバーを保存すると、デモ手配を確定できます。"),
    calendar,undated,confirmed,detail);
  render();
}
