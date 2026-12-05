const { CLOCK, minutes, shiftDay } = require("./parse.cjs");

const origin = "https://www.nwmis.org";
const scheduleFields = [
  ["Fajr", "fajr_begins", "fajr_jamaah", "AM"],
  ["Sunrise", "sunrise", null, "AM"],
  ["Dhuhr", "zuhr_begins", "zuhr_jamaah", "PM"],
  ["Asr", "asr_1_begins", "asr_jamaah", "PM"],
  ["Maghrib", "maghrib_begins", "maghrib_jamaah", "PM"],
  ["Isha", "isha_begins", "isha_jamaah", "PM"],
];

function clock(value, period) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  const time = /[AP]M$/.test(normalized)
    ? normalized
    : `${normalized} ${period}`;
  return CLOCK.test(time) && time.endsWith(period) ? time : null;
}

function parseMarpoleCalendar(payload, today) {
  const timetable = payload?.[0]?.value?.data;
  if (
    !Array.isArray(payload) ||
    payload.length !== 1 ||
    payload[0]?.key !== "prayer-times" ||
    !timetable ||
    typeof timetable !== "object" ||
    Array.isArray(timetable)
  ) {
    throw new Error("Marpole has no public dated timetable");
  }

  const calendar = { days: {}, adhan: {}, fridays: {} };
  for (let offset = 0; offset <= 35; offset++) {
    const date = shiftDay(today, offset);
    const websiteDate = date.split("-").reverse().join("/");
    const row = timetable[websiteDate];
    if (row?.date !== websiteDate) continue;

    const adhan = {};
    const iqama = {};
    for (const [prayer, startField, iqamaField, period] of scheduleFields) {
      const start = clock(row[startField], period);
      const congregation = iqamaField ? clock(row[iqamaField], period) : null;
      if (start) adhan[prayer] = start;
      if (start && congregation && minutes(congregation) >= minutes(start)) {
        iqama[prayer] = congregation;
      }
    }
    if (Object.keys(adhan).length === 6 && Object.keys(iqama).length === 5) {
      calendar.days[date] = iqama;
      calendar.adhan[date] = adhan;
    }
  }
  if (!calendar.days[today])
    throw new Error("Marpole's current date is missing or incomplete");
  return calendar;
}

function isAnonymousKey(value) {
  try {
    return (
      JSON.parse(Buffer.from(value.split(".")[1], "base64url")).role === "anon"
    );
  } catch {
    return false;
  }
}

async function fetchMarpoleCalendar(url, today, request = fetch) {
  async function read(resource, headers) {
    const response = await request(resource, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok)
      throw new Error(`Marpole timetable returned HTTP ${response.status}`);
    const body = await response.text();
    if (body.length > 8_000_000)
      throw new Error("Marpole timetable response is too large");
    return body;
  }

  const html = await read(url);
  const asset = html.match(
    /src=["'](\/assets\/index-[A-Za-z0-9_-]+\.js)["']/,
  )?.[1];
  if (!asset) throw new Error("Marpole timetable page changed");
  const script = await read(origin + asset);
  const server = script.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i)?.[0];
  const key = (
    script.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) ?? []
  ).find(isAnonymousKey);
  if (!server || !key)
    throw new Error("Marpole public timetable configuration changed");
  const endpoint = new URL("/rest/v1/kv_store_marpole_musalla", server);
  endpoint.searchParams.set("select", "key,value");
  endpoint.searchParams.set("key", "eq.prayer-times");
  const data = await read(endpoint, {
    apikey: key,
    Authorization: `Bearer ${key}`,
  });
  return parseMarpoleCalendar(JSON.parse(data), today);
}

module.exports = { fetchMarpoleCalendar, parseMarpoleCalendar };
