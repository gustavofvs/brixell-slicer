/** Brix, the Brixell assistant: a little print-head robot. Original artwork, colored by theme tokens. */
export function BrixFace({ size = 56, busy = false }: { size?: number; busy?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="brix-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--brix-body-2)" />
          <stop offset="1" stopColor="var(--brix-body)" />
        </linearGradient>
      </defs>
      {/* nozzle antenna */}
      <path d="M28 10h8l-1.5 6h-5z" fill="var(--brix-body-2)" />
      <circle cx="32" cy="7" r="2.4" fill="var(--brix-eye)">
        {busy && <animate attributeName="r" values="2;4;2" dur="0.9s" repeatCount="indefinite" />}
      </circle>
      {/* body */}
      <rect x="10" y="16" width="44" height="38" rx="12" fill="url(#brix-body)" />
      <rect x="10.5" y="16.5" width="43" height="37" rx="11.5" fill="none" stroke="#fff" strokeOpacity="0.3" />
      {/* face screen */}
      <rect x="16" y="23" width="32" height="20" rx="8" fill="var(--brix-screen)" />
      <g className="origin-center animate-blink" style={{ transformBox: "fill-box" }}>
        <rect x="23" y="29" width="5" height="8" rx="2.5" fill="var(--brix-eye)" />
        <rect x="36" y="29" width="5" height="8" rx="2.5" fill="var(--brix-eye)" />
      </g>
      {/* layer lines on the belly */}
      <path d="M20 48h24M23 51h18" stroke="#fff" strokeOpacity="0.4" strokeWidth="1.5" strokeLinecap="round" />
      {/* arms */}
      <path d="M10 36c-4 0-6 3-6 6M54 36c4 0 6 3 6 6" stroke="var(--brix-body)" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}
