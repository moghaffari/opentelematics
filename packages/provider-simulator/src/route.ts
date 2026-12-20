/**
 * Deterministic scenic GPS loop (San Francisco -> Golden Gate -> Marin Headlands -> Sausalito -> SF)
 * used by the Vehicle Simulator during driving states.
 */

export interface RouteWaypoint {
  latitude: number;
  longitude: number;
  elevationM: number;
  targetSpeedKmh: number;
}

export const SCENIC_BAY_LOOP: readonly RouteWaypoint[] = [
  { latitude: 37.7749, longitude: -122.4194, elevationM: 18, targetSpeedKmh: 45 },
  { latitude: 37.7897, longitude: -122.4328, elevationM: 42, targetSpeedKmh: 52 },
  { latitude: 37.8015, longitude: -122.4486, elevationM: 35, targetSpeedKmh: 60 },
  { latitude: 37.8078, longitude: -122.4750, elevationM: 68, targetSpeedKmh: 72 },
  { latitude: 37.8199, longitude: -122.4783, elevationM: 75, targetSpeedKmh: 75 },
  { latitude: 37.8324, longitude: -122.4795, elevationM: 120, targetSpeedKmh: 65 },
  { latitude: 37.8369, longitude: -122.4955, elevationM: 215, targetSpeedKmh: 55 },
  { latitude: 37.8282, longitude: -122.5012, elevationM: 160, targetSpeedKmh: 50 },
  { latitude: 37.8482, longitude: -122.4871, elevationM: 88, targetSpeedKmh: 68 },
  { latitude: 37.8591, longitude: -122.4853, elevationM: 12, targetSpeedKmh: 48 },
  { latitude: 37.8458, longitude: -122.4786, elevationM: 54, targetSpeedKmh: 70 },
  { latitude: 37.8199, longitude: -122.4783, elevationM: 75, targetSpeedKmh: 78 },
  { latitude: 37.8052, longitude: -122.4642, elevationM: 44, targetSpeedKmh: 62 },
  { latitude: 37.7918, longitude: -122.4410, elevationM: 29, targetSpeedKmh: 50 },
  { latitude: 37.7812, longitude: -122.4260, elevationM: 22, targetSpeedKmh: 42 },
];

const EARTH_RADIUS_KM = 6371.0088;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLam = toRad(lon2 - lon1);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export interface RouteProgress {
  latitude: number;
  longitude: number;
  elevationM: number;
  heading: number;
  speedKmh: number;
  elevationDeltaM: number;
}

/**
 * Samples a closed route loop at `distanceKm` along the route.
 */
export function sampleRouteAtDistance(
  waypoints: readonly RouteWaypoint[],
  distanceKm: number,
): RouteProgress {
  const n = waypoints.length;
  if (n < 2) {
    const wp = waypoints[0] ?? { latitude: 0, longitude: 0, elevationM: 0, targetSpeedKmh: 0 };
    return {
      latitude: wp.latitude,
      longitude: wp.longitude,
      elevationM: wp.elevationM,
      heading: 0,
      speedKmh: wp.targetSpeedKmh,
      elevationDeltaM: 0,
    };
  }

  const segLengths: number[] = [];
  let totalLength = 0;
  for (let i = 0; i < n; i += 1) {
    const a = waypoints[i]!;
    const b = waypoints[(i + 1) % n]!;
    const len = Math.max(0.001, haversineKm(a.latitude, a.longitude, b.latitude, b.longitude));
    segLengths.push(len);
    totalLength += len;
  }

  let wrapped = ((distanceKm % totalLength) + totalLength) % totalLength;
  let segIndex = 0;
  while (segIndex < n - 1 && wrapped > segLengths[segIndex]!) {
    wrapped -= segLengths[segIndex]!;
    segIndex += 1;
  }

  const a = waypoints[segIndex]!;
  const b = waypoints[(segIndex + 1) % n]!;
  const segLen = segLengths[segIndex]!;
  const t = Math.min(1, Math.max(0, wrapped / segLen));

  const latitude = a.latitude + (b.latitude - a.latitude) * t;
  const longitude = a.longitude + (b.longitude - a.longitude) * t;
  const elevationM = a.elevationM + (b.elevationM - a.elevationM) * t;
  const speedKmh = a.targetSpeedKmh + (b.targetSpeedKmh - a.targetSpeedKmh) * t;
  const heading = bearingDeg(a.latitude, a.longitude, b.latitude, b.longitude);

  return {
    latitude: Math.round(latitude * 1_000_000) / 1_000_000,
    longitude: Math.round(longitude * 1_000_000) / 1_000_000,
    elevationM: Math.round(elevationM * 10) / 10,
    heading: Math.round(heading),
    speedKmh: Math.round(speedKmh * 10) / 10,
    elevationDeltaM: b.elevationM - a.elevationM,
  };
}
