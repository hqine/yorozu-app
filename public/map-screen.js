import { action, api, control, el, label, message, run, select } from "./ui.js";

const detailZoom = 18.75;
const tabs = [["smoking_spots","喫煙所"],["restaurants","ご飯屋さん"],["restrooms","トイレ"]];
const ranges = [[1,"1 km"],[3,"3 km"],[5,"5 km"],[10,"10 km"]];
const walking = [[0.3,"徒歩3分"],[0.5,"徒歩5分"],[1,"徒歩10分"]];
const certainties = { confirmed:"確実にある", probable:"たぶんある", possibly_removed:"無くなっているかも" };
const restroomKinds = { public:"公衆トイレ",park:"公園のトイレ",convenience_store:"コンビニのトイレ" };
let leafletPromise;

function leaflet() {
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      document.head.append(el("link", { rel:"stylesheet", href:"https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
        integrity:"sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=", crossorigin:"anonymous" }));
      document.head.append(el("script", { src:"https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
        integrity:"sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=", crossorigin:"anonymous",
        onload:() => resolve(window.L), onerror:() => reject(new Error("地図を読み込めませんでした。")) }));
    }).catch((error) => { leafletPromise = null; throw error; });
  }
  return leafletPromise;
}

let vectorPromise;
function loadVectorMaps() {
  const cdn = "https://unpkg.com/";
  function script(path, integrity) {
    return new Promise((resolve,reject) => {
      document.head.append(el("script",{src:cdn + path,integrity:"sha384-" + integrity,crossorigin:"anonymous",
        onload:resolve,onerror:reject}));
    });
  }
  vectorPromise ??= (async () => {
    if (!window.maplibregl) {
      document.head.append(el("link",{rel:"stylesheet",href:cdn + "maplibre-gl@5.6.2/dist/maplibre-gl.css",
        integrity:"sha384-gNYNsUmuZqDYiT3gbirWTV5K7rt71RoveS/yXAaU09d4ZUmeDVTD3XoqB6uJAIFR",crossorigin:"anonymous"}));
      await script("maplibre-gl@5.6.2/dist/maplibre-gl.js","1qC0PnXk2fgMDybOtZF1ui4LM5Sxm7o0TbEkwfxTTVdlZvuNENNGCKUub7d644HP");
    }
    if (!window.L.maplibreGL) {
      await script("@maplibre/maplibre-gl-leaflet@0.1.3/leaflet-maplibre-gl.js","LIxE/QjpJKC2A91yD40ZisdYtFbgAjl58jqpo9/MUZNgwhqsTfzwrTlqv6nDdzzB");
    }
  })().catch((error) => { vectorPromise = null; throw error; });
  return vectorPromise;
}

function distanceText(km) { return km < 1 ? Math.round(km * 1000) + " m" : km.toFixed(1) + " km"; }
function routeLink(spot) {
  const link = "https://www.google.com/maps/dir/?" + new URLSearchParams({
    api:"1", destination:spot.latitude + "," + spot.longitude, travelmode:"walking",
  });
  return el("a",{ class:"button",href:link,target:"_blank",rel:"noopener noreferrer" },"徒歩経路");
}

function attribute(title, value) { return el("div",{}, title + " " + (value || "不明")); }
const feeLabel = { free:"無料", paid:"有料" };
const smokeSetting = { indoor:"屋内", outdoor:"屋外" };
function smokeType(item) {
  if (item.cigarette === 1 && item.heated === 1) return "両方OK";
  if (item.cigarette === 1) return item.heated == null ? "紙タバコ可・電子タバコ不明" : "紙タバコ";
  if (item.heated === 1) return item.cigarette == null ? "電子タバコ可・紙タバコ不明" : "電子タバコ";
  if (item.cigarette === 0 && item.heated === 0) return "両方不可";
  return "不明";
}

