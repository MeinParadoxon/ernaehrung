// Verschlüsseltes Archiv für den Abgleich (Schritt 8b; docs/21_Phase_8_Handy_App.md, Abschnitt 5).
// Liegt in einem privaten GitHub-Repository. Jedes Gerät schreibt nur in seinen eigenen Ordner buch/<Gerät>/.
//   kopf.json                 offen: Salz und Rechenaufwand; dazu eine verschlüsselte Probe für das Passwort
//   geraete/<Gerät>.bin       belegt die Gerätenummer (Name verschlüsselt)
//   buch/<Gerät>/<Block>.bin  Einträge des Änderungsbuchs, je Block 100; Block „grund“ = Grundstand
const API = "https://api.github.com";
const RUNDEN = 600000;                         // PBKDF2-HMAC-SHA256, Empfehlung OWASP (geprüft 29.12.2026)
const JE_BLOCK = 100;
export const PASSWORT_MIN = 12;
const text = (s) => new TextEncoder().encode(s);
const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const vonB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const strom = async (b, art) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(art)).arrayBuffer());

export class Archivfehler extends Error {
  constructor(m, status = 0) { super(m); this.status = status; }
}

// ---------------------------------------------------------------- Verschlüsseln
async function schluessel(passwort, salz, runden) {
  const roh = await crypto.subtle.importKey("raw", text(passwort.normalize("NFKC").trim()), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salz, iterations: runden }, roh,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);      // false: Schlüssel lässt sich nicht auslesen
}
// Der Pfad ist mitgesichert (additionalData): Eine Datei lässt sich nicht unbemerkt an eine andere Stelle legen.
async function zu(key, pfad, wert) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const g = await strom(text(JSON.stringify(wert)), new CompressionStream("gzip"));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text(pfad) }, key, g));
  const aus = new Uint8Array(12 + c.length); aus.set(iv); aus.set(c, 12); return aus;
}
async function auf(key, pfad, b) {
  let g;
  try { g = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12), additionalData: text(pfad) }, key, b.subarray(12)); }
  catch { throw new Archivfehler(`Die Datei ${pfad} im Archiv ist beschädigt oder mit einem anderen Passwort verschlüsselt.`); }
  return JSON.parse(new TextDecoder().decode(await strom(g, new DecompressionStream("gzip"))));
}

// ---------------------------------------------------------------- GitHub
async function github(z, pfad, opt = {}) {
  let r;
  try {
    r = await fetch(`${API}/repos/${z.repo}${pfad}`, { method: opt.methode || "GET", cache: "no-store", credentials: "omit",
      headers: { Authorization: "Bearer " + z.token, "X-GitHub-Api-Version": "2022-11-28",
        Accept: opt.roh ? "application/vnd.github.raw+json" : "application/vnd.github+json" },
      body: opt.inhalt && JSON.stringify(opt.inhalt) });
  } catch { throw new Archivfehler("Kein Netz. Deine Einträge sind auf dem Gerät gespeichert und werden nachgeholt.", -1); }
  if (r.ok) return opt.roh ? new Uint8Array(await r.arrayBuffer()) : r.json();
  const m = { 401: "GitHub lehnt den Zugangsschlüssel ab. Er ist falsch, abgelaufen oder gesperrt.",
    403: "GitHub erlaubt den Zugriff gerade nicht. Fehlt dem Zugangsschlüssel das Recht „Contents: Read and write“?",
    404: "Archiv nicht gefunden. Stimmt der Name, und gilt der Zugangsschlüssel für dieses Archiv?",
    429: "GitHub bittet um eine Pause. Der Abgleich wird später nachgeholt." }[r.status];
  throw new Archivfehler(m || `GitHub antwortet mit Fehler ${r.status}.`, r.status);
}
// Alle Dateien des Archivs: Pfad -> Prüfsumme des Inhalts
async function verzeichnis(z) {
  const repo = await github(z, "");
  if (repo.private !== true) throw new Archivfehler("Dieses Archiv ist öffentlich. Bitte stelle es bei GitHub auf „Private“ um; vorher wird nichts übertragen.");
  let t;
  try { t = await github(z, `/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`); }
  catch (e) { if (e.status === 409) return new Map(); throw e; }           // 409: noch leer
  if (t.truncated) throw new Archivfehler("Das Archiv ist zu groß für den Abgleich.");
  return new Map(t.tree.filter((x) => x.type === "blob").map((x) => [x.path, x.sha]));
}
const holen = (z, sha) => github(z, "/git/blobs/" + sha, { roh: true });
const legen = async (z, pfad, b, sha) => (await github(z, "/contents/" + pfad,
  { methode: "PUT", inhalt: { message: "Abgleich", content: b64(b), ...(sha ? { sha } : {}) } })).content.sha;

