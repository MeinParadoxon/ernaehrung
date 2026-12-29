// Offline-Teil: legt Hülle und Python einmal auf dem Gerät ab und liefert sie danach von dort (auch ohne Netz).
const STAND = "ernaehrung-776c2ceb930c";          // setzt skripte/handy_paket.py: neuer Stand = neue Ablage
const HUELLE = ["./", "huelle.css", "huelle.js", "speicher.js", "rechner.js", "manifest.webmanifest", "symbol-192.png", "symbol-512.png"];
const PY = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const PYTHON = "pyodide-314.0.8";              // eigene Ablage, damit ein neuer Hüllen-Stand Python nicht neu lädt
const SUMMEN = {                               // SHA-256; der Browser lehnt jede abweichende Datei ab
  "pyodide.mjs": "G7jMFPlAWqp81OAMEu3QqFOd6cwCZhjW7lqWY/Nn3HA=",
  "pyodide.asm.mjs": "IlFLi+aYDiigLIsdY4fOjf5mb8Tt+NVHz/Xc4p/02XI=",
  "pyodide.asm.wasm": "4U1JzsqbSg4nTqkY86iY3i04gLblVzps/hoiZ+zHAyk=",
  "python_stdlib.zip": "K9M5ShRb+75bvJ2darkTaru5hsb+9sFCs6KWIieqXCg=",
  "pyodide-lock.json": "XcL8EZEIvBSMdFfchudnW1yH4cr9QgucNMHq73s2wBA=",
};

async function python(name) {
  const ablage = await caches.open(PYTHON), da = await ablage.match(PY + name);
  if (da) return da;
  const r = await fetch(PY + name, { mode: "cors", credentials: "omit", integrity: "sha256-" + SUMMEN[name] });
  if (r.ok) await ablage.put(PY + name, r.clone());
  return r;
}

self.addEventListener("install", (e) => e.waitUntil((async () => {
  await (await caches.open(STAND)).addAll(HUELLE.map((u) => new Request(u, { cache: "reload" })));
  await self.skipWaiting();
})()));

self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys())         // nur eigene ältere Ablagen
    if ((k.startsWith("ernaehrung-") && k !== STAND) || (k.startsWith("pyodide-") && k !== PYTHON)) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const u = e.request.url;
  if (e.request.method !== "GET") return;
  if (u.startsWith(PY) && SUMMEN[u.slice(PY.length)]) return e.respondWith(python(u.slice(PY.length)));
  if (u.startsWith(self.registration.scope))
    e.respondWith(caches.open(STAND).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
