// Rechenkern im Browser: Python (Pyodide) mit der unveränderten app/server.py. Läuft als Worker im Hintergrund.
// Nach jeder Anfrage werden geänderte Dateien aus daten/ auf dem Gerät gespeichert, erst dann kommt die Antwort.
import { loadPyodide } from "./python/pyodide.mjs";
import "./speicher.js";
import { abgleichen, anlegen, beitreten, zugang } from "./archiv.js";
const SPEICHER = globalThis.SPEICHER;
const stand = (t) => postMessage({ stand: t });
let py, kette = Promise.resolve();
let a = null, buch = [];                        // Zugang zum Archiv (null = nicht eingerichtet), alle Einträge

async function start({ paket }) {
  stand("Python wird geladen … (beim ersten Mal rund 13 MB)");
  py = await loadPyodide();
  stand("Lebensmitteldaten werden gelesen …");
  py.FS.mkdirTree("/projekt");
  py.unpackArchive(paket, "zip", { extractDir: "/projekt" });
  for (const [name, inhalt] of await SPEICHER.dateien()) py.FS.writeFile("/projekt/daten/" + name, new Uint8Array(inhalt));
  py.runPython(`
import os, sys, json
if not os.path.exists("/projekt/app/server.py"): raise ValueError("Das Paket enthält das Programm nicht.")
if not os.path.exists("/projekt/app/rechner/abgleich.py"): raise ValueError("Dein Programmpaket ist zu alt. Bitte wähle unten das neue Paket aus; deine Einträge bleiben erhalten.")
sys.argv = ["server.py"]
sys.path[:0] = ["/projekt/app", "/projekt/pakete"]
_D = "/projekt/daten"
def _marken():
    return {n: (s.st_mtime_ns, s.st_size) for n in os.listdir(_D) if n.endswith(".csv") for s in [os.stat(f"{_D}/{n}")]}
_alt = _marken()
import server
_client = server.app.test_client()
def _anfrage(methode, pfad, inhalt):
    r = _client.open(pfad, method=methode, data=inhalt, content_type="application/json" if inhalt else None)
    return json.dumps([r.status_code, r.get_data(as_text=True)])
def _geaendert():
    global _alt
    neu = _marken(); namen = [n for n in neu if _alt.get(n) != neu[n]]; _alt = neu
    return json.dumps(namen)
from rechner import abgleich as _abgleich
_ab = None
def _verbinden(geraet, buch):
    global _ab
    _ab = _abgleich.Abgleich(_D, geraet, json.loads(buch))
def _trennen():
    global _ab
    _ab = None; _abgleich.csvio.GERAET = 0
def _festhalten():
    e = _ab.festhalten() if _ab else None
    return json.dumps(e) if e else ""
def _grundstand():
    return json.dumps(_ab.grundstand())
def _einarbeiten(fremde):
    return json.dumps(_ab.einarbeiten(json.loads(fremde)))
`);
  await sichern();
  a = await SPEICHER.zugang() || null;
  if (a) { buch = await SPEICHER.buch(); python("_verbinden", a.geraet, JSON.stringify(buch)); }
  const lies = (n) => py.FS.readFile("/projekt/app/web/" + n, { encoding: "utf8" });
  const html = lies("index.html");
  const skripte = [...html.matchAll(/<script src="\/static\/([\w.-]+)"/g)].map((m) => m[1]);
  return Object.fromEntries([["index.html", html], ["style.css", lies("style.css")], ["skripte", skripte],
    ...skripte.map((s) => [s, lies(s)])]);
}

const python = (name, ...w) => { const f = py.globals.get(name); try { return f(...w); } finally { f.destroy(); } };
const inhalte = (namen) => namen.map((n) => [n, py.FS.readFile("/projekt/daten/" + n)]);

