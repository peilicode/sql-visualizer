// Renders props, figures, "+N" chips and the colour legend.
// Each figure is created once per example and only moved (transform) between steps,
// so CSS transitions make it travel visibly.
import { computeLayout } from "../core/layout.js";
import { figureLook, matchColumn, stepColumnTypes } from "../core/step-model.js";
import { formatValue } from "../core/format.js";
import { el } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const NUMERIC = new Set(["NUMBER", "FLOAT", "BINARY_DOUBLE", "BINARY_FLOAT", "DATE"]);

function figureSvg() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 52 60");
  svg.setAttribute("class", "fig-body");
  svg.setAttribute("aria-hidden", "true");
  const shape = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
  };
  shape("path", { class: "torso", d: "M6 58 C6 40 14 34 26 34 C38 34 46 40 46 58 Z" });
  shape("circle", { class: "head", cx: 26, cy: 19, r: 13 });
  shape("circle", { class: "eye", cx: 21.5, cy: 17.5, r: 1.8 });
  shape("circle", { class: "eye", cx: 30.5, cy: 17.5, r: 1.8 });
  shape("path", { class: "face", d: "M21 23.5 Q26 27.5 31 23.5" });
  return svg;
}

export function createStageView(stageRoot, legendRoot, i18n) {
  let figEls = new Map();
  let propEls = new Map();
  let chipEls = new Map();
  let propLayer, figLayer, chipLayer;

  function reset(model) {
    stageRoot.replaceChildren();
    propLayer = el("div", { class: "layer-props" });
    figLayer = el("div", { class: "layer-figs" });
    chipLayer = el("div", { class: "layer-chips" });
    stageRoot.append(propLayer, figLayer, chipLayer);
    figEls = new Map();
    propEls = new Map();
    chipEls = new Map();
    for (const id of model.sample) {
      const fig = el("div", { class: "fig", role: "img", dataset: { id } }, [
        el("span", { class: "fig-badge", hidden: true }),
        figureSvg(),
        el("span", { class: "fig-tag" }),
      ]);
      figLayer.append(fig);
      figEls.set(id, fig);
    }
    renderLegend(model);
  }

  /** Render step `index`. `instant`: place without transition (first frame of an example). */
  function render(model, index, { instant = false } = {}) {
    const availableWidth = stageRoot.parentElement.clientWidth || Infinity;
    const layout = computeLayout(model, index, { availableWidth });
    stageRoot.style.width = `${layout.width}px`;
    stageRoot.style.height = `${layout.height}px`;
    if (instant) stageRoot.classList.add("no-anim");

    renderProps(model, layout);
    renderFigures(model, layout);
    renderChips(layout);

    if (instant) {
      void stageRoot.offsetWidth; // flush styles, then re-enable transitions
      stageRoot.classList.remove("no-anim");
    }
  }

  function renderProps(model, layout) {
    const seen = new Set();
    for (const p of layout.props) {
      const key = p.type;
      seen.add(key);
      let node = propEls.get(key);
      if (!node) {
        node = el("div", { class: `prop prop-${p.type}`, "aria-hidden": "true" });
        propEls.set(key, node);
        propLayer.append(node);
      }
      node.classList.toggle("is-active", p.state === "active");
      node.classList.toggle("is-done", p.state === "done");
      node.classList.toggle("is-upcoming", p.state === "upcoming");
      Object.assign(node.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
      node.replaceChildren(...propContent(model, p));
    }
    for (const [key, node] of propEls) {
      if (!seen.has(key)) {
        node.remove();
        propEls.delete(key);
      }
    }
  }

  function propContent(model, p) {
    const sqlOf = (stepIndex) => {
      const s = model.steps[stepIndex];
      const r = s?.sqlRange;
      return r ? model.doc.statement.sql.slice(r.start, r.end).replace(/\s+/g, " ") : "";
    };
    switch (p.type) {
      case "shelf":
      case "sieve":
        return [el("span", { class: "prop-label", text: sqlOf(p.stepIndex) })];
      case "result":
        return [el("span", { class: "prop-label", text: `${i18n.t("stage.result")} · ${sqlOf(p.stepIndex)}` })];
      case "pit":
        return [el("span", { class: "prop-label", text: i18n.t("stage.pit") })];
      case "cut":
        return [el("span", { class: "prop-label", text: i18n.t("stage.cut", { rows: p.data.rows }) })];
      case "arrow": {
        const step = model.steps[p.stepIndex];
        const types = stepColumnTypes(model, step);
        const ci = matchColumn(step.columns, p.data.label);
        const numeric = ci !== null && NUMERIC.has((types[ci] || "").toUpperCase());
        const asc = p.data.direction === "ASC";
        const key = numeric ? (asc ? "stage.sortAscNumber" : "stage.sortDescNumber") : (asc ? "stage.sortAscText" : "stage.sortDescText");
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 100 16");
        svg.setAttribute("preserveAspectRatio", "none");
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", "M2 8 H96 M88 2 L97 8 L88 14");
        path.setAttribute("vector-effect", "non-scaling-stroke");
        svg.append(path);
        return [el("span", { class: "arrow-text", text: `${p.data.label}: ${i18n.t(key)}` }), svg];
      }
      default:
        return [];
    }
  }

  function renderFigures(model, layout) {
    for (const f of layout.figures) {
      const node = figEls.get(f.id);
      if (!node) continue;
      const look = figureLook(model, f.id, f.row, f.rowStep);
      const removed = f.zone === "pit";
      node.style.transform = `translate(${f.x}px, ${f.y}px) scale(${f.scale})`;
      node.classList.toggle("is-removed", removed);
      node.classList.toggle("is-nullcolor", look.color === "null");
      node.style.setProperty("--body", colorVar(look.color));

      const tag = node.querySelector(".fig-tag");
      tag.textContent = look.tag;
      const badge = node.querySelector(".fig-badge");
      badge.hidden = !look.badge;
      badge.textContent = look.badge || "";
      badge.classList.toggle("is-null", look.badgeIsNull);

      const base = look.badge
        ? i18n.t("stage.figureBadge", { tag: look.tagFull, column: look.badgeColumn, badge: look.badgeFull })
        : i18n.t("stage.figure", { tag: look.tagFull });
      node.setAttribute("aria-label", removed ? i18n.t("stage.figureRemoved", { label: base }) : base);
      node.title = node.getAttribute("aria-label");
    }
  }

  function renderChips(layout) {
    const seen = new Set();
    for (const c of layout.chips) {
      seen.add(c.zone);
      let node = chipEls.get(c.zone);
      if (!node) {
        node = el("span", { class: "more-chip" });
        chipEls.set(c.zone, node);
        chipLayer.append(node);
      }
      node.textContent = i18n.t("stage.more", { count: c.count });
      node.setAttribute("aria-label", i18n.t("stage.moreLabel", { count: c.count }));
      node.setAttribute("role", "note");
      node.style.transform = `translate(${c.x}px, ${c.y}px)`;
    }
    for (const [zone, node] of chipEls) {
      if (!seen.has(zone)) {
        node.remove();
        chipEls.delete(zone);
      }
    }
  }

  function renderLegend(model) {
    legendRoot.replaceChildren();
    if (!model.colorScale) return;
    legendRoot.append(el("span", { text: i18n.t("stage.legend", { column: model.colorBy }) }));
    for (const e of model.colorScale.entries) {
      const label = e.slot === "other" ? i18n.t("stage.legendOther")
        : e.slot === "null" ? i18n.t("stage.legendNull")
        : formatValue(e.value, model.colorColumnType).text;
      const dot = el("span", { class: `legend-dot${e.slot === "null" ? " is-null" : ""}`, "aria-hidden": "true" });
      dot.style.setProperty("--body", colorVar(e.slot));
      legendRoot.append(el("span", { class: "legend-item" }, [dot, el("span", { class: "legend-value", text: label })]));
    }
  }

  function showError() {
    stageRoot.replaceChildren();
    stageRoot.style.width = "";
    stageRoot.style.height = "";
    legendRoot.replaceChildren();
    figEls = new Map();
    propEls = new Map();
    chipEls = new Map();
  }

  /** Scale transition times with playback speed. */
  function setSpeed(speed, moveMs, fadeMs) {
    stageRoot.style.setProperty("--move-ms", `${Math.round(moveMs / speed)}ms`);
    stageRoot.style.setProperty("--fade-ms", `${Math.round(fadeMs / speed)}ms`);
  }

  return { reset, render, showError, setSpeed };
}

function colorVar(slot) {
  if (slot === null || slot === undefined) return "var(--fig-none)";
  if (slot === "other") return "var(--fig-other)";
  if (slot === "null") return "var(--card)";
  return `var(--fig-c${slot})`;
}
