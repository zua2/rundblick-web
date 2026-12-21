"use strict";
// Rundblick – Web-Version (Test für iPhone und andere Browser).
// Die Berechnungen entsprechen der Android-App (Kotlin), damit beide gleich funktionieren.

// ---------------------------------------------------------------------------
// Einstellungen (pro Gerät im Browser gespeichert)
// ---------------------------------------------------------------------------
const TYPEN = {
  GIPFEL: "⛰️", ORT: "🏘️", BURG: "🏰", SEE: "💧", AUSSICHT: "👁️", SEHENSWUERDIGKEIT: "🏛️"
};
const ALLE_TYPEN = Object.keys(TYPEN);
const STANDARD = { radiusKm: 30, maxLabels: 10, korrektur: 0, kategorien: ALLE_TYPEN };

function einstLaden() {
  try { return { ...STANDARD, ...JSON.parse(localStorage.getItem("rundblick") || "{}") }; }
  catch { return { ...STANDARD }; }
}
function einstSpeichern() {
  try { localStorage.setItem("rundblick", JSON.stringify(einst)); } catch { /* privat-Modus */ }
}
let einst = einstLaden();

// ---------------------------------------------------------------------------
// Zustand
// ---------------------------------------------------------------------------
const DEMO = new URLSearchParams(location.search).has("demo");
const DEKLINATION = 3;          // Abweichung magnetisch/geografisch Nord in der Schweiz (ca.)
const KAMERA_HALB_TAN_KURZ = 0.52; // Kamera-Bildwinkel (Hochformat, quer), ca. 55°
const KAMERA_HALB_TAN_LANG = 0.69; // Kamera-Bildwinkel (Hochformat, hoch), ca. 69°
const FOKUS_GRAD = 4, FOKUS_HALTEN_GRAD = 7;
// Ein Dorf näher als das ist vermutlich das, in dem man steht -> kein Label
const NAHES_DORF_KM = 0.25;

