// Kleiner Speicher auf dem Gerät (IndexedDB) für Programmpaket und eigene Dateien; von Hülle und Worker benutzt.
const SPEICHER = {
  db: null,
  oeffnen() {
    return (this.db ||= new Promise((ok, nein) => {
      const r = indexedDB.open("ernaehrung-probe", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("paket"); r.result.createObjectStore("dateien"); };
      r.onsuccess = () => ok(r.result); r.onerror = () => nein(r.error);
    }));
  },
  async tun(ablage, art, arbeit) {
    const db = await this.oeffnen();
    return new Promise((ok, nein) => {
      const t = db.transaction(ablage, art); const erg = arbeit(t.objectStore(ablage));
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
  // Alle Dateien einer Änderung in einer Transaktion: entweder alles gespeichert oder nichts
  dateienSetzen(liste) { return this.tun("dateien", "readwrite", (s) => { for (const [n, b] of liste) s.put(b, n); }); },
  leeren(ablage) { return this.tun(ablage, "readwrite", (s) => { s.clear(); }); },
};
globalThis.SPEICHER = SPEICHER;
