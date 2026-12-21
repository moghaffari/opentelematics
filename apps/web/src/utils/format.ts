import type { Capability, Vehicle, VehicleState } from '../types';

export function hasCapability(vehicle: Vehicle | null | undefined, cap: Capability): boolean {
  if (!vehicle) return false;
  return vehicle.capabilities.includes(cap);
}

export function hasAnyCapability(
  vehicle: Vehicle | null | undefined,
  caps: readonly Capability[],
): boolean {
  if (!vehicle) return false;
  return caps.some((c) => vehicle.capabilities.includes(c));
}

export function formatRelativeTime(timestampMs: number | null | undefined): string {
  if (!timestampMs) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatDateTime(timestampMs: number | null | undefined): string {
  if (!timestampMs) return '—';
  return new Date(timestampMs).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Start date and time, then the end time ("…, 13:58 – 14:51"); both dates when it crosses midnight. */
export function formatTimeWindow(fromMs: number, toMs: number | null | undefined): string {
  if (!toMs) return formatDateTime(fromMs);
  const sameDay = new Date(fromMs).toDateString() === new Date(toMs).toDateString();
  const end = sameDay
    ? new Date(toMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : formatDateTime(toMs);
  return `${formatDateTime(fromMs)} – ${end}`;
}

export function formatDateShort(timestampMs: number | null | undefined): string {
  if (!timestampMs) return '—';
  return new Date(timestampMs).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return '—';
  const mins = Math.floor(seconds / 60);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${remMins}m`;
}

export function formatNumber(value: number | null | undefined, decimals = 1): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCurrency(
  amount: number | null | undefined,
  currency = 'EUR',
  decimals = 2,
): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || 'EUR',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amount);
  } catch {
    return `${amount.toFixed(decimals)} ${currency}`;
  }
}

export function getStateBadgeStyle(state: VehicleState): {
  label: string;
  dot: string;
  bg: string;
  text: string;
} {
  switch (state) {
    case 'driving':
      return {
        label: 'Driving',
        dot: 'bg-cyan-400',
        bg: 'bg-cyan-500/15 border-cyan-500/30',
        text: 'text-cyan-300',
      };
    case 'charging':
      return {
        label: 'Charging',
        dot: 'bg-emerald-400',
        bg: 'bg-emerald-500/15 border-emerald-500/30',
        text: 'text-emerald-300',
      };
    case 'parked':
      return {
        label: 'Parked',
        dot: 'bg-amber-400',
        bg: 'bg-amber-500/15 border-amber-500/30',
        text: 'text-amber-300',
      };
    case 'asleep':
      return {
        label: 'Asleep',
        dot: 'bg-indigo-400',
        bg: 'bg-indigo-500/15 border-indigo-500/30',
        text: 'text-indigo-300',
      };
    case 'offline':
    default:
      return {
        label: 'Offline',
        dot: 'bg-zinc-500',
        bg: 'bg-zinc-500/15 border-zinc-500/30',
        text: 'text-zinc-400',
      };
  }
}