// Geänderte Dateien und Einträge des Änderungsbuchs zusammen speichern; bleibt vorgemerkt, falls es scheitert
const rest = { namen: new Set(), buch: [] };
async function sichern(zugangNeu = null) {
  JSON.parse(python("_geaendert")).forEach((n) => rest.namen.add(n));
  if (!rest.namen.size && !rest.buch.length && !zugangNeu) return;
  await SPEICHER.setzen({ dateien: inhalte([...rest.namen]), buch: rest.buch, zugang: zugangNeu });
  rest.namen.clear(); rest.buch = [];
  if (zugangNeu) a = zugangNeu;
}

async function anfrage({ pfad, methode, inhalt }) {
  const [status, text] = JSON.parse(python("_anfrage", methode, pfad, inhalt ?? undefined));
  const e = python("_festhalten");
  if (e) { const x = JSON.parse(e); buch.push(x); rest.buch.push(x); }
  await sichern();
  return { status, text, geaendert: !!e };
}

// Erstes Gerät legt das Archiv an, jedes weitere übernimmt den Stand aus dem Archiv
async function einrichten({ repo, token, passwort, name, uebernehmen }) {
  if (a) throw new Error("Der Abgleich ist schon eingerichtet.");
  const z = await zugang({ repo, token, passwort });
  if (!z.neu && !uebernehmen) return { frage: true };
  // Ab jetzt gelten nur die Dateien auf dem Gerät, nicht mehr die Vorgaben aus dem Programmpaket: alle sichern
  py.FS.readdir("/projekt/daten").filter((n) => n.endsWith(".csv")).forEach((n) => rest.namen.add(n));
  try {
    if (z.neu) {
      python("_verbinden", 0, "[]");
      const grund = JSON.parse(python("_grundstand"));
      const neu = await anlegen(z, grund, name);
      buch = [grund]; rest.buch = [grund];
      await sichern(neu);
    } else {
      const b = await beitreten(z, name);
      python("_verbinden", b.a.geraet, "[]"); python("_einarbeiten", JSON.stringify(b.buch));
      buch = b.buch; rest.buch = [...b.buch];
      await sichern(b.a);
    }
  } catch (e) { if (!a) { python("_trennen"); buch = []; rest.buch = []; } throw e; }
  return { neu: z.neu, geraet: a.geraet };
}

// Netzverkehr läuft neben den Eingaben; nur Einbauen und Speichern reihen sich in die Kette ein
let laeuft = null;
function abgleich() {
  return (laeuft ||= (async () => {
    if (!a) return { aus: true };
    let hinweise = [];
    const neu = await abgleichen({ ...a }, {
      buch: () => buch,
      aufnehmen: (fremde, gesehen) => reihen(async () => {
        const r = JSON.parse(python("_einarbeiten", JSON.stringify(fremde)));
        buch.push(...fremde); rest.buch.push(...fremde); hinweise = r.hinweise;
        await sichern({ ...a, gesehen });
      }),
      merken: (eigene) => reihen(() => sichern({ ...a, eigene })),
    });
    return { neu, hinweise };
  })().finally(() => { laeuft = null; }));
}
const offeneEintraege = () => a ? buch.filter((e) => e.geraet === a.geraet && !Object.values(a.eigene).some((x) => x.bis >= e.nr && e.nr) && e.nr).length : 0;
const zustand = () => ({ an: !!a, repo: a?.repo, geraet: a?.geraet, offen: offeneEintraege() });

function reihen(arbeit) {                       // streng nacheinander, damit Speichern und Rechnen sich nicht überholen
  const p = kette.then(arbeit); kette = p.catch(() => {}); return p;
}
const ARTEN = { start, anfrage, einrichten, zustand };
self.onmessage = async ({ data: d }) => {
  try { postMessage({ nr: d.nr, antwort: await (d.art === "abgleich" ? abgleich() : reihen(() => ARTEN[d.art](d))) }); }
  catch (e) { postMessage({ nr: d.nr, status: e.status || 0, fehler: String(e.message || e).trim().split("\n").pop().replace(/^[\w.]+(Error|fehler): /, "") }); }
};
