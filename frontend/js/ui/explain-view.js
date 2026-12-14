// "Was passiert hier?": step explanation, Oracle hints, error box. Region is aria-live.
import { el, renderParts } from "./dom.js";

export function createExplainView(root, i18n) {
  /** error: shown below the step text (statement that ran but failed, e.g. a constraint violation). */
  function render(step, notices = [], error = null) {
    const nodes = [el("p", {}, [renderParts(i18n.parts(step.explanation.key, step.explanation.params))])];
    for (const h of [...(step.hints || []), ...notices]) {
      nodes.push(el("p", { class: "hint" }, [
        el("strong", { text: `${i18n.t("explain.oracleHint")}: ` }),
        renderParts(i18n.parts(h.key, h.params)),
      ]));
    }
    if (error) nodes.push(errorBox(error));
    root.replaceChildren(...nodes);
  }

  function showError(error) {
    root.replaceChildren(errorBox(error), el("p", { text: i18n.t("error.noSteps") }));
  }

  function errorBox(error) {
    const friendly = error.friendly ? renderParts(i18n.parts(error.friendly.key, error.friendly.params)) : "";
    return el("div", { class: "error-box" }, [
        el("h3", { text: i18n.t("error.heading") }),
        el("p", {}, [friendly]),
        el("p", { class: "error-original" }, [
          el("span", { text: `${i18n.t("error.original")}: ` }),
          el("code", { text: error.message }),
        ]),
      ]);
  }

  /** Notes without a step (e.g. "only the result is shown"). */
  function showNotices(notices) {
    root.replaceChildren(...notices.map((n) => el("p", { class: "hint" }, [
      el("strong", { text: `${i18n.t("explain.note")}: ` }),
      renderParts(i18n.parts(n.key, n.params)),
    ])));
  }

  return { render, showError, showNotices };
}
