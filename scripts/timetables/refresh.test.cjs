const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeCalendar, refresh, validateBook } = require("./refresh.cjs");
const { parseSource } = require("./parse.cjs");
const sources = require("./sources.cjs");

const today = new Date("2026-12-04T13:15:00Z");
const houghton = sources.find((source) => source.adapter === "houghton");
const richmond = sources.find((source) => source.adapter === "richmond");
const date = "2026-12-04";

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
  );
  assert.deepEqual(result.book, baseline);
  assert.ok(result.report.every(({ status }) => status === "exception"));
});
