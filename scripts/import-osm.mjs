import { readFile, writeFile } from "node:fs/promises";

const regions = new Map([
  ["JP-08","茨城県"],["JP-09","栃木県"],["JP-10","群馬県"],["JP-11","埼玉県"],
  ["JP-12","千葉県"],["JP-13","東京都"],["JP-14","神奈川県"],
]);
const files = process.argv.slice(2);
if (files.length !== 2 || !files[1].endsWith(".sql")) {
  throw new Error("node scripts/import-osm.mjs <都県別Overpass結果を保存したJSON> <出力SQL>");
}
const source = JSON.parse(await readFile(files[0], "utf8"));
const quotes = (v) => v == null ? "NULL" : typeof v === "number" ? String(v) : "'" + v.replaceAll("'", "''") + "'";
const allowed = new Set(["node","way","relation"]);
const tables = new Map();
function add(table, id, record) {
  if (!tables.has(table)) tables.set(table,new Map());
  tables.get(table).set(id,{ id,...record });
}
for (const [code,prefecture] of regions) {
  const raw = source[code];
  if (!Array.isArray(raw?.elements) || raw.remark) throw new Error(prefecture + "の取得結果を確認してください。");
  for (const { id, type, tags, lat, lon, center } of raw.elements) {
    const latitude = lat ?? center?.lat;
    const longitude = lon ?? center?.lon;
    if (!allowed.has(type) || !Number.isSafeInteger(id) || !tags || !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) || latitude < 24 || latitude > 38 || longitude < 135 || longitude > 146) continue;
    const osm = "osm-" + type + "-" + id;
    const geo = { latitude,longitude };
    const fee = tags.fee === "yes" ? "paid" : tags.fee === "no" ? "free" : null;
    const publicAccess = tags.access === "yes" || tags.access === "public";
    const setting = tags.indoor === "yes" ? "indoor" : tags.indoor === "no" ? "outdoor" : null;
    const cafe = tags.amenity === "cafe" && ["dedicated","separated"].includes(tags.smoking);
    if ((tags.amenity === "smoking_area" || cafe) && !["private","no"].includes(tags.access)) {
      add("smoking_spots",osm,{ name:tags["name:ja"] ?? tags.name ?? "喫煙所", ...geo,
        source_url:`https://www.openstreetmap.org/${type}/${id}`, certainty:"probable", fee, setting,
        cigarette:tags["smoking:cigarettes"] === "yes" ? 1 : tags["smoking:cigarettes"] === "no" ? 0 : null,
        free_public:Number(!cafe && fee === "free" && tags.access !== "customers"), fallback:Number(cafe || tags.access === "customers"), prefecture });
    }
    const convenience = tags.shop === "convenience" && tags.toilets === "yes" && !["private","no"].includes(tags["toilets:access"]);
    if ((tags.amenity === "toilets" && !["private","no","customers"].includes(tags.access)) || convenience) {
      const name = tags["name:ja"] ?? tags.name ?? (convenience ? tags.brand ?? "コンビニ" : "公衆トイレ");
      const kind = convenience ? "convenience_store" : /公園/.test(name) ? "park" : "public";
      const openingHours = convenience ? tags["toilets:opening_hours"] : tags.opening_hours;
      const accessNotes = convenience && tags["toilets:access"] === "customers" ? "店舗利用者" : !convenience && publicAccess ? "一般利用可" : null;
      add("restrooms",osm,{ name, ...geo, kind, opening_hours:openingHours ?? null, fee:convenience ? null : fee, access_notes:accessNotes });
    }
    if ((tags.railway === "station" || tags.railway === "halt") && (tags["name:ja"] ?? tags.name)) {
      add("stations",osm,{ name:tags["name:ja"] ?? tags.name,...geo });
    }
  }
}
if (![...tables.values()].some((records) => records.size)) throw new Error("公開データが空です。");
let output = "-- © OpenStreetMap contributors (ODbL) https://www.openstreetmap.org/copyright\n";
output += "-- Kantō extract via Geofabrik https://download.geofabrik.de/asia/japan/kanto.html\n";
output += "-- Filtered against dataofjapan/land prefecture boundaries https://github.com/dataofjapan/land\n";
for (const [table,records] of tables) {
  for (const record of records.values()) {
    output += `INSERT OR IGNORE INTO ${table} (${Object.keys(record).join(",")}) VALUES (${Object.values(record).map(quotes).join(",")});\n`;
  }
  console.log(table,records.size);
}
await writeFile(files[1],output);
