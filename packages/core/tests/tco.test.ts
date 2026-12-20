import { describe, expect, it } from 'vitest';
import {
  computeTcoReport,
  evaluateMaintenanceReminders,
  type ChargeSession,
  type Drive,
  type MaintenanceRecord,
  type MaintenanceReminder,
} from '../src/index.js';

describe('WP-22 TCO & Maintenance Reminders', () => {
  it('computes EV TCO, ICE fuel savings, CO2 avoided, and maintenance category breakdown', () => {
    const drives: Drive[] = [
      {
        id: 'd1',
        vehicleId: 'veh-1',
        startedAt: 1,
        endedAt: 2,
        status: 'completed',
        distanceKm: 1000,
        durationSec: 36000,
        tag: 'private',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const charges: ChargeSession[] = [
      {
        id: 'c1',
        vehicleId: 'veh-1',
        startedAt: 1,
        endedAt: 2,
        status: 'completed',
        energyAddedKwh: 180,
        maxPowerKw: 11,
        chargerType: 'ac',
        durationSec: 10000,
        cost: 45,
        currency: 'EUR',
        tag: 'private',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const records: MaintenanceRecord[] = [
      {
        id: 'm1',
        vehicleId: 'veh-1',
        category: 'filter',
        title: 'Cabin Air Filter',
        performedAt: 1,
        odometerKm: 20000,
        cost: 35,
        currency: 'EUR',
        notes: null,
        invoiceNumber: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const report = computeTcoReport({
      vehicle: { id: 'veh-1' },
      drives,
      charges,
      maintenanceRecords: records,
      iceLitersPer100Km: 7.5, // 75 L for 1000 km
      fuelPricePerLiter: 1.8, // 135 EUR ICE fuel
      currency: 'EUR',
    });

    expect(report.totalDistanceKm).toBe(1000);
    expect(report.totalChargingCost).toBe(45);
    expect(report.totalMaintenanceCost).toBe(35);
    expect(report.totalEvCost).toBe(80);
    expect(report.costPerKm).toBe(0.08);
    expect(report.estimatedIceFuelCost).toBe(135);
    expect(report.estimatedSavingsVsIce).toBe(55);
    expect(report.co2AvoidedKg).toBe(173.3);
    expect(report.categoryBreakdown.filter).toBe(35);
    expect(report.categoryBreakdown.tires).toBe(0);
  });

  it('evaluates maintenance reminders as ok, due_soon, and overdue', () => {
    const now = Date.UTC(2026, 6, 1, 0, 0, 0);
    const dayMs = 86_400_000;

    const reminders: MaintenanceReminder[] = [
      {
        id: 'r-ok',
        vehicleId: 'veh-1',
        category: 'tires',
        title: 'Tire Rotation',
        intervalKm: 10000,
        intervalDays: null,
        lastDoneOdometerKm: 15000,
        lastDoneAt: now - 30 * dayMs,
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'r-soon',
        vehicleId: 'veh-1',
        category: 'filter',
        title: 'Cabin Filter',
        intervalKm: null,
        intervalDays: 365,
        lastDoneOdometerKm: null,
        lastDoneAt: now - 350 * dayMs, // 15 days remaining -> due_soon
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'r-overdue',
        vehicleId: 'veh-1',
        category: 'inspection',
        title: 'Brake Fluid Check',
        intervalKm: 20000,
        intervalDays: null,
        lastDoneOdometerKm: 0,
        lastDoneAt: null,
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const evaluated = evaluateMaintenanceReminders(reminders, 21000, now);
    expect(evaluated[0]).toMatchObject({ id: 'r-ok', dueStatus: 'ok', remainingKm: 4000 });
    expect(evaluated[1]).toMatchObject({ id: 'r-soon', dueStatus: 'due_soon', remainingDays: 15 });
    expect(evaluated[2]).toMatchObject({ id: 'r-overdue', dueStatus: 'overdue', remainingKm: -1000 });
  });
});
