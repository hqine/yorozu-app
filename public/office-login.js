import { action, api, el, run } from "./ui.js";

const panel = document.querySelector("#login");
const status = document.querySelector("#status");
const path = location.pathname.replace(/\/$/,"");
const challenge = new URLSearchParams(location.search).get("challenge");
const pair = (route,data = {}) => api("/api/office/pair/"+route,data);

async function lineLogin() {
  const {liffId} = await api("/api/config");
  if (!liffId || !window.liff) throw new Error("LINE連携は未設定です。");
  await window.liff.init({liffId});
  if (!window.liff.isLoggedIn()) return window.liff.login({redirectUri:location.href});
  const idToken = window.liff.getIDToken();
  try { await api("/api/session",{idToken}); }
  catch (error) {
    if (![400,401].includes(error.status) || !window.liff.getAccessToken()) throw error;
    await api("/api/session",{accessToken:window.liff.getAccessToken()});
  }
  location.reload();
}

async function showQr() {
  const [{url,code,expiresAt},{default:qrcode}] = await Promise.all([pair("start"),import("/vendor/qrcode-generator.mjs")]);
  const qr = qrcode(0,"M");
  qr.addData(url);
  qr.make();
  const display = el("img",{alt:"スマホで読み取る事務作業ログインQRコード",src:qr.createDataURL(5,20),width:280});
  const pc = el("div",{},display,el("p",{},"確認コード ",el("strong",{},code)),
    el("p",{},"スマホでQRを開き、同じコードを確認して承認してください。"));
  panel.replaceChildren(pc);
  while (Date.now() < expiresAt*1000) {
    await new Promise(resolve => setTimeout(resolve,3000));
    if (Date.now() >= expiresAt*1000) break;
    const result = await pair("redeem");
    if (!result.waiting) return location.replace("/office");
  }
  panel.replaceChildren(qrButton());
  status.textContent = "QRコードの期限が切れました。";
}

const qrButton = () => action("スマホでPCログインを承認",event =>
  run(event.currentTarget,status,async () => {
    try { await showQr(); }
    catch (error) { panel.replaceChildren(qrButton()); throw error; }
  }),{class:"primary"});
const lineButton = () => action("LINEで本人確認",event => run(event.currentTarget,status,lineLogin),{class:"primary"});

async function start() {
  if (path === "/office/authorize") {
    const code = /^([a-f0-9]{64})\.\d{10}\.[a-f0-9]{64}$/.exec(challenge)?.[1].slice(-6);
    if (!code) throw new Error("PCでQRコードを再表示してください。");
    const current = await api("/api/session").catch(error => {
      if (error.status !== 401) throw error;
      return null;
    });
    panel.append(el("p",{},"PCに表示された確認コードと照合してください。"),el("strong",{},code));
    if (!current) {
      panel.append(el("p",{},lineButton()));
      return;
    }
    panel.append(el("p",{},current.name + " として承認"),action("このPCを承認",event =>
      run(event.currentTarget,status,async () => {
        await pair("approve",{challenge});
        history.replaceState({},"","/office/authorize");
        panel.replaceChildren(el("p",{},"承認しました。PCに戻ってください。"));
      }),{class:"primary"}));
    return;
  }
  if (path === "/admin") {
    document.title = "管理者エリア | よろず社内ポータル";
    document.querySelector("h1").textContent = "管理者エリア";
    panel.append(lineButton());
    return;
  }
  if (path === "/demo" || path.startsWith("/demo/") || path === "/office/preview" || matchMedia("(pointer:coarse)").matches) panel.append(lineButton());
  else panel.append(qrButton());
}
start().catch(error => {status.textContent = error.message;});
