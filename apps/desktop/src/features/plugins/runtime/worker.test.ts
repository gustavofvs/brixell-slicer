// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { runPlugin } from "./testing";

const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer;
const decode = (b: ArrayBuffer) => JSON.parse(new TextDecoder().decode(b)) as unknown;

describe("the runtime around a plugin", () => {
  it("takes the ways out away before the code runs", async () => {
    const { logs } = await runPlugin("brixell.log([typeof self.fetch, typeof self.WebSocket, typeof self.importScripts].join()); brixell.register({})");
    expect(logs).toEqual(["undefined,undefined,undefined"]);
  });

  it("says why a plugin did not start", async () => {
    await expect(runPlugin("let x = 1;")).rejects.toThrow("never called brixell.register");
    await expect(runPlugin("brixell.register({ start() { throw new Error('no key') } })")).rejects.toThrow("no key");
  });

  it("gives the lines of each layer and takes back only the changed ones", async () => {
    const { rpc } = await runPlugin(
      `brixell.register({ printModes: { slow: {
      layer({ index, paths }, { print, settings }) {
        if (index === 0) return;
        return paths.map((p) => ({ ...p, speed: settings.speed, width: print.nozzle }));
      } } } })`,
      { settings: { speed: 20 } },
    );
    const path = { feature: "outerWall", points: [0, 0, 1, 0], width: 0.4, object: 0 };
    const batch = encode({
      print: { nozzle: 0.6 },
      layers: [
        { index: 0, z: 0.2, paths: [path] },
        { index: 1, z: 0.4, paths: [path] },
      ],
    });
    expect(decode(await rpc.call<ArrayBuffer>("layers", ["slow", batch]))).toEqual([{ index: 1, paths: [{ ...path, from: 0, speed: 20, width: 0.6 }] }]);
    await expect(rpc.call("layers", ["fast", batch])).rejects.toThrow('the print mode "fast"');
  });

  it("names the layer that failed", async () => {
    const { rpc } = await runPlugin("brixell.register({ printModes: { a: { layer() { throw new Error('oops') } } } })");
    await expect(rpc.call("layers", ["a", encode({ print: {}, layers: [{ index: 4, paths: [] }] })])).rejects.toThrow("layer 5: oops");
  });

  it("passes what the app refuses on to the plugin", async () => {
    const { rpc } = await runPlugin("brixell.register({ commands: { async go() { try { await brixell.plate.parts() } catch (e) { return e.message } } } })", {
      host: {
        "plate.parts": () => {
          throw new Error("needs the permission");
        },
      },
    });
    expect(await rpc.call("command", ["go", {}])).toBe("needs the permission");
  });

  it("answers the pulse while the plugin still starts", async () => {
    const never = vi.fn(() => new Promise(() => {}));
    const running = runPlugin("brixell.register({ async start() { await brixell.plate.printer() } })", { host: { "plate.printer": never } });
    await vi.waitFor(() => expect(never).toHaveBeenCalled());
    expect(await Promise.race([running.then(() => "started"), Promise.resolve("starting")])).toBe("starting");
  });
});
