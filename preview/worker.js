import { today, hashToken } from "../src/shared.js";

const pages = new Set(["/", "/report", "/today", "/calendar", "/qa", "/sites", "/map", "/admin"]);
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
const member = { id:"sample-owner", name:"小島（確認用）", isAdmin:true, seniority:1, active:1, home_station:"例：東京" };
const people = [member, {id:"sample-crew",name:"小島（メンバー例）",seniority:2,active:1,home_station:"例：上野"}];
const sites = [
  { id:"sample-site",name:"サンプル｜丸の内現場",location:"東京都千代田区（架空の現場）",nearest_station:"東京駅",active:1,cautions:"搬入口で台車の通行幅を確認する。" },
  { id:"sample-site-2",name:"サンプル｜上野現場",location:"東京都台東区（架空の現場）",nearest_station:"上野駅",active:1,cautions:"到着後は受付に声をかける。" },
];
const categories = ["ラーメン","ハンバーガー","定食","カレー","中華","和食","洋食","カフェ","その他"].map((name,i) => ({id:i+1,name,active:1}));
const questions = [
  {id:"sample-q1",question:"搬入口が開いていないときは？",answer:"現場の担当者に連絡し、指示があるまで指定の場所で待機します。",category:"搬入",category_id:"qcat",awaiting_answer:0},
  {id:"sample-q2",question:"現場で追加の養生を頼まれたら？",answer:"",category:"搬入",category_id:"qcat",awaiting_answer:1},
];
const siteNotes = [{id:"note",site_id:sites[0].id,contractor_name:"山田（架空）",personality:"到着時の声かけを重視",compatibility:"搬入前に手順を確認すると進めやすい",product_known:0,product_notes:"角を保護して立て掛ける。"}];
const restaurants = [
  {id:"sample-food",name:"サンプル食堂",category:"定食",author:people[1].name,member_id:people[1].id,latitude:35.6832,longitude:139.768,stars:4,visits:2,distance:0.25,address:"丸の内（架空のお店）"},
  {id:"sample-cafe",name:"サンプルカフェ",category:"カフェ",author:member.name,member_id:member.id,latitude:35.676,longitude:139.762,stars:5,visits:1,distance:0.75,favorite:1},
];
const smoking = [{id:"sample-smoke",name:"サンプル公共喫煙所",latitude:35.6824,longitude:139.7653,distance:0.2,minutes:3,certainty:"confirmed",free_public:1,fee:"free",setting:"outdoor",cigarette:1,heated:1,prefecture:"東京都"}];
const restrooms = [{id:"sample-restroom",name:"サンプル公園トイレ",latitude:35.680,longitude:139.765,distance:0.25,kind:"park",opening_hours:"24時間",fee:"free",access_notes:"一般利用可",cleanliness:"清掃済み（表示例）"}];
const stations = [{id:"sample-station",name:"東京駅",latitude:35.6812,longitude:139.7671,distance:0}];
const jobList = () => sites.map((site,index) => ({
  id:"sample-job-"+index, site_id:site.id, site_name:site.name, work_date:today(), start_time:index ? "13:30" : "08:30",
  nearest_station:site.nearest_station, location:site.location, contractor_company:"サンプル住設", contractor_name:"山田（架空）",
  members:index ? [people[1]] : people,
}));

function json(value, status = 200) {
  return Response.json(value, {status,headers});
}

function loginPage() {
  return new Response(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>よろず確認用プレビュー</title><body><h1>よろず確認用プレビュー</h1><p id="status">専用リンクから開いてください。</p><script>
  const key = location.hash.slice(1);
  if (/^[a-f0-9]{64}$/.test(key)) {
    history.replaceState(null, "", location.pathname);
    document.querySelector("#status").textContent = "確認中…";
    fetch("/_review", {method:"POST",body:key}).then((response) => {
      if (!response.ok) throw Error();
      location.replace(location.pathname);
    }).catch(() => document.querySelector("#status").textContent = "リンクが無効か、期限が切れました。");
  }
  </script></body></html>`, {headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
}

function fixture(path, url) {
  const jobs = jobList();
  const data = {
    "/api/session":member,
    "/api/jobs":jobs.filter((job) => job.work_date >= url.searchParams.get("from") && job.work_date <= url.searchParams.get("through")),
    "/api/members":people, "/api/qa":questions,
    "/api/sites":[{...sites[0],...siteNotes[0],id:sites[0].id},sites[1]],
    "/api/reports":{sendEnabled:false,reports:[]},
    "/api/map/categories":categories,
    "/api/map/restaurant-detail":[{name:member.name}],
    "/api/admin/members":people, "/api/admin/jobs":jobs.map((job) => ({...job,members:job.members.map((item) => item.id)})),
    "/api/admin/sites":sites, "/api/admin/site_notes":siteNotes, "/api/admin/questions":questions,
    "/api/admin/question_categories":[{id:"qcat",name:"搬入",active:1}], "/api/admin/categories":categories,
    "/api/admin/smoking_spots":{entries:smoking,more:false}, "/api/admin/restrooms":{entries:restrooms,more:false},
    "/api/admin/stations":{entries:stations,more:false}, "/api/admin/settings":{}, "/api/admin/mail-status":{connected:false},
  };
  if (Object.hasOwn(data,path)) return json(data[path]);
  if (path === "/api/map/nearby") {
    const kind = url.searchParams.get("tab");
    const items = kind === "restaurants" ? restaurants : kind === "restrooms" ? restrooms : smoking;
    return json({items,stations,routing:"ready",fallback:false,total:restaurants.length,categories});
  }
  return json({error:"対象が見つかりません。"},404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const expires = Number(env.REVIEW_EXPIRES);
    if (!env.REVIEW_HASH || !expires || Date.now() >= expires) {
      return new Response("プレビューの公開は終了しました。", {status:410,headers});
    }
    const matches = async (key) => /^[a-f0-9]{64}$/.test(key ?? "") && await hashToken(key) === env.REVIEW_HASH;
    if (url.pathname === "/_review" && request.method === "POST") {
      if (request.headers.get("Origin") !== url.origin) return json({},403);
      const key = await request.text();
      if (!await matches(key)) return json({},403);
      const maxAge = Math.max(0,Math.floor((expires-Date.now())/1000));
      return new Response(null,{status:204,headers:{...headers,
        "Set-Cookie":`__Host-yorozu-review=${key}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`,
      }});
    }
    const key = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-yorozu-review=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (!await matches(key)) {
      if (request.method === "GET" && pages.has(url.pathname)) return loginPage();
      return json({error:"専用リンクから開いてください。"},401);
    }
    if (request.method !== "GET") return json({error:"確認用プレビューでは保存・送信できません。"},403);
    if (url.pathname.startsWith("/api/")) return fixture(url.pathname,url);
    const asset = await env.ASSETS.fetch(pages.has(url.pathname) ? new URL("/",url) : request);
    const updatedHeaders = new Headers(asset.headers);
    for (const [name,value] of Object.entries(headers)) updatedHeaders.set(name,value);
    return new Response(asset.body,{status:asset.status,headers:updatedHeaders});
  },
};
