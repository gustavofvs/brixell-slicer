import { MARK_PIECES, MARK_VIEWBOX } from "./markPaths";

/** The Brixell mark in the current text color. */
export function BrandMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} className={className} fill="currentColor" role={title ? "img" : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      {MARK_PIECES.map((p) => (
        <path key={p.id} d={p.d} fillRule="evenodd" />
      ))}
    </svg>
  );
}
