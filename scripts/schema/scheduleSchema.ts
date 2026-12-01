export type DataTrust =
  | "LIVE"
  | "FRESH CACHE"
  | "STALE CACHE"
  | "BUNDLED FALLBACK"
  | "MANUAL"
  | "HARDCODED REFERENCE"
  | "UNAVAILABLE"
  | "UNKNOWN";
export interface DatedSchedule {
  kind: "temporary" | "ramadan";
  validFrom: string;
  validTo: string;
  sourceUrl: string;
  verifiedAt: string;
  rows: { salat: string; iqamah: string | null }[];
  jummahTimes: string[];
}
export const CLOCK_TIME = /^(0?[1-9]|1[0-2]):[0-5]\d\s*(AM|PM)$/i;
export function validDateKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function validPrayerRows(
  value: unknown
): value is { salat: string; iqamah: string | null }[] {
  if (!Array.isArray(value) || value.length > 6) return false;
  const names = new Set<string>();
  return value.every((row) => {
    if (
      !row ||
      typeof row !== "object" ||
      !["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"].includes(row.salat) ||
      names.has(row.salat)
    )
      return false;
    names.add(row.salat);
    return (
      (row.iqamah === null || (typeof row.iqamah === "string" && CLOCK_TIME.test(row.iqamah))) &&
      (row.adhan === undefined || (typeof row.adhan === "string" && CLOCK_TIME.test(row.adhan))) &&
      (row.adhanSource === undefined ||
        row.adhanSource === "awqat" ||
        row.adhanSource === "mosque-website")
    );
  });
}
export function parseJummahTimes(value: unknown): string[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? (value.match(/\b(?:0?[1-9]|1[0-2]):[0-5]\d\s*(?:AM|PM)\b/gi) ?? [])
      : [];
  return [
    ...new Set(
      values
        .filter((x): x is string => typeof x === "string" && CLOCK_TIME.test(x))
        .map((x) =>
          x
            .trim()
            .toUpperCase()
            .replace(/\s*(AM|PM)$/, " $1")
        )
    ),
  ];
}
export function assertDatedSchedules(value: unknown): asserts value is DatedSchedule[] {
  if (!Array.isArray(value)) throw new Error("Schedules must be an array");
  const ordered = [...value].sort((a, b) =>
    String(a?.validFrom).localeCompare(String(b?.validFrom))
  );
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i];
    if (
      !s ||
      !["temporary", "ramadan"].includes(s.kind) ||
      !validDateKey(s.validFrom) ||
      !validDateKey(s.validTo) ||
      s.validFrom > s.validTo ||
      !validPrayerRows(s.rows) ||
      !s.rows.some((r: { iqamah: string | null }) => r.iqamah) ||
      !Array.isArray(s.jummahTimes) ||
      parseJummahTimes(s.jummahTimes).length !== s.jummahTimes.length ||
      typeof s.sourceUrl !== "string" ||
      !s.sourceUrl.startsWith("https://") ||
      !Number.isFinite(Date.parse(s.verifiedAt)) ||
      Date.parse(s.verifiedAt) > Date.now() ||
      (i > 0 && ordered[i - 1].validTo >= s.validFrom)
    )
      throw new Error("Invalid or overlapping dated schedule");
  }
}
export function activeDatedSchedule(
  schedules: unknown,
  dateKey: string
): DatedSchedule | undefined {
  assertDatedSchedules(schedules);
  return schedules.find((s) => s.validFrom <= dateKey && dateKey <= s.validTo);
}