// ---------------------------------------------------------------- Bücher
const blockVon = (e) => `buch/${e.geraet}/${e.nr ? String(Math.floor(e.nr / JE_BLOCK)).padStart(5, "0") : "grund"}.bin`;
const geraetVon = (pfad) => { const m = /^buch\/(\d+)\/(grund|\d{5})\.bin$/.exec(pfad); return m ? +m[1] : null; };

async function buecherHolen(z, pfade, baum) {
  const aus = [], rest = [...pfade];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let p; (p = rest.shift());) {
      const l = await auf(z.key, p, await holen(z, baum.get(p)));
      if (l.some((e) => blockVon(e) !== p)) throw new Archivfehler(`Die Datei ${p} im Archiv passt nicht zu ihrem Platz.`);
      aus.push(...l);
    }
  }));
  return aus;
}
function lueckenlos(buch) {                     // je Gerät 1, 2, 3 … ohne fehlende Nummer
  const je = new Map();
  for (const e of buch) if (e.nr) je.set(e.geraet, (je.get(e.geraet) || new Set()).add(e.nr));
  for (const [g, n] of je) if (Math.max(...n) !== n.size) throw new Archivfehler(`Im Archiv fehlen Einträge von Gerät ${g}. Es wurde nichts übernommen.`);
}

