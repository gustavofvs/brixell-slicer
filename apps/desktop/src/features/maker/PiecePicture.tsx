import type { ReactNode } from "react";
import type { MakerKind } from "../slicer/types";
import { screenFont, type MakerFont, type PieceColors } from "./makerModel";

interface Props {
  kind: MakerKind;
  colors: PieceColors;
  font: MakerFont;
  className?: string;
}

const STAR = "M0 -6 1.8 -1.9 6.2 -1.5 2.9 1.4 3.9 5.7 0 3.4 -3.9 5.7 -2.9 1.4 -6.2 -1.5 -1.8 -1.9Z";

/** A small drawing of each piece, in the colors and the font chosen. */
export function PiecePicture({ kind, colors: { base, letters }, font, className }: Props) {
  const name = (size: number, x: number, y: number, outlined = false) => (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      fontSize={size}
      fill={letters}
      style={{ fontFamily: screenFont(font) }}
      {...(outlined ? { stroke: base, strokeWidth: 8, strokeLinejoin: "round", paintOrder: "stroke" } : {})}
    >
      Ana
    </text>
  );
  const drawings: Record<MakerKind, ReactNode> = {
    secret: (
      <>
        <circle cx="40" cy="5" r="3.4" fill="none" stroke={base} strokeWidth="2.6" />
        <circle cx="40" cy="27" r="20" fill={base} />
        <g stroke={letters} strokeWidth="2">
          <path d="M31 11h18M25 15.5h30M25 38.5h30M31 43h18" />
        </g>
        {name(15, 40, 32.5)}
        <g fill="none" stroke={base} strokeWidth="1.1">
          <circle cx="40" cy="27" r="7" />
          <circle cx="40" cy="27" r="13.5" />
        </g>
      </>
    ),
    keychain: (
      <>
        <circle cx="12" cy="25" r="5" fill="none" stroke={base} strokeWidth="3.4" />
        {name(23, 41, 33, true)}
      </>
    ),
    deskSign: (
      <>
        <path d="M14 41h9l-2-5h-5zM57 41h9l-2-5h-5z" fill={base} opacity="0.7" />
        <rect x="6" y="11" width="68" height="27" rx="4" fill={base} />
        <rect x="8.5" y="13.5" width="63" height="20" rx="2.5" fill="none" stroke={letters} strokeWidth="1.3" />
        {name(16, 40, 29.5)}
      </>
    ),
    doorSign: (
      <>
        <rect x="5" y="10" width="70" height="28" rx="5" fill={base} />
        <rect x="7.6" y="12.6" width="64.8" height="22.8" rx="3.2" fill="none" stroke={letters} strokeWidth="1.3" />
        <circle cx="13" cy="24" r="1.7" fill="var(--popover)" />
        <circle cx="67" cy="24" r="1.7" fill="var(--popover)" />
        {name(17, 40, 30)}
      </>
    ),
    cakeTopper: (
      <>
        <path d="M30 22v22M50 22v22" stroke={base} strokeWidth="3" strokeLinecap="round" />
        {name(24, 40, 27, true)}
      </>
    ),
    medal: (
      <>
        <rect x="31" y="2" width="18" height="10" rx="2.5" fill="none" stroke={base} strokeWidth="3" />
        <circle cx="40" cy="28" r="17.5" fill={base} />
        <circle cx="40" cy="28" r="15" fill="none" stroke={letters} strokeWidth="1.3" />
        <path d={STAR} transform="translate(40 20) scale(0.55)" fill={letters} />
        {name(11, 40, 34.5)}
      </>
    ),
    trophy: (
      <>
        <path d="M29 4h22l-1.4 12c-.7 6-4.6 9.6-7.6 10.6V31l3.5 3H52v11H28V34h6.5l3.5-3v-4.4c-3-1-6.9-4.6-7.6-10.6Z" fill={base} />
        <path d="M29.5 8h-5.5c0 6.5 2.5 10 7 11M50.5 8H56c0 6.5-2.5 10-7 11" fill="none" stroke={base} strokeWidth="2.4" />
        <path d={STAR} transform="translate(40 14.5) scale(0.78)" fill={letters} />
        {name(8.5, 40, 42.5)}
      </>
    ),
  };
  return (
    <svg viewBox="0 0 80 48" aria-hidden="true" className={className}>
      {drawings[kind]}
    </svg>
  );
}
