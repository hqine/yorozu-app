import { openBrowserPdf, browserPdfText } from "./pdf-browser.js";
import { action, api, control, el, feeOptions, label, message, run, select, tokyoToday, unknownYesNo } from "./ui.js";

const active = [[1,"有効"],[0,"無効"]];
const noYes = [[0,"いいえ"],[1,"はい"]];
const geo = [["latitude","緯度","number","","any"],["longitude","経度","number","","any"]];
const forms = {
  members: ["作業者の登録・承認",[
    ["name","名前","required"],["line_user_id","LINEユーザーID"],["home_station","自宅最寄り駅"],
    ["seniority","先輩順（小さい番号が先）","number",""],["active","状態",active,1],
  ]],
  sites: ["現場",[
    ["name","現場名","required"],["location","場所"],["nearest_station","最寄り駅"],["cautions","現場の注意点","textarea"],["active","状態",active,1],
  ]],
  jobs: ["既存の手配台帳",[]],
  question_categories: ["Q&Aカテゴリ",[["name","カテゴリ名","required"],["active","状態",active,1]]],
  questions: ["Q&A",[
    ["question","質問","required"],["category_id","カテゴリ","question_categories"],["answer","回答","textarea"],
  ]],
  site_note_categories: ["現場情報カテゴリ",[["name","カテゴリ名","required"],["active","状態",active,1]]],
  site_notes: ["現場情報",[
    ["site_id","現場","sites"],["category_id","カテゴリ","site_note_categories"],["content","内容","textarea"],
    ["contractor_name","施工職人さん"],
    ["product_known","商品の確認状態",[["","不明"],[1,"既知"],[0,"未知"]],""],
  ]],
  categories: ["ご飯屋さんカテゴリ",[["name","カテゴリ名","required"],["active","状態",active,1]]],
  smoking_spots: ["喫煙所",[
    ["name","名称","required"],...geo,["source_url","公開データの出典URL","url"],
    ["prefecture","都県",["","東京都","神奈川県","埼玉県","千葉県","茨城県","栃木県","群馬県"].map((value) => [value,value || "選択してください"]),"",true],
    ["certainty","確実性",[["confirmed","確実にある"],["probable","たぶんある"],["possibly_removed","無くなっているかも"]],"probable"],
    ["free_public","無料の公共喫煙所",noYes,0],["fallback","カフェ等の代替候補",noYes,0],
    ["fee","料金",feeOptions,""],["setting","屋内／屋外",[["","不明"],["indoor","屋内"],["outdoor","屋外"]],""],
    ["cigarette","紙巻き",unknownYesNo,""],["heated","加熱式",unknownYesNo,""],
  ]],
  restrooms: ["トイレ",[
    ["name","名称","required"],...geo,["kind","種類",[["public","公衆トイレ"],["park","公園のトイレ"],["convenience_store","コンビニ"]],"public"],
    ["opening_hours","利用可能時間"],["fee","料金",feeOptions,""],["access_notes","利用対象"],["cleanliness","清潔さ"],
  ]],
  stations: ["駅",[["name","駅名","required"],...geo]],
  settings: ["Gmail・Sheets・Driveの接続設定",[]],
};

function field(key, title, type, placeholder, extra, data, lookups) {
  const value = data[key] ?? placeholder ?? "";
  let input;
  if (Array.isArray(type)) input = select(key,type,value,{required:extra === true});
  else if (["sites","question_categories","site_note_categories"].includes(type)) {
    input = select(key,[["",type === "sites" ? "選択してください" : "指定なし"],
      ...lookups[type].filter((entry) => entry.active || String(entry.id) === String(value)).map((entry) => [entry.id,entry.name])],
      value,{required:type !== "question_categories"});
  } else input = control(key,value,type === "required" ? "text" : type,
    {required:type === "required" || type === "number" || type === "url",step:extra,placeholder:key === "name" && data.exampleMember ? "例：小島" : null});
  return label(title,input);
}