export async function zugang({ repo, token, passwort }) {
  const r = repo.trim().replace(/^https:\/\/github\.com\//, "").replace(/(\.git)?\/?$/, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Archivfehler("Archiv bitte so angeben: Kontoname/Archivname.");
  const z = { repo: r, token: token.trim() };
  const baum = await verzeichnis(z);
  if (!baum.has("kopf.json")) return { z, baum, neu: true, passwort };
  const k = JSON.parse(new TextDecoder().decode(await holen(z, baum.get("kopf.json"))));
  if (k.format !== 1 || !(k.runden >= RUNDEN)) throw new Archivfehler("Das Archiv hat ein unbekanntes Format. Bitte neues Paket laden.");
  z.key = await schluessel(passwort, vonB64(k.salz), k.runden);
  try { await auf(z.key, "kopf.json", vonB64(k.probe)); } catch { throw new Archivfehler("Das Passwort stimmt nicht."); }
  return { z, baum, neu: false };
}

// Neues Archiv: erst der Grundstand, zuletzt kopf.json. Bricht es vorher ab, gilt das Archiv weiter als leer.
export async function anlegen({ z, baum, passwort }, grund, name) {
  if (passwort.normalize("NFKC").trim().length < PASSWORT_MIN) throw new Archivfehler(`Das Passwort braucht mindestens ${PASSWORT_MIN} Zeichen.`);
  const salz = crypto.getRandomValues(new Uint8Array(16));
  z.key = await schluessel(passwort, salz, RUNDEN);
  const p = blockVon(grund), sha = await legen(z, p, await zu(z.key, p, [grund]), baum.get(p));
  await legen(z, "geraete/0.bin", await zu(z.key, "geraete/0.bin", { name }), baum.get("geraete/0.bin"));
  const kopf = { format: 1, salz: b64(salz), runden: RUNDEN, probe: b64(await zu(z.key, "kopf.json", "ok")) };
  await legen(z, "kopf.json", text(JSON.stringify(kopf)));
  return { ...z, geraet: 0, eigene: { [p]: { sha, bis: 0 } }, gesehen: {} };
}

// Weiteres Gerät: freie Nummer belegen (GitHub legt eine vorhandene Datei ohne Prüfsumme nicht neu an), alles holen.
export async function beitreten({ z, baum }, name) {
  const pfade = [...baum.keys()].filter((p) => geraetVon(p) !== null);
  const buch = await buecherHolen(z, pfade, baum);
  if (!buch.some((e) => e.geraet === 0 && e.nr === 0)) throw new Archivfehler("Im Archiv fehlt der Grundstand.");
  lueckenlos(buch);
  let g = 1 + Math.max(0, ...[...baum.keys()].map((p) => +(/^geraete\/(\d+)\.bin$/.exec(p)?.[1] ?? geraetVon(p) ?? 0)));
  for (let i = 0; ; i++, g++) {
    const p = `geraete/${g}.bin`;
    try { await legen(z, p, await zu(z.key, p, { name })); break; }
    catch (e) { if (![409, 422].includes(e.status) || i > 5) throw e; }
  }
  return { a: { ...z, geraet: g, eigene: {}, gesehen: Object.fromEntries(pfade.map((p) => [p, baum.get(p)])) }, buch };
}

// Ein Abgleich. haken.buch() -> alle Einträge auf dem Gerät; haken.aufnehmen(fremde, gesehen) baut ein und speichert;
// haken.merken(eigene) speichert, was hochgeladen ist.
export async function abgleichen(a, haken) {
  const baum = await verzeichnis(a);
  if (!baum.has("kopf.json")) throw new Archivfehler("Das Archiv ist leer. Es wurde nichts verändert.");
  let fehler = null, neu = 0;
  try {
    const pfade = [...baum.keys()].filter((p) => ![null, a.geraet].includes(geraetVon(p)) && a.gesehen[p] !== baum.get(p));
    if (pfade.length) {
      const da = new Set(haken.buch().map((e) => e.geraet + "-" + e.nr));
      const fremde = (await buecherHolen(a, pfade, baum)).filter((e) => !da.has(e.geraet + "-" + e.nr));
      lueckenlos([...haken.buch(), ...fremde]);
      await haken.aufnehmen(fremde, { ...a.gesehen, ...Object.fromEntries(pfade.map((p) => [p, baum.get(p)])) });
      neu = fremde.length;
    }
  } catch (e) { fehler = e; }                   // Eigenes trotzdem hochladen
  const bloecke = new Map();
  for (const e of haken.buch()) if (e.geraet === a.geraet) bloecke.set(blockVon(e), [...(bloecke.get(blockVon(e)) || []), e]);
  for (const [p, l] of [...bloecke].sort()) {
    const bis = Math.max(...l.map((e) => e.nr)), alt = a.eigene[p];
    if (alt && alt.bis >= bis && baum.get(p) === alt.sha) continue;
    if (baum.has(p) && baum.get(p) !== alt?.sha) {      // Antwort beim letzten Mal verloren? Oder Nummer doppelt benutzt?
      const mein = new Map(l.map((e) => [e.nr, JSON.stringify(e)]));
      if ((await buecherHolen(a, [p], baum)).some((e) => mein.get(e.nr) !== JSON.stringify(e)))
        throw new Archivfehler("Im Archiv stehen unter der Nummer dieses Geräts andere Einträge. Es wurde nichts überschrieben. Bitte dieses Gerät zurücksetzen und neu verbinden.");
    }
    for (let i = 0; ; i++) {
      try { await haken.merken({ ...a.eigene, [p]: { sha: await legen(a, p, await zu(a.key, p, l), baum.get(p)), bis } }); break; }
      catch (e) {                                       // 409: ein anderes Gerät schreibt im selben Moment
        if (e.status !== 409 || i > 3) throw e;
        await new Promise((ok) => setTimeout(ok, 400 * (i + 1) + Math.random() * 400));
      }
    }
  }
  if (fehler) throw fehler;
  return neu;
}
