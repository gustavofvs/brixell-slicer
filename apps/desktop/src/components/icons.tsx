import type { ComponentType, SVGProps } from "react";

/**
 * The flat half of the icon family: the bricks of the mark seen from the front. Solid, square-cornered,
 * in two strengths of the text colour, and never outlined. For buttons without words, states and
 * tools; tabs, titles, menus and buttons with words take none.
 */
export type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };
export type Icon = ComponentType<IconProps>;

/** `w`: drawn as a line this wide instead of filled. `dim`: the weaker of the two strengths. */
interface Part {
  d: string;
  w?: number;
  /** Filled, and rounded by a line this wide around it. */
  soft?: number;
  dim?: boolean;
}

/** A brick. */
const b = (x: number, y: number, w: number, h: number, r = 1): Part => ({
  d: `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}Z`,
});
/** A disc, or a ring when `w` is given. */
const o = (x: number, y: number, r: number, w?: number): Part => ({ d: `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0Z`, w });
/** A solid shape. */
const s = (d: string): Part => ({ d });
/** A solid shape with its corners rounded by this much, like the handles on the plate. */
const soft = (d: string, by: number): Part => ({ d, soft: by });
/** A thick line with square ends. */
const l = (d: string, w = 2.3): Part => ({ d, w });
const dim = (...parts: Part[]): Part[] => parts.map((p) => ({ ...p, dim: true }));

function icon(...parts: (Part | Part[])[]): Icon {
  const list = parts.flat();
  return function FlatIcon({ size = 24, ...props }: IconProps) {
    return (
      <svg viewBox="0 0 20 20" width={size} height={size} fill="none" aria-hidden="true" {...props}>
        {list.map(({ d, w, soft: round, dim: weak }, i) => (
          <path key={i} d={d} opacity={weak ? 0.42 : undefined} {...(w ? { fill: "none", stroke: "currentColor", strokeWidth: w } : { fill: "currentColor", fillRule: "evenodd" as const, ...(round ? { stroke: "currentColor", strokeWidth: round, strokeLinejoin: "round" as const } : {}) })} />
        ))}
      </svg>
    );
  };
}

// Signs
export const Check = icon(l("M3 10.4l4.7 4.7L17 5.8", 2.7));
export const X = icon(l("M4.2 4.2l11.6 11.6M15.8 4.2L4.2 15.8", 2.5));
export const Plus = icon(b(8.75, 3, 2.5, 14, 0.4), b(3, 8.75, 14, 2.5, 0.4));
export const Minus = icon(b(3, 8.75, 14, 2.5, 0.4));
export const ChevronRight = icon(l("M7 4l6 6-6 6", 2.4));
export const ChevronLeft = icon(l("M13 4l-6 6 6 6", 2.4));
export const ChevronDown = icon(l("M4 7l6 6 6-6", 2.4));
export const ChevronsUpDown = icon(l("M5.6 7.6L10 3.2l4.4 4.4", 2.2), l("M5.6 12.4l4.4 4.4 4.4-4.4", 2.2));
export const Ellipsis = icon(b(2.2, 8.4, 3.4, 3.4), b(8.3, 8.4, 3.4, 3.4), b(14.4, 8.4, 3.4, 3.4));
export const ArrowLeft = icon(l("M17.2 10H4.6M10 4l-6 6 6 6", 2.4));
export const ArrowRight = icon(l("M2.8 10h12.6M10 4l6 6-6 6", 2.4));
export const ArrowUp = icon(l("M10 17.2V4.6M4 10l6-6 6 6", 2.4));
export const ArrowDown = icon(l("M10 2.8v12.6M4 10l6 6 6-6", 2.4));
/** The same arrows that move a part on the plate, for what moves along an axis. */
export const MoveUp = icon(soft("M10 2.6l4.3 5.700h-3v8.900h-2.600v-8.900h-3Z", 2));
export const MoveDown = icon(soft("M10 17.400l4.300-5.700h-3v-8.900h-2.600v8.900h-3Z", 2));
export const MoveLeft = icon(soft("M2.600 10l5.700 4.300v-3h8.900v-2.600h-8.900v-3Z", 2));
export const MoveRight = icon(soft("M17.400 10l-5.700 4.300v-3h-8.900v-2.600h8.900v-3Z", 2));
export const ArrowLeftRight = icon(s("M2 6.2L7 2.4v2.7h10.4v2.2H7V10Z"), dim(s("M18 13.8l-5-3.8v2.7H2.6v2.2H13v2.7Z")));
export const ArrowRightLeft = icon(s("M18 6.2L13 2.4v2.7H2.6v2.2H13V10Z"), dim(s("M2 13.8L7 10v2.7h10.4v2.2H7v2.7Z")));
export const ExternalLink = icon(dim(s("M3 4.8h5.6V7H5.2v7.8H13v-3.4h2.2V17H3Z")), s("M10.6 3H17v6.4l-2.2-2.2-4.4 4.4-2-2 4.4-4.4Z"));
export const Loader2 = icon(dim(o(10, 10, 7, 2.6)), l("M10 3a7 7 0 0 1 7 7", 2.6));

