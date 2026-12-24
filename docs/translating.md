# Translations

Brixell Slicer speaks eight languages: Portuguese (Brazil), English, Spanish, German, French, Italian, Japanese and Simplified Chinese. It
starts in the language of your computer, and you can change it in **Settings > Personalization**.

Portuguese is the original. **The other seven were translated with AI, and no native speaker has reviewed them yet.** Some sentences will sound
odd, and a few printing terms may not be the ones you use. If you spot one, please tell us: a one-line correction already helps.

## Report a mistake

Open an [issue](https://github.com/gustavofvs/brixell-slicer/issues/new) titled `Translation (<language>): <the text you saw>` and say where it
appears and what it should say. You do not need to know how to code.

## Correct it yourself

Every text is in [`apps/desktop/src/i18n`](../apps/desktop/src/i18n), and GitHub lets you edit it in the browser:

| File | What is there |
|---|---|
| `<language>.ts` | Everything on screen: buttons, messages, errors, the welcome lesson, what Brix says |
| `settings.<language>.ts` | The name and the explanation of each print setting |
| `guide.<language>.ts` | Why Brix chose each value |

1. Open the file of your language, search for the text and click the pencil.
2. Change only what is between the quotes. Keep `${...}` as it is: the app puts a number or a name there.
3. Propose the change and open the pull request to `dev`. Say which slicers you use in that language, if the change is about a term.

Prefer the word that people already know from Bambu Studio, OrcaSlicer, PrusaSlicer or Cura in your language, even when it is not the most literal
one. Keep it short, because buttons have little room, and talk to the reader the way the rest of the file does.

If you read a whole file, say so in the pull request. We will replace the note at the top, which says that nobody has reviewed it.

## Add a text to the app

Add it to `pt-BR.ts`, then to every other language. `pnpm typecheck` fails when a language misses a text, and `pnpm test` fails when one is empty,
broken or still in Portuguese. In the code, import `t` from `@/i18n`, never from the file of a language, and read it while drawing: a text kept in
a constant at the top of a file would not change with the language. For numbers, money and dates use `@/lib/format`.

## Add a language

1. Add its code and its own name to `apps/desktop/src/lib/locale.ts`, and its usual currency to `lib/currency.ts`.
2. Copy the three `pt-BR` files, translate them, and add them to `LANGUAGES` in `i18n/index.ts`.
3. Add a flag to `components/FlagIcon.tsx` and the code to `CFBundleLocalizations` in `src-tauri/Info.plist`.
4. Run `pnpm lint && pnpm typecheck && pnpm test`, then look at the main screens for text that does not fit.
