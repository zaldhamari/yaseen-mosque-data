const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { readFile, rename, writeFile } = require("node:fs/promises");
const { isDeepStrictEqual } = require("node:util");
const { load } = require("cheerio");
const { append, clock, dayKey, exactMonth, localDay, minutes, pairedDay, readMonth, shiftDay, validDate, weekday } = require("./parse.cjs");
const { fetchSource, validateBook } = require("./refresh.cjs");

class PublisherPending extends Error {}

const FEED = "src/data/internationalPublishedIqamaCalendars.json";
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dutchWeekdays = ["Zo", "Ma", "Di", "Wo", "Do", "Vr", "Za"];
const dutchMonths = ["Jan", "Feb", "Mrt", "Apr", "Mei", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dec"];
const prayers = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
const sources = [
  { id: "osm_way_59141030", url: "https://centralmosque.org.uk/timetable",
    timeZone: "Europe/London", read: birmingham, readFallback: birminghamMonth },
  { id: "au_verified_south_granville_alnoor", url: "https://www.masjidalnoor.org.au/en/prayer-times",
    timeZone: "Australia/Sydney", read: southGranville, readFriday: southGranvilleFriday,
    download: (month) => `https://www.masjidalnoor.org.au/api/prayer-times/csv?month=${month}` },
  { id: "osm_way_222843028", url: "https://www.waikatomuslims.org.nz/prayer-times/",
    timeZone: "Pacific/Auckland", read: waikato, downloadPdf: waikatoPdfUrl },
  { id: "nl_verified_rotterdam_ghausia", url: "https://masjidghausia.nl/gebedstijden/",
    timeZone: "Europe/Amsterdam", read: ghausia, downloadPdf: ghausiaPdfUrl },
  { id: "de_verified_berlin_furkan", url: "https://furkan-berlin.de/gebetszeiten/",
    timeZone: "Europe/Berlin", read: furkan, fridayOnly: true },
  { id: "fr_verified_limoges_nord", url: "https://www.mosquee-limoges-nord.fr/horaires",
    timeZone: "Europe/Paris", readWeek: limogesWeek },
  { id: "au_verified_mount_druitt_qubaa", url: "https://masjidqubaa.org.au/prayer-times/",
    timeZone: "Australia/Sydney", read: qubaa },
];

function requireValue(valid, message) {
  if (!valid) throw new Error(message);
}

function readRows(html, selector) {
  const $ = load(html);
  return $(selector).find("tr").toArray().map((row) =>
    $(row).children("th,td").toArray().map((cell) => $(cell).text().trim()),
  );
}

function addDay(output, date, sunrise, cells, friday) {
  const adhan = { Sunrise: clock(sunrise, "Sunrise") };
  const iqama = {};
  for (const [index, name] of prayers.entries()) {
    adhan[name] = clock(cells[2 * index], name);
    iqama[name] = clock(cells[2 * index + 1], name);
  }
  requireValue(Object.values(adhan).every(Boolean) && Object.values(iqama).every(Boolean),
    `Missing prayer or Iqama on ${date}`);
  // A Friday Dhuhr row alone never identifies the Friday congregational service.
  if (weekday(date) === 5) delete iqama.Dhuhr;
  append(output, date, adhan, iqama, friday);
}

function birmingham(html, output, month) {
  const [prayerHeader, timeHeader, ...days] = readRows(html, "table.dttable");
  requireValue(prayerHeader?.filter(Boolean).join("|") === "Fajr|Zuhr|Asr|Maghrib|Isha" &&
    timeHeader?.join("|") ===
    "Date|Day|Begins|Jamat|Sunrise|Zawal|Begins|Jamat|Begins|Jamat|Begins|Jamat|Begins|Jamat",
  "Unexpected Birmingham timetable headers");
  birminghamDays(days, output, month);
}

function birminghamDays(days, output, month) {
  for (const row of days) {
    const label = /^(\d{1,2})(?:st|nd|rd|th) ([A-Za-z]+ \d{4})$/.exec(row[0]);
    requireValue(row.length === 14 && label, "Invalid Birmingham date row");
    const [year, monthNumber] = readMonth(label[2]);
    const date = dayKey(year, monthNumber, Number(label[1]));
    requireValue(date.startsWith(month + "-") && row[1] === weekdays[weekday(date)],
      "Birmingham timetable date or weekday mismatch");
    addDay(output, date, row[4], [...row.slice(2, 4), ...row.slice(6)]);
  }
}

async function birminghamMonth(fetch, month) {
  // The mosque's own month selector returns its public timetable row fragment.
  const [year, number] = month.split("-").map(Number);
  const monthName = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, number - 1, 1)));
  const html = await fetch("https://centralmosque.org.uk/wp-admin/admin-ajax.php", "text/html",
    new URLSearchParams({ action: "fulltabledata", month: monthName, year: String(year) }));
  return verifyEdition((body, output, edition) => {
    birminghamDays(readRows("<table>" + body + "</table>", "table"), output, edition);
  }, html, month);
}

