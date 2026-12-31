import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { t } from "@/i18n";
import { FanGauge, HeatGauge, SpoolGauge } from "./Gauges";

const moving = (c: HTMLElement) => c.querySelectorAll(".gauge-drip, .gauge-wave, .gauge-turn").length > 0;

it("moves what is working and rests what is not", () => {
  const open = vi.fn();
  const heat = { label: "x", max: 320, sub: "", onOpen: open };
  expect(moving(render(<HeatGauge kind="nozzle" current={150} target={220} {...heat} />).container)).toBe(true);
  expect(moving(render(<HeatGauge kind="nozzle" current={27} target={0} {...heat} />).container)).toBe(false);
  expect(moving(render(<FanGauge speed={80} onOpen={open} />).container)).toBe(true);
  expect(moving(render(<FanGauge speed={0} onOpen={open} />).container)).toBe(false);
  expect(moving(render(<SpoolGauge color="#fff" percent={40} feeding={false} sub="PLA" onOpen={open} />).container)).toBe(false);
});

it("says so when the printer does not tell the fan speed, and opens its page", async () => {
  const open = vi.fn();
  render(<FanGauge speed={null} onOpen={open} />);
  expect(screen.getByText(t.printer.workbench.fanWhilePrinting)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: new RegExp(t.printer.workbench.thermal.fanTitle) }));
  expect(open).toHaveBeenCalled();
});
