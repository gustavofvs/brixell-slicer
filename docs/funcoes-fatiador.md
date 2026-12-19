# Funções do fatiador: Orca, Bambu Studio e Anycubic Slicer Next

Lista de tudo o que os três fatiadores fazem, para o Brixell não deixar nada de fora.
Ela é a régua do bloco 1 (e do 1B, o motor próprio): cada linha sai de "falta" para "pronto".
Quem vem do Orca encontra cada função no mesmo lugar (mesmas abas, mesmos atalhos).

Legenda: ✅ pronto · 🟡 parcial · ⬜ falta. Origem: **O** Orca, **B** Bambu Studio, **A** Anycubic Slicer Next.

Atualizado em 2026-12-19.

## Telas e navegação

| Função | Origem | Situação |
|---|---|---|
| Tela inicial com recentes | O B A | ✅ (projetos salvos entram com o `.3mf` do projeto) |
| Abas Início / Preparar / Visualizar | O B A | ✅ |
| Aba Dispositivo (controlar a impressora) | O B A | ⬜ bloco 2 |
| Aba Projeto (anotações, fotos, BOM) | B | ⬜ |
| Várias placas no mesmo projeto | O B A | ✅ (barra de placas, mover peças entre placas, salvas no .3mf) |
| Assistente na tela (Brix) | Brixell | ✅ |
| Barra de título própria, sem cara de site | Brixell | ✅ |
| Tema claro e escuro | O B A | ✅ (claro, escuro ou sistema, salvo) |
| Desfazer / refazer (Ctrl+Z / Ctrl+Y) | O B A | ✅ (100 passos; peças, ajustes e filamentos) |
| Copiar / colar peças | O B A | ✅ |
| Selecionar várias peças (Shift, caixa) | O B A | ✅ (Shift/⌘ clique, ⌘A e Shift + arrastar) |

## Projeto e arquivos

| Função | Origem | Situação |
|---|---|---|
| Abrir STL e 3MF | O B A | ✅ |
| Abrir OBJ, STEP, AMF, SVG | O B A | 🟡 (OBJ, AMF e SVG prontos; STEP falta, precisa de um leitor CAD) |
| Arrastar e soltar arquivos | O B A | ✅ |
| Salvar / abrir projeto `.3mf` com placas e ajustes | O B A | ✅ (⌘S; abre no Orca também; uma placa por enquanto) |
| Exportar G-code | O B A | ✅ |
| Exportar placa como STL / 3MF | O B A | ✅ (no ⌘K) |
| Exportar G-code de todas as placas | O B A | ✅ (uma pasta, um arquivo por placa) |
| Enviar para a impressora pela rede | O B A | ⬜ bloco 2 |
| Importar perfis do Orca / Bambu | O B | ✅ (.json, .zip, .orca_printer, .orca_filament, .bbscfg, .bbsflmt) |

## Mesa e objetos (aba Preparar)

| Função | Origem | Situação |
|---|---|---|
| Mesa da impressora em 3D com textura e grade | O B A | ✅ |
| Mover (M) com setas e arrastando na mesa | O B A | ✅ |
| Girar (R) | O B A | ✅ (passo de 5°) |
| Escalar (S), proporcional | O B A | ✅ |
| Escalar por eixo e por medida em mm | O B A | ✅ (com cadeado de proporção) |
| Deitar na face (F) | O B A | ✅ |
| Organizar (A) | O B A | ✅ (sem girar; falta girar para caber) |
| Orientação automática | O B A | ✅ (lado plano maior; falta pesar balanços) |
| Formas prontas (cubo, cilindro, esfera, cone, rosca) | O B A | ✅ |
| Duplicar (Ctrl+D) e instâncias (+/−) | O B A | ✅ (cópias mantêm giro, tamanho e filamento) |
| Excluir, limpar mesa | O B A | ✅ |
| Centralizar | O B A | ✅ |
| Espelhar | O B A | ✅ |
| Cortar (C), com conectores | O B A | ✅ (reto ou inclinado em X/Y, cada metade na face cortada, pino e furo ou furos com pinos soltos) |
| Dividir em objetos / em partes | O B A | ✅ |
| Booleano (unir, subtrair, interseção) | O B | ✅ (peças selecionadas, e aplicar partes/negativos na malha) |
| Texto 3D em relevo (T) | O B | ✅ (fontes do computador; peça nova, relevo ou gravado) |
| Medir (U) | O B | ✅ (dois cliques: distância e ΔX ΔY ΔZ) |
| Modificadores (cubo/cilindro com ajustes próprios) | O B A | ✅ (e partes, partes negativas; formas prontas ou arquivo) |
| Bloqueador de suporte / aplicador de suporte | O B A | ✅ |
| Ajustes por objeto e por faixa de altura | O B A | ✅ |
| Altura de camada variável (adaptativa e pincel) | O B A | ✅ (motor Brixell) |
| Pintar suporte (L) | O B A | ✅ (ferramenta Pintar, P; motor Brixell) |
| Pintar costura (P) | O B A | ✅ (ferramenta Pintar, P; motor Brixell) |
| Pintar cores (N) e ligar cor ↔ slot do ACE | O B A | ✅ (ferramenta Pintar, P; motor Brixell) |
| Consertar malha | O B A | ✅ (solda vértices, desvira faces, fecha furos simples) |
| Simplificar malha | O B | ✅ (manter 75%, 50%, 25% ou 10%) |
| Aviso de peça fora da mesa / alta demais | O B A | ✅ |
| Vistas padrão (3D, cima, frente, enquadrar) | O B A | ✅ |
| Animação ao chegar na mesa | Brixell | ✅ |

