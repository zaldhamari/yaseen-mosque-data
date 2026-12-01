import { assertDatedSchedules, parseJummahTimes } from "./scheduleSchema";
const TIME_RE = /^(0?[1-9]|1[0-2]):[0-5]\d\s(?:AM|PM)$/i;
const ALLOWED_PRAYERS = new Set(["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"]);

export interface DatasetValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateMosqueDataset(
  data: unknown,
  minimumCount: number
): DatasetValidationResult {
  const errors: string[] = [];
  if (!data || typeof data !== "object")
    return { valid: false, errors: ["dataset is not an object"] };
  const root = data as Record<string, unknown>;
  if (!Array.isArray(root.mosques)) return { valid: false, errors: ["mosques is not an array"] };
  if (root.mosques.length < minimumCount)
    errors.push(`suspicious shrinkage: ${root.mosques.length} < ${minimumCount}`);
  if (
    typeof root.scrapedAt !== "string" ||
    !Number.isFinite(Date.parse(root.scrapedAt)) ||
    Date.parse(root.scrapedAt) > Date.now()
  )
    errors.push("invalid scrapedAt");

  if (root.schemaVersion !== undefined && root.schemaVersion !== 2)
    errors.push("unsupported schemaVersion");
  if (
    root.datasetVersion !== undefined &&
    (typeof root.datasetVersion !== "string" || !root.datasetVersion.trim())
  )
    errors.push("invalid datasetVersion");
  if (root.totalMosques !== undefined && root.totalMosques !== root.mosques.length)
    errors.push("totalMosques mismatch");
  if (root.sourceStatus !== undefined) {
    if (
      !root.sourceStatus ||
      typeof root.sourceStatus !== "object" ||
      Array.isArray(root.sourceStatus)
    )
      errors.push("invalid sourceStatus");
    else
      for (const status of Object.values(root.sourceStatus)) {
        if (
          !status ||
          typeof status !== "object" ||
          typeof status.status !== "string" ||
          (status.lastSuccessAt !== null &&
            (typeof status.lastSuccessAt !== "string" ||
              !Number.isFinite(Date.parse(status.lastSuccessAt)) ||
              Date.parse(status.lastSuccessAt) > Date.now()))
        )
          errors.push("invalid source success metadata");
      }
  }

  const ids = new Set<string>();
  const identities = new Set<string>();
  root.mosques.forEach((raw, index) => {
    if (!raw || typeof raw !== "object") {
      errors.push(`mosques[${index}] is not an object`);
      return;
    }
    const mosque = raw as Record<string, unknown>;
    const id = typeof mosque.id === "string" ? mosque.id.trim() : "";
    const name = typeof mosque.name === "string" ? mosque.name.trim() : "";
    const address = typeof mosque.address === "string" ? mosque.address.trim() : "";
    const source = typeof mosque.source === "string" ? mosque.source.trim() : "";
    if (!id) errors.push(`mosques[${index}] missing id`);
    else if (ids.has(id)) errors.push(`duplicate id: ${id}`);
    else ids.add(id);
    if (!name || !address || !source) errors.push(`mosques[${index}] missing identity/source`);
    const identity = `${name.toLocaleLowerCase()}|${address.toLocaleLowerCase()}`;
    if (name && address && identities.has(identity))
      errors.push(`duplicate identity: ${id || index}`);
    identities.add(identity);

    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(id))
      errors.push(`mosques[${index}] invalid canonical id`);
    if (
      ![
        "awqat",
        "mac",
        "icna",
        "bcma",
        "openstreetmap",
        "osm",
        "manual_verified",
        "hardcoded",
        "bc_hardcoded",
        "islamicfinder",
      ].includes(source)
    )
      errors.push(`mosques[${index}] unknown source`);
    if (
      mosque.iqamaScrapedAt !== undefined &&
      (typeof mosque.iqamaScrapedAt !== "number" ||
        !Number.isFinite(mosque.iqamaScrapedAt) ||
        mosque.iqamaScrapedAt <= 0 ||
        mosque.iqamaScrapedAt > Date.now())
    )
      errors.push(`mosques[${index}] invalid Iqama timestamp`);
    if (mosque.schedules !== undefined) {
      try {
        assertDatedSchedules(mosque.schedules);
      } catch {
        errors.push(`mosques[${index}] invalid dated schedules`);
      }
    }
    if (
      mosque.jummahTimes !== undefined &&
      (!Array.isArray(mosque.jummahTimes) ||
        parseJummahTimes(mosque.jummahTimes).length !== mosque.jummahTimes.length)
    )
      errors.push(`mosques[${index}] invalid Jummah times`);
    for (const field of ["city", "province", "organization", "phone", "jummah"])
      if (
        mosque[field] !== undefined &&
        mosque[field] !== null &&
        typeof mosque[field] !== "string"
      )
        errors.push(`mosques[${index}] invalid ${field}`);
    if (
      mosque.coordinatesApproximate !== undefined &&
      typeof mosque.coordinatesApproximate !== "boolean"
    )
      errors.push(`mosques[${index}] invalid coordinate accuracy`);
    const coords = mosque.coordinates as Record<string, unknown> | null;
    if (coords !== null && coords !== undefined) {
      const lat = typeof coords === "object" ? coords.latitude : undefined;
      const lon = typeof coords === "object" ? coords.longitude : undefined;
      if (
        typeof lat !== "number" ||
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90 ||
        typeof lon !== "number" ||
        !Number.isFinite(lon) ||
        lon < -180 ||
        lon > 180
      ) {
        errors.push(`mosques[${index}] invalid coordinates`);
      }
    }
    if (mosque.website !== null && mosque.website !== undefined) {
      try {
        const url = new URL(String(mosque.website));
        if (url.protocol !== "https:") errors.push(`mosques[${index}] website is not HTTPS`);
      } catch {
        errors.push(`mosques[${index}] invalid website`);
      }
    }
    if (!Array.isArray(mosque.prayerTimes))
      errors.push(`mosques[${index}] prayerTimes is not an array`);
    else {
      const prayers = new Set<string>();
      for (const row of mosque.prayerTimes as Record<string, unknown>[]) {
        if (!row || typeof row !== "object") {
          errors.push(`mosques[${index}] invalid prayer row`);
          continue;
        }
        if (!ALLOWED_PRAYERS.has(String(row.salat)) || prayers.has(String(row.salat)))
          errors.push(`mosques[${index}] invalid/duplicate prayer row`);
        prayers.add(String(row.salat));
        for (const field of ["adhan", "iqamah"] as const) {
          const value = row[field];
          if (value !== null && (typeof value !== "string" || !TIME_RE.test(value.trim())))
            errors.push(`mosques[${index}] invalid ${field}`);
        }
      }
    }
  });
  return { valid: errors.length === 0, errors: errors.slice(0, 50) };
}