function southGranville(csv, output, month) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  requireValue(header ===
    '"Date","Sunrise","Fajr","Fajr Iqamah","Dhuhr","Dhuhr Iqamah","Asr","Asr Iqamah","Maghrib","Maghrib Iqamah","Isha","Isha Iqamah"',
    "Unexpected Al Noor CSV headers");
  for (const line of rows) {
    requireValue(/^"[^",]+"(?:,"[^",]+"){11}$/.test(line), "Invalid Al Noor CSV row");
    const [date, sunrise, ...times] = line.slice(1, -1).split('","');
    requireValue(date.startsWith(month + "-"), "Al Noor timetable month mismatch");
    addDay(output, date, sunrise, times);
  }
}

function southGranvilleFriday(html, edition, month) {
  const $ = load(html);
  const caption = /^Monthly timetable · ([A-Za-z]+ \d{4})$/.exec($("table caption").text().trim());
  requireValue(caption, "Missing Al Noor monthly timetable caption");
  const [year, number] = readMonth(caption[1]);
  requireValue(dayKey(year, number, 1).startsWith(month + "-"), "Al Noor Friday month mismatch");

  const cards = $("[data-friday]").filter((_, card) =>
    $(card).find('[class*="jumuah-card-module"]').length > 0,
  );
  if (cards.length === 0) {
    southGranvilleWeeklyProgram($, edition, month);
    return;
  }
  requireValue(cards.length === 1, "Missing or ambiguous Al Noor Friday service");
  const card = cards.first();
  const labels = card.find('[class*="__label"]').toArray().map((item) => $(item).text().trim());
  requireValue(labels[0] === "Friday" && labels[1] === "Jumu'ah", "Unrecognised Al Noor Friday labels");
  const time = clock(
    card.find('[class*="__bigTime"]').text().trim() + " " + card.find('[class*="__bigPeriod"]').text().trim(),
    "Dhuhr",
  );
  requireValue(minutes(time) >= 12 * 60 && minutes(time) <= 15 * 60, "Unexpected Al Noor Friday start");
  for (const day of Object.keys(edition.adhan)) {
    if (weekday(day) === 5) edition.fridays[day] = [{ kind: "service", time }];
  }
}

