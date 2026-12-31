let shutter: (() => string | null) | null = null;

/** The plate on screen says how to take its picture; the returned function takes that back. */
export function offerPhoto(take: () => string | null): () => void {
  shutter = take;
  return () => {
    if (shutter === take) shutter = null;
  };
}

/** A picture of the parts on the open plate, or null when there is no plate to look at. */
export function photographPlate(): string | null {
  try {
    return shutter?.() ?? null;
  } catch (err) {
    // The picture is a courtesy: the question it goes with must still be asked.
    console.warn("no picture of the plate", err);
    return null;
  }
}
