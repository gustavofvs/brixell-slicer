# Instalar o Brixell Slicer

O app ainda não tem assinatura paga da Apple nem da Microsoft. Por isso o sistema avisa na primeira abertura.
É um passo só, e depois o app abre normalmente e se atualiza sozinho.

## macOS (11 Big Sur ou mais novo, Apple Silicon ou Intel)

1. Baixe o arquivo `.dmg` da página de versões.
2. Abra o `.dmg` e arraste o Brixell Slicer para a pasta **Aplicativos**.
3. Abra o app. O macOS vai dizer que não pode verificar o desenvolvedor. Clique em **OK**.
4. Vá em **Ajustes do Sistema → Privacidade e Segurança**, role até o aviso sobre o Brixell Slicer e clique em **Abrir Mesmo Assim**.
5. Confirme com a sua senha. Pronto.

Pelo Terminal, no lugar dos passos 3 a 5:

```sh
xattr -dr com.apple.quarantine "/Applications/Brixell Slicer.app"
```

## Windows 10 e 11

1. Baixe o arquivo `-setup.exe` da página de versões.
2. Abra o instalador. Se aparecer "O Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo**.
3. Siga o instalador. Ele instala só para o seu usuário e não pede administrador.
