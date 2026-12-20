import type {
  ChargeSession,
  Drive,
  FuzzedCoordinates,
  Geofence,
  RoadTrip,
  Vehicle,
  YearInReviewReport,
} from '../types/canonical.js';
import { haversineDistanceM } from './state-machine.js';

const CO2_KG_PER_KM_ICE = (7.5 / 100) * 2.31; // 7.5 L/100km * 2.31 kg/L

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Privacy helper for public share links: if `(lat, lon)` falls within `fuzzRadiusM`
 * (or the geofence's own `radiusM`, whichever is larger) of any configured geofence,
 * strips the coordinates completely so home/work locations are never leaked.
 */
export function fuzzCoordinatesNearGeofences(
  lat: number | null | undefined,
  lon: number | null | undefined,
  geofences: readonly Geofence[],
  fuzzRadiusM: number,
): FuzzedCoordinates {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { latitude: null, longitude: null, fuzzed: false, fuzzedZoneName: null };
  }

  const safeFuzz = Math.max(0, fuzzRadiusM);
  for (const geofence of geofences) {
    const thresholdM = Math.max(safeFuzz, geofence.radiusM);
    const dist = haversineDistanceM(lat, lon, geofence.latitude, geofence.longitude);
    if (dist <= thresholdM) {
      return {
        latitude: null,
        longitude: null,
        fuzzed: true,
        fuzzedZoneName: geofence.name,
      };
    }
  }

  return {
    latitude: lat,
    longitude: lon,
    fuzzed: false,
    fuzzedZoneName: null,
  };
}

export interface ComputeYearInReviewInput {
  vehicle: Pick<Vehicle, 'id'>;
  year: number;
  drives: readonly Drive[];
  charges: readonly ChargeSession[];
  roadTrips: readonly RoadTrip[];
}

/**
 * Computes an annual "Year in Review" summary for a vehicle across a given UTC calendar year.
 */
export function computeYearInReview(input: ComputeYearInReviewInput): YearInReviewReport {
  const { vehicle, year } = input;
  const yearStart = Date.UTC(year, 0, 1, 0, 0, 0, 0);
  const yearEnd = Date.UTC(year + 1, 0, 1, 0, 0, 0, 0);

  const inYear = (ts: number) => ts >= yearStart && ts < yearEnd;

  const yearDrives = input.drives.filter((d) => inYear(d.startedAt));
  const yearCharges = input.charges.filter((c) => inYear(c.startedAt));
  const yearTrips = input.roadTrips.filter((t) => inYear(t.startedAt));

  const monthlyTotals = new Array<number>(12).fill(0);
  let totalDistanceKm = 0;
  let totalEnergyUsedKwh = 0;
  let longestDrive: YearInReviewReport['longestDrive'] = null;
  let mostEfficientDrive: YearInReviewReport['mostEfficientDrive'] = null;

  for (const drive of yearDrives) {
    const dist = Math.max(0, drive.distanceKm);
    const energy = Math.max(0, drive.energyUsedKwh ?? 0);
    totalDistanceKm += dist;
    totalEnergyUsedKwh += energy;

    const monthIdx = new Date(drive.startedAt).getUTCMonth();
    monthlyTotals[monthIdx] = (monthlyTotals[monthIdx] ?? 0) + dist;

    if (!longestDrive || dist > longestDrive.distanceKm) {
      longestDrive = { id: drive.id, distanceKm: round(dist, 2), startedAt: drive.startedAt };
    }

    const eff =
      drive.efficiencyWhPerKm != null && drive.efficiencyWhPerKm > 0
        ? drive.efficiencyWhPerKm
        : dist > 0 && energy > 0
          ? (energy * 1000) / dist
          : null;

    if (eff != null && dist >= 5) {
      if (!mostEfficientDrive || eff < mostEfficientDrive.efficiencyWhPerKm) {
        mostEfficientDrive = {
          id: drive.id,
          efficiencyWhPerKm: round(eff, 1),
          distanceKm: round(dist, 2),
          startedAt: drive.startedAt,
        };
      }
    }
  }

  let totalChargedKwh = 0;
  let totalChargingCost = 0;
  const locationMap = new Map<string, { count: number; totalKwh: number }>();

  for (const charge of yearCharges) {
    const kwh = Math.max(0, charge.energyAddedKwh);
    totalChargedKwh += kwh;
    totalChargingCost += Math.max(0, charge.cost ?? 0);

    const loc = charge.address?.trim() || charge.tariffName?.trim() || 'Unknown';
    const existing = locationMap.get(loc) ?? { count: 0, totalKwh: 0 };
    existing.count += 1;
    existing.totalKwh += kwh;
    locationMap.set(loc, existing);
  }

  let topChargeLocation: YearInReviewReport['topChargeLocation'] = null;
  for (const [location, stats] of locationMap.entries()) {
    if (
      !topChargeLocation ||
      stats.count > topChargeLocation.count ||
      (stats.count === topChargeLocation.count && stats.totalKwh > topChargeLocation.totalKwh)
    ) {
      topChargeLocation = {
        location,
        count: stats.count,
        totalKwh: round(stats.totalKwh, 2),
      };
    }
  }

  let longestRoadTrip: RoadTrip | null = null;
  for (const trip of yearTrips) {
    if (!longestRoadTrip || trip.totalDistanceKm > longestRoadTrip.totalDistanceKm) {
      longestRoadTrip = trip;
    }
  }

  const distRounded = round(totalDistanceKm, 2);
  const energyRounded = round(totalEnergyUsedKwh, 2);
  const avgEfficiencyWhKm =
    distRounded > 0 && energyRounded > 0 ? round((energyRounded * 1000) / distRounded, 1) : null;

  const monthlyDistanceKm = monthlyTotals.map((km, idx) => ({
    month: `${year}-${String(idx + 1).padStart(2, '0')}`,
    distanceKm: round(km, 2),
  }));

  return {
    vehicleId: vehicle.id,
    year,
    totalDrives: yearDrives.length,
    totalDistanceKm: distRounded,
    totalEnergyUsedKwh: energyRounded,
    avgEfficiencyWhKm,
    totalCharges: yearCharges.length,
    totalChargedKwh: round(totalChargedKwh, 2),
    totalChargingCost: round(totalChargingCost, 2),
    co2AvoidedKg: round(distRounded * CO2_KG_PER_KM_ICE, 1),
    longestDrive,
    mostEfficientDrive,
    longestRoadTrip,
    topChargeLocation,
    monthlyDistanceKm,
  };
}
