import { t } from "@/i18n/pt-BR";
import type { WorkbenchSideTab } from "./workbenchNav";

export type WorkbenchFeatureId = keyof typeof t.printer.workbench.subFeatures;

export interface WorkbenchFeature {
  id: WorkbenchFeatureId;
  tab: WorkbenchSideTab;
  keywords: string;
}

export const WORKBENCH_FEATURES: readonly WorkbenchFeature[] = [
  // Overview
  { id: "camera", tab: "overview", keywords: "camera video transmissao ao vivo agora webcam stream imagem" },
  { id: "bedCheck", tab: "overview", keywords: "mesa livre vazia ocupada objeto verificar ia visao escaneamento placa peca" },
  { id: "task", tab: "overview", keywords: "impressao atual progresso tarefa camada tempo restante pausar cancelar velocidade" },
  { id: "aceSummary", tab: "overview", keywords: "resumo filamentos ace slots cores status" },
  // ACE / Filaments & Drying
  { id: "spools", tab: "ace", keywords: "carretel carretel3d spool filamento gramas peso restante estoque cor material rfid pla petg abs tpu" },
  { id: "drying", tab: "ace", keywords: "secagem secar umidade desumidificar temperatura tempo predefinicao recomendacao dry" },
  { id: "feedRetract", tab: "ace", keywords: "alimentar retrair carregar descarregar puxar empurrar filamento ace feed retract" },
  // Brix Copilot
  { id: "copilot", tab: "brix", keywords: "brix copiloto assistente ia chat conversa pergunta ajuda recomendacao" },
  { id: "quickActions", tab: "brix", keywords: "acoes rapidas 1 clique pre-aquecer dica diagnostico" },
  // Thermal & Fans
  { id: "nozzle", tab: "thermal", keywords: "bico extrusor hotend nozzle temperatura aquecer pre-aquecer graus" },
  { id: "bed", tab: "thermal", keywords: "mesa cama aquecida bed temperatura graus resfriar" },
  { id: "fans", tab: "thermal", keywords: "ventoinha fan cooler refrigeracao resfriamento velocidade porcentagem" },
  // Axis & Movement
  { id: "jog", tab: "axis", keywords: "mover eixos movimento x y z passo distancia jog subir descer posicao bico mesa onde coordenada" },
  { id: "home", tab: "axis", keywords: "home zerar origem referencia todos eixos auto home" },
  { id: "motors", tab: "axis", keywords: "destravar liberar desligar motores stepper livre" },
  // Settings
  { id: "light", tab: "settings", keywords: "luz lampada led iluminacao brilho intensidade ligar desligar remota" },
  { id: "ai", tab: "settings", keywords: "ia inteligencia artificial espaguete falha residuo deteccao camera pasta" },
  { id: "aceConfig", tab: "settings", keywords: "auto alimentacao autofeed backup ace recarregar atualizar" },
  { id: "rename", tab: "settings", keywords: "renomear nome apelido editar impressora" },
  { id: "firmwareUpdate", tab: "settings", keywords: "firmware atualizacao update versao kobra ace" },
  // Device
  { id: "deviceInfo", tab: "device", keywords: "dispositivo info modelo serie serial mac rede ip horas impressoes volume bico" },
  { id: "lubrication", tab: "device", keywords: "lubrificar graxa oleo manutencao fuso trilho eixo horas impressas limpeza" },
];

export function normalizeSearchText(input: string): string {
  return input
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function matchTabSubFeatures(tab: WorkbenchSideTab, rawQuery: string): WorkbenchFeature[] {
  const tokens = normalizeSearchText(rawQuery.trim())
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  return WORKBENCH_FEATURES.filter((feat) => {
    if (feat.tab !== tab) return false;
    const haystack = normalizeSearchText(`${t.printer.workbench.subFeatures[feat.id]} ${feat.keywords}`);
    return tokens.every((tok) => haystack.includes(tok));
  });
}