function southGranvilleWeeklyProgram($, edition, month) {
  // When the Friday card is hidden, the public page still lists dated programs in its serialized data.
  const stream = $("script").toArray().flatMap((node) =>
    [...$(node).text().matchAll(/self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)/g)]
      .map((match) => JSON.parse(match[1])[1]),
  ).join("");
  const weekly = stream.split("\n").filter((row) => row.includes('"schedule":{"section":"main"'))
    .map((row) => JSON.parse(row.slice(row.indexOf(":") + 1))[3].schedule);
  requireValue(weekly.length === 1 && Array.isArray(weekly[0].days),
    "Missing or ambiguous Al Noor weekly program");
  for (const { day, date, programs } of weekly[0].days) {
    if (day !== "fri" || !validDate(date) || !date.startsWith(month + "-") || weekday(date) !== 5) continue;
    const sessions = programs.filter(({ day, timing }) => day === "fri" && timing === "jumuah");
    requireValue(sessions.length === 1 && !Object.hasOwn(edition.fridays, date),
      "Missing or ambiguous Al Noor Friday program");
    const { khutbah, salah } = sessions[0].jumuah ?? {};
    const time = civilClock(khutbah);
    const iqama = civilClock(salah);
    requireValue(minutes(time) >= 12 * 60 && minutes(iqama) <= 15 * 60 && minutes(iqama) >= minutes(time),
      "Unexpected Al Noor Friday program start");
    edition.fridays[date] = [{ kind: "khutbah", time, iqama }];
  }
  requireValue(Object.keys(edition.fridays).length > 0, "Al Noor has no dated Friday program for this month");
  edition.partialFridays = true;
}

function waikatoPdfUrl(index, month, url) {
  const [year, number] = month.split("-").map(Number);
  const label = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, number - 1, 1)));
  const $ = load(index);
  const filename = `${label}_${year}_SALATTIME_WMA.pdf`.toLowerCase();
  const pdfs = $("a[href]").toArray().map((link) => new URL($(link).attr("href"), url))
    .filter((link) => link.origin === new URL(url).origin &&
      /_[0-9]{4}_SALATTIME_WMA\.pdf$/i.test(link.pathname));
  const links = new Set(pdfs.filter((link) =>
    link.pathname.toLowerCase().endsWith("/" + filename)).map(String));
  if (links.size === 0 && pdfs.length > 0) {
    throw new PublisherPending("Waikato has not published the PDF for this month");
  }
  requireValue(links.size === 1, "No unique Waikato PDF for the current month");
  return [...links][0];
}

function readPdf(pdf, source) {
  return JSON.parse(execFileSync(
    process.env.YASEEN_TIMETABLE_PYTHON || "python3",
    [join(__dirname, "prayer_pdf.py"), source],
    { input: pdf, timeout: 8000, maxBuffer: 256000 },
  ).toString("utf8"));
}

function waikato(pdf, output, month) {
  const { title, friday, rows } = readPdf(pdf, "waikato");
  const [year, monthNumber] = readMonth(title);
  const [header, ...days] = rows;
  requireValue(header.join("|") ===
    "Date|Day|Time|Iqama|Shuruq|Time|Iqama|Time|Iqama|Time|Iqama|Time|Iqama|Date",
  "Unexpected Waikato timetable headers");
  for (const row of days) {
    const date = dayKey(year, monthNumber, Number(row[0]));
    requireValue(date.startsWith(month + "-") && row[1] === weekdays[weekday(date)] &&
      !(date in output.adhan), "Waikato timetable date or weekday mismatch");
    const starts = { Sunrise: clock(row[4], "Sunrise") };
    const iqamas = {};
    prayers.forEach((name, index) => {
      const startIndex = [2, 5, 7, 9, 11][index];
      starts[name] = clock(row[startIndex], name);
      const value = clock(row[startIndex + 1], name);
      if (value && (name !== "Dhuhr" || weekday(date) !== 5)) iqamas[name] = value;
    });
    requireValue(Object.values(starts).every(Boolean), "Missing Waikato Adhan");
    const day = pairedDay(starts, iqamas);
    output.adhan[date] = day.adhan;
    if (Object.keys(day.days).length) output.days[date] = day.days;
    if (weekday(date) === 5) output.fridays[date] = [{ kind: "khutbah", time: clock(friday, "Dhuhr") }];
  }
}

