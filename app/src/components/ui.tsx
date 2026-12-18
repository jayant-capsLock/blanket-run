import { useEffect, type CSSProperties, type ReactNode } from 'react';

/* Line icons in the mockup's 24px / 1.9 stroke style. */
const ICON_PATHS: Record<string, ReactNode> = {
  pin: (
    <>
      <path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  box: (
    <>
      <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
      <path d="M3 7.5 12 12l9-4.5M12 12v9" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  cold: <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 6.5l2.5-2M9.5 19.5l2.5-2 2.5 2" />,
  alert: (
    <>
      <path d="M12 7v6M12 17h.01" />
      <circle cx="12" cy="12" r="9" />
    </>
  ),
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  hand: (
    <path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10m0-1.5a1.5 1.5 0 0 1 3 0V11m0-.5a1.5 1.5 0 0 1 3 0V16a5 5 0 0 1-5 5h-1.5a5 5 0 0 1-4-2L4.5 14.5a1.5 1.5 0 0 1 2.3-1.9L9 15" />
  ),
  truck: (
    <>
      <path d="M2 6h11v10H2zM13 9h4l4 3v4h-8" />
      <circle cx="7" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  home: <path d="M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5h4v5" />,
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8" />
    </>
  ),
  back: <path d="M15 5l-7 7 7 7" />,
  nav: <path d="M12 3 4.5 20.5 12 16.5l7.5 4z" />,
  locate: (
    <>
      <circle cx="12" cy="12" r="3" />
      <circle cx="12" cy="12" r="7.5" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22" />
    </>
  ),
  blanket: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M3 10h18M3 14h18" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.6-4.4M4 13a8 8 0 0 0 14.6 4.4" />
      <path d="M5 4v3.2h3.2M19 20v-3.2h-3.2" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  down: <path d="m6 9 6 6 6-6" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5" />
    </>
  ),
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5h.01" />
    </>
  ),
};

export function Icon({
  name,
  size,
  className,
  style,
}: {
  name: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`ic${className ? ` ${className}` : ''}`}
      style={size ? { width: size, height: size, ...style } : style}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name] ?? null}
    </svg>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  tone = 'default',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  tone?: 'default' | 'warn' | 'good';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sheet-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet${tone !== 'default' ? ` ${tone}` : ''}`} role="dialog" aria-modal="true">
        <div className="grab" />
        <div className="sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="sub">{subtitle}</p> : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function Track({ pct, warn = false, label }: { pct: number; warn?: boolean; label?: string }) {
  const width = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div
      className={`track${warn ? ' warn' : ''}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <i style={{ width: `${width}%` }} />
    </div>
  );
}

export function Badge({
  children,
  tone = 'grey',
  icon,
}: {
  children: ReactNode;
  tone?: 'hot' | 'grey' | 'green';
  icon?: string;
}) {
  return (
    <span className={`badge ${tone}`}>
      {icon ? <Icon name={icon} size={13} /> : null}
      {children}
    </span>
  );
}

export function EmptyState({ icon = 'box', title, hint }: { icon?: string; title: string; hint?: string }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={22} />
      </div>
      <div>
        <strong>{title}</strong>
        {hint ? <p>{hint}</p> : null}
      </div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-row" role="status">
      <span className="spinner" aria-hidden="true" />
      {label ? <span>{label}</span> : null}
    </div>
  );
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
  return (
    <span className={`avatar${size === 'lg' ? ' lg' : ''}`} aria-hidden="true">
      {initials}
    </span>
  );
}

export function Stepper({
  value,
  min = 1,
  max,
  onChange,
  label,
  disabled = false,
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (v: number) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <div className="ctl" role="group" aria-label={label ?? 'Quantity'}>
      <button
        type="button"
        className="rb"
        disabled={disabled || value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={`Fewer ${label ?? ''}`.trim()}
      >
        −
      </button>
      <output aria-live="polite">{value}</output>
      <button
        type="button"
        className="rb"
        disabled={disabled || value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`More ${label ?? ''}`.trim()}
      >
        +
      </button>
    </div>
  );
}

/* ---------------------- Pile illustration (photo stand-in) ---------------- */

const PILE_PALETTES: [string, string, string, string][] = [
  ['#C0623B', '#D9A441', '#3F7F86', '#8A97B5'],
  ['#2F4A6B', '#7A3B3B', '#4C6B4A', '#555B66'],
  ['#E58AA0', '#6FB3D2', '#F0C14B', '#8C7BB5'],
  ['#B5654A', '#E0B050', '#5D8A66', '#6E7FA3'],
  ['#7D5A8C', '#D98E5F', '#4F8A8B', '#C9B458'],
];

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function PilePic({ seed, tag }: { seed: string; tag?: string }) {
  const h = hashSeed(seed);
  const p = PILE_PALETTES[h % PILE_PALETTES.length]!;
  const stitchMode = h % 3; // 0: clean folds, 1: some stitched, 2: all stitched
  const layer = (y: number, x: number, w: number, fill: string, i: number) => (
    <g key={y}>
      <rect x={x} y={y} width={w} height={24} rx="7" fill={fill} />
      <path
        d={`M${x + 10} ${y + 8}H${x + w - 10}M${x + 10} ${y + 16}H${x + w - 10}`}
        stroke="#fff"
        strokeOpacity=".35"
        strokeWidth="2"
        strokeLinecap="round"
      />
      {i < 3 && (stitchMode === 2 || (stitchMode === 1 && i % 2 === 0)) ? (
        <path
          d={`M${x + w / 2 + (i % 2 ? 4 : -4)} ${y + 3}V${y + 21}`}
          stroke="#fff"
          strokeOpacity=".5"
          strokeWidth="2"
        />
      ) : null}
    </g>
  );
  return (
    <div className="pic" role="img" aria-label={tag ? `Illustration of donated blankets at ${tag}` : 'Illustration of donated blankets'}>
      <svg viewBox="0 0 310 120" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <rect width="310" height="120" fill="#E6E0D4" />
        <rect y="96" width="310" height="24" fill="#CFC7B7" />
        <rect x="20" y="0" width="70" height="96" fill="#D8D1C2" />
        <ellipse cx="160" cy="118" rx="120" ry="6" fill="#000" opacity=".12" />
        {layer(92, 60, 190, p[0], 0)}
        {layer(66, 67, 182, p[1], 1)}
        {layer(40, 53, 174, p[2], 2)}
        {layer(14, 67, 166, p[3], 3)}
        <g transform="translate(240 70)">
          <rect x="0" y="0" width="46" height="46" rx="6" fill="#B79A6B" />
          <path d="M0 16H46M18 0V16" stroke="#8E7548" strokeWidth="2" />
        </g>
      </svg>
      {tag ? (
        <span className="tag">
          <Icon name="camera" size={13} />
          <span>{tag}</span>
        </span>
      ) : null}
    </div>
  );
}
