// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import Simulator from "./simulatorView.jsx";

// Three Bahrain-style medium stints so the real-data chart has something to show.
const LAPS = ["AAA", "BBB", "CCC"].flatMap((driver) => Array.from({ length: 10 }, (_, i) => ({
  Driver: driver, Stint: 1, Compound: "MEDIUM", TyreLife: i + 1, LapNumber: i + 5, TrackStatus: 1,
  PitInTime_s: null, PitOutTime_s: null, Deleted: false, LapTime_s: 95 + 0.05 * i,
})));

beforeEach(() => {
  // jsdom has no WebGL; returning null is what a browser without it does.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("fetch", vi.fn(async (url) => ({
    ok: true,
    json: async () => (String(url).startsWith("/api/races")
      ? { data: [{ season: 2024, round: 1, event_name: "Bahrain Grand Prix" }] }
      : { data: LAPS }),
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const detailHeading = () => document.querySelector(".sim-detail h2").textContent;

describe("Car simulator", () => {
  it("opens on the 3D view and falls back politely without WebGL", async () => {
    render(<Simulator />);
    expect(screen.getByRole("button", { name: "3D view" })).toHaveProperty("ariaPressed", "true");
    expect(await screen.findByText(/cannot show 3D graphics/)).toBeTruthy();
  });

  it("selects a part from the list and shows its description", () => {
    render(<Simulator />);
    fireEvent.click(screen.getByRole("button", { name: /^4\s*Halo$/ }));
    expect(detailHeading()).toBe("Halo");
    expect(screen.getByText("Titanium hoop that protects the driver's head.")).toBeTruthy();
  });

  it("switches to the side view and selects parts from its numbered hotspots", () => {
    render(<Simulator />);
    fireEvent.click(screen.getByRole("button", { name: "Side view" }));
    const drawing = screen.getByRole("group", { name: /Side view of a Formula 1 car/ });
    fireEvent.click(within(drawing).getByRole("button", { name: "13. DRS flap" }));
    expect(detailHeading()).toBe("DRS flap");
  });

  it("shows the power unit when X-ray is switched on", () => {
    render(<Simulator />);
    fireEvent.click(screen.getByRole("button", { name: "Side view" }));
    const drawing = () => screen.getByRole("group", { name: /Side view of a Formula 1 car/ });
    expect(within(drawing()).queryByRole("button", { name: /Turbocharger/ })).toBeNull();
    fireEvent.click(screen.getByLabelText("X-ray power unit"));
    expect(within(drawing()).getByRole("button", { name: /Turbocharger/ })).toBeTruthy();
  });

  it("updates the Setup Lab when the wing level changes", () => {
    render(<Simulator />);
    const lab = screen.getByText("Setup Lab: downforce versus drag").closest("section");
    const [wing] = within(lab).getAllByRole("slider");
    fireEvent.change(wing, { target: { value: "5" } });
    expect(within(lab).getByText(/kind of setup used at Monaco/)).toBeTruthy();
  });

  it("recommends wet tyres on a wet track and fits them", async () => {
    render(<Simulator />);
    const lab = screen.getByText("Tyres: grip, heat and wear").closest("section");
    fireEvent.click(within(lab).getByRole("button", { name: "Wet" }));
    const best = lab.querySelector(".tyre-best");
    expect(best.textContent).toContain("Full wet");
    fireEvent.click(within(best).getByRole("button", { name: "Fit it" }));
    expect(within(lab).getByRole("button", { name: /Full wet/ })).toHaveProperty("ariaPressed", "true");
    expect(await within(lab).findByText(/stints from green-flag laps only/)).toBeTruthy();
  });
});