function ghausiaPdfUrl(index, month, url) {
  const [year, number] = month.split("-").map(Number);
  const abbreviation = dutchMonths[number - 1];
  const file = new RegExp(`^(?:[0-9]{1,2}[-_ ]*)?${abbreviation}[-_ ]*\\.pdf$`, "i");
  const $ = load(index);
  const uploadFolder = /\/wp-content\/uploads\/(\d{4})\/(0[1-9]|1[0-2])\//;
  const pdfs = $('a[href$=".pdf"]').toArray().map((link) => new URL($(link).attr("href"), url))
    .filter((link) => link.origin === new URL(url).origin && uploadFolder.test(link.pathname));
  const matches = pdfs.filter((link) => file.test(link.pathname.split("/").at(-1)));
  const currentYear = matches.filter((link) => link.pathname.startsWith(`/wp-content/uploads/${year}/`));
  // January's edition can be uploaded in December. The title in the PDF must still match the edition.
  const eligible = number === 1 && currentYear.length === 0
    ? matches.filter((link) => link.pathname.startsWith(`/wp-content/uploads/${year - 1}/12/`))
    : currentYear;
  const links = new Set(eligible.map(String));
  if (links.size === 0 && pdfs.length > 0) {
    throw new PublisherPending("Ghausia has not published a PDF for this month");
  }
  requireValue(links.size === 1, "No unique Ghausia PDF for the current month");
  return [...links][0];
}

function ghausia(pdf, output, month) {
  const { title, rows } = readPdf(pdf, "ghausia");
  const [year, number] = month.split("-").map(Number);
  requireValue(title.toLowerCase() === `${dutchMonths[number - 1]} ${year}`.toLowerCase(),
    "Ghausia timetable month mismatch");
  const [header, ...days] = rows;
  requireValue(header.map((label) => label.replace(/\s+/g, " ")).join("|") ===
    "Datum Bij Maand|Datum Bij Maan|Dagen|Begin Fajar|Jamat Fajar|Zon op|Zwaal|Begin Zuhar|Jamat Zuhar|Eind Zuhar|Jamat Asar|Jamat Maghrab|Jamat Isha",
  "Unexpected Ghausia timetable headers");
  let previous = [];
  for (const row of days) {
    const date = dayKey(year, number, Number(row[0]));
    requireValue(row.length === 13 && row[2].toLowerCase() === dutchWeekdays[weekday(date)].toLowerCase(), "Invalid Ghausia date row");
    // The timetable explicitly repeats a prior value with a ditto mark.
    const times = row.slice(3).map((time, index) => time === "¨" ? previous[index] : time);
    requireValue(times.every((time) => /^\d{1,2}\.\d{2}$/.test(time)), "Invalid Ghausia time");
    previous = times;
    const value = (index, prayer) => clock(times[index].replace(".", ":"), prayer);
    const adhan = { Fajr: value(0, "Fajr"), Sunrise: value(2, "Sunrise"), Dhuhr: value(4, "Dhuhr") };
    const iqamas = { Fajr: value(1, "Fajr"), Dhuhr: value(5, "Dhuhr"), Asr: value(7, "Asr"),
      Maghrib: value(8, "Maghrib"), Isha: value(9, "Isha") };
    if (weekday(date) === 5) delete iqamas.Dhuhr;
    append(output, date, adhan, iqamas);
  }
}

