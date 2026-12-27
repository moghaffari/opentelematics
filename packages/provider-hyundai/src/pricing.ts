import type { PricingModel } from '@opentelematics/core';

/**
 * Checks a day for all cars of one brand. The maker documents no limit but forbids overloading its
 * service, so this is our own careful pace. One check asks for up to five kinds of data.
 */
export const HYUNDAI_DAILY_CHECK_LIMIT = 100;

export const HYUNDAI_PRICING: PricingModel = {
  version: '2026-12-27',
  currency: 'USD',
  monthlyCreditUsd: 0,
  costPerCall: { vehicle_data: 0, wake_up: 0, command: 0, stream_signal: 0, vehicle_list: 0 },
  notes: 'The Vehicle Data API documents no price for private owners.',
};
