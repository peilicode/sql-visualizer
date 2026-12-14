// Connection form (backend mode only). The password field is cleared right after each attempt.
export function createConnectionView(i18n, { onConnect, onDisconnect }) {
  const panel = document.getElementById("connection-panel");
  const form = document.getElementById("connection-form");
  const status = document.getElementById("connection-status");
  const btnConnect = document.getElementById("btn-connect");
  const btnDisconnect = document.getElementById("btn-disconnect");
  const field = (id) => document.getElementById(id);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = field("conn-password");
    const data = {
      host: field("conn-host").value.trim(),
      port: Number.parseInt(field("conn-port").value, 10),
      service: field("conn-service").value.trim(),
      user: field("conn-user").value.trim(),
      password: pw.value,
    };
    pw.value = "";
    data.password && (await onConnect(data));
    data.password = "";
  });
  btnDisconnect.addEventListener("click", () => onDisconnect());

  function show() {
    panel.hidden = false;
  }

  function setBusy(busy) {
    btnConnect.disabled = busy;
    btnDisconnect.disabled = busy;
  }

  /** info: {host, port, service, user, schema} or null */
  function setState(info) {
    const connected = !!info;
    btnDisconnect.hidden = !connected;
    form.querySelectorAll("input").forEach((i) => { i.disabled = connected; });
    btnConnect.hidden = connected;
    setStatus(connected ? i18n.t("backend.connected", info) : i18n.t("backend.disconnected"), connected ? "is-ok" : "");
  }

  function setStatus(text, cls = "") {
    status.textContent = text;
    status.className = `status ${cls}`;
  }

  return { show, setBusy, setState, setStatus };
}
