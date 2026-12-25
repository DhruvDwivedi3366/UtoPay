import { findNearestIndianCity } from '../data/indianCities';
import type { DetectedLocation, IndianCityOption } from '../types/wallet';

const STORAGE_KEY = 'u2pay_location_v1';

export function readStoredLocation(): DetectedLocation | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DetectedLocation>;
    if (!parsed.city || !parsed.state) return null;
    return {
      city: String(parsed.city).slice(0, 80),
      state: String(parsed.state).slice(0, 80),
      regionLabel:
        typeof parsed.regionLabel === 'string' ? parsed.regionLabel : undefined,
      country: typeof parsed.country === 'string' ? parsed.country : 'India',
      lat: typeof parsed.lat === 'number' ? parsed.lat : undefined,
      lng: typeof parsed.lng === 'number' ? parsed.lng : undefined,
      source:
        parsed.source === 'gps' || parsed.source === 'ip' || parsed.source === 'manual'
          ? parsed.source
          : 'manual',
      note: typeof parsed.note === 'string' ? parsed.note : undefined,
      updatedAt:
        typeof parsed.updatedAt === 'string'
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveStoredLocation(location: DetectedLocation): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(location));
  } catch {
    // Ignore storage quota errors
  }
}

export function createManualLocation(option: IndianCityOption): DetectedLocation {
  const loc: DetectedLocation = {
    city: option.city,
    state: option.state,
    regionLabel: option.regionLabel,
    country: 'India',
    lat: option.lat,
    lng: option.lng,
    source: 'manual',
    note: 'Manually selected city',
    updatedAt: new Date().toISOString(),
  };
  saveStoredLocation(loc);
  return loc;
}

export function createCustomManualLocation(
  city: string,
  state: string
): DetectedLocation {
  const loc: DetectedLocation = {
    city: city.trim().slice(0, 80),
    state: state.trim().slice(0, 80),
    country: 'India',
    source: 'manual',
    note: 'Custom city override',
    updatedAt: new Date().toISOString(),
  };
  saveStoredLocation(loc);
  return loc;
}

export async function detectLocationViaIp(): Promise<DetectedLocation> {
  const res = await fetch('/api/location/ip');
  if (!res.ok) {
    throw new Error('Could not detect city via network lookup.');
  }
  const data = (await res.json()) as {
    city: string;
    state: string;
    regionLabel?: string;
    country?: string;
    lat?: number;
    lng?: number;
    note?: string;
  };
  const loc: DetectedLocation = {
    city: data.city,
    state: data.state,
    regionLabel: data.regionLabel,
    country: data.country || 'India',
    lat: data.lat,
    lng: data.lng,
    source: 'ip',
    note: data.note || 'Detected from network location',
    updatedAt: new Date().toISOString(),
  };
  saveStoredLocation(loc);
  return loc;
}

export function detectLocationViaGps(): Promise<DetectedLocation> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('GPS geolocation is not supported on this device.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        try {
          const res = await fetch('/api/location/reverse', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat, lng }),
          });
          if (res.ok) {
            const data = (await res.json()) as {
              city: string;
              state: string;
              regionLabel?: string;
              country?: string;
              note?: string;
            };
            const loc: DetectedLocation = {
              city: data.city,
              state: data.state,
              regionLabel: data.regionLabel,
              country: data.country || 'India',
              lat,
              lng,
              source: 'gps',
              note: data.note || 'Detected from GPS coordinates',
              updatedAt: new Date().toISOString(),
            };
            saveStoredLocation(loc);
            resolve(loc);
            return;
          }
        } catch {
          // Fall through to client nearest-city lookup
        }

        const nearest = findNearestIndianCity(lat, lng);
        const fallbackLoc: DetectedLocation = {
          city: nearest.option.city,
          state: nearest.option.state,
          regionLabel: nearest.option.regionLabel,
          country: 'India',
          lat,
          lng,
          source: 'gps',
          note: `Nearest supported city (~${nearest.distanceKm} km from GPS)`,
          updatedAt: new Date().toISOString(),
        };
        saveStoredLocation(fallbackLoc);
        resolve(fallbackLoc);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Use IP detection or pick your city.'));
        } else {
          reject(new Error('Could not read GPS coordinates. Try IP detection or pick manually.'));
        }
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 120000,
      }
    );
  });
}

export async function detectDeviceLocationAuto(): Promise<DetectedLocation> {
  const cached = readStoredLocation();
  if (cached) return cached;

  // Attempt GPS silently only if permission is already granted
  if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({
        name: 'geolocation' as PermissionName,
      });
      if (status.state === 'granted') {
        return await detectLocationViaGps();
      }
    } catch {
      // Fall back to IP lookup
    }
  }

  return detectLocationViaIp();
}
