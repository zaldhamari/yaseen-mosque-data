const { load } = require("cheerio");

const PRAYERS = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"];
const CONGREGATIONS = PRAYERS.filter((name) => name !== "Sunrise");
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CLOCK = /^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/i;
const SHORT_CLOCK = /^(0?[1-9]|1[0-2]):([0-5]\d)$/;
const read = ($, el) => $(el).text().replace(/\s+/g, " ").trim();
const cells = ($, row) => $(row).children("th, td").toArray();
const weekday = (key) => new Date(key + "T12:00:00Z").getUTCDay();
const nextFriday = (key) => shiftDay(key, (5 - weekday(key) + 7) % 7);

function requireValue(value, reason) {
  if (!value) throw new Error(reason);
  return value;
}

function dayKey(year, month, day) {
  const key = [
    year,
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
  requireValue(validDate(key), "Invalid published date");
  return key;
}

function validDate(key) {
  const date = new Date(key + "T12:00:00Z");
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(key) &&
    Number.isFinite(+date) &&
    date.toISOString().slice(0, 10) === key
  );
}

function localDay(now, zone) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const fields = Object.fromEntries(
    format.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return dayKey(fields.year, fields.month, fields.day);
}

function shiftDay(key, days) {
  const date = new Date(key + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function clock(value, prayer) {
  if (value === "" || value === "—" || value === "-") return null;
  const direct = CLOCK.exec(value);
  if (direct)
    return `${Number(direct[1])}:${direct[2]} ${direct[3].toUpperCase()}`;
  const short = requireValue(
    SHORT_CLOCK.exec(value),
    "Unknown published time format",
  );
  const hour = Number(short[1]);
  const morning =
    prayer === "Fajr" ||
    prayer === "Sunrise" ||
    (prayer === "Dhuhr" && hour >= 10 && hour < 12);
  return `${hour}:${short[2]} ${morning ? "AM" : "PM"}`;
}

function minutes(value) {
  const [, hour, minute, half] = requireValue(
    CLOCK.exec(value),
    "Invalid clock",
  );
  return (
    ((Number(hour) % 12) + (half.toUpperCase() === "PM" ? 12 : 0)) * 60 +
    Number(minute)
  );
}

function after(value, offset) {
  const minute = minutes(value) + offset;
  requireValue(minute < 24 * 60, "Published offset crosses midnight");
  const hour = Math.floor(minute / 60);
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function pairedDay(starts, iqamas) {
  const adhan = {},
    days = {};
  for (const name of PRAYERS) {
    if (starts[name]) adhan[name] = starts[name];
    if (iqamas[name] && name !== "Sunrise") {
      requireValue(
        !adhan[name] || minutes(iqamas[name]) >= minutes(adhan[name]),
        `${name} Iqama precedes Adhan`,
      );
      days[name] = iqamas[name];
    }
  }
  const values = Object.values(adhan).map(minutes);
  requireValue(
    values.every((value, index) => index === 0 || value >= values[index - 1]),
    "Invalid daily prayer order",
  );
  return { adhan, days };
}

function publishedFriday(time, kind, iqama) {
  requireValue(
    time && (!iqama || minutes(iqama) >= minutes(time)),
    "Invalid Friday service",
  );
  return { time, kind, ...(iqama ? { iqama } : {}) };
}

function append(output, date, adhan, iqama, friday) {
  requireValue(
    validDate(date) && !(date in output.days),
    "Duplicate or invalid date",
  );
  const day = pairedDay(adhan, iqama);
  requireValue(Object.keys(day.days).length > 0, "Missing daily Iqama");
  if (friday) {
    requireValue(weekday(date) === 5, "Jumu’ah row on a non-Friday");
    output.fridays[date] = friday;
    delete day.days.Dhuhr;
  }
  output.adhan[date] = day.adhan;
  output.days[date] = day.days;
}

function readMonth(caption) {
  const match = requireValue(
    new RegExp(`^(${MONTHS.join("|")}) (\\d{4})\\b`).exec(caption),
    "Missing month and year",
  );
  return [Number(match[2]), MONTHS.indexOf(match[1]) + 1];
}

function exactMonth(output, year, month) {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  requireValue(
    Array.from({ length: count }, (_, index) =>
      dayKey(year, month, index + 1),
    ).every((date) => date in output.days),
    "Incomplete monthly calendar",
  );
}

function isCancelled(value) {
  return /^(?:Jumu[’']ah\s+)?Cancel(?:l)?ed$/i.test(value);
}

function houghton($, output, today) {
  const table = requireValue(
    $("table")
      .toArray()
      .find((el) =>
        /Adhan and iqamah.*Houghton MI/i.test(read($, $(el).find("caption"))),
      ),
    "Missing Houghton monthly schedule",
  );
  const [year, month] = readMonth(read($, $(table).find("caption")));
  for (const row of $(table).find("tr").toArray().slice(1)) {
    const c = cells($, row).map((el) => read($, el));
    const label = requireValue(
      /(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\d{1,2})\b/.exec(c[0]),
      "Invalid Houghton label",
    );
    const date = dayKey(year, month, label[2]);
    requireValue(
      WEEKDAYS[weekday(date)] === label[1] && c.length === 6,
      "Houghton date or columns changed",
    );
    const a = {},
      i = {};
    let friday;
    for (const [index, prayer] of CONGREGATIONS.entries()) {
      const value = c[index + 1];
      if (prayer === "Dhuhr" && weekday(date) === 5) {
        if (isCancelled(value)) {
          friday = [];
          continue;
        }
        const m = requireValue(
          /^Jumu[’']ah khutbah (\d{1,2}:\d\d)\s*, iqamah (\d{1,2}:\d\d)$/i.exec(
            value,
          ),
          "Missing Houghton Friday status",
        );
        friday = [
          publishedFriday(clock(m[1], prayer), "khutbah", clock(m[2], prayer)),
        ];
      } else {
        const m = requireValue(
          /^Adhan (\d{1,2}:\d\d)\s*, iqamah (\d{1,2}:\d\d)$/i.exec(value),
          "Houghton timing columns changed",
        );
        a[prayer] = clock(m[1], prayer);
        i[prayer] = clock(m[2], prayer);
      }
    }
    append(output, date, a, i, friday);
  }
  exactMonth(output, year, month);
  const daily = $("table")
    .filter((_, el) =>
      read($, $(el).find("caption")).startsWith("Prayer times ·"),
    )
    .first();
  const [y, m, d] = today.split("-").map(Number);
  if (read($, daily.find("caption")).includes(`${MONTHS[m - 1]} ${d}, ${y}`)) {
    const sunrise = daily
      .find("tr")
      .toArray()
      .map((row) => cells($, row).map((el) => read($, el)))
      .find(([name]) => name === "Sunrise");
    if (sunrise && output.adhan[today])
      output.adhan[today].Sunrise = clock(sunrise[1], "Sunrise");
  }
}

function newfoundland($, output) {
  const table = requireValue(
    $("table")
      .toArray()
      .find((el) =>
        /12-hour clock: Fajr/i.test(read($, $(el).find("caption"))),
      ),
    "Missing Newfoundland monthly schedule",
  );
  const [year, month] = readMonth(read($, $(table).find("caption")));
  for (const row of $(table).find("tr").toArray().slice(2)) {
    const c = cells($, row).map((el) => read($, el));
    const label = requireValue(
      /^(\d{1,2}) (Sun|Mon|Tue|Wed|Thu|Fri|Sat)/.exec(c[0]),
      "Invalid Newfoundland label",
    );
    const date = dayKey(year, month, label[1]);
    requireValue(
      WEEKDAYS[weekday(date)] === label[2] && c.length === 12,
      "Newfoundland date or columns changed",
    );
    const a = {},
      i = {};
    let friday;
    for (const [index, prayer] of CONGREGATIONS.entries()) {
      const left = c[2 + index * 2],
        right = c[3 + index * 2];
      if (prayer === "Dhuhr" && weekday(date) === 5) {
        if (isCancelled(right)) {
          friday = [];
          continue;
        }
        const start = requireValue(
          /^Jumu[’']ah Adhan (\d{1,2}:\d\d)$/i.exec(left),
          "Missing Newfoundland Friday Adhan",
        )[1];
        const iqama = requireValue(
          /^Jumu[’']ah Iqamah (\d{1,2}:\d\d)$/i.exec(right),
          "Missing Newfoundland Friday Iqama",
        )[1];
        friday = [
          publishedFriday(
            clock(start, prayer),
            "service",
            clock(iqama, prayer),
          ),
        ];
      } else {
        const start = requireValue(
          /^Adhan (\d{1,2}:\d\d)$/i.exec(left),
          "Newfoundland Adhan column changed",
        );
        const iqama = requireValue(
          /^Iqamah (\d{1,2}:\d\d)(?: \(new iqamah time\))?$/i.exec(right),
          "Newfoundland Iqama column changed",
        );
        a[prayer] = clock(start[1], prayer);
        i[prayer] = clock(iqama[1], prayer);
      }
    }
    append(output, date, a, i, friday);
  }
  exactMonth(output, year, month);
}

function pape($, output, today, body) {
  const first = requireValue(
    /"serverToday":"(\d{4}-\d{2}-\d{2})"/.exec(body.replace(/\\"/g, '"')),
    "Missing Toronto calendar date",
  )[1];
  requireValue(
    validDate(first) && first >= shiftDay(today, -1) && first <= today,
    "Toronto calendar date is stale",
  );
  const rows = $("table").first().find("tr").toArray();
  requireValue(rows.length >= 8, "Incomplete Toronto calendar");
  for (const [index, row] of rows.slice(1).entries()) {
    const date = shiftDay(first, index);
    const [, month, day] = date.split("-").map(Number);
    const c = cells($, row);
    requireValue(
      c.length === 7 &&
        read($, $(c[0]).find("span").first()) ===
          `${MONTHS[month - 1].slice(0, 3)} ${day}`,
      "Toronto date or columns changed",
    );
    const a = {},
      i = {};
    let friday;
    for (const [offset, prayer] of PRAYERS.entries()) {
      const [top, bottom] = $(c[offset + 1])
        .children("span")
        .toArray()
        .map((el) => read($, el));
      if (prayer === "Dhuhr" && weekday(date) === 5) {
        if (isCancelled(bottom)) {
          friday = [];
          continue;
        }
        requireValue(
          /^Jumu[’']ah$/i.test(bottom),
          "Missing Toronto Friday status",
        );
        friday = [publishedFriday(clock(top, prayer), "service")];
      } else {
        a[prayer] = clock(top, prayer);
        i[prayer] = clock(bottom, prayer);
      }
    }
    append(output, date, a, i, friday);
  }
}

function flowerMound($, output, today) {
  const [year, month] = today.split("-").map(Number);
  const table = requireValue(
    $("table")
      .toArray()
      .find(
        (el) =>
          read($, $(el).find("caption")) === `${MONTHS[month - 1]} ${year}`,
      ),
    "Missing Flower Mound calendar for current month",
  );
  for (const row of $(table).find("tr").toArray().slice(1)) {
    const c = cells($, row).map((el) => read($, el));
    const label = requireValue(
      /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\d{1,2})$/.exec(c[0]),
      "Invalid Flower Mound label",
    );
    const date = dayKey(year, month, label[2]);
    requireValue(
      WEEKDAYS[weekday(date)] === label[1] && c.length === 7,
      "Flower Mound date or columns changed",
    );
    const a = {},
      i = {};
    for (const [offset, prayer] of PRAYERS.entries()) {
      const values = c[offset + 1].match(/\d{1,2}:\d\d [AP]M/g) ?? [];
      requireValue(
        values.length === (prayer === "Sunrise" ? 1 : 2),
        "Invalid Flower Mound times",
      );
      a[prayer] = clock(values[0], prayer);
      if (
        prayer !== "Sunrise" &&
        !(prayer === "Dhuhr" && [0, 5].includes(weekday(date)))
      ) {
        i[prayer] = clock(values[1], prayer);
      }
    }
    append(output, date, a, i);
  }
  exactMonth(output, year, month);
}

function weeklyWidget($, output) {
  for (const table of $("table").toArray()) {
    const rows = $(table).find("tr").toArray();
    const label = new RegExp(
      `^(${WEEKDAYS.join("|")})\\w*, (${MONTHS.map((m) => m.slice(0, 3)).join("|")}) (\\d{1,2}), (\\d{4})`,
    ).exec(read($, rows[1]));
    if (!label) continue;
    const [, day, month, number, year] = label;
    const date = dayKey(
      year,
      MONTHS.findIndex((m) => m.startsWith(month)) + 1,
      number,
    );
    requireValue(
      WEEKDAYS[weekday(date)] === day &&
        /STARTS\s*IQAMAH/.test(read($, rows[2])),
      "Weekly widget labels changed",
    );
    const a = {},
      i = {};
    for (const row of rows.slice(3)) {
      const [name, adhan, iqama = ""] = cells($, row)
        .map((el) => read($, el))
        .filter(Boolean);
      if (!PRAYERS.includes(name)) continue;
      a[name] = clock(adhan, name);
      if (name !== "Dhuhr" || day !== "Fri") i[name] = clock(iqama, name);
    }
    requireValue(
      Object.keys(a).length === 6 &&
        Object.values(i).filter(Boolean).length >= 4,
      "Weekly widget timings incomplete",
    );
    append(output, date, a, i);
  }
}

function atlanta($, output) {
  const indexStarts = [1, 3, 4, 6, 8, 9];
  for (const row of $("table tr").toArray()) {
    const c = cells($, row).map((el) => read($, el));
    const label = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(c[0]);
    if (!label) continue;
    const date = dayKey(label[3], label[1], label[2]);
    requireValue(c.length === 11, "Atlanta columns changed");
    const a = {},
      i = {};
    for (const [offset, name] of PRAYERS.entries()) {
      a[name] = clock(c[indexStarts[offset]], name);
      if (
        ["Fajr", "Asr", "Isha"].includes(name) ||
        (name === "Dhuhr" && weekday(date) !== 5)
      ) {
        i[name] = clock(c[indexStarts[offset] + 1], name);
      }
    }
    append(output, date, a, i);
  }
}

function manhattan($, output, today) {
  const page = read($, "body");
  const [year, month, day] = today.split("-").map(Number);
  requireValue(
    page.includes(
      `${day}${day === 1 || day === 21 || day === 31 ? "st" : day === 2 || day === 22 ? "nd" : day === 3 || day === 23 ? "rd" : "th"} ${MONTHS[month - 1]}, ${year}`,
    ),
    "Manhattan table is stale",
  );
  const table = requireValue(
    $("table")
      .toArray()
      .find((el) => /Salat\s*Time/.test(read($, el))),
    "Manhattan timetable missing",
  );
  const a = {},
    i = {};
  for (const row of $(table).find("tr").toArray()) {
    const [label, value] = cells($, row).map((el) => read($, el));
    const name = { Zuhr: "Dhuhr", Magrib: "Maghrib" }[label] ?? label;
    if (PRAYERS.includes(name)) a[name] = clock(value, name);
  }
  requireValue(Object.keys(a).length === 6, "Manhattan Adhan rows incomplete");
  for (const [name, label] of Object.entries({
    Fajr: "Fajr",
    Asr: "Asr",
    Maghrib: "Magrib",
    Isha: "Isha",
  })) {
    const match = requireValue(
      new RegExp(`${label}: (\\d{1,2}) minutes? after Adhan`, "i").exec(page),
      "Manhattan Iqama offset missing",
    );
    i[name] = after(a[name], Number(match[1]));
  }
  const dailyNoon = /Duhr: (\d{1,2}:\d\d\s*[AP]M) all year-round/i.exec(page);
  if (dailyNoon && weekday(today) !== 5) i.Dhuhr = clock(dailyNoon[1], "Dhuhr");
  append(output, today, a, i);

  const key = shiftDay(today, (5 - weekday(today) + 7) % 7);
  const friday = requireValue(
    /Khutbah: (\d{1,2}:\d\d\s*[AP]M) all year-round\s*[-–]\s*Iqamah (\d{1,2}:\d\d\s*[AP]M)/i.exec(
      page,
    ),
    "Manhattan Friday schedule missing",
  );
  output.fridays[key] = [
    publishedFriday(
      clock(friday[1], "Dhuhr"),
      "khutbah",
      clock(friday[2], "Dhuhr"),
    ),
  ];
}

function flowerMoundFriday(body, source, now) {
  const $ = load(body);
  const today = localDay(now, source.timeZone);
  const date = shiftDay(today, (5 - weekday(today) + 7) % 7);
  const notice = requireValue(
    /Two services from (\w+) (\d{1,2}), (\d{4})/.exec(read($, ".if-small")),
    "Flower Mound Friday effective date missing",
  );
  requireValue(
    date >= dayKey(notice[3], MONTHS.indexOf(notice[1]) + 1, notice[2]),
    "Flower Mound Friday schedule is not effective yet",
  );
  const sessions = $(".if-service")
    .toArray()
    .map((row) => {
      const time = clock(read($, $(row).find("strong")), "Dhuhr");
      const iqama = requireValue(
        /Adhan · Iqamah (\d{1,2}:\d\d [AP]M)/.exec(read($, row)),
        "Flower Mound Friday Iqama missing",
      );
      return publishedFriday(time, "service", clock(iqama[1], "Dhuhr"));
    });
  requireValue(
    sessions.length === 2 &&
      minutes(sessions[0].time) < minutes(sessions[1].time),
    "Flower Mound Friday sessions changed format",
  );
  return { [date]: sessions };
}

function richmond($, output, today) {
  requireValue(
    /12300 Blundell Rd/i.test(read($, "body")),
    "Richmond venue address missing",
  );
  const tables = $("table").toArray();
  const daily = requireValue(
    tables.find((el) => /SALAT\s*STARTS\s*IQAMA/.test(read($, el))),
    "Richmond daily timetable missing",
  );
  const [year, month, day] = today.split("-").map(Number);
  const rows = $(daily).find("tr").toArray();
  requireValue(
    read($, rows[0]).endsWith(`${MONTHS[month - 1]} ${day}, ${year}`),
    "Richmond timetable is stale",
  );
  const time = (value, name) =>
    clock(value.replace(/^(\d{1,2}:\d\d):00\b/, "$1"), name);
  const a = {},
    i = {};
  for (const row of rows.slice(2)) {
    const [label, start, iqama = ""] = cells($, row).map((el) => read($, el));
    const name = { Dhur: "Dhuhr", Magreb: "Maghrib" }[label] ?? label;
    if (!PRAYERS.includes(name)) continue;
    a[name] = time(start, name);
    if (name !== "Dhuhr" || weekday(today) !== 5) i[name] = time(iqama, name);
  }
  requireValue(
    Object.keys(a).length === 6,
    "Richmond daily timings incomplete",
  );
  append(output, today, a, i);
  const friday = requireValue(
    tables.find((el) =>
      /Jummah Times\s*First Khutba/.test(read($, $(el).find("tr").first())),
    ),
    "Richmond Friday timetable missing",
  );
  const [label, ...values] = cells($, $(friday).find("tr").eq(1)).map((el) =>
    read($, el),
  );
  const date = nextFriday(today);
  if (isCancelled(label)) {
    output.fridays[date] = [];
    return;
  }
  requireValue(
    label === "Starts" && values.some(Boolean),
    "Richmond Friday time labels changed",
  );
  output.fridays[date] = values
    .filter(Boolean)
    .map((value) => publishedFriday(time(value, "Dhuhr"), "khutbah"));
}

function omar($, output, today) {
  requireValue(
    /Daily Prayer Times\s*\|\s*Masjid Omar Al-Farooq/i.test(read($, "title")),
    "Omar publisher identity changed",
  );
  const script = $("script")
    .toArray()
    .map((el) => $(el).html() ?? "")
    .find((value) => value.includes("const prayerTimesDataJson"));
  const match = requireValue(
    /\bconst prayerTimesDataJson\s*=\s*("(?:\\.|[^"\\])*")\s*;/.exec(
      script ?? "",
    ),
    "Omar dated timetable missing",
  );
  const entries = JSON.parse(JSON.parse(match[1]));
  const trimSeconds = (value) =>
    value?.replace(/^(\d{1,2}:\d{2}):00\b/, "$1") ?? "";
  for (const [date, prayers] of Object.entries(entries)) {
    requireValue(validDate(date), "Invalid Omar timetable date");
    if (date < shiftDay(today, -7)) continue;
    const adhan = {},
      iqama = {};
    for (const name of PRAYERS) {
      const prayer = prayers[name.toLowerCase()];
      adhan[name] = requireValue(
        clock(trimSeconds(prayer?.start), name),
        "Missing Omar Adhan",
      );
      if (name === "Sunrise" || (weekday(date) === 5 && name === "Dhuhr"))
        continue;
      iqama[name] = requireValue(
        clock(trimSeconds(prayer?.iqamah), name),
        "Missing Omar Iqama",
      );
    }
    append(output, date, adhan, iqama);
  }
}

function brentwood($, output, today) {
  requireValue(
    /3989 Henning Drive/i.test(read($, "footer")),
    "Brentwood venue address missing",
  );
  const [year, month, day] = today.split("-").map(Number);
  requireValue(
    read($, ".salah-board__date").includes(
      `${MONTHS[month - 1]} ${day}, ${year}`,
    ),
    "Brentwood timetable is stale",
  );
  const table = $("table.salah-table");
  const labels = cells($, table.find("thead tr").first())
    .slice(1)
    .map((el) => read($, el).replace(/^Zuhr$/, "Dhuhr"));
  requireValue(
    labels.join("|") === PRAYERS.join("|"),
    "Brentwood prayer columns changed",
  );
  const rows = table.find("tbody tr").toArray();
  requireValue(
    rows.length >= 2 && rows.length <= 8,
    "Brentwood daily range missing",
  );
  for (const [index, row] of rows.entries()) {
    const date = shiftDay(today, index);
    const [, dateMonth, dateDay] = date.split("-").map(Number);
    const [heading, ...times] = cells($, row);
    requireValue(
      read($, $(heading).find("b")).slice(0, 3) === WEEKDAYS[weekday(date)] &&
        read($, $(heading).find("span")) ===
          `${MONTHS[dateMonth - 1]} ${dateDay}` &&
        times.length === PRAYERS.length,
      "Brentwood dates or columns changed",
    );
    const adhan = {},
      iqama = {};
    for (const [column, name] of PRAYERS.entries()) {
      const cell = $(times[column]);
      adhan[name] = requireValue(
        clock(read($, cell.find(".salah-table__adhan")), name),
        "Missing Brentwood Adhan",
      );
      if (name === "Sunrise" || (weekday(date) === 5 && name === "Dhuhr"))
        continue;
      iqama[name] = requireValue(
        clock(read($, cell.find(".salah-table__iqamah")), name),
        "Missing Brentwood Iqama",
      );
    }
    append(output, date, adhan, iqama);
  }
}

function twoFridayServices($, output, today, venue, labels) {
  requireValue(
    venue.test(read($, "body")),
    "Friday venue could not be confirmed",
  );
  const paragraphs = $("p")
    .toArray()
    .map((el) => read($, el));
  const times = labels.map((label) => {
    const matches = paragraphs.map((text) => label.exec(text)).filter(Boolean);
    requireValue(
      matches.length === 1,
      "Friday service time missing or ambiguous",
    );
    return clock(matches[0][1], "Dhuhr");
  });
  requireValue(
    times[0] && times[1] && minutes(times[0]) < minutes(times[1]),
    "Invalid Friday service order",
  );
  output.fridays[nextFriday(today)] = times.map((time) =>
    publishedFriday(time, "service"),
  );
}

function alJamiaFriday($, output, today) {
  twoFridayServices(
    $,
    output,
    today,
    /655 W\. 8th Avenue.*Juma Salah every Friday|Juma Salah every Friday.*655 W\. 8th Avenue/i,
    [
      /^First Juma Prayer\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)$/i,
      /^Second Juma Prayer\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)$/i,
    ],
  );
}

function ubcFriday($, output, today) {
  twoFridayServices($, output, today, /Marine Drive Residence Ballroom/i, [
    /^Main Jumu[’']ah:\s*(\d{1,2}:\d{2}\s*[AP]M)$/i,
    /^Secondary Jumu[’']ah:\s*(\d{1,2}:\d{2}\s*[AP]M)$/i,
  ]);
}

const adapters = {
  richmond,
  omar,
  brentwood,
  alJamiaFriday,
  ubcFriday,
  houghton,
  newfoundland,
  pape,
  flowerMound,
  weeklyWidget,
  atlanta,
  manhattan,
};

function parseSource(body, source, now) {
  const today = localDay(now, source.timeZone);
  const output = { days: {}, adhan: {}, fridays: {} };
  const adapter = requireValue(adapters[source.adapter], "Unknown adapter");
  adapter(load(body), output, today, body);
  requireValue(
    source.fridayOnly
      ? Object.hasOwn(output.fridays, nextFriday(today))
      : output.days[today] || output.days[shiftDay(today, 1)],
    "Publisher has no current calendar",
  );
  return output;
}

module.exports = {
  CLOCK,
  append,
  clock,
  dayKey,
  exactMonth,
  pairedDay,
  readMonth,
  flowerMoundFriday,
  localDay,
  minutes,
  parseSource,
  shiftDay,
  validDate,
  weekday,
};
