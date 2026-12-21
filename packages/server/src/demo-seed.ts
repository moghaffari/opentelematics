import { freeVehicleName } from './vehicle-names.js';
import type {
  AlertRecord,
  AutoTagRule,
  CanonicalSnapshot,
  ChargeSession,
  Drive,
  Geofence,
  MaintenanceRecord,
  MaintenanceReminder,
  ParkingSession,
  Position,
  StorageAdapter,
  Tariff,
  Vehicle,
} from '@opentelematics/core';
import {
  SCENIC_BAY_LOOP,
  sampleRouteAtDistance,
  type SimulatorProvider,
} from '@opentelematics/provider-simulator';

const DEMO_SEEDED_KEY = 'demo.seeded.v1';

/**
 * Idempotently seeds realistic Demo Mode vehicles, initial snapshots,
 * GPS-tracked historical drives (including >=2 business-tagged drives),
 * and >=2 priced charging sessions (including one with an invoice & receipt)
 * so the Dashboard, Map, Tax Logbook, and Tax Report look rich immediately.
 */
export async function seedDemoData(
  storage: StorageAdapter,
  simulator: SimulatorProvider,
  nowMs: number = Date.now(),
): Promise<void> {
  const existingFlag = await storage.getSetting(DEMO_SEEDED_KEY);
  const existingVehicles = await storage.listVehicles();
  const infos = await simulator.listVehicles();
  if (existingFlag && existingVehicles.length > 0) {
    await reconcileDemoVehicles(storage, simulator, infos, existingVehicles, nowMs);
    return;
  }

  const vehicles: Vehicle[] = [];
  for (const info of infos) {
    vehicles.push(await saveDemoVehicle(storage, simulator, info, nowMs));
  }

  const primary = vehicles[0];
  if (!primary) return;

  const HOUR = 3_600_000;
  const DAY = 86_400_000;

  // --- Priced Charging Sessions (placed chronologically before business drives) ---

  const charge1Start = nowMs - 3 * DAY;
  const charge1End = charge1Start + 3.5 * HOUR;
  const charge1: ChargeSession = {
    id: 'demo-charge-home-1',
    vehicleId: primary.id,
    startedAt: charge1Start,
    endedAt: charge1End,
    status: 'completed',
    latitude: 37.7749,
    longitude: -122.4194,
    address: 'Home Garage · San Francisco, CA',
    startSoc: 32,
    endSoc: 80,
    energyAddedKwh: 36.0,
    energyUsedKwh: 38.5,
    maxPowerKw: 11.0,
    avgPowerKw: 10.4,
    chargerType: 'ac',
    durationSec: 12600,
    cost: 10.8, // $0.30 / kWh
    currency: 'USD',
    tariffName: 'Home Off-Peak EV2-A',
    tag: 'business',
    notes: 'Overnight home AC charge before client site visits',
    invoiceNumber: 'HOME-2026-0301',
    receiptFilename: null,
    receiptMimeType: null,
    receiptData: null,
    solarSharePct: 65,
    createdAt: charge1Start,
    updatedAt: charge1End,
  };

  const charge2Start = nowMs - 1.5 * DAY;
  const charge2End = charge2Start + 0.55 * HOUR;
  const sampleReceiptBase64 = btoa(
    'OpenTelematics Demo Receipt\nInvoice: INV-SC-2026-0412\nStation: San Mateo Supercharger\nEnergy: 42.5 kWh\nTotal: $19.55 USD\n',
  );
  const charge2: ChargeSession = {
    id: 'demo-charge-dc-2',
    vehicleId: primary.id,
    startedAt: charge2Start,
    endedAt: charge2End,
    status: 'completed',
    latitude: 37.563,
    longitude: -122.3255,
    address: 'San Mateo Supercharger V3, CA',
    startSoc: 24,
    endSoc: 81,
    energyAddedKwh: 42.5,
    energyUsedKwh: 44.8,
    maxPowerKw: 245.0,
    avgPowerKw: 77.3,
    chargerType: 'dc',
    durationSec: 1980,
    cost: 19.55, // $0.46 / kWh
    currency: 'USD',
    tariffName: 'Supercharger Peak DC',
    tag: 'business',
    notes: 'Fast top-up between Palo Alto and SFO meetings',
    invoiceNumber: 'INV-SC-2026-0412',
    receiptFilename: 'supercharger-inv-0412.txt',
    receiptMimeType: 'text/plain',
    receiptData: sampleReceiptBase64,
    createdAt: charge2Start,
    updatedAt: charge2End,
  };

  await storage.upsertChargeSession(charge1);
  await storage.upsertChargeSession(charge2);

  // Seed 6 realistic DC fast-charge curve snapshots during demo-charge-dc-2
  const dcCurvePoints = [
    { frac: 0.0, soc: 18, powerKw: 148, energyAddedKwh: 0.5 },
    { frac: 0.2, soc: 32, powerKw: 135, energyAddedKwh: 10.5 },
    { frac: 0.4, soc: 48, powerKw: 112, energyAddedKwh: 22.0 },
    { frac: 0.6, soc: 62, powerKw: 84, energyAddedKwh: 31.5 },
    { frac: 0.8, soc: 75, powerKw: 58, energyAddedKwh: 38.8 },
    { frac: 1.0, soc: 82, powerKw: 42, energyAddedKwh: 42.5 },
  ];
  for (let i = 0; i < dcCurvePoints.length; i += 1) {
    const pt = dcCurvePoints[i]!;
    const ts = Math.round(charge2Start + (charge2End - charge2Start) * pt.frac);
    const voltage = 400;
    const currentA = Math.round((pt.powerKw * 1000) / voltage);
    await storage.saveSnapshot({
      id: `demo-dc-curve-snap-${i + 1}`,
      vehicleId: primary.id,
      timestamp: ts,
      source: 'poll',
      onlineState: 'online',
      battery: {
        soc: pt.soc,
        rangeKm: Number(((pt.soc / 100) * 533).toFixed(1)),
        capacityKwh: 75,
      },
      charging: {
        state: 'charging',
        powerKw: pt.powerKw,
        voltage,
        currentA,
        energyAddedKwh: pt.energyAddedKwh,
        chargeLimitSoc: 85,
        fastChargerPresent: true,
        fastChargerType: 'CCS',
      },
      location: {
        latitude: 37.563,
        longitude: -122.3255,
      },
    });
  }

  // --- Historical Drives (2 business, 1 private, 1 untagged) with GPS positions ---

  const driveSpecs: Array<{
    id: string;
    startOffsetMs: number;
    durationSec: number;
    startKm: number;
    distanceKm: number;
    startSoc: number;
    endSoc: number;
    energyUsedKwh: number;
    tag: Drive['tag'];
    startAddress: string;
    endAddress: string;
    notes: string | null;
  }> = [
    {
      id: 'demo-drive-biz-1',
      startOffsetMs: 2.5 * DAY, // After charge1 ($0.30/kWh)
      durationSec: 2100,
      startKm: 0,
      distanceKm: 28.4,
      startSoc: 80,
      endSoc: 73.8,
      energyUsedKwh: 4.65,
      tag: 'business',
      startAddress: 'San Francisco Financial District',
      endAddress: 'Palo Alto Client HQ',
      notes: 'Q2 architecture review with enterprise client',
    },
    {
      id: 'demo-drive-biz-2',
      startOffsetMs: 1.0 * DAY, // After charge2 ($0.46/kWh)
      durationSec: 1680,
      startKm: 4.2,
      distanceKm: 22.6,
      startSoc: 81,
      endSoc: 76.0,
      energyUsedKwh: 3.75,
      tag: 'business',
      startAddress: 'San Mateo Supercharger',
      endAddress: 'SFO Airport Cargo Terminal',
      notes: 'Hardware delivery & site inspection',
    },
    {
      id: 'demo-drive-private-1',
      startOffsetMs: 18 * HOUR,
      durationSec: 1200,
      startKm: 1.5,
      distanceKm: 14.2,
      startSoc: 76,
      endSoc: 72.9,
      energyUsedKwh: 2.33,
      tag: 'private',
      startAddress: 'San Francisco Marina',
      endAddress: 'Golden Gate Park',
      notes: 'Weekend coffee & park loop',
    },
    {
      id: 'demo-drive-untagged-1',
      startOffsetMs: 5 * HOUR,
      durationSec: 840,
      startKm: 8.0,
      distanceKm: 9.8,
      startSoc: 73,
      endSoc: 70.9,
      energyUsedKwh: 1.58,
      tag: 'untagged',
      startAddress: 'Mission Bay',
      endAddress: 'Embarcadero',
      notes: null,
    },
  ];

  let runningOdo = (primary.odometerKm ?? 18420) - 75;

  for (const spec of driveSpecs) {
    const startedAt = nowMs - spec.startOffsetMs;
    const endedAt = startedAt + spec.durationSec * 1000;
    const startPt = sampleRouteAtDistance(SCENIC_BAY_LOOP, spec.startKm);
    const endPt = sampleRouteAtDistance(SCENIC_BAY_LOOP, spec.startKm + spec.distanceKm);
    const startOdo = Number(runningOdo.toFixed(1));
    runningOdo += spec.distanceKm;
    const endOdo = Number(runningOdo.toFixed(1));

    const drive: Drive = {
      id: spec.id,
      vehicleId: primary.id,
      startedAt,
      endedAt,
      status: 'completed',
      startLatitude: startPt.latitude,
      startLongitude: startPt.longitude,
      startAddress: spec.startAddress,
      endLatitude: endPt.latitude,
      endLongitude: endPt.longitude,
      endAddress: spec.endAddress,
      startOdometerKm: startOdo,
      endOdometerKm: endOdo,
      distanceKm: spec.distanceKm,
      durationSec: spec.durationSec,
      startSoc: spec.startSoc,
      endSoc: spec.endSoc,
      energyUsedKwh: spec.energyUsedKwh,
      efficiencyWhPerKm: Number(((spec.energyUsedKwh * 1000) / spec.distanceKm).toFixed(1)),
      maxSpeedKmh: 108,
      avgSpeedKmh: Number(((spec.distanceKm / spec.durationSec) * 3600).toFixed(1)),
      outsideTempAvgC: 17.5,
      tag: spec.tag,
      notes: spec.notes,
      createdAt: startedAt,
      updatedAt: endedAt,
    };

    await storage.upsertDrive(drive);

    // Sample 14 GPS positions along the scenic loop so map polylines render smoothly
    const steps = 14;
    const positions: Position[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const frac = i / steps;
      const pt = sampleRouteAtDistance(SCENIC_BAY_LOOP, spec.startKm + spec.distanceKm * frac);
      positions.push({
        id: `${spec.id}-pos-${i}`,
        vehicleId: primary.id,
        driveId: spec.id,
        timestamp: Math.round(startedAt + spec.durationSec * 1000 * frac),
        latitude: pt.latitude,
        longitude: pt.longitude,
        heading: pt.heading,
        speedKmh: pt.speedKmh,
        powerKw: Number((16 + pt.speedKmh * 0.18).toFixed(1)),
        elevationM: pt.elevationM,
        soc: Number((spec.startSoc - (spec.startSoc - spec.endSoc) * frac).toFixed(1)),
        odometerKm: Number((startOdo + spec.distanceKm * frac).toFixed(2)),
      });
    }
    await storage.savePositions(positions);
  }

  // --- Geofences & Per-Location Tariffs ---

  const homeGeofence: Geofence = {
    id: 'demo-geofence-home',
    name: 'Home',
    latitude: 37.7749,
    longitude: -122.4194,
    radiusM: 250,
    tariffId: null,
    createdAt: nowMs - 14 * DAY,
    updatedAt: nowMs - 14 * DAY,
  };

  const officeGeofence: Geofence = {
    id: 'demo-geofence-office',
    name: 'Office',
    latitude: 37.4419,
    longitude: -122.143,
    radiusM: 350,
    tariffId: null,
    createdAt: nowMs - 14 * DAY,
    updatedAt: nowMs - 14 * DAY,
  };

  const homeTariff: Tariff = {
    id: 'demo-tariff-home',
    name: 'Home Overnight',
    currency: 'EUR',
    costPerKwh: 0.28,
    geofenceId: homeGeofence.id,
    isDefault: true,
    createdAt: nowMs - 14 * DAY,
    updatedAt: nowMs - 14 * DAY,
  };

  const officeTariff: Tariff = {
    id: 'demo-tariff-office',
    name: 'Office Free',
    currency: 'EUR',
    costPerKwh: 0.0,
    geofenceId: officeGeofence.id,
    isDefault: false,
    createdAt: nowMs - 14 * DAY,
    updatedAt: nowMs - 14 * DAY,
  };

  await storage.upsertGeofence(homeGeofence);
  await storage.upsertGeofence(officeGeofence);
  await storage.upsertTariff(homeTariff);
  await storage.upsertTariff(officeTariff);

  // --- Parking Sessions (Normal sleep vs Sentry vampire drain) ---

  const parkingSessions: ParkingSession[] = [
    {
      id: 'demo-park-sleep-1',
      vehicleId: primary.id,
      startedAt: nowMs - 4 * DAY,
      endedAt: nowMs - 4 * DAY + 11 * HOUR,
      status: 'completed',
      latitude: 37.7749,
      longitude: -122.4194,
      address: 'Home Garage · San Francisco, CA',
      geofenceId: homeGeofence.id,
      startSoc: 68.0,
      endSoc: 67.5,
      socLost: 0.5,
      durationSec: 11 * 3600,
      sentryActive: false,
      asleepDurationSec: 10.5 * 3600,
      createdAt: nowMs - 4 * DAY,
      updatedAt: nowMs - 4 * DAY + 11 * HOUR,
    },
    {
      id: 'demo-park-sentry-2',
      vehicleId: primary.id,
      startedAt: nowMs - 2 * DAY,
      endedAt: nowMs - 2 * DAY + 14 * HOUR,
      status: 'completed',
      latitude: 37.4419,
      longitude: -122.143,
      address: 'Palo Alto Public Garage',
      geofenceId: officeGeofence.id,
      startSoc: 74.0,
      endSoc: 69.8,
      socLost: 4.2,
      durationSec: 14 * 3600,
      sentryActive: true,
      asleepDurationSec: 0,
      createdAt: nowMs - 2 * DAY,
      updatedAt: nowMs - 2 * DAY + 14 * HOUR,
    },
    {
      id: 'demo-park-sleep-3',
      vehicleId: primary.id,
      startedAt: nowMs - 16 * HOUR,
      endedAt: nowMs - 6 * HOUR,
      status: 'completed',
      latitude: 37.7749,
      longitude: -122.4194,
      address: 'Home Garage · San Francisco, CA',
      geofenceId: homeGeofence.id,
      startSoc: 73.0,
      endSoc: 72.6,
      socLost: 0.4,
      durationSec: 10 * 3600,
      sentryActive: false,
      asleepDurationSec: 9.6 * 3600,
      createdAt: nowMs - 16 * HOUR,
      updatedAt: nowMs - 6 * HOUR,
    },
  ];

  for (const ps of parkingSessions) {
    await storage.upsertParkingSession(ps);
  }

  // --- Historical Snapshots (2 software versions & rated-range trend) ---

  const historicalSnapshots: CanonicalSnapshot[] = [
    {
      id: 'demo-hist-snap-1',
      vehicleId: primary.id,
      timestamp: nowMs - 30 * DAY,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 80, rangeKm: 427.2, capacityKwh: 75 },
      drive: { gear: 'P', speedKmh: 0, powerKw: 0, odometerKm: 17120.0 },
      software: { version: '2025.4.1', updateStatus: 'none' },
    },
    {
      id: 'demo-hist-snap-2',
      vehicleId: primary.id,
      timestamp: nowMs - 20 * DAY,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 75, rangeKm: 399.8, capacityKwh: 75 },
      drive: { gear: 'P', speedKmh: 0, powerKw: 0, odometerKm: 17560.0 },
      software: { version: '2025.4.1', updateStatus: 'available', updateVersion: '2025.8.6' },
    },
    {
      id: 'demo-hist-snap-3',
      vehicleId: primary.id,
      timestamp: nowMs - 10 * DAY,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 82, rangeKm: 436.2, capacityKwh: 75 },
      drive: { gear: 'P', speedKmh: 0, powerKw: 0, odometerKm: 18010.0 },
      software: { version: '2025.8.6', updateStatus: 'none' },
    },
    {
      id: 'demo-hist-snap-4',
      vehicleId: primary.id,
      timestamp: nowMs - 2 * DAY,
      source: 'poll',
      onlineState: 'online',
      battery: { soc: 76, rangeKm: 403.6, capacityKwh: 75 },
      drive: { gear: 'P', speedKmh: 0, powerKw: 0, odometerKm: 18390.0 },
      software: { version: '2025.8.6', updateStatus: 'none' },
    },
  ];

  for (const snap of historicalSnapshots) {
    await storage.saveSnapshot(snap);
  }

  // --- Alerts (1 unacknowledged software_update, 1 acknowledged low_soc) ---

  const alerts: AlertRecord[] = [
    {
      id: 'demo-alert-sw-1',
      vehicleId: primary.id,
      type: 'software_update',
      severity: 'info',
      title: 'Software Update Available',
      message: 'Vehicle software update (2025.14.3) is available for download.',
      acknowledged: false,
      acknowledgedAt: null,
      metadataJson: JSON.stringify({ updateVersion: '2025.14.3' }),
      createdAt: nowMs - 3 * HOUR,
    },
    {
      id: 'demo-alert-low-soc-2',
      vehicleId: primary.id,
      type: 'low_soc',
      severity: 'warning',
      title: 'Low Battery',
      message: 'Battery level dropped to 18% (below 20% threshold) before San Mateo Supercharger.',
      acknowledged: true,
      acknowledgedAt: nowMs - 1.5 * DAY,
      metadataJson: JSON.stringify({ soc: 18, threshold: 20 }),
      createdAt: nowMs - 1.6 * DAY,
    },
  ];

  for (const alert of alerts) {
    await storage.insertAlert(alert);
  }

  // --- Auto-Tag Rule (Home -> Office = business) ---

  const commuteRule: AutoTagRule = {
    id: 'demo-rule-commute',
    name: 'Home → Office Commute',
    tag: 'business',
    startGeofenceId: homeGeofence.id,
    endGeofenceId: officeGeofence.id,
    daysOfWeek: [1, 2, 3, 4, 5],
    startHour: 6,
    endHour: 11,
    priority: 10,
    enabled: true,
    createdAt: nowMs - 14 * DAY,
    updatedAt: nowMs - 14 * DAY,
  };
  await storage.upsertAutoTagRule(commuteRule);

  // --- Maintenance Record & Reminders ---

  const maintRecord: MaintenanceRecord = {
    id: 'demo-maint-rec-1',
    vehicleId: primary.id,
    category: 'tires',
    title: 'Tire Rotation & Alignment',
    performedAt: nowMs - 45 * DAY,
    odometerKm: 15200,
    cost: 120.0,
    currency: 'USD',
    notes: 'Rotated all four tires and checked tread depth (6.5 mm)',
    invoiceNumber: 'SVC-2026-0118',
    createdAt: nowMs - 45 * DAY,
    updatedAt: nowMs - 45 * DAY,
  };
  await storage.upsertMaintenanceRecord(maintRecord);

  const maintReminders: MaintenanceReminder[] = [
    {
      id: 'demo-maint-rem-1',
      vehicleId: primary.id,
      category: 'tires',
      title: 'Tire Rotation',
      intervalKm: 10_000,
      intervalDays: null,
      lastDoneOdometerKm: 15_200,
      lastDoneAt: nowMs - 45 * DAY,
      enabled: true,
      createdAt: nowMs - 45 * DAY,
      updatedAt: nowMs - 45 * DAY,
    },
    {
      id: 'demo-maint-rem-2',
      vehicleId: primary.id,
      category: 'filter',
      title: 'Cabin Air Filter Replacement',
      intervalKm: null,
      intervalDays: 365,
      lastDoneOdometerKm: 10_000,
      lastDoneAt: nowMs - 345 * DAY,
      enabled: true,
      createdAt: nowMs - 345 * DAY,
      updatedAt: nowMs - 345 * DAY,
    },
  ];
  for (const rem of maintReminders) {
    await storage.upsertMaintenanceReminder(rem);
  }

  await storage.setSetting(DEMO_SEEDED_KEY, JSON.stringify({ seededAt: nowMs }), nowMs);
}

