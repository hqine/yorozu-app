import { writeFile } from "node:fs/promises";

const output = process.argv[2];
if (!output) throw new Error("node scripts/fetch-osm.mjs <出力JSON>");
const data = {};
const endpoint = process.env.OSM_OVERPASS_URL || "https://overpass-api.de/api/interpreter";
for (const number of [8,9,10,11,12,13,14]) {
  const code = "JP-" + String(number).padStart(2,"0");
  const query = `[out:json][timeout:90];
    area["ISO3166-2"="${code}"]["boundary"="administrative"]->.pref;
    (
      nwr["amenity"="smoking_area"](area.pref);
      nwr["amenity"="toilets"](area.pref);
      nwr["amenity"="cafe"]["smoking"~"^(dedicated|separated)$"](area.pref);
      nwr["shop"="convenience"]["toilets"="yes"](area.pref);
      nwr["railway"~"^(station|halt)$"](area.pref);
    );out center;`;
  const response = await fetch(endpoint + "?" + new URLSearchParams({data:query}),{
    signal:AbortSignal.timeout(105000),
  });
  if (!response.ok) throw new Error(`${code} の公開データを取得できませんでした（HTTP ${response.status}）`);
  const records = await response.json();
  if (!records.elements?.length || records.remark) throw new Error(`${code} の取得結果が不完全です。`);
  data[code] = records;
  console.log(code,records.elements.length);
}
await writeFile(output,JSON.stringify(data));
