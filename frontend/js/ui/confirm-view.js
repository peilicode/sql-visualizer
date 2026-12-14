// Confirmation dialog (native <dialog>) before something that cannot be undone: DDL, or COMMIT after
// "wirklich speichern". Focus starts on "Abbrechen"; Escape cancels.
import { el } from "./dom.js";

export function createConfirmView(dialog) {
  const title = dialog.querySelector("#confirm-title");
  const body = dialog.querySelector("#confirm-body");
  const ok = dialog.querySelector("#confirm-ok");
  const cancel = dialog.querySelector("#confirm-cancel");

  /** lines: [{text, warn?}] → resolves true (confirmed) or false. */
  function ask({ heading, lines, okText }) {
    title.textContent = heading;
    body.replaceChildren(el("ul", {}, lines.map((l) => el("li", { class: l.warn ? "confirm-warn" : null, text: l.text }))));
    ok.textContent = okText;
    return new Promise((resolve) => {
      const done = (value) => {
        ok.removeEventListener("click", onOk);
        cancel.removeEventListener("click", onCancel);
        dialog.removeEventListener("cancel", onCancel);
        if (dialog.open) dialog.close();
        resolve(value);
      };
      const onOk = () => done(true);
      const onCancel = (e) => {
        e?.preventDefault?.();
        done(false);
      };
      ok.addEventListener("click", onOk);
      cancel.addEventListener("click", onCancel);
      dialog.addEventListener("cancel", onCancel);
      dialog.showModal();
      cancel.focus();
    });
  }

  return { ask };
}