// Turning and repeating
export const RotateCcw = icon(l("M5.4 14.2A6.2 6.2 0 1 0 5 6.6", 2.4), s("M2.6 2.6v6.8h6.8Z"));
export const RefreshCw = icon(l("M4 9.2a6.1 6.1 0 0 1 10.6-3", 2.4), s("M17 2.4v6.4h-6.4Z"), dim(l("M16 10.8a6.1 6.1 0 0 1-10.6 3", 2.4), s("M3 17.6v-6.4h6.4Z")));
export const Undo2 = icon(s("M8.4 2.4v9.2L2 7Z"), l("M7.6 7h4.6a4.4 4.4 0 0 1 0 8.8H6.4", 2.4));
export const Redo2 = icon(s("M11.6 2.4v9.2L18 7Z"), l("M12.4 7H7.8a4.4 4.4 0 0 0 0 8.8h5.8", 2.4));

// The plate and what is on it
export const Box = icon(s("M10 1.8l7.4 4.1L10 10 2.6 5.900Z"), dim(s("M2.2 7.400l7 3.900v7l-7-3.900ZM17.8 7.400l-7 3.900v7l7-3.900Z")));
export const Boxes = icon(b(6, 2.6, 8, 6.4), dim(b(1.6, 10.6, 8, 6.8)), b(10.6, 10.6, 7.8, 6.8));
export const Layers = icon(b(3, 3, 14, 3.8), dim(b(3, 8.1, 14, 3.8), b(3, 13.2, 14, 3.8)));
export const Layers2 = icon(b(3, 4.2, 14, 5), dim(b(3, 10.8, 14, 5)));
export const Rows3 = icon(dim(b(3, 3, 14, 3.8)), b(3, 8.1, 14, 3.8), dim(b(3, 13.2, 14, 3.8)));
export const LayoutGrid = icon(b(3, 3, 6.2, 6.2), dim(b(10.8, 3, 6.2, 6.2), b(3, 10.8, 6.2, 6.2)), b(10.8, 10.8, 6.2, 6.2));
export const Shapes = icon(o(6.6, 6.4, 3.9), dim(b(11.8, 3, 5.6, 6.6)), s("M10 11l5 6.6H5Z"));
export const Square = icon(b(4, 4, 12, 12, 1));
/** Several plates, one of them open. */
export const Plates = icon(b(2.4, 2.4, 7, 7), dim(b(10.6, 2.4, 7, 7), b(2.4, 10.6, 7, 7), b(10.6, 10.6, 7, 7)));
/** The plate over an arrow pointing up at it. */
export const FromBelow = icon(b(2.6, 3, 14.8, 3.6), dim(s("M10 8.400l5 5.200h-3.300V17.600H8.300V13.600H5Z")));
export const Cylinder = icon(s("M3.6 7.4c0 3 12.8 3 12.8 0v7.2c0 3-12.8 3-12.8 0Z"), dim(s("M3.6 5.2c0-3 12.8-3 12.8 0s-12.8 3-12.8 0Z")));
export const Cone = icon(s("M10 2l5.6 11.2c-1.6 1.6-9.6 1.6-11.2 0Z"), dim(s("M3.4 14.800c2.2 2.2 11 2.2 13.2 0v1.400c-2.2 2.4-11 2.4-13.2 0Z")));
export const Torus = icon(s("M1.8 9.600c0-6.4 16.4-6.4 16.4 0 0 1-.6 1.8-1.4 2.6-1-3.2-12.6-3.2-13.6 0-.8-.8-1.4-1.6-1.4-2.600Z"), dim(s("M4.2 13.600c1-2.8 10.6-2.8 11.6 0-2.6 2.4-9 2.4-11.6 0Z")));
export const Amphora = icon(b(6, 2.4, 8, 2.4), s("M7.6 6h4.800c0 2 3.6 3.2 3.6 6.4 0 2-1 3.6-2.6 5.200H6.600C5 16 4 14.4 4 12.4 4 9.2 7.6 8 7.6 6Z"));
export const Move = icon(s("M10 1.600l3.2 3.800H6.800ZM10 18.400l-3.2-3.800h6.400ZM1.6 10l3.8-3.200v6.400ZM18.4 10l-3.8 3.200V6.800Z"), dim(b(7.2, 7.2, 5.6, 5.6)));
export const MousePointer2 = icon(s("M3.4 2.600l13.8 5.8-5.6 2.4-2.4 6.400Z"));
export const Hand = icon(dim(b(4.6, 4.2, 2.4, 8), b(7.4, 2.4, 2.4, 8), b(10.2, 3, 2.4, 8), b(13, 5, 2.4, 7)), s("M4.6 10.400h10.800v3.200a4.4 4.4 0 0 1-4.4 4.400H9.400a5 5 0 0 1-4-2l-3.2-4.4 1.6-1Z"));
export const Rotate3d = icon(dim(b(6.6, 6.6, 6.8, 6.8)), l("M4.2 14.600A7.4 7.4 0 0 1 14 3.8", 2), s("M12.4 1l5 2.2-3.6 4Z"), l("M15.8 5.400A7.4 7.4 0 0 1 7.6 17", 2));
export const Scaling = icon(dim(b(2.8, 9.6, 7.6, 7.6)), s("M9.6 2.800h7.600v7.600l-2.6-2.6-3 3-2.4-2.4 3-3Z"));
export const ArrowDownToLine = icon(s("M8.2 2.400h3.600v5h3.600L10 13.2 4.6 7.400h3.600Z"), dim(b(2.4, 14.8, 15.2, 2.8)));
export const Scissors = icon(o(5, 5.2, 2, 1.9), o(5, 14.8, 2, 1.9), l("M6.6 6.400L17.6 14.4", 2.2), dim(l("M6.6 13.600L17.6 5.6", 2.2)));
export const Ruler = icon(s("M2 12.400L12.4 2 18 7.6 7.6 18ZM5.8 10.800l1.9 1.9 1.1-1.1-1.9-1.900ZM8.6 8l2.7 2.7 1.1-1.1-2.7-2.700ZM11.4 5.200l1.9 1.9 1.1-1.1-1.9-1.900Z"));
export const Assemble = icon(dim(b(2.6, 11.4, 14.8, 6, 0.8)), b(6, 2, 8, 4.4, 0.8), s("M9 7.200h2v1.400h2L10 11 7 8.600h2Z"));
export const BrimEars = icon(dim(b(4.6, 4.6, 10.8, 10.8)), o(4.6, 4.6, 1.5, 3), o(15.4, 4.6, 1.5, 3), o(4.6, 15.4, 1.5, 3), o(15.4, 15.4, 1.5, 3));
export const Paintbrush = icon(s("M15.2 1.800l3 3-7 8.4-4.4-4.400Z"), dim(s("M5.6 10.200l4.2 4.200c-.6 2.6-3.4 3.8-8 3.4 1.8-1.4 1-6.8 3.8-7.600Z")));
export const PaintBucket = icon(s("M8.4 2.200l8 8-6.8 6.800a1 1 0 0 1-1.4 0l-6.6-6.600a1 1 0 0 1 0-1.400Z"), dim(s("M17 12.200c1.2 1.8 1.8 2.9 1.8 3.800a1.9 1.9 0 0 1-3.8 0c0-.9.7-2 2-3.800Z")));
export const Eraser = icon(s("M11.8 2.800l5.6 5.6-4.6 4.6-5.6-5.600Z"), dim(s("M6 8.600l5.6 5.6-2.4 2.400H5.800L2.6 13.400a.8.8 0 0 1 0-1.200Z"), b(11.2, 15.2, 7, 2.2, 0.4)));
export const Copy = icon(b(7.2, 7.2, 10.2, 10.2), dim(s("M2.6 3.300a.7.7 0 0 1 .7-.7h8.800a.7.7 0 0 1 .7.7v2.500H6.500a.7.7 0 0 0-.7.7v6.300H3.300a.7.7 0 0 1-.7-.7Z")));
export const Trash2 = icon(b(2.6, 4, 14.8, 2.6, 0.4), b(7, 2, 6, 2.6, 0.4), dim(s("M4.2 8h11.600l-.8 9.300a.8.8 0 0 1-.8.700H5.800a.8.8 0 0 1-.8-.700Z")));
export const BoxSelect = icon(s("M2.6 2.600h4.800v2.200H4.800v2.600H2.600ZM12.6 2.600h4.800v4.800h-2.200V4.800h-2.600ZM2.6 12.600h2.200v2.600h2.600v2.200H2.600ZM15.2 12.600h2.200v4.800h-4.800v-2.200h2.600Z"), dim(b(7, 7, 6, 6)));
export const Maximize = icon(s("M2.6 2.600h5.200v2.600H5.200v2.600H2.600ZM12.2 2.600h5.200v5.200h-2.600V5.200h-2.600ZM2.6 12.200h2.600v2.600h2.600v2.600H2.600ZM14.8 12.200h2.600v5.200h-5.200v-2.600h2.600Z"));
export const Maximize2 = icon(s("M11 2.600h6.400V9l-2.2-2.2-3 3-2-2 3-3Z"), dim(s("M9 17.400H2.600V11l2.2 2.2 3-3 2 2-3 3Z")));
export const Minimize2 = icon(s("M10.8 2.800v6.400h6.400L15 7l2.6-2.6-2-2L13 5Z"), dim(s("M9.2 17.200v-6.400H2.800L5 13l-2.6 2.6 2 2L7 15Z")));

