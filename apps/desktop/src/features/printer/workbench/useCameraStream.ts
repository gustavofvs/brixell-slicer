import type { EncryptionMode, IAgoraRTCClient, IRemoteVideoTrack } from "agora-rtc-sdk-ng";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { asAppError } from "../../slicer/api";
import { isBambu } from "../bambuApi";
import { cloudApi } from "../cloudApi";
import { errorText } from "../cloudErrorText";
import { watchBambu, type BambuView } from "./bambuCamera";

/** Without a new picture for this long, the video is not live. */
const STALL_MS = 5000;
/** Still nothing after this long: the connection is dead and a new one is opened. */
const RECONNECT_MS = 9000;
/** How long a new connection may take to show its first picture. */
const OPEN_MS = 20_000;
/** Pictures for this long mean the connection is good, and past failures no longer count. */
const STEADY_MS = 15_000;
/** The wait before each new try. After the last one the person is told, instead of a spinner without end. */
const RETRY_MS = [0, 2000, 5000, 10_000];
/** Leaving a dead connection must not hold the next one. */
const LEAVE_MS = 3000;

export type StreamState = "idle" | "connecting" | "live" | "error";

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** The printer's live camera, played inside `containerRef`. */
export function useCameraStream(printerId: number) {
  const [state, setState] = useState<StreamState>("idle");
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const trackRef = useRef<IRemoteVideoTrack | null>(null);
  const bambuRef = useRef<BambuView | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<StreamState>("idle");
  /** Grows with every connection and every stop: what an older one still does is ignored. */
  const attemptRef = useRef(0);
  /** New connections opened in a row without a steady picture. */
  const retriesRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);
  const connectRef = useRef<() => Promise<boolean>>(() => Promise.resolve(false));
  /** Replaces the connection of now by a new one. */
  const retryRef = useRef<() => void>(() => undefined);

  /** Read right away by `start`, before React draws again. */
  const show = useCallback((next: StreamState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  /** Drops the connection and everything it drew. */
  const drop = useCallback(async () => {
    attemptRef.current++;
    window.clearTimeout(timerRef.current);
    bambuRef.current?.stop();
    bambuRef.current = null;
    try {
      trackRef.current?.stop();
    } catch {
      // Ignore cleanup errors on already-stopped tracks.
    }
    trackRef.current = null;
    // A video left behind would cover the next one and be taken for it.
    containerRef.current?.replaceChildren();
    const client = clientRef.current;
    clientRef.current = null;
    if (!client) return;
    client.removeAllListeners();
    await Promise.race([client.leave().catch(() => undefined), new Promise((done) => window.setTimeout(done, LEAVE_MS))]);
  }, []);

  const stop = useCallback(async () => {
    const left = drop();
    show("idle");
    await left;
  }, [drop, show]);

  useEffect(() => () => void stop(), [printerId, stop]);

  const connect = useCallback(async (): Promise<boolean> => {
    const left = drop();
    const attempt = attemptRef.current;
    const givenUp = () => attemptRef.current !== attempt;
    setError(null);
    show("connecting");

    const fail = (text: string) => {
      if (givenUp()) return;
      void drop();
      setError(text);
      show("error");
    };
    /** Opens a new connection, or says why not once the tries are over. */
    const again = (text: string) => {
      if (givenUp()) return;
      if (document.hidden) {
        // Nobody is looking: the tries are kept for when the window is back.
        void drop();
        show("connecting");
        const waiting = attemptRef.current;
        const onShow = () => {
          if (attemptRef.current !== waiting) return document.removeEventListener("visibilitychange", onShow);
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", onShow);
          void connectRef.current();
        };
        document.addEventListener("visibilitychange", onShow);
        return;
      }
      const wait = RETRY_MS[retriesRef.current];
      if (wait === undefined) return fail(text);
      retriesRef.current++;
      void drop();
      show("connecting");
      timerRef.current = window.setTimeout(() => void connectRef.current(), wait);
    };
    retryRef.current = () => again(t.printer.workbench.camera.noPicture);
    timerRef.current = window.setTimeout(() => retryRef.current(), OPEN_MS);
    const live = () => {
      if (givenUp()) return;
      window.clearTimeout(timerRef.current);
      show("live");
    };

    if (isBambu(printerId)) {
      const view = watchBambu(printerId, {
        live,
        end: (how) => {
          view.canvas.remove();
          if (givenUp() || how.kind === "stopped") return;
          if (how.kind === "noDecoder") return fail(t.bambu.camera.noDecoder);
          const text = how.kind === "failed" ? errorText(asAppError(how.error)) : t.bambu.camera.ended;
          // One that never opened says why at once; one that was playing is brought back.
          if (stateRef.current === "live" || retriesRef.current > 0) again(text);
          else fail(text);
        },
      });
      bambuRef.current = view;
      view.canvas.className = "h-full w-full object-contain";
      containerRef.current?.replaceChildren(view.canvas);
      return true;
    }
    try {
      // The camera answers to one viewer at a time, and every session needs its own credentials.
      await left;
      if (givenUp()) return false;
      const session = await cloudApi.openCamera(printerId);
      const { default: AgoraRTC } = await import("agora-rtc-sdk-ng");
      if (givenUp()) return false;
      const client = AgoraRTC.createClient({ mode: "live", codec: "h264" });
      clientRef.current = client;

      client.on("user-published", (user, mediaType) => {
        if (mediaType !== "video") return;
        void client.subscribe(user, mediaType).then(
          () => {
            if (givenUp() || !containerRef.current || !user.videoTrack) return;
            if (trackRef.current !== user.videoTrack) trackRef.current?.stop();
            containerRef.current.replaceChildren();
            trackRef.current = user.videoTrack;
            user.videoTrack.play(containerRef.current, { fit: "contain" });
            live();
          },
          () => again(t.printer.workbench.camera.noPicture),
        );
      });
      client.on("token-privilege-did-expire", () => again(t.printer.workbench.camera.expired));
      client.on("connection-state-change", (now) => {
        if (now === "DISCONNECTED") again(t.printer.workbench.camera.noPicture);
      });

      await client.setClientRole("host");

      if (session.encryptionMode && session.encryptionMode.toLowerCase() !== "none" && session.encryptionKey) {
        const mode = session.encryptionMode.toLowerCase().replace(/_/g, "-") as EncryptionMode;
        if (session.encryptionKdfSalt) {
          client.setEncryptionConfig(mode, session.encryptionKey, decodeBase64(session.encryptionKdfSalt));
        } else {
          client.setEncryptionConfig(mode, session.encryptionKey);
        }
      }

      await client.join(session.appId, session.channel, session.rtcToken, session.clientUid || null);
      if (givenUp()) {
        await client.leave().catch(() => undefined);
        return false;
      }
      return true;
    } catch (e) {
      if (givenUp()) return false;
      const err = asAppError(e);
      if (err.code === "cloudInvalid" && err.detail === "cameraUnavailable") fail(t.printer.workbench.camera.unavailable);
      else if (retriesRef.current > 0) again(errorText(err));
      else fail(errorText(err));
      return false;
    }
  }, [printerId, drop, show]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const start = useCallback(async (): Promise<boolean> => {
    if (stateRef.current === "live") return true;
    retriesRef.current = 0;
    return connect();
  }, [connect]);

  /** Live, but no new picture for a while: a covered window or a lost signal leaves the last one, or black. */
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (state !== "live") return;
    let seen: number | null = null;
    let since = Date.now();
    let steadySince = since;
    const look = () => {
      // A hidden window draws nothing, so nothing can be told from it.
      if (document.hidden) return;
      const video = containerRef.current?.querySelector("video");
      const now = bambuRef.current ? bambuRef.current.pictures() : (video?.currentTime ?? 0);
      const at = Date.now();
      if (seen !== null && now !== seen) {
        since = at;
        if (at - steadySince > STEADY_MS) retriesRef.current = 0;
      } else {
        if (at - since > STALL_MS) steadySince = at;
        if (video?.paused) void video.play().catch(() => undefined);
      }
      seen = now;
      setStalled(at - since > STALL_MS);
      if (at - since > RECONNECT_MS) retryRef.current();
    };
    // Coming back to the window counts from now: nothing was drawn while it was covered.
    const onShow = () => {
      since = steadySince = Date.now();
      look();
    };
    const timer = window.setInterval(look, 1000);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      setStalled(false);
    };
  }, [state]);

  /** The picture on screen now, as RGBA of the given size. */
  const capture = useCallback((width: number, height: number): Uint8ClampedArray | null => {
    const video = containerRef.current?.querySelector("video");
    const shown = bambuRef.current?.canvas;
    // Nothing is on the canvas of a Bambu Lab until its first picture arrives.
    const picture = shown ? (stateRef.current === "live" ? shown : null) : video && video.readyState >= 2 && video.videoWidth > 0 ? video : null;
    if (!picture) return null;
    const canvas = (canvasRef.current ??= document.createElement("canvas"));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(picture, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  }, []);

  return { state, stalled, error, containerRef, start, stop, capture };
}
