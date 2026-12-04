import { readFile, writeFile } from "node:fs/promises";

const minimumByCountry = { CA: 150, US: 900 };
const [input, output, country = "CA"] = process.argv.slice(2);
const minimum = Object.hasOwn(minimumByCountry, country) ? minimumByCountry[country] : undefined;
if (!input || !output || !minimum) {
  throw new Error("Usage: node scripts/importOsmMosques.mjs INPUT OUTPUT [CA|US]");
}

const response = JSON.parse(await readFile(input, "utf8"));
const date = response.osm3s?.timestamp_osm_base;
if (
  response.remark ||
  !date ||
  !Number.isFinite(Date.parse(date)) ||
  !Array.isArray(response.elements)
) {
  throw new Error("Expected a complete dated Overpass response");
}

function website(tags) {
  const raw = tags.website || tags["contact:website"];
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const available = [];
for (const element of response.elements) {
  const tags = element.tags ?? {};
  const name = (
    tags.name ||
    tags["name:en"] ||
    tags["name:fr"] ||
    tags["name:ar"] ||
    tags["name:ur"] ||
    tags.official_name ||
    ""
  ).trim();
  const coordinates = element.center ?? element;
  if (!name || !Number.isFinite(coordinates.lat) || !Number.isFinite(coordinates.lon)) continue;
  if (tags.access === "private" || tags.access === "no" || tags.disused === "yes") continue;
  if (country === "US" && (tags.abandoned === "yes" || tags.destroyed === "yes")) continue;
  const city = tags["addr:city"] || tags["addr:town"] || tags["addr:municipality"] || "";
  const province = tags["addr:province"] || tags["addr:state"] || "";
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const address = [street, city, province].filter(Boolean).join(", ");
  available.push({
    id: `osm_${element.type}_${element.id}`,
    name,
    province,
    city,
    address,
    coordinates: { latitude: coordinates.lat, longitude: coordinates.lon },
    organization: tags.operator || null,
    website: website(tags),
    source: "openstreetmap",
    directoryOnly: true,
    prayerTimes: [],
    jummah: null,
  });
}

// OSM sometimes maps the same facility both as a building and as a node.
// Prefer the address-bearing record when the locations agree.
available.sort((a, b) => b.address.length - a.address.length || a.id.localeCompare(b.id));
const mosques = [];
for (const candidate of available) {
  const duplicate = mosques.some(
    (existing) =>
      existing.id === candidate.id ||
      (existing.name.toLocaleLowerCase("en-CA") === candidate.name.toLocaleLowerCase("en-CA") &&
        Math.abs(existing.coordinates.latitude - candidate.coordinates.latitude) < 0.001 &&
        Math.abs(existing.coordinates.longitude - candidate.coordinates.longitude) < 0.001)
  );
  if (!duplicate) mosques.push(candidate);
}
if (mosques.length < minimum) {
  throw new Error(`Unexpectedly small ${country} extract: ${mosques.length}`);
}
mosques.sort((a, b) => a.id.localeCompare(b.id));

await writeFile(
  output,
  JSON.stringify(
    {
      schemaVersion: 2,
      scrapedAt: date,
      totalMosques: mosques.length,
      sources: ["openstreetmap"],
      attribution: "© OpenStreetMap contributors",
      license: "https://opendatacommons.org/licenses/odbl/1-0/",
      mosques,
    },
    null,
    2
  ) + "\n"
);
console.log(`Wrote ${mosques.length} OpenStreetMap mosque locations dated ${date}`);
