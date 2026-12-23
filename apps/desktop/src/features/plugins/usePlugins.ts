import { useSyncExternalStore } from "react";
import { pluginHost, type Snapshot } from "./runtime/host";

/** What the plugins look like now; the actions are on `pluginHost`. */
export function usePlugins(): Snapshot {
  return useSyncExternalStore(pluginHost.subscribe, pluginHost.snapshot);
}
