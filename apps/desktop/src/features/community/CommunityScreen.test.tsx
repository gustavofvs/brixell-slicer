import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "@/components/ui/confirm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { BrixellAccountProvider, type AccountStatus } from "../accounts/BrixellAccount";
import { SlicerProvider, useSlicer } from "../slicer/SlicerContext";
import { testSetup } from "../slicer/ui/fixtures";
import type { GalleryPage, SharedItem } from "./api";
import { CommunityScreen } from "./CommunityScreen";
import { showCreator } from "./shownCreator";

type Answer = (args: Record<string, unknown>) => unknown;
const calls = vi.fn();
let answers: Record<string, Answer> = {};

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls(cmd, args);
    return answers[cmd]?.(args);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const item: SharedItem = {
  id: "a1",
  author: "maria-3d",
  likes: 2,
  liked: false,
  mine: false,
  hidden: false,
  reports: 0,
  createdAt: "2026-12-22T00:00:00Z",
  prints: 0,
  people: 0,
  approval: null,
  installed: false,
  setup: {
    format: 1,
    name: "PLA forte",
    author: "maria-3d",
    description: "Quatro paredes para peças que levam carga.",
    printer: "Test printer",
    process: { base: "0.20mm Standard", values: { wall_loops: 4 } },
    appVersion: "0.2.0",
  },
  material: null,
  nozzleTemp: null,
  bedTemp: null,
  was: { wall_loops: 2 },
  filamentWas: {},
  summary: { layer_height: 0.2, wall_loops: 4 },
};
const page = (items: SharedItem[], more: Partial<GalleryPage> = {}): GalleryPage => ({ items, next: null, skipped: 0, ...more });
const status = (more: Partial<AccountStatus> = {}): AccountStatus => ({ available: true, signedIn: false, username: null, role: "user", ...more });
const refuse = (code: string) => () => {
  throw { code, detail: "" };
};

function Probe() {
  const { state } = useSlicer();
  return <output data-testid="plate">{`${state.view}|${state.process}`}</output>;
}

function show() {
  return render(
    <TooltipProvider>
      <BrixellAccountProvider>
        <SlicerProvider setup={testSetup} initialView="community">
          <CommunityScreen />
          <Probe />
          <ConfirmHost />
        </SlicerProvider>
      </BrixellAccountProvider>
    </TooltipProvider>,
  );
}

beforeEach(() => {
  calls.mockReset();
  localStorage.clear();
  showCreator(null);
  answers = {
    account_status: () => status(),
    community_gallery: () => page([item]),
    get_printer_setup: () => testSetup,
    list_printers: () => [testSetup.machine],
  };
});

