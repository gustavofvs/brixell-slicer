import { asAppError } from "../../slicer/api";

/** Moves an answer to the worker instead of copying it. */
export class Moved {
  constructor(
    readonly value: unknown,
    readonly buffers: Transferable[],
  ) {}
}

type Answer = (call: string, args: unknown[]) => unknown;

interface FromWorker {
  id?: number;
  call?: string;
  args?: unknown[];
  value?: unknown;
  error?: string;
  stack?: string;
  started?: boolean;
  log?: string;
  level?: "info" | "warn" | "error";
}

/** The line to one worker: both sides ask and answer over it. */
export class Rpc {
  private next = 0;
  private readonly waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private closed: Error | null = null;
  /** Settles when the plugin's code ran and its `start` ended. */
  readonly started: Promise<void>;
  private settle!: { resolve: () => void; reject: (e: Error) => void };

  constructor(
    private readonly port: MessagePort,
    answer: Answer,
    onLog: (text: string, level: "info" | "warn" | "error") => void,
  ) {
    this.started = new Promise((resolve, reject) => {
      this.settle = { resolve, reject };
    });
    // Whoever calls hears about a failed start; nobody listening is fine too.
    this.started.catch(() => {});
    port.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.log !== undefined) onLog(m.log, m.level ?? "info");
      else if (m.started !== undefined) {
        if (m.started) this.settle.resolve();
        else this.fail(m);
      } else if (m.call !== undefined) void this.serve(answer, m.id!, m.call, m.args ?? []);
      else {
        const w = this.waiting.get(m.id!);
        this.waiting.delete(m.id!);
        if (!w) return;
        if (m.error === undefined) w.resolve(m.value);
        else {
          if (m.stack) onLog(m.stack, "error");
          w.reject(new Error(m.error));
        }
      }
    };
  }

  private fail(m: FromWorker) {
    const e = new Error(m.error);
    if (m.stack) e.stack = m.stack;
    this.close(e);
  }

  private async serve(answer: Answer, id: number, call: string, args: unknown[]) {
    try {
      const value = await answer(call, args);
      if (this.closed) return;
      if (value instanceof Moved) this.port.postMessage({ id, value: value.value }, value.buffers);
      else this.port.postMessage({ id, value });
    } catch (e) {
      if (this.closed) return;
      const { code, detail } = e instanceof Error ? { code: "unknown", detail: e.message } : asAppError(e);
      this.port.postMessage({ id, code, error: detail || code });
    }
  }

  get busy(): boolean {
    return this.waiting.size > 0;
  }

  async call<T>(name: string, args: unknown[] = [], move: Transferable[] = []): Promise<T> {
    if (this.closed) throw this.closed;
    return new Promise<T>((resolve, reject) => {
      const id = ++this.next;
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.port.postMessage({ id, call: name, args }, move);
    });
  }

  close(why: Error) {
    if (this.closed) return;
    this.closed = why;
    this.settle.reject(why);
    for (const w of this.waiting.values()) w.reject(why);
    this.waiting.clear();
    this.port.close();
  }
}
