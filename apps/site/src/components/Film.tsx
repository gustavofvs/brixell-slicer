"use client";

import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Lang } from "@/lib/site";

/** A silent video that plays while it is on screen, and can be stopped. */
export function Film({ lang, name, label, width = 1280, height = 800, className, focus }: { lang: Lang; name: string; label: string; width?: number; height?: number; className?: string; focus?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const stopped = useRef(false);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    stopped.current = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !stopped.current) void el.play().catch(() => {});
        else el.pause();
      },
      { threshold: 0.35 },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const toggle = () => {
    const el = video.current!;
    stopped.current = !el.paused;
    if (el.paused) void el.play();
    else el.pause();
  };
  return (
    <figure className={`film ${className ?? ""}`}>
      <video
        ref={video}
        muted
        loop
        playsInline
        preload="none"
        poster={`/media/${name}.webp`}
        width={width}
        height={height}
        aria-label={label}
        style={focus ? { objectPosition: focus } : undefined}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      >
        <source src={`/media/${name}.mp4`} type="video/mp4" />
      </video>
      <button type="button" className="film-button" onClick={toggle} aria-label={playing ? (lang === "pt" ? "Pausar o vídeo" : "Pause the video") : lang === "pt" ? "Tocar o vídeo" : "Play the video"}>
        {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </button>
    </figure>
  );
}

export function Shot({ name, alt, width, height, className }: { name: string; alt: string; width: number; height: number; className?: string }) {
   
  return <img className={`shot ${className ?? ""}`} src={`/media/${name}.webp`} alt={alt} width={width} height={height} loading="lazy" decoding="async" />;
}
