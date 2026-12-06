import { cp, readFile, writeFile } from "node:fs/promises";

const input = new URL("../public/",import.meta.url);
const output = new URL("../.wrangler/review-public/",import.meta.url);
await cp(input,output,{recursive:true});
async function edit(file, transform) {
  const path = new URL(file,output);
  const source = await readFile(path,"utf8");
  const updated = transform(source);
  if (updated === source) throw new Error("Preview override did not apply: " + file);
  await writeFile(path,updated);
}
await edit("app.js",(source) => {
  const start = source.indexOf('  const config = await api("/api/config");');
  const end = source.indexOf('  document.querySelector("#identity")',start);
  if (start < 0 || end < 0) throw new Error("Login code changed");
  return source.slice(0,start) + '  member = await api("/api/session");\n  setAdminToken("review");\n' + source.slice(end);
});
await edit("app.js",(source) => source.replace('import { action,','import { setAdminToken, action,'));
await edit("index.html",(source) => source
  .replace(/  <script src="https:\/\/static\.line-scdn\.net\/[^\n]+\n/,"")
  .replace('  <main id="screen"','  <p style="margin:0;padding:.5rem 1rem;background:#fff2cd;color:#4b3812">確認用プレビュー · すべて模擬データ</p>\n  <main id="screen"'));
await edit("map-screen.js",(source) => {
  const start = source.indexOf('  const locate = action(');
  const end = source.indexOf('  function interact(',start);
  if (start < 0 || end < 0) throw new Error("Location code changed");
  const sample = 'locationSuccess({coords:{latitude:35.6812,longitude:139.7671,heading:30}},true)';
  return (source.slice(0,start) + `  const locate = action("模擬の現在地", () => ${sample});\n\n` + source.slice(end))
    .replace('  await chooseTab(tab);','  await chooseTab(tab);\n  ' + sample + ';');
});
await edit("admin-screen.js",(source) => source
  .replace('el("div",{class:"row"},lock,csv)', 'el("p",{class:"muted"},"確認用。保存・CSV出力は無効です。")'));
