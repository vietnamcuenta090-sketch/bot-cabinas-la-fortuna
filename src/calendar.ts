// Verificación de disponibilidad en tiempo real leyendo AIRBNB_ICAL_MAP (mismo mapa que la web)
import type { CalendarCheckStatus, LanguageCode } from "./types";

export interface BlockedRange {
  from: string; // YYYY-MM-DD (noche ocupada inicial)
  to: string;   // YYYY-MM-DD (última noche ocupada)
}

export interface CabinMeta {
  key: string;
  name: string;
  priceCRC: number;
  maxGuests: number;
  similarKeys: string[];
}

export const CABIN_CATALOG: CabinMeta[] = [
  { key: "1", name: "Studio Atardecer #1", priceCRC: 49000, maxGuests: 2, similarKeys: ["2", "3", "4", "11", "12"] },
  { key: "2", name: "Studio Atardecer #2", priceCRC: 49000, maxGuests: 4, similarKeys: ["1", "3", "4", "14", "15"] },
  { key: "3", name: "Studio Arenal #3", priceCRC: 40000, maxGuests: 4, similarKeys: ["4", "2", "1", "7"] },
  { key: "4", name: "Studio Fortuna #4", priceCRC: 40000, maxGuests: 4, similarKeys: ["3", "2", "1", "7"] },
  { key: "5", name: "Studio Coati #5", priceCRC: 35000, maxGuests: 2, similarKeys: ["6", "10", "8", "9"] },
  { key: "6", name: "Studio Coati #6", priceCRC: 35000, maxGuests: 2, similarKeys: ["5", "10", "8", "9"] },
  { key: "7", name: "Studio Mapache #7", priceCRC: 40000, maxGuests: 2, similarKeys: ["3", "4", "11", "12"] },
  { key: "8", name: "Studio Superior Deluxe #8", priceCRC: 39000, maxGuests: 4, similarKeys: ["9", "10", "5", "6"] },
  { key: "9", name: "Studio Superior Deluxe #9", priceCRC: 39000, maxGuests: 4, similarKeys: ["8", "10", "5", "6"] },
  { key: "10", name: "Studio Superior #10", priceCRC: 40000, maxGuests: 2, similarKeys: ["5", "6", "8", "9"] },
  { key: "11", name: "Studio Deluxe #11", priceCRC: 45000, maxGuests: 2, similarKeys: ["12", "14", "15", "1", "3"] },
  { key: "12", name: "Studio Deluxe #12", priceCRC: 45000, maxGuests: 2, similarKeys: ["11", "14", "15", "1", "3"] },
  { key: "14", name: "Studio Superior Vista #14", priceCRC: 55000, maxGuests: 2, similarKeys: ["15", "11", "12", "1", "16", "17"] },
  { key: "15", name: "Studio Superior Vista #15", priceCRC: 55000, maxGuests: 2, similarKeys: ["14", "11", "12", "1", "16", "17"] },
  { key: "16", name: "Studio Deluxe Vista #16", priceCRC: 45000, maxGuests: 2, similarKeys: ["17", "14", "15", "8", "9"] },
  { key: "17", name: "Studio Deluxe Vista #17", priceCRC: 45000, maxGuests: 2, similarKeys: ["16", "14", "15", "8", "9"] },
  { key: "villa-pura-vida", name: "Villa Pura Vida", priceCRC: 150000, maxGuests: 5, similarKeys: ["rainforest-1", "rainforest-2", "rainforest-3"] },
  { key: "rainforest-1", name: "Rainforest Wellness Villa #1", priceCRC: 135000, maxGuests: 2, similarKeys: ["rainforest-2", "rainforest-3", "villa-pura-vida"] },
  { key: "rainforest-2", name: "Rainforest Wellness Villa #2", priceCRC: 135000, maxGuests: 2, similarKeys: ["rainforest-1", "rainforest-3", "villa-pura-vida"] },
  { key: "rainforest-3", name: "Rainforest Wellness Villa #3", priceCRC: 135000, maxGuests: 2, similarKeys: ["rainforest-1", "rainforest-2", "villa-pura-vida"] },
  { key: "green-buddha-1", name: "Green Buddha #1", priceCRC: 55000, maxGuests: 2, similarKeys: ["green-buddha-3", "14", "15", "1", "2"] },
  { key: "green-buddha-3", name: "Green Buddha #3", priceCRC: 55000, maxGuests: 2, similarKeys: ["green-buddha-1", "14", "15", "1", "2"] },
  { key: "firebush-villa", name: "Firebush Villa", priceCRC: 59000, maxGuests: 4, similarKeys: ["firebush-studio", "2", "3", "4", "14", "15"] },
  { key: "firebush-studio", name: "Firebush Studio", priceCRC: 55000, maxGuests: 2, similarKeys: ["firebush-villa", "14", "15", "1", "16", "17"] },
  { key: "villa-romantica", name: "Romantic & Wellness Villa", priceCRC: 135000, maxGuests: 2, similarKeys: ["rainforest-1", "rainforest-2", "rainforest-3", "villa-pura-vida"] },
];

