import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/components/ui/confirm";
import { t } from "@/i18n/pt-BR";
import { AccountsProvider, WELCOME_KEY } from "./AccountsContext";
import { AccountsDialog } from "./AccountsDialog";

const invokeMock = vi.fn();
let loginListener: ((e: { payload: boolean }) => void) | null = null;

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, cb: (e: { payload: boolean }) => void) => {
    loginListener = cb;
    return () => {};
  }),
}));

let signedIn = false;

beforeEach(() => {
  localStorage.clear();
  signedIn = false;
  loginListener = null;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === "cloud_status") return signedIn ? { signedIn: true, user: { id: 1, email: "a@b.c", nickname: "Gustavo" } } : { signedIn: false, user: null };
    if (cmd === "cloud_logout") {
      signedIn = false;
      return undefined;
    }
    return undefined;
  });
});

function renderDialog() {
  return render(
    <AccountsProvider>
      <AccountsDialog />
      <ConfirmHost />
    </AccountsProvider>,
  );
}

describe("AccountsDialog", () => {
  it("opens on the first launch and lists every printer maker", async () => {
    renderDialog();
    const list = await screen.findByRole("list", { name: t.accounts.listLabel });
    for (const name of ["Anycubic", "Bambu Lab", "Creality", "Prusa", "Elegoo", "Flashforge"]) {
      expect(within(list).getByText(name)).toBeInTheDocument();
    }
    // Every maker renders its vector logo instead of a single-letter fallback.
    const logoSvgs = list.querySelectorAll("li > span > svg");
    expect(logoSvgs).toHaveLength(6);
    for (const svg of logoSvgs) {
      expect(svg.parentElement?.textContent?.trim()).toBe("");
    }
    // Only Anycubic has a driver in this version.
    expect(within(list).getAllByText(t.accounts.soon)).toHaveLength(5);
    expect(await within(list).findByRole("button", { name: t.accounts.connect })).toBeInTheDocument();
  });

  it("does not open again once closed", async () => {
    const user = userEvent.setup();
    const { unmount } = renderDialog();
    await user.click(await screen.findByRole("button", { name: t.accounts.later }));
    expect(localStorage.getItem(WELCOME_KEY)).toBe("1");
    unmount();
    renderDialog();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("connects Anycubic through the official sign-in window and can disconnect", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(await screen.findByRole("button", { name: t.accounts.connect }));
    expect(invokeMock).toHaveBeenCalledWith("cloud_login");
    expect(screen.getByText(t.accounts.waiting("Anycubic"))).toBeInTheDocument();

    signedIn = true;
    loginListener?.({ payload: true });
    expect(await screen.findByText(t.accounts.signedAs("Gustavo"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.accounts.done })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: t.accounts.disconnect("Anycubic") }));
    expect(await screen.findByText(t.warnings.disconnectAccountTitle("Anycubic"))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: t.warnings.disconnectAccountConfirm }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cloud_logout"));
    expect(await screen.findByText(t.accounts.notConnected)).toBeInTheDocument();
  });
});
