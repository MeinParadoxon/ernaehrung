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
    if (d.fehler) o.nein(Object.assign(new Error(d.fehler), { status: d.status })); else o.ok(d.antwort);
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
  if (r.geaendert) bald(3000);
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

// ---------------------------------------------------------------- Abgleich mit dem Archiv
let uhr = 0, beruehrt = false, an = false;
const bald = (ms) => { if (an) { clearTimeout(uhr); uhr = setTimeout(abgleichen, ms); } };
const abgleichText = (t) => { const e = $h("h-abgleich"); if (e) e.textContent = t; };

async function abgleichen() {
  clearTimeout(uhr); uhr = 0;
  if (!an) return;
  abgleichText("Abgleich läuft …");
  try {
    const r = await kernAnfrage("abgleich", {}), z = await kernAnfrage("zustand", {});
    const zeit = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    abgleichText(`Abgeglichen um ${zeit} Uhr` + (z.offen ? ` · ${z.offen} neue Einträge folgen gleich` : ""));
    if (r.hinweise.length) hinweisZeigen(r.hinweise);
    if (r.neu) { if (beruehrt) $h("h-zeigen").hidden = false; else anzeigen(); }
    if (z.offen) bald(3000);
  } catch (e) {
    const z = await kernAnfrage("zustand", {}).catch(() => ({ offen: 0 }));
    abgleichText((z.offen ? `${z.offen} ${z.offen === 1 ? "Eintrag" : "Einträge"} noch nicht hochgeladen · ` : "") + e.message);
  }
}
function anzeigen() { $h("h-zeigen").hidden = true; beruehrt = false; if (typeof neuLaden === "function") neuLaden(); }
function hinweisZeigen(liste) {
  const t = liste.map((h) => h.art === "woche"
    ? `Die Woche ab ${h.montag} war auf beiden Geräten angelegt. Beide Pläne stehen jetzt zusammen in einer Woche; lösche im Planer, was doppelt ist.`
    : `${h.id} wurde auf beiden Geräten geändert. Es gilt die spätere Fassung ganz; die frühere bleibt gespeichert. Sieh sie kurz durch.`);
  $h("h-hinweis").textContent = t.join(" "); $h("h-hinweis").hidden = false;
}

const DIALOG = `<form>
  <h2>Abgleich einrichten</h2>
  <p>Damit stehen deine Einträge auf allen deinen Geräten. Nötig ist ein <b>privates</b> Archiv bei GitHub.</p>
  <label>Archiv (Kontoname/Archivname)<input name="repo" required autocapitalize="none" autocomplete="off" spellcheck="false"></label>
  <label>Zugangsschlüssel für dieses Gerät<input name="token" type="password" required autocomplete="off"></label>
  <label>Passwort (auf allen Geräten dasselbe, mindestens 12 Zeichen)<input name="passwort" type="password" required minlength="12" autocomplete="off"></label>
  <label>Passwort wiederholen<input name="nochmal" type="password" required autocomplete="off"></label>
  <label>Name dieses Geräts<input name="name" required maxlength="40" placeholder="z. B. Handy"></label>
  <details><summary>Warum?</summary>
    <p><b>Was siehst du?</b> Die Angaben, mit denen dieses Gerät dein Archiv öffnet. Das erste Gerät legt den Inhalt an, jedes weitere übernimmt ihn.</p>
    <p><b>Was solltest du wissen?</b> Deine Einträge werden auf dem Gerät verschlüsselt, bevor sie es verlassen. GitHub sieht nur, wann und wie viel du überträgst. Niemand kann ein vergessenes Passwort zurücksetzen. Zugangsschlüssel und Schlüssel zum Archiv bleiben auf dem Gerät gespeichert; davor schützt nur deine Bildschirmsperre.</p>
    <p><b>Was kannst du tun?</b> Bewahre das Passwort sicher auf, am besten in einem Passwort-Manager. Erstelle für jedes Gerät einen eigenen Zugangsschlüssel. Geht ein Gerät verloren, lösche bei GitHub nur dessen Schlüssel.</p>
  </details>
  <p id="h-meldung" role="alert"></p>
  <button type="submit">Verbinden</button> <button type="button" value="zu">Abbrechen</button></form>`;

