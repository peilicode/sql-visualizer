// Tasks: flat task list and the student's progress (kept in localStorage by the UI). Pure, no DOM.

export const PROGRESS_KEY = "sqlbuehne.progress.v1";

/** Unique key of a task across sets. */
export const taskKey = (setId, taskId) => `${setId}/${taskId}`;

/**
 * Flat list of all tasks of a task index ({sets:[{id,title,dataset,tasks:[…]}]}).
 * @returns {{key:string, set:object, task:object}[]}
 */
export function flattenTasks(index) {
  const out = [];
  for (const set of index?.sets || []) {
    for (const task of set.tasks || []) out.push({ key: taskKey(set.id, task.id), set, task });
  }
  return out;
}

/** Progress from stored text; anything broken or unknown becomes an empty progress. */
export function parseProgress(text) {
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  const tasks = {};
  if (data && typeof data === "object" && data.tasks && typeof data.tasks === "object") {
    for (const [key, v] of Object.entries(data.tasks)) {
      if (!/^[A-Za-z0-9_-]{1,40}\/[A-Za-z0-9_-]{1,40}$/.test(key) || !v || typeof v !== "object") continue;
      const attempts = Number.isInteger(v.attempts) && v.attempts >= 0 ? v.attempts : 0;
      tasks[key] = { solved: v.solved === true, attempts };
    }
  }
  return { version: 1, tasks };
}

export const serializeProgress = (progress) => JSON.stringify(progress);

/** New progress after a check: one more attempt; solved stays solved. */
export function recordAttempt(progress, key, correct) {
  const old = progress.tasks[key] || { solved: false, attempts: 0 };
  return {
    ...progress,
    tasks: { ...progress.tasks, [key]: { solved: old.solved || correct, attempts: old.attempts + 1 } },
  };
}

export const isSolved = (progress, key) => progress.tasks[key]?.solved === true;
export const attempts = (progress, key) => progress.tasks[key]?.attempts || 0;

/** How many of the listed tasks are solved. */
export function countSolved(progress, list) {
  return { solved: list.filter((t) => isSolved(progress, t.key)).length, total: list.length };
}

/**
 * Compact schema for the task card: per table its columns with primary-key flag and FK target.
 * tables: schema.tables format (name, columns, primaryKey, foreignKeys).
 * @returns {{name:string, columns:{name:string, pk:boolean, ref:string|null}[]}[]}
 */
export function schemaSummary(tables) {
  return (tables || []).map((t) => {
    const pk = new Set(t.primaryKey?.columns || []);
    const ref = new Map();
    for (const fk of t.foreignKeys || []) if (fk.columns.length === 1) ref.set(fk.columns[0], fk.refTable);
    return { name: t.name, columns: (t.columns || []).map((c) => ({ name: c.name, pk: pk.has(c.name), ref: ref.get(c.name) || null })) };
  });
}

/** A step document that holds only the given tables (no rows, no steps): for the schema view of a task. */
export function schemaOnlyDoc(tables, dataset) {
  return {
    formatVersion: "1.3",
    source: "demo",
    dataset: dataset || "oracle",
    statement: { sql: "", kind: "SELECT", sources: [] },
    schema: { tables },
    entities: {},
    steps: [],
    result: null,
    error: null,
  };
}