let alleOrte = null;            // alle Orte aus pois.tsv
let pois = [];                  // Orte im Umkreis
let lat = null, lon = null;
let rohRichtung = null;         // Kompass inkl. Deklination, ohne Nutzer-Korrektur
let sinAvg = 0, cosAvg = 0, kompassInit = false;
let fokus = null;
let ladenFuer = null;           // Position, für die pois zuletzt berechnet wurden
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// Geometrie (wie MainActivity.kt)
// ---------------------------------------------------------------------------
const RAD = Math.PI / 180;
function richtungZu(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
function distanzKm(lat1, lon1, lat2, lon2) {
  const dp = (lat2 - lat1) * RAD, dl = (lon2 - lon1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dl / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}
const kurzRichtung = (g) => t("richtungen_kurz")[Math.floor((g + 22.5) / 45) % 8];
const langRichtung = (g) => t("richtungen_lang")[Math.floor((g + 22.5) / 45) % 8];
const zahl = (x, n = 1) => x.toLocaleString(SPRACHE === "en" ? "en" : SPRACHE + "-CH",
  { minimumFractionDigits: n, maximumFractionDigits: n });
const km = (d) => d < 1 ? `${Math.floor(d * 100) * 10} m` : `${zahl(d)} km`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const imDatengebiet = (la, lo) => la >= 45.6 && la <= 48.0 && lo >= 5.6 && lo <= 10.8;

// ---------------------------------------------------------------------------
// Ortsdaten (wie PoiRepository.kt)
// ---------------------------------------------------------------------------
const NAMENS_SPALTE = { de: 8, fr: 9, it: 10, en: 11 };

function rang(typ, untertyp, name, hoehe) {
  switch (typ) {
    case "ORT": return untertyp === "city" ? 100 : untertyp === "town" ? 80 : 55;
    case "GIPFEL": return 35 + Math.min(Math.floor((hoehe || 0) / 50), 65);
    case "SEE": return 60;
    case "BURG": return /^ehem/i.test(name) ? 15 : untertyp === "castle" ? 55 : 45;
    case "AUSSICHT": return 30;
    default: return ["church", "chapel", "memorial", "wayside_shrine"].includes(untertyp) ? 35 : 50;
  }
}

async function orteLaden() {
  if (alleOrte) return alleOrte;
  const text = await (await fetch("pois.tsv?v=3")).text();
  const spalte = NAMENS_SPALTE[SPRACHE];
  alleOrte = [];
  for (const zeile of text.split("\n")) {
    if (!zeile || zeile[0] === "#") continue;
    const c = zeile.split("\t");
    if (c.length < 6 || !TYPEN[c[0]]) continue;
    const la = parseFloat(c[3]), lo = parseFloat(c[4]);
    if (isNaN(la) || isNaN(lo)) continue;
    const hoehe = parseInt(c[5]) || null;
    alleOrte.push({
      typ: c[0], untertyp: c[1], nameOriginal: c[2],
      name: (spalte && c[spalte] && c[spalte].trim()) || c[2],
      lat: la, lon: lo, hoehe,
      rang: rang(c[0], c[1], c[2], hoehe),
      wikipedia: c[6] || null, wikidata: (c[7] || "").trim() || null
    });
  }
  return alleOrte;
}

const FUELL = new Set(["ruine", "burgruine", "burg", "schloss", "ehem.", "aussichtspunkt", "aussicht"]);
const normalisieren = (n) => n.toLowerCase().split(/[ -]/).filter((w) => w && !FUELL.has(w))
  .join("").replace(/fluh/g, "flue").replace(/[^\p{L}]/gu, "");
const TYP_REIHENFOLGE = ["GIPFEL", "ORT", "BURG", "SEE", "AUSSICHT", "SEHENSWUERDIGKEIT"];

function zusammenfassen(liste) {
  const res = [], nachName = new Map();
  liste.slice().sort((a, b) => TYP_REIHENFOLGE.indexOf(a.typ) - TYP_REIHENFOLGE.indexOf(b.typ) || b.rang - a.rang)
    .forEach((p) => {
      const key = normalisieren(p.nameOriginal);
      const kand = nachName.get(key) || [];
      const i = key.length < 3 ? undefined :
        kand.find((j) => distanzKm(p.lat, p.lon, res[j].lat, res[j].lon) < 1);
      if (i === undefined) { res.push({ ...p }); kand.push(res.length - 1); nachName.set(key, kand); }
      else {
        const v = res[i];
        v.hoehe = v.hoehe ?? p.hoehe; v.rang = Math.max(v.rang, p.rang);
        v.wikipedia = v.wikipedia ?? p.wikipedia; v.wikidata = v.wikidata ?? p.wikidata;
      }
    });
  return res;
}

async function orteImUmkreis() {
  $("statusDaten").textContent = t("lade_orte");
  const [alle, modell] = await Promise.all([orteLaden(), hoehenmodellLaden()]);
  const r = einst.radiusKm, dLat = r / 111, dLon = r / (111 * Math.cos(lat * RAD));
  const nah = alle.filter((p) => Math.abs(p.lat - lat) <= dLat && Math.abs(p.lon - lon) <= dLon &&
    distanzKm(lat, lon, p.lat, p.lon) <= r);
  pois = zusammenfassen(nah);

  // Sichtprüfung mit dem Höhenmodell: Was liegt hinter einem Hügel?
  const gelaende = modell ? hoehe(lat, lon) : null;
  let verdeckt = 0;
  for (const p of pois) {
    const fehlt = gelaende == null ? 0 : verdeckung(lat, lon, gelaende + AUGENHOEHE_M, p);
    p.sichtbar = fehlt <= KNAPP_M;
    p.knapp = fehlt > 0 && fehlt <= KNAPP_M;
    if (!p.sichtbar) verdeckt++;
  }
  ladenFuer = { lat, lon, r };
  $("statusDaten").textContent = !pois.length ? t("keine_orte")
    : verdeckt ? t("orte_umkreis_verdeckt", pois.length, r, verdeckt) : t("orte_umkreis", pois.length, r);
  const ort = naechsterOrt(lat, lon, 5);
  ortsName = ort ? ort.name : null;
  ortsZeileAktualisieren();
}

// ---------------------------------------------------------------------------
// Höhenmodell und Sichtprüfung (wie Hoehenmodell.kt)
// swissALTIregio © swisstopo, 200-m-Raster, erzeugt mit scripts/DemExport.java
// ---------------------------------------------------------------------------
const AUGENHOEHE_M = 2, NAHBEREICH_M = 300, TOLERANZ_M = 10, SCHRITT_M = 100;
const ERDRADIUS_M = 6371000, REFRAKTION = 0.13;
let dem = null;   // null = noch nicht geladen, false = nicht verfügbar

async function hoehenmodellLaden() {
  if (dem !== null) return dem;
  try {
    let buf = await (await fetch("dem.bin.gz?v=3")).arrayBuffer();
    const b = new Uint8Array(buf);
    if (b[0] === 0x1f && b[1] === 0x8b) {          // noch gepackt -> im Browser entpacken
      if (typeof DecompressionStream === "undefined") return (dem = false);
      buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    }
    const dv = new DataView(buf);
    const zeilen = dv.getInt32(24, true), spalten = dv.getInt32(28, true);
    dem = { sued: dv.getFloat32(8, true), west: dv.getFloat32(12, true), nord: dv.getFloat32(16, true),
      ost: dv.getFloat32(20, true), zeilen, spalten, werte: new Int16Array(buf, 32, zeilen * spalten) };
  } catch { dem = false; }
  return dem;
}

/** Geländehöhe (bilinear) oder null ausserhalb des Modells */
function hoehe(la, lo) {
  if (!dem) return null;
  const y = (dem.nord - la) / (dem.nord - dem.sued) * dem.zeilen - 0.5;
  const x = (lo - dem.west) / (dem.ost - dem.west) * dem.spalten - 0.5;
  if (y < 0 || x < 0 || y > dem.zeilen - 1 || x > dem.spalten - 1) return null;
  const y0 = Math.floor(y), x0 = Math.floor(x), y1 = Math.min(y0 + 1, dem.zeilen - 1), x1 = Math.min(x0 + 1, dem.spalten - 1);
  const w = dem.werte, s = dem.spalten;
  const a = w[y0 * s + x0], b = w[y0 * s + x1], c = w[y1 * s + x0], e = w[y1 * s + x1];
  if (a === -32768 || b === -32768 || c === -32768 || e === -32768) return null;
  const fy = y - y0, fx = x - x0;
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
}

const kruemmung = (d) => d * d * (1 - REFRAKTION) / (2 * ERDRADIUS_M);

/** Ein Dorf ist eine Fläche: zusätzlich Punkte in diesem Abstand um den Ortspunkt prüfen */
const DORF_RADIUS_M = 300, DORF_PUNKTE = 8;

/**
 * Bis zu so viel fehlender Höhe gilt ein Ort als "knapp verdeckt": Das 200-m-Gitter ist
 * bei nahen Hügeln ungenau, die eigene Augenhöhe (Stockwerk, GPS) auch -> blasses Label.
 */
const KNAPP_M = 30;

/**
 * Wie viel höher müsste mein Auge sein, um den Ort zu sehen?
 * 0 = sichtbar, bis KNAPP_M = knapp verdeckt, Infinity = klar verdeckt.
 */
function verdeckung(la, lo, auge, p) {
  const g = hoehe(p.lat, p.lon);
  if (p.typ === "GIPFEL" || p.typ === "AUSSICHT") {
    const ziel = Math.max(p.hoehe ?? -Infinity, g ?? -Infinity);
    return isFinite(ziel) ? fehlendeHoehe(la, lo, auge, p.lat, p.lon, ziel) : 0;
  }
  if (p.typ === "SEE") return g == null ? 0 : fehlendeHoehe(la, lo, auge, p.lat, p.lon, g + 2);

  // Dörfer, Burgen, Kirchen: Dächer und Türme ragen über den Boden
  const basis = g ?? p.hoehe;
  if (basis == null) return 0;
  let beste = fehlendeHoehe(la, lo, auge, p.lat, p.lon, basis + 15);
  if (beste === 0 || p.typ !== "ORT") return beste;

  // Der Ortspunkt liegt oft unten im Dorfkern – sichtbar sind vielleicht die Häuser am Hang
  const dLat = DORF_RADIUS_M / 111320, dLon = DORF_RADIUS_M / (111320 * Math.cos(p.lat * RAD));
  for (let i = 0; i < DORF_PUNKTE; i++) {
    const a = i * 2 * Math.PI / DORF_PUNKTE;
    const pla = p.lat + Math.sin(a) * dLat, plo = p.lon + Math.cos(a) * dLon;
    const h = hoehe(pla, plo);
    if (h == null) continue;
    beste = Math.min(beste, fehlendeHoehe(la, lo, auge, pla, plo, h + 10));
    if (beste === 0) return 0;
  }
  return beste;
}

/** Wie viel müsste das Auge angehoben werden, damit kein Gelände über die Sichtlinie ragt? */
function fehlendeHoehe(la, lo, auge, zLat, zLon, ziel) {
  const D = distanzKm(la, lo, zLat, zLon) * 1000;
  if (D <= NAHBEREICH_M * 2) return 0;
  const steigung = (ziel - kruemmung(D) - auge) / D;
  const n = Math.ceil(D / SCHRITT_M);
  let fehlt = 0;
  for (let i = 1; i < n; i++) {
    const d = i * D / n;
    if (d < NAHBEREICH_M) continue;
    const f = d / D, h = hoehe(la + (zLat - la) * f, lo + (zLon - lo) * f);
    if (h == null) continue;
    const ueber = (h - kruemmung(d) - auge) - steigung * d - TOLERANZ_M;
    if (ueber > 0) {
      // Hebt man das Auge um x, steigt die Sichtlinie an dieser Stelle um x * (1 - f)
      fehlt = Math.max(fehlt, ueber / (1 - f));
      if (fehlt > KNAPP_M) return Infinity;
    }
  }
  return fehlt;
}

function naechsterOrt(la, lo, maxKm, bedingung = () => true) {
  let best = null, bestD = maxKm;
  for (const p of pois) {
    if (p.typ !== "ORT" || !bedingung(p)) continue;
    const d = distanzKm(la, lo, p.lat, p.lon);
    if (d < bestD) { best = p; bestD = d; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Sensoren: Kamera, Standort, Kompass
// ---------------------------------------------------------------------------
async function starten() {
  // iOS verlangt die Erlaubnis für Bewegungssensoren direkt nach einem Tipp
  try {
    if (typeof DeviceOrientationEvent !== "undefined" &&
        typeof DeviceOrientationEvent.requestPermission === "function") {
      await DeviceOrientationEvent.requestPermission();
    }
  } catch { /* abgelehnt -> Hinweis erscheint später */ }

  $("start").classList.add("versteckt");
  $("kamera").classList.remove("versteckt");
  $("statusOrt").textContent = "📍 " + t("standort_suche");

  if (DEMO) { demoStarten(); }
  else {
    kameraStarten();
    standortStarten();
    kompassStarten();
  }
  requestAnimationFrame(zeichnen);
}

async function kameraStarten() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } },
      audio: false
    });
    $("video").srcObject = stream;
  } catch (e) {
    warnung(t("berechtigung_fehlt"));
  }
}

