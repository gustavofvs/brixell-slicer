# Perfis de impressora

Perfis no formato do OrcaSlicer (JSON achatado, sem `inherits`), usados pela ponte de linha de comando
e como valores de partida das configurações do Brixell.

## anycubic-kobra-4

- **Origem:** Anycubic Slicer Next 2.0.0.7 (macOS), pasta `Contents/Resources/profiles/Anycubic` do app,
  perfis `Anycubic Kobra 4 0.4 nozzle`. Copiados sem alteração em 2026-12-18.
- **Licença:** AGPL-3.0, a mesma do Anycubic Slicer Next (derivado do OrcaSlicer / Bambu Studio / PrusaSlicer).
  Créditos à Anycubic e aos autores desses projetos.
- **Conteúdo:** máquina (mesa 260 × 260 × 260 mm, firmware Klipper, ACE por troca de filamento),
  9 perfis de processo (0,08 a 0,28 mm) e 20 perfis de filamento para bico 0,4 mm.

Para atualizar: copie de novo os arquivos `*Kobra 4 0.4 nozzle*` de uma versão nova do Anycubic Slicer Next
e rode `cargo test -p brixell-core` (os testes conferem que os perfis abrem e têm os campos que usamos).

## Fotos das impressoras

- `apps/desktop/src/assets/printers/kobra-4.webp`: capa `Anycubic Kobra 4_cover.png` da mesma pasta de perfis
  do Anycubic Slicer Next 2.0.0.7, reduzida para 640 px em WebP. Imagem e marca são da Anycubic; usadas só para
  mostrar qual impressora está escolhida, como os fatiadores fazem.
