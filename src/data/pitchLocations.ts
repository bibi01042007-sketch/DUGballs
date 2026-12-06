import { HubMatch } from '../types/football';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export const AREA_COORDINATES: Record<string, GeoPoint> = {
  'Quận 1, TP.HCM': { lat: 10.7756, lng: 106.7019 },
  'Quận 3, TP.HCM': { lat: 10.7844, lng: 106.6844 },
  'Quận 7, TP.HCM': { lat: 10.734, lng: 106.7218 },
  'Quận Phú Nhuận, TP.HCM': { lat: 10.7992, lng: 106.6803 },
  'Quận Tân Bình, TP.HCM': { lat: 10.8015, lng: 106.6528 },
  'TP. Thủ Đức, TP.HCM': { lat: 10.8494, lng: 106.7537 },
  'Quận Cầu Giấy, Hà Nội': { lat: 21.0362, lng: 105.7906 },
  'Quận Thanh Xuân, Hà Nội': { lat: 20.9942, lng: 105.8126 },
};

export const DEFAULT_VIETNAM_CENTER: GeoPoint = { lat: 10.788, lng: 106.682 };

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function getAreaCoordinates(area?: string): GeoPoint {
  if (area && AREA_COORDINATES[area]) {
    return AREA_COORDINATES[area];
  }
  return DEFAULT_VIETNAM_CENTER;
}

export function resolveMatchCoordinates(match: HubMatch): {
  lat: number;
  lng: number;
  isExact: boolean;
} {
  if (
    typeof match.latitude === 'number' &&
    typeof match.longitude === 'number' &&
    Number.isFinite(match.latitude) &&
    Number.isFinite(match.longitude) &&
    match.latitude >= -90 &&
    match.latitude <= 90 &&
    match.longitude >= -180 &&
    match.longitude <= 180
  ) {
    return {
      lat: match.latitude,
      lng: match.longitude,
      isExact: true,
    };
  }

  const base = getAreaCoordinates(match.area);
  const seed = hashString(match.id || match.pitchAddress || match.title);
  // Deterministic tiny offset (~150-450m) so matches in the same district remain distinct pins
  const latOffset = ((seed % 11) - 5) * 0.0012;
  const lngOffset = (((Math.floor(seed / 11)) % 11) - 5) * 0.0012;

  return {
    lat: Number((base.lat + latOffset).toFixed(5)),
    lng: Number((base.lng + lngOffset).toFixed(5)),
    isExact: false,
  };
}

export function calculateDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function buildOsmDirectionsUrl(lat: number, lng: number, from?: GeoPoint | null): string {
  if (from) {
    return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${from.lat}%2C${from.lng}%3B${lat}%2C${lng}`;
  }
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
}

export function buildGoogleMapsDirectionsUrl(
  lat: number,
  lng: number,
  from?: GeoPoint | null
): string {
  const base = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  if (from) {
    return `${base}&origin=${from.lat},${from.lng}`;
  }
  return base;
}