function furkan(html, output, month) {
  const $ = load(html);
  const oldPattern = /^Das Freitagsgebet findet in der Winterzeit um (\d{1,2}\.\d{2}) Uhr auf Arabisch und um (\d{1,2}\.\d{2}) Uhr auf Deutsch statt\. In der Sommerzeit findet es um (\d{1,2}\.\d{2}) Uhr auf Arabisch und um (\d{1,2}\.\d{2}) Uhr auf Deutsch statt\.$/;
  const faqPattern = /^In der Winterzeit um (\d{1,2}:\d{2}) Uhr auf Arabisch und um (\d{1,2}:\d{2}) Uhr auf Deutsch, in der Sommerzeit um (\d{1,2}:\d{2}) Uhr auf Arabisch und um (\d{1,2}:\d{2}) Uhr auf Deutsch\./;
  const legacy = $("p").toArray().map((item) => oldPattern.exec($(item).text().trim()));
  const faq = $("details").toArray().filter((item) =>
    $(item).children("summary").text().trim() === "Wann findet das Freitagsgebet statt?",
  ).map((item) => faqPattern.exec($(item).children("div").text().trim().replace(/\s+/g, " ")));
  const schedules = new Set([...legacy, ...faq].filter(Boolean).map((match) =>
    match.slice(1).map((time) => time.replace(":", ".")).join(",")));
  requireValue(schedules.size === 1, "Furkan Friday schedule missing or ambiguous");
  const values = [...schedules][0].split(",");
  const sessions = values.map((value) => {
    const [hour, minute] = value.split(".").map(Number);
    requireValue(hour >= 12 && hour <= 15 && minute < 60, "Invalid Furkan Friday clock");
    return { kind: "service", time: `${hour % 12 || 12}:${String(minute).padStart(2, "0")} PM` };
  });
  const [year, number] = month.split("-").map(Number);
  const formatter = new Intl.DateTimeFormat("en", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" });
  for (let day = 1; day <= new Date(Date.UTC(year, number, 0)).getUTCDate(); day++) {
    const date = dayKey(year, number, day);
    if (weekday(date) !== 5) continue;
    const offset = formatter.formatToParts(new Date(date + "T12:00:00Z"))
      .find(({ type }) => type === "timeZoneName").value;
    output.fridays[date] = offset === "GMT+2" ? sessions.slice(2) : sessions.slice(0, 2);
  }
}

function civilClock(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  requireValue(match, "Invalid 24-hour time");
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

function limogesWeek(html, monday) {
  const $ = load(html);
  const [header, ...rows] = $("table tr").toArray();
  const columns = header && $(header).children().toArray().map((cell) => $(cell).text().trim()).join("|");
  const prayerColumns = "Date|Fajr|Chourouq|Dhuhr|Asr|Maghrib|Isha";
  const hasFriday = columns === prayerColumns + "|Jumu'ah";
  const publicationPending = $("body").text().includes("Horaires en attente de publication");
  if (!header && publicationPending) {
    throw new PublisherPending("Limoges is waiting to publish its timetable");
  }
  requireValue((columns === prayerColumns || hasFriday) &&
    (rows.length === 7 || (publicationPending && rows.length > 0 && rows.length < 7)),
  "Unexpected Limoges weekly timetable");
  const pageUrl = "https://www.mosquee-limoges-nord.fr";
  const linkedWeeks = $("a[href]").toArray().map((link) => new URL($(link).attr("href"), pageUrl))
    .filter((link) => link.origin === pageUrl && link.pathname === "/horaires")
    .map((link) => link.searchParams.get("from"));
  requireValue(linkedWeeks.includes(shiftDay(monday, -7)) && linkedWeeks.includes(shiftDay(monday, 7)),
    "Limoges week navigation does not match the requested dates");
  const format = new Intl.DateTimeFormat("fr-FR", {
    weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
  });
  const output = { days: {}, adhan: {}, fridays: {} };
  const dates = new Map(Array.from({ length: 7 }, (_, index) => {
    const date = shiftDay(monday, index);
    return [format.format(new Date(date)), date];
  }));
  for (const row of rows) {
    const cells = $(row).children().toArray();
    const date = dates.get($(cells[0]).find("p").first().text().trim());
    requireValue(cells.length === (hasFriday ? 8 : 7) && date &&
      !Object.hasOwn(output.adhan, date), "Limoges weekday or calendar date mismatch");
    const start = (cell) => civilClock($(cell).find("span").first().text().trim());
    const adhan = { Sunrise: start(cells[2]) };
    const iqama = {};
    prayers.forEach((prayer, index) => {
      const cell = cells[[1, 3, 4, 5, 6][index]];
      adhan[prayer] = start(cell);
      const time = $(cell).find("span").eq(1).text().trim();
      if (time === "" || time === "Iqama -") return;
      const published = /^Iqama (\d{2}:\d{2})$/.exec(time);
      requireValue(published, "Unrecognised Limoges Iqama");
      if (prayer !== "Dhuhr" || weekday(date) !== 5) iqama[prayer] = civilClock(published[1]);
    });
    const friday = hasFriday ? $(cells[7]).text().trim() : "-";
    append(output, date, adhan, iqama, friday === "-" ? undefined : [{ kind: "service", time: civilClock(friday) }]);
  }
  return output;
}

function qubaa(html, output, month) {
  const $ = load(html);
  const script = $("script").toArray().map((node) => $(node).text()).filter((body) =>
    body.includes("const prayerRows =") && body.includes("const iqamahSchedule ="));
  requireValue(script.length === 1, "Missing or ambiguous Qubaa timetable");
  const monthRows = new RegExp('"' + month + '":\\s*`([^`]+)`').exec(script[0]);
  const iqamaBlock = /const iqamahSchedule =\s*(\[[^\]]+\]);/.exec(script[0]);
  const fridayTimes = [...script[0].matchAll(/const JUMUAH_([12]) = "([^"]+)";/g)];
  const publishedMonths = [...script[0].matchAll(/"(\d{4}-\d{2})":\s*`/g)].map((match) => match[1]);
  if (!monthRows && iqamaBlock && publishedMonths.length > 0 &&
    publishedMonths.every((published) => published < month)) {
    throw new PublisherPending("Qubaa has not published its mosque Iqama timetable for this month");
  }
  requireValue(monthRows && iqamaBlock && fridayTimes.map((entry) => entry[1]).join(",") === "1,2",
    "Missing Qubaa month, Iqama or Friday fields");
  const ranges = JSON.parse(iqamaBlock[1].replace(/(start|end|fajr|zuhr|asr|isha):/g, '"$1":'));
  const fridays = fridayTimes.map((entry) => ({ kind: "service", time: clock(entry[2], "Dhuhr") }));
  const [year, monthNumber] = month.split("-").map(Number);
  for (const row of monthRows[1].trim().split(/\r?\n/)) {
    const [day, fajr, sunrise, dhuhr, asr, maghrib, isha] = row.trim().split("|");
    const date = dayKey(year, monthNumber, Number(day));
    const current = ranges.filter(({ start, end }) => start <= date && end >= date);
    requireValue(current.length === 1, "Missing or overlapping Qubaa Iqama range");
    const range = current[0];
    append(output, date,
      { Fajr: clock(fajr, "Fajr"), Sunrise: clock(sunrise, "Sunrise"), Dhuhr: clock(dhuhr, "Dhuhr"),
        Asr: clock(asr, "Asr"), Maghrib: clock(maghrib, "Maghrib"), Isha: clock(isha, "Isha") },
      { Fajr: clock(range.fajr, "Fajr"), Dhuhr: clock(range.zuhr, "Dhuhr"),
        Asr: clock(range.asr, "Asr"), Isha: clock(range.isha, "Isha") },
      weekday(date) === 5 ? fridays : undefined);
  }
}

async function readWeeks(source, today, fetch) {
  const monday = shiftDay(today, -((weekday(today) + 6) % 7));
  const fetchWeek = async (date) => source.readWeek(await fetch(`${source.url}?from=${date}`), date);
  const current = await fetchWeek(monday);
  if (!Object.hasOwn(current.adhan, today)) {
    throw new PublisherPending("Limoges has not published a timetable for today");
  }
  try {
    const next = await fetchWeek(shiftDay(monday, 7));
    return { days: { ...current.days, ...next.days }, adhan: { ...current.adhan, ...next.adhan },
      fridays: { ...current.fridays, ...next.fridays } };
  } catch {
    return current;
  }
}

function verifyEdition(read, body, month) {
  const output = { days: {}, adhan: {}, fridays: {} };
  read(body, output, month);
  exactMonth({ days: output.adhan }, ...month.split("-").map(Number));
  return output;
}

function readEdition(source, body, month) {
  if (!source.fridayOnly) return verifyEdition(source.read, body, month);
  const output = { days: {}, adhan: {}, fridays: {} };
  source.read(body, output, month);
  requireValue(Object.keys(output.fridays).length >= 4, "Incomplete Friday edition");
  return output;
}

async function fetchEdition(source, month, fetch) {
  let body = await (source.download
    ? fetch(source.download(month), "text/csv")
    : fetch(source.url));
  if (source.downloadPdf) {
    const url = source.downloadPdf(body, month, source.url);
    body = await fetch(url, "application/pdf");
  }
  const edition = readEdition(source, body, month);
  if (source.readFriday) source.readFriday(await fetch(source.url), edition, month);
  return edition;
}

function replaceMonth(previous, edition, source, month, now) {
  const oldest = shiftDay(localDay(now, source.timeZone), -7);
  const replaced = (field, day) => {
    if (field === "fridays" && edition.partialFridays) return Object.hasOwn(edition.fridays, day);
    if (source.readWeek) return Object.hasOwn(edition.adhan, day);
    return day.startsWith(month + "-");
  };
  const sections = Object.fromEntries(["days", "adhan", "fridays"].map((field) => [field, {
    ...Object.fromEntries(Object.entries(previous?.[field] ?? {})
      .filter(([day]) => day >= oldest && !replaced(field, day))),
    ...Object.fromEntries(Object.entries(edition[field]).filter(([day]) => day >= oldest)),
  }]));
  const calendar = { sourceUrl: source.url, timeZone: source.timeZone, verifiedAt: previous?.verifiedAt, ...sections };
  return isDeepStrictEqual(previous, calendar) ? previous : { ...calendar, verifiedAt: now.toISOString() };
}

async function refreshInternational(book, now, zone, fetch = fetchSource) {
  validateBook(book, now, true);
  const next = { ...book };
  const results = await Promise.all(sources.filter((source) => !zone || source.timeZone === zone)
    .map(async (source) => {
      try {
        const today = localDay(now, source.timeZone);
        const month = today.slice(0, 7);
        const previous = book[source.id];
        const edition = source.readWeek ? await readWeeks(source, today, fetch) : await fetchEdition(source, month, fetch).catch(async (error) => {
          if (!source.readFallback) throw error;
          try {
            return await source.readFallback(fetch, month);
          } catch (fallbackError) {
            if (fallbackError.message !== "Incomplete monthly calendar" || !previous) throw fallbackError;
            try {
              exactMonth({ days: previous.adhan ?? {} }, ...month.split("-").map(Number));
            } catch {
              throw fallbackError;
            }
            return null;
          }
        });
        if (!edition) {
          return { id: source.id, month, status: "retained", reason: "The publisher returned a partial response. The verified monthly edition is still available." };
        }
        const calendar = replaceMonth(previous, edition, source, month, now);
        next[source.id] = calendar;
        return { id: source.id, month, status: isDeepStrictEqual(previous, calendar) ? "unchanged" : "updated" };
      } catch (error) {
        const status = error instanceof PublisherPending ? "awaiting-publication" : "exception";
        return { id: source.id, status, reason: error.message };
      }
    }));
  validateBook(next, now, true);
  return { next, results };
}

async function main() {
  const [target, zone] = process.argv.slice(2);
  if (!target || (zone && !sources.some((source) => source.timeZone === zone)))
    throw new Error("Usage: international.cjs <candidate path> [source time zone]");
  const book = JSON.parse(await readFile(FEED, "utf8"));
  const { next, results } = await refreshInternational(book, new Date(), zone);
  await writeFile("international-refresh-report.json", JSON.stringify(results, null, 2) + "\n");
  for (const { id, status, reason } of results) {
    const warning = reason?.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
    console.log(warning ? `::warning::${id} (${status}): ${warning}` : `${id}: ${status}`);
  }
  const failed = results.some(({ status }) => status === "exception");
  const publishable = results.some(({ status }) =>
    status === "updated" || status === "unchanged" || status === "retained");
  if (failed && !publishable) throw new Error("No international publisher could be verified");
  await writeFile(target + ".tmp", JSON.stringify(next, null, 2) + "\n");
  await rename(target + ".tmp", target);
}

module.exports = { readEdition, refreshInternational, sources };
if (require.main === module) main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
