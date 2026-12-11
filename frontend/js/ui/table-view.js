// Intermediate result table for the current step (all rows up to the row limit).
import { formatValue } from "../core/format.js";
import { stepColumnTypes } from "../core/step-model.js";
import { el } from "./dom.js";

const NUMERIC = new Set(["NUMBER", "FLOAT", "BINARY_DOUBLE", "BINARY_FLOAT"]);

export function createTableView(root, i18n) {
  function render(model, index) {
    const step = model.steps[index];
    const isLast = index === model.steps.length - 1;
    const types = stepColumnTypes(model, step);
    const hasRemoved = step.rows.some((r) => r.status === "removed");
    const hasNotes = step.rows.some((r) => r.note);
    const keptCount = step.rows.filter((r) => r.status !== "removed").length;

    const caption = isLast
      ? i18n.t("table.resultCaption", { rows: keptCount })
      : i18n.t("table.caption", { clause: i18n.t(`clause.${step.clause}`), rows: keptCount });

    const head = el("tr", {}, [
      ...step.columns.map((c) => el("th", { scope: "col", title: c.expression || null, text: c.label })),
      hasRemoved && el("th", { scope: "col", text: i18n.t("table.status") }),
      hasNotes && el("th", { scope: "col", text: i18n.t("table.why") }),
    ]);

    const body = step.rows.map((r) => {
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
            class: `tag-status ${removed ? "is-removed" : "is-kept"}`,
            text: i18n.t(removed ? "table.statusRemoved" : "table.statusKept"),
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
    if (step.rowLimitHit) root.append(el("p", { class: "status is-warn", text: i18n.t("table.rowLimit") }));
  }

  function clear() {
    root.replaceChildren();
  }

  return { render, clear };
}
