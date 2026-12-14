// Renders props, figures, "+N" chips and the colour legend.
// One DOM element per figure instance (see core/scene.js). It is created the first time the
// instance appears and then only moved (transform) between steps, so CSS transitions make it
// travel visibly. Copies of a row spawn at the original's position and walk to their place.
import { computeLayout } from "../core/layout.js";
import { copyIndex, isBasket, isNullInstance, originalOf } from "../core/scene.js";
import { basketLook, figureLook, matchColumn, stepColumnTypes } from "../core/step-model.js";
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
  /** "Regel PK_SCHUELER" with line-break chances after each "_" (long names in a narrow guard). */
  function guardLabel(constraint) {
    const out = [];
    for (const part of i18n.parts("stage.guard", { constraint })) {
      if (part.text !== undefined) { out.push(part.text); continue; }
      String(part.value).split(/(?<=_)/).forEach((piece, i) => { if (i) out.push(document.createElement("wbr")); out.push(piece); });
    }
    return out;
  }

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
    renderLegend(model);
  }

  function createFigure(key) {
    if (isBasket(key)) {
      const basket = el("div", { class: "fig basket", role: "img", dataset: { key } }, [
        el("span", { class: "basket-body", "aria-hidden": "true" }),
        el("span", { class: "basket-tag", "aria-hidden": "true" }),
        el("span", { class: "fig-count", hidden: true, "aria-hidden": "true" }),
        el("span", { class: "basket-more", hidden: true, "aria-hidden": "true" }),
        el("span", { class: "basket-lines", "aria-hidden": "true" }),
      ]);
      figLayer.append(basket);
      figEls.set(key, basket);
      return basket;
    }
    const fig = el("div", { class: "fig", role: "img", dataset: { key } }, [
      el("span", { class: "fig-badge", hidden: true }),
      el("span", { class: "fig-count", hidden: true, "aria-hidden": "true" }),
      el("span", { class: "fig-flag", hidden: true, "aria-hidden": "true" }),
      figureSvg(),
      el("span", { class: "fig-tag" }),
    ]);
    fig.classList.toggle("is-copy", copyIndex(key) > 0);
    fig.classList.toggle("is-nullfig", isNullInstance(key));
    figLayer.append(fig);
    figEls.set(key, fig);
    return fig;
  }

  /** Render step `index`. `instant`: place without transition (first frame of an example). */
  function render(model, index, { instant = false } = {}) {
    const availableWidth = stageRoot.parentElement.clientWidth || Infinity;
    const layout = computeLayout(model, index, { availableWidth });
    stageRoot.style.width = `${layout.width}px`;
    stageRoot.style.height = `${layout.height}px`;
    if (instant) stageRoot.classList.add("no-anim");

    renderProps(model, layout);
    renderFigures(model, layout, instant);
    renderChips(layout);

    if (instant) {
      void stageRoot.offsetWidth; // flush styles, then re-enable transitions
      stageRoot.classList.remove("no-anim");
    }
  }

  function renderProps(model, layout) {
    const seen = new Set();
    for (const p of layout.props) {
      const key = p.key;
      seen.add(key);
      let node = propEls.get(key);
      if (!node) {
        node = el("div", { class: `prop prop-${p.type}${p.data?.isNull ? " is-null" : ""}`, "aria-hidden": "true" });
        propEls.set(key, node);
        propLayer.append(node);
      }
      node.classList.toggle("is-active", p.state === "active");
      node.classList.toggle("is-done", p.state === "done");
      node.classList.toggle("is-upcoming", p.state === "upcoming");
      node.classList.toggle("is-gone", p.state === "gone");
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
      case "joinzone":
      case "groupzone":
      case "gate":
        return [el("span", { class: "prop-label", text: sqlOf(p.stepIndex) })];
      case "house": {
        const label = p.data.isNull ? i18n.t("stage.houseNull") : p.data.label;
        const roof = el("span", { class: "house-roof" });
        if (!p.data.isNull) roof.style.setProperty("--body", colorVar(p.data.color));
        return [roof, el("span", { class: "house-label", text: label })];
      }
      case "result":
        return [el("span", { class: "prop-label", text: `${i18n.t("stage.result")} · ${sqlOf(p.stepIndex)}` })];
      case "pit":
        return [el("span", { class: "prop-label", text: i18n.t(p.data?.deleted ? "stage.pitDeleted" : "stage.pit") })];
      case "action":
        return [el("span", { class: "prop-label", text: `${i18n.t("stage.action")} · ${sqlOf(p.stepIndex)}` })];
      case "guard":
        return [
          el("span", { class: "guard-icon", "aria-hidden": "true", text: "⛔" }),
          el("span", { class: "guard-label" }, guardLabel(p.data.constraint)),
        ];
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

  function renderFigures(model, layout, instant) {
    const shown = new Set();
    const spawned = [];
    for (const f of layout.figures) {
      shown.add(f.key);
      let node = figEls.get(f.key);
      if (!node) {
        node = createFigure(f.key);
        // A copy starts where its original stands; anything else fades in at its place.
        const origin = copyIndex(f.key) > 0 ? figEls.get(originalOf(f.key)) : null;
        const from = origin && !origin.classList.contains("is-hidden") ? origin.style.transform : null;
        node.style.transform = from || transformOf(f);
        if (!instant) {
          node.classList.add("is-spawning");
          spawned.push(node);
        }
      }
      const removed = f.zone === "pit";
      node.dataset.target = transformOf(f);
      node.classList.toggle("is-hidden", f.hidden);
      node.classList.toggle("is-merging", f.merging);
      node.classList.toggle("is-head", f.kind === "head");
      if (f.kind === "basket") {
        renderBasket(model, node, f, removed);
        continue;
      }
      if (!f.row) continue; // folded head: stays hidden
      const look = figureLook(model, f.entityId, f.row, f.rowStep, f.pos);
      node.classList.toggle("is-removed", removed);
      node.classList.toggle("is-nullcolor", look.color === "null");
      node.style.setProperty("--body", colorVar(look.color));

      node.querySelector(".fig-tag").textContent = look.tag;
      const badge = node.querySelector(".fig-badge");
      badge.hidden = !look.badge;
      badge.textContent = look.badge || "";
      badge.classList.toggle("is-null", look.badgeIsNull);
      const count = node.querySelector(".fig-count");
      count.hidden = f.count < 2;
      count.textContent = f.count > 1 ? `×${f.count}` : "";

      let label = look.isNull ? i18n.t("stage.figureNull")
        : look.badge ? i18n.t("stage.figureBadge", { tag: look.tagFull, column: look.badgeColumn, badge: look.badgeFull })
        : i18n.t("stage.figure", { tag: look.tagFull });
      if (look.change) label = i18n.t("stage.figureChange", { label: look.tagFull, ...look.change });
      if (f.count > 1) label = i18n.t("stage.figureCount", { label, count: f.count });
      if (f.status === "inserted") label = i18n.t("stage.figureNew", { label });
      if (f.status === "violation") {
        label = i18n.t("stage.figureViolation", { label, constraint: f.row.violation.constraint });
      }
      if (removed) label = i18n.t("stage.figureRemoved", { label });
      const isNew = f.status === "inserted" || (f.status === "violation" && !!model.doc.entities[f.entityId]?.isNew);
      node.classList.toggle("is-new", isNew);
      const flag = node.querySelector(".fig-flag");
      flag.hidden = !isNew;
      flag.textContent = isNew ? i18n.t("erd.new") : "";
      node.classList.toggle("is-changed", f.status === "updated");
      node.classList.toggle("is-violation", f.status === "violation");
      node.setAttribute("aria-label", label);
      node.setAttribute("aria-hidden", f.hidden ? "true" : "false");
      node.title = f.hidden ? "" : label;
    }
    // Instances that do not exist at this step (e.g. copies when stepping back) are hidden in place.
    for (const [key, node] of figEls) {
      if (shown.has(key)) continue;
      node.classList.add("is-hidden");
      node.setAttribute("aria-hidden", "true");
    }
    if (spawned.length) void figLayer.offsetWidth; // commit the spawn position before moving
    for (const node of spawned) node.classList.remove("is-spawning");
    for (const key of shown) {
      const node = figEls.get(key);
      node.style.transform = node.dataset.target;
    }
  }

  function renderBasket(model, node, f, removed) {
    const look = basketLook(model, f.row, f.rowStep);
    const tag = look.isAll ? i18n.t("stage.basketAll") : look.tag;
    node.classList.toggle("is-removed", removed);
    node.classList.toggle("is-nullkey", look.isNullKey);
    node.querySelector(".basket-tag").textContent = tag;
    node.querySelector(".basket-lines").replaceChildren(...look.lines.map((l) => el("span", { class: "basket-line" }, [
      el("span", { class: "basket-line-label", text: `${l.label}: ` }),
      el("span", { class: `basket-line-value${l.isNull ? " is-null" : ""}`, text: l.value }),
    ])));
    const more = node.querySelector(".basket-more");
    more.hidden = f.more < 1;
    more.textContent = f.more > 0 ? i18n.t("stage.basketMore", { count: f.more }) : "";
    const count = node.querySelector(".fig-count");
    count.hidden = f.count < 2;
    count.textContent = f.count > 1 ? `×${f.count}` : "";
    let label = i18n.t("stage.basket", { tag: look.isAll ? tag : look.tagFull, members: look.members });
    if (look.lines.length) label += ", " + look.lines.map((l) => `${l.label}: ${l.value}`).join(", ");
    if (removed) label = i18n.t("stage.basketRemoved", { label });
    node.setAttribute("aria-label", label);
    node.setAttribute("aria-hidden", f.hidden ? "true" : "false");
    node.title = label;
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

  /** Empty stage with a short text (e.g. a result the stage cannot animate yet). */
  function showMessage(text) {
    showError();
    const p = document.createElement("p");
    p.className = "stage-message";
    p.textContent = text;
    stageRoot.append(p);
  }

  /** Scale transition times with playback speed. */
  function setSpeed(speed, moveMs, fadeMs) {
    stageRoot.style.setProperty("--move-ms", `${Math.round(moveMs / speed)}ms`);
    stageRoot.style.setProperty("--fade-ms", `${Math.round(fadeMs / speed)}ms`);
  }

  return { reset, render, showError, showMessage, setSpeed };
}

function transformOf(f) {
  return `translate(${f.x}px, ${f.y}px) scale(${f.scale})`;
}

function colorVar(slot) {
  if (slot === null || slot === undefined) return "var(--fig-none)";
  if (slot === "other") return "var(--fig-other)";
  if (slot === "null") return "var(--card)";
  return `var(--fig-c${slot})`;
}
