// Kleiner Speicher auf dem Gerät (IndexedDB) für Programmpaket und eigene Dateien; von Hülle und Worker benutzt.
const SPEICHER = {
  db: null,
  oeffnen() {
    return (this.db ||= new Promise((ok, nein) => {
      const r = indexedDB.open("ernaehrung-probe", 2);
      r.onupgradeneeded = () => {
        for (const n of ["paket", "dateien", "buch", "abgleich"]) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n);
      };
      r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); this.db = null; }; ok(r.result); }; r.onerror = () => nein(r.error);
    }));
  },
  async tun(ablage, art, arbeit) {
    const db = await this.oeffnen();
    return new Promise((ok, nein) => {
      const t = db.transaction(ablage, art); const erg = arbeit(Array.isArray(ablage) ? t : t.objectStore(ablage));
      t.oncomplete = () => ok(erg && "result" in erg ? erg.result : undefined);
      t.onerror = t.onabort = () => nein(t.error || new Error("Speichern auf dem Gerät fehlgeschlagen"));
    });
  },
  paket() { return this.tun("paket", "readonly", (s) => s.get("zip")); },
  paketSetzen(b) { return this.tun("paket", "readwrite", (s) => { s.put(b, "zip"); }); },
  async dateien() {
    const [namen, inhalte] = await Promise.all([this.tun("dateien", "readonly", (s) => s.getAllKeys()),
      this.tun("dateien", "readonly", (s) => s.getAll())]);
    return namen.map((n, i) => [n, inhalte[i]]);
  },
  buch() { return this.tun("buch", "readonly", (s) => s.getAll()); },
  zugang() { return this.tun("abgleich", "readonly", (s) => s.get("zugang")); },
  // Dateien, Einträge im Änderungsbuch und Stand des Abgleichs in einer Transaktion: alles gespeichert oder nichts
  setzen({ dateien = [], buch = [], zugang = null }) {
    return this.tun(["dateien", "buch", "abgleich"], "readwrite", (t) => {
      for (const [n, b] of dateien) t.objectStore("dateien").put(b, n);
      for (const e of buch) t.objectStore("buch").put(e, e.geraet + "-" + e.nr);
      if (zugang) t.objectStore("abgleich").put(zugang, "zugang");
    });
  },
  paketLeeren() { return this.tun("paket", "readwrite", (s) => { s.clear(); }); },
  zuruecksetzen() {                             // eigene Dateien, Änderungsbuch und Zugang; das Archiv bleibt
    return this.tun(["dateien", "buch", "abgleich"], "readwrite", (t) => { for (const n of ["dateien", "buch", "abgleich"]) t.objectStore(n).clear(); });
  },
};
globalThis.SPEICHER = SPEICHER;
