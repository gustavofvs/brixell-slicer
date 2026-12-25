import { ArrowUp, RotateCcw } from "@/components/icons";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { BrixFace } from "../../slicer/ui/Brix";
import { answerUserQuestion, buildProactiveTips, type BrixActionId, type BrixContext, type BrixMessage } from "./brixAdvisor";
import { panel, pillBtn, pillInput, primaryBtn } from "./pillStyles";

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
    <section aria-label={t.printer.workbench.copilot.title} className={cn(panel, "flex h-[calc(100dvh-210px)] min-h-[420px] flex-col overflow-hidden")}>
      <div className="flex items-center justify-between gap-2 border-b border-border px-6 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <BrixFace size={56} mood={busy || context.job?.state === "printing" ? "busy" : "idle"} live interactive />
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{t.printer.workbench.copilot.title}</h2>
            <p className="truncate text-sm text-muted-foreground">{t.printer.workbench.copilot.subtitle}</p>
          </div>
        </div>
        {messages.length > 0 && (
          <Hint label={t.printer.workbench.copilot.clearChat}>
            <Button size="icon-sm" variant="ghost" className={pillBtn()} aria-label={t.printer.workbench.copilot.clearChat} onClick={() => setMessages([])}>
              <RotateCcw />
            </Button>
          </Hint>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-5 p-6">
          {proactive.length > 0 && (
            <div className="divide-y divide-border">
              {proactive.map((tip) => (
                <div key={tip.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 py-3.5 first:pt-0">
                  <p className="min-w-[16rem] flex-1 text-sm leading-relaxed text-pretty">{tip.text}</p>
                  {tip.actions && tip.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {tip.actions.map((a) => (
                        <Button key={a.id} size="sm" variant="ghost" className={pillBtn("active")} onClick={() => void onAction(a.id)}>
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
            <div className="flex flex-col gap-3 border-t border-border pt-5">
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col gap-1.5 ${m.role === "user" ? "items-end" : "items-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                      m.role === "user" ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-muted text-foreground"
                    }`}
                  >
                    {m.text}
                  </div>
                  {m.role === "brix" && m.actions && m.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.actions.map((a) => (
                        <Button key={a.id} size="sm" variant="ghost" className={pillBtn("active")} onClick={() => void onAction(a.id)}>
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
                className="rounded-lg border border-border bg-transparent px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:border-border-strong hover:bg-muted/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>

      <form
        className="flex items-center gap-2 border-t border-border p-4"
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
          className={cn("h-10 flex-1 text-sm", pillInput)}
        />
        <Button type="submit" size="icon" className={cn("size-10", primaryBtn)} disabled={!input.trim()} aria-label={t.printer.workbench.copilot.send}>
          <ArrowUp />
        </Button>
      </form>
    </section>
  );
}
