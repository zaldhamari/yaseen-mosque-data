const { CLOCK, minutes, validDate, weekday } = require("./parse.cjs");
const organizations = require("./awqat-locations.json");

const origin = "https://www.awqat.net";
const sourceUrl = origin + "/";
const timeZone = "Etc/GMT+7";
const prayers = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
const fridayFields = ["jumah_time_1", "jumah_time_2", "jumah_time_3"];
const fields = [
  "organization_id",
  "prayer_date",
  "sunrise",
  ...prayers.flatMap((prayer) => [
    `${prayer.toLowerCase()}_azan`,
    `${prayer.toLowerCase()}_iqamah`,
  ]),
  ...fridayFields,
];

function readClock(value) {
  if (typeof value !== "string") return null;
  if (CLOCK.test(value.trim())) {
    const [, hour, minute, half] = CLOCK.exec(value.trim());
    return `${Number(hour)}:${minute} ${half.toUpperCase()}`;
  }
  const match = /^(\d{2}):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  if (!match || Number(match[1]) > 23) return null;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour >= 12 ? "PM" : "AM"}`;
}

function isPublicToken(candidate) {
  try {
    return (
      JSON.parse(Buffer.from(candidate.split(".")[1], "base64url").toString())
        .role === "anon"
    );
  } catch {
    return false;
  }
}

function readAwqatFacts(rows, first, last, venues = organizations) {
  if (!Array.isArray(rows))
    throw new Error("Awqat timetable has an unexpected format");
  const ids = new Map(
    Object.entries(venues).map(([id, organization]) => [organization, id]),
  );
  const calendars = {};
  const seen = new Set();
  for (const row of rows) {
    const id = ids.get(row?.organization_id);
    const date = row?.prayer_date;
    const key = `${id}:${date}`;
    if (!id || !validDate(date) || date < first || date > last || seen.has(key))
      throw new Error(
        "Awqat timetable contains an unexpected or duplicate mosque and date",
      );
    seen.add(key);

    const adhan = {};
    const days = {};
    const sunrise = readClock(row.sunrise);
    if (sunrise) adhan.Sunrise = sunrise;
    for (const prayer of prayers) {
      const prefix = prayer.toLowerCase();
      const start = readClock(row[`${prefix}_azan`]);
      const end = readClock(row[`${prefix}_iqamah`]);
      if (start) adhan[prayer] = start;
      if (end && (!start || minutes(end) >= minutes(start))) days[prayer] = end;
    }
    const sessions =
      weekday(date) === 5 && id !== "bc_verified_ubc_wesbrook"
        ? [
            ...new Set(
              fridayFields
                .map((field) => readClock(row[field]))
                .filter(Boolean),
            ),
          ].sort((a, b) => minutes(a) - minutes(b))
        : [];
    if (
      sessions.length ||
      (weekday(date) === 5 && id === "bc_verified_ubc_wesbrook")
    )
      delete days.Dhuhr;

    if (!Object.keys(days).length && !sessions.length) continue;
    const calendar = (calendars[id] ??= { days: {}, adhan: {}, fridays: {} });
    if (Object.keys(days).length) calendar.days[date] = days;
    if (Object.keys(adhan).length) calendar.adhan[date] = adhan;
    if (sessions.length)
      calendar.fridays[date] = sessions.map((time) => ({
        time,
        kind: "service",
      }));
  }
  return calendars;
}

async function read(url, headers, request) {
  const response = await request(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok)
    throw new Error(`Awqat source returned HTTP ${response.status}`);
  const body = await response.text();
  if (body.length > 8_000_000)
    throw new Error("Awqat source response exceeded the size limit");
  return body;
}

async function fetchAwqatFacts(
  first,
  last,
  request = fetch,
  venues = organizations,
) {
  if (!validDate(first) || !validDate(last) || first > last)
    throw new Error("Invalid Awqat calendar range");
  if (!Object.keys(venues).length) return {};
  const html = await read(sourceUrl, {}, request);
  const asset = /src=["'](\/static\/js\/main\.[\w.-]+\.js)["']/.exec(html)?.[1];
  if (!asset) throw new Error("Awqat's public timetable page changed");
  const javascript = await read(origin + asset, {}, request);
  const server = javascript.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0];
  const token = (
    javascript.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) ?? []
  ).find(isPublicToken);
  if (!server || !token)
    throw new Error("Awqat public timetable access could not be verified");

  // Restrict the ordinary public browser request to the checked inventory,
  // dates, and schedule fields. The browser token is never stored or logged.
  const endpoint = new URL("/rest/v1/daily_prayer_times", server);
  endpoint.searchParams.set("select", fields.join(","));
  endpoint.searchParams.set(
    "organization_id",
    `in.(${Object.values(venues).join(",")})`,
  );
  endpoint.searchParams.append("prayer_date", `gte.${first}`);
  endpoint.searchParams.append("prayer_date", `lte.${last}`);
  const body = await read(
    endpoint,
    { apikey: token, Authorization: `Bearer ${token}` },
    request,
  );
  return readAwqatFacts(JSON.parse(body), first, last, venues);
}

module.exports = {
  fetchAwqatFacts,
  organizations,
  readAwqatFacts,
  sourceUrl,
  timeZone,
};
