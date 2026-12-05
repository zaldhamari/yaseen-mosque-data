const test = require("node:test");
const assert = require("node:assert/strict");
const {
  coverage,
  mergeCalendar,
  refresh,
  validateBook,
} = require("./refresh.cjs");
const { parseSource } = require("./parse.cjs");
const { parseMarpoleCalendar } = require("./marpole.cjs");
const sources = require("./sources.cjs");
const {
  fetchAwqatFacts,
  organizations,
  readAwqatFacts,
  sourceUrl: awqatUrl,
} = require("./awqat.cjs");

const today = new Date("2026-12-04T13:15:00Z");
const houghton = sources.find((source) => source.adapter === "houghton");
const richmond = sources.find((source) => source.adapter === "richmond");
const date = "2026-12-04";
const offline = async () => {
  throw new Error("Publisher offline");
};

function houghtonMonth(session) {
  const rows = Array.from({ length: 31 }, (_, offset) => {
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][
      new Date(Date.UTC(2026, 11, offset + 1)).getUTCDay()
    ];
    const noon = weekday === "Fri" ? session : "Adhan 12:45, iqamah 1:30";
    const fields = [
      `${weekday} ${offset + 1}`,
      "Adhan 6:51, iqamah 7:25",
      noon,
      "Adhan 2:48, iqamah 3:30",
      "Adhan 5:06, iqamah 5:15",
      "Adhan 6:38, iqamah 8:00",
    ];
    return (
      "<tr>" + fields.map((value) => `<td>${value}</td>`).join("") + "</tr>"
    );
  });
  return `<table><caption>December 2026 · Adhan and iqamah · MSA Community Center, Houghton MI</caption><tr><th>Date</th></tr>${rows.join("")}</table>`;
}

const original = {
  sourceUrl: houghton.url,
  timeZone: houghton.timeZone,
  verifiedAt: "2026-12-03T17:15:00Z",
  days: { [date]: { Fajr: "7:20 AM" } },
  fridays: { [date]: [{ time: "1:00 PM", kind: "khutbah", iqama: "1:15 PM" }] },
};

test("refresh imports dated monthly Iqama and a separately paired Friday service", () => {
  const parsed = parseSource(
    houghtonMonth("Jumu’ah khutbah 1:15, iqamah 1:30"),
    houghton,
    today,
  );
  const next = mergeCalendar(original, parsed, houghton, today, "full");
  assert.equal(next.days[date].Fajr, "7:25 AM");
  assert.equal(next.days[date].Dhuhr, undefined);
  assert.deepEqual(next.fridays[date], [
    { time: "1:15 PM", kind: "khutbah", iqama: "1:30 PM" },
  ]);
  assert.doesNotThrow(() => validateBook({ [houghton.id]: next }, today));
});

test("Friday mode clears an explicit cancellation and keeps the daily values", () => {
  const parsed = parseSource(
    houghtonMonth("Jumu’ah Cancelled"),
    houghton,
    today,
  );
  const next = mergeCalendar(original, parsed, houghton, today, "friday");
  assert.equal(next.fridays, undefined);
  assert.equal(next.days[date].Fajr, "7:20 AM");
});

test("Richmond reads the nested Friday table independently of daily Dhuhr", () => {
  const data = `<p>12300 Blundell Rd</p><table>
      <tr><th>Friday, December 4, 2026</th></tr><tr><th>SALAT</th> <th>STARTS</th> <th>IQAMA</th></tr>
      <tr><td>Fajr</td><td>6:53:00 AM</td><td>7:15:00 AM</td></tr>
      <tr><td>Sunrise</td><td>8:46:00 AM</td><td></td></tr>
      <tr><td>Dhur</td><td>1:02:00 PM</td><td>1:45:00 PM</td></tr>
      <tr><td>Asr</td><td>2:57:00 PM</td><td>3:30:00 PM</td></tr>
      <tr><td>Magreb</td><td>5:16:00 PM</td><td>5:21:00 PM</td></tr>
      <tr><td>Isha</td><td>7:04:00 PM</td><td>7:30:00 PM</td></tr>
      <tr><td><table><tr><th>Jummah Times</th> <th>First Khutba</th> <th>Second Khutba</th></tr>
      <tr><td>Starts</td><td>1:00:00 PM</td><td>2:15:00 PM</td></tr></table></td></tr></table>`;
  const parsed = parseSource(data, richmond, today);
  assert.equal(parsed.days[date].Dhuhr, undefined);
  assert.deepEqual(parsed.fridays[date], [
    { time: "1:00 PM", kind: "khutbah" },
    { time: "2:15 PM", kind: "khutbah" },
  ]);
});