// The print
export const Printer = icon(dim(s("M2.6 3.300a.7.7 0 0 1 .7-.700h13.400a.7.7 0 0 1 .7.700V14h-2.400V5H5v9H2.600Z")), s("M7.6 6.200h4.800v3l-1.5 2.400H9.100L7.6 9.200Z"), b(1.8, 15.2, 16.4, 2.4, 0.4));
export const Droplets = icon(s("M7.6 2.200c3 3.8 4.8 6.6 4.8 9a4.8 4.8 0 0 1-9.6 0c0-2.4 1.8-5.2 4.8-9Z"), dim(s("M14.8 8.800c1.9 2.6 3 4.2 3 5.700a3.3 3.3 0 0 1-5.7 2.200c1.3-1.4 2-3.2 2-5.3 0-.6-.1-1.2-.2-1.800Z")));
export const Fan = icon(b(8.2, 8.2, 3.6, 3.6), dim(s("M8.2 7V2.400h6.400L11.8 7ZM13 8.200h4.600v6.400L13 11.800ZM11.8 13v4.600H5.400L8.2 13ZM7 11.800H2.400V5.400L7 8.200Z")));
export const Thermometer = icon(dim(s("M7.4 3.800a2.6 2.6 0 0 1 5.2 0v6.600H7.400Z")), o(10, 14, 4.2));
export const Zap = icon(s("M11.8 1.600L3.4 11.400h5L7.8 18.400l8.8-10.200h-5.200Z"));
export const Shield = icon(s("M3.2 3.600h6V17.400c-3.8-1.6-6-4.2-6-8Z"), dim(s("M10.8 3.600h6v5.800c0 3.8-2.2 6.4-6 8Z")));
export const ShieldCheck = icon(s("M3 3.400h14v6c0 3.8-2.6 6.8-7 8.4-4.4-1.6-7-4.6-7-8.400ZM5.8 9.600l3.4 3.4 5.2-5.2-1.4-1.4-3.8 3.8-2-2Z"));
export const ShieldAlert = icon(s("M3 3.400h14v6c0 3.8-2.6 6.8-7 8.4-4.4-1.6-7-4.6-7-8.400ZM8.9 5.800v4.600h2.200V5.800ZM8.9 11.800V14h2.200v-2.200Z"));
export const Settings2 = icon(dim(b(2.4, 5.2, 15.2, 2.2, 0.3), b(2.4, 12.6, 15.2, 2.2, 0.3)), b(11.4, 3.6, 4, 5.4), b(4.6, 11, 4, 5.4));
export const Settings = icon(s("M8.2 1.800h3.600v2.400l1.7.7 1.7-1.7 2.5 2.500L16 7.400l.7 1.700h1.500v2.600h-1.800l-.7 1.7 1.7 1.7-2.5 2.5-1.7-1.7-1.4.6v1.700H8.200v-1.700l-1.4-.6-1.7 1.7-2.5-2.5 1.7-1.7-.7-1.700H1.800V9.100h1.500L4 7.4 2.3 5.700l2.5-2.5 1.7 1.7 1.7-.7ZM10 7.300a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.800Z"));
export const Wrench = icon(s("M12 2.200a5 5 0 0 1 2.4.200l-2.6 2.6.6 2.6 2.6.6 2.6-2.600a5 5 0 0 1-6.6 6l-5.8 5.800a1.9 1.9 0 0 1-2.7-2.700l5.8-5.800A5 5 0 0 1 12 2.200Z"));

