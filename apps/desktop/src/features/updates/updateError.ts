import { t } from "@/i18n";

export type UpdateFailure = "offline" | "notReady" | "failed";

/**
 * Why an update stopped. The updater plugin only hands over its message, so this reads it:
 * a version can be out before the file for this system is, and that is not the user's internet.
 */
export function updateFailure(err: unknown, online = navigator.onLine): UpdateFailure {
  const message = err instanceof Error ? err.message : String(err);
  if (!online) return "offline";
  if (message.includes("in the response `platforms` object")) return "notReady";
  // reqwest: no connection, no DNS, or a download cut halfway.
  if (/error sending request|error decoding response body|timed out/i.test(message)) return "offline";
  return "failed";
}

export function updateFailureText(reason: UpdateFailure): string {
  return { offline: t.updates.error, notReady: t.updates.notReady, failed: t.updates.failed }[reason];
}