function einrichtenZeigen() {
  const d = document.createElement("dialog"); d.id = "h-dialog"; d.innerHTML = DIALOG; document.body.append(d);
  const f = d.querySelector("form"), melden = (t) => { $h("h-meldung").textContent = t; }, knoepfe = f.querySelectorAll("button");
  f.querySelector("[value=zu]").onclick = () => d.close();
  d.onclose = () => d.remove();
  d.oncancel = (e) => { if (knoepfe[0].disabled) e.preventDefault(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const w = Object.fromEntries(new FormData(f));
    if (w.passwort !== w.nochmal) return melden("Die beiden Passwörter sind verschieden.");
    delete w.nochmal; knoepfe.forEach((b) => { b.disabled = true; }); melden("Verbindung wird geprüft …");
    try {
      let r = await kernAnfrage("einrichten", w);
      if (r.frage) {
        if (!confirm("Im Archiv liegen schon Einträge. Dieses Gerät übernimmt sie; was bisher nur auf diesem Gerät steht, wird dadurch ersetzt. Fortfahren?")) { melden(""); return; }
        melden("Einträge werden geholt …");
        r = await kernAnfrage("einrichten", { ...w, uebernehmen: true });
      }
      location.reload();
    } catch (x) { melden(x.message); } finally { knoepfe.forEach((b) => { b.disabled = false; }); }
  };
  d.showModal();
}

function leiste(dauer, dauerhaft, offline, z) {
  const l = document.createElement("footer"); l.id = "h-leiste";
  const t = document.createElement("div");
  t.textContent = `Start in ${dauer.toFixed(1).replace(".", ",")} s · ` + (z.an ? "Einträge verschlüsselt im Archiv" : "Einträge nur auf diesem Gerät") +
    (dauerhaft ? "" : " (der Browser kann sie bei Platzmangel löschen)") + (offline ? " · läuft auch ohne Internet" : " · Start braucht Internet") + (z.an ? "" : " · Beispielprofil: Richte zuerst den Abgleich ein, dann kommen deine eigenen Daten");
  const knopf = (text, tun) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = tun; l.append(b); return b; };
  const zeile = (id, rolle) => { const p = document.createElement("div"); p.id = id; p.setAttribute("role", rolle); l.append(p); return p; };
  l.append(t); zeile("h-abgleich", "status"); zeile("h-hinweis", "alert").hidden = true;
  if (z.an) {
    const b = knopf("Neue Einträge anzeigen", anzeigen); b.id = "h-zeigen"; b.hidden = true;
    knopf("Jetzt abgleichen", abgleichen);
  } else knopf("Abgleich einrichten", einrichtenZeigen);
  knopf("Neues Paket laden", async () => {
    if (!confirm("Programmpaket austauschen? Deine Einträge bleiben erhalten.")) return;
    await SPEICHER.paketLeeren(); location.reload();
  });
  knopf("Dieses Gerät zurücksetzen", async () => {
    const o = (await kernAnfrage("zustand", {})).offen;
    if (!confirm((z.an ? "Einträge und Zugang auf diesem Gerät löschen? Das Archiv bleibt unverändert."
      + (o ? ` ${o} noch nicht hochgeladene Einträge gehen verloren.` : "") : "Alle Einträge auf diesem Gerät löschen?") + " Das lässt sich nicht rückgängig machen.")) return;
    kern.terminate(); await SPEICHER.zuruecksetzen(); location.reload();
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
    const z = await kernAnfrage("zustand", {});
    an = z.an; leiste((performance.now() - beginn) / 1000, dauerhaft, offline, z);
    for (const art of ["pointerdown", "keydown"]) addEventListener(art, () => { beruehrt = true; }, { capture: true, passive: true });
    addEventListener("online", () => bald(500));
    document.addEventListener("visibilitychange", () => { if (document.hidden) { if (uhr) abgleichen(); } else bald(300); });
    abgleichen();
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
