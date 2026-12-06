export const initialReplayControls = {
  lap: 0,
  maxLap: 0,
  speed: 1,
  playing: false,
};

const allowedSpeeds = new Set([0.5, 1, 2, 4]);

export function replayControlsReducer(state, action) {
  switch (action.type) {
    case "load":
      return {
        ...initialReplayControls,
        maxLap: Math.max(0, Number(action.maxLap) || 0),
      };
    case "set-lap":
      return {
        ...state,
        lap: Math.max(0, Math.min(state.maxLap, Number(action.lap) || 0)),
        playing: false,
      };
    case "next":
      return {
        ...state,
        lap: Math.min(state.maxLap, state.lap + 1),
        playing: false,
      };
    case "previous":
      return {
        ...state,
        lap: Math.max(0, state.lap - 1),
        playing: false,
      };
    case "restart":
      return { ...state, lap: 0, playing: false };
    case "toggle":
      if (state.playing) return { ...state, playing: false };
      if (state.maxLap < 1) return state;
      return {
        ...state,
        lap: state.lap >= state.maxLap ? 0 : state.lap,
        playing: true,
      };
    case "tick": {
      if (!state.playing) return state;
      const lap = Math.min(state.maxLap, state.lap + 1);
      return { ...state, lap, playing: lap < state.maxLap };
    }
    case "speed":
      return allowedSpeeds.has(Number(action.speed))
        ? { ...state, speed: Number(action.speed) }
        : state;
    case "pause":
      return state.playing ? { ...state, playing: false } : state;
    default:
      return state;
  }
}
