/* A small, self-contained route map in the mockup's illustration style.
 *
 * It is deliberately not a tile map: the demo runs offline and the seeded Delhi
 * coordinates are simulated. The two endpoints are projected into a stylised
 * street grid, and progress is driven by the claim status (picked up / on the way /
 * delivered) rather than pretending to know a volunteer's live GPS position.
 */

export interface MapEndpoint {
  lat: number;
  lng: number;
  label: string;
}

const W = 390;
const H = 260;
const PAD = 64;

function project(from: MapEndpoint, to: MapEndpoint) {
  const midLat = ((from.lat + to.lat) / 2) * (Math.PI / 180);
  const dx = (to.lng - from.lng) * Math.cos(midLat);
  const dy = to.lat - from.lat;
  const spanX = Math.max(Math.abs(dx), 0.006);
  const spanY = Math.max(Math.abs(dy), 0.006);
  const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
  const cx = W / 2;
  const cy = H / 2;
  return {
    x1: cx - (dx * scale) / 2,
    y1: cy + (dy * scale) / 2,
    x2: cx + (dx * scale) / 2,
    y2: cy - (dy * scale) / 2,
  };
}

function routePath(x1: number, y1: number, x2: number, y2: number) {
  const midY = y1 + (y2 - y1) * 0.55;
  return `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`;
}

/** Point at `progress` (0–1) along the three-segment route, used for the "you" pin. */
function pointAlong(x1: number, y1: number, x2: number, y2: number, progress: number) {
  const midY = y1 + (y2 - y1) * 0.55;
  const pts = [
    [x1, y1],
    [x1, midY],
    [x2, midY],
    [x2, y2],
  ];
  const lengths = pts.slice(1).map((p, i) => Math.hypot(p[0]! - pts[i]![0]!, p[1]! - pts[i]![1]!));
  const total = lengths.reduce((n, l) => n + l, 0) || 1;
  let left = Math.min(1, Math.max(0, progress)) * total;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i]! || i === lengths.length - 1) {
      const t = lengths[i]! === 0 ? 0 : left / lengths[i]!;
      return {
        x: pts[i]![0]! + (pts[i + 1]![0]! - pts[i]![0]!) * t,
        y: pts[i]![1]! + (pts[i + 1]![1]! - pts[i]![1]!) * t,
      };
    }
    left -= lengths[i]!;
  }
  return { x: x2, y: y2 };
}

function clampLabel(x: number, y: number) {
  return { x: Math.max(12, Math.min(W - 12, x)), y: Math.max(16, Math.min(H - 10, y)) };
}

export function RouteMap({
  from,
  to,
  progress = 0,
  height,
}: {
  from: MapEndpoint;
  to: MapEndpoint;
  progress?: number;
  height?: number;
}) {
  const { x1, y1, x2, y2 } = project(from, to);
  const d = routePath(x1, y1, x2, y2);
  const you = pointAlong(x1, y1, x2, y2, progress);
  const p = Math.min(1, Math.max(0, progress));

  // Keep labels inside the frame and point away from the nearest edge.
  const fromLabel = clampLabel(x1 + (x1 > W - 130 ? -16 : 18), y1 + 5);
  const toLabel = clampLabel(x2 + (x2 > W - 130 ? -16 : 18), y2 + 5);
  const fromAnchor = x1 > W - 130 ? 'end' : 'start';
  const toAnchor = x2 > W - 130 ? 'end' : 'start';

  return (
    <svg
      className="route-map"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Map showing the pickup point ${from.label} and the shelter ${to.label}, joined by a green route`}
      style={height ? { height, width: '100%' } : undefined}
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width={W} height={H} fill="#eef2ef" />

      {/* Yamuna + a park, echoing the light map mockup. */}
      <path d="M318 -30 C296 60 352 142 318 290" fill="none" stroke="#d3e6f2" strokeWidth="28" />
      <rect x="252" y="26" width="62" height="54" rx="11" fill="#d8ebdc" />
      <path d="M232 214c20-16 42-14 60 2" fill="none" stroke="#d8ebdc" strokeWidth="12" strokeLinecap="round" />

      {/* Street grid. */}
      <g fill="none" stroke="#ffffff" strokeLinecap="round">
        <path d="M0 82h390" strokeWidth="9" />
        <path d="M0 160h390" strokeWidth="12" />
        <path d="M0 226h390" strokeWidth="8" />
        <path d="M54 0v260" strokeWidth="8" />
        <path d="M140 0v260" strokeWidth="12" />
        <path d="M226 0v260" strokeWidth="8" />
        <path d="M300 0v260" strokeWidth="12" />
      </g>

      {/* The route: pale baseline + green progress. */}
      <path d={d} fill="none" stroke="#cfe6d8" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d={d}
        fill="none"
        stroke="#0b7a43"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={100}
        strokeDasharray={`${Math.max(p * 100, 0)} 100`}
      />

      {/* Pickup point: ring. Shelter: dark square. */}
      <circle cx={x1} cy={y1} r="10" fill="#ffffff" stroke="#0b7a43" strokeWidth="4" />
      <rect x={x2 - 10} y={y2 - 10} width="20" height="20" rx="5" fill="#0b1410" stroke="#ffffff" strokeWidth="3" />

      {/* You / progress pin. */}
      <circle cx={you.x} cy={you.y} r="16" fill="#1fae63" fillOpacity="0.18" />
      <circle cx={you.x} cy={you.y} r="7" fill="#1fae63" stroke="#ffffff" strokeWidth="3" />

      <g
        fontFamily="Inter, system-ui, sans-serif"
        fontSize="11.5"
        fontWeight="700"
        fill="#0b1410"
        stroke="#ffffff"
        strokeWidth="3.5"
        paintOrder="stroke"
      >
        <text x={fromLabel.x} y={fromLabel.y} textAnchor={fromAnchor}>
          {from.label}
        </text>
        <text x={toLabel.x} y={toLabel.y} textAnchor={toAnchor}>
          {to.label}
        </text>
        <text x={you.x + (you.x > W - 100 ? -14 : 14)} y={you.y + 24} textAnchor={you.x > W - 100 ? 'end' : 'start'} fill="#0b7a43">
          {p <= 0.01 ? 'You are here' : p >= 0.99 ? 'Arrived' : 'On the way'}
        </text>
      </g>
    </svg>
  );
}
