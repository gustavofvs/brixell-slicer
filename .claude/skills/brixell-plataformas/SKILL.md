---
name: brixell-plataformas
description: Regras para o Brixell Slicer funcionar igual no macOS (principal) e no Windows, incluindo CI, empacotamento sem conta Apple Developer, atualização e sincronização entre computadores. Use ao mexer em código nativo, caminhos, atalhos, build, CI, release ou sincronização.
---

# macOS + Windows

O macOS é a plataforma principal; o Windows tem paridade total. "Funciona no meu PC" não basta.

## Código

- **Caminhos:** sempre `std::path::PathBuf` / `tauri::path` (`app_data_dir`, `app_cache_dir`...). Nunca concatene `/` ou `\` à mão. Nada de caminho fixo tipo `C:\`.
- **Nomes de arquivo:** o macOS ignora maiúsculas por padrão e o Windows também, mas o Linux do CI não. Importe com a grafia exata.
- **Atalhos:** use `CmdOrCtrl` nos menus do Tauri e `mod` no front (`metaKey` no Mac, `ctrlKey` no Windows). Mostre o símbolo certo (⌘ ou Ctrl).
- **Menus:** no macOS, menu da aplicação na barra superior (Sobre, Ajustes ⌘, , Sair ⌘Q). No Windows, menu dentro da janela ou na bandeja.
- **Bandeja/barra de menus:** o agente usa `tray-icon` nos dois. Ícone monocromático "template" no Mac.
- **Início automático:** `tauri-plugin-autostart` (LaunchAgent no Mac, registro de inicialização no Windows).
- **Credenciais:** crate `keyring` (Keychain / Gerenciador de Credenciais). Nunca em arquivo de texto.
- **OrcaSlicer:** procure em `/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer` e `%ProgramFiles%\OrcaSlicer\orca-slicer.exe`, depois no caminho salvo nas Configurações. Grave a versão encontrada junto com cada fatiamento.
- **Processos filhos:** no Windows use `CREATE_NO_WINDOW` para o Orca não abrir janela de console.
- **Fim de linha:** `.gitattributes` com `* text=auto eol=lf`. Scripts `.ps1` e `.bat` com CRLF.
- **Fontes e renderização:** teste a interface no Retina (2x) e no Windows com escala de 125% e 150%.

## Sincronização entre os dois computadores

- A fonte da verdade é o Supabase. O cache local (SQLite) é descartável.
- Arquivos versionados por hash: edição gera versão nova, nunca sobrescreve.
- Impressora: **um agente dono por vez** (lease no banco com validade curta, renovada a cada poucos segundos). Quem não é dono manda o comando pela nuvem para o dono.
- Fatiamentos registram a versão do Orca e do perfil. Versões diferentes entre Mac e PC geram aviso.

## Distribuição sem conta Apple Developer (fase atual)

Enquanto o app não dá retorno, **não pagamos a conta Apple (US$ 99/ano) nem certificado no Windows**. Como funciona:

- **macOS:**
  - Build com **assinatura ad-hoc** (`"signingIdentity": "-"` em `bundle.macOS`). Sem isso o app nem abre em Apple Silicon.
  - Entregue em `.dmg` universal (`--target universal-apple-darwin`).
  - Na primeira abertura, o macOS bloqueia por ser de "desenvolvedor não identificado". O usuário vai em **Ajustes do Sistema → Privacidade e Segurança → "Abrir Mesmo Assim"**. Alternativa no Terminal: `xattr -dr com.apple.quarantine "/Applications/Brixell Slicer.app"`.
  - O instalador e o site mostram esse passo com imagens.
  - Quem compila do código-fonte no próprio Mac não passa por isso.
- **Windows:**
  - Instalador `.msi`/NSIS sem assinatura.
  - O SmartScreen avisa: **"Mais informações → Executar assim mesmo"**. Documente com imagem.
- **Atualização automática:** o Tauri Updater usa uma chave **própria e grátis** (minisign, `tauri signer generate`), sem relação com a Apple. A chave privada fica só nos segredos do GitHub; a pública vai no app.
- **Quando o app der certo:** trocar para Developer ID + notarização (Apple) e certificado de assinatura (Windows). Muda só a configuração do CI, nada no código.

## CI (GitHub Actions)

- Matriz em **todo** pull request: `macos-latest` (arm64) e `windows-latest`. Release também gera o binário universal do Mac.
- Ações fixadas por SHA de commit, não por tag. `permissions:` mínimas por job (`contents: read`; `contents: write` só no release).
- Cache de Cargo e de pnpm.
- Passos: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, lint e testes do front, `tauri build`.
- Release por tag `v*`: gera `.dmg`, `.msi`, `latest.json` do updater e notas da versão.

## Checklist de paridade (rodar antes de cada versão)

Nos dois sistemas:
- [ ] instalar e abrir
- [ ] abrir peça e fatiar
- [ ] enviar para a impressora e ver progresso e câmera
- [ ] conectar a CLI via MCP
- [ ] atalhos e menus
- [ ] iniciar com o sistema
- [ ] atualizar da versão anterior
- [ ] trocar de computador no meio de um trabalho
