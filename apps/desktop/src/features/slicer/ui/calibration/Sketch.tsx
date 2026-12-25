import type { CalibrationKind } from "../../calibration";

const line = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Lines side by side, as the nozzle lays them: `gap` leaves holes between them. */
function Lines({ width, step, wavy = false }: { width: number; step: number; wavy?: boolean }) {
  const rows: number[] = [];
  for (let y = 10; y <= 54; y += step) rows.push(y);
  return (
    <g {...line} strokeWidth={width}>
      {rows.map((y, i) => (
        <path key={y} d={wavy ? `M12 ${y} q8 ${i % 2 ? 5 : -5} 16 0 t16 0 t16 0 t16 0` : `M12 ${y} H76`} opacity={0.55 + (i % 2) * 0.3} />
      ))}
    </g>
  );
}

function Pillars({ children, broken = false }: { children?: React.ReactNode; broken?: boolean }) {
  return (
    <>
      {[12, 58].map((x) =>
        broken ? (
          [8, 21, 34, 47].map((y, i) => <rect key={`${x}${y}`} x={x + (i % 2 ? 2 : -1)} y={y} width={18} height={10} rx={1} fill="currentColor" opacity={0.8} />)
        ) : (
          <rect key={x} x={x} y={8} width={18} height={49} rx={1.5} fill="currentColor" opacity={0.8} />
        ),
      )}
      {children}
    </>
  );
}

const strings = (ys: number[]) => (
  <g {...line} strokeWidth={1}>
    {ys.map((y, i) => (
      <path key={y} d={`M30 ${y} Q44 ${y + 5 + (i % 3) * 2} 58 ${y + (i % 2) * 2}`} opacity={0.75} />
    ))}
  </g>
);

/** What to look for on the print, drawn large: the two ways it goes wrong around the good one. */
const SKETCHES: Record<CalibrationKind, [React.ReactNode, React.ReactNode, React.ReactNode]> = {
  temperature: [
    <Pillars key="hot">
      {strings([14, 20, 27, 35, 42, 49])}
      {[[16, 14], [66, 30], [22, 44]].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r={3} fill="var(--background)" opacity={0.55} />
      ))}
    </Pillars>,
    <Pillars key="good" />,
    <Pillars key="cold" broken />,
  ],
  flow: [<Lines key="little" width={3.2} step={7.2} />, <Lines key="good" width={5.4} step={5.4} />, <Lines key="much" width={5} step={6.4} wavy />],
  pressureAdvance: [
    <g key="bulge">
      <path d="M16 56 V20 H72" {...line} strokeWidth={9} strokeLinecap="butt" strokeLinejoin="miter" opacity={0.8} />
      <circle cx={17} cy={21} r={10.5} fill="currentColor" />
    </g>,
    <path key="good" d="M18 56 V18 H72" {...line} strokeWidth={9} strokeLinecap="butt" strokeLinejoin="miter" opacity={0.8} />,
    <g key="gap" {...line} strokeWidth={9} strokeLinecap="butt" opacity={0.8}>
      <path d="M18 56 V36 M38 18 H72" />
      <path d="M18 36 Q18 18 38 18" strokeWidth={3} />
    </g>,
  ],
  retraction: [
    <Pillars key="strings">{strings([12, 17, 23, 29, 34, 40, 46, 51])}</Pillars>,
    <Pillars key="good" />,
    <Pillars key="notches">
      {[16, 30, 44].map((y) => (
        <g key={y} fill="var(--background)">
          <rect x={23} y={y} width={7} height={4} rx={1.5} opacity={0.85} />
          <rect x={58} y={y + 4} width={7} height={4} rx={1.5} opacity={0.85} />
        </g>
      ))}
    </Pillars>,
  ],
  maxSpeed: [
    <Lines key="good" width={5.4} step={5.4} />,
    <g key="thin" {...line} strokeWidth={4}>
      {[10, 17, 24, 31, 38, 45, 52].map((y, i) => (
        <path key={y} d="M12 0 H76" transform={`translate(0 ${y})`} opacity={0.8} strokeDasharray={i > 3 ? "none" : `${30 + i * 5} 6`} />
      ))}
    </g>,
    <g key="holes" {...line} strokeWidth={3.4}>
      {[10, 17, 24, 31, 38, 45, 52].map((y, i) => (
        <path key={y} d="M12 0 H76" transform={`translate(0 ${y})`} opacity={0.75} strokeDasharray={`${6 + (i % 3) * 5} ${7 + (i % 2) * 4}`} strokeDashoffset={i * 5} />
      ))}
    </g>,
  ],
};

/** Which of the three drawings is the one to look for. */
export const GOOD_SKETCH: Record<CalibrationKind, number> = { temperature: 1, flow: 1, pressureAdvance: 1, retraction: 1, maxSpeed: 0 };

export function Sketch({ kind, which, className }: { kind: CalibrationKind; which: 0 | 1 | 2; className?: string }) {
  return (
    <svg viewBox="0 0 88 64" aria-hidden="true" className={className}>
      {SKETCHES[kind][which]}
    </svg>
  );
}