// Files
const SHEET = "M4 2.300h7.400L16 6.900v10.100a.8.8 0 0 1-.8.800H4.800a.8.8 0 0 1-.8-.800Z";
const FOLDER_BACK = "M2.2 4a.8.8 0 0 1 .8-.800h4.600l1.8 2.200H17a.8.8 0 0 1 .8.800v1.400H2.200Z";
export const Files = icon(b(6.8, 2.2, 10.4, 11.4), dim(s("M2.8 6.400h2.600v8.600h8.200v2.600H3.600a.8.8 0 0 1-.8-.800Z")));
export const FileCode = icon(dim(s(SHEET)), l("M8.6 8.400L6 11l2.6 2.600M11.4 8.400L14 11l-2.6 2.6", 1.9));
export const FolderOpen = icon(dim(s(FOLDER_BACK)), s("M3.6 9h15l-2 8a.8.8 0 0 1-.8.600H3a.8.8 0 0 1-.8-.800Z"));
export const FolderInput = icon(dim(s(FOLDER_BACK)), s("M2.2 8.800h15.600v8a.8.8 0 0 1-.8.800H3a.8.8 0 0 1-.8-.800ZM10 10v2.200H5.600V14H10v2.200l4-3.100Z"));
export const Download = icon(s("M8.2 2.400h3.600v5.200h3.800L10 13.2 4.4 7.600h3.800Z"), dim(s("M2.6 12h2.600v3h9.600v-3h2.600v5.600H2.600Z")));
export const HardDrive = icon(dim(s("M5 3h10l2.4 6.600H2.600Z")), s("M3 11h14a.7.7 0 0 1 .7.700v4.600a.7.7 0 0 1-.7.700H3a.7.7 0 0 1-.7-.700v-4.600A.7.7 0 0 1 3 11ZM12.4 13v2h2.800v-2Z"));

