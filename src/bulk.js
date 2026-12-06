import { InputError } from "./shared.js";

export const bulkColumns = {
  members: ["id","name","line_user_id","home_station","seniority","active"],
  sites: ["id","name","location","nearest_station","cautions","active"],
  jobs: ["site_id","work_date","start_time","contractor_company","contractor_name","members"],
  questions: ["question","answer","category_id"],
  site_notes: ["site_id","category_id","content","contractor_name","product_known","location","cautions"],
};

export function parseBulk(section, source) {
  if (!Object.hasOwn(bulkColumns, section)) throw new InputError("投入先を確認してください。");
  const text = source.replace(/^\ufeff/, "").replace(/\r\n?/g,"\n");
  const firstLine = text.split("\n",1)[0];
  const separator = firstLine.includes("\t") ? "\t" : ",";
  const records = [];
  let row = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  for (const char of text + "\n") {
    if (quoted) {
      if (char === '"') { quoted = false; closed = true; }
      else cell += char;
    } else if (closed && char === '"') {
      cell += '"'; quoted = true; closed = false;
    } else if (char === separator || char === "\n") {
      row.push(cell);
      cell = ""; closed = false;
      if (char === "\n") { if (row.some((value) => value.trim())) records.push(row); row = []; }
    } else if (!closed && char === '"' && !cell) {
      quoted = true;
    } else if (!closed && char !== '"') {
      cell += char;
    } else throw new InputError("CSVの引用符を確認してください。");
  }
  if (quoted) throw new InputError("CSVの引用符が閉じていません。");
  const keys = records.shift()?.map((name) => name.trim()) ?? [];
  if (!keys.length || new Set(keys).size !== keys.length || keys.some((key) => !bulkColumns[section].includes(key))) {
    throw new InputError("見出しをテンプレートに合わせてください。");
  }
  if (!records.length || records.length > 20) throw new InputError("1回の投入は1〜20件です。");
  return records.map((values,index) => {
    if (values.length !== keys.length) throw new InputError(`${index+1}件目の列数が見出しと一致しません。`);
    return Object.fromEntries(keys.map((key,i) => [key,values[i]]));
  });
}
