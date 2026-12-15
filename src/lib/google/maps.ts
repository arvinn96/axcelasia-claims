import type { DB } from "@/db";
import { getIntegration } from "@/lib/integrations";

const ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";

/** Distance in metres from a Routes API response, or null if there is no usable route. Pure, unit-tested. */
export function parseRouteMeters(body: unknown): number | null {
  const m = (body as { routes?: Array<{ distanceMeters?: unknown }> } | null)?.routes?.[0]?.distanceMeters;
  return typeof m === "number" && Number.isFinite(m) && m > 0 ? m : null;
}

/** Metres to kilometres for both directions added together, to one decimal place. */
export const returnKm = (outMeters: number, backMeters: number) => Math.round(((outMeters + backMeters) / 1000) * 10) / 10;

async function routeMeters(key: string, from: string, to: string): Promise<{ status: number; meters: number | null }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(ROUTES_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters" },
      body: JSON.stringify({ origin: { address: from }, destination: { address: to }, travelMode: "DRIVE" }),
      signal: ctl.signal,
    });
    return { status: res.status, meters: res.ok ? parseRouteMeters(await res.json()) : null };
  } catch {
    return { status: 0, meters: null };
  } finally {
    clearTimeout(timer);
  }
}

export function mapsTestError(status: number): string {
  if (!status) return "Could not reach Google Maps. Check the server connection and try again.";
  if (status === 400 || status === 401) return "Google rejected the test request. Check the saved key and Routes API settings.";
  if (status === 403) return "Google denied access. Check that Routes API and billing are enabled and that the key permits requests from this server.";
  if (status === 429) return "Google Maps returned a quota or rate-limit error. Check the project's quota and billing.";
  if (status >= 500) return "Google Maps is temporarily unavailable. Try again shortly.";
  return "Google Maps responded without a driving route.";
}

export async function testMaps(db: DB) {
  const key = await getIntegration(db, "GOOGLE_MAPS_API_KEY");
  if (!key) return { ok: false as const, error: "Add a readable Google Maps key first." };
  const result = await routeMeters(key, "KL Sentral, Kuala Lumpur", "Pavilion Kuala Lumpur");
  return result.meters ? { ok: true as const } : { ok: false as const, error: mapsTestError(result.status) };
}

/**
 * Driving distance office → site → office in km (the two directions can differ), or null when no Google Maps key is
 * set or Google could not measure it. Never throws; the caller keeps the staff-entered distance in that case.
 */
export async function measureReturnKm(db: DB, fromAddress: string, toAddress: string): Promise<number | null> {
  const key = await getIntegration(db, "GOOGLE_MAPS_API_KEY");
  if (!key || !fromAddress.trim() || !toAddress.trim()) return null;
  const [out, back] = await Promise.all([routeMeters(key, fromAddress, toAddress), routeMeters(key, toAddress, fromAddress)]);
  return out.meters && back.meters ? returnKm(out.meters, back.meters) : null;
}

// ---------------------------------------------------------------- tolls on the way from home to a site
export type RouteTolls = { km: number | null; hasTolls: boolean };

/**
 * Reads a Routes API response requested with extraComputations ["TOLLS"].
 * `travelAdvisory.tollInfo` is present when the route has tolls (with or without a price) and absent when it has none.
 * Returns null when Google found no route at all. Pure, unit-tested.
 */
export function parseRouteTolls(body: unknown): RouteTolls | null {
  const r = (body as { routes?: Array<{ distanceMeters?: unknown; travelAdvisory?: { tollInfo?: unknown } }> } | null)?.routes?.[0];
  if (!r) return null;
  const km = typeof r.distanceMeters === "number" && r.distanceMeters > 0 ? Math.round(r.distanceMeters / 100) / 10 : null;
  const info = r.travelAdvisory?.tollInfo;
  return { km, hasTolls: info !== undefined && info !== null };
}

const tollCache = new Map<string, { at: number; value: RouteTolls }>();
const CACHE_MS = 24 * 3600e3;

/**
 * Does the drive from the claimant's home to a site have tolls? One answer per home+site is kept in memory
 * (no schema change, nothing stored). Returns null without a key, without addresses, or when Google cannot say.
 */
export async function homeToSiteTolls(db: DB, home: string | null | undefined, siteAddress: string): Promise<RouteTolls | null> {
  const key = await getIntegration(db, "GOOGLE_MAPS_API_KEY");
  if (!key || !home?.trim() || !siteAddress.trim()) return null;
  const ck = `${home.trim().toLowerCase()}\n${siteAddress.trim().toLowerCase()}`;
  const hit = tollCache.get(ck);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(ROUTES_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters,routes.travelAdvisory.tollInfo" },
      body: JSON.stringify({ origin: { address: home }, destination: { address: siteAddress }, travelMode: "DRIVE", extraComputations: ["TOLLS"] }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const value = parseRouteTolls(await res.json());
    if (value) tollCache.set(ck, { at: Date.now(), value });
    return value;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
