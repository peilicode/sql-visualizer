// Intermediate result table for the current step (all rows up to the row limit).
import { formatValue } from "../core/format.js";
import { droppedRightOnly, isRightOnly } from "../core/scene.js";
import { stepColumnTypes } from "../core/step-model.js";
import { nameTagText } from "../core/mapping.js";
import { el } from "./dom.js";

const NUMERIC = new Set(["NUMBER", "FLOAT", "BINARY_DOUBLE", "BINARY_FLOAT"]);

export function createTableView(root, i18n) {
  function render(model, index) {
    const step = model.steps[index];
    const isLast = index === model.steps.length - 1;
    const types = stepColumnTypes(model, step);
    // Rows of the joined table that drop out without partner are not real table rows: a line names them.
    const dropped = droppedRightOnly(step);
    const rows = step.clause === "JOIN" ? step.rows.filter((r) => !(r.status === "removed" && isRightOnly(r))) : step.rows;
    const hasRemoved = rows.some((r) => r.status === "removed" || r.status === "unmatched");
    const hasNotes = rows.some((r) => r.note);
    const keptCount = step.rows.filter((r) => r.status !== "removed").length;

    const caption = isLast
      ? i18n.t("table.resultCaption", { rows: keptCount })
      : i18n.t("table.caption", { clause: i18n.t(`clause.${step.clause}`), rows: keptCount });

    const head = el("tr", {}, [
      ...step.columns.map((c) => el("th", { scope: "col", title: c.expression || null, text: c.label })),
      hasRemoved && el("th", { scope: "col", text: i18n.t("table.status") }),
      hasNotes && el("th", { scope: "col", text: i18n.t("table.why") }),
    ]);

    const statusKey = { removed: "table.statusRemoved", unmatched: "table.statusUnmatched" };
    const body = rows.map((r) => {
      const removed = r.status === "removed";
      return el("tr", { class: removed ? "is-removed" : null }, [
        ...r.cells.map((v, i) => {
          const f = formatValue(v, types[i]);
          const numeric = NUMERIC.has((types[i] || "").toUpperCase());
          return el("td", { class: `cell${numeric ? " num" : ""}` }, [
            f.isNull ? el("span", { class: "null", text: i18n.t("value.null") }) : f.text,
          ]);
        }),
        hasRemoved && el("td", {}, [
          el("span", {
            class: `tag-status ${removed ? "is-removed" : r.status === "unmatched" ? "is-unmatched" : "is-kept"}`,
            text: i18n.t(statusKey[r.status] || "table.statusKept"),
          }),
        ]),
        hasNotes && el("td", { text: r.note ? i18n.t(r.note.key, r.note.params) : "" }),
      ]);
    });

    const table = el("table", { class: "result" }, [
      el("caption", { text: caption }),
      el("thead", {}, [head]),
      el("tbody", {}, body.length ? body : [el("tr", {}, [el("td", { text: i18n.t("table.empty") })])]),
    ]);
    root.replaceChildren(table);
    if (dropped.length) {
      const names = dropped.map((r) => {
        const e = model.doc.entities[r.entities[r.entities.length - 1]];
        return e ? nameTagText(e, model.looks.get(e.table)) : "?";
      });
      root.append(el("p", { class: "status dropped-line", text: i18n.t("table.droppedRight", { names: names.join(", ") }) }));
    }
    if (step.rowLimitHit) root.append(el("p", { class: "status is-warn", text: i18n.t("table.rowLimit") }));
  }

  function clear() {
    root.replaceChildren();
  }

  return { render, clear };
}
