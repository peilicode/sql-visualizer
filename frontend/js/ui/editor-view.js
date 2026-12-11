// SQL editor: transparent <textarea> over a <pre> that mirrors the text and shows highlights.
import { splitByRange } from "../core/sql-range.js";
import { el } from "./dom.js";

export function createEditorView(textarea, highlightCode, { onInput }) {
  let loadedSql = "";
  let range = null;
  let kind = "step";

  function paint() {
    const text = textarea.value;
    const segments = text === loadedSql ? splitByRange(text, range, kind) : [{ text, mark: null }];
    const nodes = segments.map((s) => (s.mark ? el("mark", { class: `hl-${s.mark}`, text: s.text }) : s.text));
    // A trailing newline needs a visible char, otherwise the <pre> is one line shorter.
    if (text.endsWith("\n") || text === "") nodes.push(" ");
    highlightCode.replaceChildren(...nodes);
    syncScroll();
  }

  function syncScroll() {
    highlightCode.parentElement.scrollTop = textarea.scrollTop;
  }

  // Grow with the content: an inner scrollbar would make the textarea narrower than
  // the mirror <pre>, and the two would wrap lines differently.
  function autoGrow() {
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight + 2}px`;
  }

  textarea.addEventListener("input", () => {
    autoGrow();
    paint();
    onInput(isModified());
  });
  textarea.addEventListener("scroll", syncScroll);
  window.addEventListener("resize", autoGrow);

  function setSql(sql) {
    loadedSql = sql;
    textarea.value = sql;
    range = null;
    autoGrow();
    paint();
  }

  function highlight(r, k = "step") {
    range = r;
    kind = k;
    paint();
  }

  const isModified = () => textarea.value !== loadedSql;

  return { setSql, highlight, isModified, value: () => textarea.value };
}
