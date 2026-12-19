import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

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
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  edit: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="m13.5 6.5 4 4" />
    </>
  ),
  logout: (
    <>
      <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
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
  origin = null,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  tone?: 'default' | 'warn' | 'good';
  /** Viewport point the sheet should grow from (e.g. the button that opened it). */
  origin?: { x: number; y: number } | null;
}) {
  const reduced = usePrefersReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [fromOrigin, setFromOrigin] = useState<CSSProperties | undefined>(undefined);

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

  // Origin-aware menu: measure where the sheet lands, then set transform-origin to the
  // viewport point that opened it so the sheet visibly grows out of that control.
  useLayoutEffect(() => {
    if (!open) {
      setFromOrigin(undefined);
      return;
    }
    if (!origin || reduced || !sheetRef.current) {
      setFromOrigin(undefined);
      return;
    }
    const rect = sheetRef.current.getBoundingClientRect();
    const ox = Math.max(0, Math.min(rect.width, origin.x - rect.left));
    const oy = Math.max(0, Math.min(rect.height, origin.y - rect.top));
    setFromOrigin({ transformOrigin: `${ox}px ${oy}px` });
  }, [open, origin, reduced]);

  if (!open) return null;
  return (
    <div className="sheet-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={sheetRef}
        className={`sheet${tone !== 'default' ? ` ${tone}` : ''}${fromOrigin ? ' from-origin' : ''}`}
        style={fromOrigin}
        role="dialog"
        aria-modal="true"
      >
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

/* ============================================================================
 * Interaction primitives — all motion here is driven by CSS transitions or
 * requestAnimationFrame, disabled by both prefers-reduced-motion (JS check +
 * global CSS rule) and never required to use the control.
 * ========================================================================== */

const clampNum = (min: number, max: number, n: number) => Math.max(min, Math.min(max, n));

/** Subscribe to the OS "reduce motion" setting (also read once for the first render). */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

/* ------------------------------ Skeleton handoff -------------------------- */

export function Skeleton({
  width,
  height = 14,
  radius = 8,
  className = '',
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={`skeleton${className ? ` ${className}` : ''}`}
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden="true"
    />
  );
}

/** First-load placeholder that mirrors the board layout; content hands off with `.handoff-in`. */
export function BoardSkeleton({ label = 'Loading the board' }: { label?: string }) {
  return (
    <div className="login skeleton-screen" role="status" aria-live="polite" aria-label={label}>
      <div className="login-brand">
        <span className="logo big">
          <Icon name="blanket" size={22} />
        </span>
        Blanket Run
      </div>
      <Skeleton width={220} height={26} radius={10} />
      <div className="mt-12">
        <Skeleton width="72%" height={15} />
      </div>
      <div className="mt-8">
        <Skeleton width="56%" height={15} />
      </div>
      <div className="skel-card mt-24">
        <Skeleton width="100%" height={104} radius={14} />
        <div className="row between mt-12">
          <Skeleton width={84} height={22} radius={999} />
          <Skeleton width={96} height={16} />
        </div>
        <div className="mt-12">
          <Skeleton width="82%" height={20} radius={7} />
        </div>
        <div className="mt-8">
          <Skeleton width="60%" height={14} />
        </div>
        <div className="skel-bar mt-12">
          <Skeleton width="100%" height={42} radius={12} />
        </div>
      </div>
      <div className="skel-card mt-12">
        <div className="row between">
          <Skeleton width={72} height={22} radius={999} />
          <Skeleton width={80} height={16} />
        </div>
        <div className="mt-12">
          <Skeleton width="70%" height={19} radius={7} />
        </div>
        <div className="mt-8">
          <Skeleton width="88%" height={14} />
        </div>
      </div>
      <span className="sr-only">{label}…</span>
    </div>
  );
}

/* ------------------------------ Glide tabs (tap pill glide) --------------- */

export interface GlideTab<T extends string> {
  id: T;
  label: ReactNode;
  icon?: string;
  badge?: number;
}

export function GlideTabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  className = '',
  pillInset = 0,
}: {
  tabs: GlideTab<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
  /** Inset the sliding pill inside each tab's hit box (px). */
  pillInset?: number;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const el = root.querySelector<HTMLElement>(`[data-glide-id="${value}"]`);
    if (!el) return;
    setPill({ left: el.offsetLeft + pillInset, width: Math.max(0, el.offsetWidth - pillInset * 2) });
  }, [value, pillInset]);

  useLayoutEffect(() => {
    measure();
    const root = rootRef.current;
    let ro: ResizeObserver | null = null;
    if (root && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(root);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  // Inter loads after first paint; tab widths shift, so re-measure once fonts are ready.
  useEffect(() => {
    let alive = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready
        .then(() => {
          if (alive) measure();
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [measure]);

  const index = Math.max(0, tabs.findIndex((t) => t.id === value));
  function step(dir: 1 | -1) {
    if (tabs.length === 0) return;
    const next = tabs[(index + dir + tabs.length) % tabs.length]!;
    onChange(next.id);
    window.requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-glide-id="${next.id}"]`)?.focus();
    });
  }

  return (
    <div
      ref={rootRef}
      className={`glide${className ? ` ${className}` : ''}`}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          step(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          step(-1);
        }
      }}
    >
      {pill ? (
        <span
          className="glide-pill"
          style={{ width: pill.width, transform: `translateX(${pill.left}px)` }}
          aria-hidden="true"
        />
      ) : null}
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            data-glide-id={t.id}
            className={`${className?.includes('tabs') ? 'tab' : 'glide-tab'}${on ? ' on' : ''}`}
            onClick={() => {
              if (!on) onChange(t.id);
            }}
          >
            {t.icon ? <Icon name={t.icon} /> : null}
            <span>{t.label}</span>
            {t.badge ? <span className="count">{t.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------ Squash toggle ----------------------------- */

export function SquashToggle<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: {
  options: { id: T; label: string; icon?: string }[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const [down, setDown] = useState(false);

  const measure = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const el = root.querySelector<HTMLElement>(`[data-squash-id="${value}"]`);
    if (!el) return;
    setPill({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value]);

  useLayoutEffect(() => {
    measure();
    const root = rootRef.current;
    let ro: ResizeObserver | null = null;
    if (root && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(root);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  return (
    <div
      ref={rootRef}
      className={`squash${className ? ` ${className}` : ''}`}
      role="radiogroup"
      aria-label={ariaLabel}
      onPointerDown={() => setDown(true)}
      onPointerUp={() => setDown(false)}
      onPointerCancel={() => setDown(false)}
      onPointerLeave={() => setDown(false)}
    >
      {pill ? (
        <span
          className={`squash-pill${down ? ' down' : ''}`}
          style={{ width: pill.width, transform: `translateX(${pill.left}px)` }}
          aria-hidden="true"
        />
      ) : null}
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-squash-id={o.id}
            className={`sq-opt${on ? ' on' : ''}`}
            onClick={() => {
              if (!on) onChange(o.id);
            }}
          >
            {o.icon ? <Icon name={o.icon} size={14} /> : null}
            <span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------ Magnetic wrapper --------------------------- */

export function Magnetic({
  children,
  strength = 0.26,
  max = 9,
  block = false,
  className = '',
}: {
  children: ReactNode;
  strength?: number;
  max?: number;
  block?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (reduced || e.pointerType === 'touch') return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    el.style.setProperty('--mx', `${clampNum(-max, max, dx * strength).toFixed(1)}px`);
    el.style.setProperty('--my', `${clampNum(-max, max, dy * strength * 0.75).toFixed(1)}px`);
    el.classList.add('magnet-on');
  };
  const reset = () => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('magnet-on');
    el.style.setProperty('--mx', '0px');
    el.style.setProperty('--my', '0px');
  };

  return (
    <div
      ref={ref}
      className={`magnetic${block ? ' block' : ''}${className ? ` ${className}` : ''}`}
      onPointerMove={move}
      onPointerLeave={reset}
      onPointerCancel={reset}
      onBlur={reset}
    >
      {children}
    </div>
  );
}

/* ------------------------------ Progress button ---------------------------- */

export function ProgressButton({
  children,
  onClick,
  className = 'btn primary',
  disabled = false,
  loadingLabel,
  successLabel = 'Done',
  ariaLabel,
  resetMs = 850,
}: {
  children: ReactNode;
  /** Resolve to continue to the success state; return false or throw to stay on the form. */
  onClick: () => Promise<unknown> | unknown;
  className?: string;
  disabled?: boolean;
  loadingLabel?: string;
  successLabel?: string;
  ariaLabel?: string;
  resetMs?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle');
  const [pct, setPct] = useState(0);
  const creep = useRef<number | null>(null);
  const doneTimer = useRef<number | null>(null);

  const clear = () => {
    if (creep.current) window.clearInterval(creep.current);
    if (doneTimer.current) window.clearTimeout(doneTimer.current);
    creep.current = null;
    doneTimer.current = null;
  };
  useEffect(() => clear, []);

  async function run() {
    if (phase !== 'idle' || disabled) return;
    setPhase('busy');
    setPct(6);
    creep.current = window.setInterval(() => {
      setPct((p) => (p >= 88 ? p : p + Math.max(1, (88 - p) * 0.14)));
    }, reduced ? 240 : 70);
    let ok = true;
    try {
      const out = await onClick();
      if (out === false) ok = false;
    } catch {
      ok = false;
    }
    if (creep.current) window.clearInterval(creep.current);
    creep.current = null;
    if (!ok) {
      setPhase('idle');
      setPct(0);
      return;
    }
    setPct(100);
    setPhase('done');
    doneTimer.current = window.setTimeout(
      () => {
        setPhase('idle');
        setPct(0);
      },
      reduced ? 350 : resetMs,
    );
  }

  return (
    <button
      type="button"
      className={`progress-btn ${className}${phase !== 'idle' ? ` is-${phase}` : ''}`}
      disabled={disabled || phase !== 'idle'}
      aria-label={ariaLabel}
      aria-busy={phase === 'busy'}
      onClick={() => void run()}
    >
      {phase !== 'idle' ? <span className="pb-fill" style={{ width: `${pct}%` }} aria-hidden="true" /> : null}
      <span className="pb-label">
        {phase === 'busy' ? (
          <span className="pb-spin" aria-hidden="true" />
        ) : phase === 'done' ? (
          <Icon name="check" size={17} />
        ) : null}
        <span>{phase === 'busy' ? (loadingLabel ?? children) : phase === 'done' ? successLabel : children}</span>
      </span>
      {phase === 'busy' ? (
        <span className="pb-pct" aria-hidden="true">
          {Math.round(pct)}%
        </span>
      ) : null}
    </button>
  );
}

/* ------------------------------ Hold to confirm ---------------------------- */

export function HoldButton({
  children,
  onConfirm,
  className = 'btn danger',
  disabled = false,
  holdMs = 850,
  confirmLabel = 'Keep holding…',
  ariaLabel,
}: {
  children: ReactNode;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
  holdMs?: number;
  confirmLabel?: string;
  ariaLabel?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [holding, setHolding] = useState(false);
  const [pct, setPct] = useState(0);
  const raf = useRef<number | null>(null);
  const started = useRef(0);
  const fired = useRef(false);
  const duration = reduced ? 420 : holdMs;

  const stop = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    setHolding(false);
    setPct(0);
  }, []);
  useEffect(() => () => void stop(), [stop]);

  const begin = () => {
    if (disabled || holding) return;
    fired.current = false;
    started.current = performance.now();
    setHolding(true);
    setPct(0);
    const tick = () => {
      const t = Math.min(1, (performance.now() - started.current) / duration);
      setPct(t);
      if (t >= 1) {
        if (!fired.current) {
          fired.current = true;
          stop();
          onConfirm();
        }
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };

  return (
    <button
      type="button"
      className={`hold-btn ${className}${holding ? ' holding' : ''}`}
      disabled={disabled}
      aria-label={ariaLabel ?? 'Press and hold to confirm'}
      aria-describedby={undefined}
      title="Press and hold to confirm"
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        begin();
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        if (e.repeat) return;
        begin();
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (!fired.current) stop();
        }
      }}
      onBlur={() => {
        if (!fired.current) stop();
      }}
      onClick={(e) => e.preventDefault()}
    >
      {holding ? <span className="hold-fill" style={{ width: `${Math.round(pct * 100)}%` }} aria-hidden="true" /> : null}
      <span className="hold-label">{holding ? confirmLabel : children}</span>
    </button>
  );
}

/* ------------------------------ Liquid button ------------------------------ */

export function LiquidButton({
  children,
  onClick,
  busy = false,
  busyLabel,
  disabled = false,
  variant = 'solid',
  className = '',
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  variant?: 'solid' | 'outline';
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`liquid-btn ${variant}${busy ? ' busy' : ''}${className ? ` ${className}` : ''}`}
      disabled={disabled || busy}
      aria-busy={busy}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      <span className="liquid-wave" aria-hidden="true" />
      <span className="liquid-content">
        {busy ? <span className="pb-spin" aria-hidden="true" /> : null}
        <span>{busy ? (busyLabel ?? children) : children}</span>
      </span>
    </button>
  );
}

/* ------------------------------ Expandable search -------------------------- */

export function ExpandableSearch({
  value,
  onChange,
  placeholder = 'Search',
  ariaLabel = 'Search',
  className = '',
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  return (
    <div className={`xsearch${open ? ' open' : ''}${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="xsearch-btn"
        aria-label={open ? 'Close search' : ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (open) {
            onChange('');
            setOpen(false);
          } else {
            setOpen(true);
          }
        }}
      >
        <Icon name={open ? 'x' : 'search'} size={18} />
      </button>
      {open ? (
        <input
          ref={inputRef}
          className="xsearch-input"
          type="search"
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onChange('');
              setOpen(false);
            }
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------ Velocity tilt ------------------------------ */

/**
 * Attach the returned ref to a card: moving the pointer quickly across it tilts the card
 * briefly in the direction of travel, then springs back to flat when the pointer slows or
 * leaves. Pointer-only (never hijacks touch scrolling) and off under reduced motion.
 */
export function useVelocityTilt<T extends HTMLElement = HTMLElement>(strength = 1): RefObject<T> {
  const ref = useRef<T>(null);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el || reduced) return;
    let raf = 0;
    let rx = 0;
    let ry = 0;
    let tx = 0;
    let ty = 0;
    let lastX = 0;
    let lastY = 0;
    let lastT = 0;
    let inside = false;

    const apply = () => {
      raf = 0;
      const now = performance.now();
      if (inside && now - lastT > 110) {
        tx *= 0.84;
        ty *= 0.84;
        if (Math.abs(tx) < 0.05) tx = 0;
        if (Math.abs(ty) < 0.05) ty = 0;
      }
      rx += (tx - rx) * 0.18;
      ry += (ty - ry) * 0.18;
      if (Math.abs(rx) < 0.01 && Math.abs(ry) < 0.01 && tx === 0 && ty === 0) {
        el.style.transform = '';
        return;
      }
      el.style.transform = `perspective(760px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      raf = requestAnimationFrame(apply);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const now = performance.now();
      if (lastT) {
        const dt = Math.max(8, now - lastT);
        const vx = (e.clientX - lastX) / dt;
        const vy = (e.clientY - lastY) / dt;
        const rect = el.getBoundingClientRect();
        const px = clampNum(-1, 1, (e.clientX - (rect.left + rect.width / 2)) / Math.max(1, rect.width / 2));
        const py = clampNum(-1, 1, (e.clientY - (rect.top + rect.height / 2)) / Math.max(1, rect.height / 2));
        tx = clampNum(-7, 7, (-vy * 19 + py * 1.8) * strength);
        ty = clampNum(-9, 9, (vx * 22 + px * 2.2) * strength);
      }
      lastX = e.clientX;
      lastY = e.clientY;
      lastT = now;
      kick();
    };
    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      inside = true;
      kick();
    };
    const onLeave = () => {
      inside = false;
      lastT = 0;
      tx = 0;
      ty = 0;
      kick();
    };

    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('pointercancel', onLeave);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('pointercancel', onLeave);
      el.style.transform = '';
    };
  }, [reduced, strength]);

  return ref;
}

/* -------------------------------- Pile illustration (photo stand-in) ---------------- */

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
