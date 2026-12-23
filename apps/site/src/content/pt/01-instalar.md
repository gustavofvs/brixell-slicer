---
title: Instalar o app
group: Começar
description: Baixe e abra no Mac, no Windows ou no Linux, e passe pelo aviso da primeira vez.
---
Baixe o instalador na [página de download](/baixar). O site mostra sempre a versão mais nova.

## Por que aparece um aviso

A Apple e a Microsoft cobram por um certificado que identifica quem fez o programa. O Brixell ainda não tem esse certificado, então o sistema avisa que não conhece o desenvolvedor. Isso acontece só na primeira vez. O código é aberto: qualquer pessoa pode [ler no GitHub](https://github.com/gustavofvs/brixell-slicer).

## Mac

Funciona no macOS 11 ou mais novo, com chip Apple ou Intel.

1. Abra o arquivo `.dmg` que você baixou.
2. Arraste o **Brixell Slicer** para a pasta **Aplicativos**.
3. Abra o app. O Mac diz que não pode verificar o desenvolvedor. Clique em **OK**.
4. Vá em **Ajustes do Sistema › Privacidade e Segurança**, desça até a mensagem sobre o Brixell e clique em **Abrir Mesmo Assim**.
5. Confirme com a sua senha.

Se preferir o Terminal, este comando faz o mesmo que os passos 3 a 5:

```sh
xattr -dr com.apple.quarantine "/Applications/Brixell Slicer.app"
```

## Windows

Funciona no Windows 10 e no 11.

1. Abra o arquivo que termina em `-setup.exe`.
2. Se aparecer "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.
3. Siga o instalador. Ele instala só para o seu usuário e não pede senha de administrador.

## Linux

- **Debian e Ubuntu:** instale o `.deb`.
- **Outras distribuições:** use o `.AppImage`. Dê permissão de execução e abra, sem instalar nada.

```sh
chmod +x Brixell*.AppImage
./Brixell*.AppImage
```

## Atualizações

Depois de instalado, o app avisa quando sai uma versão nova. Veja [como atualizar](/docs/atualizacoes).