let gpsGenauigkeit = null, ortsName = null;
function ortsZeileAktualisieren() {
  $("statusOrt").textContent = "📍 " + (ortsName || t("standort_suche")) +
    (gpsGenauigkeit ? `  ·  GPS ±${Math.round(gpsGenauigkeit)} m` : "");
}

function standortStarten() {
  if (!navigator.geolocation) { warnung(t("berechtigung_fehlt")); return; }
  navigator.geolocation.watchPosition((pos) => {
    lat = pos.coords.latitude; lon = pos.coords.longitude;
    gpsGenauigkeit = pos.coords.accuracy;
    ortsZeileAktualisieren();
    // Orte und Sichtprüfung neu berechnen, wenn man sich mehr als 150 m bewegt hat
    if (!ladenFuer || distanzKm(lat, lon, ladenFuer.lat, ladenFuer.lon) > 0.15) orteImUmkreis();
  }, () => warnung(t("berechtigung_fehlt")), { enableHighAccuracy: true, maximumAge: 10000 });
}

function kompassStarten() {
  let bekommen = false;
  const verarbeiten = (richtung) => {
    bekommen = true;
    const a = richtung * RAD;
    if (!kompassInit) { sinAvg = Math.sin(a); cosAvg = Math.cos(a); kompassInit = true; }
    else { sinAvg += 0.2 * (Math.sin(a) - sinAvg); cosAvg += 0.2 * (Math.cos(a) - cosAvg); }
    rohRichtung = ((Math.atan2(sinAvg, cosAvg) / RAD) + DEKLINATION + 360) % 360;
  };

  // iPhone: Safari liefert die Kompassrichtung direkt
  window.addEventListener("deviceorientation", (e) => {
    if (typeof e.webkitCompassHeading === "number" && !isNaN(e.webkitCompassHeading)) {
      verarbeiten(e.webkitCompassHeading);
    }
  });
  // Android (Chrome): absolute Ausrichtung -> Richtung der Rückkamera berechnen
  window.addEventListener("deviceorientationabsolute", (e) => {
    if (e.alpha == null) return;
    verarbeiten(kameraRichtung(e.alpha, e.beta, e.gamma));
  });
  setTimeout(() => { if (!bekommen) warnung(t("kompass_warten")); }, 3000);
}

