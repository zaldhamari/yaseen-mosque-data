# United States mosque directory

This edition covers the 50 states and the District of Columbia. The dated extract and checked location supplement are the machine-readable versions included in Yaseen.

- [OpenStreetMap directory](usOsmMosques.json) and [checked location supplement](usVerifiedMosqueLocations.json). © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- State codes use [U.S. Census cartographic boundaries](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html). Some supplemental civic-address points come from the [U.S. Census Geocoder](https://www.census.gov/programs-surveys/geography/technical-documentation/complete-technical-documentation/census-geocoder.html).

The extract uses the United States administrative area and the union of `nwr["amenity"="place_of_worship"]["religion"="muslim"]` and `nwr["building"="mosque"]["name"]`, with `out tags center`. Attach Census state codes to the resulting records and run `node importOsmMosques.mjs INPUT OUTPUT US`.
