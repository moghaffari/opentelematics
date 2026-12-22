import type { PricingModel } from '@opentelematics/core';

/** Requests a day for each BMW account, reset at 00:00 UTC (BMW CarData Integration Guide 1.6). */
export const BMW_DAILY_REQUEST_LIMIT = 50;

export const BMW_PRICING: PricingModel = {
  version: '2026-07-30',
  currency: 'USD',
  monthlyCreditUsd: 0,
  costPerCall: { vehicle_data: 0, wake_up: 0, command: 0, stream_signal: 0, vehicle_list: 0 },
  notes: 'BMW CarData is free for personal use, with 50 requests a day per account.',
};
