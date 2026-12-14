// Intermediate result table for the current step (all rows up to the row limit).
import { formatValue } from "../core/format.js";
import { droppedRightOnly, isRightOnly } from "../core/scene.js";
import { stepColumnTypes } from "../core/step-model.js";
import { nameTagText } from "../core/mapping.js";
import { columnTypeText, ddlVisibility } from "../core/erd.js";
import { el } from "./dom.js";

const NUMERIC = new Set(["NUMBER", "FLOAT", "BINARY_DOUBLE", "BINARY_FLOAT"]);

export function createTableView(root, i18n) {
  function render(model, index) {
    const step = model.steps[index];
    if (step.clause === "DDL") {
      renderStructure(model, index);
      return;
    }
    const dml = !!model.dml;
    const isLast = index === model.steps.length - 1;
    const types = stepColumnTypes(model, step);
    // Rows of the joined table that drop out without partner are not real table rows: a line names them.
    const dropped = droppedRightOnly(step);
    const rows = step.clause === "JOIN" ? step.rows.filter((r) => !(r.status === "removed" && isRightOnly(r))) : step.rows;
    const hasRemoved = rows.some((r) => ["removed", "unmatched", "merged", "inserted", "updated", "deleted", "violation"].includes(r.status));
    const hasNotes = rows.some((r) => r.note);
    const keptCount = step.rows.filter((r) => r.status !== "removed" && r.status !== "merged"
      && !(dml && (r.status === "deleted" || r.status === "violation"))).length;
    // GROUP BY: name the rows in each basket (from the step before).
    const memberNames = step.clause === "GROUP_BY" && index > 0 ? membersText(model, index) : null;

    const caption = dml
      ? i18n.t("table.dmlCaption", { table: model.doc.statement.sources[0].table, clause: i18n.t(`clause.${step.clause}`),
        rows: step.clause === "WHERE" ? step.rows.length : keptCount })
      : isLast
      ? i18n.t("table.resultCaption", { rows: keptCount })
      : i18n.t("table.caption", { clause: i18n.t(`clause.${step.clause}`), rows: keptCount });

    const head = el("tr", {}, [
      ...step.columns.map((c) => el("th", { scope: "col", title: c.expression || null, text: c.label })),
      memberNames && el("th", { scope: "col", text: i18n.t("table.members") }),
      hasRemoved && el("th", { scope: "col", text: i18n.t("table.status") }),
      hasNotes && el("th", { scope: "col", text: i18n.t("table.why") }),
    ]);

    const statusKey = {
      removed: dml ? "table.statusNotAffected" : "table.statusRemoved", unmatched: "table.statusUnmatched",
      merged: "table.statusMerged", inserted: "table.statusInserted", updated: "table.statusUpdated",
      deleted: "table.statusDeleted", violation: "table.statusViolation",
    };
    const struck = new Set(["merged", "deleted", ...(dml ? [] : ["removed"])]);
    const valueNode = (v, type) => {
      const f = formatValue(v, type);
      return f.isNull ? el("span", { class: "null", text: i18n.t("value.null") }) : f.text;
    };
    const body = rows.map((r) => {
      const removed = r.status === "removed" && !dml;
      const rowClass = struck.has(r.status) ? "is-removed" : r.status === "violation" ? "is-violation"
        : r.status === "inserted" || r.status === "updated" ? "is-changed" : null;
      return el("tr", { class: rowClass }, [
        ...r.cells.map((v, i) => {
          const numeric = NUMERIC.has((types[i] || "").toUpperCase());
          const change = r.changes?.find((c) => c.column === step.columns[i].sourceColumn);
          if (change) {
            return el("td", { class: `cell changed${numeric ? " num" : ""}` }, [
              el("del", {}, [valueNode(change.old, types[i])]), " → ", el("strong", {}, [valueNode(change.new, types[i])]),
            ]);
          }
          return el("td", { class: `cell${numeric ? " num" : ""}` }, [valueNode(v, types[i])]);
        }),
        memberNames && el("td", { class: "members", text: memberNames.get(r.rowId) || "" }),
        hasRemoved && el("td", {}, [
          el("span", {
            class: `tag-status ${removed || struck.has(r.status) || r.status === "violation" ? "is-removed"
              : r.status === "unmatched" || (dml && r.status === "removed") ? "is-unmatched" : "is-kept"}`,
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

  /** DDL: the structure of each table touched in this step (like DESCRIBE plus constraints). */
  function renderStructure(model, index) {
    const { adds, removes = [] } = model.steps[index].detail.ddl;
    const tableNames = [...new Set([...adds, ...removes].map((a) => a.table))];
    const droppedTables = new Set(removes.filter((r) => r.kind === "table").map((r) => r.table));
    const visibleNow = ddlVisibility(model, index);
    const blocks = [];
    for (const name of tableNames) {
      const t = model.tableByName.get(name);
      if (!t) continue;
      const rules = (col) => {
        const out = [];
        const on = (c) => visibleNow(name, c.name);
        if (t.primaryKey && on(t.primaryKey) && t.primaryKey.columns.includes(col)) out.push(`PK (${t.primaryKey.name})`);
        for (const u of t.uniqueKeys) if (on(u) && u.columns.includes(col)) out.push(`UNIQUE (${u.name})`);
        for (const f of t.foreignKeys) if (on(f) && f.columns.includes(col)) out.push(`FK → ${f.refTable} (${f.name})`);
        for (const c of t.checks || []) if (on(c) && new RegExp(`\\b${col}\\b`, "i").test(c.condition)) out.push(`CHECK ${c.condition}`);
        for (const ix of t.indexes || []) if (on(ix) && ix.columns.includes(col)) out.push(`INDEX ${ix.name}`);
        return out.join(", ");
      };
      const cols = t.columns.filter((c) => visibleNow(name, c.name, "column"));
      blocks.push(el("table", { class: "result structure" }, [
        el("caption", { text: i18n.t(droppedTables.has(name) ? "table.structureDropped" : "table.structure", { table: name }) }),
        el("thead", {}, [el("tr", {}, ["table.colName", "table.colType", "table.colNull", "table.colRules"]
          .map((k) => el("th", { scope: "col", text: i18n.t(k) })))]),
        el("tbody", {}, cols.map((c) => el("tr", {}, [
          el("td", { class: "cell", text: c.name }), el("td", { class: "cell", text: columnTypeText(c) }),
          el("td", { class: "cell", text: i18n.t(c.nullable ? "table.yes" : "table.no") }),
          el("td", { class: "cell", text: rules(c.name) }),
        ]))),
      ]));
    }
    root.replaceChildren(...blocks);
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

  /** Final result only (no steps), e.g. a statement the stage cannot animate yet. */
  function renderResult(result) {
    const types = result.columns.map((c) => c.type || null);
    const table = el("table", { class: "result" }, [
      el("caption", { text: i18n.t("table.resultCaption", { rows: result.rowCount }) }),
      el("thead", {}, [el("tr", {}, result.columns.map((c) => el("th", { scope: "col", text: c.label })))]),
      el("tbody", {}, result.rows.map((r) => el("tr", {}, r.cells.map((v, i) =>
        el("td", { class: `cell${v === null ? " is-null" : ""}`, text: formatValue(v, types[i]).text }))))),
    ]);
    root.replaceChildren(table);
    if (result.rowLimitHit) root.append(el("p", { class: "status is-warn", text: i18n.t("table.rowLimit") }));
  }

  return { render, clear, renderResult };
}
