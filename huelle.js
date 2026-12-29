// Hülle der Handy-App: lädt das Programmpaket vom Gerät, startet den Rechenkern (rechner.js) und zeigt die
// unveränderte Oberfläche aus app/web. Anfragen an /api/… gehen an den Rechenkern statt an einen Server.
const $h = (id) => document.getElementById(id);
const stand = (t) => { $h("h-stand").textContent = t; };
const beginn = performance.now();
let kern = null, nr = 0;
const offen = new Map();

const skriptLaden = (src) => new Promise((ok, nein) => {
  const s = document.createElement("script"); s.src = src; s.async = false;
  s.onload = ok; s.onerror = () => nein(new Error("Programmteil nicht geladen")); document.body.appendChild(s);
});

function kernAnfrage(art, daten, mitgeben = []) {
  return new Promise((ok, nein) => {
    offen.set(++nr, { ok, nein }); kern.postMessage({ nr, art, ...daten }, mitgeben);
  });
}

function kernStarten() {
  kern = new Worker("rechner.js", { type: "module" });
  kern.onmessage = ({ data: d }) => {
    if (d.stand) return stand(d.stand);
    const o = offen.get(d.nr); offen.delete(d.nr);
    if (d.fehler) o.nein(new Error(d.fehler)); else o.ok(d.antwort);
  };
  kern.onerror = (e) => {
    const f = new Error(e.message || "Der Rechenkern konnte nicht starten. Besteht beim ersten Start eine Internetverbindung?");
    offen.forEach((o) => o.nein(f)); offen.clear();
  };
}

const netzFetch = window.fetch.bind(window);
window.fetch = async (ziel, opt = {}) => {
  if (typeof ziel !== "string" || !ziel.startsWith("/api/")) return netzFetch(ziel, opt);
  const r = await kernAnfrage("anfrage", { pfad: ziel, methode: opt.method || "GET", inhalt: opt.body || null });
  return new Response(r.text, { status: r.status, headers: { "Content-Type": "application/json" } });
};

// Ohne Offline-Teil (z. B. im privaten Modus) läuft die App trotzdem, braucht beim Start aber Internet.
async function offlineBereit() {
  if (!("serviceWorker" in navigator)) return false;
  try { await navigator.serviceWorker.register("sw.js"); } catch { return !!navigator.serviceWorker.controller; }
  await Promise.race([navigator.serviceWorker.ready, new Promise((ok) => setTimeout(ok, 15000))]);
  if (!navigator.serviceWorker.controller) {
    await Promise.race([new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true })),
      new Promise((ok) => setTimeout(ok, 3000))]);
  }
  return !!navigator.serviceWorker.controller;
}

function leiste(dauer, dauerhaft, offline) {
  const l = document.createElement("footer"); l.id = "h-leiste";
  const t = document.createElement("div");
  t.textContent = `Probe-App · Start in ${dauer.toFixed(1).replace(".", ",")} s · Einträge nur auf diesem Gerät` +
    (dauerhaft ? "" : " (der Browser kann sie bei Platzmangel löschen)") + (offline ? " · läuft auch ohne Internet" : " · Start braucht Internet") + " · bitte keine echten Daten";
  const knopf = (text, tun) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = tun; l.append(b); };
  l.append(t);
  knopf("Neues Paket laden", async () => {
    if (!confirm("Programmpaket austauschen? Deine Probe-Einträge bleiben erhalten.")) return;
    await SPEICHER.leeren("paket"); location.reload();
  });
  knopf("Probe-Einträge löschen", async () => {
    if (!confirm("Alle Probe-Einträge auf diesem Gerät löschen? Das lässt sich nicht rückgängig machen.")) return;
    kern.terminate(); await SPEICHER.leeren("dateien"); location.reload();
  });
  document.body.append(l);
}

async function oberflaeche(web) {
  const doc = new DOMParser().parseFromString(web["index.html"], "text/html");
  doc.querySelectorAll("script").forEach((s) => s.remove());
  const stil = document.createElement("style"); stil.textContent = web["style.css"]; document.head.append(stil);
  document.body.replaceChildren(...doc.body.childNodes);
  for (const name of web.skripte) {
    const u = URL.createObjectURL(new Blob([web[name]], { type: "text/javascript" }));
    await skriptLaden(u); URL.revokeObjectURL(u);
  }
}

async function starten() {
  $h("h-paket").hidden = $h("h-nochmal").hidden = true;
  try {
    stand("Programm wird bereitgestellt …");
    const offline = await offlineBereit();
    const paket = await SPEICHER.paket();
    if (!paket) { stand(""); $h("h-paket").hidden = false; return; }
    const dauerhaft = navigator.storage?.persist ? await navigator.storage.persist().catch(() => false) : false;
    kernStarten();
    const web = await kernAnfrage("start", { paket });
    await oberflaeche(web);
    leiste((performance.now() - beginn) / 1000, dauerhaft, offline);
  } catch (e) {
    kern?.terminate(); stand("Der Start hat nicht geklappt: " + e.message);
    $h("h-nochmal").hidden = $h("h-paket").hidden = false; $h("h-fehlt").hidden = !!(await SPEICHER.paket().catch(() => null));
  }
}

$h("h-datei").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const b = await f.arrayBuffer();
    if (new DataView(b).getUint32(0) !== 0x504b0304) throw new Error("Das ist keine ZIP-Datei.");
    await SPEICHER.paketSetzen(b); location.reload();
  } catch (x) { stand("Paket nicht übernommen: " + x.message); }
});
$h("h-nochmal").addEventListener("click", () => location.reload());
starten();