// People, places and messages
export const UserRound = icon(o(10, 6, 3.8), dim(s("M2.8 17.600c0-4.6 2.6-6.6 7.2-6.600s7.2 2 7.2 6.600Z")));
export const Home = icon(s("M10 2l8.2 6.800H1.800Z"), dim(s("M3.8 10.200h12.400v7.200h-4.400v-4H8.200v4H3.800Z")));
export const Globe = icon(s("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM8.9 4.600v4.300H4.400a5.7 5.7 0 0 1 4.5-4.300ZM11.1 4.600a5.7 5.7 0 0 1 4.5 4.300h-4.500ZM4.4 11.100h4.500v4.300a5.7 5.7 0 0 1-4.5-4.300ZM11.1 11.100h4.500a5.7 5.7 0 0 1-4.5 4.300Z"));
export const Search = icon(o(8.6, 8.6, 5.2, 2.4), l("M12.6 12.600l5 5", 2.9));
export const Heart = icon(s("M10 17.400L2.6 10a4.5 4.5 0 0 1 0-6.2 4.3 4.3 0 0 1 6.2 0L10 5l1.2-1.200a4.3 4.3 0 0 1 6.2 0 4.5 4.5 0 0 1 0 6.200Z"));
export const Tag = icon(s("M2.4 3.200a.8.8 0 0 1 .8-.800H9.600l8 8-7.2 7.2-8-8ZM6.2 4.800a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.800Z"));
export const Bookmark = icon(s("M4.4 2.600h11.200v15L10 13.400l-5.6 4.200Z"));
export const BookmarkCheck = icon(s("M4.4 2.400h11.200v15.200L10 13.600l-5.6 4ZM6.4 7.600l2.8 2.8 4.4-4.4-1.3-1.3-3.1 3.1-1.5-1.500Z"));
export const Send = icon(s("M2 3l16 7-16 7 2.2-5.600Z"), dim(s("M4.2 8.600L2 3l9 6Z")));
export const Info = icon(s("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM8.8 5.200h2.400v2.400H8.800ZM8.8 8.800h2.400v6H8.800Z"));
export const CircleHelp = icon(s("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM6.8 8.200V5.400h6.400v4.200l-2 1.200v1.400H9V9.800l2-1.200V7.400H9v.8ZM9 13.200h2.200v2.200H9Z"));
export const CircleAlert = icon(s("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM8.8 5.200h2.400v5.600H8.800ZM8.8 12.400h2.400v2.400H8.800Z"));
export const CircleCheck = icon(s("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM5 10.200l1.5-1.5 2.4 2.4 4.6-4.600L15 8l-6.1 6.100Z"));
export const CirclePause = icon(s("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM6.8 6.400h2.200v7.200H6.800ZM11 6.400h2.200v7.200H11Z"));
export const CircleSlash = icon(dim(o(10, 10, 6.8, 2.4)), l("M5.2 14.800l9.6-9.6", 2.4));
export const TriangleAlert = icon(s("M10 2.200l8.6 15.200H1.400ZM8.8 7.400v5h2.400v-5ZM8.8 13.400v2.200h2.400v-2.200Z"));
export const Eye = icon(dim(s("M1 10c2.2-4.2 5.2-6.2 9-6.200s6.8 2 9 6.200c-2.2 4.2-5.2 6.2-9 6.200S3.2 14.2 1 10Z")), b(7, 7, 6, 6, 1.4));
export const EyeOff = icon(dim(s("M1 10c2.2-4.2 5.2-6.2 9-6.200s6.8 2 9 6.200c-2.2 4.2-5.2 6.2-9 6.200S3.2 14.2 1 10Z")), l("M3 17L17 3", 2.5));
export const Sun = icon(b(6.2, 6.2, 7.6, 7.6, 1.6), dim(s("M8.9 1.400h2.200v3H8.900ZM8.9 15.600h2.200v3H8.900ZM1.4 8.900h3v2.200h-3ZM15.6 8.900h3v2.200h-3Z"), l("M3.9 3.900L6 6M14 14l2.1 2.100M16.1 3.900L14 6M6 14l-2.1 2.1", 2)));
export const Moon = icon(s("M9.2 2a8 8 0 1 0 8.6 10.600A6.8 6.8 0 0 1 9.2 2Z"));
export const Monitor = icon(b(2, 3, 16, 10.6), dim(b(6, 15, 8, 2.4, 0.4)));
export const Lightbulb = icon(s("M10 1.800a6 6 0 0 1 3.4 11H6.600a6 6 0 0 1 3.4-11Z"), dim(b(6.8, 14, 6.4, 1.8, 0.3), b(7.8, 16.6, 4.4, 1.6, 0.3)));
export const Pencil = icon(s("M12 4.200l3.8 3.8-9 9-4.6.8.8-4.600Z"), dim(s("M13.2 3l1.4-1.400a.9.9 0 0 1 1.2 0l2.6 2.600a.9.9 0 0 1 0 1.200L17 6.800Z")));
export const PenLine = icon(s("M12 2.800l3.8 3.8-8 8-4.6.8.8-4.600Z"), dim(b(9, 15.6, 9, 2.2, 0.3)));
export const Wand2 = icon(l("M3 17L13 7", 3), s("M14.8 1.600l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1Z"), dim(b(4.6, 3, 2.8, 2.8, 0.3), b(14.4, 12.4, 2.8, 2.8, 0.3)));
export const Sparkles = icon(s("M8 3l1.9 4.900L14.8 9.8 9.9 11.7 8 16.600l-1.9-4.900L1.2 9.800l4.9-1.900Z"), dim(b(14, 2.6, 3.2, 3.2, 0.3), b(14.8, 14, 2.6, 2.6, 0.3)));
export const ShoppingBag = icon(s("M3.2 7.200h13.600l.8 10.400H2.400Z"), dim(s("M6 6V4.800a4 4 0 0 1 8 0V6h-2.200V4.900a1.8 1.8 0 0 0-3.6 0V6Z")));
export const BadgeDollarSign = icon(dim(b(2, 4, 16, 12)), s("M10 6.400a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.200ZM3.6 5.600h2v2h-2ZM14.4 12.400h2v2h-2Z"));

