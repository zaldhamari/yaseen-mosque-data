const { readFile, rename, writeFile } = require("node:fs/promises");
const { isDeepStrictEqual } = require("node:util");
const {
  CLOCK,
  flowerMoundFriday,
  localDay,
  minutes,
  parseSource,
  shiftDay,
  validDate,
  weekday,
} = require("./parse.cjs");
const sources = require("./sources.cjs");
const awqat = require("./awqat.cjs");
const { fetchMarpoleCalendar } = require("./marpole.cjs");
// The Surrey branch's own December PDF and web page give different times.
const SURREY_JAMEA = "osm_way_456253681";
// Ajyal's own seasonal Friday pages disagree without an effective date.
const AJYAL = "bc_verified_ajyal";

const PRAYERS = new Set(["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]);
const MAX_SOURCE_BYTES = 2_500_000;
const FEED = "src/data/publishedIqamaCalendars.json";
const REPORT = "timetable-refresh-report.json";
const isRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value);

function validateBook(book, now, international = false) {
  if (!isRecord(book) || Object.keys(book).length === 0)
    throw new Error("Calendar feed is empty");
  for (const [id, calendar] of Object.entries(book)) {
    const url = new URL(calendar.sourceUrl);
    const verifiedAt = Date.parse(calendar.verifiedAt);
    if (
      !(international
        ? /^(?:osm_(node|way|relation)_\d+|(?:gb|fr|de|nl|au|nz)_verified_[a-z0-9_]+)$/
        : /^(?:osm_(node|way|relation)_\d+|(?:bc|ca|us)_verified_[a-z0-9_]+|bc_granville_musallah)$/
      ).test(id) ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !Number.isFinite(verifiedAt) ||
      verifiedAt > +now
    ) {
      throw new Error(`Invalid calendar metadata for ${id}`);
    }
    if (calendar.fridaySourceUrl !== undefined) {
      const fridayUrl = new URL(calendar.fridaySourceUrl);
      if (
        fridayUrl.protocol !== "https:" ||
        fridayUrl.username ||
        fridayUrl.password
      )
        throw new Error(`Invalid Friday source for ${id}`);
    }
    localDay(now, calendar.timeZone);
    for (const [field, value] of [
      ["days", calendar.days],
      ["adhan", calendar.adhan ?? {}],
    ]) {
      if (!isRecord(value)) throw new Error(`Invalid ${field} for ${id}`);
      for (const [date, prayers] of Object.entries(value)) {
        if (
          !validDate(date) ||
          !isRecord(prayers) ||
          Object.keys(prayers).length === 0 ||
          !Object.entries(prayers).every(
            ([prayer, time]) =>
              PRAYERS.has(prayer) &&
              (field !== "days" || prayer !== "Sunrise") &&
              typeof time === "string" &&
              CLOCK.test(time),
          )
        )
          throw new Error(`Invalid ${field} on ${date} for ${id}`);
      }
    }
    if (calendar.fridays !== undefined && !isRecord(calendar.fridays)) {
      throw new Error(`Invalid Friday calendar for ${id}`);
    }
    for (const [date, services] of Object.entries(calendar.fridays ?? {})) {
      if (
        !validDate(date) ||
        weekday(date) !== 5 ||
        !Array.isArray(services) ||
        services.length === 0 ||
        !services.every(
          ({ kind, time, iqama, approximate }) =>
            ["khutbah", "prayer", "service"].includes(kind) &&
            typeof time === "string" &&
            CLOCK.test(time) &&
            (approximate === undefined || typeof approximate === "boolean") &&
            (iqama === undefined ||
              (kind !== "prayer" &&
                typeof iqama === "string" &&
                CLOCK.test(iqama) &&
                minutes(iqama) >= minutes(time))),
        )
      )
        throw new Error(`Invalid Friday schedule on ${date} for ${id}`);
    }
  }
}

function mergeCalendar(previous, incoming, source, now, mode) {
  const today = localDay(now, source.timeZone);
  const oldest = shiftDay(today, -7);
  const days = { ...previous?.days };
  const adhan = { ...previous?.adhan };
  const fridays = { ...previous?.fridays };
  if (mode !== "friday") {
    for (const date of Object.keys(incoming.days)) {
      if (date < oldest) continue;
      const prayers = { ...incoming.days[date] };
      if (fridays[date]?.length) delete prayers.Dhuhr;
      if (Object.keys(prayers).length) days[date] = prayers;
      else delete days[date];
      if (incoming.adhan[date]) adhan[date] = incoming.adhan[date];
      else delete adhan[date];
    }
  }
  for (const [date, sessions] of Object.entries(incoming.fridays)) {
    if (date < (mode === "friday" ? today : oldest)) continue;
    if (sessions.length) fridays[date] = sessions;
    else delete fridays[date]; // The publisher explicitly cancelled service for this date.
    if (days[date]?.Dhuhr) {
      const { Dhuhr: _daily, ...rest } = days[date];
      if (Object.keys(rest).length) days[date] = rest;
      else delete days[date];
    }
  }

  for (const section of [days, adhan, fridays]) {
    for (const date of Object.keys(section))
      if (date < oldest) delete section[date];
  }
  const sourceUrl =
    source.fridayOnly && previous && Object.keys(days).length
      ? previous.sourceUrl
      : source.url;
  const fridaySourceUrl = Object.keys(incoming.fridays).length
    ? source.url
    : (previous?.fridaySourceUrl ?? previous?.sourceUrl);
  const updated = {
    sourceUrl,
    timeZone: source.timeZone,
    verifiedAt: previous?.verifiedAt,
    days,
    ...(Object.keys(adhan).length ? { adhan } : {}),
    ...(Object.keys(fridays).length ? { fridays } : {}),
    ...(Object.keys(fridays).length &&
    fridaySourceUrl &&
    fridaySourceUrl !== sourceUrl
      ? { fridaySourceUrl }
      : {}),
  };
  return isDeepStrictEqual(previous, updated)
    ? previous
    : { ...updated, verifiedAt: now.toISOString() };
}

async function fetchSource(url, contentType = "text/html", body) {
  const response = await fetch(url, {
    headers: { Accept: contentType, "User-Agent": "Yaseen timetable refresh" },
    ...(body ? { method: "POST", body } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes(contentType) ||
    new URL(response.url).origin !== new URL(url).origin
  ) {
    await response.body?.cancel();
    throw new Error(`Publisher response unusable (HTTP ${response.status})`);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > MAX_SOURCE_BYTES)
      throw new Error("Publisher response exceeds size limit");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  return contentType === "application/pdf" ? bytes : bytes.toString("utf8");
}

async function refresh(
  book,
  now,
  mode,
  fetchPage = fetchSource,
  fetchAwqat = awqat.fetchAwqatFacts,
  fetchMarpole = fetchMarpoleCalendar,
) {
  validateBook(book, now);
  const report = [];
  const next = { ...book };
  for (const source of sources.filter(
    (value) => mode === "full" || value[mode],
  )) {
    try {
      const url = new URL(source.url);
      const date = localDay(now, source.timeZone);
      if (source.varyByDay) url.searchParams.set("yaseen-date", date);
      const incoming =
        source.adapter === "marpole"
          ? await fetchMarpole(url.href, date)
          : mode === "friday" && source.fridayUrl
            ? { days: {}, adhan: {}, fridays: {} }
            : parseSource(await fetchPage(url.href), source, now);
      if (source.fridayUrl) {
        incoming.fridays = flowerMoundFriday(
          await fetchPage(source.fridayUrl),
          source,
          now,
        );
      }
      if (
        mode === "friday" &&
        !Object.hasOwn(
          incoming.fridays,
          shiftDay(date, (5 - weekday(date) + 7) % 7),
        )
      ) {
        throw new Error(
          "Publisher has no verified Jumu’ah status for the upcoming Friday",
        );
      }
      const entry = mergeCalendar(book[source.id], incoming, source, now, mode);
      validateBook({ [source.id]: entry }, now);
      next[source.id] = entry;
      report.push({
        id: source.id,
        status: book[source.id] === entry ? "unchanged" : "updated",
      });
    } catch (error) {
      report.push({
        id: source.id,
        status: "exception",
        reason: error.message,
      });
    }
  }
  const today = localDay(now, awqat.timeZone);
  const operatorDailyIds = new Set(
    sources.filter(({ daily }) => daily).map(({ id }) => id),
  );
  const operatorFridayIds = new Set(
    sources.filter(({ friday }) => friday).map(({ id }) => id),
  );
  const venues = Object.fromEntries(
    Object.entries(awqat.organizations).filter(([id]) => {
      const previous = next[id];
      return (
        id !== SURREY_JAMEA &&
        !operatorDailyIds.has(id) &&
        (!previous ||
          previous.sourceUrl === awqat.sourceUrl ||
          !Object.keys(previous.days).some((date) => date >= today))
      );
    }),
  );
  try {
    const facts = await fetchAwqat(
      today,
      shiftDay(today, 7),
      undefined,
      venues,
    );
    for (const id of Object.keys(venues)) {
      const calendar = facts[id];
      if (!calendar) {
        report.push({
          id,
          status: "exception",
          reason: "No dated Awqat timetable returned",
        });
        continue;
      }
      const previous = next[id];
      const hasOperatorFriday =
        id === AJYAL ||
        operatorFridayIds.has(id) ||
        (previous?.fridays &&
          (previous.fridaySourceUrl ?? previous.sourceUrl) !== awqat.sourceUrl);
      const incoming = hasOperatorFriday
        ? { ...calendar, fridays: {} }
        : calendar;
      const entry = mergeCalendar(
        previous,
        incoming,
        { url: awqat.sourceUrl, timeZone: awqat.timeZone },
        now,
        mode,
      );
      if (
        !entry ||
        !(
          Object.keys(entry.days).length ||
          Object.keys(entry.fridays ?? {}).length
        )
      )
        continue;
      validateBook({ [id]: entry }, now);
      next[id] = entry;
      report.push({ id, status: previous === entry ? "unchanged" : "updated" });
    }
  } catch (error) {
    report.push({ id: "awqat", status: "exception", reason: error.message });
  }
  return { book: next, report };
}

function coverage(book, now) {
  const current = { listed: Object.keys(book).length, daily: 0, friday: 0 };
  const gaps = [];
  for (const [id, calendar] of Object.entries(book)) {
    const date = localDay(now, calendar.timeZone);
    const friday = shiftDay(date, (5 - weekday(date) + 7) % 7);
    if (calendar.days[date]) current.daily++;
    if (calendar.fridays?.[friday]?.length) current.friday++;
    const dates = Object.keys(calendar.days).sort();
    const latest = dates.at(-1);
    if (latest && !calendar.days[date]) {
      gaps.push({
        id,
        date,
        latest,
        status: latest < date ? "expired" : "missing-day",
      });
    }
  }
  return { current, gaps };
}

async function main() {
  const [mode = "full", output = FEED] = process.argv.slice(2);
  if (!["full", "friday", "daily"].includes(mode))
    throw new Error("Unknown timetable refresh mode");
  const now = new Date();
  const baseline = JSON.parse(await readFile(FEED, "utf8"));
  const { book, report } = await refresh(baseline, now, mode);
  await writeFile(
    REPORT,
    JSON.stringify(
      {
        checkedAt: now.toISOString(),
        mode,
        sources: report,
        coverage: coverage(book, now),
      },
      null,
      2,
    ) + "\n",
  );
  for (const entry of report)
    console.log(entry.id, entry.status, entry.reason ?? "");
  if (!report.some(({ status }) => status !== "exception"))
    throw new Error("All timetable sources failed validation");
  validateBook(book, now);
  await writeFile(output + ".tmp", JSON.stringify(book, null, 2) + "\n");
  await rename(output + ".tmp", output);
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = {
  coverage,
  fetchSource,
  mergeCalendar,
  refresh,
  validateBook,
};