test("failed or stale source checks retain the previous dates and values", async () => {
  await assert.rejects(
    async () =>
      parseSource(
        houghtonMonth("Jumu’ah khutbah 1:15, iqamah 1:30"),
        houghton,
        new Date("2027-01-07T17:15:00Z"),
      ),
    /no current calendar/,
  );
  const baseline = { [houghton.id]: original };
  const result = await refresh(
    baseline,
    today,
    "friday",
    async () => "<html>Unavailable</html>",
    async () => {
      throw new Error("Publisher offline");
    },
  );
  assert.deepEqual(result.book, baseline);
  assert.ok(result.report.every(({ status }) => status === "exception"));
});

test("the Awqat refresh reads only dated facts for a verified venue", async () => {
  const id = "bc_verified_granville_musallah";
  const venue = { [id]: organizations[id] };
  const row = {
    organization_id: organizations[id],
    prayer_date: date,
    fajr_azan: "06:55:00",
    fajr_iqamah: "07:35:00",
    dhuhr_iqamah: "13:30:00",
    jumah_time_1: "13:40:00",
    private_note: "Do not retain",
  };
  const response = readAwqatFacts([row], date, date, venue);
  assert.deepEqual(response[id], {
    days: { [date]: { Fajr: "7:35 AM" } },
    adhan: { [date]: { Fajr: "6:55 AM" } },
    fridays: { [date]: [{ time: "1:40 PM", kind: "service" }] },
  });
  assert.throws(
    () => readAwqatFacts([row, row], date, date, venue),
    /duplicate/,
  );
  assert.throws(
    () =>
      readAwqatFacts(
        [{ ...row, prayer_date: "2026-12-05" }],
        date,
        date,
        venue,
      ),
    /unexpected/,
  );
  const token =
    "eyJ0eXAiOiJKV1QifQ." +
    Buffer.from('{"role":"anon"}').toString("base64url") +
    ".signature";
  const requests = [];
  const facts = await fetchAwqatFacts(
    date,
    date,
    async (url) => {
      requests.push(new URL(url));
      const responses = [
        '<script src="/static/js/main.test.js"></script>',
        `"https://example.supabase.co"; "${token}"`,
        JSON.stringify([row]),
      ];
      return { ok: true, text: async () => responses[requests.length - 1] };
    },
    venue,
  );
  assert.deepEqual(facts, response);
  assert.equal(
    requests[2].searchParams.get("organization_id"),
    `in.(${venue[id]})`,
  );
  assert.deepEqual(requests[2].searchParams.getAll("prayer_date"), [
    `gte.${date}`,
    `lte.${date}`,
  ]);
  assert.ok(!requests[2].searchParams.get("select").includes("*"));
});

test("a weekly Awqat refresh keeps mosque-published schedules and loses no facts on outage", async () => {
  const granville = "bc_verified_granville_musallah";
  const jamia = "osm_way_309517994";
  const omar = "osm_way_292259770";
  const operatorUrl = "https://pakcanbc.com/al-jamia-masjid-vancouver";
  const baseline = {
    [jamia]: {
      sourceUrl: operatorUrl,
      timeZone: "Etc/GMT+7",
      verifiedAt: original.verifiedAt,
      days: {},
      fridays: { [date]: [{ time: "1:30 PM", kind: "service" }] },
    },
    [omar]: {
      sourceUrl: "https://masjidomar.ca/daily-times",
      timeZone: "Etc/GMT+7",
      verifiedAt: original.verifiedAt,
      days: { [date]: { Fajr: "7:30 AM" } },
    },
  };
  const offlinePage = async () => {
    throw new Error("Page offline");
  };
  const incoming = {
    days: { [date]: { Fajr: "7:35 AM", Dhuhr: "1:15 PM" } },
    adhan: {},
    fridays: { [date]: [{ time: "2:15 PM", kind: "service" }] },
  };
  const updated = await refresh(
    baseline,
    today,
    "full",
    offlinePage,
    async (_first, _last, _request, venues) => {
      assert.ok(venues[granville] && venues[jamia]);
      assert.equal(venues[omar], undefined);
      return { [granville]: incoming, [jamia]: incoming };
    },
    offline,
  );
  assert.equal(updated.book[granville].days[date].Fajr, "7:35 AM");
  assert.equal(updated.book[jamia].sourceUrl, awqatUrl);
  assert.equal(updated.book[jamia].fridaySourceUrl, operatorUrl);
  assert.deepEqual(updated.book[jamia].fridays, baseline[jamia].fridays);
  assert.deepEqual(updated.book[jamia].days[date], { Fajr: "7:35 AM" });
  assert.deepEqual(updated.book[omar], baseline[omar]);
  const next = await refresh(
    updated.book,
    new Date("2026-12-05T13:15:00Z"),
    "full",
    offlinePage,
    async () => {
      throw new Error("Awqat offline");
    },
    offline,
  );
  assert.deepEqual(next.book, updated.book);
});

