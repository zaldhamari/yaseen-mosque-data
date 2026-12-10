# Yaseen international OpenStreetMap pilot

These are the exact OpenStreetMap-derived map layers for Yaseen's UK, France, Germany, Netherlands, Australia and New Zealand pilot. Coverage varies by city.

- [Mosque and prayer venue JSON](internationalOsmMosques.json)
- [Halal Finder business JSON](internationalHalalOpenStreetMap.json)
- [North American Halal Finder data](../halal-2026-12-10/)
- [United States mosque data](../us-2026-12-04/)
- [Canadian mosque data](https://raw.githubusercontent.com/zaldhamari/yaseen-mosque-data/c8e40c123e80cf32797e530ad3cb28e7e202c438/odbl/canada-2026-12-03/canadaOsmMosques.json)

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The two international JSON files are available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

The extract combines regional PBFs from [Geofabrik](https://download.geofabrik.de/) and bounded Overpass queries. It selects named Muslim places of worship or named mosque buildings and named food businesses tagged `diet:halal=yes` or `diet:halal=only`. GPS points come from node locations and way centers or Overpass centers. Each row retains the source object URL. The business layer represents community map data. Certifier records, business reports, and mosque-published timetables are maintained separately.