function registration(categories, map, L, refresh) {
  const panel = el("details",{class:"panel"},el("summary",{},"おすすめのお店を登録"));
  const link = control("google_maps_url","","url",{maxlength:2200});
  const coordinate = control("coordinates","","text",{maxlength:100});
  const name = control("name","","text",{required:true,maxlength:300});
  const address = control("address","","text",{maxlength:300});
  const hours = control("opening_hours","","text",{maxlength:300});
  const status = el("p",{role:"status"});
  const matches = el("div",{class:"row"});
  const location = el("p",{class:"muted"});
  const stars = select("stars",[["","星を選択"],...[1,2,3,4,5].map((number) => [number,"★".repeat(number)])],"",{required:true});
  const category = select("category_id",[["","カテゴリを選択"],...categories.map((entry) => [entry.id,entry.name])],"",{required:true});
  const register = el("button",{class:"primary",type:"submit",disabled:true},"登録");
  let point;
  let pin;
  let revision = 0;
  function reset() {
    revision++;
    if (pin) map.removeLayer(pin);
    point = pin = null;
    register.disabled = true;
    location.textContent = "";
    matches.replaceChildren();
  }
  function setPin(candidate, move = true) {
    const { latitude, longitude } = candidate;
    point = { latitude, longitude };
    if (candidate.address) address.value = candidate.address;
    if (candidate.name) name.value = candidate.name;
    if (candidate.opening_hours) hours.value = candidate.opening_hours;
    if (pin) pin.setLatLng([latitude,longitude]);
    else {
      pin = L.marker([latitude,longitude],{draggable:true,icon:L.divIcon({className:"",html:'<div class="map-dot"></div>'})}).addTo(map);
      pin.on("dragend",() => {
        const {lat,lng} = pin.getLatLng();
        hours.value = "";
        setPin({latitude:lat,longitude:lng},false);
      });
    }
    if (move) map.setView([latitude,longitude],detailZoom);
    location.textContent = "ピン " + latitude.toFixed(6) + ", " + longitude.toFixed(6);
    register.disabled = false;
  }
  async function lookup(mode, query) {
    reset();
    const ticket = revision;
    const result = await api("/api/map/lookup",{mode,query});
    if (ticket !== revision || !panel.open) return;
    if (!result.length) { message(status,"場所の候補が見つかりません。座標でも指定できます。",true); return; }
    if (result.length === 1) {
      setPin(result[0]);
      message(status,"店舗情報とピンの位置を確認してください。");
    } else {
      matches.replaceChildren(...result.map((candidate) => action(candidate.name || candidate.address || "この位置を使う",() => {
        setPin(candidate);
        matches.replaceChildren();
      })));
    }
  }
  const readLink = action("リンクから取得",() => run(readLink,status,() => lookup("link",link.value)));
  const search = action("住所で場所を確認",() => run(search,status,() => lookup("address",address.value)));
  const coordinates = action("座標で場所を確認",() => run(coordinates,status,() => lookup("coordinates",coordinate.value)));
  link.addEventListener("input",() => { reset(); hours.value = ""; });
  link.addEventListener("change",() => { if (link.value.trim() && link.validity.valid) readLink.click(); });
  for (const input of [address,coordinate]) input.addEventListener("input",reset);
  panel.addEventListener("toggle",() => { if (!panel.open) reset(); });
  const form = el("form",{onsubmit:async (event) => {
    event.preventDefault();
    if (!point) return;
    await run(register,status,async () => {
      const { coordinates:unused, ...fields } = Object.fromEntries(new FormData(form));
      await api("/api/map/restaurants",{...fields,...point});
      reset();
      form.reset();
      message(status,"登録しました。");
      await refresh();
    });
    register.disabled = !point;
  }},
  label("Googleマップの店舗リンク（任意）",link),readLink,label("店名",name),label("住所",address),search,
  label("座標（任意）",coordinate),coordinates,matches,location,label("営業時間（任意）",hours),
  label("カテゴリ",category),label("評価",stars),register,status);
  panel.append(form);
  return { panel, reset };
}

