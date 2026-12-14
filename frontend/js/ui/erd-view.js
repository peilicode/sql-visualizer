// Schema view: table boxes (HTML) and FK lines (SVG) from core/erd.js. Objects added in the current
// step get "is-new" and fade/slide in.
import { computeErd } from "../core/erd.js";
import { clampZoom, fitZoom, scrollAfterZoom, stepZoom } from "../core/zoom.js";
import { el } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export function createErdView(root, i18n) {
  // Zoom: "fit" (default: shrink to the width of the view) until the student zooms by hand.
  let zoom = 1;
  let fit = true;
  let size = { w: 0, h: 0 };
  const $ = (id) => document.getElementById(id);
  const zoomValue = $("erd-zoom-value");
  $("erd-zoom-in").addEventListener("click", () => setZoom(stepZoom(zoom, 1)));
  $("erd-zoom-out").addEventListener("click", () => setZoom(stepZoom(zoom, -1)));
  $("erd-zoom-fit").addEventListener("click", () => {
    fit = true;
    applyZoom(fitZoom(size.w, root.clientWidth - 2));
  });

  /** New zoom level; the point under the pointer (or the centre of the view) stays in place. */
  function setZoom(z, pointer = { x: root.clientWidth / 2, y: root.clientHeight / 2 }) {
    fit = false;
    const z1 = clampZoom(z);
    const left = scrollAfterZoom(root.scrollLeft, pointer.x, zoom, z1);
    const top = scrollAfterZoom(root.scrollTop, pointer.y, zoom, z1);
    applyZoom(z1);
    root.scrollLeft = left;
    root.scrollTop = top;
  }

  function applyZoom(z) {
    zoom = z;
    const sizer = root.querySelector(".erd-sizer");
    if (sizer) {
      sizer.style.width = `${size.w * z}px`;
      sizer.style.height = `${size.h * z}px`;
      sizer.firstChild.style.transform = `scale(${z})`;
    }
    zoomValue.textContent = `${Math.round(z * 100)} %`;
  }

  const pointerOf = (e) => {
    const r = root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  // Ctrl + mouse wheel, and trackpad pinch in Chrome/Edge/Firefox (they report it as Ctrl + wheel)
  root.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.01), pointerOf(e));
  }, { passive: false });
  // Trackpad pinch in Safari (macOS)
  let gestureStart = 1;
  root.addEventListener("gesturestart", (e) => { e.preventDefault(); gestureStart = zoom; });
  root.addEventListener("gesturechange", (e) => { e.preventDefault(); setZoom(gestureStart * e.scale, pointerOf(e)); });
  // Touch: two fingers pinch; mouse: drag to move
  const touches = new Map();
  let pinch = null;
  let drag = null;
  let moved = false;

  // Highlight: hovering (or tapping) a table shows only its relationships; hovering a line shows that one.
  let pinned = null;
  function highlight(table = pinned, key = null) {
    const canvas = root.querySelector(".erd-canvas");
    if (!canvas) return;
    const on = Boolean(table || key);
    canvas.classList.toggle("has-focus", on);
    const near = new Set(table ? [table] : []);
    for (const g of canvas.querySelectorAll(".erd-link")) {
      const hit = key ? g.dataset.key === key : table && (g.dataset.child === table || g.dataset.parent === table);
      g.classList.toggle("is-hl", Boolean(hit));
      if (hit) near.add(g.dataset.child).add(g.dataset.parent);
    }
    for (const b of canvas.querySelectorAll(".erd-box")) b.classList.toggle("is-hl", on && near.has(b.dataset.table));
  }
  root.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const link = e.target.closest?.(".erd-link");
    const box = e.target.closest?.(".erd-box");
    if (link) highlight(null, link.dataset.key);
    else if (box) highlight(box.dataset.table);
    else highlight();
  });
  root.addEventListener("pointerleave", () => highlight());
  root.addEventListener("click", (e) => {
    if (moved) return;
    const box = e.target.closest(".erd-box");
    pinned = box && box.dataset.table !== pinned ? box.dataset.table : null;
    highlight();
  });
  root.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, e);
      if (touches.size === 2) {
        const [a, b] = [...touches.values()];
        pinch = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), zoom };
      }
    } else if (e.button === 0) {
      drag = { x: e.clientX, y: e.clientY, left: root.scrollLeft, top: root.scrollTop };
      moved = false;
      root.classList.add("is-dragging");
    }
  });
  root.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" && touches.has(e.pointerId)) {
      touches.set(e.pointerId, e);
      if (pinch && touches.size === 2) {
        const [a, b] = [...touches.values()];
        const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const mid = pointerOf({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
        setZoom(pinch.zoom * (dist / pinch.dist), mid);
      }
    } else if (drag) {
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4) moved = true;
      root.scrollLeft = drag.left - (e.clientX - drag.x);
      root.scrollTop = drag.top - (e.clientY - drag.y);
    }
  });
  const end = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    drag = null;
    root.classList.remove("is-dragging");
  };
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
  root.addEventListener("pointerleave", end);

  function render(model, index) {
    const width = root.clientWidth || 900;
    const erd = computeErd(model, index, { availableWidth: width });
    if (!erd.boxes.length) {
      root.replaceChildren(el("p", { class: "erd-empty", text: i18n.t("erd.empty") }));
      return;
    }
    const canvas = el("div", { class: "erd-canvas", role: "img", "aria-label": i18n.t("erd.label") });
    canvas.style.width = `${erd.width}px`;
    canvas.style.height = `${erd.height}px`;

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "erd-lines");
    svg.setAttribute("width", erd.width);
    svg.setAttribute("height", erd.height);
    svg.setAttribute("aria-hidden", "true");
    const svgEl = (tag, attrs) => {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      return node;
    };
    for (const l of erd.lines) {
      const state = `${l.isNew ? " is-new" : ""}${l.isRemoved ? " is-removed" : ""}`;
      const g = svgEl("g", { class: `erd-link erd-c${l.color}${state}` });
      Object.assign(g.dataset, { key: l.key, child: l.child, parent: l.parent });
      const { x: ax, y: ay, dir } = l.end; // arrow head points into the parent box
      g.append(
        svgEl("path", { d: l.path, class: "erd-hit" }),
        svgEl("path", { d: l.path, class: `erd-line${state}`, "data-key": l.key }),
        svgEl("circle", { cx: l.start.x + 4 * l.start.dir, cy: l.start.y, r: 4.5, class: "erd-dot" }),
        svgEl("path", { d: `M ${ax} ${ay} l ${-10 * dir} -5.5 v 11 z`, class: "erd-arrow" }),
      );
      svg.append(g);
    }
    canvas.append(svg);

    for (const b of erd.boxes) {
      const box = el("div", {
        class: `erd-box${b.isNew ? " is-new" : ""}${b.isRemoved ? " is-removed" : ""}${b.used ? " is-used" : ""}`,
        dataset: { table: b.table },
      }, [
        el("div", { class: "erd-head" }, [
          el("span", { text: b.table }),
          b.isRemoved ? el("span", { class: "erd-removed-tag", text: i18n.t("erd.removed") }) : null,
        ]),
        el("ul", { class: "erd-cols" }, b.columns.map((c) => columnItem(c))),
      ]);
      place(box, b);
      canvas.append(box);
    }

    for (const ix of erd.indexes) {
      const box = el("div", {
        class: `erd-index${ix.isNew ? " is-new" : ""}${ix.isRemoved ? " is-removed" : ""}`,
        dataset: { index: ix.name },
        "aria-label": i18n.t("erd.indexCards", { name: ix.name, columns: ix.columns.join(", ") }),
        role: "group",
      }, [
        el("div", { class: "erd-index-head" }, [
          el("span", { text: `${ix.name} (${ix.columns.join(", ")})` }),
          ix.isRemoved ? el("span", { class: "erd-removed-tag", text: i18n.t("erd.removed") }) : null,
        ]),
        el("ol", { class: "erd-cards" }, ix.cards.map((c) => el("li", { class: "erd-card" }, [
          el("span", { class: "erd-card-value", text: c.text }),
          el("span", { class: "erd-card-ref", text: `→ ${c.ref}` }),
        ]))),
        ix.more > 0 ? el("p", { class: "erd-more", text: i18n.t("stage.more", { count: ix.more }) }) : null,
      ]);
      place(box, ix);
      canvas.append(box);
    }
    size = { w: erd.width, h: erd.height };
    root.replaceChildren(el("div", { class: "erd-sizer" }, [canvas]));
    applyZoom(fit ? fitZoom(size.w, width - 2) : zoom);
    if (pinned && !erd.boxes.some((b) => b.table === pinned)) pinned = null;
    highlight();
  }

  function columnItem(c) {
    const f = c.flags;
    const badges = [];
    const add = (text, cls, label) => badges.push(el("span", { class: `erd-flag ${cls}`, text, title: label, "aria-label": label }));
    if (f.pk) add("PK", "is-pk", i18n.t("erd.pk"));
    for (const t of f.fk) add("FK", "is-fk", i18n.t("erd.fk", { table: t }));
    if (f.uk) add("UK", "is-uk", i18n.t("erd.uk"));
    if (f.notNull && !f.pk) add("NN", "is-nn", i18n.t("erd.notNull"));
    for (const cond of f.check) add("CK", "is-ck", i18n.t("erd.check", { condition: cond }));
    for (const name of f.index) add("IX", "is-ix", i18n.t("erd.index", { name }));
    return el("li", { class: `erd-col${c.isNew ? " is-new" : ""}${f.newRule ? " has-new-rule" : ""}${f.removedRule ? " has-removed-rule" : ""}`,
      dataset: { column: c.name } }, [
      el("span", { class: "erd-col-name", text: c.name }),
      f.fk.length
        ? el("span", { class: "erd-col-type erd-col-ref", text: `→ ${f.fk.join(", ")}`, title: c.type })
        : el("span", { class: "erd-col-type", text: c.type }),
      el("span", { class: "erd-flags" }, badges),
    ]);
  }

  function place(node, r) {
    node.style.left = `${r.x}px`;
    node.style.top = `${r.y}px`;
    node.style.width = `${r.w}px`;
    node.style.minHeight = `${r.h}px`;
  }

  function clear() {
    root.replaceChildren();
  }

  return { render, clear };
}
