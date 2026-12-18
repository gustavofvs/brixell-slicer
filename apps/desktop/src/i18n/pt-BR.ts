/**
 * Interface strings in Brazilian Portuguese. Every user-facing text goes here,
 * so adding a new language later means adding a sibling file with the same keys.
 */
export const ptBR = {
  home: {
    tagline: "Fatiador, impressoras, fábrica e lojas num lugar só.",
    status: "Fundação pronta",
    statusDetail: "O app está rodando. O fatiador chega no próximo bloco.",
  },
  about: {
    title: "Sobre esta versão",
    version: "Versão",
    system: "Sistema",
    architecture: "Arquitetura",
    loading: "Carregando…",
    unavailable: "Indisponível fora do app",
    loadError: "Não foi possível ler os dados desta versão.",
  },
  os: {
    macos: "macOS",
    windows: "Windows",
    linux: "Linux",
  } as Record<string, string>,
  updates: {
    title: "Atualizações",
    check: "Procurar atualizações",
    checking: "Procurando atualizações…",
    upToDate: "Você está na versão mais recente.",
    available: (version: string) => `Versão ${version} disponível.`,
    install: "Baixar e instalar",
    downloading: (percent: number | null) =>
      percent === null ? "Baixando…" : `Baixando… ${percent}%`,
    ready: "Atualização instalada. Reinicie para usar a nova versão.",
    restart: "Reiniciar agora",
    error: "Não foi possível procurar atualizações. Confira a internet e tente de novo.",
    retry: "Tentar de novo",
    devOnly: "Atualizações automáticas só funcionam no app instalado.",
  },
} as const;

export type Messages = typeof ptBR;

export const t: Messages = ptBR;