test("Marpole publishes only complete, date-matched Adhan and Iqama rows", async () => {
  const date = "2026-12-05";
  const row = {
    date: "05/12/2026",
    fajr_begins: "6:54",
    fajr_jamaah: "7:15",
    sunrise: "8:47",
    zuhr_begins: "1:02",
    zuhr_jamaah: "1:45",
    asr_1_begins: "2:57",
    asr_jamaah: "3:30",
    maghrib_begins: "5:16",
    maghrib_jamaah: "5:21",
    isha_begins: "7:04",
    isha_jamaah: "8:00",
  };
  const payload = [
    { key: "prayer-times", value: { data: { [row.date]: row } } },
  ];
  const calendar = parseMarpoleCalendar(payload, date);
  assert.deepEqual(calendar.days[date], {
    Fajr: "7:15 AM",
    Dhuhr: "1:45 PM",
    Asr: "3:30 PM",
    Maghrib: "5:21 PM",
    Isha: "8:00 PM",
  });
  assert.equal(calendar.adhan[date].Sunrise, "8:47 AM");
  assert.throws(
    () => parseMarpoleCalendar(payload, "2026-12-06"),
    /current date/,
  );
  assert.throws(() => {
    const invalid = structuredClone(payload);
    invalid[0].value.data[row.date].fajr_jamaah = "6:45";
    parseMarpoleCalendar(invalid, date);
  }, /incomplete/);

  const now = new Date(`${date}T17:30:00Z`);
  const baseline = { [houghton.id]: original };
  const updated = await refresh(
    baseline,
    now,
    "daily",
    offline,
    offline,
    async (url, day) => {
      assert.equal(url, "https://www.nwmis.org/prayers");
      assert.equal(day, date);
      return calendar;
    },
  );
  const id = "osm_way_1461914495";
  assert.deepEqual(updated.book[id].days, calendar.days);
  assert.deepEqual(updated.book[id].adhan, calendar.adhan);
  assert.deepEqual(updated.book[id].timeZone, "Etc/GMT+7");

  const failed = await refresh(
    updated.book,
    now,
    "daily",
    offline,
    offline,
    offline,
  );
  assert.deepEqual(failed.book, updated.book);
  assert.equal(
    failed.report.find((entry) => entry.id === id).status,
    "exception",
  );
});

test("Omar matches the date in the publisher's calendar and rejects a mismatched venue", () => {
  const source = sources.find(({ adapter }) => adapter === "omar");
  const timings = {
    [date]: {
      fajr: { start: "6:59:00 AM", iqamah: "7:30:00 AM" },
      sunrise: { start: "8:50:00 AM" },
      dhuhr: { start: "1:10:00 PM", iqamah: "1:40:00 PM" },
      asr: { start: "3:01:00 PM", iqamah: "3:45:00 PM" },
      maghrib: { start: "5:17:00 PM", iqamah: "5:22:00 PM" },
      isha: { start: "7:00:00 PM", iqamah: "7:30:00 PM" },
    },
  };
  const html = `<title>Daily Prayer Times | Masjid Omar Al-Farooq</title>
    <script>const prayerTimesDataJson = ${JSON.stringify(JSON.stringify(timings))};</script>`;
  const parsed = parseSource(html, source, today);
  assert.equal(parsed.adhan[date].Fajr, "6:59 AM");
  assert.equal(parsed.days[date].Fajr, "7:30 AM");
  assert.equal(parsed.days[date].Dhuhr, undefined);
  assert.throws(
    () =>
      parseSource(html.replace("Masjid Omar", "Another mosque"), source, today),
    /identity changed/,
  );
  assert.throws(
    () => parseSource(html, source, new Date("2026-12-12T13:15:00Z")),
    /no current calendar/,
  );
});

