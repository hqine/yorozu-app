import { dateIsValid } from "./shared.js";

export const arrangementFields = {
  site_name: ["現場名","物件名","工事名"],
  work_date: ["作業日","納品日","搬入日","日付"],
  start_time: ["開始予定","開始時間","作業開始","搬入時間","納品時間"],
  planned_end_time: ["終了予定","終了時間","作業終了","完了予定"],
  location: ["住所","現場住所","現場場所"],
  assigned_names: ["割り振りメンバー","メンバー","割り振り","作業員"],
  engineer: ["担当エンジニア","エンジニア"],
  instructions: ["注意事項","作業注意事項","注意点"],
};
const patterns = Object.entries(arrangementFields).map(([key,names]) =>
  [key,new RegExp(`^(?:${names.join("|")})[：:][ \\t]*(.*)$`,"gm")]);

function normalize(key,value) {
  if (key === "work_date") {
    const match = value.normalize("NFKC").match(/^(\d{4})[年/.-](\d{1,2})[月/.-](\d{1,2})日?$/);
    const date = match?.slice(1).map((part) => part.padStart(2,"0")).join("-");
    return dateIsValid(date) ? date : null;
  }
  if (key === "start_time" || key === "planned_end_time") {
    const match = value.normalize("NFKC").match(/^(\d{1,2}):([0-5]\d)$/);
    return match && Number(match[1]) <= 23 ? match[1].padStart(2,"0") + ":" + match[2] : null;
  }
  return value.slice(0,1000);
}

export function extractArrangement(sources) {
  const fields = Object.fromEntries(patterns.map(([key]) => [key,{value:null,evidence:[]}]));
  const issues = [];
  for (const {label,text} of sources) {
    if (/(?:変更|取消し?|取り消し|キャンセル|中止)(?!\s*(?:なし|ありません))/u.test(text)) issues.push({kind:"change",source:label});
    for (const [key,regex] of patterns) {
      for (const match of text.matchAll(regex)) {
        const raw = match[1].trim().slice(0,1000);
        if (!raw) continue;
        if (fields[key].evidence.length >= 8) {
          issues.push({kind:"ambiguous",field:key,source:label});
          break;
        }
        fields[key].evidence.push({source:label,raw,value:normalize(key,raw)});
      }
    }
  }
  for (const [key,field] of Object.entries(fields)) {
    const values = new Set(field.evidence.map(({value}) => value));
    if (!values.size) issues.push({kind:"missing",field:key});
    else if (values.size !== 1 || values.has(null)) issues.push({kind:"ambiguous",field:key});
    else if (!issues.some((issue) => issue.field === key)) field.value = [...values][0];
  }
  return {fields,issues};
}
