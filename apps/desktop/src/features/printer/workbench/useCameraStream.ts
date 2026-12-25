import type { EncryptionMode, IAgoraRTCClient, IAgoraRTCRemoteUser } from "agora-rtc-sdk-ng";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { asAppError } from "../../slicer/api";
import { isBambu } from "../bambuApi";
import { cloudApi } from "../cloudApi";
import { errorText } from "../cloudErrorText";
import { watchBambu, type BambuView } from "./bambuCamera";

/** Without a new picture for this long, the video is not live. */
const STALL_MS = 5000;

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
  const remoteRef = useRef<IAgoraRTCRemoteUser | null>(null);
  const bambuRef = useRef<BambuView | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<StreamState>(state);
  /** Grows on every stop: a connection still opening then gives up. */
  const attemptRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const stop = useCallback(async () => {
    attemptRef.current++;
    bambuRef.current?.stop();
    bambuRef.current?.canvas.remove();
    bambuRef.current = null;
    try {
      remoteRef.current?.videoTrack?.stop();
    } catch {
      // Ignore cleanup errors on already-stopped tracks.
    }
    remoteRef.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      client.removeAllListeners();
      await client.leave().catch(() => undefined);
    }
    setState("idle");
  }, []);

  useEffect(() => () => void stop(), [printerId, stop]);

  /** Live, but no new picture for a while: a covered window or a lost signal leaves the last one, or black. */
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (state !== "live") return;
    let seen = -1;
    let since = Date.now();
    const look = () => {
      const video = containerRef.current?.querySelector("video");
      const now = bambuRef.current ? bambuRef.current.pictures() : (video?.currentTime ?? 0);
      if (now !== seen) {
        seen = now;
        since = Date.now();
      } else if (video?.paused) {
        void video.play().catch(() => undefined);
      }
      setStalled(Date.now() - since > STALL_MS);
    };
    // Coming back to the window counts from now: nothing was drawn while it was covered.
    const onShow = () => {
      since = Date.now();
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

  const start = useCallback(async (): Promise<boolean> => {
    if (stateRef.current === "live") return true;
    const attempt = ++attemptRef.current;
    const givenUp = () => attemptRef.current !== attempt;
    setError(null);
    setState("connecting");
    if (isBambu(printerId)) {
      bambuRef.current?.stop();
      const view = watchBambu(printerId, {
        live: () => !givenUp() && setState("live"),
        end: (how) => {
          view.canvas.remove();
          if (givenUp() || how.kind === "stopped") return;
          bambuRef.current = null;
          setError(
            how.kind === "failed" ? errorText(asAppError(how.error)) : how.kind === "noDecoder" ? t.bambu.camera.noDecoder : t.bambu.camera.ended,
          );
          setState("error");
        },
      });
      bambuRef.current = view;
      view.canvas.className = "h-full w-full object-contain";
      containerRef.current?.replaceChildren(view.canvas);
      return true;
    }
    try {
      const session = await cloudApi.openCamera(printerId);
      const { default: AgoraRTC } = await import("agora-rtc-sdk-ng");
      if (givenUp()) return false;
      const client = AgoraRTC.createClient({ mode: "live", codec: "h264" });
      clientRef.current = client;

      client.on("user-published", (user, mediaType) => {
        if (mediaType !== "video") return;
        void client.subscribe(user, mediaType).then(() => {
          remoteRef.current = user;
          if (containerRef.current && user.videoTrack) {
            user.videoTrack.play(containerRef.current, { fit: "contain" });
            setState("live");
          }
        });
      });

      client.on("user-unpublished", (_user, mediaType) => {
        if (mediaType === "video") {
          remoteRef.current = null;
        }
      });

      client.on("token-privilege-did-expire", () => {
        void stop().then(() => {
          setError(t.printer.workbench.camera.expired);
          setState("error");
        });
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
      await stop();
      setError(err.code === "cloudInvalid" && err.detail === "cameraUnavailable" ? t.printer.workbench.camera.unavailable : errorText(err));
      setState("error");
      return false;
    }
  }, [printerId, stop]);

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
