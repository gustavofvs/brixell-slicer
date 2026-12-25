import { bambuApi } from "../bambuApi";

/** The first byte of a frame says what it is; see `Frame` in crates/bambu/src/camera.rs. */
const JPEG = 0;
const CONFIG = 1;
const KEY = 2;
const HEADER = 9;

export type CameraEnd =
  /** `stop()` was called. */
  | { kind: "stopped" }
  /** The printer closed the video. */
  | { kind: "ended" }
  /** This system cannot decode the video. */
  | { kind: "noDecoder" }
  | { kind: "failed"; error: unknown };

export interface BambuView {
  canvas: HTMLCanvasElement;
  /** How many pictures were drawn so far. */
  pictures: () => number;
  stop: () => void;
}

interface Parsed {
  kind: number;
  /** Microseconds. */
  at: number;
  data: Uint8Array<ArrayBuffer>;
}

export function parseFrame(raw: ArrayBuffer): Parsed | null {
  if (raw.byteLength <= HEADER) return null;
  const view = new DataView(raw);
  return { kind: view.getUint8(0), at: Number(view.getBigUint64(1, true)), data: new Uint8Array(raw, HEADER) };
}

/** "avc1.64001f" from the decoder settings the printer sends (an avcC record). */
export function codecOf(avcc: Uint8Array): string {
  return `avc1.${[avcc[1], avcc[2], avcc[3]].map((b) => (b ?? 0).toString(16).padStart(2, "0")).join("")}`;
}

/** Plays the camera of a Bambu Lab printer on a canvas of its own. */
export function watchBambu(printerId: number, on: { live: () => void; end: (how: CameraEnd) => void }): BambuView {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const watch = crypto.randomUUID();
  let over = false;
  let live = false;
  let drawn = 0;
  let decoder: VideoDecoder | null = null;
  let config: VideoDecoderConfig | null = null;
  let needsKey = true;
  let next: Uint8Array<ArrayBuffer> | null = null;
  let decoding = false;

  const end = (how: CameraEnd) => {
    if (over) return;
    over = true;
    next = null;
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = null;
    if (how.kind !== "ended" && how.kind !== "failed") void bambuApi.stopCamera(watch).catch(() => undefined);
    on.end(how);
  };

  const draw = (picture: CanvasImageSource, width: number, height: number) => {
    if (over || !ctx) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.drawImage(picture, 0, 0, width, height);
    drawn++;
    if (!live) {
      live = true;
      on.live();
    }
  };

  /** One picture at a time and always the newest: a slow computer skips some instead of falling behind. */
  const showPictures = async () => {
    if (decoding) return;
    decoding = true;
    while (next && !over) {
      const data = next;
      next = null;
      try {
        const bitmap = await createImageBitmap(new Blob([data], { type: "image/jpeg" }));
        draw(bitmap, bitmap.width, bitmap.height);
        bitmap.close();
      } catch {
        // A broken picture; the next one comes right behind.
      }
    }
    decoding = false;
  };

  const openDecoder = (to: VideoDecoderConfig) => {
    config = to;
    needsKey = true;
    if (decoder && decoder.state !== "closed") decoder.close();
    decoder = new VideoDecoder({
      output: (frame) => {
        draw(frame, frame.displayWidth, frame.displayHeight);
        frame.close();
      },
      // Starts over at the next key frame.
      error: () => (decoder = null),
    });
    decoder.configure(to);
  };

  const onVideo = ({ kind, at, data }: Parsed) => {
    if (typeof VideoDecoder === "undefined") return end({ kind: "noDecoder" });
    if (kind === CONFIG) {
      const to: VideoDecoderConfig = { codec: codecOf(data), description: data, optimizeForLatency: true };
      openDecoder(to);
      void VideoDecoder.isConfigSupported(to).then(
        ({ supported }) => supported || end({ kind: "noDecoder" }),
        () => end({ kind: "noDecoder" }),
      );
      return;
    }
    if (!decoder && config && kind === KEY) openDecoder(config);
    if (!decoder || decoder.state !== "configured") return;
    if (kind === KEY) needsKey = false;
    if (needsKey) return;
    try {
      decoder.decode(new EncodedVideoChunk({ type: kind === KEY ? "key" : "delta", timestamp: at, data }));
    } catch {
      decoder = null;
    }
  };

  void bambuApi
    .camera(printerId, watch, (raw) => {
      if (over) return;
      const frame = parseFrame(raw);
      if (!frame) return;
      if (frame.kind === JPEG) {
        next = frame.data;
        void showPictures();
      } else onVideo(frame);
    })
    .then(
      () => end({ kind: "ended" }),
      (error: unknown) => end({ kind: "failed", error }),
    );

  return { canvas, pictures: () => drawn, stop: () => end({ kind: "stopped" }) };
}