describe("CommunityScreen", () => {
  it("shows what others shared without an account and what each one changes", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "PLA forte" }));
    expect(calls).toHaveBeenCalledWith("community_gallery", { gallery: { printer: "Test printer", query: "", sort: "top", mine: false, offset: 0 } });
    const dialog = screen.getByRole("dialog", { name: "PLA forte" });
    expect(within(dialog).getByRole("row", { name: /Voltas de parede 2 4/ })).toBeInTheDocument();
  });

  it("puts a setup on the plate", async () => {
    const user = userEvent.setup();
    const withMine = { ...testSetup, processes: [...testSetup.processes, { name: "PLA forte", layerHeight: 0.2, user: true, values: { wall_loops: 4 } }] };
    answers.community_install = () => {
      answers.get_printer_setup = () => withMine;
      return { process: "PLA forte", filament: null };
    };
    show();
    await user.click(await screen.findByRole("button", { name: "PLA forte" }));
    await user.click(screen.getByRole("button", { name: t.community.use }));
    await waitFor(() => expect(screen.getByTestId("plate")).toHaveTextContent("prepare|PLA forte"));
    expect(calls).toHaveBeenCalledWith("community_install", { id: "a1", setup: item.setup });
  });

  it("signs in before liking, and takes the like back when the server refuses it", async () => {
    const user = userEvent.setup();
    answers.account_sign_in = () => status({ signedIn: true, username: "bia" });
    answers.community_like = refuse("accountNetwork");
    show();
    await user.click(await screen.findByRole("button", { name: /^Curtir: PLA forte/ }));
    await waitFor(() => expect(calls).toHaveBeenCalledWith("community_like", { id: "a1", on: true }));
    expect(await screen.findByRole("button", { name: /^Curtir: PLA forte, 2/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("publishes the settings on the plate, asking for a public name the first time", async () => {
    const user = userEvent.setup();
    answers.account_status = () => status({ signedIn: true });
    answers.community_changes = () => ({ printer: "Test printer", process: { base: "0.20mm Standard", values: { wall_loops: 4 } }, filament: null });
    answers.account_set_username = refuse("accountTaken");
    show();
    await user.click(await screen.findByRole("button", { name: t.community.publish }));
    const send = screen.getByRole("button", { name: t.community.send });
    expect(send).toBeDisabled();
    await user.type(screen.getByLabelText(t.community.username), "Bia");
    await user.type(screen.getByLabelText(t.community.name), "Minha");
    await user.type(screen.getByLabelText(t.community.description), "Serve para peças grandes e fortes.");
    expect(await screen.findByText(t.community.changes(1))).toBeInTheDocument();
    await user.click(send);
    expect(await screen.findByText(t.errors.accountTaken)).toBeInTheDocument();
    expect(screen.getByLabelText(t.community.username)).toBeInvalid();
    expect(calls).not.toHaveBeenCalledWith("community_publish", expect.anything());

    answers.account_set_username = () => status({ signedIn: true, username: "bia" });
    answers.community_publish = () => "b2";
    await user.click(send);
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith("community_publish", {
        changes: { printer: "Test printer", process: { base: "0.20mm Standard", values: { wall_loops: 4 } }, filament: null },
        name: "Minha",
        description: "Serve para peças grandes e fortes.",
        replace: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("asks before replacing one already published with the same name", async () => {
    const user = userEvent.setup();
    answers.account_status = () => status({ signedIn: true, username: "bia" });
    answers.community_changes = () => ({ printer: "Test printer", process: { base: "0.20mm Standard", values: { wall_loops: 4 } }, filament: null });
    answers.community_publish = refuse("communityReplace");
    show();
    await user.click(await screen.findByRole("button", { name: t.community.publish }));
    await user.type(screen.getByLabelText(t.community.name), "Minha");
    await user.type(screen.getByLabelText(t.community.description), "Serve para peças grandes e fortes.");
    expect(await screen.findByText(t.community.changes(1))).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: t.community.send }));
    expect(await screen.findByText(t.errors.communityReplace)).toBeInTheDocument();
    // Another name is another setup again.
    await user.type(screen.getByLabelText(t.community.name), " 2");
    expect(screen.getByRole("button", { name: t.community.send })).toBeInTheDocument();
    await user.type(screen.getByLabelText(t.community.name), "{Backspace}{Backspace}");
    answers.community_publish = () => "a1";
    await user.click(screen.getByRole("button", { name: t.community.sendReplace }));
    await waitFor(() => expect(calls).toHaveBeenCalledWith("community_publish", expect.objectContaining({ name: "Minha", replace: true })));
  });

  it("shows a creator with their numbers, settings and plugins, and goes back to the gallery", async () => {
    const user = userEvent.setup();
    answers.community_creator = () => ({ username: "maria-3d", since: "2026-12-01", settings: 1, prints: 312, people: 41, approval: 96 });
    answers.plugins_catalog = () => ({
      plugins: [
        { id: "arcs", name: "Arcos", description: "Imprime arcos.", author: "Maria", creator: "maria-3d", adds: ["printMode"] },
        { id: "spy", name: "Espião", description: "Conta.", author: "maria-3d", adds: ["command"] },
      ],
      blocked: {},
    });
    answers.community_plugin_people = () => ({ arcs: 7 });
    show();
    await user.click(await screen.findByRole("button", { name: /maria-3d/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "maria-3d" })).toBeInTheDocument();
    expect(await screen.findByText("312")).toBeInTheDocument();
    expect(screen.getByText("96%")).toBeInTheDocument();
    expect(await screen.findByText(t.plugins.people(7))).toBeInTheDocument();
    // Only what the reviewed list says is theirs, not whoever wrote the same name.
    expect(screen.queryByText("Espião")).not.toBeInTheDocument();
    expect(calls).toHaveBeenCalledWith("community_gallery", {
      gallery: { printer: null, query: "", sort: "top", mine: false, author: "maria-3d", offset: 0 },
    });
    await user.click(screen.getByRole("button", { name: t.community.creator.back }));
    expect(await screen.findByRole("heading", { level: 1, name: t.community.title })).toBeInTheDocument();
  });

  it("only lets the owner take a setup down, after asking", async () => {
    const user = userEvent.setup();
    answers.account_status = () => status({ signedIn: true, username: "maria-3d" });
    answers.community_gallery = () => page([{ ...item, mine: true }]);
    show();
    await user.click(await screen.findByRole("button", { name: "PLA forte" }));
    expect(screen.queryByRole("button", { name: t.community.report })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t.community.hide })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: t.community.remove }));
    await user.click(within(await screen.findByRole("alertdialog", { name: t.community.removeTitle("PLA forte") })).getByRole("button", { name: t.community.remove }));
    await waitFor(() => expect(calls).toHaveBeenCalledWith("community_unpublish", { id: "a1" }));
  });

  it("explains an empty gallery, a lost connection and a build without a server", async () => {
    const user = userEvent.setup();
    answers.community_gallery = refuse("accountNetwork");
    const first = show();
    expect(await screen.findByText(t.errors.accountNetwork)).toBeInTheDocument();
    answers.community_gallery = () => page([]);
    await user.click(screen.getByRole("button", { name: t.community.retry }));
    await user.click(await screen.findByRole("button", { name: t.community.clearFilters }));
    expect(await screen.findByText(t.community.emptyTitle)).toBeInTheDocument();
    first.unmount();

    answers.account_status = () => status({ available: false });
    show();
    expect(await screen.findByText(t.community.offTitle)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t.community.publish })).not.toBeInTheDocument();
  });
});

describe("our examples", () => {
  const strong = { ...item, id: "strong", setup: { ...item.setup, name: "Strong part", author: "brixell", description: "For hooks and brackets, in English." } };

  it("come after what people shared, explain each change and are used like any other", async () => {
    answers.community_examples = () => [strong];
    answers.community_install = () => ({ process: "Peça forte", filament: null });
    const user = userEvent.setup();
    show();
    const ours = await screen.findByRole("button", { name: "Peça forte" });
    const theirs = await screen.findByRole("button", { name: "PLA forte" });
    expect(theirs.compareDocumentPosition(ours)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(ours);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(t.community.examples.notPrinted)).toBeInTheDocument();
    expect(within(dialog).getByText(t.community.examples.all.strong.why.wall_loops)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: t.community.report })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: t.community.use }));
    await waitFor(() => expect(calls).toHaveBeenCalledWith("community_install", { id: null, setup: expect.objectContaining({ name: "Peça forte" }) }));
  });

  it("are there when the server is not", async () => {
    answers.community_examples = () => [strong];
    answers.community_gallery = refuse("offline");
    show();
    expect(await screen.findByRole("button", { name: "Peça forte" })).toBeInTheDocument();
  });
});
