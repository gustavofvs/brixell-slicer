import { convertFileSrc } from "@tauri-apps/api/core";
import { inDesktopApp } from "@/lib/tauri";
import page from "../sandbox.html?raw";
import boot from "./boot.js?raw";
import worker from "./worker.js?raw";

/** Same rules the app's own scheme sends (SANDBOX_CSP in plugin_commands.rs), for a plain browser. */
const RULES =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

export interface Boot {
  id: string;
  code: string;
  settings: Record<string, unknown>;
  /** The app's, such as `pt-BR`. */
  language: string;
}

let opened: Promise<Window> | null = null;
const failures = new Map<number, (message: string) => void>();
let run = 0;

/** The hidden page all plugins run under. Its origin is nobody's, so it sees nothing of the app. */
function open(): Promise<Window> {
  opened ??= new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.display = "none";
    addEventListener("message", (e) => {
      if (e.source !== frame.contentWindow) return;
      const m = e.data as { ready?: boolean; failed?: number; message?: string };
      if (m.ready) resolve(frame.contentWindow!);
      else if (m.failed) failures.get(m.failed)?.(m.message ?? "");
    });
    if (inDesktopApp()) frame.src = convertFileSrc("", "brixell-plugin");
    else frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="${RULES}">${page}`;
    document.body.append(frame);
  });
  return opened;
}

/** Starts a worker with a plugin's code; the port is the only way to it. */
export async function startWorker(about: Boot, onFail: (message: string) => void): Promise<{ port: MessagePort; stop: () => void }> {
  const frame = await open();
  const id = ++run;
  const { port1, port2 } = new MessageChannel();
  failures.set(id, onFail);
  frame.postMessage({ start: id, runtime: `${worker}\n${boot}`, boot: about }, "*", [port2]);
  return {
    port: port1,
    stop: () => {
      failures.delete(id);
      frame.postMessage({ stop: id }, "*");
    },
  };
}
