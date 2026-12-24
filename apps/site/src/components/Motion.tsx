"use client";

import Lenis from "lenis";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** What comes in softly the first time it is seen. */
const TITLES = "main h2.huge, .macro-text h2, .family-text h2, .open h2, .erp-steps h2, .drawn h2";
const RISES =
  "main .lead, main .actions, .shelf li, .stage-tabs, .try, .knobs, .next-more, .macro-text p, .family-text p, .plans > *, .open li, .open > div > p, .erp-steps li, .two > *, .orders, .printers li, .video-item, .release, .cubes, .drawn li, .doc-groups section";

/** Calm movement for the whole site: the wheel glides, and each block arrives instead of being there. */
export function Motion() {
  const path = usePathname();
  const lenis = useRef<Lenis | null>(null);
  const first = useRef(true);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const l = (lenis.current = new Lenis({ lerp: 0.085, wheelMultiplier: 0.9, autoRaf: true, anchors: true, allowNestedScroll: true }));
    return () => {
      lenis.current = null;
      l.destroy();
    };
  }, []);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!first.current) {
      // Next already moved the page; the glide of the last one must not carry on.
      lenis.current?.stop();
      lenis.current?.start();
      document.querySelector("main")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: "ease-out" });
    }
    first.current = false;
    // Only what is still below the screen: nothing that was already read hides again.
    const below = (query: string) => [...document.querySelectorAll<HTMLElement>(query)].filter((el) => el.getBoundingClientRect().top > innerHeight);
    const titles = below(TITLES);
    const rises = below(RISES).filter((el) => !el.parentElement?.closest(".rise"));
    titles.forEach((el) => el.classList.add("unveil"));
    rises.forEach((el) => el.classList.add("rise"));
    const all = [...titles, ...rises];
    const done = (e: TransitionEvent) => {
      const el = e.currentTarget as HTMLElement;
      if (e.target !== el || e.propertyName !== "transform") return;
      el.classList.remove("rise", "unveil", "here");
      el.style.removeProperty("--wait");
      el.removeEventListener("transitionend", done);
    };
    const seen = new IntersectionObserver(
      (entries) => {
        entries
          .filter((e) => e.isIntersecting)
          .forEach(({ target }, i) => {
            const el = target as HTMLElement;
            seen.unobserve(el);
            el.addEventListener("transitionend", done);
            el.style.setProperty("--wait", `${Math.min(i, 7) * 0.09}s`);
            el.classList.add("here");
          });
      },
      { rootMargin: "0px 0px -9% 0px" },
    );
    all.forEach((el) => seen.observe(el));
    return () => {
      seen.disconnect();
      all.forEach((el) => el.classList.remove("rise", "unveil", "here"));
    };
  }, [path]);
  return null;
}
