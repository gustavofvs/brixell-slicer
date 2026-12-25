import { ExternalLink, Play } from "@/components/icons";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { inDesktopApp } from "@/lib/tauri";
import { hubApi } from "../api";
import { t } from "@/i18n";

/** Safely renders Markdown/HTML-lite model descriptions without `dangerouslySetInnerHTML`. */
export function RichDescription({ text, thingId = 0 }: { text: string; thingId?: number }) {
  const blocks = parseBlocks(text);
  if (blocks.length === 0) return null;

  return (
    <div className="flex flex-col gap-2.5 text-sm leading-relaxed text-foreground/90">
      {blocks.map((block, i) => {
        switch (block.kind) {
          case "heading":
            return (
              <h5 key={i} className="pt-1.5 text-sm font-semibold tracking-tight text-foreground">
                {renderInline(block.text, thingId)}
              </h5>
            );
          case "hr":
            return <hr key={i} className="my-1 border-border/80" />;
          case "image":
            return <DescriptionImage key={i} thingId={thingId} url={block.url} alt={block.alt} href={block.href} />;
          case "youtube":
            return <YouTubeCard key={i} thingId={thingId} videoId={block.videoId} href={block.url} />;
          case "quote":
            return (
              <blockquote key={i} className="border-l-2 border-primary/45 pl-3 text-muted-foreground italic">
                {renderInline(block.text, thingId)}
              </blockquote>
            );
          case "list":
            return (
              <ul key={i} className="flex list-disc flex-col gap-1 pl-5">
                {block.items.map((item, j) => (
                  <li key={j} className="break-words">
                    {renderInline(item, thingId)}
                  </li>
                ))}
              </ul>
            );
          case "orderedList":
            return (
              <ol key={i} className="flex list-decimal flex-col gap-1 pl-5">
                {block.items.map((item, j) => (
                  <li key={j} className="break-words">
                    {renderInline(item, thingId)}
                  </li>
                ))}
              </ol>
            );
          case "paragraph":
            return (
              <p key={i} className="break-words whitespace-pre-line">
                {renderInline(block.text, thingId)}
              </p>
            );
        }
      })}
    </div>
  );
}

type Block =
  | { kind: "heading"; text: string }
  | { kind: "hr" }
  | { kind: "image"; url: string; alt: string; href?: string }
  | { kind: "youtube"; videoId: string; url: string }
  | { kind: "quote"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "orderedList"; items: string[] }
  | { kind: "paragraph"; text: string };

function safeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function getAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = re.exec(attrs);
  return match ? (match[1] ?? match[2] ?? match[3] ?? null) : null;
}

function decodeEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–");
}

function normalizeText(raw: string): string {
  return decodeEntities(
    raw
      .replace(/\r\n/g, "\n")
      // Preserve images before stripping tags.
      .replace(/<img\b([^>]*)>/gi, (_all, attrs: string) => {
        const src = getAttr(attrs, "src");
        if (!src || !safeUrl(src)) return "";
        const alt = (getAttr(attrs, "alt") ?? "").replace(/[[\]]/g, "");
        return `\n![${alt}](${src.trim()})\n`;
      })
      // Preserve anchors before stripping tags.
      .replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_all, attrs: string, inner: string) => {
        const href = getAttr(attrs, "href");
        if (!href || !safeUrl(href)) return inner;
        const label = inner.trim();
        if (label.startsWith("![")) return `[${label}](${href.trim()})`;
        const plain = label.replace(/<[^>]+>/g, "").trim() || href.trim();
        return `[${plain}](${href.trim()})`;
      })
      .replace(/<hr\s*\/?>/gi, "\n---\n")
      .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, "\n### $1\n")
      .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
      .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|blockquote)>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, "")
      // Thingiverse wraps long Markdown links between `]` and `(http...)`.
      .replace(/\]\s*\n\s*\((https?:\/\/)/gi, "]($1"),
  );
}

const STANDALONE_LINKED_IMAGE_RE = /^\[!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\]\((https?:\/\/[^\s)]+)\)$/i;
const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/i;
const HR_RE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const HEADING_RE = /^#{1,6}\s*(.+?)\s*#*$/;
const BULLET_RE = /^[-*•]\s+(.+)$/;
const ORDERED_RE = /^\d+[.)]\s+(.+)$/;
const QUOTE_RE = /^>\s*(.+)$/;
const BARE_URL_LINE_RE = /^(https?:\/\/[^\s)]+)$/i;