test("Brentwood pairs consecutive dated columns and fails closed if the order changes", () => {
  const source = sources.find(({ adapter }) => adapter === "brentwood");
  const cells = [
    ["6:54 AM", "7:15 AM"],
    ["8:50 AM"],
    ["1:02 PM", "1:40 PM"],
    ["3:29 PM", "3:39 PM"],
    ["5:15 PM", "5:25 PM"],
    ["6:51 PM", "7:30 PM"],
  ]
    .map(
      ([start, iqama]) =>
        `<td><span class="salah-table__adhan">${start}</span>${iqama ? `<span class="salah-table__iqamah">${iqama}</span>` : ""}</td>`,
    )
    .join("");
  const html = `<p class="salah-board__date">Friday, December 4, 2026</p>
    <table class="salah-table"><thead><tr>
      <th>Day</th><th>Fajr</th><th>Sunrise</th><th>Zuhr</th><th>Asr</th><th>Maghrib</th><th>Isha</th>
    </tr></thead><tbody>
      <tr><th><b>Friday</b><span>December 4</span></th>${cells}</tr>
      <tr><th><b>Saturday</b><span>December 5</span></th>${cells}</tr>
    </tbody></table><footer>3989 Henning Drive, Unit 123</footer>`;
  const parsed = parseSource(html, source, today);
  assert.equal(parsed.days[date].Asr, "3:39 PM");
  assert.equal(parsed.days[date].Dhuhr, undefined);
  assert.equal(parsed.days["2026-12-05"].Dhuhr, "1:40 PM");
  assert.throws(
    () =>
      parseSource(
        html.replace("<th>Sunrise</th>", "<th>Asr</th>"),
        source,
        today,
      ),
    /columns changed/,
  );
});

test("Friday-only importers keep Al-Jamia and UBC sessions tied to their own venues", () => {
  const alJamia = sources.find(({ adapter }) => adapter === "alJamiaFriday");
  const ubc = sources.find(({ adapter }) => adapter === "ubcFriday");
  const vancouver = `<p>655 W. 8th Avenue</p><p>Juma Salah every Friday</p>
    <p>First Juma Prayer - 1:30 pm</p><p>Second Juma Prayer - 2:15 pm</p>`;
  const campus = `<p>Marine Drive Residence Ballroom</p>
    <p>Main Jumu’ah: 1:20 PM</p><p>Secondary Jumu’ah: 2:10 PM</p>`;
  assert.deepEqual(parseSource(vancouver, alJamia, today).fridays[date], [
    { time: "1:30 PM", kind: "service" },
    { time: "2:15 PM", kind: "service" },
  ]);
  assert.deepEqual(parseSource(campus, ubc, today).fridays[date], [
    { time: "1:20 PM", kind: "service" },
    { time: "2:10 PM", kind: "service" },
  ]);
  assert.throws(
    () =>
      parseSource(
        campus.replace("Marine Drive Residence Ballroom", "Wesbrook"),
        ubc,
        today,
      ),
    /venue could not be confirmed/,
  );
  assert.throws(
    () => parseSource(campus.replace("2:10 PM", "1:10 PM"), ubc, today),
    /service order/,
  );
});

test("coverage reports expired daily schedules separately from Friday-only coverage", () => {
  const fridayOnly = {
    ...original,
    timeZone: "Etc/GMT+7",
    days: {},
    fridays: { "2026-12-11": [{ time: "1:30 PM", kind: "service" }] },
  };
  const book = { [houghton.id]: original, osm_way_309517994: fridayOnly };
  const report = coverage(book, new Date("2026-12-05T14:00:00Z"));
  assert.deepEqual(report.current, { listed: 2, daily: 0, friday: 1 });
  assert.deepEqual(report.gaps, [
    {
      id: houghton.id,
      date: "2026-12-05",
      latest: "2026-12-04",
      status: "expired",
    },
  ]);
});
