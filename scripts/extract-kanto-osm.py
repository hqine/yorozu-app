"""Extract the Kanto map seed from a Geofabrik PBF and prefecture boundary GeoJSON."""

import argparse
import json

import osmium
from shapely.geometry import Point, shape
from shapely.prepared import prep


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf")
    parser.add_argument("boundaries")
    parser.add_argument("output")
    args = parser.parse_args()

    prefectures = {}
    with open(args.boundaries, encoding="utf-8") as source:
        for feature in json.load(source)["features"]:
            code = int(feature["properties"]["id"])
            if 8 <= code <= 14:
                geom = shape(feature["geometry"])
                prefectures[f"JP-{code:02}"] = (geom.bounds, prep(geom.buffer(0)))
    if len(prefectures) != 7:
        raise ValueError("関東1都6県の境界が必要です。")
    data = {code: {"elements": []} for code in prefectures}
    processor = osmium.FileProcessor(args.pbf, osmium.osm.NODE | osmium.osm.WAY)
    processor = processor.with_locations().with_filter(osmium.filter.TagFilter(
        ("amenity", "smoking_area"), ("amenity", "toilets"), ("railway", "station"), ("railway", "halt"),
        ("amenity", "cafe"), ("shop", "convenience")
    ))
    for item in processor:
        tags = dict(item.tags)
        if tags.get("amenity") == "cafe" and tags.get("smoking") not in ("dedicated", "separated"):
            continue
        if tags.get("shop") == "convenience" and tags.get("toilets") != "yes":
            continue
        if item.is_node():
            if not item.location.valid():
                continue
            latitude, longitude = item.location.lat, item.location.lon
            kind = "node"
        else:
            nodes = [node.location for node in item.nodes if node.location.valid()]
            if not nodes or len(nodes) != len(item.nodes):
                continue
            latitude = (min(n.lat for n in nodes) + max(n.lat for n in nodes)) / 2
            longitude = (min(n.lon for n in nodes) + max(n.lon for n in nodes)) / 2
            kind = "way"
        point = Point(longitude, latitude)
        for code, ((west, south, east, north), polygon) in prefectures.items():
            if west <= longitude <= east and south <= latitude <= north and polygon.covers(point):
                data[code]["elements"].append(
                    {"id": item.id, "type": kind, "lat": latitude, "lon": longitude, "tags": tags}
                )
                break
    for code, payload in data.items():
        if not payload["elements"]:
            raise ValueError(f"{code} に地図データがありません。")
        print(code, len(payload["elements"]))
    with open(args.output, "w", encoding="utf-8") as output:
        json.dump(data, output, ensure_ascii=False)


if __name__ == "__main__":
    main()
