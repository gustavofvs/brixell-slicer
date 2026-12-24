"use client";

import { Play, RotateCw, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import print from "@/content/brix.print.json";
import { decodePaths, type Paths } from "@/lib/engine/paths";
import { duration, number, say } from "@/lib/format";
import type { Summary } from "@/lib/engine/host.js";
import type { Lang } from "@/lib/site";
import { onThread, threadColor } from "../spool";
import { brixPaths, movesAt, usePrintScene } from "./usePrint";
import type { Paint } from "./scene";
import type { SliceRequest } from "./worker";

const FORMATS = ["stl", "3mf", "obj", "step", "stp"];
/** Kinds of the engine; `.stp` is the same as `.step`. */
const kindOf = (name: string) => {
  const i = FORMATS.indexOf(name.slice(name.lastIndexOf(".") + 1).toLowerCase());
  return i === 4 ? 3 : i;
};
const MAX_BYTES = 60 * 1024 * 1024;

type Answer = { summary: Summary; paths: Uint8Array; took: number } | { error: string };

/** The real engine, in the page: the file is opened and sliced here and never sent anywhere. */
export function TryIt({ lang }: { lang: Lang }) {
  const t = say(lang);
  const canvas = useRef<HTMLCanvasElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const file = useRef<{ name: string; bytes: Uint8Array; kind: number } | null>(null);
  const paths = useRef<Paths | null>(null);
  const view = useRef({ fresh: false, layer: 0, playing: false, dirty: true, drag: null as null | { x: number; y: number }, yaw: -0.62, lift: 0.42, resting: 0 });

  const [name, setName] = useState("Brix");
  const [result, setResult] = useState<(Summary & { took?: number }) | null>(print as Summary);
  const [quality, setQuality] = useState(1);
  const [supports, setSupports] = useState(false);
  const [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [paint, setPaint] = useState<Paint>("filament");
  const [layer, setLayer] = useState(print.layers);

  const errors: Record<string, string> = {
    format: t("Este tipo de arquivo não abre aqui. Use STL, 3MF, OBJ ou STEP.", "This kind of file does not open here. Use STL, 3MF, OBJ or STEP."),
    heavy: t("Esta peça é pesada demais para o navegador. No aplicativo ela abre.", "This part is too heavy for the browser. The app opens it."),
    unreadable: t("Não consegui ler o arquivo. Tente exportar de novo.", "I could not read this file. Try exporting it again."),
    empty: t("O arquivo não tem nenhuma peça dentro.", "There is no part in this file."),
    tooBig: t("A peça é maior que a mesa de 260 mm. Diminua no programa em que ela foi feita, ou use o aplicativo.", "The part is larger than the 260 mm plate. Scale it down where it was made, or use the app."),
    tooSmall: t("A peça é pequena demais para virar uma camada. O arquivo pode estar em metros ou polegadas.", "The part is too small to make a layer. The file may be in metres or inches."),
    engine: t("O motor parou no meio. Tente outra qualidade, ou abra no aplicativo.", "The engine stopped halfway. Try another quality, or open it in the app."),
  };

  const show = useCallback((p: Paths, layers: number) => {
    paths.current = p;
    Object.assign(view.current, { fresh: true, layer: matchMedia("(prefers-reduced-motion: reduce)").matches ? layers : 0, playing: true });
  }, []);

  const slice = useCallback(
    (options: { quality: number; supports: boolean; turn: number }) => {
      const f = file.current;
      if (!f) return;
      // A slice in progress is dropped with its worker: only the last choice matters.
      worker.current?.terminate();
      const w = (worker.current = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
      setBusy(true);
      setError(null);
      dispatchEvent(new CustomEvent("brix", { detail: "reel" }));
      w.onmessage = ({ data }: MessageEvent<Answer>) => {
        setBusy(false);
        if ("error" in data) {
          setError(data.error === "tooMany" ? "heavy" : data.error);
          dispatchEvent(new CustomEvent("brix", { detail: "shake" }));
          return;
        }
        setResult({ ...data.summary, took: data.took });
        setName(f.name);
        show(decodePaths(data.paths), data.summary.layers);
        dispatchEvent(new CustomEvent("brix", { detail: "cheer" }));
      };
      w.onerror = () => {
        setBusy(false);
        setError("engine");
      };
      const request: SliceRequest = { bytes: f.bytes, kind: f.kind, ...options };
      w.postMessage(request);
    },
    [show],
  );

  const open = async (picked: File | undefined) => {
    if (!picked) return;
    const kind = kindOf(picked.name);
    if (kind < 0) return setError("format");
    if (picked.size > MAX_BYTES) return setError("heavy");
    file.current = { name: picked.name.replace(/\.[^.]+$/, ""), bytes: new Uint8Array(await picked.arrayBuffer()), kind };
    setTurn(0);
    slice({ quality, supports, turn: 0 });
  };
  const change = async (next: Partial<{ quality: number; supports: boolean; turn: number }>) => {
    const options = { quality, supports, turn, ...next };
    setQuality(options.quality);
    setSupports(options.supports);
    setTurn(options.turn);
    file.current ??= { name: "Brix", kind: 1, bytes: new Uint8Array(await (await fetch("/app/brix.3mf")).arrayBuffer()) };
    slice(options);
  };

  useEffect(() => {
    void brixPaths().then((p) => {
      if (!paths.current) {
        paths.current = p;
        Object.assign(view.current, { fresh: true, layer: print.layers });
      }
    });
    const off = onThread(() => (view.current.dirty = true));
    return () => {
      off();
      worker.current?.terminate();
    };
  }, []);

  const state = usePrintScene(canvas, (scene, dt) => {
    const p = paths.current;
    const v = view.current;
    if (!p) return false;
    let changed = false;
    if (v.fresh) {
      v.fresh = false;
      v.dirty = true;
      scene.setPaths(p);
      changed = true;
    }
    if (v.dirty) {
      v.dirty = false;
      scene.setPaint(paint, threadColor());
      changed = true;
    }
    const layers = p.ends.length;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (v.playing) {
      // Slow at both ends: it starts and lands softly.
      const at = v.layer / layers;
      v.layer = Math.min(layers, v.layer + dt * layers * 0.17 * (0.12 + Math.sin(Math.PI * Math.min(1, at + 0.02)) * 0.95));
      if (v.layer >= layers) v.playing = false;
      setLayer(Math.round(v.layer));
      changed = true;
    }
    if (v.layer < layers && !still) {
      scene.follow(v.layer, dt);
      changed = true;
    } else if (changed) scene.setProgress(movesAt(p, v.layer));
    v.resting += dt;
    if (!v.drag && v.resting > 2.5 && !still) {
      v.yaw += dt * 0.12;
      changed = true;
    }
    if (scene.yaw !== v.yaw || scene.lift !== v.lift) changed = true;
    scene.yaw = v.yaw;
    scene.lift = v.lift;
    return changed;
  });

  useEffect(() => {
    view.current.dirty = true;
  }, [paint]);

  const qualities = [
    { mm: 0.28, label: t("Mais rápido", "Fastest") },
    { mm: 0.2, label: t("Equilibrado", "Balanced") },
    { mm: 0.12, label: t("Mais bonito", "Prettier") },
    { mm: 0.08, label: t("Extrema", "Extreme") },
  ];

  return (
    <div
      className="try"
      data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void open(e.dataTransfer.files[0]);
      }}
    >
      <div className="try-view">
        <canvas
          ref={canvas}
          aria-label={t(`Peça ${name} fatiada. Arraste para girar.`, `Part ${name}, sliced. Drag to turn.`)}
          role="img"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            view.current.drag = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const v = view.current;
            if (!v.drag) return;
            v.yaw -= (e.clientX - v.drag.x) * 0.008;
            if (e.pointerType === "mouse") v.lift = Math.min(1.45, Math.max(0.05, v.lift + (e.clientY - v.drag.y) * 0.006));
            v.drag = { x: e.clientX, y: e.clientY };
            v.resting = 0;
          }}
          onPointerUp={() => (view.current.drag = null)}
          onPointerCancel={() => (view.current.drag = null)}
        />
        {state === "unavailable" && <p className="try-off">{t("Seu navegador está sem 3D. O tempo e o plástico ao lado continuam certos.", "Your browser has no 3D. The time and plastic beside it are still right.")}</p>}
        {busy && (
          <p className="try-busy" role="status">
            {t("Fatiando", "Slicing")}
            <i aria-hidden="true" />
          </p>
        )}
        <div className="try-layers">
          <button
            type="button"
            className="round"
            aria-label={t("Imprimir de novo na tela", "Print again on screen")}
            onClick={() => Object.assign(view.current, { layer: 0, playing: true })}
          >
            <Play aria-hidden="true" />
          </button>
          <label>
            <span>
              {t("Camada", "Layer")} {layer} / {result?.layers ?? 0}
            </span>
            <input
              type="range"
              min={1}
              max={result?.layers ?? 1}
              value={Math.min(layer, result?.layers ?? 1)}
              onChange={(e) => {
                const value = Number(e.target.value);
                setLayer(value);
                Object.assign(view.current, { layer: value, playing: false, dirty: true });
              }}
            />
          </label>
          <button type="button" className="chip" aria-pressed={paint === "type"} onClick={() => setPaint(paint === "type" ? "filament" : "type")}>
            {t("Ver por tipo de linha", "Color by line type")}
          </button>
        </div>
      </div>

      <div className="try-side">
        <button type="button" className="try-drop" onClick={() => picker.current?.click()}>
          <Upload aria-hidden="true" />
          <strong>{t("Solte sua peça aqui", "Drop your part here")}</strong>
          <span>{t("ou clique para escolher. STL, 3MF, OBJ ou STEP.", "or click to choose. STL, 3MF, OBJ or STEP.")}</span>
        </button>
        <input
          ref={picker}
          type="file"
          hidden
          accept=".stl,.3mf,.obj,.step,.stp"
          onChange={(e) => {
            void open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <p className="try-error" role="alert">
          {error && (errors[error] ?? errors.engine)}
        </p>

        <fieldset disabled={busy}>
          <legend>{t("Quer mais rápido ou mais bonito?", "Quicker or prettier?")}</legend>
          <div className="try-quality">
            {qualities.map((q, i) => (
              <label key={q.mm} data-on={quality === i || undefined}>
                <input type="radio" name="quality" checked={quality === i} onChange={() => void change({ quality: i })} />
                <i aria-hidden="true" style={{ backgroundSize: `100% ${Math.max(2.5, q.mm * 26)}px` }} />
                <span>{q.label}</span>
                <small>{number(lang, q.mm, 2)} mm</small>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="try-row">
          <label className="switch">
            <input type="checkbox" checked={supports} disabled={busy} onChange={(e) => void change({ supports: e.target.checked })} />
            <i aria-hidden="true" />
            {t("Suportes embaixo do que fica no ar", "Supports under what hangs in the air")}
          </label>
          <button type="button" className="chip" disabled={busy} onClick={() => void change({ turn: (turn + 90) % 360 })}>
            <RotateCw aria-hidden="true" /> {t("Deitar", "Tip over")}
          </button>
        </div>

        {result && (
          <dl className="try-result" data-busy={busy || undefined} aria-live="polite">
            <div className="big">
              <dt>{t(`${name} fica pronto em`, `${name} is ready in`)}</dt>
              <dd>{duration(result.seconds)}</dd>
            </div>
            <div>
              <dt>{t("Plástico", "Plastic")}</dt>
              <dd>{number(lang, result.grams, 1)} g</dd>
            </div>
            <div>
              <dt>{t("Tamanho", "Size")}</dt>
              <dd>{result.size.map((v) => Math.round(v)).join(" × ")} mm</dd>
            </div>
          </dl>
        )}
        <p className="note">
          {result?.took
            ? t(`Fatiado aqui no seu navegador em ${number(lang, result.took / 1000, 1)} s. O arquivo não saiu do seu computador.`, `Sliced here in your browser in ${number(lang, result.took / 1000, 1)} s. The file never left your computer.`)
            : t("Tudo acontece aqui no seu navegador. O arquivo não sai do seu computador.", "Everything happens here in your browser. The file never leaves your computer.")}{" "}
          {t("Conta feita para uma Kobra 4 com PLA.", "Worked out for a Kobra 4 with PLA.")}
        </p>
      </div>
    </div>
  );
}
