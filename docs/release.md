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

## Cada versão (automático)

1. Espere o CI ficar verde na `main`.
2. No GitHub: **Actions › Release › Run workflow**. Preencha a versão nova (ex.: `0.2.0`) e,
   se quiser, o texto "o que mudou". Vazio, o texto vira a lista dos commits `feat`/`fix`/`perf`
   desde a última versão.
3. O workflow sobe a versão (`scripts/bump-version.mjs`), faz o commit na `main`, cria a tag
   `v0.2.0` e publica o release com:
   - `Brixell.Slicer_0.2.0_universal.dmg` (Mac, Apple Silicon e Intel);
   - `Brixell.Slicer_0.2.0_x64-setup.exe` (Windows);
   - os arquivos `.sig` e o `latest.json` do updater.
4. Pronto: o release sai publicado (não é rascunho). Na próxima vez que alguém abrir o app,
   aparece o aviso "Nova versão" com o texto do que mudou e as opções Instalar agora,
   Na próxima vez que abrir e Depois.

O updater lê `https://github.com/gustavofvs/brixell-slicer/releases/latest/download/latest.json`.
Isso só funciona com o repositório **público** e pega apenas o último release que não é
pré-lançamento.

Também dá para fazer à mão: `node scripts/bump-version.mjs 0.2.0`, commit, push,
`git tag v0.2.0 && git push origin v0.2.0`.

## Versão de teste

Para gerar instaladores de teste sem mudar a versão, crie a tag `v<versão>-test.N` (ex.: `v0.1.0-test.1`) e envie com `git push origin <tag>`. O workflow publica na hora como **pré-lançamento**, com o aviso "versão de teste". O updater do app ignora pré-lançamentos, então ninguém recebe a versão de teste como atualização.
