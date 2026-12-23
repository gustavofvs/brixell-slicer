---
title: O que é um fatiador 3D
head: O que é um fatiador 3D (slicer) e para que serve
group: Comece por aqui
description: Fatiador é o programa que transforma um modelo 3D nas instruções que a impressora segue. Veja como funciona, passo a passo e em português simples.
updated: 2026-12-23
---
**Um fatiador 3D (em inglês, *slicer*) é o programa que corta um modelo 3D em camadas finas e escreve o caminho que o bico da impressora vai fazer em cada uma.** Sem ele, a impressora não entende o arquivo. Ele recebe um STL ou 3MF e entrega um G-code.

## Por que ele existe

Um modelo 3D diz só a forma da peça. A impressora precisa saber outra coisa: para onde ir, em que velocidade, com quanto plástico e a que temperatura. O fatiador faz essa tradução. Uma peça de 5 cm vira centenas de milhares de movimentos.

## O caminho de uma peça

1. **O modelo.** Você baixa pronto ou desenha. Os formatos comuns são STL, 3MF, OBJ e STEP.
2. **O fatiador.** Você abre o modelo, escolhe a impressora e o filamento, e clica em fatiar.
3. **O G-code.** É o arquivo de instruções. Ele vai para a impressora pela internet, pela rede ou num cartão.
4. **A impressão.** A impressora segue o G-code linha por linha, de baixo para cima.

## O que você decide no fatiador

| Ajuste | O que muda | Um começo seguro com bico de 0,4 mm |
|---|---|---|
| Altura de camada | Acabamento e tempo | 0,2 mm |
| Paredes | Força da peça | 2 a 4 |
| Preenchimento | Força, peso e tempo | 15% |
| Suportes | Segurar partes no ar | Só quando houver partes no ar |
| Temperatura | Grudar uma camada na outra | A indicada no rolo |

Esses números são os do perfil padrão do Brixell para a Kobra 4. Os guias de [altura de camada](/guias/altura-de-camada) e [preenchimento](/guias/preenchimento) mostram o que muda na prática.

## Qualquer fatiador serve para qualquer impressora?

Não. Ele precisa ter o perfil da sua: tamanho da mesa, limites de velocidade e o código que ela espera no início e no fim. Use um que já traga esse perfil. Veja [qual fatiador usar](/comparar) para a sua marca.

## Fatiador é pago?

Os mais usados são grátis: Brixell, Bambu Studio, OrcaSlicer, PrusaSlicer e Cura.

## Fatiador e programa de modelagem são a mesma coisa?

Não. O de modelagem cria a peça, como Tinkercad, Fusion ou Blender. O fatiador prepara a peça pronta para imprimir.

## Veja um funcionando

Na página inicial você pode [soltar um arquivo seu e fatiar no navegador](/#experimente), sem instalar nada. É o mesmo motor do programa.
