import { t } from "@/i18n";

/** The printers name their speeds in English. */
export const speedName = (title: string) => t.printer.workbench.task.speedNames[title.trim().toLowerCase()] ?? title;
