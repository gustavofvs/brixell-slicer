import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n/pt-BR";
import { api, asAppError } from "../api";
import type { ProfileDetail, ProfileKind } from "../types";

/** Saves a profile, asking before another one of the person's goes; null when they keep it. */
export async function saveProfile(kind: ProfileKind, base: string, name: string, changes: Record<string, unknown>): Promise<ProfileDetail | null> {
  try {
    return await api.saveUserProfile(kind, base, name, changes);
  } catch (err) {
    const error = asAppError(err);
    if (error.code !== "profileExists") throw err;
    const choice = await confirm({
      tone: "danger",
      title: t.warnings.replaceProfileTitle(error.detail),
      description: t.warnings.replaceProfileDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "replace", label: t.warnings.replaceProfileConfirm, variant: "destructive" },
      ],
    });
    return choice === "replace" ? api.saveUserProfile(kind, base, error.detail, changes, true) : null;
  }
}

/** Deletes one of the person's profiles after asking; false when they keep it. */
export async function deleteProfile(kind: ProfileKind, name: string): Promise<boolean> {
  const choice = await confirm({
    tone: "danger",
    title: t.warnings.deleteProfileTitle(name),
    description: t.warnings.deleteProfileDesc,
    choices: [
      { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
      { id: "delete", label: t.warnings.deleteProfileConfirm, variant: "destructive" },
    ],
  });
  if (choice !== "delete") return false;
  await api.deleteUserProfile(kind, name);
  return true;
}
