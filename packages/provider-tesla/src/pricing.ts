import type { ApiCallType, PricingModel } from '@opentelematics/core';
import pricingData from './pricing.json' with { type: 'json' };

export const TESLA_FLEET_PRICING: PricingModel = {
  version: pricingData.version,
  currency: 'USD',
  monthlyCreditUsd: pricingData.monthlyCreditUsd,
  costPerCall: {
    vehicle_data: pricingData.costPerCall.vehicle_data,
    wake_up: pricingData.costPerCall.wake_up,
    command: pricingData.costPerCall.command,
    stream_signal: pricingData.costPerCall.stream_signal,
    vehicle_list: pricingData.costPerCall.vehicle_list,
  },
  notes: pricingData.notes,
};

export function getTeslaCallCostUsd(callType: ApiCallType): number {
  return TESLA_FLEET_PRICING.costPerCall[callType];
}
