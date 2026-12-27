import {
  BatteryCharging,
  Bot,
  Bell,
  Database,
  DollarSign,
  FileSpreadsheet,
  Gauge,
  HeartPulse,
  KeyRound,
  LogOut,
  MapPin,
  Menu,
  Route,
  Share2,
  ShieldCheck,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import type { AuthUserView, NavTab, Vehicle } from '../types';
import { getStateBadgeStyle } from '../utils/format';
import { IS_STATIC_DEMO } from '../utils/env';
import { VehicleIcon } from './VehicleIcon';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  vehicles: Vehicle[];
  selectedVehicleId: string | null;
  onSelectVehicle: (id: string) => void;
  user: AuthUserView;
  demoMode: boolean;
  unacknowledgedAlertsCount: number;
  sseConnected: boolean;
  onSignOut: () => void;
}

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Gauge }[] = [
  { id: 'dashboard', label: 'Live Dashboard', icon: Gauge },
  { id: 'drives', label: 'Drives & Logbook', icon: Route },
  { id: 'charges', label: 'Charging & Receipts', icon: BatteryCharging },
  { id: 'tax-report', label: 'Tax Report', icon: FileSpreadsheet },
  { id: 'health', label: 'Battery & Health', icon: HeartPulse },
  { id: 'maintenance', label: 'Maintenance & TCO', icon: Wrench },
  { id: 'places', label: 'Places & Tariffs', icon: MapPin },
  { id: 'year-share', label: 'Year & Share', icon: Share2 },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'budget', label: 'API Budget', icon: DollarSign },
  { id: 'onboarding', label: 'Tesla Setup', icon: KeyRound },
  { id: 'volvo-onboarding', label: 'Volvo Setup', icon: KeyRound },
  { id: 'bmw-onboarding', label: 'BMW Setup', icon: KeyRound },
  { id: 'hyundai-onboarding', label: 'Hyundai & Kia Setup', icon: KeyRound },
  { id: 'ai-setup', label: 'AI Assistants', icon: Bot },
  { id: 'settings', label: 'Data & Security', icon: Database },
];

/** The public demo cannot connect a real car, so it must not ask visitors for API credentials. */
const VISIBLE_NAV_ITEMS = IS_STATIC_DEMO
  ? NAV_ITEMS.filter(
      (item) =>
        ![
          'onboarding',
          'volvo-onboarding',
          'bmw-onboarding',
          'hyundai-onboarding',
          'ai-setup',
        ].includes(item.id),
    )
  : NAV_ITEMS;

export function Sidebar({
  activeTab,
  onSelectTab,
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  user,
  demoMode,
  unacknowledgedAlertsCount,
  sseConnected,
  onSignOut,
}: SidebarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navContent = (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className="p-4 border-b border-zinc-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold text-sm tracking-tight text-zinc-100">OpenTelematics</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-emerald-400 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              Read-Only Portal
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Multi-Vehicle Selector */}
      <div className="p-3 border-b border-zinc-800/80 space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 px-1 flex items-center justify-between gap-2">
          <span>Vehicles ({vehicles.length})</span>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                sseConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
              }`}
              title={sseConnected ? 'Connected to real-time SSE stream' : 'Reconnecting to SSE stream…'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  sseConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {sseConnected ? 'Live SSE' : 'Reconnecting…'}
            </span>
            {demoMode && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                DEMO
              </span>
            )}
          </div>
        </div>
        {vehicles.length === 0 ? (
          <div className="text-xs text-zinc-500 px-2 py-2 bg-zinc-900/60 rounded-xl border border-zinc-800/80">
            No vehicles connected yet.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
            {vehicles.map((v) => {
              const selected = v.id === selectedVehicleId;
              const badge = getStateBadgeStyle(v.state);
              const soc = v.latestSnapshot?.battery?.soc;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    onSelectVehicle(v.id);
                    setMobileOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl border transition cursor-pointer ${
                    selected
                      ? 'bg-zinc-800/90 border-emerald-500/40 text-zinc-100'
                      : 'bg-zinc-900/50 border-zinc-800/70 text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <VehicleIcon model={v.model} make={v.make} color={v.color} size="sm" />
                      <span className="text-xs font-semibold truncate">{v.displayName}</span>
                    </div>
                    {soc != null && (
                      <span className="text-xs font-mono font-semibold text-emerald-400 shrink-0">
                        {Math.round(soc)}%
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between mt-1 text-[11px] text-zinc-500">
                    <span className="truncate">
                      {v.make} {v.model ?? ''}
                    </span>
                    <span className={`inline-flex items-center gap-1 ${badge.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                      {badge.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {VISIBLE_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                active
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 border border-transparent'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="flex-1 text-left">{item.label}</span>
              {item.id === 'alerts' && unacknowledgedAlertsCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-500 text-white leading-none">
                  {unacknowledgedAlertsCount > 99 ? '99+' : unacknowledgedAlertsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer / User */}
      <div className="p-3 border-t border-zinc-800/80 space-y-2">
        <div className="px-2.5 py-2 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-200 truncate">{user.displayName}</span>
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
              {user.role}
            </span>
          </div>
          <div className="text-[11px] text-zinc-500 truncate mt-0.5">{user.email}</div>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 border border-zinc-800/80 transition cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
        <a
          href="https://github.com/moghaffari/opentelematics"
          target="_blank"
          rel="noopener noreferrer"
          className="block text-center text-[11px] text-zinc-500 hover:text-zinc-300"
        >
          Source code (AGPL-3.0)
        </a>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className="lg:hidden sticky top-0 z-30 bg-zinc-950/90 backdrop-blur border-b border-zinc-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Zap className="w-4 h-4" />
          </div>
          <span className="font-bold text-sm">OpenTelematics</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-200"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-zinc-950 border-r border-zinc-800 h-full z-50">
            {navContent}
          </aside>
        </div>
      )}

      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-68 shrink-0 bg-zinc-950 border-r border-zinc-800/80 h-screen sticky top-0">
        {navContent}
      </aside>
    </>
  );
}
