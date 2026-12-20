import { ArrowUp, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { BrixFace } from "../../slicer/ui/Brix";
import {
  answerUserQuestion,
  buildProactiveTips,
  type BrixActionId,
  type BrixContext,
  type BrixMessage,
} from "./brixAdvisor";
import { pillBtn, pillInput } from "./pillStyles";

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
    <section
      aria-label={t.printer.workbench.copilot.title}
      className="flex min-h-[420px] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <BrixFace size={36} busy={busy} />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{t.printer.workbench.copilot.title}</h2>
            <p className="truncate text-xs text-muted-foreground">{t.printer.workbench.copilot.subtitle}</p>
          </div>
        </div>
        {messages.length > 0 && (
          <Hint label={t.printer.workbench.copilot.clearChat}>
            <Button
              size="icon-sm"
              variant="ghost"
              className={pillBtn()}
              aria-label={t.printer.workbench.copilot.clearChat}
              onClick={() => setMessages([])}
            >
              <RotateCcw />
            </Button>
          </Hint>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-5">
          {proactive.length > 0 && (
            <div className="flex flex-col gap-2.5">
              {proactive.map((tip) => (
                <div key={tip.id} className="rounded-2xl border border-border px-4 py-3">
                  <p className="text-sm leading-relaxed text-card-foreground">{tip.text}</p>
                  {tip.actions && tip.actions.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {tip.actions.map((a) => (
                        <Button key={a.id} size="xs" variant="ghost" className={pillBtn("active")} onClick={() => void onAction(a.id)}>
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
            <div className="flex flex-col gap-3 border-t border-border pt-3">
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col gap-1.5 ${m.role === "user" ? "items-end" : "items-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                      m.role === "user"
                        ? "rounded-br-sm border border-primary/50 bg-primary/10 text-foreground"
                        : "rounded-bl-sm border border-border text-card-foreground"
                    }`}
                  >
                    {m.text}
                  </div>
                  {m.role === "brix" && m.actions && m.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.actions.map((a) => (
                        <Button key={a.id} size="xs" variant="ghost" className={pillBtn("active")} onClick={() => void onAction(a.id)}>
                          {a.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 pt-1">
            {t.printer.workbench.copilot.quickChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => ask(chip)}
                className="rounded-full border border-border bg-transparent px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-border-strong hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>

      <form
        className="flex items-center gap-2 border-t border-border p-3.5"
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
          className={cn("h-9 flex-1 text-sm", pillInput)}
        />
        <Button type="submit" size="icon" variant="ghost" className={pillBtn("active")} disabled={!input.trim()} aria-label={t.printer.workbench.copilot.send}>
          <ArrowUp />
        </Button>
      </form>
    </section>
  );
}
