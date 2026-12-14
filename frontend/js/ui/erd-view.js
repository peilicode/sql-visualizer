// Schema view: table boxes (HTML) and FK lines (SVG) from core/erd.js. Objects added in the current
// step get "is-new" and fade/slide in.
import { computeErd } from "../core/erd.js";
import { el } from "./dom.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export function createErdView(root, i18n) {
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
    for (const l of erd.lines) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", l.path);
      path.setAttribute("class", `erd-line${l.isNew ? " is-new" : ""}${l.isRemoved ? " is-removed" : ""}`);
      path.dataset.key = l.key;
      svg.append(path);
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
    root.replaceChildren(canvas);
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
      el("span", { class: "erd-col-type", text: c.type }),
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
