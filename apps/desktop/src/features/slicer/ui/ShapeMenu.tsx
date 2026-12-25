import { FolderOpen, Type } from "@/components/icons";
import type { ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { modKeyLabel } from "@/lib/platform";
import { PRIMITIVES, type PrimitiveKind } from "../types";

/** Little drawings of each ready-made shape (currentColor, so they follow the theme). */
export function ShapeGlyph({ kind, size = 28 }: { kind: PrimitiveKind; size?: number }) {
  const common = { fill: "currentColor", fillOpacity: 0.16, stroke: "currentColor", strokeWidth: 1.6, strokeLinejoin: "round" as const };
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      {kind === "cube" && (
        <g {...common}>
          <path d="m16 4 11 6v12l-11 6-11-6V10z" />
          <path d="m5 10 11 6 11-6M16 16v12" fill="none" />
        </g>
      )}
      {kind === "cylinder" && (
        <g {...common}>
          <path d="M6 8v16c0 2.2 4.5 4 10 4s10-1.8 10-4V8" />
          <ellipse cx="16" cy="8" rx="10" ry="4" />
        </g>
      )}
      {kind === "sphere" && (
        <g {...common}>
          <circle cx="16" cy="16" r="11" />
          <ellipse cx="16" cy="16" rx="11" ry="4" fill="none" />
        </g>
      )}
      {kind === "cone" && (
        <g {...common}>
          <path d="M16 4 6 24c0 2.2 4.5 4 10 4s10-1.8 10-4z" />
          <ellipse cx="16" cy="24" rx="10" ry="4" fill="none" />
        </g>
      )}
      {kind === "torus" && (
        <g {...common}>
          <ellipse cx="16" cy="17" rx="12" ry="7" />
          <ellipse cx="16" cy="16" rx="5" ry="2.4" fill="none" />
        </g>
      )}
      {(kind === "brix" || kind === "brixColors") && (
        <g {...common} strokeLinecap="round">
          <path d="M16 3.5 13.5 8h5zM10 8h12a3.5 3.5 0 0 1 3.5 3.5V24a3.5 3.5 0 0 1-3.5 3.5H10A3.5 3.5 0 0 1 6.5 24V11.5A3.5 3.5 0 0 1 10 8z" />
          <path d="M6.5 18 3 14.5M25.5 18l3.5-3.5M6.5 23h19M13 13.5v2M19 13.5v2M14.2 18.2c1 .9 2.6.9 3.6 0" fill="none" />
          {kind === "brixColors" && <path d="M6.5 23h19v1a3.5 3.5 0 0 1-3.5 3.5H10A3.5 3.5 0 0 1 6.5 24zM16 3.5 13.5 8h5zM10.5 11.5h11v8.5h-11z" fillOpacity={0.7} stroke="none" />}
        </g>
      )}
    </svg>
  );
}

interface Props {
  /** The button that opens the menu (rendered asChild). */
  children: ReactNode;
  onPick: (kind: PrimitiveKind) => void;
  /** Adds "Open file…" at the top. */
  onOpenFile?: () => void;
  /** Adds "3D text…" at the end. */
  onText?: () => void;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
}

/** Menu with the ready-made shapes (Radix DropdownMenu: arrows, Enter, Esc, click outside). */
export function ShapeMenu({ children, onPick, onOpenFile, onText, side = "bottom", align = "start" }: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className="w-60">
        {onOpenFile && (
          <>
            <DropdownMenuItem onSelect={onOpenFile}>
              <FolderOpen />
              {t.toolbar.addFile}
              <DropdownMenuShortcut>{modKeyLabel()}O</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>{t.toolbar.addShape}</DropdownMenuLabel>
        {PRIMITIVES.map((kind) => (
          <DropdownMenuItem key={kind} onSelect={() => onPick(kind)} className="h-9">
            <span className="text-primary">
              <ShapeGlyph kind={kind} size={20} />
            </span>
            {t.shapes[kind]}
          </DropdownMenuItem>
        ))}
        {onText && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onText} className="h-9">
              <Type />
              {t.partMenu.text}
              <DropdownMenuShortcut>T</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