/** Richtung der Rückkamera aus alpha/beta/gamma (W3C DeviceOrientation, Erde: x=Ost, y=Nord) */
function kameraRichtung(alpha, beta, gamma) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  // Rückkamera = -Z-Achse des Geräts in Erdkoordinaten
  const x = -(Math.cos(a) * Math.sin(g) + Math.sin(a) * Math.sin(b) * Math.cos(g));
  const y = -(Math.sin(a) * Math.sin(g) - Math.cos(a) * Math.sin(b) * Math.cos(g));
  return (Math.atan2(x, y) / RAD + 360) % 360;
}

function warnung(text) {
  const w = $("statusWarnung");
  w.textContent = "⚠️ " + text;
  w.classList.remove("versteckt");
}

/** Demo-Modus für den PC: feste Position (Liestal), Richtung mit Maus/Pfeiltasten ändern */
function demoStarten() {
  lat = 47.4844; lon = 7.7349; rohRichtung = 90;
  $("kamera").style.background = "linear-gradient(#4A7290, #F2B880 60%, #233F59 60%)";
  orteImUmkreis();
  let startX = null;
  addEventListener("pointerdown", (e) => { if (e.target.id === "labels" || e.target.id === "video" || e.target.id === "kamera") startX = e.clientX; });
  addEventListener("pointermove", (e) => { if (startX != null) { rohRichtung = (rohRichtung - (e.clientX - startX) * 0.15 + 360) % 360; startX = e.clientX; } });
  addEventListener("pointerup", () => { startX = null; });
  addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") rohRichtung = (rohRichtung - 3 + 360) % 360;
    if (e.key === "ArrowRight") rohRichtung = (rohRichtung + 3) % 360;
  });
}

// ---------------------------------------------------------------------------
// Anzeige der Labels (wie ArOverlay.kt)
// ---------------------------------------------------------------------------
// Ausricht-Modus: { poi, korr } während der Nutzer die Linie auf den Ort schiebt, sonst null
let ausricht = null;

function blickrichtung() {
  const korr = ausricht ? ausricht.korr : einst.korrektur;
  return ((rohRichtung + korr) % 360 + 360) % 360;
}

/** Ausricht-Modus starten: nur der gewählte Ort als Linie, die man mit dem Finger verschiebt */
function ausrichtenStarten(p) {
  ausricht = { poi: p, korr: einst.korrektur };
  let el = $("ausrichtFlaeche");
  if (!el) {
    el = document.createElement("div");
    el.id = "ausrichtFlaeche";
    el.innerHTML = `<div id="ausrichtLinie"></div><div id="ausrichtName"></div>` +
      `<div id="ausrichtPanel"><div class="ueber"></div><div class="text"></div>` +
      `<div class="knopf-reihe"><button class="knopf-rand" id="ausrichtAbbrechen"></button>` +
      `<button class="knopf" id="ausrichtFertig"></button></div></div>`;
    $("kamera").appendChild(el);
    // Ziehen irgendwo auf dem Bild verschiebt die Linie
    let letztesX = null;
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest("#ausrichtPanel")) return;
      letztesX = e.clientX; el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (letztesX == null || !ausricht) return;
      // Linie genau so weit verschieben wie den Finger (an der Stelle, wo die Linie steht)
      const { W, s } = projektion(), p = ausricht.poi;
      const vorher = ((richtungZu(lat, lon, p.lat, p.lon) - blickrichtung() + 540) % 360) - 180;
      const x = W / 2 + s * Math.tan(Math.max(-80, Math.min(80, vorher)) * RAD);
      const nachher = Math.atan((x + e.clientX - letztesX - W / 2) / s) / RAD;
      // Linie nach rechts = Ort liegt weiter rechts = Blickrichtung kleiner
      ausricht.korr -= nachher - vorher;
      letztesX = e.clientX;
    });
    const ende = () => { letztesX = null; };
    el.addEventListener("pointerup", ende);
    el.addEventListener("pointercancel", ende);
    $("ausrichtAbbrechen").onclick = () => ausrichtenBeenden(false);
    $("ausrichtFertig").onclick = () => ausrichtenBeenden(true);
  }
  el.querySelector(".ueber").textContent = t("ausrichten_titel");
  $("ausrichtAbbrechen").textContent = t("ausrichten_abbrechen");
  $("ausrichtFertig").textContent = t("ausrichten_fertig");
  el.classList.remove("versteckt");
  $("labels").innerHTML = "";
  $("fokus").classList.add("versteckt");
  $("mittellinie").classList.add("versteckt");
}

function ausrichtenBeenden(speichern) {
  const a = ausricht;
  ausricht = null;
  $("ausrichtFlaeche").classList.add("versteckt");
  $("mittellinie").classList.remove("versteckt");
  fokus = null;
  if (!speichern || !a) return;
  let k = a.korr % 360;
  if (k > 180) k -= 360; if (k < -180) k += 360;
  einst.korrektur = k; einstSpeichern();
  hinweis(t("kompass_ausgerichtet", a.poi.name, (k > 0 ? "+" : "") + Math.round(k)));
}

/** Im Ausricht-Modus statt der Labels: Linie und Name des gewählten Ortes */
function ausrichtenZeichnen() {
  const { W, H, s, halbWinkel } = projektion();
  const blick = blickrichtung(), p = ausricht.poi;
  const winkel = ((richtungZu(lat, lon, p.lat, p.lon) - blick + 540) % 360) - 180;
  const imBild = Math.abs(winkel) < halbWinkel;
  const x = imBild ? W / 2 + s * Math.tan(winkel * RAD) : (winkel < 0 ? 0 : W);
  const linie = $("ausrichtLinie"), name = $("ausrichtName");
  linie.style.display = imBild ? "" : "none";
  linie.style.left = (x - 2.5) + "px";
  linie.style.top = (H * 0.2) + "px";
  linie.style.height = (H * 0.52) + "px";
  name.textContent = imBild ? `${TYPEN[p.typ]} ${p.name} · ${km(distanzKm(lat, lon, p.lat, p.lon))}`
    : `${winkel < 0 ? "◀" : "▶"} ${TYPEN[p.typ]} ${p.name}`;
  const nb = 180;
  name.style.left = Math.min(Math.max(x - nb / 2, 4), W - nb - 4) + "px";
  name.style.top = (H * 0.2 - 40) + "px";
  $("ausrichtFlaeche").querySelector(".text").textContent =
    t(imBild ? "ausrichten_anleitung" : "ausrichten_ausserhalb", p.name);
  $("statusKompass").textContent = `🧭 ${Math.round(blick)}° ${kurzRichtung(blick)}`;
}

