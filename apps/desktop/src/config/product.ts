/**
 * Product identity. The product name lives here and in
 * `crates/core/src/product.rs` only; never hardcode it elsewhere.
 */
export const PRODUCT = {
  name: "Brixell Slicer",
  identifier: "com.brixell.slicer",
  /** The public site; `/u/<name>` is a creator's page there. */
  site: "https://brixell.vercel.app",
} as const;
