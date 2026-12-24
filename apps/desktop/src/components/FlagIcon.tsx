import type { LocaleId } from "@/lib/locale";

/** Crisp inline SVG flags (WebView2 on Windows renders flag emojis as plain letters). */
export function FlagIcon({ id }: { id: LocaleId }) {
  return (
    <span className="inline-flex h-[13px] w-[18px] shrink-0 overflow-hidden rounded-[3px] ring-1 ring-black/15" aria-hidden="true">
      {id === "pt-BR" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#009c3b" />
          <polygon points="9,1.8 16,6.5 9,11.2 2,6.5" fill="#ffdf00" />
          <circle cx="9" cy="6.5" r="2.6" fill="#002776" />
          <path d="M6.6 6.2 Q9 5.3 11.4 6.9" stroke="#ffffff" strokeWidth="0.6" fill="none" />
        </svg>
      )}
      {id === "en-US" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#ffffff" />
          <rect y="0" width="18" height="1.86" fill="#b22234" />
          <rect y="3.71" width="18" height="1.86" fill="#b22234" />
          <rect y="7.43" width="18" height="1.86" fill="#b22234" />
          <rect y="11.14" width="18" height="1.86" fill="#b22234" />
          <rect width="8" height="7.43" fill="#3c3b6e" />
        </svg>
      )}
      {id === "es" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#c60b1e" />
          <rect y="3.25" width="18" height="6.5" fill="#ffc400" />
        </svg>
      )}
      {id === "de" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="4.33" fill="#111111" />
          <rect y="4.33" width="18" height="4.34" fill="#dd0000" />
          <rect y="8.67" width="18" height="4.33" fill="#ffce00" />
        </svg>
      )}
      {id === "fr" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="6" height="13" fill="#002395" />
          <rect x="6" width="6" height="13" fill="#ffffff" />
          <rect x="12" width="6" height="13" fill="#ed2939" />
        </svg>
      )}
      {id === "it" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="6" height="13" fill="#009246" />
          <rect x="6" width="6" height="13" fill="#ffffff" />
          <rect x="12" width="6" height="13" fill="#ce2b37" />
        </svg>
      )}
      {id === "ja" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#ffffff" />
          <circle cx="9" cy="6.5" r="3.4" fill="#bc002d" />
        </svg>
      )}
      {id === "zh-CN" && (
        <svg viewBox="0 0 18 13" className="h-full w-full">
          <rect width="18" height="13" fill="#de2910" />
          <polygon points="4.2,2.2 4.8,3.9 6.6,3.9 5.1,5 5.7,6.7 4.2,5.6 2.7,6.7 3.3,5 1.8,3.9 3.6,3.9" fill="#ffde00" />
          <circle cx="7.9" cy="2.6" r="0.55" fill="#ffde00" />
          <circle cx="9" cy="4.0" r="0.55" fill="#ffde00" />
          <circle cx="9" cy="5.7" r="0.55" fill="#ffde00" />
          <circle cx="7.9" cy="7.0" r="0.55" fill="#ffde00" />
        </svg>
      )}
    </span>
  );
}
