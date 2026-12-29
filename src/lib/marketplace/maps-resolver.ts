import { AppError } from "@/lib/http";

const ALLOWED_MAPS_HOSTS = new Set([
  "maps.app.goo.gl",
  "goo.gl",
  "google.com",
  "www.google.com",
  "maps.google.com",
  "google.co.in",
  "www.google.co.in",
]);

export function isAllowedGoogleMapsUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:") return false;
    return ALLOWED_MAPS_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Extracts coordinates from common Google Maps URL formats.
 * Priority: exact pin (!3d/!4d) -> viewport center (@lat,lng) -> query params (?q=, ?query=, ?ll=).
 */
export function extractCoordinatesFromMapsUrl(
  rawUrl: string
): { lat: number; lng: number } | null {
  // 1) Exact pin coordinates in data payload: !3d19.9974!4d73.7898
  const pinMatch = rawUrl.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pinMatch) {
    const lat = Number(pinMatch[1]);
    const lng = Number(pinMatch[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // 2) Viewport center: /@19.9974,73.7898,17z
  const atMatch = rawUrl.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // 3) Query parameter: ?q=19.9974,73.7898 / ?query=... / ?ll=...
  try {
    const u = new URL(rawUrl);
    for (const key of ["q", "query", "ll", "destination"]) {
      const val = u.searchParams.get(key);
      if (!val) continue;
      const m = val.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (m) {
        const lat = Number(m[1]);
        const lng = Number(m[2]);
        if (isValidLatLng(lat, lng)) return { lat, lng };
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Safely follows redirects on Google Maps shortened links (maps.app.goo.gl / goo.gl/maps)
 * with strict hostname allowlisting at every hop to prevent SSRF.
 */
export async function followMapsRedirects(
  initialUrl: string,
  options?: { maxHops?: number; fetchImpl?: typeof fetch }
): Promise<string> {
  const maxHops = options?.maxHops ?? 5;
  const fetchImpl = options?.fetchImpl ?? fetch;
  let current = initialUrl.trim();

  if (!isAllowedGoogleMapsUrl(current)) {
    throw new AppError(
      "Enter a valid HTTPS Google Maps link (maps.app.goo.gl or google.com/maps).",
      400,
      "INVALID_MAPS_URL"
    );
  }

  for (let hop = 0; hop < maxHops; hop++) {
    // Stop early if coordinates are already present
    if (extractCoordinatesFromMapsUrl(current)) {
      return current;
    }

    const res = await fetchImpl(current, {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": "Bookyourplace/1.0 (Google Maps link resolver)",
      },
    });

    const location = res.headers.get("location");
    if (!location) {
      return current;
    }

    let nextUrl: string;
    try {
      nextUrl = new URL(location, current).toString();
    } catch {
      return current;
    }

    if (!isAllowedGoogleMapsUrl(nextUrl)) {
      throw new AppError(
        "Redirect pointed outside allowed Google Maps domains.",
        400,
        "INVALID_MAPS_URL"
      );
    }
    current = nextUrl;
  }

  return current;
}

export interface ReverseGeocodeResult {
  locality: string;
  city: string;
  address: string;
  matched: boolean;
}

/**
 * Free reverse geocoding via OpenStreetMap Nominatim (zero API key, Cloudflare Workers safe).
 */
export async function reverseGeocodeNominatim(
  lat: number,
  lng: number,
  options?: { fetchImpl?: typeof fetch }
): Promise<ReverseGeocodeResult> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const url =
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
    `&lat=${encodeURIComponent(lat.toFixed(6))}` +
    `&lon=${encodeURIComponent(lng.toFixed(6))}` +
    `&addressdetails=1`;

  try {
    const res = await fetchImpl(url, {
      headers: {
        "User-Agent": "Bookyourplace/1.0 (https://bookyourplace.app)",
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      return { locality: "", city: "", address: "", matched: false };
    }

    const data = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const addr = data.address ?? {};
    const locality =
      addr.suburb ||
      addr.neighbourhood ||
      addr.quarter ||
      addr.residential ||
      addr.city_district ||
      addr.road ||
      "";
    const city =
      addr.city ||
      addr.town ||
      addr.village ||
      addr.state_district ||
      addr.county ||
      "";
    const address = data.display_name || "";

    return {
      locality: locality.slice(0, 80),
      city: city.slice(0, 80),
      address: address.slice(0, 300),
      matched: Boolean(address || locality || city),
    };
  } catch {
    return { locality: "", city: "", address: "", matched: false };
  }
}

export async function resolveGoogleMapsLocation(
  rawUrl: string,
  options?: { fetchImpl?: typeof fetch }
) {
  const resolvedUrl = await followMapsRedirects(rawUrl, options);
  const coords = extractCoordinatesFromMapsUrl(resolvedUrl);
  if (!coords) {
    throw new AppError(
      "Could not detect coordinates from that Google Maps link. Open the pin in Google Maps, tap Share, and paste the link.",
      400,
      "MAPS_COORDS_NOT_FOUND"
    );
  }

  const geo = await reverseGeocodeNominatim(coords.lat, coords.lng, options);
  return {
    resolvedUrl,
    lat: Number(coords.lat.toFixed(6)),
    lng: Number(coords.lng.toFixed(6)),
    locality: geo.locality,
    city: geo.city,
    address: geo.address,
    geocodeMatched: geo.matched,
  };
}
