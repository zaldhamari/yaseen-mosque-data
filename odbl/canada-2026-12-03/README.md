# Canadian mosque locations, December 3, 2026

© OpenStreetMap contributors. This dataset is made available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [OpenStreetMap attribution and copyright](https://www.openstreetmap.org/copyright).

`canadaOsmMosques.json` is the full machine-readable extract distributed with Yaseen. The upstream snapshot is dated 2026-12-03T20:29:46Z. The file contains only data from OpenStreetMap and app schema fields. Personal user data and mosque timetables are outside this dataset.

The extract includes named Canadian Muslim places of worship and named mosque buildings. The attached converter retains location and identification fields, filters entries tagged as closed to the public, and removes nearby same-name duplicates. For mapped ways and relations, coordinates are representative points supplied by Overpass. Addresses are omitted where missing upstream.

To regenerate it, use the following Overpass query and run `node importOsmMosques.mjs overpass.json canadaOsmMosques.json`.

```overpass
[out:json][timeout:75];
area["ISO3166-1"="CA"]["admin_level"="2"]->.ca;
(
  nwr["amenity"="place_of_worship"]["religion"~"^(muslim|islam)$"](area.ca);
  nwr["building"="mosque"](area.ca);
);
out center tags;
```