export async function mountMap(root,user) {
  const L = await leaflet();
  if (!root.isConnected) return;
  const tabRow = el("div",{class:"map-tabs",role:"tablist","aria-label":"周辺マップの種類"});
  const toolbar = el("div",{class:"row"});
  const canvas = el("div",{class:"map","aria-label":"周辺地図"});
  const status = el("p",{role:"status"});
  const list = el("div");
  const tools = el("div");
  const footer = el("div");
  const background = select("basemap",[["osm","OSM標準"],["bright","明るい地図"],["liberty","街並み地図"]],"osm");
  const backgroundStatus = el("p",{role:"status",class:"map-background-status"});
  root.append(tabRow,canvas,el("div",{class:"map-background"},label("背景地図",background),backgroundStatus),toolbar,status,list,tools,footer);
  const map = L.map(canvas,{scrollWheelZoom:false,zoomSnap:0.25}).setView([35.68124,139.76713],detailZoom);
  const standard = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
    attribution:'<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="https://openrouteservice.org/">openrouteservice</a>',
    tileSize:512,
    zoomOffset:-1,
    maxNativeZoom:20,
    maxZoom:20,
    referrerPolicy:"strict-origin-when-cross-origin",
  }).addTo(map);
  const currentPane = map.createPane("current-location");
  currentPane.style.zIndex = "625";
  currentPane.style.pointerEvents = "none";
  const points = L.layerGroup().addTo(map);
  const currentLayer = L.layerGroup().addTo(map);
  const categories = api("/api/map/categories").catch(() => []);
  let tab = tabs[0][0];
  let center;
  let heading;
  let distance = 3;
  let minutes = 0.5;
  let visible = 5;
  let all = false;
  let sequence = 0;
  let controller;
  let signup;
  let disposed = false;
  let watch;
  let lastLocationLoad = 0;

  map.createPane("vector-basemap").style.zIndex = "210";
  let vector;
  let backgroundRevision = 0;
  let backgroundTimeout;
  function restoreStandard() {
    if (!map.hasLayer(standard)) standard.addTo(map);
    if (vector && map.hasLayer(vector)) map.removeLayer(vector);
    vector = null;
  }
  background.addEventListener("change",async () => {
    const request = ++backgroundRevision;
    const style = background.value;
    clearTimeout(backgroundTimeout);
    restoreStandard();
    message(backgroundStatus);
    if (style === "osm") return;
    function fallback() {
      if (disposed || request !== backgroundRevision) return;
      backgroundRevision++;
      clearTimeout(backgroundTimeout);
      restoreStandard();
      background.value = "osm";
      message(backgroundStatus,"読み込めなかったため、OSM標準を表示しています。",true);
    }
    message(backgroundStatus,"背景地図を読み込み中…");
    backgroundTimeout = setTimeout(fallback,12000);
    try {
      await loadVectorMaps();
      if (disposed || request !== backgroundRevision) return;
      vector = L.maplibreGL({pane:"vector-basemap",style:"https://tiles.openfreemap.org/styles/" + style});
      const remove = vector.onRemove;
      vector.onRemove = function (map) {
        if (this.getMaplibreMap()) remove.call(this,map);
        else this.getContainer()?.remove();
      };
      vector.addTo(map);
      vector.getMaplibreMap().once("load",() => {
        if (disposed || request !== backgroundRevision) return;
        clearTimeout(backgroundTimeout);
        if (map.hasLayer(standard)) map.removeLayer(standard);
        message(backgroundStatus);
      });
    } catch { fallback(); }
  });

  function drawCurrent() {
    currentLayer.clearLayers();
    if (!center) return;
    const { latitude,longitude } = center;
    const origin = [latitude,longitude];
    if (Number.isFinite(heading)) {
      const arc = Array.from({length:13},(_,i) => {
        const rad = (heading - 30 + i * 5) * Math.PI / 180;
        return [latitude + 0.00035 * Math.cos(rad), longitude + 0.00035 * Math.sin(rad) / Math.max(0.01,Math.cos(latitude * Math.PI / 180))];
      });
      L.polygon([origin,...arc],{pane:"current-location",color:"#1263be",weight:2,fillOpacity:0.22,interactive:false}).addTo(currentLayer);
    }
    L.circleMarker(origin,{pane:"current-location",radius:19,stroke:false,fillColor:"#1478e5",fillOpacity:0.24,interactive:false}).addTo(currentLayer);
    L.circleMarker(origin,{pane:"current-location",radius:13,color:"#fff",weight:4,fillColor:"#1263be",fillOpacity:1,interactive:false,
      className:"current-location-dot"}).addTo(currentLayer);
  }

  function locationSuccess({ coords }, force = false) {
    if (disposed) return;
    const first = !center;
    const moved = force || first || (Date.now() - lastLocationLoad > 20000 && Math.hypot(coords.latitude - center.latitude,coords.longitude - center.longitude) > 0.0004);
    if (moved) center = {latitude:coords.latitude,longitude:coords.longitude};
    heading = coords.heading ?? heading;
    drawCurrent();
    if (first || force) map.setView([center.latitude,center.longitude],detailZoom);
    if (moved) { lastLocationLoad = Date.now(); load(); }
  }

  function orient(event) {
    const value = event.webkitCompassHeading ?? (event.absolute && event.alpha != null ? 360 - event.alpha : null);
    if (Number.isFinite(value)) { heading = value; drawCurrent(); }
  }
  window.addEventListener("deviceorientation",orient);
  window.addEventListener("deviceorientationabsolute",orient);

  const locate = action("現在地",async () => {
    if (!navigator.geolocation) { message(status,"この端末では現在地を取得できません。",true); return; }
    const orientation = window.DeviceOrientationEvent;
    if (typeof orientation?.requestPermission === "function") orientation.requestPermission().catch(() => {});
    if (center) map.setView([center.latitude,center.longitude],detailZoom);
    message(status,"現在地を取得中…");
    navigator.geolocation.getCurrentPosition((position) => {
      locationSuccess(position,true);
    },() => message(status,"端末の位置情報が許可されているか確認してください。",true),
    {enableHighAccuracy:true,timeout:12000,maximumAge:30000});
    if (watch == null) watch = navigator.geolocation.watchPosition(locationSuccess,() => {},{maximumAge:30000,timeout:12000});
  });

  function interact(button, feedback, kind, data) {
    return run(button,feedback,async () => { await api("/api/map/" + kind,data); await load(); });
  }

  function spotCard(item) {
    const feedback = el("p",{role:"status"});
    const card = el("article",{class:"card"},el("h3",{},item.name),el("p",{class:"muted"},distanceText(item.distance)));
    if (tab === "restaurants") {
      const likes = el("p",{role:"status"});
      const detail = el("details",{},el("summary",{},"いいねした人"),likes);
      detail.addEventListener("toggle", () => {
        if (!detail.open) return;
        message(likes,"読み込み中…");
        api("/api/map/restaurant-detail?" + new URLSearchParams({id:item.id}))
          .then((people) => message(likes,people.map((person) => person.name).join("、") || "まだありません。"))
          .catch((error) => message(likes,error.message,true));
      });
      const like = action(item.liked ? "いいね済み" : "いいね",(event) => interact(event.currentTarget,feedback,"like",{id:item.id}),
        {disabled:item.member_id === user.id || Boolean(item.liked)});
      const favorite = action(item.favorite ? "お気に入りを外す" : "お気に入り",(event) =>
        interact(event.currentTarget,feedback,"favorite",{id:item.id,enabled:item.favorite ? 0 : 1}),{"aria-pressed":String(Boolean(item.favorite))});
      card.append(el("p",{},[item.category,item.address].filter(Boolean).join(" · ")),
        el("p",{},`${"★".repeat(item.stars)} · 訪問 ${item.visits}`),
        (item.opening_hours || item.google_maps_url) && attribute("営業時間",item.opening_hours),
        item.google_maps_url && el("a",{href:item.google_maps_url,target:"_blank",rel:"noopener noreferrer"},"Googleマップで確認"),
        el("div",{class:"row"},like,favorite),detail);
    } else if (tab === "smoking_spots") {
      card.append(el("p",{},[item.minutes == null ? null : `徒歩${item.minutes}分`,certainties[item.certainty]].filter(Boolean).join(" · ")),
        attribute("料金",feeLabel[item.fee] || (item.free_public ? "無料" : null)),attribute("屋内／屋外",smokeSetting[item.setting]),
        attribute("種類",smokeType(item)),attribute("場所",item.fallback ? "カフェなどの施設内" : item.free_public ? "無料の公共喫煙所" : smokeSetting[item.setting]),
        el("div",{class:"row"},routeLink(item),[[1,"あった"],[0,"無かった"]].map(([found,label]) => action(label,(event) =>
          interact(event.currentTarget,feedback,"observe",{id:item.id,found}),{"aria-pressed":String(item.found === found)}))));
      if (item.source_url?.startsWith("https://")) card.append(el("a",{href:item.source_url,target:"_blank",rel:"noopener noreferrer"},"出典"));
    } else {
      card.append(el("p",{},restroomKinds[item.kind]),attribute("利用時間",item.opening_hours),
        attribute("料金",feeLabel[item.fee]),attribute("利用対象",item.access_notes),attribute("清潔さ",item.cleanliness),routeLink(item));
    }
    card.append(feedback);
    return card;
  }

  function drawResult(result) {
    points.clearLayers();
    list.replaceChildren();
    footer.replaceChildren();
    for (const station of result.stations) {
      const stationName = el("span",{class:"station-icon"},"🚉 " + station.name);
      L.marker([station.latitude,station.longitude],{icon:L.divIcon({html:stationName,className:"",iconSize:[0,0]}),zIndexOffset:-1000,interactive:false,keyboard:false}).addTo(points);
    }
    for (const item of result.items) {
      const icon = L.divIcon({className:"spot-icon",html:el("span",{class:"spot-pin"}),iconSize:[32,38],iconAnchor:[16,35],
        tooltipAnchor:[0,-31]});
      const marker = L.marker([item.latitude,item.longitude],{icon,title:item.name,alt:item.name});
      marker.bindTooltip(el("span",{},item.name),{className:"spot-label",direction:"top"}).addTo(points);
      marker.getElement()?.setAttribute("aria-label",item.name);
    }
    const shown = tab === "smoking_spots" ? result.items.slice(0,visible) : result.items;
    list.append(...shown.map(spotCard));
    if (result.fallback) list.prepend(el("p",{},"近くに無料の喫煙所がありません。カフェの喫煙所を表示します。"));
    if (!shown.length) list.append(el("p",{class:"card"},"表示範囲内に登録はありません。"));
    if (tab === "smoking_spots" && result.items.length > visible) {
      footer.append(action("もっと見る",() => { visible += 5; drawResult(result); }));
    }
    if (tab === "restaurants") {
      footer.append(action(all ? "近くのお店に戻る" : `登録した店をすべて見る（全${result.total}件）`,() => { all = !all; load(); }));
    }
  }

  async function load() {
    if (disposed) return;
    const requestVersion = ++sequence;
    controller?.abort();
    if (!center) { message(status,"現在地を取得してください。"); return; }
    controller = new AbortController();
    const query = new URLSearchParams({ ...center,tab,range:tab === "smoking_spots" ? minutes : distance,all:all ? 1 : 0 });
    message(status,"読み込み中…");
    try {
      const result = await api("/api/map/nearby?" + query,undefined,{signal:controller.signal});
      if (disposed || requestVersion !== sequence) return;
      message(status,tab === "smoking_spots" && result.routing === "missing" ? "徒歩ルートは未設定（直線距離で表示）" :
        tab === "smoking_spots" && result.routing === "unavailable" ? "徒歩ルートを取得できません（直線距離で表示）" : "");
      drawResult(result);
    } catch (error) {
      if (disposed || requestVersion !== sequence || error.name === "AbortError") return;
      points.clearLayers(); list.replaceChildren(); footer.replaceChildren();
      message(status,error.message,true);
    }
  }

  async function chooseTab(value) {
    tab = value; visible = 5; all = false;
    points.clearLayers();
    list.replaceChildren(); footer.replaceChildren(); tools.replaceChildren();
    signup?.reset();
    for (const button of tabRow.children) button.setAttribute("aria-selected",String(button.dataset.tab === tab));
    toolbar.replaceChildren(locate);
    if (tab !== "restrooms") {
      const isWalking = tab === "smoking_spots";
      const filters = el("div",{class:"row",role:"group","aria-label":"表示範囲"});
      for (const [value,label] of (isWalking ? walking : ranges)) {
        filters.append(action(label,(event) => {
          if (isWalking) minutes = value;
          else distance = value;
          for (const button of filters.children) button.setAttribute("aria-pressed",String(button === event.currentTarget));
          visible = 5; all = false; load();
        },{class:"chip","aria-pressed":String(value === (isWalking ? minutes : distance))}));
      }
      toolbar.append(filters);
    }
    if (tab === "restaurants") {
      const available = await categories;
      if (disposed || tab !== value) return;
      signup = registration(available,map,L,load);
      tools.replaceChildren(signup.panel);
    }
    load();
  }

  for (const [value,name] of tabs) tabRow.append(action(name,() => chooseTab(value),{role:"tab","data-tab":value,"aria-selected":"false"}));
  await chooseTab(tab);
  return () => {
    disposed = true;
    clearTimeout(backgroundTimeout);
    controller?.abort();
    if (watch != null) navigator.geolocation.clearWatch(watch);
    window.removeEventListener("deviceorientation",orient);
    window.removeEventListener("deviceorientationabsolute",orient);
    map.remove();
  };
}