const CABIN_BY_KEY = new Map<string, CabinMeta>(CABIN_CATALOG.map((c) => [c.key, c]));

export interface NearbyDateOption {
  checkInIso: string;
  checkOutIso: string;
  label: string;
}

export interface SimilarCabinOption {
  key: string;
  name: string;
  priceCRC: number;
}

export interface RescheduleCheckResult {
  status: CalendarCheckStatus;
  cabinKey: string | null;
  cabinName: string;
  requestedCheckInIso: string;
  requestedCheckOutIso: string;
  nights: number;
  nearbyDates: NearbyDateOption[];
  similarCabins: SimilarCabinOption[];
}

function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resuelve el nombre libre de una cabina/villa a su clave exacta dentro de AIRBNB_ICAL_MAP.
 */
export function resolveCabinMeta(rawName: string | null | undefined): CabinMeta | null {
  if (!rawName || !rawName.trim()) return null;
  const norm = normalizeText(rawName);

  if (CABIN_BY_KEY.has(norm)) return CABIN_BY_KEY.get(norm) || null;

  if (norm.includes("pura vida")) return CABIN_BY_KEY.get("villa-pura-vida") || null;
  if (norm.includes("romantic")) return CABIN_BY_KEY.get("villa-romantica") || null;

  if (norm.includes("rainforest")) {
    const num = norm.match(/\b([123])\b/)?.[1] || norm.match(/#([123])\b/)?.[1];
    if (num) return CABIN_BY_KEY.get(`rainforest-${num}`) || null;
    return CABIN_BY_KEY.get("rainforest-1") || null;
  }

  if (norm.includes("buddha") || norm.includes("buda")) {
    const num = norm.match(/\b([13])\b/)?.[1] || norm.match(/#([13])\b/)?.[1];
    if (num === "3") return CABIN_BY_KEY.get("green-buddha-3") || null;
    return CABIN_BY_KEY.get("green-buddha-1") || null;
  }

  if (norm.includes("firebush")) {
    if (norm.includes("studio") || norm.includes("estudio")) {
      return CABIN_BY_KEY.get("firebush-studio") || null;
    }
    return CABIN_BY_KEY.get("firebush-villa") || null;
  }

  if (norm.includes("atardecer")) {
    return CABIN_BY_KEY.get(norm.includes("2") ? "2" : "1") || null;
  }
  if (norm.includes("arenal") && /\b3\b|#3/.test(norm)) return CABIN_BY_KEY.get("3") || null;
  if (norm.includes("fortuna") && /\b4\b|#4/.test(norm)) return CABIN_BY_KEY.get("4") || null;
  if (norm.includes("coati")) {
    return CABIN_BY_KEY.get(norm.includes("6") ? "6" : "5") || null;
  }
  if (norm.includes("mapache")) return CABIN_BY_KEY.get("7") || null;

  const numMatch = norm.match(/(?:#|\b)(1[0-2]|1[4-7]|[1-9])\b/);
  if (numMatch) {
    const key = numMatch[1];
    if (CABIN_BY_KEY.has(key)) return CABIN_BY_KEY.get(key) || null;
  }

  return null;
}

export function isValidIsoDate(val: string | null | undefined): val is string {
  if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function getTodayIsoCostaRica(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Costa_Rica",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffNightsIso(startIso: string, endIso: string): number {
  const [y1, m1, d1] = startIso.split("-").map(Number);
  const [y2, m2, d2] = endIso.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

export function formatIsoShort(iso: string, lang: LanguageCode = "es"): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString(lang === "en" ? "en-US" : "es-CR", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
}

function formatDateRangeLabel(startIso: string, endIso: string, lang: LanguageCode): string {
  const a = formatIsoShort(startIso, lang);
  const b = formatIsoShort(endIso, lang);
  return lang === "en" ? `${a} – ${b}` : `${a} al ${b}`;
}

function getIcalMap(): Record<string, string> {
  try {
    const map = JSON.parse(process.env.AIRBNB_ICAL_MAP || "{}") as Record<string, string>;
    const romantic = process.env.AIRBNB_ICAL_VILLA_ROMANTICA?.trim();
    if (romantic) map["villa-romantica"] = romantic;
    return map;
  } catch {
    console.error("AIRBNB_ICAL_MAP tiene JSON inválido.");
    return {};
  }
}

export function parseIcalBlockedDates(icsText: string): Set<string> {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const events = unfolded.split("BEGIN:VEVENT").slice(1);
  const blocked = new Set<string>();

  for (const event of events) {
    const startMatch = event.match(/^DTSTART(?:;[^:]*)?:(\d{4})(\d{2})(\d{2})/m);
    const endMatch = event.match(/^DTEND(?:;[^:]*)?:(\d{4})(\d{2})(\d{2})/m);
    if (!startMatch || !endMatch) continue;

    const startIso = `${startMatch[1]}-${startMatch[2]}-${startMatch[3]}`;
    const endExclusiveIso = `${endMatch[1]}-${endMatch[2]}-${endMatch[3]}`;

    let cur = startIso;
    let guard = 0;
    while (cur < endExclusiveIso && guard < 400) {
      blocked.add(cur);
      cur = addDaysIso(cur, 1);
      guard++;
    }
  }

  return blocked;
}

async function fetchBlockedSetForKey(key: string, map: Record<string, string>): Promise<Set<string> | null> {
  const url = (map[key] || "").trim();
  if (!url) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "VillasBoutiqueLaFortuna-BotCalendar/1.0" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    return parseIcalBlockedDates(text);
  } catch (err) {
    console.error(`Error leyendo iCal de cabina ${key}:`, err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function isRangeAvailable(blocked: Set<string>, checkInIso: string, nights: number): boolean {
  for (let i = 0; i < nights; i++) {
    if (blocked.has(addDaysIso(checkInIso, i))) return false;
  }
  return true;
}

function findNearbyAvailableDates(
  blocked: Set<string>,
  requestedCheckInIso: string,
  nights: number,
  lang: LanguageCode,
  maxOptions = 3
): NearbyDateOption[] {
  const todayIso = getTodayIsoCostaRica();
  const offsets: number[] = [];
  for (let d = 1; d <= 14; d++) {
    offsets.push(d, -d);
  }

  const found: NearbyDateOption[] = [];
  const usedStarts = new Set<string>();

  for (const offset of offsets) {
    if (found.length >= maxOptions) break;
    const candStart = addDaysIso(requestedCheckInIso, offset);
    if (candStart < todayIso || usedStarts.has(candStart)) continue;

    if (isRangeAvailable(blocked, candStart, nights)) {
      const candEnd = addDaysIso(candStart, nights);
      usedStarts.add(candStart);
      found.push({
        checkInIso: candStart,
        checkOutIso: candEnd,
        label: formatDateRangeLabel(candStart, candEnd, lang),
      });
    }
  }

  return found;
}

/**
 * Verifica si una nueva fecha solicitada está disponible en Airbnb (iCal) para la cabina indicada.
 * Si está ocupada, busca automáticamente:
 *  1) Hasta 3 rangos de fechas cercanas disponibles en la misma cabina.
 *  2) Hasta 3 cabinas similares disponibles para exactamente las fechas pedidas.
 */
export async function checkRescheduleAvailability(
  cabinNameOrKey: string | null | undefined,
  rawCheckInIso: string,
  rawCheckOutIso: string | null | undefined,
  fallbackNights: number | null | undefined,
  lang: LanguageCode = "es"
): Promise<RescheduleCheckResult> {
  const nights =
    rawCheckOutIso && isValidIsoDate(rawCheckOutIso) && diffNightsIso(rawCheckInIso, rawCheckOutIso) > 0
      ? Math.min(30, diffNightsIso(rawCheckInIso, rawCheckOutIso))
      : Math.max(1, Math.min(30, fallbackNights || 1));

  const checkOutIso = addDaysIso(rawCheckInIso, nights);
  const meta = resolveCabinMeta(cabinNameOrKey);
  const displayName = meta?.name || (cabinNameOrKey || (lang === "en" ? "your villa" : "tu villa"));

  if (!meta) {
    return {
      status: "no_calendar",
      cabinKey: null,
      cabinName: displayName,
      requestedCheckInIso: rawCheckInIso,
      requestedCheckOutIso: checkOutIso,
      nights,
      nearbyDates: [],
      similarCabins: [],
    };
  }

  const map = getIcalMap();
  const hasUrl = Boolean((map[meta.key] || "").trim());
  if (!hasUrl) {
    return {
      status: "no_calendar",
      cabinKey: meta.key,
      cabinName: meta.name,
      requestedCheckInIso: rawCheckInIso,
      requestedCheckOutIso: checkOutIso,
      nights,
      nearbyDates: [],
      similarCabins: [],
    };
  }

  const blocked = await fetchBlockedSetForKey(meta.key, map);
  if (!blocked) {
    return {
      status: "error",
      cabinKey: meta.key,
      cabinName: meta.name,
      requestedCheckInIso: rawCheckInIso,
      requestedCheckOutIso: checkOutIso,
      nights,
      nearbyDates: [],
      similarCabins: [],
    };
  }

  if (isRangeAvailable(blocked, rawCheckInIso, nights)) {
    return {
      status: "available",
      cabinKey: meta.key,
      cabinName: meta.name,
      requestedCheckInIso: rawCheckInIso,
      requestedCheckOutIso: checkOutIso,
      nights,
      nearbyDates: [],
      similarCabins: [],
    };
  }

  const nearbyDates = findNearbyAvailableDates(blocked, rawCheckInIso, nights, lang, 3);

  const candidateSimilarKeys = meta.similarKeys.filter((k) => Boolean((map[k] || "").trim())).slice(0, 5);
  const similarChecks = await Promise.all(
    candidateSimilarKeys.map(async (k) => {
      const simBlocked = await fetchBlockedSetForKey(k, map);
      if (!simBlocked) return null;
      if (!isRangeAvailable(simBlocked, rawCheckInIso, nights)) return null;
      const simMeta = CABIN_BY_KEY.get(k);
      if (!simMeta) return null;
      return {
        key: simMeta.key,
        name: simMeta.name,
        priceCRC: simMeta.priceCRC,
      } satisfies SimilarCabinOption;
    })
  );

  const similarCabins = similarChecks.filter((item): item is SimilarCabinOption => item !== null).slice(0, 3);

  return {
    status: "unavailable",
    cabinKey: meta.key,
    cabinName: meta.name,
    requestedCheckInIso: rawCheckInIso,
    requestedCheckOutIso: checkOutIso,
    nights,
    nearbyDates,
    similarCabins,
  };
}
