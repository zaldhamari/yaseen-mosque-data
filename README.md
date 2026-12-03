# yaseen-mosque-data

Scraped mosque prayer-time data for the [Yaseen](https://github.com/zaldhamari) prayer-times app, kept fresh automatically.

This public companion repository publishes the mosque directory, schedule snapshots, source utilities and app support pages. Each upstream source retains its own terms.

## What's here

- `scripts/` — the same scraper scripts used in the main app (`scrapeAwqat.ts`, `scrapeMac.ts`, `mergeMac.ts`, `scrapeCanada.ts`, `scrapers/*.ts`)
- `src/data/*.json` — their output: `vancouverMosques.json`, `macMosques.json`, `canadaMosques.json`

## Automation

`.github/workflows/scrape.yml` runs hourly and can be triggered manually. It runs parser fixtures and validates the schema and output before publishing a refresh. Sources and the resulting Iqama coverage can vary.

`.github/workflows/purge-cdn.yml` fires automatically right after you merge, and tells jsDelivr to drop its cache for these files so the CDN URLs below serve the new data immediately instead of waiting out jsDelivr's normal cache window.

## How the app consumes this

The Yaseen app fetches these files at runtime from jsDelivr's GitHub CDN mode (no hosting setup needed — jsDelivr serves any file straight from a public GitHub repo):

```
https://cdn.jsdelivr.net/gh/zaldhamari/yaseen-mosque-data@main/src/data/canadaMosques.json
https://cdn.jsdelivr.net/gh/zaldhamari/yaseen-mosque-data@main/src/data/vancouverMosques.json
```

If the fetch fails (offline, CDN issue, etc.), the app falls back to its own bundled snapshot of this same data, so it never breaks — it's just occasionally a bit less fresh.

## Running scrapers manually

```
npm install
npm run scrape:all      # refreshes and reconciles the Awqat and Canada directory snapshots
```

Or individually: `npm run scrape:mosques` and `npm run scrape:canada`.

Geocoding is disabled by default. An operator may set `YASEEN_GEOCODER_ENDPOINT` to an authorized HTTPS provider; requests use the shared timeout/retry/pacing policy and are only made for addresses without an exact normalized name+address cache hit.

The directory uses [OpenStreetMap data © OpenStreetMap contributors](https://www.openstreetmap.org/copyright) in part. Verify source-specific reuse and attribution terms before redistributing the directory. Confirm current prayer times with the mosque.
