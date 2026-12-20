import { Fragment, type ReactNode } from "react";

/** Safely renders plain-text / Markdown-lite model descriptions without `dangerouslySetInnerHTML`. */
export function RichDescription({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5 text-sm leading-relaxed text-foreground/90">
      {blocks.map((block, i) => {
        if (block.kind === "heading") {
          return (
            <h5 key={i} className="pt-1 text-sm font-semibold text-foreground">
              {renderInline(block.text)}
            </h5>
          );
        }
        if (block.kind === "list") {
          return (
            <ul key={i} className="flex list-disc flex-col gap-1 pl-5">
              {block.items.map((item, j) => (
                <li key={j} className="break-words">
                  {renderInline(item)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={i} className="break-words whitespace-pre-line">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}

type Block =
  | { kind: "heading"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "paragraph"; text: string };

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function parseBlocks(raw: string): Block[] {
  const lines = normalizeText(raw).split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];

  const flushPara = () => {
    const joined = para.join("\n").trim();
    if (joined) blocks.push({ kind: "paragraph", text: joined });
    para = [];
  };
  const flushList = () => {
    if (list.length > 0) {
      blocks.push({ kind: "list", items: list });
      list = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      flushList();
      continue;
    }

    const heading = /^#{1,4}\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushPara();
      flushList();
      const text = heading[1]?.trim() ?? "";
      if (text) blocks.push({ kind: "heading", text });
      continue;
    }

    const bullet = /^[-*•]\s+(.*)$/.exec(trimmed);
    if (bullet) {
      flushPara();
      const item = bullet[1]?.trim() ?? "";
      if (item) list.push(item);
      continue;
    }

    flushList();
    para.push(trimmed);
  }

  flushPara();
  flushList();
  return blocks;
}

const INLINE_PATTERN = /(\*\*[^*]+\*\*|https?:\/\/[^\s)<>]+)/g;

function renderInline(text: string): ReactNode[] {
  const parts = text.split(INLINE_PATTERN);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (/^https?:\/\//i.test(part)) {
      const cleaned = part.replace(/[.,;:]+$/, "");
      const trailing = part.slice(cleaned.length);
      return (
        <Fragment key={i}>
          <a
            href={cleaned}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            {cleaned}
          </a>
          {trailing}
        </Fragment>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}
