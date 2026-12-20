export interface PaintPreset {
  name: string;
  hex: string;
}

export const VEHICLE_PAINT_PRESETS: readonly PaintPreset[] = [
  { name: 'Pearl White', hex: '#f1f5f9' },
  { name: 'Stealth Grey', hex: '#52525b' },
  { name: 'Quicksilver', hex: '#a1a1aa' },
  { name: 'Solid Black', hex: '#18181b' },
  { name: 'Deep Blue', hex: '#1d4ed8' },
  { name: 'Ultra Red', hex: '#dc2626' },
  { name: 'Stainless Steel', hex: '#cbd5e1' },
];

export const TESLA_MODEL_PRESETS = [
  'Model 3',
  'Model Y',
  'Model S',
  'Model X',
  'Cybertruck',
  'Roadster',
  'Semi',
] as const;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

export function resolveVehiclePaint(color?: string | null): {
  fill: string;
  stroke: string;
  isDark: boolean;
} {
  const raw = color?.trim();
  if (!raw) {
    return { fill: '#e2e8f0', stroke: '#94a3b8', isDark: false };
  }

  if (HEX_COLOR_RE.test(raw)) {
    const isDark = isHexDark(raw);
    return {
      fill: raw,
      stroke: isDark ? '#52525b' : 'rgba(255,255,255,0.28)',
      isDark,
    };
  }

  const normalized = raw.toLowerCase();
  if (normalized.includes('white')) {
    return { fill: '#f1f5f9', stroke: '#cbd5e1', isDark: false };
  }
  if (normalized.includes('black') || normalized.includes('obsidian')) {
    return { fill: '#18181b', stroke: '#52525b', isDark: true };
  }
  if (
    normalized.includes('quicksilver') ||
    (normalized.includes('silver') && !normalized.includes('midnight'))
  ) {
    return { fill: '#a1a1aa', stroke: '#d4d4d8', isDark: false };
  }
  if (
    normalized.includes('midnight') ||
    normalized.includes('stealth') ||
    normalized.includes('grey') ||
    normalized.includes('gray')
  ) {
    return { fill: '#52525b', stroke: '#71717a', isDark: false };
  }
  if (normalized.includes('blue')) {
    return { fill: '#1d4ed8', stroke: '#3b82f6', isDark: false };
  }
  if (normalized.includes('green') || normalized.includes('sage')) {
    return { fill: '#5f7a61', stroke: '#7f9a80', isDark: false };
  }
  if (normalized.includes('red') || normalized.includes('cherry') || normalized.includes('crimson')) {
    return { fill: '#dc2626', stroke: '#ef4444', isDark: false };
  }
  if (normalized.includes('stainless') || normalized.includes('cyber') || normalized.includes('steel')) {
    return { fill: '#cbd5e1', stroke: '#94a3b8', isDark: false };
  }

  return { fill: '#52525b', stroke: '#71717a', isDark: false };
}

function isHexDark(hex: string): boolean {
  const clean = hex.slice(1);
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return r * 0.299 + g * 0.587 + b * 0.114 < 55;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return r * 0.299 + g * 0.587 + b * 0.114 < 55;
  }
  return false;
}

type AssetModelKey = 'models' | 'model3' | 'modelx' | 'modely' | 'cybertruck' | 'roadster' | 'semi';
type SilhouetteKind = AssetModelKey | 'generic';

function resolveSilhouette(model?: string | null): SilhouetteKind {
  const m = (model ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!m) return 'generic';
  if (m.includes('cybertruck') || m.includes('cyber')) return 'cybertruck';
  if (m.includes('roadster')) return 'roadster';
  if (m.includes('semi')) return 'semi';
  if (m === 'model3' || m === '3' || m.includes('model3')) return 'model3';
  if (m === 'modely' || m === 'y' || m.includes('modely')) return 'modely';
  if (m === 'models' || m === 's' || m.includes('models')) return 'models';
  if (m === 'modelx' || m === 'x' || m.includes('modelx')) return 'modelx';
  return 'generic';
}

interface VehicleIconProps {
  model?: string | null;
  make?: string | null;
  color?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'w-11 h-6',
  md: 'w-20 h-11',
  lg: 'w-36 h-20',
};

export function VehicleIcon({
  model,
  color,
  size = 'md',
  className = '',
}: VehicleIconProps) {
  const kind = resolveSilhouette(model);
  const paint = resolveVehiclePaint(color ?? (kind === 'cybertruck' ? 'Stainless Steel' : null));

  if (kind !== 'generic') {
    const maskUrl = `${import.meta.env.BASE_URL}vehicles/${kind}-mask.png`;
    const linesUrl = `${import.meta.env.BASE_URL}vehicles/${kind}-lines.png`;

    return (
      <div
        role="img"
        aria-label={model ? `${model} icon` : 'Tesla vehicle icon'}
        className={`relative shrink-0 select-none ${SIZE_CLASSES[size]} ${className}`}
      >
        {/* Layer 1: Paintable car body mask */}
        <div
          className="absolute inset-0 transition-colors duration-300"
          style={{
            backgroundColor: paint.fill,
            WebkitMaskImage: `url(${maskUrl})`,
            maskImage: `url(${maskUrl})`,
            WebkitMaskSize: 'contain',
            maskSize: 'contain',
            WebkitMaskRepeat: 'no-repeat',
            maskRepeat: 'no-repeat',
            WebkitMaskPosition: 'center',
            maskPosition: 'center',
          }}
        />
        {/* Layer 2: Crisp extracted line-art overlay (inverted gently on Solid Black so details pop) */}
        <img
          src={linesUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="absolute inset-0 w-full h-full object-contain pointer-events-none"
          style={
            paint.isDark
              ? { filter: 'invert(0.85) contrast(1.1)', opacity: 0.78 }
              : { opacity: 0.94 }
          }
        />
      </div>
    );
  }

  // Generic modern EV silhouette for non-Tesla brands (e.g. Volvo EX40)
  return (
    <svg
      viewBox="0 0 120 52"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${SIZE_CLASSES[size]} shrink-0 ${className}`}
      aria-label={model ? `${model} silhouette` : 'Electric vehicle silhouette'}
    >
      <ellipse cx="60" cy="46.5" rx="48" ry="2.5" fill="rgba(0,0,0,0.45)" />
      <g>
        <path
          d="M12 35.5 C12 29 17 24.5 27 23 L42 13.5 L86 13.5 L104 23 C108 25 109 29.5 108 35.5 L99 37.5 C97 31 84 31 82 37.5 L39 37.5 C37 31 24 31 22 37.5 Z"
          fill={paint.fill}
          stroke={paint.stroke}
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M32 22.8 L44 15.5 L83 15.5 L94 22.8 Z"
          fill="#09090b"
          stroke="#27272a"
          strokeWidth="0.8"
        />
        <rect x="13" y="26.5" width="6" height="2.5" rx="1" fill="#e0f2fe" />
        <rect x="102" y="25" width="5" height="2.5" rx="1" fill="#ef4444" />
        <Wheel cx={30.5} cy={37.5} r={7.8} />
        <Wheel cx={90.5} cy={37.5} r={7.8} />
      </g>
    </svg>
  );
}

function Wheel({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="#09090b" stroke="#27272a" strokeWidth="1.2" />
      <circle cx={cx} cy={cy} r={r * 0.56} fill="#27272a" stroke="#71717a" strokeWidth="0.9" />
      <circle cx={cx} cy={cy} r={r * 0.18} fill="#a1a1aa" />
    </g>
  );
}
