/** Front view of a bed-slinger printer with the ACE on top. Original artwork, colored by the theme tokens. */
export function PrinterArt({ className = "", slots = ["#f2f2f2", "#ff7a45", "#4da3ff", "#3ccf91"] }: { className?: string; slots?: string[] }) {
  const frame = { fill: "var(--foreground)", fillOpacity: 0.16 };
  return (
    <svg viewBox="0 0 200 170" className={className} aria-hidden="true">
      {/* ACE box with the four spools */}
      <rect x="52" y="6" width="96" height="26" rx="7" fill="var(--card)" stroke="var(--border-strong)" />
      {slots.slice(0, 4).map((c, i) => (
        <circle key={i} cx={70 + i * 20} cy="19" r="7" fill={c} stroke="var(--border-strong)" />
      ))}
      {/* frame */}
      <rect x="28" y="40" width="10" height="110" rx="3" {...frame} />
      <rect x="162" y="40" width="10" height="110" rx="3" {...frame} />
      <rect x="28" y="40" width="144" height="10" rx="3" {...frame} />
      {/* gantry and print head */}
      <rect x="36" y="78" width="128" height="7" rx="3" fill="var(--foreground)" fillOpacity="0.26" />
      <rect x="88" y="69" width="26" height="25" rx="6" fill="var(--card)" stroke="var(--border-strong)" />
      <path d="M97 94h8l-2 6h-4z" fill="var(--primary)" />
      {/* part being printed */}
      <path d="M87 128h28l-3-22h-22z" fill="var(--primary)" fillOpacity="0.85" />
      <rect x="86" y="105" width="30" height="1.6" rx="0.8" fill="var(--primary)" />
      {/* bed */}
      <rect x="40" y="128" width="120" height="7" rx="2" fill="var(--foreground)" fillOpacity="0.7" />
      <rect x="20" y="148" width="160" height="10" rx="4" {...frame} />
    </svg>
  );
}