function projektion() {
  const W = innerWidth, H = innerHeight;
  // Das Kamerabild ist oft 16:9 statt 4:3 – dann fehlt ein Teil der kurzen Seite
  let kurz = KAMERA_HALB_TAN_KURZ, lang = KAMERA_HALB_TAN_LANG;
  const v = $("video"), vw = v && v.videoWidth, vh = v && v.videoHeight;
  if (vw && vh) {
    const format = Math.max(vw, vh) / Math.min(vw, vh);
    if (format > lang / kurz) kurz = lang / format; else lang = kurz * format;
  }
  const s = Math.max(W / (2 * kurz), H / (2 * lang));
  return { W, H, s, halbWinkel: Math.atan(W / (2 * s)) / RAD };
}

/** Ungefährer Radius einer Ortschaft (Meter) – nahe Orte sind breiter als ein Punkt */
function ortsRadiusM(p) {
  if (p.typ === "ORT") return p.untertyp === "city" ? 1500 : p.untertyp === "town" ? 700 : p.untertyp === "village" ? 350 : 150;
  return p.typ === "SEE" ? 300 : 0;
}

function punkte(l) {
  const abzug = 1.0;   // verdeckte Orte sind schon ausgeblendet -> Entfernung zählt für alle gleich
  return l.poi.rang - l.dist * abzug - (l.poi.knapp ? 20 : 0);   // vielleicht verdeckte nur, wenn Platz ist
}

/**
 * Welche Labels werden gezeigt? Zuerst der beste Vertreter JEDER Kategorie im Blickfeld
 * (sonst verdrängen z. B. viele Hügel das einzige sichtbare Dorf), dann nach Wichtigkeit.
 */
function vielfaeltigeAuswahl(imBlickfeld, max) {
  const sortiert = imBlickfeld.slice().sort((a, b) => punkte(b) - punkte(a));
  const auswahl = [], kategorien = new Set();
  for (const l of sortiert) {
    if (auswahl.length >= max) break;
    if (!kategorien.has(l.poi.typ)) { auswahl.push(l); kategorien.add(l.poi.typ); }
  }
  for (const l of sortiert) {
    if (auswahl.length >= max) break;
    if (!auswahl.includes(l)) auswahl.push(l);
  }
  return auswahl;
}

let letzteZeichnung = 0;
let letzteAuswahl = [];   // die zuletzt gezeigten Labels (für "Kompass ausrichten" in den Einstellungen)
function zeichnen(zeit) {
  requestAnimationFrame(zeichnen);
  if (zeit - letzteZeichnung < 66) return;      // ca. 15 Bilder pro Sekunde reichen
  letzteZeichnung = zeit;
  if (lat == null || rohRichtung == null) return;

  const ausserhalb = !imDatengebiet(lat, lon) || (ladenFuer && pois.length === 0);
  $("ausserhalb").classList.toggle("versteckt", !ausserhalb);
  if (ausricht) { ausrichtenZeichnen(); return; }

  const { W, H, s, halbWinkel } = projektion();
  const blick = blickrichtung();
  const imBlickfeld = [];
  for (const p of pois) {
    if (!einst.kategorien.includes(p.typ) || p.sichtbar === false) continue;
    const dist = distanzKm(lat, lon, p.lat, p.lon);
    if ((p.typ === "ORT" && dist < NAHES_DORF_KM) || dist < 0.05) continue;
    const winkel = ((richtungZu(lat, lon, p.lat, p.lon) - blick + 540) % 360) - 180;
    // Nahe Orte sind breiter als ein Punkt: Liegt ein Teil im Bild, steht das Label am Rand
    const halbeBreite = Math.atan2(ortsRadiusM(p), dist * 1000) / RAD;
    if (Math.abs(winkel) <= halbWinkel) imBlickfeld.push({ poi: p, dist, winkel, echt: winkel, rand: 0 });
    else if (Math.abs(winkel) - halbeBreite <= halbWinkel) {
      const rand = winkel < 0 ? -1 : 1;
      imBlickfeld.push({ poi: p, dist, winkel: rand * (halbWinkel - 1.5), echt: winkel, rand });
    }
  }

  // Fokus (Bildmitte) mit Haltezone
  if (!(fokus && imBlickfeld.some((l) => l.poi === fokus && Math.abs(l.echt) <= FOKUS_HALTEN_GRAD))) {
    const kand = imBlickfeld.filter((l) => Math.abs(l.echt) <= FOKUS_GRAD)
      .sort((a, b) => (punkte(b) - Math.abs(b.echt) * 5) - (punkte(a) - Math.abs(a.echt) * 5))[0];
    const neu = kand ? kand.poi : null;
    if (neu !== fokus) { fokus = neu; fokusKarte(); }
  }

  const auswahl = vielfaeltigeAuswahl(imBlickfeld, einst.maxLabels);
  if (fokus && !auswahl.some((l) => l.poi === fokus)) {
    const f = imBlickfeld.find((l) => l.poi === fokus); if (f) auswahl.push(f);
  }
  auswahl.sort((a, b) => a.dist - b.dist);
  letzteAuswahl = auswahl;

  // Zeilen zuteilen, damit sich Labels nicht überdecken
  const breite = 140, zeilenHoehe = 58, horizont = H * 0.6;
  const maxZeilen = Math.max(3, Math.floor((horizont - 150) / zeilenHoehe));
  const zeilen = [];
  // Zuerst alle Striche, dann alle Labels – so liegen die Striche HINTER den Labels
  let striche = "", html = "";
  for (const l of auswahl) {
    const x = W / 2 + s * Math.tan(l.winkel * RAD);
    const links = Math.min(Math.max(x - breite / 2, 0), W - breite), mitte = links + breite / 2;
    let z = zeilen.findIndex((r) => r.every((m) => Math.abs(m - mitte) >= breite + 4));
    if (z === -1) { if (zeilen.length >= maxZeilen) continue; zeilen.push([]); z = zeilen.length - 1; }
    zeilen[z].push(mitte);
    const stiel = 16 + zeilenHoehe * z, oben = horizont - stiel - 44;
    const istFokus = (l.poi === fokus ? " fokus" : "") + (l.poi.knapp ? " knapp" : "");
    const idx = pois.indexOf(l.poi);
    striche += `<div class="stiel${istFokus}" style="left:${x - 1}px;top:${horizont - stiel}px;height:${stiel}px"></div>`;
    html += `<div class="label${istFokus}" data-i="${idx}" style="left:${links}px;top:${oben}px">` +
      `<div class="name">${l.rand < 0 ? "◀ " : l.rand > 0 ? "▶ " : ""}${TYPEN[l.poi.typ]} ${esc(l.poi.name)}</div>` +
      `<div class="info">${km(l.dist)}${l.poi.knapp ? " · " + t("vielleicht_verdeckt") : l.poi.hoehe ? " · " + l.poi.hoehe + " m" : ""}</div></div>`;
  }
  $("labels").innerHTML = striche + html;

  $("statusKompass").textContent =
    `🧭 ${Math.round(blick)}° ${kurzRichtung(blick)}  ·  ${t("im_blickfeld", auswahl.length)}`;
  const filter = $("statusFilter");
  filter.classList.toggle("versteckt", einst.kategorien.length === ALLE_TYPEN.length);
  filter.textContent = t("filter_aktiv") + ": " + ALLE_TYPEN.filter((k) => einst.kategorien.includes(k)).map((k) => TYPEN[k]).join(" ");
}

