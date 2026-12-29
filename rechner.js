// Rechenkern im Browser: Python (Pyodide) mit der unveränderten app/server.py. Läuft als Worker im Hintergrund.
// Nach jeder Anfrage werden geänderte Dateien aus daten/ auf dem Gerät gespeichert, erst dann kommt die Antwort.
import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";
import "./speicher.js";
const SPEICHER = globalThis.SPEICHER;
const stand = (t) => postMessage({ stand: t });
let anfragen, geaendert, kette = Promise.resolve();

async function start({ paket }) {
  stand("Python wird geladen … (beim ersten Mal rund 13 MB)");
  const py = await loadPyodide();
  stand("Lebensmitteldaten werden gelesen …");
  py.FS.mkdirTree("/projekt");
  py.unpackArchive(paket, "zip", { extractDir: "/projekt" });
  for (const [name, inhalt] of await SPEICHER.dateien()) py.FS.writeFile("/projekt/daten/" + name, new Uint8Array(inhalt));
  py.runPython(`
import os, sys, json
if not os.path.exists("/projekt/app/server.py"): raise ValueError("Das Paket enthält das Programm nicht.")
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
`);
  anfragen = py.globals.get("_anfrage"); geaendert = py.globals.get("_geaendert");
  start.py = py;
  await sichern();
  const lies = (n) => py.FS.readFile("/projekt/app/web/" + n, { encoding: "utf8" });
  const html = lies("index.html");
  const skripte = [...html.matchAll(/<script src="\/static\/([\w.-]+)"/g)].map((m) => m[1]);
  return Object.fromEntries([["index.html", html], ["style.css", lies("style.css")], ["skripte", skripte],
    ...skripte.map((s) => [s, lies(s)])]);
}

async function sichern() {
  const namen = JSON.parse(geaendert()).map((n) => n).concat(sichern.rest || []);
  if (!namen.length) return;
  sichern.rest = namen;                       // bleibt vorgemerkt, falls das Speichern scheitert
  await SPEICHER.dateienSetzen([...new Set(namen)].map((n) => [n, start.py.FS.readFile("/projekt/daten/" + n)]));
  sichern.rest = [];
}

async function anfrage({ pfad, methode, inhalt }) {
  const [status, text] = JSON.parse(anfragen(methode, pfad, inhalt ?? undefined));
  await sichern();
  return { status, text };
}

self.onmessage = ({ data: d }) => {            // streng nacheinander, damit Speichern und Rechnen sich nicht überholen
  kette = kette.then(async () => {
    try { postMessage({ nr: d.nr, antwort: await (d.art === "start" ? start(d) : anfrage(d)) }); }
    catch (e) { postMessage({ nr: d.nr, fehler: String(e.message || e).trim().split("\n").pop() }); }
  });
};
