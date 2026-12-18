/** Front view of a bed-slinger printer with the ACE on top. Original artwork. */
export function PrinterArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 170" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="pa-frame" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#3a3650" />
          <stop offset="1" stopColor="#24222f" />
        </linearGradient>
        <linearGradient id="pa-glow" x1="0" x2="1">
          <stop offset="0" stopColor="#9b7bff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#9b7bff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#9b7bff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* ACE box */}
      <rect x="52" y="6" width="96" height="26" rx="6" fill="#2c2940" stroke="#4a4566" />
      {["#f2f2f2", "#ff7a45", "#4da3ff", "#3ccf91"].map((c, i) => (
        <circle key={c} cx={70 + i * 20} cy="19" r="7" fill={c} opacity="0.9" />
      ))}
      {/* frame */}
      <rect x="28" y="40" width="10" height="110" rx="3" fill="url(#pa-frame)" />
      <rect x="162" y="40" width="10" height="110" rx="3" fill="url(#pa-frame)" />
      <rect x="28" y="40" width="144" height="10" rx="3" fill="url(#pa-frame)" />
      {/* gantry + head */}
      <rect x="36" y="78" width="128" height="7" rx="3" fill="#4a4566" />
      <rect x="88" y="70" width="26" height="24" rx="5" fill="#d9d3ff" />
      <path d="M97 94h8l-2 6h-4z" fill="#9b7bff" />
      {/* part being printed */}
      <path d="M86 128h30l-3-22h-24z" fill="#9b7bff" opacity="0.85" />
      <rect x="88" y="104" width="26" height="2" fill="url(#pa-glow)" />
      {/* bed */}
      <rect x="40" y="128" width="120" height="7" rx="2" fill="#1d1b29" stroke="#5a5480" />
      <rect x="20" y="148" width="160" height="10" rx="4" fill="#2c2940" />
      <rect x="60" y="150" width="80" height="3" rx="1.5" fill="url(#pa-glow)" />
    </svg>
  );
}
