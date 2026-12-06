import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { extractPdf } from "./arrangement-pdf.mjs";

export async function runIntake(api, extract = extractPdf) {
  let processed = 0;
  for (let i=0;i<5;i++) {
    const {id} = await api("next");
    if (!id) break;
    const destination = new URLSearchParams({id});
    const {pdfs} = await api("pdf?" + destination);
    const results = [];
    for (const pdf of pdfs.filter(({size}) => size <= 5 * 1024 * 1024).slice(0,3)) {
      const {data} = await api("pdf?" + new URLSearchParams({id,attachment:pdf.id}));
      let text;
      try { text = await extract(data); } catch { text = null; }
      results.push({id:pdf.id,text:typeof text === "string" && text.length <= 18000 ? text : null});
    }
    const result = await api("result",{id,pdfs:results});
    if (!result.skipped) processed++;
  }
  return processed;
}

async function main() {
  const origin = new URL(process.env.ARRANGEMENT_RUNNER_URL ?? "");
  const token = process.env.ARRANGEMENT_RUNNER_TOKEN ?? "";
  if (origin.protocol !== "https:" || origin.username || origin.password || !/^[a-f0-9]{64}$/.test(token)) {
    throw new Error("HTTPSの接続先と専用トークンを設定してください。");
  }
  const api = async (route,data) => {
    const response = await fetch(new URL("/api/intake-runner/" + route,origin),{
      method:data ? "POST" : "GET",
      headers:{Authorization:"Bearer " + token,...(data ? {"Content-Type":"application/json"} : {})},
      body:data ? JSON.stringify(data) : undefined,
      redirect:"error",signal:AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`取り込みAPIが応答しました（HTTP ${response.status}）。`);
    return response.json();
  };
  const watch = process.argv.includes("--watch");
  do {
    const start = Date.now();
    try { console.log(`PDF確認候補を ${await runIntake(api)} 件更新。`); }
    catch (error) {
      if (!watch) throw error;
      console.error("PDF取り込みを完了できませんでした。次の定期実行で再試行します。");
    }
    if (watch) await sleep(Math.max(1000,300000 - (Date.now() - start)));
  } while (watch);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {console.error("PDF取り込みに失敗しました。接続設定・専用トークンを確認してください。"); process.exitCode = 1;});
}