function editEntity(panel, section, entry, lookups, refresh) {
  const details = forms[section][1];
  const status = el("p",{role:"status"});
  const save = el("button",{type:"submit",class:"primary"},"保存");
  const form = el("form",{class:"card",onsubmit:(event) => {
    event.preventDefault();
    run(save,status,async () => {
      const values = Object.fromEntries(new FormData(form));
      await api("/api/admin/" + section,{...values,id:entry.id == null ? null : String(entry.id)});
      await refresh();
    });
  }},
  el("h3",{},entry.id == null ? "新規登録" : "編集"),
  section === "members" && (entry.id == null ? label("メンバーID",control("new_id","","text",{required:true,maxlength:100})) : el("p",{},"メンバーID " + entry.id)),
  ["sites","question_categories","site_note_categories"].includes(section) && entry.id != null && el("p",{class:"muted"},"ID " + entry.id),
  el("div",{class:"grid"},details.map(([...spec]) => field(spec[0],spec[1],spec[2],spec[3],spec[4],{...entry,exampleMember:section === "members"},lookups))),
  el("div",{class:"row"},save,entry.id != null && ["questions","site_notes","members","sites","question_categories","site_note_categories","categories"].includes(section) &&
    action("削除",(event) => {
      if (!window.confirm(["questions","site_notes"].includes(section) ? "この項目を削除しますか？" : "この項目を選択肢から外しますか？")) return;
      run(event.currentTarget,status,async () => {
        await api("/api/admin/" + section,{id:String(entry.id),remove:true});
        await refresh();
      });
    })),status);
  if (section === "site_notes") {
    const sitePicker = form.elements.namedItem("site_id");
    const location = control("location");
    const cautions = control("cautions","","textarea");
    const fields = el("div",{class:"grid"},label("現場の場所",location),label("現場固有の注意点",cautions));
    function showSite() {
      const site = lookups.sites.find((item) => String(item.id) === sitePicker.value);
      fields.hidden = !site;
      location.disabled = cautions.disabled = !site;
      location.value = site?.location ?? "";
      cautions.value = site?.cautions ?? "";
    }
    form.querySelector(".grid").after(fields);
    sitePicker.addEventListener("change",showSite);
    showSite();
  }
  panel.replaceChildren(form);
}

function editJob(panel, job, sites, members, refresh, importDraft) {
  const data = job ?? importDraft?.data ?? {work_date:tokyoToday()};
  const status = el("p",{role:"status"});
  const save = el("button",{class:"primary",type:"submit"},importDraft ? "確認して手配を確定" : "保存");
  const usedMembers = new Set(data.members ?? []);
  const selectedSite = select("site_id",[["","現場を選択してください"],...sites.filter((site) => site.active || site.id === data.site_id).map((site) => [site.id,site.name])],
    data.site_id,{required:!importDraft});
  const missingSite = el("div");
  function showMissingSite() { missingSite.hidden = Boolean(selectedSite.value) || !importDraft; }
  selectedSite.addEventListener("change", showMissingSite);
  if (importDraft) {
    missingSite.append(label("新規現場名",control("new_site_name",data.site_name)),label("場所",control("new_site_location",data.location)),label("最寄り駅",control("new_site_station",data.nearest_station)));
  }
  showMissingSite();
  const form = el("form",{class:"card",onsubmit:(event) => {
    event.preventDefault();
    run(save,status,async () => {
      const values = Object.fromEntries(new FormData(form));
      const people = new FormData(form).getAll("members");
      await api("/api/admin/jobs",{...values,members:people,id:job?.id,source_message_id:importDraft?.id ?? job?.source_message_id});
      await refresh();
    });
  }},
  el("h3",{},job ? "手配を編集" : importDraft ? "手配メールを確認" : "手配を登録"),
  label("現場",selectedSite),missingSite,
  el("div",{class:"grid"},
    label("現場日",control("work_date",data.work_date,"date",{required:true})),
    label("開始時間",control("start_time",data.start_time,"time",{required:true})),
    label("終了予定",control("planned_end_time",data.planned_end_time,"time")),
    label("担当エンジニア",control("engineer",data.engineer)),
    label("施工会社",control("contractor_company",data.contractor_company)),label("施工職人さん",control("contractor_name",data.contractor_name))),
  label("手配の住所",control("job_address",data.job_address ?? (importDraft ? data.location : ""))),
  label("注意事項",control("instructions",data.instructions,"textarea")),
  importDraft && el("label",{class:"check"},el("input",{type:"checkbox",name:"reviewed",value:"yes",required:true}),"原文と照合しました"),
  el("h3",{},"割り振りメンバー"),
  el("div",{class:"row"},members.filter((person) => person.active || usedMembers.has(person.id)).map((person) =>
    el("label",{class:"check"},el("input",{name:"members",type:"checkbox",value:person.id,checked:usedMembers.has(person.id)}),person.name))),
  el("div",{class:"row"},save,job && action("手配を削除",(event) => {
    if (!window.confirm("この手配を現場一覧から削除しますか？")) return;
    run(event.currentTarget,status,async () => { await api("/api/admin/jobs",{id:job.id,archive:true}); await refresh(); });
  })),status);
  panel.replaceChildren(form);
}

