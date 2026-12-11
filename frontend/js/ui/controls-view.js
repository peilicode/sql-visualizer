// Step chips, play/pause/back/forward/restart buttons, speed select, step counter.
import { SPEEDS } from "../core/constants.js";
import { decimalDe, el } from "./dom.js";

export function createControlsView(i18n, { onAction }) {
  const chipsRoot = document.getElementById("step-chips");
  const btn = {
    restart: document.getElementById("btn-restart"),
    back: document.getElementById("btn-back"),
    play: document.getElementById("btn-play"),
    forward: document.getElementById("btn-forward"),
  };
  const speedSelect = document.getElementById("speed-select");
  const counter = document.getElementById("step-counter");

  for (const s of SPEEDS) {
    speedSelect.append(el("option", { value: s, text: i18n.t("controls.speedValue", { speed: decimalDe(s) }) }));
  }
  speedSelect.value = "1";

  btn.restart.addEventListener("click", () => onAction({ type: "restart" }));
  btn.back.addEventListener("click", () => onAction({ type: "prev" }));
  btn.play.addEventListener("click", () => onAction({ type: "toggle" }));
  btn.forward.addEventListener("click", () => onAction({ type: "next" }));
  speedSelect.addEventListener("change", () => onAction({ type: "speed", speed: Number(speedSelect.value) }));

  let chipEls = [];

  /** labels: optional chip texts (e.g. the object a DDL step adds); default is the clause name. */
  function setup(steps, labels = []) {
    chipEls = steps.map((s, i) => {
      const chip = el("button", { class: "chip", type: "button", text: labels[i] || i18n.t(`clause.${s.clause}`) });
      chip.addEventListener("click", () => onAction({ type: "goto", index: i }));
      return chip;
    });
    chipsRoot.replaceChildren(...chipEls);
  }

  function update(state, enabled = true) {
    chipEls.forEach((c, i) => {
      if (i === state.index) c.setAttribute("aria-current", "step");
      else c.removeAttribute("aria-current");
      c.classList.toggle("is-done", i < state.index);
    });
    const last = state.total - 1;
    btn.restart.disabled = !enabled || state.index === 0;
    btn.back.disabled = !enabled || state.index === 0;
    btn.forward.disabled = !enabled || state.index >= last;
    btn.play.disabled = !enabled || state.total <= 1;
    speedSelect.disabled = !enabled;
    btn.play.classList.toggle("is-playing", state.playing);
    const label = i18n.t(state.playing ? "controls.pause" : "controls.play");
    btn.play.setAttribute("aria-label", label);
    btn.play.title = label;
    counter.textContent = enabled && state.total > 0
      ? i18n.t("controls.stepOf", { current: state.index + 1, total: state.total })
      : "";
  }

  return { setup, update };
}
