// Playback state machine. Pure reducer: (state, action) -> new state.
// Timers live in the UI; the UI dispatches "tick" when a step's time is up.
import { SPEEDS } from "./constants.js";

/** @typedef {{index:number, total:number, playing:boolean, speed:number}} PlayerState */

/** @returns {PlayerState} */
export function initialPlayer(total) {
  return { index: 0, total, playing: false, speed: 1 };
}

/**
 * @param {PlayerState} s
 * @param {{type:"play"|"pause"|"toggle"|"next"|"prev"|"restart"|"goto"|"tick"|"speed", index?:number, speed?:number}} a
 * @returns {PlayerState}
 */
export function playerReducer(s, a) {
  const last = Math.max(0, s.total - 1);
  const clamp = (i) => Math.min(last, Math.max(0, i));
  switch (a.type) {
    case "play":
      if (s.total <= 1) return s;
      // At the end, "play" starts over.
      return { ...s, playing: true, index: s.index >= last ? 0 : s.index };
    case "pause":
      return { ...s, playing: false };
    case "toggle":
      return playerReducer(s, { type: s.playing ? "pause" : "play" });
    case "next":
      return { ...s, index: clamp(s.index + 1), playing: false };
    case "prev":
      return { ...s, index: clamp(s.index - 1), playing: false };
    case "restart":
      return { ...s, index: 0, playing: false };
    case "goto":
      return { ...s, index: clamp(a.index ?? 0), playing: false };
    case "tick": {
      if (!s.playing) return s;
      const index = clamp(s.index + 1);
      return { ...s, index, playing: index < last };
    }
    case "speed":
      return SPEEDS.includes(a.speed) ? { ...s, speed: a.speed } : s;
    default:
      return s;
  }
}

export const isAtEnd = (s) => s.index >= s.total - 1;