function extractYouTubeId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com") {
      const v = parsed.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1] && /^[A-Za-z0-9_-]{11}$/.test(parts[1])) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

function parseBlocks(raw: string): Block[] {
  const lines = normalizeText(raw).split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  let orderedList: string[] = [];
  let quote: string[] = [];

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
  const flushOrdered = () => {
    if (orderedList.length > 0) {
      blocks.push({ kind: "orderedList", items: orderedList });
      orderedList = [];
    }
  };
  const flushQuote = () => {
    const joined = quote.join("\n").trim();
    if (joined) blocks.push({ kind: "quote", text: joined });
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushList();
    flushOrdered();
    flushQuote();
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushAll();
      continue;
    }

    if (HR_RE.test(trimmed)) {
      flushAll();
      blocks.push({ kind: "hr" });
      continue;
    }

    const linkedImg = STANDALONE_LINKED_IMAGE_RE.exec(trimmed);
    if (linkedImg) {
      flushAll();
      blocks.push({ kind: "image", alt: linkedImg[1] ?? "", url: linkedImg[2]!, href: linkedImg[3] });
      continue;
    }

    const img = STANDALONE_IMAGE_RE.exec(trimmed);
    if (img) {
      flushAll();
      blocks.push({ kind: "image", alt: img[1] ?? "", url: img[2]! });
      continue;
    }

    const bareUrl = BARE_URL_LINE_RE.exec(trimmed);
    if (bareUrl) {
      const ytId = extractYouTubeId(bareUrl[1]!);
      if (ytId) {
        flushAll();
        blocks.push({ kind: "youtube", videoId: ytId, url: bareUrl[1]! });
        continue;
      }
    }

    const heading = HEADING_RE.exec(trimmed);
    if (heading) {
      flushAll();
      const text = heading[1]?.trim() ?? "";
      if (text) blocks.push({ kind: "heading", text });
      continue;
    }

    const q = QUOTE_RE.exec(trimmed);
    if (q) {
      flushPara();
      flushList();
      flushOrdered();
      quote.push(q[1]!.trim());
      continue;
    }

    const bullet = BULLET_RE.exec(trimmed);
    if (bullet) {
      flushPara();
      flushOrdered();
      flushQuote();
      const item = bullet[1]?.trim() ?? "";
      if (item) list.push(item);
      continue;
    }

    const ordered = ORDERED_RE.exec(trimmed);
    if (ordered) {
      flushPara();
      flushList();
      flushQuote();
      const item = ordered[1]?.trim() ?? "";
      if (item) orderedList.push(item);
      continue;
    }

    flushList();
    flushOrdered();
    flushQuote();
    para.push(trimmed);
  }

  flushAll();
  return blocks;
}

const INLINE_TOKEN_RE =
  /\[!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)\]\((https?:\/\/[^\s)]+)\)|!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)"]+)(?:\s+"[^"]*")?\)|\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\*([^*\n]+)\*|(https?:\/\/[^\s)<>]+)/gi;

function compactUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, "");
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const label = `${host}${path}${parsed.search}`;
    return label.length > 52 ? `${label.slice(0, 49)}…` : label;
  } catch {
    return url;
  }
}

