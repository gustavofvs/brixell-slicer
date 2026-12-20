/**
 * Printer-maker clouds the app can hold an account for. Each one is signed in
 * on the maker's own page (the app never sees the password) and the session
 * is kept in the system keychain.
 */
export type ProviderId = "anycubic" | "bambu" | "creality" | "prusa" | "elegoo" | "flashforge";

export interface Provider {
  id: ProviderId;
  name: string;
  /** False = the driver is not in this version yet: the screen shows "soon". */
  available: boolean;
  /** Brand colour for the initial badge (the maker's logo is not shipped). */
  tint: string;
}

export const PROVIDERS: readonly Provider[] = [
  { id: "anycubic", name: "Anycubic", available: true, tint: "#1d6fe0" },
  { id: "bambu", name: "Bambu Lab", available: false, tint: "#00ae42" },
  { id: "creality", name: "Creality", available: false, tint: "#1f2937" },
  { id: "prusa", name: "Prusa", available: false, tint: "#fa6831" },
  { id: "elegoo", name: "Elegoo", available: false, tint: "#2f5cff" },
  { id: "flashforge", name: "Flashforge", available: false, tint: "#e11d48" },
];
