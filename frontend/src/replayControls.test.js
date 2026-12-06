import { describe, expect, it } from "vitest";
import {
  initialReplayControls,
  replayControlsReducer,
} from "./replayControls.js";

function loadedControls() {
  return replayControlsReducer(initialReplayControls, {
    type: "load",
    maxLap: 58,
  });
}

describe("replay controls", () => {
  it("steps laps and clamps previous/next at the grid and finish", () => {
    const atGrid = loadedControls();
    expect(replayControlsReducer(atGrid, { type: "previous" }).lap).toBe(0);

    const atLapOne = replayControlsReducer(atGrid, { type: "next" });
    expect(atLapOne.lap).toBe(1);

    const atFinish = replayControlsReducer(atGrid, {
      type: "set-lap",
      lap: 58,
    });
    expect(replayControlsReducer(atFinish, { type: "next" }).lap).toBe(58);
  });

  it("restarts and pauses playback when a manual control is used", () => {
    const playing = {
      ...loadedControls(),
      lap: 20,
      playing: true,
    };

    expect(replayControlsReducer(playing, { type: "restart" })).toMatchObject({
      lap: 0,
      playing: false,
    });
    expect(replayControlsReducer(playing, { type: "next" })).toMatchObject({
      lap: 21,
      playing: false,
    });
  });

  it("plays, advances at ticks, pauses at the finish, and restarts from finish", () => {
    let state = replayControlsReducer(loadedControls(), { type: "toggle" });
    expect(state.playing).toBe(true);

    state = replayControlsReducer(state, { type: "tick" });
    expect(state).toMatchObject({ lap: 1, playing: true });

    state = { ...state, lap: 57 };
    state = replayControlsReducer(state, { type: "tick" });
    expect(state).toMatchObject({ lap: 58, playing: false });

    state = replayControlsReducer(state, { type: "toggle" });
    expect(state).toMatchObject({ lap: 0, playing: true });
  });

  it("accepts only supported playback speeds", () => {
    const state = loadedControls();
    expect(replayControlsReducer(state, { type: "speed", speed: 4 }).speed).toBe(4);
    expect(replayControlsReducer(state, { type: "speed", speed: 3 })).toBe(state);
  });
});
