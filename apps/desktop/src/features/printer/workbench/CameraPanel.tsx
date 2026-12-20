import { Loader2, Maximize2, Minimize2, Video, VideoOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { IAgoraRTCClient, IAgoraRTCRemoteUser, EncryptionMode } from "agora-rtc-sdk-ng";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../../slicer/api";
import { cloudApi } from "../cloudApi";
import { errorText } from "../SendToPrinterDialog";

interface CameraPanelProps {
  printerId: number;
  online: boolean;
  supported: boolean | null;
}

type StreamState = "idle" | "connecting" | "live" | "error";

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function CameraPanel({ printerId, online, supported }: CameraPanelProps) {
  const [state, setState] = useState<StreamState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const remoteRef = useRef<IAgoraRTCRemoteUser | null>(null);

  const stop = useCallback(async () => {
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

  // Tear down active stream when switching printers or unmounting.
  useEffect(() => {
    return () => {
      void stop();
    };
  }, [printerId, stop]);

  const start = useCallback(async () => {
    setError(null);
    setState("connecting");
    try {
      const session = await cloudApi.openCamera(printerId);
      const { default: AgoraRTC } = await import("agora-rtc-sdk-ng");
      const client = AgoraRTC.createClient({ mode: "live", codec: "h264" });
      clientRef.current = client;

      client.on("user-published", (user, mediaType) => {
        if (mediaType !== "video") return;
        void client.subscribe(user, mediaType).then(() => {
          remoteRef.current = user;
          if (containerRef.current && user.videoTrack) {
            user.videoTrack.play(containerRef.current);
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
    } catch (e) {
      const err = asAppError(e);
      await stop();
      setError(err.code === "cloudInvalid" && err.detail === "cameraUnavailable" ? t.printer.workbench.camera.unavailable : errorText(err));
      setState("error");
    }
  }, [printerId, stop]);

  const unavailable = supported === false;

  return (
    <section
      className={`flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card ${
        expanded ? "fixed inset-6 z-50 bg-card/98 shadow-pop" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Video className="size-4 text-muted-foreground" />
          <h2 className="text-base font-semibold">{t.printer.workbench.camera.title}</h2>
          {state === "live" && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-2xs font-medium text-emerald-700 dark:text-emerald-300">
              <span className="size-1.5 rounded-full bg-current" />
              {t.printer.workbench.camera.live}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {state === "live" && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={expanded ? t.printer.workbench.camera.collapse : t.printer.workbench.camera.expand}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </Button>
          )}
          {state === "live" || state === "connecting" ? (
            <Button size="xs" variant="outline" onClick={() => void stop()}>
              <VideoOff />
              {t.printer.workbench.camera.stop}
            </Button>
          ) : null}
        </div>
      </div>

      <div
        className={`relative flex items-center justify-center overflow-hidden rounded-xl bg-neutral-950 ${
          expanded ? "min-h-0 flex-1" : "aspect-video w-full"
        }`}
      >
        <div ref={containerRef} className="h-full w-full" />

        {state !== "live" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center">
            {state === "connecting" ? (
              <p className="flex items-center gap-2 text-sm text-neutral-300" role="status">
                <Loader2 className="size-4 animate-spin text-primary" />
                {t.printer.workbench.camera.connecting}
              </p>
            ) : (
              <>
                <VideoOff className="size-7 text-neutral-500" />
                <div className="max-w-xs">
                  <p className="text-sm font-medium text-neutral-200">{t.printer.workbench.camera.idleTitle}</p>
                  <p className="mt-0.5 text-xs text-neutral-400">
                    {error ?? (unavailable ? t.printer.workbench.camera.unavailable : t.printer.workbench.camera.idleHint)}
                  </p>
                </div>
                <Button size="sm" disabled={!online || unavailable} onClick={() => void start()}>
                  <Video />
                  {t.printer.workbench.camera.start}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