## Impressora, filamento e perfis

| Função | Origem | Situação |
|---|---|---|
| Escolher impressora | O B A | ✅ (só Kobra 4 por enquanto) |
| Assistente para adicionar impressoras e marcas | O B A | ⬜ |
| Editar perfil da impressora (mesa, bico, G-code inicial/final) | O B A | ✅ (cópia com seu nome; Rust valida limites) |
| Escolher filamento por slot do ACE, com cor | O B A | ✅ |
| Ler os filamentos carregados no ACE | B A | ⬜ bloco 2 |
| Editar perfil do filamento (temperaturas, fluxo, ventilação) | O B A | ✅ |
| Salvar perfis próprios do usuário | O B A | ✅ (impressora, filamento e predefinição de impressão) |
| Comparar perfis | O B | ✅ (só os ajustes diferentes, lado a lado) |
| Calibrações (temperatura, fluxo, pressure advance, retração, velocidade máxima) | O | ✅ (em Filamentos → Calibrar) |

## Ajustes de impressão (abas do Processo)

O Orca tem perto de 300 ajustes de processo. Hoje o Brixell mostra cerca de 140, todos explicados em português.
Os que faltam entram aba por aba, cada um com o texto do que faz, quando mexer e o efeito.

| Aba | Exemplos | Situação |
|---|---|---|
| Qualidade | altura de camada, primeira camada, largura de linha, costura, precisão, alisamento, buracos, rampa | ✅ |
| Resistência | paredes, topo/fundo, preenchimento (todos os desenhos), ângulo, ponte, anti-pele | ✅ |
| Velocidade | todas as velocidades, aceleração, jerk, fluxo volumétrico, desaceleração em balanços | ✅ |
| Suporte | normal/árvore, ângulo, densidade, interface, distância Z, só da mesa, borda | ✅ |
| Aderência | aba (tipos, largura, orelhas), contorno, jangada | ✅ |
| Multicor | torre de limpeza, purga no preenchimento/objeto, volumes de purga | ✅ |
| Outros / especiais | vaso espiral, pele difusa, sequência por objeto, G-code personalizado, pós-processamento | ✅ (G-code personalizado e scripts de pós-processamento no perfil da impressora) |

## Visualização (aba Visualizar)

| Função | Origem | Situação |
|---|---|---|
| Camadas com barra vertical | O B A | ✅ |
| Barra horizontal para andar dentro da camada | O B A | ✅ (bico no ponto atual; ← → e ↑ ↓ no teclado) |
| Ver o G-code do movimento atual | O B A | ✅ |
| Cores por tipo de linha e por filamento | O B A | ✅ |
| Cores por altura, largura, velocidade, ventilação, temperatura, fluxo | O B A | ✅ |
| Esconder/mostrar cada tipo de linha | O B A | ✅ (e cada filamento) |
| Simular a impressão (bico andando) | O B | ✅ (tocar/pausar com Espaço, velocidades 1× a 64×) |
| Tempo, filamento, camadas | O B A | ✅ |
| Custo real por peça | Brixell | ✅ |
| Tempo por tipo de linha e por camada | O B A | ✅ (na legenda e na barra de movimentos) |
| Trocas de cor e pausa em camada | O B A | ✅ |
| Animação de "imprimindo" enquanto fatia | Brixell | ✅ |

## Fatiamento

| Função | Origem | Situação |
|---|---|---|
| Fatiar a placa | O B A | ✅ (via Anycubic Slicer Next / Orca) |
| Cancelar | O B A | ✅ |
| Fatiar todas as placas | O B A | ✅ (uma depois da outra; cada placa guarda a sua prévia) |
| Motor próprio Brixell em Rust | Brixell | ✅ (fases A–E; padrão da Kobra 4, Orca como reserva) |
| Cache: mesma peça + mesmo perfil = resultado na hora | Brixell | ✅ (últimos 16 fatiamentos da sessão) |
