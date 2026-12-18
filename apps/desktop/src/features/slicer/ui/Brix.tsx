/** Brix, the Brixell assistant: a little print-head robot. Original artwork. */
export function BrixFace({ size = 56, busy = false }: { size?: number; busy?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="brix-body" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#b59bff" />
          <stop offset="1" stopColor="#6a45f0" />
        </linearGradient>
        <radialGradient id="brix-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#7cf5d0" />
          <stop offset="1" stopColor="#7cf5d0" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* nozzle antenna */}
      <path d="M28 10h8l-1.5 6h-5z" fill="#d9d3ff" />
      <circle cx="32" cy="7" r={busy ? 5 : 4} fill="url(#brix-glow)">
        {busy && <animate attributeName="r" values="3;6;3" dur="0.9s" repeatCount="indefinite" />}
      </circle>
      <circle cx="32" cy="7" r="2" fill="#7cf5d0" />
      {/* body */}
      <rect x="10" y="16" width="44" height="38" rx="12" fill="url(#brix-body)" />
      <rect x="10" y="16" width="44" height="38" rx="12" fill="none" stroke="#fff" strokeOpacity="0.25" />
      {/* face screen */}
      <rect x="16" y="23" width="32" height="20" rx="8" fill="#17142b" />
      <g className="origin-center animate-blink" style={{ transformBox: "fill-box" }}>
        <rect x="23" y="29" width="5" height="8" rx="2.5" fill="#7cf5d0" />
        <rect x="36" y="29" width="5" height="8" rx="2.5" fill="#7cf5d0" />
      </g>
      {/* cheeks and layer lines on the belly */}
      <circle cx="20" cy="40" r="1.6" fill="#ff9bd0" opacity="0.6" />
      <circle cx="44" cy="40" r="1.6" fill="#ff9bd0" opacity="0.6" />
      <path d="M20 48h24M23 51h18" stroke="#fff" strokeOpacity="0.35" strokeWidth="1.5" strokeLinecap="round" />
      {/* arms */}
      <path d="M10 36c-4 0-6 3-6 6M54 36c4 0 6 3 6 6" stroke="#8d6bff" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  );
}
