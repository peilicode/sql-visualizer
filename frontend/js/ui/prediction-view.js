// Prediction mode: guess the number of result rows, revealed at the last step.
export function createPredictionView(i18n) {
  const form = document.getElementById("prediction-form");
  const input = document.getElementById("prediction-input");
  const status = document.getElementById("prediction-status");
  const again = document.getElementById("prediction-again");
  const submit = form.querySelector("button[type=submit]");
  const question = document.getElementById("prediction-question");
  let guess = null;
  let revealed = false;
  let mode = "rows"; // rows | dml | none

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = input.value.trim();
    if (!/^\d+$/.test(raw)) {
      setStatus(i18n.t("prediction.invalid"), "is-warn");
      input.focus();
      return;
    }
    guess = Number(raw);
    input.disabled = true;
    submit.disabled = true;
    setStatus(i18n.t("prediction.locked", { guess }), "");
  });

  again.addEventListener("click", () => {
    reset();
    input.focus();
  });

  function setStatus(text, cls) {
    status.textContent = text;
    status.className = `status ${cls}`;
  }

  function reset() {
    guess = null;
    revealed = false;
    input.value = "";
    input.disabled = false;
    submit.disabled = false;
    again.hidden = true;
    setStatus("", "");
  }

  /** Reveal once the player reaches the last step. */
  function update(atEnd, actual) {
    if (guess === null || revealed || !atEnd || actual === null) return;
    revealed = true;
    const ok = guess === actual;
    const key = ok ? "prediction.correct" : "prediction.wrong";
    setStatus(i18n.t(mode === "dml" ? `${key}Dml` : key, { guess, actual }), ok ? "is-ok" : "is-warn");
    again.hidden = false;
  }

  function setEnabled(enabled) {
    input.disabled = !enabled || guess !== null;
    submit.disabled = !enabled || guess !== null;
  }

  /** rows: result row count; dml: rows affected; none: nothing to guess (DDL). */
  function setMode(next) {
    mode = next;
    question.textContent = i18n.t(mode === "dml" ? "prediction.questionDml" : "prediction.question");
    form.hidden = mode === "none";
    if (mode === "none") setStatus(i18n.t("prediction.noneDdl"), "");
  }

  return { reset, update, setEnabled, setMode };
}
