import { bodyOf, choice, InputError, json, number, required, rows, str } from "./shared.js";

function point(data) {
  return [number(data.latitude, -90, 90), number(data.longitude, -180, 180)];
}

function bounds([lat, lon], km) {
  const vertical = km / 110.5;
  const horizontal = Math.min(360, km / Math.max(0.01, 110.5 * Math.cos(lat * Math.PI / 180)));
  return [lat - vertical, lat + vertical, lon - horizontal, lon + horizontal];
}

function distance([lat, lon], item) {
  const rad = Math.PI / 180;
  const a = Math.sin((item.latitude - lat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(item.latitude * rad) * Math.sin((item.longitude - lon) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

async function nearby(env, center, tab, range, all, member) {
  const inBounds = "latitude BETWEEN ? AND ? AND (longitude BETWEEN ? AND ? OR longitude+360 BETWEEN ? AND ? OR longitude-360 BETWEEN ? AND ?)";
  const limit = bounds(center, range);
  const limits = [limit[0], limit[1], ...limit.slice(2), ...limit.slice(2), ...limit.slice(2)];
  const db = env.DB;
  const stationQuery = db.prepare(`SELECT * FROM stations WHERE ${inBounds}`).bind(...[
    ...bounds(center, 1.5), ...bounds(center, 1.5).slice(2), ...bounds(center, 1.5).slice(2),
  ]);
  let spotsQuery;
  if (tab === "restaurants") {
    spotsQuery = db.prepare(`SELECT r.*,c.name AS category,
      EXISTS(SELECT 1 FROM restaurant_favorites WHERE restaurant_id=r.id AND member_id=?) AS favorite,
      EXISTS(SELECT 1 FROM restaurant_likes WHERE restaurant_id=r.id AND member_id=?) AS liked,
      (SELECT count(*) FROM restaurant_likes WHERE restaurant_id=r.id)+1 AS visits
      FROM restaurants r JOIN categories c ON r.category_id=c.id
      ${all ? "" : "WHERE " + inBounds}`).bind(member.id, member.id, ...(all ? [] : limits));
  } else if (tab === "smoking_spots") {
    spotsQuery = db.prepare(`SELECT s.*,o.found FROM smoking_spots s LEFT JOIN smoking_spot_observations o
      ON o.spot_id=s.id AND o.member_id=? WHERE s.prefecture IS NOT NULL AND ${inBounds}`)
      .bind(member.id, ...limits);
  } else {
    spotsQuery = db.prepare(`SELECT * FROM restrooms WHERE ${inBounds}`).bind(...limits);
  }
  const [stations, spots, count, categories] = await db.batch([
    stationQuery, spotsQuery,
    db.prepare("SELECT count(*) AS total FROM restaurants"),
    db.prepare("SELECT id,name FROM categories WHERE active=1 ORDER BY id"),
  ]);
  const ordered = (list, max) => list.map((spot) => ({ ...spot, distance: distance(center, spot) }))
    .filter((spot) => spot.distance <= max).sort((a, b) => a.distance - b.distance);
  let items = ordered(spots.results, all ? Infinity : range);
  let routing = env.ORS_API_KEY ? (items.length ? "unavailable" : "ready") : "missing";
  if (tab === "smoking_spots" && env.ORS_API_KEY && items.length && items.length < 50) {
    const minutes = range === 1 ? 10 : range === 0.5 ? 5 : 3;
    const matrix = await fetch("https://api.heigit.org/openrouteservice/v2/matrix/foot-walking", {
      method: "POST",
      headers: { Authorization: env.ORS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        locations: [[center[1], center[0]], ...items.map((item) => [item.longitude, item.latitude])],
        sources: [0],
        destinations: items.map((_, index) => index + 1),
        metrics: ["duration"],
      }),
    }).catch(() => null);
    if (matrix?.ok) {
      const durations = (await matrix.json()).durations?.[0];
      if (durations?.length === items.length) {
        routing = "ready";
        items = items.flatMap((item, i) => Number.isFinite(durations[i]) && durations[i] <= minutes * 60 ?
          [{ ...item, minutes: Math.ceil(durations[i] / 60) }] : []);
      }
    }
  }
  let fallback = false;
  if (tab === "smoking_spots") {
    const free = items.filter((item) => item.free_public);
    fallback = !free.length && items.some((item) => item.fallback);
    items = free.length ? free : items.filter((item) => item.fallback || item.fee == null);
  }
  return json({
    items, stations: ordered(stations.results, 1.5).slice(0, 8), routing, fallback,
    total: count.results[0].total, categories: categories.results,
  });
}

function coordinates(value) {
  const match = value.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  return { latitude: number(match[1], -90, 90), longitude: number(match[2], -180, 180) };
}

async function addressSearch(query) {
  const response = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?" + new URLSearchParams({ q: query }));
  if (!response.ok) throw new InputError("住所検索に接続できません。座標を入力してください。", 503);
  const list = await response.json();
  return list.slice(0, 10).flatMap(({ geometry, properties }) => {
    const [longitude, latitude] = geometry?.coordinates ?? [];
    return Number.isFinite(latitude) && Number.isFinite(longitude) && properties?.title ?
      [{ address: properties.title, latitude, longitude }] : [];
  });
}

const googleHosts = new Set(["google.com","www.google.com","maps.google.com","google.co.jp","www.google.co.jp","maps.google.co.jp"]);
const shortHosts = new Set(["maps.app.goo.gl", "goo.gl"]);

function mapsUrl(input) {
  let url;
  try { url = new URL(input); } catch { throw new InputError("Googleマップの共有リンクか座標を入力してください。"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      (!shortHosts.has(url.hostname) && !googleHosts.has(url.hostname))) {
    throw new InputError("Googleマップの共有リンクを入力してください。");
  }
  return url;
}

async function publicPlaceDetails(pin, name) {
  const normalize = (value) => value.normalize("NFKC").toLowerCase().replace(/\s/g,"");
  const {latitude,longitude} = pin;
  const query = `[out:json][timeout:3];nwr(around:70,${latitude},${longitude})["amenity"~"^(restaurant|cafe|fast_food|bar|pub|ice_cream)$"]["name"];out tags 30;`;
  try {
    const response = await fetch("https://overpass.private.coffee/api/interpreter?" + new URLSearchParams({data:query}),{
      signal:AbortSignal.timeout(3500),
    });
    if (!response.ok) return {};
    const { elements } = await response.json();
    const matches = elements.filter(({tags}) => [tags?.name,tags?.["name:ja"]]
      .some((value) => value && normalize(value) === normalize(name)));
    if (matches.length !== 1) return {};
    const { tags } = matches[0];
    const address = tags["addr:full"] || [tags["addr:province"],tags["addr:city"],tags["addr:suburb"],tags["addr:street"],tags["addr:housenumber"]].filter(Boolean).join("");
    return { address:address.slice(0,300), opening_hours:(tags.opening_hours ?? "").slice(0,300) };
  } catch {
    return {};
  }
}

async function resolveLink(input) {
  const ordinaryFailure = "リンクから場所を特定できません。住所検索か座標入力をお試しください。";
  const direct = coordinates(input);
  if (direct) return [direct];
  let url = mapsUrl(input);
  for (let redirects = 0; shortHosts.has(url.hostname) && redirects < 4; redirects++) {
    const response = await fetch(url, { redirect: "manual" });
    const location = response.headers.get("Location");
    if (response.status < 300 || response.status >= 400 || !location) throw new InputError(ordinaryFailure, 422);
    url = mapsUrl(new URL(location, url).href);
  }
  if (!googleHosts.has(url.hostname) || (!url.pathname.startsWith("/maps") && !url.searchParams.has("cid"))) {
    throw new InputError(ordinaryFailure, 422);
  }
  const query = url.searchParams.get("query") ?? url.searchParams.get("q") ?? "";
  const explicit = coordinates(query);
  if (explicit) return [explicit];
  let pathName;
  try { pathName = decodeURIComponent(url.pathname.match(/^\/maps\/(?:place|search)\/([^/]+)/)?.[1] ?? "").replaceAll("+", " "); }
  catch { throw new InputError(ordinaryFailure, 422); }
  const candidate = query || pathName;
  const pinPattern = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g;
  const pins = [...new Set(Array.from(url.pathname.matchAll(pinPattern), ([, lat, lon]) => lat + "," + lon))];
  if (pins.length === 1 && candidate) {
    const pin = coordinates(pins[0]);
    if (pin.latitude >= 20 && pin.latitude <= 46 && pin.longitude >= 122 && pin.longitude <= 154) {
      return [{ ...pin, ...await publicPlaceDetails(pin,candidate), name:candidate, review:true }];
    }
  }
  if (candidate && !url.searchParams.has("cid")) {
    const result = await addressSearch(candidate);
    if (result.length) return result.map((item) => ({ ...item, review: true }));
  }
  throw new InputError(ordinaryFailure, 422);
}

export async function mapRoute(request, env, pathname, member) {
  const path = pathname.slice("/api/map/".length);
  const db = env.DB;
  if (path === "nearby" && request.method === "GET") {
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const tab = choice(query.tab, ["restaurants", "smoking_spots", "restrooms"]);
    const range = number(query.range, 0.3, 10);
    choice(range, tab === "smoking_spots" ? [0.3, 0.5, 1] : [1, 3, 5, 10]);
    return nearby(env, point(query), tab, range, tab === "restaurants" && query.all === "1", member);
  }
  if (path === "restaurant-detail" && request.method === "GET") {
    const id = required(new URL(request.url).searchParams.get("id"));
    return json(await rows(env, `SELECT m.name FROM restaurant_likes l JOIN members m ON l.member_id=m.id
      WHERE l.restaurant_id=? ORDER BY m.name`, id));
  }
  if (path === "categories" && request.method === "GET") {
    return json(await rows(env, "SELECT id,name FROM categories WHERE active=1 ORDER BY id"));
  }
  if (request.method !== "POST") throw new InputError("ページが見つかりません。", 404);
  const input = await bodyOf(request);
  if (path === "lookup") {
    const query = required(input.query, 2200);
    const mode = choice(input.mode, ["link", "address", "coordinates"]);
    if (mode === "link") return json(await resolveLink(query));
    if (mode === "address") return json(await addressSearch(query));
    const result = coordinates(query);
    if (!result) throw new InputError("緯度, 経度の形式で入力してください。");
    return json([result]);
  }
  if (path === "restaurants") {
    const category = number(input.category_id, 1, Number.MAX_SAFE_INTEGER, true);
    const [latitude, longitude] = point(input);
    const source = str(input.google_maps_url ?? "",2200).trim();
    if (source) mapsUrl(source);
    const result = await db.prepare(`INSERT INTO restaurants
      (id,category_id,member_id,name,address,latitude,longitude,stars,google_maps_url,opening_hours)
      SELECT ?,id,?,?,?,?,?,?,?,? FROM categories WHERE id=? AND active=1`)
      .bind(crypto.randomUUID(), member.id, required(input.name), str(input.address ?? ""), latitude, longitude,
        number(input.stars, 1, 5, true), source || null, str(input.opening_hours ?? "",300).trim() || null, category).run();
    if (!result.meta.changes) throw new InputError("利用できるカテゴリを選んでください。");
    return json({ ok: true }, 201);
  }
  const id = required(input.id);
  if (path === "observe") {
    const result = await db.prepare(`INSERT INTO smoking_spot_observations
      SELECT id,?,?,? FROM smoking_spots WHERE id=? AND prefecture IS NOT NULL
      ON CONFLICT(spot_id,member_id) DO UPDATE SET found=excluded.found,observed_at=excluded.observed_at`)
      .bind(member.id, number(input.found, 0, 1, true), new Date().toISOString(), id).run();
    if (!result.meta.changes) throw new InputError("喫煙所が見つかりません。", 404);
    return json({ ok: true });
  }
  if (!["like","favorite"].includes(path)) throw new InputError("ページが見つかりません。", 404);
  const restaurant = await db.prepare("SELECT member_id FROM restaurants WHERE id=?").bind(id).first();
  if (!restaurant) throw new InputError("お店が見つかりません。", 404);
  if (path === "like") {
    if (restaurant.member_id === member.id) throw new InputError("自分が登録したお店にはいいねできません。", 403);
    await db.prepare("INSERT OR IGNORE INTO restaurant_likes VALUES (?,?)").bind(id,member.id).run();
  } else if (number(input.enabled, 0, 1, true)) {
    await db.prepare("INSERT OR IGNORE INTO restaurant_favorites VALUES (?,?)").bind(id,member.id).run();
  } else {
    await db.prepare("DELETE FROM restaurant_favorites WHERE restaurant_id=? AND member_id=?").bind(id,member.id).run();
  }
  return json({ ok: true });
}