function renderInline(text: string, thingId: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const re = new RegExp(INLINE_TOKEN_RE.source, INLINE_TOKEN_RE.flags);
  let key = 0;

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(<Fragment key={`t-${key++}`}>{text.slice(lastIndex, match.index)}</Fragment>);
    }

    if (match[2] && match[3]) {
      nodes.push(<DescriptionImage key={`li-${key++}`} thingId={thingId} alt={match[1] ?? ""} url={match[2]} href={match[3]} />);
    } else if (match[5]) {
      nodes.push(<DescriptionImage key={`i-${key++}`} thingId={thingId} alt={match[4] ?? ""} url={match[5]} />);
    } else if (match[6] && match[7]) {
      const label = match[6];
      const href = match[7];
      nodes.push(
        <a
          key={`a-${key++}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={href}
          className="inline-flex items-baseline gap-0.5 font-medium text-primary underline decoration-primary/35 underline-offset-2 transition-colors hover:decoration-primary"
        >
          <span>{renderInlineSimple(label)}</span>
          <ExternalLink aria-hidden="true" className="inline size-3 shrink-0 translate-y-[1px] opacity-70" />
        </a>,
      );
    } else if (match[8] || match[9]) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold text-foreground">
          {match[8] ?? match[9]}
        </strong>,
      );
    } else if (match[10]) {
      nodes.push(
        <code key={`c-${key++}`} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
          {match[10]}
        </code>,
      );
    } else if (match[11]) {
      nodes.push(
        <em key={`e-${key++}`} className="italic">
          {match[11]}
        </em>,
      );
    } else if (match[12]) {
      const cleaned = match[12].replace(/[.,;:!?)'"]+$/, "");
      const trailing = match[12].slice(cleaned.length);
      nodes.push(
        <Fragment key={`u-${key++}`}>
          <a
            href={cleaned}
            target="_blank"
            rel="noopener noreferrer"
            title={cleaned}
            className="inline-flex items-baseline gap-0.5 font-medium text-primary underline decoration-primary/35 underline-offset-2 transition-colors hover:decoration-primary"
          >
            <span>{compactUrlLabel(cleaned)}</span>
            <ExternalLink aria-hidden="true" className="inline size-3 shrink-0 translate-y-[1px] opacity-70" />
          </a>
          {trailing}
        </Fragment>,
      );
    }

    lastIndex = re.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={`t-${key}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return nodes;
}

function renderInlineSimple(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} className="rounded bg-muted px-1 font-mono text-xs">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

function useProxiedImage(thingId: number, url: string): { src: string | null; failed: boolean } {
  const desktop = inDesktopApp();
  const [state, setState] = useState<{ url: string; src: string | null; failed: boolean }>({
    url,
    src: desktop ? null : url,
    failed: false,
  });

  useEffect(() => {
    if (!desktop || !url) return;
    let live = true;
    const controller = new AbortController();
    void hubApi.thumbnailUrl(thingId, url, controller.signal).then((resolved) => {
      if (!live) return;
      if (resolved) setState({ url, src: resolved, failed: false });
      else setState({ url, src: null, failed: true });
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [desktop, thingId, url]);

  if (!desktop) return { src: url, failed: false };
  return state.url === url ? { src: state.src, failed: state.failed } : { src: null, failed: false };
}

function DescriptionImage({ thingId, url, alt, href }: { thingId: number; url: string; alt: string; href?: string }) {
  const { src, failed } = useProxiedImage(thingId, url);
  const [imgError, setImgError] = useState(false);

  if (failed || imgError) {
    if (!href && !alt) return null;
    const target = href ?? url;
    return (
      <a
        href={target}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-muted"
      >
        <span>{alt || compactUrlLabel(target)}</span>
        <ExternalLink className="size-3 shrink-0" />
      </a>
    );
  }

  if (!src) {
    return <div aria-hidden="true" className="my-1 h-40 w-full animate-pulse rounded-xl border border-border bg-muted/50" />;
  }

  const image = (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setImgError(true)}
      className="max-h-96 w-auto max-w-full rounded-xl border border-border bg-muted/30 object-contain"
    />
  );

  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="my-1 block w-fit">
        {image}
      </a>
    );
  }

  return <figure className="my-1 flex flex-col gap-1">{image}</figure>;
}

function YouTubeCard({ thingId, videoId, href }: { thingId: number; videoId: string; href: string }) {
  const thumbUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const { src, failed } = useProxiedImage(thingId, thumbUrl);
  const [imgError, setImgError] = useState(false);

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="group my-1 flex max-w-md items-center gap-3 overflow-hidden rounded-2xl border border-border bg-muted/35 p-2 transition-colors hover:border-primary/45 hover:bg-muted/60"
    >
      <div className="relative h-18 w-32 shrink-0 overflow-hidden rounded-xl bg-black/80">
        {src && !failed && !imgError && (
          <img
            src={src}
            alt="YouTube video"
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/25">
          <span className="flex size-8 items-center justify-center rounded-full bg-red-600 text-white shadow-md transition-transform duration-200 group-hover:scale-110">
            <Play className="size-3.5 translate-x-[1px] fill-current" />
          </span>
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pr-1">
        <span className="text-xs font-semibold text-foreground">YouTube</span>
        <span className="truncate text-2xs text-muted-foreground">{compactUrlLabel(href)}</span>
        <span className="mt-0.5 inline-flex items-center gap-1 text-2xs font-medium text-primary">
          {t.hub.detail.watchVideo}
          <ExternalLink className="size-3" />
        </span>
      </div>
    </a>
  );
}
