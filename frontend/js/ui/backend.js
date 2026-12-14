// Local backend (milestone 5): the per-start token comes as URL fragment "#token=…", is kept in memory
// only (removed from the address bar at once) and sent with every API call. Same origin, no cookies.
const TOKEN_HEADER = "X-SQL-Buehne-Token";

export class BackendError extends Error {
  constructor(key, code = null) {
    super(key);
    this.key = key;
    this.code = code;
  }
}

/** Reads and removes "token=…" from the fragment. Returns the token or null. */
export function takeToken(loc, hist) {
  const hash = loc.hash.replace(/^#/, "");
  const parts = hash.split("&");
  const found = parts.find((p) => /^token=[A-Za-z0-9_-]{20,}$/.test(p));
  if (!found) return null;
  const rest = parts.filter((p) => p !== found).join("&");
  hist.replaceState(null, "", loc.pathname + loc.search + (rest ? `#${rest}` : ""));
  return found.slice("token=".length);
}

/** True if this page is served by the backend (the API answers, even without a token). */
export async function servedByBackend() {
  try {
    const res = await fetch("/api/status", { cache: "no-store" });
    return res.status === 403;
  } catch {
    return false;
  }
}

export function createBackend(token) {
  async function call(method, path, body) {
    let res;
    try {
      res = await fetch(path, {
        method,
        cache: "no-store",
        credentials: "same-origin",
        headers: { [TOKEN_HEADER]: token, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new BackendError("api.offline");
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new BackendError(data?.error?.key || (res.status === 403 ? "api.forbidden" : "api.internal"), data?.error?.code || null);
    }
    return data;
  }
  return {
    status: () => call("GET", "/api/status"),
    connect: (form) => call("POST", "/api/connect", form),
    disconnect: () => call("POST", "/api/disconnect", {}),
    /** opts.commit: "wirklich speichern" ticked; opts.confirm: id from the confirmation (second call). */
    run: (sql, opts = {}) => call("POST", "/api/run", { sql, ...opts }),
    tasks: () => call("GET", "/api/tasks"),
    taskSchema: (set) => call("GET", `/api/tasks/schema?set=${encodeURIComponent(set)}`),
    checkTask: (set, task, sql) => call("POST", "/api/tasks/check", { set, task, sql }),
    taskSolution: (set, task) => call("POST", "/api/tasks/solution", { set, task }),
  };
}
