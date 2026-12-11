const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readEdition, refreshInternational, sources } = require("./international.cjs");
const { validateBook } = require("./refresh.cjs");

const sydney = sources.find(({ timeZone }) => timeZone === "Australia/Sydney");
const now = new Date("2026-12-13T12:00:00Z");
const month = "2026-12";
const header = [
  "Date", "Sunrise", "Fajr", "Fajr Iqamah", "Dhuhr", "Dhuhr Iqamah",
  "Asr", "Asr Iqamah", "Maghrib", "Maghrib Iqamah", "Isha", "Isha Iqamah",
];
function csv(iqama = "4:45 AM", days = 31) {
  return [
    header,
    ...Array.from({ length: days }, (_, i) => [
      `${month}-${String(i + 1).padStart(2, "0")}`,
      "5:40 AM", "3:55 AM", iqama, "12:49 PM", "1:30 PM",
      "4:34 PM", "6:00 PM", "8:01 PM", "8:06 PM", "9:37 PM", "9:47 PM",
    ]),
  ].map((row) => row.map((value) => JSON.stringify(value)).join(",")).join("\r\n");
}

const fridayPage = `
  <table><caption>Monthly timetable · December 2026</caption></table>
  <div data-friday="false">
    <span class="jumuah-card-module__label">Friday</span>
    <span class="jumuah-card-module__label">Jumu'ah</span>
    <span class="jumuah-card-module__bigTime">1:15</span>
    <span class="jumuah-card-module__bigPeriod">PM</span>
  </div>`;
const book = {
  osm_way_79636688: { timeZone: "Europe/London", verifiedAt: "2026-12-01T00:00:00Z",
    sourceUrl: "https://greenlanemasjid.org/", days: {} },
  [sydney.id]: { timeZone: sydney.timeZone, verifiedAt: "2026-12-01T00:00:00Z",
    sourceUrl: sydney.url, ...readEdition(sydney, csv(), month) },
};

test("uses separated Adhan and Iqama fields and omits ambiguous Friday Dhuhr", () => {
  const edition = readEdition(sydney, csv(), month);
  assert.equal(edition.days["2026-12-11"].Dhuhr, undefined);
  assert.equal(edition.adhan["2026-12-11"].Dhuhr, "12:49 PM");
  assert.equal(edition.days["2026-12-12"].Dhuhr, "1:30 PM");
  assert.equal(edition.fridays["2026-12-11"], undefined);
  assert.throws(() => readEdition(sydney, csv("4:45 AM", 30), month), /Incomplete/);
  assert.throws(() => readEdition(sydney, csv("3:00 AM"), month), /precedes Adhan/);
});

test("keeps the previous publisher edition on failure and replaces corrected dates on success", async () => {
  const previous = book[sydney.id];
  assert.ok(previous);
  const failed = await refreshInternational(book, now, sydney.timeZone, async () => csv("3:00 AM"));
  assert.deepEqual(failed.next, book);
  assert.equal(failed.results[0].status, "exception");

  const fixed = await refreshInternational(book, now, sydney.timeZone, async (_url, type) =>
    type === "text/csv" ? csv("4:50 AM") : fridayPage);
  assert.equal(fixed.next[sydney.id].days["2026-12-14"].Fajr, "4:50 AM");
  assert.equal(fixed.next.osm_way_79636688, book.osm_way_79636688);
  assert.deepEqual(fixed.next[sydney.id].fridays["2026-12-18"], [{ kind: "service", time: "1:15 PM" }]);
  assert.throws(() => validateBook(fixed.next, now), /metadata/);
  assert.doesNotThrow(() => validateBook(fixed.next, now, true));
});

test("Furkan selects the published winter or summer Friday sessions by date", () => {
  const berlin = sources.find(({ timeZone }) => timeZone === "Europe/Berlin");
  const page = "<p>Das Freitagsgebet findet in der Winterzeit um 12.30 Uhr auf Arabisch und um 13.15 Uhr auf Deutsch statt. In der Sommerzeit findet es um 13.30 Uhr auf Arabisch und um 14.15 Uhr auf Deutsch statt.</p>";
  const march = readEdition(berlin, page, "2027-03");
  const april = readEdition(berlin, page, "2027-04");
  assert.deepEqual(march.fridays["2027-03-26"].map(({ time }) => time), ["12:30 PM", "1:15 PM"]);
  assert.deepEqual(april.fridays["2027-04-02"].map(({ time }) => time), ["1:30 PM", "2:15 PM"]);
  assert.deepEqual(april.days, {});
  assert.throws(() => readEdition(berlin, "<p>Friday times changed</p>", "2027-04"), /ambiguous/);
});

test("Limoges verifies the requested week and uses the separate Friday service", async () => {
  const source = sources.find(({ id }) => id === "fr_verified_limoges_nord");
  const monday = "2026-12-07";
  const header = ["Date", "Fajr", "Chourouq", "Dhuhr", "Asr", "Maghrib", "Isha", "Jumu'ah"];
  const dateLabels = ["lun. 7 déc.", "mar. 8 déc.", "mer. 9 déc.", "jeu. 10 déc.",
    "ven. 11 déc.", "sam. 12 déc.", "dim. 13 déc."];
  const clock = (start, iqama) => `<td><span>${start}</span>${iqama ? `<span>Iqama ${iqama}</span>` : ""}</td>`;
  const rows = dateLabels.map((label, index) => `<tr><th><p>${label}</p></th>${
    clock("07:10", "07:20")}${clock("08:25")}${clock("12:53", "13:03")}${clock("14:55", "15:05")}${
    clock("17:13", "17:23")}${clock("18:50", "19:00")}<td>${index === 4 ? "13:00" : "-"}</td></tr>`);
  const html = `<a href="/horaires?from=2026-11-30">Previous</a><a href="/horaires?from=2026-12-14">Next</a>
    <table><tr>${header.map((label) => `<th>${label}</th>`).join("")}</tr>${rows.join("")}</table>`;
  const edition = source.readWeek(html, monday);
  assert.equal(edition.days["2026-12-11"].Fajr, "7:20 AM");
  assert.equal(edition.days["2026-12-11"].Dhuhr, undefined);
  assert.deepEqual(edition.fridays["2026-12-11"], [{ kind: "service", time: "1:00 PM" }]);
  assert.throws(() => source.readWeek(html, "2026-12-14"), /does not match/);
});