// Labels werden laufend neu gezeichnet. Ein "click" bräuchte dasselbe Element beim
// Drücken und Loslassen – darum reagieren wir aufs Loslassen (pointerup).
let tippStart = null;
$("labels").addEventListener("pointerdown", (e) => { tippStart = { x: e.clientX, y: e.clientY }; });
$("labels").addEventListener("pointerup", (e) => {
  const kurz = tippStart && Math.hypot(e.clientX - tippStart.x, e.clientY - tippStart.y) < 15;
  tippStart = null;
  const el = e.target.closest(".label");
  if (el && kurz) infoFenster(pois[+el.dataset.i]);
});

// ---------------------------------------------------------------------------
// Texte zu einem Ort: Art, Steckbrief, Wikipedia (wie Steckbrief.kt / WikipediaInfo.kt)
// ---------------------------------------------------------------------------
function artText(p) {
  const u = p.untertyp;
  switch (p.typ) {
    case "GIPFEL": return t("art_gipfel");
    case "ORT": return t(u === "city" ? "art_stadt" : u === "town" ? "art_kleinstadt" : "art_dorf");
    case "BURG": return t(u === "ruins" ? "art_burgruine" : "art_burg");
    case "SEE": return t("art_see");
    case "AUSSICHT": return t("art_aussicht");
    default: return t({ museum: "art_museum", monument: "art_denkmal", memorial: "art_gedenkstaette",
      church: "art_kirche", chapel: "art_kapelle", monastery: "art_kloster", tower: "art_turm",
      archaeological_site: "art_ausgrabung" }[u] || "art_sehenswuerdigkeit");
  }
}

function steckbrief(p) {
  const saetze = [p.hoehe ? t("steck_art_hoehe", artText(p), p.hoehe) : t("steck_art", artText(p))];
  let lage = t("steck_lage", km(distanzKm(lat, lon, p.lat, p.lon)), langRichtung(richtungZu(lat, lon, p.lat, p.lon)));
  let nachsatz = null;
  const bezug = p.typ === "ORT"
    ? naechsterOrt(p.lat, p.lon, 999, (o) => o.nameOriginal !== p.nameOriginal && (o.untertyp === "town" || o.untertyp === "city"))
    : naechsterOrt(p.lat, p.lon, 10, (o) => o.nameOriginal !== p.nameOriginal);
  if (bezug) {
    const d = distanzKm(bezug.lat, bezug.lon, p.lat, p.lon);
    if (p.typ === "ORT") nachsatz = t("steck_naechste_stadt", bezug.name, km(d));
    else if (d < 0.4) lage += t("steck_im_ort", bezug.name);
    else lage += t("steck_von_ort", km(d), langRichtung(richtungZu(bezug.lat, bezug.lon, p.lat, p.lon)), bezug.name);
  }
  saetze.push(lage + ".");
  if (nachsatz) saetze.push(nachsatz);
  if (p.typ === "GIPFEL" && p.hoehe && !pois.some((o) => o !== p && o.typ === "GIPFEL" &&
      (o.hoehe || 0) > p.hoehe && distanzKm(o.lat, o.lon, p.lat, p.lon) < 3)) {
    saetze.push(t("steck_hoechster"));
  }
  return saetze.join(" ");
}

const wikiCache = new Map();
const SPRACHEN = [...new Set([SPRACHE, "de", "en", "fr", "it"])];

