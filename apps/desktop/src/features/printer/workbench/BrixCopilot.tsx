import { ArrowUp, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { BrixFace } from "../../slicer/ui/Brix";
import {
  answerUserQuestion,
  buildProactiveTips,
  type BrixActionId,
  type BrixContext,
  type BrixMessage,
} from "./brixAdvisor";

interface BrixCopilotProps {
  context: BrixContext;
  busy?: boolean;
  onAction: (action: BrixActionId) => Promise<void> | void;
}

export function BrixCopilot({ context, busy = false, onAction }: BrixCopilotProps) {
  const [messages, setMessages] = useState<BrixMessage[]>([]);
  const [input, setInput] = useState("");
  const nextIdRef = useRef(1);
  const proactive = buildProactiveTips(context);

  const ask = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const seq = nextIdRef.current++;
    const userMsg: BrixMessage = {
      id: `user-${seq}`,
      role: "user",
      text,
    };
    const reply = { ...answerUserQuestion(text, context), id: `brix-${seq}` };
    setMessages((prev) => [...prev, userMsg, reply]);
    setInput("");
  };

  return (
    <aside
      aria-label={t.printer.workbench.copilot.title}
      className="flex h-full min-h-0 flex-col border-l border-border bg-sidebar max-[1020px]:border-t max-[1020px]:border-l-0"
    >
      {/* Header matching native Brixell sidebars */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrixFace size={34} busy={busy} />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{t.printer.workbench.copilot.title}</h2>
            <p className="truncate text-2xs text-muted-foreground">{t.printer.workbench.copilot.subtitle}</p>
          </div>
        </div>
        {messages.length > 0 && (
          <Hint label={t.printer.workbench.copilot.clearChat}>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={t.printer.workbench.copilot.clearChat}
              onClick={() => setMessages([])}
            >
              <RotateCcw />
            </Button>
          </Hint>
        )}
      </div>

      {/* Proactive tips + conversation feed */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-4">
          {proactive.length > 0 && (
            <div className="flex flex-col gap-2">
              {proactive.map((tip) => (
                <div key={tip.id} className="rounded-2xl border border-border bg-card p-3 shadow-card">
                  <p className="text-xs leading-relaxed text-card-foreground">{tip.text}</p>
                  {tip.actions && tip.actions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tip.actions.map((a) => (
                        <Button key={a.id} size="xs" variant="outline" onClick={() => void onAction(a.id)}>
                          {a.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {messages.length > 0 && (
            <div className="flex flex-col gap-2.5 border-t border-border pt-3">
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col gap-1.5 ${m.role === "user" ? "items-end" : "items-start"}`}>
                  <div
                    className={`max-w-[92%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                      m.role === "user"
                        ? "rounded-br-sm bg-primary text-primary-foreground"
                        : "rounded-bl-sm border border-border bg-card text-card-foreground shadow-card"
                    }`}
                  >
                    {m.text}
                  </div>
                  {m.role === "brix" && m.actions && m.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.actions.map((a) => (
                        <Button key={a.id} size="xs" variant="outline" onClick={() => void onAction(a.id)}>
                          {a.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Quick prompts */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {t.printer.workbench.copilot.quickChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => ask(chip)}
                className="rounded-full border border-border bg-background/80 px-2.5 py-1 text-2xs text-muted-foreground transition-colors hover:border-border-strong hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>

      {/* Input box */}
      <form
        className="flex items-center gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.printer.workbench.copilot.placeholder}
          aria-label={t.printer.workbench.copilot.placeholder}
          className="h-8 flex-1 bg-background text-xs"
        />
        <Button type="submit" size="icon-sm" disabled={!input.trim()} aria-label={t.printer.workbench.copilot.send}>
          <ArrowUp />
        </Button>
      </form>
    </aside>
  );
}
