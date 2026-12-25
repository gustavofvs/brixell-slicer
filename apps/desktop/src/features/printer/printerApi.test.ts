import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetBambuPrinters } from "./bambuApi";
import { printerApi } from "./printerApi";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: (...a: unknown[]) => invokeMock(...a), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const p = (id: number) => ({ id, name: `p${id}`, model: "m", online: true, busy: false });
const out = { code: "cloudSignedOut", message: "" };

function answers(cloud: unknown, bambu: unknown) {
  invokeMock.mockImplementation(async (cmd: string) => {
    const said = cmd === "cloud_printers" ? cloud : cmd === "bambu_printers" ? bambu : cmd === "cloud_status" ? { signedIn: false, user: null } : undefined;
    if (said instanceof Error) throw out;
    return said;
  });
}

describe("printerApi", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    forgetBambuPrinters();
  });

  it("puts the cloud and the local printers in one list", async () => {
    answers([p(4)], [p(-1)]);
    expect((await printerApi.printers()).map((x) => x.id)).toEqual([4, -1]);
  });

  it("keeps one side when the other fails", async () => {
    answers(new Error(), [p(-1)]);
    expect((await printerApi.printers()).map((x) => x.id)).toEqual([-1]);
    answers([p(4)], new Error());
    expect((await printerApi.printers()).map((x) => x.id)).toEqual([4]);
    answers(new Error(), []);
    await expect(printerApi.printers()).rejects.toEqual(out);
  });

  it("needs no account with a linked Bambu Lab", async () => {
    answers([], [p(-1)]);
    expect(await printerApi.status()).toEqual({ signedIn: true, user: null });
    answers([], []);
    expect(await printerApi.status()).toEqual({ signedIn: false, user: null });
  });

  it("sends each order to the side the printer is on", async () => {
    answers([], []);
    await printerApi.control(-1, 9, "pause");
    await printerApi.control(4, 9, "pause");
    expect(invokeMock).toHaveBeenNthCalledWith(1, "bambu_control", { printerId: -1, control: "pause" });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "cloud_control", expect.objectContaining({ printerId: 4, projectId: 9 }));
  });
});
