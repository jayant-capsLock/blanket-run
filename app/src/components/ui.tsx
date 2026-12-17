import { useEffect, type CSSProperties, type ReactNode } from 'react';

const ICON_PATHS: Record<string, ReactNode> = {
  flame: (
    <path d="M12 3c.6 2.6 3 4 4.4 6.1a7 7 0 1 1-11.6 1.2C5.7 8.4 9.2 7.4 12 3Zm0 17a3.4 3.4 0 0 0 3.3-3.6c-.1-1.6-1.2-2.6-3.3-4.7-2.1 2.1-3.2 3.1-3.3 4.7A3.4 3.4 0 0 0 12 20Z" />
  ),
  pin: (
    <>
      <path d="M12 21s6.5-5.4 6.5-10.5a6.5 6.5 0 1 0-13 0C5.5 15.6 12 21 12 21Z" />
      <circle cx="12" cy="10.3" r="2.3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  check: <path d="m5 12.5 4.2 4.2L19 7" />,
  alert: (
    <>
      <path d="M12 4 2.8 20h18.4L12 4Z" />
      <path d="M12 10v4.5M12 17.3v.2" />
    </>
  ),
  box: (
    <>
      <path d="m4 8 8-4 8 4v8l-8 4-8-4V8Z" />
      <path d="m4 8 8 4 8-4M12 12v8" />
    </>
  ),
  arrow: <path d="M4 12h15m-5.5-5.5L19 12l-5.5 5.5" />,
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14.6-4.4M4 13a8 8 0 0 0 14.6 4.4" />
      <path d="M5 4v3.2h3.2M19 20v-3.2h-3.2" />
    </>
  ),
  x: <path d="m6 6 12 12M18 6 6 18" />,
  truck: (
    <>
      <path d="M3 6h11v10H3zM14 9h4l3 3v4h-7V9Z" />
      <circle cx="7" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
    </>
  ),
  home: (
    <>
      <path d="m3 11 9-7 9 7" />
      <path d="M5.5 9.5V20h13V9.5" />
    </>
  ),
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20.5c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5" />
    </>
  ),
  chevron: <path d="m9 5 7 7-7 7" />,
};

export function Icon({ name, size = 18, className }: { name: keyof typeof ICON_PATHS | string; size?: number; className?: string }) {
  return (
    <svg
      className={`icon ${className ?? ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[name] ?? null}
    </svg>
  );
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  tone = 'default',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  tone?: 'default' | 'warn' | 'good';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="sheet-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet sheet-${tone}`} role="dialog" aria-modal="true">
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function NeedBar({ delivered, committed, needed }: { delivered: number; committed: number; needed: number }) {
  const total = Math.max(1, needed);
  const d = Math.min(100, (delivered / total) * 100);
  const c = Math.min(100 - d, (committed / total) * 100);
  return (
    <div className="needbar" role="img" aria-label={`${delivered} delivered, ${committed} promised, of ${needed} needed`}>
      <span className="needbar-delivered" style={{ width: `${d}%` }} />
      <span className="needbar-committed" style={{ width: `${c}%` }} />
    </div>
  );
}

export function ScoreRing({ score, size = 52 }: { score: number; size?: number }) {
  const tone = score >= 65 ? 'hot' : score >= 45 ? 'warm' : 'cool';
  return (
    <div
      className={`score-ring tone-${tone}`}
      style={{ width: size, height: size, ['--score' as any]: `${score * 3.6}deg` } as CSSProperties}
      title={`Urgency score ${score} / 100`}
    >
      <span>{score}</span>
    </div>
  );
}

export function Pill({
  children,
  tone = 'neutral',
  icon,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'hot' | 'warm' | 'good' | 'cool' | 'muted';
  icon?: string;
}) {
  return (
    <span className={`pill pill-${tone}`}>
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
    <div className="spinner-row">
      <span className="spinner" />
      {label ? <span>{label}</span> : null}
    </div>
  );
}
