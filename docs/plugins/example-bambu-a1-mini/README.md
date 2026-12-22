# Example: Bambu Lab A1 mini

The integration explained in [Build an integration](../build-an-integration.md). It compiles, and its tests pass
without a printer. It has **not** been tried on a real A1 mini, and the app cannot install plugins yet
([status](../README.md#status)).

```sh
rustup target add wasm32-unknown-unknown
cargo test
cargo build --release --target wasm32-unknown-unknown
```

Three things that `plugin.json` names are left out of this folder, because each author has to get them from the source:

- `certs/bambu-ca.pem`: the public certificate authority of Bambu Lab printers.
- `profiles/a1-mini/`: machine, process and filament profiles.
- `icon.svg`: your own icon, not the manufacturer's logo.
