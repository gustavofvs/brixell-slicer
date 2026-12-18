# Como lançar uma versão

## Uma vez só: chave do updater

A chave pública já está no `apps/desktop/src-tauri/tauri.conf.json`. A privada foi gerada no Mac do Gustavo.
Ela precisa estar nos segredos do GitHub para o workflow de release assinar as atualizações:

```sh
# No Mac, na pasta do projeto. Troque o caminho se a chave estiver em outro lugar.
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/brixell.key
# Só se a chave tiver senha:
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
```

Guarde uma cópia da chave privada fora do computador (gerenciador de senhas, por exemplo).
Se ela se perder, os apps instalados não aceitam mais atualizações (decisão D5).

Se precisar gerar uma chave nova: `pnpm --filter desktop tauri signer generate -w ~/.tauri/brixell.key`,
depois troque o `pubkey` no `tauri.conf.json` pelo conteúdo de `~/.tauri/brixell.key.pub`.

## Cada versão

1. Suba a versão em `Cargo.toml` (`workspace.package.version`), por exemplo `0.2.0`.
2. Commit e push na `main`; espere o CI ficar verde nos dois sistemas.
3. Crie e envie a tag com a mesma versão:
   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```
4. O workflow **Release** gera e anexa num rascunho de release:
   - `Brixell.Slicer_0.2.0_universal.dmg` (Mac, Apple Silicon e Intel);
   - `Brixell.Slicer_0.2.0_x64-setup.exe` (Windows);
   - os arquivos `.sig` e o `latest.json` do updater.
5. Baixe, teste no Mac (e no Windows, se tiver) e publique o rascunho no GitHub.
   Só depois de publicado o updater dos apps instalados enxerga a versão nova.

## Versão de teste

Para gerar instaladores de teste sem mudar a versão, crie a tag `v<versão>-test.N` (ex.: `v0.1.0-test.1`) e envie com `git push origin <tag>`. O workflow publica na hora como **pré-lançamento**, com o aviso "versão de teste". O updater do app ignora pré-lançamentos, então ninguém recebe a versão de teste como atualização.
