// Login (backend mode only): a button in the header opens a dialog with the connection form.
// Connected, the button shows the connection; clicking it again opens the dialog to disconnect or
// switch to another database. The password field is cleared right after each attempt.
export function createConnectionView(i18n, { onConnect, onDisconnect }) {
  const $ = (id) => document.getElementById(id);
  const button = $("btn-login");
  const buttonText = $("login-text");
  const dialog = $("login-dialog");
  const form = $("connection-form");
  const status = $("connection-status");
  const btnConnect = $("btn-connect");
  const btnDisconnect = $("btn-disconnect");
  let connected = false;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = $("conn-password");
    const data = {
      host: $("conn-host").value.trim(),
      port: Number.parseInt($("conn-port").value, 10),
      service: $("conn-service").value.trim(),
      user: $("conn-user").value.trim(),
      password: pw.value,
    };
    pw.value = "";
    data.password && (await onConnect(data));
    data.password = "";
  });
  btnDisconnect.addEventListener("click", () => onDisconnect());
  $("btn-login-close").addEventListener("click", () => close());
  button.addEventListener("click", () => open());

  function show() {
    button.hidden = false;
    setState(null);
  }

  /** Opens the dialog; focus goes to the first field that needs input. */
  function open() {
    if (!dialog.open) dialog.showModal();
    if (connected) btnDisconnect.focus();
    else (["conn-user", "conn-password"].map($).find((f) => !f.value) || $("conn-password")).focus();
  }

  function close() {
    if (dialog.open) dialog.close();
    button.focus();
  }

  function setBusy(busy) {
    btnConnect.disabled = busy;
    btnDisconnect.disabled = busy;
  }

  /** info: {host, port, service, user, schema} or null */
  function setState(info) {
    connected = !!info;
    btnDisconnect.hidden = !connected;
    btnConnect.hidden = connected;
    form.querySelectorAll("input").forEach((i) => { i.disabled = connected; });
    button.classList.toggle("is-connected", connected);
    buttonText.textContent = connected ? i18n.t("backend.loginConnected", info) : i18n.t("backend.login");
    button.setAttribute("aria-label", connected ? i18n.t("backend.loginChange", info) : i18n.t("backend.login"));
    setStatus(connected ? i18n.t("backend.connected", info) : i18n.t("backend.disconnected"), connected ? "is-ok" : "");
  }

  function setStatus(text, cls = "") {
    status.textContent = text;
    status.className = `status ${cls}`;
  }

  return { show, open, close, setBusy, setState, setStatus };
}