// Media, network and the account
export const Play = icon(s("M4.6 2.600L17 10 4.6 17.400Z"));
export const Pause = icon(b(4, 3, 4.4, 14), b(11.6, 3, 4.4, 14));
export const VideoOff = icon(dim(b(1.6, 4.6, 11.4, 10.8), s("M14.2 8.600L18.6 5.400v9.200l-4.4-3.200Z")), l("M3 17.400L17 2.6", 2.4));
export const Link2 = icon(l("M8.6 13.600H6a3.6 3.6 0 0 1 0-7.200h2.6", 2.3), dim(l("M11.4 6.400H14a3.6 3.6 0 0 1 0 7.200h-2.6", 2.3)), b(6.8, 8.9, 6.4, 2.2, 0.3));
export const Unlink = icon(l("M8 13.600H6a3.6 3.6 0 0 1 0-7.200h2", 2.3), dim(l("M12 6.400h2a3.6 3.6 0 0 1 0 7.200h-2", 2.3)));
export const CloudOff = icon(dim(s("M5.6 16a4 4 0 0 1-.4-8 5.2 5.2 0 0 1 10-.4A4.2 4.2 0 0 1 15 16Z")), l("M3 17.400L17 2.6", 2.4));
export const Router = icon(b(2, 10.6, 16, 6.4), dim(b(4.4, 3, 2.4, 6.2, 0.4), b(13.2, 3, 2.4, 6.2, 0.4)));
export const LogOut = icon(s("M7 8.600h6V5l6 5-6 5v-3.600H7Z"), dim(s("M8.6 2.600h-6v14.800h6v-2.400H5V5h3.600Z")));
export const GitCompareArrows = icon(dim(b(2, 3, 6, 14)), b(9.4, 3, 1.2, 14, 0.2), b(12, 3, 6, 6.2), b(12, 10.8, 6, 6.2));
export const Waypoints = Shapes;
export const Link = Link2;
export const AlertTriangle = TriangleAlert;
export const CheckCircle2 = CircleCheck;
export const LoaderCircle = Loader2;
export const Layers3 = Layers;
export const FileCode2 = FileCode;
