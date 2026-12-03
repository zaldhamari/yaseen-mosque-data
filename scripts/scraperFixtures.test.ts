import { publishAtomically } from "./publishAtomically";
import os from "node:os";
import fsp from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parsePrayerTimesBlock } from "./scrapers/mac";
import { parsePrayerRows } from "./scrapers/icna";
import { parseBranchPage } from "./scrapers/bcma";
import { parsePrayerTimesFromHtml } from "./scrapers/islamicFinder";
import { parseAwqatHtml } from "./scrapeAwqat";
import { resolveCoords, fetchOverpassMosques } from "./scrapers/overpass";
import {
  cachedCoordinates,
  coordinateCache,
  geocodeWithFallback,
  normalizeTime,
  fetchWithPolicy,
  normalizePublishableMosque,
} from "./scrapers/shared";
import {
  mergeMosques,
  retainedRowsForFailedSource,
  sourceQualityErrors,
} from "./scrapeCanada";
const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
test("MAC and ICNA distinguish Adhan from Iqama", () => {
  for (const rows of [
    parsePrayerTimesBlock(fixture("mac.html")),
    parsePrayerRows(fixture("icna.html")),
  ])
    assert.deepEqual(rows[0], {
      salat: "Fajr",
      adhan: "5:00 AM",
      iqamah: "5:30 AM",
    });
});
test("BCMA and IslamicFinder table fixtures preserve prayer identity", () => {
  assert.equal(
    parseBranchPage(fixture("table.html"), 1)?.prayerTimes[0].iqamah,
    "5:30 AM",
  );
  assert.equal(
    parsePrayerTimesFromHtml(fixture("table.html"))[0].salat,
    "Fajr",
  );
});
test("Awqat preserves multiple Jummah and never fabricates Iqama from Adhan", () => {
  const data = parseAwqatHtml(fixture("table.html"), "id", "Name", "slug");
  assert.equal(data?.jummah, "1:00 PM / 2:00 PM");
  const single = parseAwqatHtml(
    fixture("table.html").replace("<td>5:30 AM</td>", ""),
    "id",
    "Name",
    "slug",
  );
  assert.equal(single?.prayerTimes[0].iqamah, null);
});

test("coordinate reuse requires the same normalized identity and address", () => {
  const cache = coordinateCache([
    {
      name: "Al Noor Mosque",
      address: "123 Main St, Vancouver, BC",
      coordinates: { latitude: 49.25, longitude: -123.1 },
    },
  ]);
  assert.deepEqual(
    cachedCoordinates(cache, " AL NOOR MOSQUE ", "123   Main St, Vancouver, BC"),
    { latitude: 49.25, longitude: -123.1 },
  );
  assert.equal(cachedCoordinates(cache, "Al Noor Mosque", "456 Main St, Vancouver, BC"), null);
});

test("geocoding is disabled without an operator endpoint", async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response("[]", { status: 200 });
    };
    assert.equal(await geocodeWithFallback("123 Main St, Vancouver, BC"), null);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});
test("empty sources produce no prayer rows", () => {
  assert.deepEqual(parsePrayerTimesBlock(fixture("empty.html")), []);
  assert.deepEqual(parsePrayerRows(fixture("empty.html")), []);
  assert.deepEqual(parsePrayerTimesFromHtml(fixture("empty.html")), []);
});
test("clock normalization rejects invalid times and supports 24-hour input", () => {
  assert.equal(normalizeTime("13:30"), "1:30 PM");
  assert.equal(normalizeTime("12:00 am"), "12:00 AM");
  assert.throws(() => normalizeTime("25:90"));
  assert.throws(() => normalizeTime("13:30 PM"));
});
test("Overpass resolves centre coordinates", () => {
  assert.deepEqual(
    resolveCoords({
      type: "way",
      id: 1,
      center: { lat: 49, lon: -123 },
      tags: {},
    }),
    { latitude: 49, longitude: -123 },
  );
});
test("publication preserves geocoded mosques without unsafe or empty identity fields", () => {
  const normalized = normalizePublishableMosque({
    id: "osm_node_1",
    name: "Example Masjid",
    province: "Ontario",
    city: "Ottawa",
    address: "",
    coordinates: { latitude: 45.4, longitude: -75.7 },
    organization: null,
    website: "http://example.test",
    phone: null,
    prayerTimes: [],
    jummah: null,
    source: "openstreetmap",
  });
  assert.equal(normalized.address, "Ottawa, Ontario, Canada");
  assert.equal(normalized.website, null);
  assert.deepEqual(normalized.prayerTimes, []);
});
test("a failed source retains only its own last-known directory rows", () => {
  const rows = [
    { id: "osm", source: "openstreetmap" },
    { id: "awqat", source: "awqat" },
  ] as Parameters<typeof retainedRowsForFailedSource>[0];
  assert.deepEqual(
    retainedRowsForFailedSource(rows, "openstreetmap").map((row) => row.id),
    ["osm"],
  );
});
test("source quality rejects placeholder BCMA rows before publication", () => {
  const row = {
    id: "bcma_1",
    name: "The BC Muslim Association Branches & Chapters",
    province: "British Columbia",
    city: "",
    address: "British Columbia, Canada",
    coordinates: null,
    organization: null,
    website: null,
    phone: null,
    prayerTimes: [],
    jummah: null,
    source: "bcma",
  };
  assert.deepEqual(
    sourceQualityErrors("bcma", [row, { ...row, id: "bcma_2" }]),
    ["duplicate/placeholder identities", "no usable Iqama yield"],
  );
});
test("distinct nearby mosques are not merged solely by distance", () => {
  const base = {
    id: "a",
    name: "Masjid A",
    province: "BC",
    city: "City",
    address: "1 Street",
    coordinates: { latitude: 49, longitude: -123 },
    organization: null,
    website: null,
    phone: null,
    prayerTimes: [],
    jummah: null,
    source: "hardcoded",
  };
  assert.equal(
    mergeMosques([base, { ...base, id: "b", name: "Masjid B" }]).length,
    2,
  );
  assert.equal(
    mergeMosques([base, { ...base, id: "changed", source: "mac" }])[0].id,
    "a",
  );
});

