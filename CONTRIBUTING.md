# Contributing to Brixell Slicer

Thank you for helping. Issues and pull requests are in English, so that everyone can follow them.

## Report a bug or suggest something

Open an [issue](https://github.com/gustavofvs/brixell-slicer/issues). For a bug, include the app version, your system, your
printer, what you did and what happened. A model or project file that shows the problem helps a lot. Remove access codes,
serial numbers and account details from logs and screenshots.

Found a security problem? Do not post the details in a public issue. Open one that only asks for a private contact.

## Integrations

Want the app to work with another printer? Integrations will be **plugins**, which you can write without changing the app's
code. The format is a draft and the app cannot install plugins yet, so what helps most now is:

- **Try the format on your printer.** Follow [Build an integration](docs/plugins/build-an-integration.md), or
  [have an AI do it](docs/plugins/README.md#have-an-ai-write-it), up to the tests.
- **Tell us what does not fit.** Open an issue titled `Integration: <printer>` with the protocol it uses, links to its
  documentation, and what the format is missing.
- **Offer to test on a real printer.** Say the model and firmware in the same kind of issue.

Keep your plugin in your own repository, with the license you choose. How to publish it for others will be explained here
when the app supports it.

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
