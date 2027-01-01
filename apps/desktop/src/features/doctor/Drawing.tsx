import { useId } from "react";
import type { Defect } from "./doctorModel";

/** Height of one drawn layer. */
const PITCH = 6;
const PLATE_Y = 98;
const rowY = (i: number) => PLATE_Y - 4 - i * PITCH;
const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);

/** One line of plastic seen from the side: round ends, lit from above. */
function Bead({ d }: { d: string }) {
  return (
    <>
      <path d={d} className="doctor-bead" />
      <path d={d} transform="translate(0 -1.3)" className="doctor-shine" />
    </>
  );
}
const Line = ({ i, a, b }: { i: number; a: number; b: number }) => <Bead d={`M${a} ${rowY(i)}H${b}`} />;
const Plate = () => <path d={`M12 ${PLATE_Y + 2}H148`} className="doctor-plate" />;

const FLAWS: Record<Defect, () => React.ReactNode> = {
  loose: () => (
    <>
      <Plate />
      {rows(9).map((i) => (
        <Bead key={i} d={`M33 ${rowY(i) - 17}Q56 ${rowY(i)} 84 ${rowY(i)}H128`} />
      ))}
    </>
  ),
  strings: () => (
    <>
      <Plate />
      {[
        [30, 9], [37, 15], [45, 7], [51, 13], [60, 9], [68, 16], [77, 8],
      ].map(([y, sag]) => (
        <path key={y} d={`M54 ${y}Q80 ${y! + sag! * 1.6} 106 ${y! + 2}`} className="doctor-hair" />
      ))}
      {rows(13).map((i) => (
        <g key={i}>
          <Line i={i} a={29} b={53} />
          <Line i={i} a={107} b={131} />
        </g>
      ))}
    </>
  ),
  top: () => <OpenTop />,
  rough: () => (
    <>
      <Plate />
      {rows(13).map((i) => (
        <Line key={i} i={i} a={28} b={132} />
      ))}
      <rect x="42" y="20" width="9" height="76" rx="2" className="doctor-raised" />
      {[61, 72, 84, 97, 111].map((x, k) => (
        <path key={x} d={`M${x} 19V97`} className="doctor-echo" style={{ opacity: 0.62 - k * 0.11 }} />
      ))}
    </>
  ),
  droop: () => (
    <>
      <Plate />
      {rows(9).map((i) => (
        <g key={i}>
          <Line i={i} a={27} b={45} />
          <Line i={i} a={115} b={133} />
        </g>
      ))}
      {[
        [46, 6, 74], [44, 15, 80], [47, 27, 70],
      ].map(([y, sag, x]) => (
        <path key={sag} d={`M45 ${y}Q${x} ${y! + sag! * 2} 115 ${y! - 2}`} className="doctor-loose-line" />
      ))}
      {rows(4, 9).map((i) => (
        <Line key={i} i={i} a={27} b={133} />
      ))}
    </>
  ),
  stuck: () => (
    <>
      <Plate />
      {rows(8).map((i) => (
        <Line key={i} i={i} a={68} b={92} />
      ))}
      {[104, 113, 122, 131].map((x, k) => (
        <path key={x} d={`M${x} 47l-3 5 6 5-6 5 6 5${k % 2 ? "-5 5 4 4" : ""}`} className="doctor-support" />
      ))}
      {[30, 41, 53].map((x, k) => (
        <path key={x} d={`M${x} 47l-2 5 5 ${3 + k * 2}`} className="doctor-support" />
      ))}
      {rows(5, 8).map((i) => (
        <Line key={i} i={i} a={25} b={135} />
      ))}
    </>
  ),
  weak: () => (
    <>
      <Plate />
      {rows(6).map((i) => (
        <Line key={i} i={i} a={44 + (i === 5 ? 5 : 0)} b={116 - (i === 5 ? 9 : i === 4 ? 3 : 0)} />
      ))}
      <g transform="rotate(-13 44 60) translate(1 -5)">
        {rows(6, 6).map((i) => (
          <Line key={i} i={i} a={44 + (i === 6 ? 7 : 0)} b={116 - (i === 6 ? 6 : 0)} />
        ))}
      </g>
    </>
  ),
  shifted: () => (
    <>
      <Plate />
      {rows(13).map((i) => (
        <Line key={i} i={i} a={i < 6 ? 30 : 52} b={i < 6 ? 108 : 130} />
      ))}
    </>
  ),
  missing: () => (
    <>
      <Plate />
      {rows(13).map((i) => {
        const holes: Record<number, [number, number][]> = { 5: [[28, 56], [84, 132]], 6: [[28, 40], [66, 74], [112, 132]], 7: [[52, 60], [96, 104]], 9: [[28, 70], [92, 132]] };
        return (holes[i] ?? [[28, 132]]).map(([a, b]) => <Line key={`${i}-${a}`} i={i} a={a!} b={b!} />);
      })}
    </>
  ),
};

/** Seen from above: the lines of the lid don't meet, and the infill shows between them. */
function OpenTop() {
  const clip = useId();
  return (
    <>
      <rect x="34" y="10" width="92" height="92" rx="9" className="doctor-wall" />
      <clipPath id={clip}>
        <rect x="42" y="18" width="76" height="76" rx="3" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect x="42" y="18" width="76" height="76" className="doctor-inside" />
        <path d="M52 18V94M74 18V94M96 18V94M118 18V94M42 32H118M42 54H118M42 76H118" className="doctor-infill" />
        {rows(17, 1).map((i) => {
          const c = 48 + i * 9;
          // Away from the middle the lines close; there they come up short.
          const open = i > 5 && i < 13;
          return (
            <g key={i}>
              <path d={open ? `M${c - 94} 94L${c - 78 + (i % 3) * 5} ${78 - (i % 3) * 5}M${c - 42 + (i % 2) * 8} ${42 - (i % 2) * 8}L${c - 18} 18` : `M${c - 94} 94L${c - 18} 18`} className="doctor-lid" />
            </g>
          );
        })}
      </g>
    </>
  );
}

/** What a defect looks like, to hold next to the part. */
export function Drawing({ defect, className }: { defect: Defect; className?: string }) {
  return (
    <svg viewBox="0 0 160 112" className={className} aria-hidden="true">
      {FLAWS[defect]()}
    </svg>
  );
}