async function json(url) {
  const r = await fetch(url);
  if (r.status === 404) return {};
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

/** Wikipedia -> Wikidata-Kurzbeschreibung -> Artikel in der Nähe */
async function onlineInfo(p) {
  const key = p.nameOriginal + p.lat + p.lon;
  if (wikiCache.has(key)) return wikiCache.get(key);
  const info = { wiki: null, kurz: null, naehe: [], fehler: false };
  try {
    let artikel = null;
    if (p.wikidata) {
      const d = await json(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(p.wikidata)}` +
        `&props=sitelinks%7Cdescriptions&languages=${SPRACHEN.join("%7C")}&format=json&origin=*`);
      const e = d.entities && d.entities[p.wikidata];
      if (e) {
        for (const s of SPRACHEN) {
          const sl = e.sitelinks && e.sitelinks[s + "wiki"];
          if (sl && !artikel) artikel = [s, sl.title];
          const de = e.descriptions && e.descriptions[s];
          if (de && !info.kurz) info.kurz = de.value;
        }
      }
    }
    if (!artikel && p.wikipedia && /^[a-z]{2,3}:/.test(p.wikipedia)) {
      const i = p.wikipedia.indexOf(":"); artikel = [p.wikipedia.slice(0, i), p.wikipedia.slice(i + 1)];
    }
    if (artikel) {
      const [s, titel] = artikel;
      const d = await json(`https://${s}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(titel.replace(/ /g, "_"))}`);
      if (d.extract) info.wiki = { titel: d.title || titel, text: d.extract,
        url: (d.content_urls && d.content_urls.mobile && d.content_urls.mobile.page) || `https://${s}.m.wikipedia.org/wiki/${encodeURIComponent(titel)}` };
    }
    if (!info.wiki) {
      const s = ["de", "fr", "it", "en"].includes(SPRACHE) ? SPRACHE : "de";
      const d = await json(`https://${s}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${p.lat}%7C${p.lon}` +
        `&gsradius=3000&gslimit=6&format=json&origin=*`);
      info.naehe = ((d.query && d.query.geosearch) || [])
        .filter((a) => a.title.toLowerCase() !== p.name.toLowerCase()).slice(0, 4)
        .map((a) => ({ titel: a.title, dist: a.dist, url: `https://${s}.m.wikipedia.org/wiki/${encodeURIComponent(a.title.replace(/ /g, "_"))}` }));
    }
    wikiCache.set(key, info);
  } catch { info.fehler = true; }
  return info;
}

// ---------------------------------------------------------------------------
// Info-Karte unten ("Du schaust auf")
// ---------------------------------------------------------------------------
let fokusTimer = null;
function fokusKarte() {
  const box = $("fokus");
  clearTimeout(fokusTimer);
  if (!fokus) { box.classList.add("versteckt"); return; }
  const p = fokus;
  const kopf = `<div class="ueber">${t("fokus_du_schaust_auf")}</div>` +
    `<div class="titel">${TYPEN[p.typ]} ${esc(p.name)}</div>` +
    `<div class="art">${artText(p)}${p.hoehe ? " · " + p.hoehe + " m" : ""} · ${km(distanzKm(lat, lon, p.lat, p.lon))}</div>` +
    (p.knapp ? `<div class="ueber">⚠️ ${t("vielleicht_verdeckt_lang")}</div>` : "");
  const fuss = (quelle) => `<div class="quelle">${quelle}</div><div class="mehr">${t("fokus_mehr")}</div>`;
  box.innerHTML = kopf + `<div class="text">${esc(steckbrief(p))}</div>` + fuss(t("quelle_osm"));
  box.classList.remove("versteckt");
  box.onclick = () => infoFenster(p);
  fokusTimer = setTimeout(async () => {
    const info = await onlineInfo(p);
    if (fokus !== p) return;
    if (info.wiki) box.innerHTML = kopf + `<div class="text">${esc(info.wiki.text)}</div>` + fuss(t("quelle_wikipedia"));
    else if (info.kurz) box.innerHTML = kopf + `<div class="text">${esc(info.kurz[0].toUpperCase() + info.kurz.slice(1))}. ${esc(steckbrief(p))}</div>` + fuss(t("quelle_wikidata"));
  }, 600);
}

// ---------------------------------------------------------------------------
// Fenster: Info, Einstellungen, Über
// ---------------------------------------------------------------------------
function sheetOeffnen(html) {
  $("sheetInhalt").innerHTML = html;
  $("sheet").scrollTop = 0;
  $("sheet").classList.remove("versteckt");
  $("sheetHintergrund").classList.remove("versteckt");
}
/** Kurze Rückmeldung unten am Bildschirm (wie ein Android-Toast) */
let hinweisTimer = null;
function hinweis(text) {
  let el = $("hinweis");
  if (!el) { el = document.createElement("div"); el.id = "hinweis"; document.body.appendChild(el); }
  el.textContent = text;
  el.classList.remove("versteckt");
  clearTimeout(hinweisTimer);
  hinweisTimer = setTimeout(() => el.classList.add("versteckt"), 4000);
}

function sheetSchliessen() {
  $("sheet").classList.add("versteckt");
  $("sheetHintergrund").classList.add("versteckt");
}
$("sheetHintergrund").addEventListener("click", sheetSchliessen);

async function infoFenster(p) {
  const dist = distanzKm(lat, lon, p.lat, p.lon), r = richtungZu(lat, lon, p.lat, p.lon);
  const route = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
  const karte = `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=14/${p.lat}/${p.lon}`;
  const basis = `<h2>${TYPEN[p.typ]} ${esc(p.name)}</h2>` +
    `<p class="leise">${artText(p)}${p.hoehe ? " · " + t("hoehe", p.hoehe) : ""}</p>` +
    `<p>${t("entfernung_richtung", zahl(dist), Math.round(r), kurzRichtung(r))}</p>`;
  const steck = `<h3>${t("info_steckbrief")}</h3><p>${esc(steckbrief(p))}</p><p class="quelle">${t("quelle_kartendaten")}</p>`;
  // Aktionen oben, damit sie ohne Scrollen sichtbar sind
  const knoepfe = `<a class="knopf" href="${route}" target="_blank" rel="noopener">${t("info_route")}</a>` +
    `<div class="knopf-reihe"><a class="knopf-rand" href="${karte}" target="_blank" rel="noopener">🗺️ ${t("info_karte")}</a>` +
    `<button class="knopf-rand" id="ausrichten">🎯 ${t("info_kompass_kurz")}</button></div>` +
    `<p class="leise">${t("info_kompass_hilfe")}</p>`;

  const zeigen = (mitte) => {
    sheetOeffnen(basis + knoepfe + mitte);
    $("ausrichten").onclick = () => { sheetSchliessen(); ausrichtenStarten(p); };
  };
  zeigen(steck + `<p class="leise">${t("info_suche_online")}</p>`);

  const info = await onlineInfo(p);
  let oben = "", unten = "";
  if (info.wiki) {
    oben = `<h3>Wikipedia</h3><p>${esc(info.wiki.text)}</p>` +
      `<p class="quelle"><a href="${info.wiki.url}" target="_blank" rel="noopener">${esc(t("info_wiki_quelle", info.wiki.titel))}</a></p>`;
  } else if (info.kurz) {
    oben = `<h3>${t("info_kurzbeschreibung")}</h3><p>${esc(info.kurz[0].toUpperCase() + info.kurz.slice(1))}.</p><p class="quelle">${t("quelle_wikidata")}</p>`;
  }
  if (info.fehler) unten = `<p class="leise">${t("info_offline")}</p>`;
  else if (info.naehe.length) unten = `<h3>${t("info_in_der_naehe")}</h3><div class="naehe">` +
    info.naehe.map((a) => `<a href="${a.url}" target="_blank" rel="noopener">📖 ${esc(a.titel)} · ${km(a.dist / 1000)}</a>`).join("") + "</div>";
  if (!$("sheet").classList.contains("versteckt")) zeigen(oben + steck + unten);
}

function einstellungenFenster() {
  const chips = ALLE_TYPEN.map((k) =>
    `<button class="chip${einst.kategorien.includes(k) ? " an" : ""}" data-k="${k}">${TYPEN[k]} ${t("kat_" + k)}</button>`).join("");
  const korr = einst.korrektur
    ? `<p class="leise">${t("einst_kompass_wert", (einst.korrektur > 0 ? "+" : "") + Math.round(einst.korrektur))}</p>` +
      `<button class="knopf-rand" id="korrWeg">${t("einst_kompass_zuruecksetzen")}</button>`
    : `<p class="leise">${t("einst_kompass_keine")}</p>`;
  // Anvisierter Ort, sonst der wichtigste im Bild
  const ziel = fokus || (letzteAuswahl.slice().sort((a, b) => (b.poi.rang - b.dist) - (a.poi.rang - a.dist))[0] || {}).poi;
  const ausrichtKnopf = `<button class="knopf" id="einstAusrichten"${ziel ? "" : " disabled"}>🎯 ${t("info_kompass_kurz")}</button>` +
    `<p class="leise">${ziel ? t("einst_kompass_mit", esc(ziel.name)) : t("einst_kompass_kein_ort")}</p>`;
  sheetOeffnen(
    `<h2>${t("einst_titel")}</h2>` +
    `<div class="zeile"><h3>${t("einst_anzeigen")}</h3>` +
    (einst.kategorien.length < ALLE_TYPEN.length ? `<button class="text-knopf" id="alle">${t("einst_alle")}</button>` : "") +
    `</div><div class="chips">${chips}</div>` +
    `<h3 id="radiusText">${t("einst_umkreis", einst.radiusKm)}</h3>` +
    `<input type="range" id="radius" min="5" max="100" value="${einst.radiusKm}">` +
    `<h3 id="labelsText">${t("einst_labels", einst.maxLabels)}</h3>` +
    `<input type="range" id="maxLabels" min="3" max="25" value="${einst.maxLabels}">` +
    `<h3>${t("einst_kompass")}</h3>${korr}${ausrichtKnopf}` +
    `<p><button class="text-knopf" id="ueberLink">${t("start_rechtliches")} ›</button></p>`);

  document.querySelectorAll(".chip").forEach((c) => c.onclick = () => {
    const k = c.dataset.k, an = einst.kategorien.includes(k);
    const neu = an ? einst.kategorien.filter((x) => x !== k) : [...einst.kategorien, k];
    if (neu.length) { einst.kategorien = neu; einstSpeichern(); einstellungenFenster(); }
  });
  const alle = $("alle"); if (alle) alle.onclick = () => { einst.kategorien = ALLE_TYPEN; einstSpeichern(); einstellungenFenster(); };
  $("radius").oninput = (e) => { $("radiusText").textContent = t("einst_umkreis", e.target.value); };
  $("radius").onchange = (e) => { einst.radiusKm = +e.target.value; einstSpeichern(); if (lat != null) orteImUmkreis(); };
  $("maxLabels").oninput = (e) => {
    einst.maxLabels = +e.target.value; einstSpeichern();
    $("labelsText").textContent = t("einst_labels", einst.maxLabels);
  };
  const kw = $("korrWeg"); if (kw) kw.onclick = () => { einst.korrektur = 0; einstSpeichern(); einstellungenFenster(); };
  $("ueberLink").onclick = ueberFenster;
  if (ziel) $("einstAusrichten").onclick = () => { sheetSchliessen(); ausrichtenStarten(ziel); };
}

function ueberFenster() {
  sheetOeffnen(`<h2>${t("ueber_titel")}</h2><p class="rechtstext">${esc(t("ueber_text"))}</p>` +
    `<p><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">openstreetmap.org/copyright</a></p>` +
    `<p><a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a></p>`);
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
document.documentElement.lang = SPRACHE;
document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
$("startKnopf").onclick = starten;
$("startInfo").onclick = ueberFenster;
$("einstellungenKnopf").onclick = einstellungenFenster;
$("statusFilter").onclick = einstellungenFenster;
