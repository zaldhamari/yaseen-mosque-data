/**
 * Shared types, utilities, and Shia-mosque filter used by all scrapers.
 */

export interface PrayerRow {
  salat: string;
  adhan: string;
  iqamah: string | null;
}

export interface CanadaMosque {
  id: string;
  name: string;
  province: string;
  city: string;
  address: string;
  coordinates: { latitude: number; longitude: number } | null;
  organization: string | null;
  website: string | null;
  phone: string | null;
  prayerTimes: PrayerRow[];
  jummah: string | null;
  source: string;
}

/** Normalize source rows at the publication boundary without inventing Iqama. */
export function normalizePublishableMosque<T extends CanadaMosque>(
  mosque: T,
): T {
  return {
    ...mosque,
    address:
      mosque.address.trim() ||
      [mosque.city, mosque.province, "Canada"].filter(Boolean).join(", "),
    // The app only performs timetable network requests over TLS.
    website: mosque.website?.startsWith("https://") ? mosque.website : null,
  };
}

// ── Shia mosque filter ───────────────────────────────────────────────────────
// Keywords that strongly indicate a Shia or non-Sunni mosque.
const SHIA_KEYWORDS: RegExp[] = [
  /\bshi['']?a\b/i,
  /\bshiite\b/i,
  /\bshiah\b/i,
  /\bhussain(i(ya|yya|yyah)?|iyah)?\b/i,
  /\bhussein(i(ya|yya|yyah)?)?\b/i,
  /\bimami\b/i,
  /\bithna[\s-]?ashari\b/i,
  /\bja['']?f{1,2}ari\b/i,
  /\bkhoja\b/i,
  /\bismaili?\b/i,
  /\bbohra\b/i,
  /\bdawoodi\b/i,
  /\bmehfil\b/i,
  /\bfatimi(ya)?\b/i,
  /\bzainab(i(ya)?)?\b/i,
];

export function isShiaMosque(name: string): boolean {
  return SHIA_KEYWORDS.some((re) => re.test(name));
}

// ── Nominatim geocoding ─────────────────────────────────────────────────────
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const UA =
  "YaseenPrayerApp/2.0 (canada-scraper; contact: zaki.alli2612@gmail.com)";

export async function geocode(
  address: string,
): Promise<{ latitude: number; longitude: number } | null> {
  if (!address) return null;
  try {
    const params = new URLSearchParams({
      q: address,
      format: "json",
      limit: "1",
    });
    const res = await fetchWithPolicy(`${NOMINATIM}?${params}`, {
      headers: { "User-Agent": UA },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { lat: string; lon: string }[];
    if (!data.length) return null;
    const latitude = Number(data[0].lat),
      longitude = Number(data[0].lon);
    return Number.isFinite(latitude) &&
      Math.abs(latitude) <= 90 &&
      Number.isFinite(longitude) &&
      Math.abs(longitude) <= 180
      ? { latitude, longitude }
      : null;
  } catch {
    return null;
  }
}

/** Strip suite/unit prefixes that confuse Nominatim: "204-7060 Main St" → "7060 Main St" */
export function simplifyAddress(address: string): string {
  return address
    .replace(/^[a-zA-Z0-9]+-(\d)/, "$1")
    .replace(/#\s*[a-zA-Z0-9]+\s*/g, "")
    .replace(/\bunit\s+[a-zA-Z0-9]+\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export async function geocodeWithFallback(
  address: string,
): Promise<{ latitude: number; longitude: number } | null> {
  const direct = await geocode(address);
  if (direct) return direct;
  const simplified = simplifyAddress(address);
  if (simplified !== address) {
    await sleep(1100);
    return geocode(simplified);
  }
  return null;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function extractCity(address: string): string {
  const parts = address.split(",").map((p) => p.trim());
  // "123 Main St, Toronto, Ontario, Canada" → "Toronto"
  if (parts.length >= 3) return parts[parts.length - 3] ?? parts[0];
  if (parts.length === 2) return parts[0];
  return address;
}

export function normalizeTime(raw: string): string {
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) throw new Error("Invalid prayer time");
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (minute > 59 || hour > 23 || (match[3] && (hour < 1 || hour > 12)))
    throw new Error("Invalid prayer time");
  const period = match[3]?.toUpperCase() ?? (hour >= 12 ? "PM" : "AM");
  if (!match[3]) hour = hour % 12 || 12;
  return `${hour}:${String(minute).padStart(2, "0")} ${period}`;
}

/** Timeout, retry and pacing apply to body reads as well as response headers. */
export class SourceRateLimitError extends Error {
  constructor() {
    super("Source rate limited (HTTP 429); refresh deferred");
    this.name = "SourceRateLimitError";
  }
}
const deferredOrigins = new Set<string>();
let nextRequestAt = 0;
export async function fetchWithPolicy(
  url: string,
  init: RequestInit = {},
  policy = { timeoutMs: 20000, spacingMs: 1100, retryMs: 1000 },
): Promise<Response> {
  const origin = new URL(url).origin;
  if (deferredOrigins.has(origin)) throw new SourceRateLimitError();
  for (let attempt = 0; attempt < 3; attempt++) {
    if (init.signal?.aborted) throw new Error("Source request cancelled");
    const reserved =
      policy.spacingMs === 0 ? Date.now() : Math.max(Date.now(), nextRequestAt);
    nextRequestAt = reserved + policy.spacingMs;
    await sleep(Math.max(0, reserved - Date.now()));
    const controller = new AbortController();
    const abort = () => controller.abort();
    init.signal?.addEventListener("abort", abort, { once: true });
    if (init.signal?.aborted) abort();
    const timer = setTimeout(abort, policy.timeoutMs);
    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: { "User-Agent": UA, ...init.headers },
      });
      if (response.status === 429) {
        deferredOrigins.add(origin);
        await response.body?.cancel();
        throw new SourceRateLimitError();
      }
      const body = await response.arrayBuffer();
      if (!response.ok && (response.status >= 500 || response.status === 429))
        throw new Error(`Source HTTP ${response.status}`);
      return new Response(
        [204, 205, 304].includes(response.status) ? null : body,
        {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        },
      );
    } catch (error) {
      if (
        error instanceof SourceRateLimitError ||
        init.signal?.aborted ||
        attempt === 2
      )
        throw error;
      await sleep((attempt + 1) * policy.retryMs);
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener("abort", abort);
    }
  }
  throw new Error("Source retries exhausted");
}