type SimulatorVehicleInfo = Awaited<ReturnType<SimulatorProvider['listVehicles']>>[number];

/**
 * Saves one simulated vehicle and its first snapshot.
 */
async function saveDemoVehicle(
  storage: StorageAdapter,
  simulator: SimulatorProvider,
  info: SimulatorVehicleInfo,
  nowMs: number,
): Promise<Vehicle> {
  const vehicleId = `veh-${info.externalId}`;
  const caps = simulator.capabilities({
    id: vehicleId,
    providerId: simulator.id,
    externalId: info.externalId,
    vin: info.vin ?? null,
  });

  const batteryCapacity =
    typeof info.extensions?.batteryCapacityKwh === 'number'
      ? info.extensions.batteryCapacityKwh
      : 75;

  const vehicle: Vehicle = {
    id: vehicleId,
    providerId: simulator.id,
    externalId: info.externalId,
    vin: info.vin ?? null,
    displayName:
      (await storage.getVehicle(vehicleId))?.displayName ??
      (await freeVehicleName(storage, info.displayName, vehicleId)),
    make: info.make,
    model: info.model ?? null,
    year: info.year ?? null,
    trim: info.trim ?? null,
    color: info.color ?? null,
    capabilities: caps,
    onlineState: info.onlineState,
    state: info.onlineState === 'asleep' ? 'asleep' : 'parked',
    odometerKm: null,
    nominalBatteryCapacityKwh: batteryCapacity,
    lastSeenAt: nowMs,
    pollingProfile: 'frugal',
    pollingEnabled: true,
    createdAt: nowMs - 7 * 86_400_000,
    updatedAt: nowMs,
  };

  const snapshot = await simulator.getSnapshot(vehicle);
  snapshot.id = `snap-init-${vehicleId}`;
  vehicle.odometerKm = snapshot.drive?.odometerKm ?? null;
  vehicle.lastSeenAt = snapshot.timestamp;

  await storage.upsertVehicle(vehicle);
  await storage.saveSnapshot(snapshot);
  return vehicle;
}

/**
 * Brings an already-seeded demo database in line with the simulator's current
 * line-up: removes simulated cars the simulator no longer has (their history is
 * deleted with them) and adds new ones without history. Without this, a demo
 * database from an older version keeps a car the simulator cannot drive.
 */
async function reconcileDemoVehicles(
  storage: StorageAdapter,
  simulator: SimulatorProvider,
  infos: readonly SimulatorVehicleInfo[],
  existingVehicles: readonly Vehicle[],
  nowMs: number,
): Promise<void> {
  const known = new Set(infos.map((info) => info.externalId));
  for (const vehicle of existingVehicles) {
    if (vehicle.providerId === simulator.id && !known.has(vehicle.externalId)) {
      await storage.deleteVehicle(vehicle.id);
    }
  }
  const stored = new Set(
    existingVehicles
      .filter((vehicle) => vehicle.providerId === simulator.id)
      .map((vehicle) => vehicle.externalId),
  );
  for (const info of infos) {
    if (!stored.has(info.externalId)) {
      await saveDemoVehicle(storage, simulator, info, nowMs);
    }
  }
}
