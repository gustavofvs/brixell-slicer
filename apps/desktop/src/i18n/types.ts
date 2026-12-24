import type { ptBR } from "./pt-BR";
import type * as guidePtBR from "./guide.pt-BR";
import type * as settingsPtBR from "./settings.pt-BR";

export type { Why } from "./guide.pt-BR";
export type { SettingText } from "./settings.pt-BR";

/** The same shape with any text in it: `as const` would ask a translation for the exact Portuguese words. */
type AnyText<T> = T extends string
  ? string
  : T extends number | boolean
    ? T
    : T extends (...args: infer A) => infer R
      ? (...args: A) => AnyText<R>
      : { readonly [K in keyof T]: AnyText<T[K]> };

/** Every text of the interface. A language that misses a key does not compile. */
export type Messages = AnyText<typeof ptBR>;

/** Names and explanations of the print settings. */
export type SettingsMessages = AnyText<typeof settingsPtBR>;

/** Why Brix gave each setting its value. */
export type GuideMessages = AnyText<typeof guidePtBR>;
