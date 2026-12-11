# Yaseen international directory data

Yaseen bundles coordinates for mosque directions and food discovery. The directories work without Google Places. The coverage reflects available listings in the source data and varies by area.

## OpenStreetMap layers

- [Mosques and prayer venues](internationalOsmMosques.json)
- [Halal Finder food listings](internationalHalalOpenStreetMap.json)

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). These files are available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Each record links to its original map object.

The December 2026 build combines [Geofabrik](https://download.geofabrik.de/) extracts for Great Britain, Ireland and Northern Ireland, Austria, Belgium, Denmark, Luxembourg, the Netherlands, Portugal, Switzerland, Australia and New Zealand, plus regional extracts for France, Germany, Italy and Spain. It preserves the prior pilot's OpenStreetMap records where the new extracts do not overlap. A map tag about halal food provides a discovery listing without a certification badge.

## Overture Maps layers

- [Additional mosque and worship listings](internationalOvertureMosques.json)
- [Additional food listings](internationalHalalOverture.json)

These files contain data from the [November 2026 Overture Maps Places release](https://docs.overturemaps.org/blog/2026/11/18/release-notes/). The selection includes only features with [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/) or [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) source licenses. See [Overture’s attribution requirements](https://docs.overturemaps.org/attribution/).

## Official data

Iqama and Friday services come from [mosque-published timetables](../../src/data/internationalPublishedIqamaCalendars.json). The app also links to official timetable pages where verified schedules are unavailable. Food certification comes from exact-branch evidence from certifiers and named providers. For the HQC-listed European KFC branches, only the published poultry scope is carried into the app. Exact addresses were checked against France's [Base Adresse Nationale](https://adresse.data.gouv.fr/) or the Netherlands' [PDOK Locatieserver](https://www.pdok.nl/introductie/-/article/pdok-locatieserver).