async function pdfText(encoded) {
  const doc = await openBrowserPdf(encoded);
  try { return await browserPdfText(doc); }
  finally { await doc.destroy(); }
}

async function mailPanel(panel, sites, members, refresh) {
  const state = await api("/api/admin/mail-status");
  const details = el("details",{class:"panel"},el("summary",{},"Gmail手配メール取り込み"));
  panel.append(details);
  if (!state.connected) { details.append(el("p",{class:"muted"},"未接続")); return; }
  const query = control("q","","search",{required:true,placeholder:"例：件名や送信元"});
  const status = el("p",{role:"status"});
  const results = el("div");
  const review = el("div");
  const edit = el("div");
  const search = el("button",{type:"submit"},"Gmailを検索");
  function showDraft(id,data) {
    const normalize = (value) => value.normalize("NFKC").replace(/\s/g,"");
    const names = (data.assigned_names ?? "").split(/[、,／\/・]/).map(normalize);
    const matchedSites = sites.filter((entry) => entry.active && entry.name === data.site_name &&
      (!data.location || normalize(entry.location ?? "") === normalize(data.location)));
    data.site_id = matchedSites.length === 1 ? matchedSites[0].id : undefined;
    const activePeople = members.filter((person) => person.active);
    data.members = activePeople.filter((person) => names.includes(normalize(person.name)) &&
      activePeople.filter((other) => normalize(other.name) === normalize(person.name)).length === 1).map((person) => person.id);
    editJob(edit,null,sites,members,refresh,{id,data});
  }
  async function setDraft(id,text) {
    showDraft(id,await api("/api/admin/mail-parse",{text}));
  }
  const intake = el("details",{class:"panel"},el("summary",{},"取り込み候補"));
  const candidateList = el("div",{role:"status"});
  const candidateLabels = {
    site_name:"現場名",work_date:"作業日",start_time:"開始予定",planned_end_time:"終了予定",
    location:"住所",assigned_names:"割り振りメンバー",engineer:"担当エンジニア",instructions:"注意事項",
  };
  const issueText = {
    change:"変更・取消の可能性",missing:"記載なし",ambiguous:"食い違い・形式の確認が必要",noPdf:"PDFなし",
    pdfPending:"PDFを端末で読み取ってください",limited:"自動処理の上限外",noText:"画像のみ、または文字を取得できません",pdfFailure:"PDFを読み取れません",
    mailFailure:"メールの原文を取得できません",interrupted:"読み取りが中断しました",
  };
  const reload = action("候補を更新",() => run(reload,status,async () => {
    const candidates = await api("/api/admin/mail-candidates");
    candidateList.replaceChildren(...candidates.map((candidate) => {
      const busy = ["pending","processing"].includes(candidate.status);
      const change = candidate.issues.some(({kind}) => kind === "change");
      const pdfPending = candidate.issues.some(({kind}) => kind === "pdfPending");
      const readPdf = action("添付PDFを読み取る",() => run(readPdf,status,async () => {
        const id = candidate.message_id;
        const mail = await api("/api/admin/mail?" + new URLSearchParams({id}));
        const pdfs = [];
        for (const pdf of mail.pdfs.filter((item) => item.size <= 5 * 1024 * 1024).slice(0,3)) {
          try {
            const file = await api("/api/admin/mail?" + new URLSearchParams({id,attachment:pdf.id}));
            const text = await pdfText(file.data);
            pdfs.push({id:pdf.id,text:text.length > 18000 ? null : text});
          } catch { pdfs.push({id:pdf.id,text:null}); }
        }
        await api("/api/admin/mail-candidate-pdf",{id,pdfs});
        reload.click();
      }));
      return el("details",{class:"panel"},el("summary",{},candidate.subject || "手配メール",
        busy ? " · 読み取り待ち" : candidate.issues.length ? " · 要確認" : ""),
        candidate.received_at && el("p",{class:"muted"},new Intl.DateTimeFormat("ja-JP",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Tokyo"}).format(candidate.received_at)),
        el("a",{href:"https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(candidate.message_id),
          target:"_blank",rel:"noopener noreferrer"},"Gmailで原文・添付を開く"),
        el("ul",{},candidate.issues.map(({kind,field,source}) => el("li",{},[candidateLabels[field],source,issueText[kind]].filter(Boolean).join(" · ")))),
        el("dl",{},Object.entries(candidate.fields).flatMap(([key,{value,evidence}]) => [
          el("dt",{},candidateLabels[key] ?? key),el("dd",{},value ?? "—",
            evidence.map((item) => el("div",{class:"muted"},item.source + "： " + item.raw))),
        ])),
        !busy && candidate.issues.some(({kind}) => ["pdfPending","interrupted","pdfFailure","mailFailure"].includes(kind)) && readPdf,
        change ? el("p",{class:"muted"},"変更・取消は、原文と照合して既存の手配を個別に編集してください。") :
          !busy && !pdfPending && action("原文を確認して編集",() => {
            showDraft(candidate.message_id,Object.fromEntries(Object.entries(candidate.fields).flatMap(([key,{value}]) => value == null ? [] : [[key,value]])));
            edit.scrollIntoView({block:"nearest"});
          }));
    }));
    if (!candidates.length) candidateList.append(el("p",{class:"muted"},"取り込み候補はありません。"));
  }));
  intake.addEventListener("toggle",() => { if (intake.open) reload.click(); });
  intake.append(reload,candidateList);
  const form = el("form",{onsubmit:(event) => {
    event.preventDefault();
    run(search,status,async () => {
      review.replaceChildren(); edit.replaceChildren();
      const emails = await api("/api/admin/mail?" + new URLSearchParams({q:query.value}));
      results.replaceChildren(...emails.map((mail) => el("p",{},action(mail.subject || "件名なし",(event) =>
        run(event.currentTarget,status,async () => {
          const result = await api("/api/admin/mail?" + new URLSearchParams({id:mail.id}));
          const text = control("mail_text",result.text,"textarea");
          const prepare = action("本文から登録候補を更新",(event) => run(event.currentTarget,status,() => setDraft(mail.id,text.value)));
          review.replaceChildren(el("a",{href:"https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(mail.id),
            target:"_blank",rel:"noopener noreferrer"},"Gmailで原文を開く"),label("本文・PDF抽出テキスト",text),
            el("div",{class:"row"},result.pdfs.map((pdf) => action(pdf.name || "PDF",(event) =>
              run(event.currentTarget,status,async () => {
                const file = await api("/api/admin/mail?" + new URLSearchParams({id:mail.id,attachment:pdf.id}));
                const extracted = await pdfText(file.data);
                if (!extracted.trim()) throw new Error("PDFの文字を抽出できません。原文を確認して手入力してください。");
                text.value += "\n" + extracted;
                await setDraft(mail.id,text.value);
              }))),prepare));
          await setDraft(mail.id,text.value);
        }),{disabled:mail.imported}),mail.imported ? " 取込済み" : "",mail.date ? " " + mail.date : "")));
      if (!emails.length) results.append(el("p",{},"該当するメールはありません。"));
    });
  }},label("検索条件",query),search);
  details.append(intake,form,status,results,review,edit);
}

function bulkPanel(section, refresh) {
  const panel = el("details",{class:"panel"},el("summary",{},"CSV・テキスト一括投入"));
  const status = el("p",{role:"status"});
  const preview = el("div");
  const source = control("bulk-source","","textarea",{maxlength:60000});
  const file = control("bulk-file","","file",{accept:".csv,.tsv,.txt"});
  let checkedSource;
  const confirm = action("確認した内容を登録",() => run(confirm,status,async () => {
    if (source.value !== checkedSource) throw new Error("変更後の内容を再確認してください。");
    const result = await api("/api/admin/bulk",{section,source:checkedSource,commit:true});
    if (result.duplicate) { message(status,"この内容は登録済みです。"); return; }
    await refresh(`${result.imported}件を登録しました。`);
  }),{disabled:true});
  function clearPreview() {
    checkedSource = undefined;
    confirm.disabled = true;
    preview.replaceChildren();
  }
  source.addEventListener("input",clearPreview);
  file.addEventListener("change",async () => {
    clearPreview();
    const selected = file.files?.[0];
    if (!selected) return;
    if (selected.size > 180000) { message(status,"ファイルが大きすぎます。",true); return; }
    try {
      const data = await selected.arrayBuffer();
      try { source.value = new TextDecoder("utf-8",{fatal:true}).decode(data); }
      catch { source.value = new TextDecoder("shift_jis",{fatal:true}).decode(data); }
      message(status);
    } catch { message(status,"ファイルの文字コードを確認してください。",true); }
  });
  const check = action("登録候補を確認",() => run(check,status,async () => {
    clearPreview();
    const value = source.value;
    const result = await api("/api/admin/bulk",{section,source:value});
    if (value !== source.value) return;
    preview.replaceChildren(...result.entries.map((entry,index) => el("details",{class:"panel"},
      el("summary",{},`${index+1}件目 ${entry.name ?? entry.question ?? entry.site_id ?? ""}`),
      el("dl",{},Object.entries(entry).flatMap(([key,value]) => [el("dt",{},key),el("dd",{},value)])))));
    checkedSource = value;
    confirm.disabled = Boolean(result.duplicate);
    message(status,result.duplicate ? "この内容は登録済みです。" : `${result.entries.length}件を確認してください。`);
  }));
  const columns = el("code");
  panel.addEventListener("toggle",() => {
    if (!panel.open || columns.textContent) return;
    api("/api/admin/bulk-columns").then((result) => { columns.textContent = result[section].join(","); })
      .catch((error) => message(status,error.message,true));
  });
  panel.append(el("p",{},"1行目に見出しを付け、20件まで入力できます。"),columns,
    label("CSV・テキストファイル",file),label("CSV・タブ区切りテキストを貼り付け",source),
    el("div",{class:"row"},check,confirm),status,preview);
  return panel;
}

export async function mountAdmin(root,user) {
  if (!user.isAdmin) return;
  let generation = 0;
  const content = el("div");
  root.append(content);

  await api("/api/admin/status");
  const sectionSelect = select("section",[
    ...Object.entries(forms).map(([key,[name]]) => [key,name]),["roles","作業者の権限"],
  ],"members");
  const body = el("div");
  const status = el("p",{role:"status"});
  const csv = action("CSVをダウンロード",(event) => run(event.currentTarget,status,async () => {
    const file = await api("/api/admin/csv",undefined,{blob:true});
    const url = URL.createObjectURL(file);
    el("a",{href:url,download:"yorozu-jobs.csv"}).click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  }));
  content.replaceChildren(el("div",{class:"row"},csv),label("管理項目",sectionSelect),status,body);

  const mapTables = ["smoking_spots","restrooms","stations"];
  let mapPage = 0;
  let mapQuery = "";
  async function load(notice = "") {
    const version = ++generation;
    const section = sectionSelect.value;
    const panel = el("div");
    body.replaceChildren(panel);
    message(status,"読み込み中…");
    try {
      const paginated = mapTables.includes(section);
      const response = await api("/api/admin/" + section + (paginated ? "?" + new URLSearchParams({ page:mapPage,q:mapQuery }) : ""));
      const data = paginated ? response.entries : response;
      if (paginated) {
        const text = control("q",mapQuery,"search",{maxlength:100});
        panel.append(el("form",{class:"row",onsubmit:(event) => {
          event.preventDefault();
          mapPage = 0;
          mapQuery = text.value.trim();
          load();
        }},label("名称検索",text),el("button",{type:"submit"},"検索"),
        action("前のページ",() => { mapPage--; load(); },{disabled:mapPage === 0}),
        action("次のページ",() => { mapPage++; load(); },{disabled:!response.more})));
      }
      if (["members","sites","jobs","questions","site_notes"].includes(section)) panel.append(bulkPanel(section,load));
      if (section === "roles") {
        panel.append(...data.map((member) => {
          const inputs = Object.fromEntries(Object.entries({worker:"作業員",office:"事務班",admin:"管理者"}).map(([key,name]) => {
            const input = el("input",{type:"checkbox",checked:Boolean(member["role_"+key] || (key === "admin" && member.root)),
              disabled:Boolean(member.root && (key === "admin" || user.id !== member.id))});
            return [key,{input,name}];
          }));
          const save = action("権限を保存",(event) => run(event.currentTarget,status,async () => {
            await api("/api/admin/roles",{id:member.id,...Object.fromEntries(
              Object.entries(inputs).map(([key,{input}]) => [key,input.checked]))});
            message(status,"権限を保存しました。");
          }),{disabled:Boolean(member.root && user.id !== member.id)});
          return el("fieldset",{class:"card"},el("legend",{},member.name),
            Object.values(inputs).map(({input,name}) => el("label",{class:"check"},input,name)),save);
        }));
      } else if (section === "settings") {
        const [{sendAuthorized},connections] = await Promise.all([
          api("/api/admin/mail-status"),api("/api/admin/office-connections"),
        ]);
        const connectionLabels = {gmail:"事務用Gmail読み取り",sheets:"テスト用Sheets",drive:"テスト用Drive",pc:"事務用PCログイン"};
        panel.append(el("section",{class:"card"},el("h2",{},"事務用の接続設定"),
          Object.entries(connectionLabels).map(([key,name]) => el("p",{},name+"："+(connections[key] ? "設定済み" : "未接続"))),
          el("p",{},"接続情報はWorkerの環境設定で更新します。")));
        const save = el("button",{class:"primary",type:"submit"},"保存");
        const form = el("form",{class:"card",onsubmit:(event) => {
          event.preventDefault();
          run(save,status,async () => { await api("/api/admin/settings",Object.fromEntries(new FormData(form))); message(status,"保存しました。"); });
        }},el("h2",{},"外部連携"),el("p",{class:"muted"},"未接続"),
        label("外部連携先URL",control("external_url",data.external_url,"url")),label("メモ",control("external_memo",data.external_memo,"textarea")),
        el("h2",{},"完了報告"),el("p",{class:"muted"},sendAuthorized && data.report_recipient ? "送信設定済み" : "未接続"),label("送信先の会社メールアドレス",control("report_recipient",data.report_recipient,"email")),save);
        panel.append(form);
      } else if (section === "jobs") {
        const [sites,members] = await Promise.all([api("/api/admin/sites"),api("/api/admin/members")]);
        const editor = el("div");
        const siteNames = new Map(sites.map((site) => [site.id,site.name]));
        panel.append(action("手配を登録",() => editJob(editor,null,sites,members,load)),editor,
          ...data.map((entry) => el("div",{class:"card"},action(
            `${entry.work_date} ${entry.start_time} ${siteNames.get(entry.site_id) ?? ""}`,
            () => editJob(editor,entry,sites,members,load)))));
        await mailPanel(panel,sites,members,load);
      } else {
        const lookupTables = [...new Set(forms[section][1].map(([, , type]) => type).filter((type) => ["sites","question_categories","site_note_categories"].includes(type)))];
        const lookups = Object.fromEntries(await Promise.all(lookupTables.map(async (type) => [type,await api("/api/admin/" + type)])));
        const editor = el("div");
        panel.append(action("新規登録",() => editEntity(editor,section,{},lookups,load)),editor,
          ...data.map((entry) => el("div",{class:"card"},action(
            [entry.name ?? entry.question ?? entry.contractor_name ?? lookups.sites?.find((site) => site.id === entry.site_id)?.name ?? "現場情報", entry.active === 0 ? "（無効）" : ""].join(""),
            () => editEntity(editor,section,entry,lookups,load)))));
      }
      if (version === generation) message(status,notice);
    } catch (error) {
      if (version !== generation) return;
      message(status,error.message,true);
      if ([401,403].includes(error.status)) location.replace("/admin");
    }
  }
  sectionSelect.addEventListener("change",() => { mapPage = 0; mapQuery = ""; load(); });
  await load();
}
