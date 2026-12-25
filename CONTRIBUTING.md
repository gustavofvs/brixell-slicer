# Contributing to Brixell Slicer

Thank you for helping. Issues and pull requests are in English, so that everyone can follow them.

## Report a bug or suggest something

Open an [issue](https://github.com/gustavofvs/brixell-slicer/issues). For a bug, include the app version, your system, your
printer, what you did and what happened. A model or project file that shows the problem helps a lot. Remove access codes,
serial numbers and account details from logs and screenshots.

Found a security problem? Do not post the details in a public issue. Open one that only asks for a private contact.

## Plugins

Want a new way of printing, a tool, a file format or another printer? Most of it can be a **plugin**, which you write in JavaScript
without touching the app's code. Start with [Build a plugin](docs/plugins/build-a-plugin.md), or
[have an AI do it](docs/plugins/README.md#have-an-ai-write-it).

If the format is missing something you need, open an issue titled `Plugins: <what is missing>` and say what you want to build. To help with a
printer you own, open one titled `Integration: <printer>` with the model, the firmware and links to its documentation.

### Publish a plugin

Anyone can install your plugin with its GitHub address. To also be in the community list inside the app:

1. Put it in a public GitHub repository, with a license and a README that says what it does, what you tested and what you did not. For a
   printer, include the model and firmware.
2. Add an entry to the end of `plugins` in [`docs/plugins/community.json`](docs/plugins/community.json):

   ```json
   {
     "id": "gentle-start",
     "name": "Gentle start",
     "description": "Prints the first layers slower, so that they hold on to the bed.",
     "author": "Your name",
     "version": "1.0.0",
     "repository": "you/brixell-gentle-start",
     "path": null,
     "commit": "0123456789abcdef0123456789abcdef01234567",
     "adds": ["printMode"],
     "creator": "your-public-name"
   }
   ```

   `id`, `name`, `description` and `version` are the same as in `plugin.json`. `path` is the folder of the plugin, or `null` when it is at the top.
   `commit` is the full 40-character commit: that exact version is what people get. `adds` has one or more of `printMode`, `command`, `panel`,
   `importer`, `hook` and `printer`. `creator` is optional: it is your own public name in the app's Community tab, and puts the plugin on your page
   there, with how many people use it. We ask for a sign that the name is yours, such as your GitHub address in the description of something you
   published.
3. Open a pull request to `dev` with only that change. For a new version, change `version` and `commit` in the same way.

We read the code before accepting. It has to do what it says, ask only for the permissions it uses, be readable (no minified or hidden code; if you
bundle it, say how), and not use keys taken from someone's app or firmware. A plugin that sends parts or G-code to a site has to say so in its
description.

A listed plugin found to do harm goes into `blocked`, and the app turns it off for everyone. If you find one, open an issue; if telling the details
in public would put people at risk, ask only for a private contact.

## Print settings

You do not need code for this one. [Share print settings](docs/community-settings.md) shows how to make settings worth using, publish them in the
app, or add an example that comes with it.

## Translations

The app speaks eight languages, and seven of them were translated with AI and still need a native speaker's eye. If a sentence sounds wrong in yours,
[Translations](docs/translating.md) says how to report or correct it, in the browser and without setting anything up.

## Change the app

You need [Node.js 22](https://nodejs.org), [pnpm](https://pnpm.io), [Rust](https://rustup.rs) (stable) and the
[system packages Tauri asks for](https://v2.tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm dev
```

| Folder | What is there |
|---|---|
| `apps/desktop` | The app: React interface, and the Tauri side in `src-tauri` |
| `crates/engine` | The slicing engine |
| `crates/core`, `crates/mesh` | Profiles, settings and G-code; reading and repairing models |
| `crates/anycubic-cloud` | Printing through the Anycubic Cloud |
| `crates/catalog` | The model hub |
| `crates/plugins` | Plugins: packages, permissions, their network and the G-code check |
| `resources/plugins` | The official plugins |
| `resources/profiles` | Printer profiles |

For anything bigger than a fix, open an issue first, so that nobody writes something that will not be merged.

1. Fork the repository and start your branch from `dev`.
2. Keep one subject per pull request, and add a test for what you changed.
3. Everything has to work on macOS, Windows and Linux.
4. Run the same checks as the CI:

   ```sh
   pnpm lint && pnpm typecheck && pnpm test
   cargo fmt --all --check
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace
   ```

5. Write the commit message as `type(scope): what changed`, for example `fix(engine): close gaps in thin walls`.
6. Open the pull request to `dev`, not `main`. Say what changed and why, with screenshots if it is visible.

Do not copy code from another slicer into the engine. Ideas are fine; if you use a file with its own license, such as
profiles, say where it came from.

## License

Brixell Slicer is [AGPL-3.0](LICENSE). By contributing you agree to publish your contribution under it.
