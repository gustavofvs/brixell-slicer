import { useEffect, useState } from "react";
import { api, asAppError } from "../slicer/api";
import type { AppError, MakerOptions, PiecePreview } from "../slicer/types";

/** Waits for a pause this long in the typing. */
const PAUSE_MS = 90;

interface Made {
  piece: PiecePreview | null;
  error: AppError | null;
}

/** The piece as it is being typed. The last one stays until the next is ready, so it never blinks. */
export function usePiece(options: MakerOptions): Made {
  const [made, setMade] = useState<Made>({ piece: null, error: null });
  const key = JSON.stringify(options);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      api.previewPiece(JSON.parse(key) as MakerOptions).then(
        (piece) => live && setMade({ piece, error: null }),
        (e) => live && setMade((m) => ({ ...m, error: asAppError(e) })),
      );
    }, PAUSE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  return made;
}