test("source retries recover transient errors and preserve terminal HTTP errors", async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response(calls === 1 ? "temporary" : "valid", {
        status: calls === 1 ? 503 : 200,
      });
    };
    assert.equal(
      await (await fetchWithPolicy("https://fixture.invalid/source")).text(),
      "valid",
    );
    assert.equal(calls, 2);
    calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response("missing", { status: 404 });
    };
    assert.equal(
      (await fetchWithPolicy("https://fixture.invalid/missing")).status,
      404,
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("publication preserves old data after a partial write or failed promotion", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "yaseen-publication-"));
  const target = path.join(dir, "dataset.json");
  try {
    await fsp.writeFile(target, "previous verified edition");
    for (const stage of ["write", "rename"]) {
      const io = {
        writeFile: (async (...args: Parameters<typeof fsp.writeFile>) => {
          await fsp.writeFile(...args);
          if (stage === "write") throw new Error("disk full");
        }) as typeof fsp.writeFile,
        rename: (async () => {
          throw new Error("promotion failed");
        }) as typeof fsp.rename,
        unlink: fsp.unlink,
      };
      await assert.rejects(
        publishAtomically(target, "incomplete candidate", io),
      );
      assert.equal(
        await fsp.readFile(target, "utf8"),
        "previous verified edition",
      );
      assert.deepEqual(await fsp.readdir(dir), ["dataset.json"]);
    }
    await publishAtomically(target, "complete validated edition");
    assert.equal(
      await fsp.readFile(target, "utf8"),
      "complete validated edition",
    );
    assert.deepEqual(await fsp.readdir(dir), ["dataset.json"]);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

const fastPolicy = { timeoutMs: 10, spacingMs: 0, retryMs: 0 };
test("body timeouts exhaust bounded retries and caller cancellation stops retries", async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async (_url, init) => {
      calls++;
      return {
        ok: true,
        arrayBuffer: () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(new Error("body timed out")),
              {
                once: true,
              },
            );
          }),
      } as Response;
    };
    await assert.rejects(
      fetchWithPolicy("https://fixture.invalid/slow", {}, fastPolicy),
      /timed out/,
    );
    assert.equal(calls, 3);
    calls = 0;
    const controller = new AbortController();
    const request = fetchWithPolicy(
      "https://fixture.invalid/cancel",
      { signal: controller.signal },
      { ...fastPolicy, timeoutMs: 1000 },
    );
    setTimeout(() => controller.abort(), 10);
    await assert.rejects(request);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});
test("bodyless HTTP responses remain valid and are not spuriously retried", async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response(null, { status: 204 });
    };
    const response = await fetchWithPolicy(
      "https://fixture.invalid/empty",
      {},
      fastPolicy,
    );
    assert.equal(response.status, 204);
    assert.equal(await response.text(), "");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("CDN purge workflow fails immediately on a failed request", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "yaseen-purge-"));
  try {
    const calls = path.join(dir, "calls");
    await fsp.writeFile(
      path.join(dir, "curl"),
      '#!/bin/sh\nprintf x >> "$YASEEN_PURGE_TEST_CALLS"\nexit 22\n',
      { mode: 0o700 },
    );
    const workflow = await fsp.readFile(
      path.join(__dirname, "../.github/workflows/purge-cdn.yml"),
      "utf8",
    );
    const command = workflow
      .split("run: |\n")[1]
      .split("\n")
      .map((line) => line.replace(/^ {10}/, ""))
      .join("\n")
      .split("${{ github.repository }}")
      .join("fixture/repository");
    const { spawnSync } = await import("node:child_process");
    const result = spawnSync("bash", ["-e", "-c", command], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        YASEEN_PURGE_TEST_CALLS: calls,
      },
    });
    assert.equal(result.status, 22);
    assert.equal(await fsp.readFile(calls, "utf8"), "x");
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("HTTP 429 defers the source origin and bypasses nested Overpass retries", async () => {
  const original = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response("limited", {
        status: 429,
        headers: { "Retry-After": "120" },
      });
    };
    await assert.rejects(
      fetchWithPolicy("https://rate.fixture.invalid/a", {}, fastPolicy),
      /rate limited/,
    );
    await assert.rejects(
      fetchWithPolicy("https://rate.fixture.invalid/b", {}, fastPolicy),
      /rate limited/,
    );
    assert.equal(calls, 1);
    await assert.rejects(fetchOverpassMosques(), /rate limited/);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = original;
  }
});
