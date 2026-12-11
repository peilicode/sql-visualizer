// "Was passiert hier?": step explanation, Oracle hints, error box. Region is aria-live.
import { el, renderParts } from "./dom.js";

export function createExplainView(root, i18n) {
  function render(step, notices = []) {
    const nodes = [el("p", {}, [renderParts(i18n.parts(step.explanation.key, step.explanation.params))])];
    for (const h of [...(step.hints || []), ...notices]) {
      nodes.push(el("p", { class: "hint" }, [
        el("strong", { text: `${i18n.t("explain.oracleHint")}: ` }),
        renderParts(i18n.parts(h.key, h.params)),
      ]));
    }
    root.replaceChildren(...nodes);
  }

  function showError(error) {
    const friendly = error.friendly ? renderParts(i18n.parts(error.friendly.key, error.friendly.params)) : "";
    root.replaceChildren(
      el("div", { class: "error-box" }, [
        el("h3", { text: i18n.t("error.heading") }),
        el("p", {}, [friendly]),
        el("p", { class: "error-original" }, [
          el("span", { text: `${i18n.t("error.original")}: ` }),
          el("code", { text: error.message }),
        ]),
      ]),
      el("p", { text: i18n.t("error.noSteps") }),
    );
  }

  return { render, showError };
}
