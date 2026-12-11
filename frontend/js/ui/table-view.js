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
    const hasRemoved = rows.some((r) => ["removed", "unmatched", "merged"].includes(r.status));
    const hasNotes = rows.some((r) => r.note);
    const keptCount = step.rows.filter((r) => r.status !== "removed" && r.status !== "merged").length;
    // GROUP BY: name the rows in each basket (from the step before).
    const memberNames = step.clause === "GROUP_BY" && index > 0 ? membersText(model, index) : null;

    const caption = isLast
      ? i18n.t("table.resultCaption", { rows: keptCount })
      : i18n.t("table.caption", { clause: i18n.t(`clause.${step.clause}`), rows: keptCount });

    const head = el("tr", {}, [
      ...step.columns.map((c) => el("th", { scope: "col", title: c.expression || null, text: c.label })),
      memberNames && el("th", { scope: "col", text: i18n.t("table.members") }),
      hasRemoved && el("th", { scope: "col", text: i18n.t("table.status") }),
      hasNotes && el("th", { scope: "col", text: i18n.t("table.why") }),
    ]);

    const statusKey = { removed: "table.statusRemoved", unmatched: "table.statusUnmatched", merged: "table.statusMerged" };
    const body = rows.map((r) => {
      const removed = r.status === "removed";
      return el("tr", { class: removed || r.status === "merged" ? "is-removed" : null }, [
        ...r.cells.map((v, i) => {
          const f = formatValue(v, types[i]);
          const numeric = NUMERIC.has((types[i] || "").toUpperCase());
          return el("td", { class: `cell${numeric ? " num" : ""}` }, [
            f.isNull ? el("span", { class: "null", text: i18n.t("value.null") }) : f.text,
          ]);
        }),
        memberNames && el("td", { class: "members", text: memberNames.get(r.rowId) || "" }),
        hasRemoved && el("td", {}, [
          el("span", {
            class: `tag-status ${removed || r.status === "merged" ? "is-removed" : r.status === "unmatched" ? "is-unmatched" : "is-kept"}`,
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

  /** rowId of each group -> "Lena, Ben, Ivo" (entities that are in every member row, e.g. the class, are left out). */
  function membersText(model, index) {
    const prev = new Map(model.steps[index - 1].rows.map((r) => [r.rowId, r]));
    const out = new Map();
    for (const g of model.steps[index].rows) {
      const members = (g.members || []).map((id) => prev.get(id)).filter(Boolean);
      const everywhere = members.length > 1
        ? members[0].entities.filter((e) => e && members.every((m) => m.entities.includes(e))) : [];
      const names = members.map((m) => {
        const own = m.entities.filter((e) => e && !everywhere.includes(e));
        const shown = own.length ? own : m.entities.filter(Boolean);
        return shown.map((e) => {
          const ent = model.doc.entities[e];
          return nameTagText(ent, model.looks.get(ent.table));
        }).join(" + ") || i18n.t("value.null");
      });
      out.set(g.rowId, names.join(", "));
    }
    return out;
  }

  function clear() {
    root.replaceChildren();
  }

  return { render, clear };
}
