import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { useCameraStream } from "./useCameraStream";

const openCamera = vi.fn();
vi.mock("../cloudApi", () => ({ cloudApi: { openCamera: () => openCamera() as unknown } }));

type Handler = (...args: unknown[]) => void;
interface FakeClient {
  handlers: Record<string, Handler>;
  leave: ReturnType<typeof vi.fn>;
}
let clients: FakeClient[] = [];
/** Whether the printer sends a video to those who join. */
let publishes = true;
/** Whether pictures arrive in the video on screen. */
let flowing = true;
let clock = 0;

/** As the real one: every played track adds a video of its own, removed only by its own `stop`. */
function fakeTrack() {
  let video: HTMLVideoElement | null = null;
  return {
    play: (into: HTMLElement) => {
      const el = document.createElement("video");
      const frozenAt = clock;
      let dead = false;
      Object.defineProperty(el, "currentTime", { get: () => (dead ? frozenAt : clock) });
      Object.defineProperty(el, "paused", { get: () => false });
      el.addEventListener("die", () => (dead = true));
      video = el;
      into.append(el);
    },
    stop: () => video?.remove(),
  };
}
const publish = (client: FakeClient) => client.handlers["user-published"]?.({ videoTrack: fakeTrack() }, "video");

vi.mock("agora-rtc-sdk-ng", () => ({
  default: {
    createClient: () => {
      const client = {
        handlers: {} as Record<string, Handler>,
        on: (name: string, fn: Handler) => (client.handlers[name] = fn),
        removeAllListeners: () => (client.handlers = {}),
        setClientRole: () => Promise.resolve(),
        setEncryptionConfig: () => undefined,
        subscribe: () => Promise.resolve(),
        join: () => {
          if (publishes) publish(client);
          return Promise.resolve();
        },
        leave: vi.fn(() => Promise.resolve()),
      };
      clients.push(client);
      return client;
    },
  },
}));

let hook: { current: ReturnType<typeof useCameraStream> };
let stage: HTMLDivElement;
const videos = () => stage.querySelectorAll("video");
const pass = (ms: number) =>
  act(async () => {
    for (let at = 0; at < ms; at += 500) {
      if (flowing) clock += 0.5;
      await vi.advanceTimersByTimeAsync(500);
    }
  });
const open = async () => {
  await act(async () => {
    await hook.current.start();
  });
};

describe("useCameraStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clients = [];
    publishes = flowing = true;
    clock = 0;
    openCamera.mockReset().mockResolvedValue({ appId: "a", channel: "c", rtcToken: "t", clientUid: 7 });
    hook = renderHook(() => useCameraStream(42)).result;
    stage = document.createElement("div");
    hook.current.containerRef.current = stage;
  });
  afterEach(() => vi.useRealTimers());

  it("stays on one connection while pictures arrive", async () => {
    await open();
    await pass(60_000);
    expect(hook.current.state).toBe("live");
    expect(hook.current.stalled).toBe(false);
    expect(clients).toHaveLength(1);
  });

  it("opens a new connection by itself when the pictures stop", async () => {
    await open();
    await pass(20_000);
    flowing = false;
    await pass(7_000);
    expect(hook.current.stalled).toBe(true);
    await pass(3_000);
    flowing = true;
    await pass(4_000);
    expect(openCamera).toHaveBeenCalledTimes(2);
    expect(clients[0]?.leave).toHaveBeenCalled();
    expect(hook.current.state).toBe("live");
    expect(hook.current.stalled).toBe(false);
    expect(videos()).toHaveLength(1);
  });

  it("never leaves an old black video over the new one", async () => {
    await open();
    await pass(2_000);
    const old = videos()[0];
    // The network came back and the printer published again on the same connection.
    old?.dispatchEvent(new Event("die"));
    await act(async () => {
      if (clients[0]) publish(clients[0]);
      await Promise.resolve();
    });
    expect(videos()).toHaveLength(1);
    expect(videos()[0]).not.toBe(old);
    await pass(12_000);
    expect(hook.current.stalled).toBe(false);
    await act(() => hook.current.stop());
    expect(videos()).toHaveLength(0);
  });

  it("stops trying and says so when the printer sends no video", async () => {
    publishes = false;
    await open();
    await pass(130_000);
    expect(hook.current.state).toBe("error");
    expect(hook.current.error).toBe(t.printer.workbench.camera.noPicture);
    expect(openCamera).toHaveBeenCalledTimes(5);
    publishes = true;
    await open();
    expect(hook.current.state).toBe("live");
  });

  it("closes at once and opens again while the dead connection is still leaving", async () => {
    await open();
    clients[0]?.leave.mockReturnValue(new Promise(() => undefined));
    act(() => void hook.current.stop());
    expect(hook.current.state).toBe("idle");
    await open();
    await pass(5_000);
    expect(hook.current.state).toBe("live");
    expect(clients).toHaveLength(2);
  });

  it("does not try again after the camera is closed", async () => {
    publishes = false;
    await open();
    await act(() => hook.current.stop());
    await pass(60_000);
    expect(hook.current.state).toBe("idle");
    expect(openCamera).toHaveBeenCalledTimes(1);
  });

  it("waits for the window to be back instead of spending its tries while hidden", async () => {
    await open();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => clients[0]?.handlers["token-privilege-did-expire"]?.());
    await pass(300_000);
    expect(openCamera).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(1_000);
    expect(openCamera).toHaveBeenCalledTimes(2);
    expect(hook.current.state).toBe("live");
    hidden.mockRestore();
  });
});
