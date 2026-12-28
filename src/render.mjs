// Slayt render: HTML (satori-html) -> SVG (satori) -> PNG (resvg) -> JPEG (sharp).
// Instagram API yalnızca JPEG kabul eder. Boyut 1080x1350 (4:5; API 3:4 kabul etmiyor).
// Güvenli alan: profil ızgarası 3:4 kırpar (yanlardan ~34px), karoselde sağ üstte IG'nin "1/N" sayacı çıkar.
// Bu yüzden yan boşluk 90px, sağ üst köşe boş bırakılır.
//
// Marka kiti (ana site ile ortak, cf/scripts/brand.py): mürekkep #0e0f12, kâğıt #f3efe7, sinyal kırmızısı #e8321e;
// başlık Big Shoulders Display ExtraBold, gövde Inter; logo = assets/logo-mark.svg + assets/wordmark.svg (sol üst).
// Her postta aynı düzen: siyah-beyaz foto, sol üstte logo, başlık üstünde kırmızı çizgi, altta @hibritportal.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import satori from "satori";
import { html } from "satori-html";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { BRAND } from "./config.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const W = 1080, H = 1350;
const PAD = 90;
const font = (f) => fs.readFileSync(path.join(ROOT, "fonts", f));
const FONTS = [
  { name: "Body", data: font("Inter-400.ttf"), weight: 400 },
  { name: "Body", data: font("Inter-600.ttf"), weight: 600 },
  { name: "Body", data: font("Inter-700.ttf"), weight: 700 },
  { name: "Head", data: font("BigShouldersDisplay-ExtraBold.ttf"), weight: 800 },
];

const C = {
  ink: "#0e0f12", paper: "#f3efe7", red: "#e8321e",
  text2: "#cfc9be", text3: "#8e897f", line: "#2a2c31",
};
export const CATEGORY = {
  hyrox: { label: "HYROX" },
  crossfit: { label: "CROSSFIT" },
  kosu: { label: "KOŞU" },
  fonksiyonel: { label: "HİBRİT FİTNESS" },
  bilim: { label: "SPOR BİLİMİ" },
  kuvvet: { label: "KUVVET SPORLARI" },
  dovus: { label: "DÖVÜŞ SPORLARI" },
  su: { label: "SU SPORLARI" },
  bisiklet: { label: "BİSİKLET" },
  doga: { label: "TRAIL VE ULTRA" },
  olimpik: { label: "OLİMPİK BRANŞLAR" },
  yaris: { label: "YARIŞ TAKVİMİ" },
  basari: { label: "BAŞARILAR" },
  genel: { label: "GÜNDEM" },
};

// satori-html HTML varlıklarını (&amp; vb.) çözmez: "&" olduğu gibi kalır, < > etiket açamasın diye benzer işaretlere çevrilir
const esc = (s = "") => String(s).replace(/</g, "‹").replace(/>/g, "›");
// Türkçe büyük harf (i -> İ). İngilizce marka ve terimler (CrossFit, SkiErg, Ironman, Rowing, Fitness...) düz büyütülür:
// w/x/q içeren, -ing ile biten ya da listedeki sözcükler İngilizce sayılır.
const EN_WORD = /^(circle21|quarterfinals?|collegiate|collective|classic|magic|cappadocia|runatolia|italian|olympia|anaheim|brisbane|miami|chicago|austin|california|florida|virginia|carolina|philadelphia|indianapolis|trails|trial|trials|mile|miles|title|titles|prize|pairs|kids|individual|individuals|affiliates?|gymnastics|spirit|infinity|alpine|mountain|eurasia|throwdown|olympos|alsancak|team|athx|deka|crossfit|skierg|ironman|mixed|rowing|fitness|elite|division|invitational|semifinals?|finals|triathlon|triathlete|cycling|climbing|science|daily|giro|italia|physiology|journal|international|medicine|nutrition|series|qualifiers?|swim|swimming|running|rulebook|games|open|online|index|world|championships?|marathon|half|hyrox|wings|life|time|timing|invitational|pro|rx|wod|wodapalooza|rogue|boxrox|slowtwitch|swimswam|gripped|alpinist|irunfar|letsrun|cyclingnews|runner's|runners|trail|ultra-trail|utmb|ironman|strongman|powerlifting|deadlift|squat|bench|snatch|clean|jerk|thruster|muscle-up|pull-up|wall|ball|sled|push|pull|burpee|farmers|carry|lunges|rig|skiing|erg|concept2|velo|outside|pinkbike|fitnessvolt)$/i;
// Sözcük sözcük bakılır: noktalama ("Semifinals:") ve kesme işaretli Türkçe ek ("CrossFit'in" -> "CROSSFIT'İN") İngilizce sözcüğü bozmasın
const trWord = (w) => w.replace(/i/g, "İ").replace(/ı/g, "I").toUpperCase();
// Kesmeden sonra da bakılır ("Giro d'Italia", "'CrossFit'"): listede Türkçe ek yok, "CrossFit'in" ekini Türkçe büyütmeye devam eder
export const trUpper = (s = "") => String(s).replace(/[\p{L}\p{M}\p{N}]+/gu, (w) => (EN_WORD.test(w) || /[wxq]/i.test(w) || /ing$/i.test(w) ? w.toUpperCase() : trWord(w)));

/** Başlık uzunluğuna göre font boyutu (Big Shoulders dar; büyük punto kaldırır) */
function headSize(text, big = 150) {
  const n = String(text).length;
  if (n <= 18) return big;
  if (n <= 32) return Math.round(big * 0.84);
  if (n <= 50) return Math.round(big * 0.7);
  if (n <= 75) return Math.round(big * 0.58);
  return Math.round(big * 0.48);
}

// ---- Logo: SVG (currentColor) -> kâğıt rengi PNG, bir kez hazırlanır
let LOGO = null;
async function brandLogo() {
  if (LOGO) return LOGO;
  const svg = (f, h) => sharp(Buffer.from(fs.readFileSync(path.join(ROOT, "assets", f), "utf8").replace(/currentColor/g, C.paper)), { density: 400 })
    .resize({ height: h }).png().toBuffer();
  const [mark, word] = await Promise.all([svg("logo-mark.svg", 92), svg("wordmark.svg", 64)]);
  const mm = await sharp(mark).metadata(), wm = await sharp(word).metadata();
  const uri = (b) => `data:image/png;base64,${b.toString("base64")}`;
  LOGO = { mark: { uri: uri(mark), w: mm.width / 2, h: mm.height / 2 }, word: { uri: uri(word), w: wm.width / 2, h: wm.height / 2 } };
  return LOGO;
}

function logoHtml(L) {
  return `<div style="display:flex;align-items:center;gap:14px">
    <img src="${L.mark.uri}" style="width:${L.mark.w}px;height:${L.mark.h}px" />
    <img src="${L.word.uri}" style="width:${L.word.w}px;height:${L.word.h}px" />
  </div>`;
}

/** Fotoğraf katmanı. full: tam ekran alttan koyulaşan; band: üst bant; dim: tam ekran koyu */
function photoLayer(photo, mode) {
  if (!photo) return "";
  if (mode === "band") {
    const bandH = BAND_H;
    return `<img src="${photo.bandUri ?? photo.uri}" style="position:absolute;left:0;top:0;width:${W}px;height:${bandH}px;object-fit:cover" />
      <div style="position:absolute;left:0;top:0;width:${W}px;height:${bandH}px;background-image:linear-gradient(180deg, rgba(14,15,18,0.6) 0%, rgba(14,15,18,0.12) 22%, rgba(14,15,18,0.15) 40%, rgba(14,15,18,0.35) 55%, rgba(14,15,18,0.6) 68%, rgba(14,15,18,0.8) 79%, rgba(14,15,18,0.93) 89%, ${C.ink} 100%)"></div>`;
  }
  // Kendi çizimimiz (fotoğraf değil): alt yarısı zaten boş ve koyu, üstüne gölge gerekmez
  if (mode === "art") return `<img src="${photo.uri}" style="position:absolute;left:0;top:0;width:${W}px;height:${H}px" />`;
  // Kapak: başlık bölgesi (~%50-80) koyu olmalı; hareketli fotoğrafta başlık okunmuyordu (kullanıcı 2026-11-28), koyulaşma yukarı alındı
  if (mode === "full2") return `<img src="${photo.uri}" style="position:absolute;left:0;top:0;width:${W}px;height:${H}px;object-fit:cover" />
    <div style="position:absolute;left:0;top:0;width:${W}px;height:${H}px;background-image:linear-gradient(180deg, rgba(14,15,18,0.55) 0%, rgba(14,15,18,0.05) 14%, rgba(14,15,18,0) 26%, rgba(14,15,18,0.3) 36%, rgba(14,15,18,0.62) 44%, rgba(14,15,18,0.84) 52%, rgba(14,15,18,0.93) 62%, rgba(14,15,18,0.97) 76%, ${C.ink} 100%)"></div>`;
  const grad = mode === "dim"
    ? "linear-gradient(180deg, rgba(14,15,18,0.86) 0%, rgba(14,15,18,0.8) 50%, rgba(14,15,18,0.95) 100%)"
    // Fotoğraftan zemine uzun ve kademeli geçiş (sert çizgi olmasın); başlık bölgesi (alt ~%30) yine tam koyu
    : `linear-gradient(180deg, rgba(14,15,18,0.6) 0%, rgba(14,15,18,0.12) 18%, rgba(14,15,18,0.1) 36%, rgba(14,15,18,0.22) 48%, rgba(14,15,18,0.4) 57%, rgba(14,15,18,0.6) 64%, rgba(14,15,18,0.78) 71%, rgba(14,15,18,0.92) 78%, ${C.ink} 86%)`;
  return `<img src="${photo.uri}" style="position:absolute;left:0;top:0;width:${W}px;height:${H}px;object-fit:cover" />
    <div style="position:absolute;left:0;top:0;width:${W}px;height:${H}px;background-image:${grad}"></div>`;
}

/** Ortak çerçeve: foto, sol üstte logo, altta @hesap + sağda bilgi. Sağ üst köşe boş (IG sayacı). */
function frame({ inner, footerRight, photo, photoMode, logo, location }) {
  const bg = photo
    ? photoLayer(photo, photoMode)
    : "";
  return `<div style="display:flex;flex-direction:column;width:${W}px;height:${H}px;background:${C.ink};position:relative;font-family:Body;color:${C.paper}">
    ${bg}
    <div style="display:flex;position:relative;justify-content:space-between;align-items:center;padding:64px ${PAD}px 0 ${PAD}px">${logoHtml(logo)}${location ? `<div style="display:flex;align-items:center;background:rgba(14,15,18,0.72);border:1px solid rgba(255,255,255,0.28);border-radius:999px;padding:9px 18px;font-family:Body;font-weight:700;font-size:21px;letter-spacing:2px;color:${C.paper}"><div style="display:flex;width:9px;height:9px;border-radius:5px;background:${C.red};margin-right:11px"></div>${esc(trUpper(location))}</div>` : ""}</div>
    <div style="display:flex;position:relative;flex-direction:column;flex:1;padding:0 ${PAD}px">${inner}</div>
    <div style="display:flex;position:relative;justify-content:space-between;align-items:center;padding:0 ${PAD}px 60px ${PAD}px">
      <div style="display:flex;font-family:Body;font-weight:600;font-size:28px;color:${C.paper}">${esc(BRAND.handle.replace(/^@/, ""))}</div>
      <div style="display:flex;font-family:Body;font-weight:600;font-size:20px;letter-spacing:2px;color:${C.text3}">${esc(footerRight ?? "")}</div>
    </div>
  </div>`;
}

/** Kırmızı çizgi + kategori etiketi (+ karosel sayacı) */
function tag(ctx, extra) {
  const k = CATEGORY[ctx.cat] ?? CATEGORY.genel;
  const counter = ctx.total > 1 ? `<div style="display:flex;margin-left:18px;color:${C.text3}">${String(ctx.index).padStart(2, "0")}/${String(ctx.total).padStart(2, "0")}</div>` : "";
  return `<div style="display:flex;width:110px;height:10px;background:${C.red};margin-bottom:22px"></div>
    <div style="display:flex;align-items:center;font-family:Body;font-weight:700;font-size:24px;letter-spacing:3px;color:${C.red};margin-bottom:22px">${esc(trUpper(kickerText(k.label, extra)))}${counter}</div>`;
}

const head = (text, size) => `<div style="display:flex;font-family:Head;font-weight:800;font-size:${size}px;line-height:0.98;color:${C.paper}">${esc(trUpper(text))}</div>`;

// ---- Tablo slaytı yerleşimi: sütun genişliği + punto, iç alana (yükseklik/genişlik) sığacak şekilde hesaplanır
const TBL_W = W - 2 * PAD;            // 900px
const TBL_GAP = 28;                   // sütun arası
const INNER_H = H - 110 - 94;         // logo şeridi ve alt bilgi dışındaki yükseklik (~1146px)
const isNum = (s) => /^[\s%+\-–—.,:/x×\d]+$/.test(String(s ?? "").trim()) && /\d/.test(String(s));
// satori-html HTML varlıklarını (&amp; vb.) çözmüyor: tablo hücrelerinde & olduğu gibi kalır, < > benzer işaretlerle değiştirilir
const cellText = (s = "") => String(s).replace(/</g, "‹").replace(/>/g, "›");
const numVal = (s) => { const m = String(s ?? "").replace(/\./g, "").replace(",", ".").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : NaN; };
/** Inter için kaba karakter genişliği (em) — tahmini, güvenli tarafta */
const textW = (s, f, k = 0.58) => String(s ?? "").length * f * k;
/** Başlık (Big Shoulders, büyük harf) satır sayısı tahmini */
const headLines = (text, size) => Math.max(1, Math.ceil((String(text).length * size * 0.47) / TBL_W));

export function tableLayout(s) {
  const cols = s.columns ?? [];
  const rows = (s.rows ?? []).slice(0, 7);
  const n = Math.max(cols.length, ...rows.map((r) => r.length), 1);
  const num = Array.from({ length: n }, (_, j) => j > 0 && rows.length > 0 && rows.every((r) => r[j] == null || r[j] === "" || isNum(r[j])));
  const titleSize = headSize(s.title ?? "", 96);
  const titleH = headLines(s.title ?? "", titleSize) * titleSize * 0.98;
  const noteH = s.note ? Math.ceil(textW(s.note, 24, 0.55) / TBL_W) * 24 * 1.35 + 34 : 0;
  const fixedH = 83 + titleH + 44 /* başlık-tablo arası */ + 54 /* başlık satırı */ + noteH;
  // çubuk sütunu: s.barCol > "Toplam" başlıklı sayı sütunu > ilk sayı sütunu
  const totalCol = cols.findIndex((c, j) => num[j] && /toplam|total/i.test(c));
  const bar = Number.isInteger(s.barCol) ? s.barCol : totalCol >= 0 ? totalCol : num.indexOf(true);
  for (let f = 34; f >= 22; f -= 2) {
    const hf = Math.max(16, Math.round(f * 0.6));          // sütun başlığı punto
    const hW = (j) => textW(trUpper(cols[j] ?? ""), hf, 0.72) + String(cols[j] ?? "").length * 2;
    // sayı sütunları kırılmaz: içerik ya da başlık kadar geniş
    const need = Array.from({ length: n }, (_, j) => Math.max(hW(j), ...rows.map((r) => textW(r[j], f, num[j] ? 0.62 : 0.58))) + 4);
    const numW = need.reduce((a, w, j) => a + (num[j] ? w : 0), 0);
    const free = TBL_W - TBL_GAP * (n - 1) - numW;
    const textCols = need.map((w, j) => (num[j] ? 0 : w));
    const textSum = textCols.reduce((a, b) => a + b, 0);
    if (free < 120 * textCols.filter(Boolean).length) continue;
    const widths = need.map((w, j) => (num[j] ? Math.ceil(w) : Math.floor((free * textCols[j]) / textSum)));
    // Sütun başlığı bölünmez ve komşusuna taşmaz: dar kalan metin sütunu başlığı kadar genişler, eksiği en geniş metin sütunundan alınır
    for (let j = 0; j < n; j++) if (!num[j]) {
      const d = Math.ceil(hW(j)) + 4 - widths[j], k = widths.reduce((a, w, i) => (!num[i] && i !== j && (a < 0 || w > widths[a]) ? i : a), -1);
      if (d > 0 && k >= 0 && widths[k] - d >= Math.ceil(hW(k)) + 4) { widths[k] -= d; widths[j] += d; }
    }
    // metin sütunlarına artan alanı ver, kırılma satır sayısını hesapla
    const lines = rows.map((r) => Math.max(1, ...r.map((c, j) => (num[j] ? 1 : Math.ceil(textW(c, f) / Math.max(1, widths[j] - 4))))));
    const padV = f >= 30 ? 16 : 12;
    const barH = bar >= 0 ? 12 : 0;
    const rowH = lines.map((l) => l * f * 1.22 + 2 * padV + barH + 1);
    const total = fixedH + rowH.reduce((a, b) => a + b, 0);
    if (total <= INNER_H - 40 && Math.max(...lines) <= 2) return { cols, rows, n, num, widths, f, hf, padV, bar, titleSize };
  }
  // son çare: en küçük punto, eşit metin sütunları
  const f = 22, hf = 16;
  const widths = Array.from({ length: n }, () => Math.floor((TBL_W - TBL_GAP * (n - 1)) / n));
  return { cols, rows, n, num, widths, f, hf, padV: 10, bar, titleSize: Math.min(headSize(s.title ?? "", 96), 64) };
}

function tableHtml(s) {
  const L = tableLayout(s);
  const hl = new Set(s.highlight ?? []);
  const vals = L.bar >= 0 ? L.rows.map((r) => numVal(r[L.bar])) : [];
  const max = Math.max(0, ...vals.filter((v) => Number.isFinite(v)));
  const cell = (txt, j, extra = "") => `<div style="display:flex;width:${L.widths[j]}px;${j ? `margin-left:${TBL_GAP}px;` : ""}justify-content:${L.num[j] ? "flex-end" : "flex-start"};${L.num[j] ? "text-align:right;" : ""}${extra}">${cellText(txt ?? "")}</div>`;
  const headRow = `<div style="display:flex;align-items:flex-end;padding-bottom:14px;border-bottom:2px solid ${C.red};font-family:Body;font-weight:700;font-size:${L.hf}px;letter-spacing:2px;color:${C.red}">
    ${Array.from({ length: L.n }, (_, j) => cell(trUpper(L.cols[j] ?? ""), j)).join("")}</div>`;
  const body = L.rows.map((r, i) => {
    const v = vals[i];
    const isMax = Number.isFinite(v) && v === max && max > 0;
    const w = Number.isFinite(v) && v > 0 && max > 0 ? Math.max(6, Math.round((v / max) * TBL_W)) : 0;
    const on = hl.has(i);
    const barDiv = L.bar >= 0 ? `<div style="display:flex;width:${TBL_W}px;height:4px;margin-top:8px"><div style="display:flex;width:${w}px;height:4px;background:${isMax ? C.red : on ? C.paper : "#4a4c52"}"></div></div>` : "";
    return `<div style="display:flex;flex-direction:column;padding:${L.padV}px 0 ${L.padV}px 0;border-bottom:1px solid ${C.line}">
      <div style="display:flex;align-items:flex-start;font-family:Body;font-size:${L.f}px;line-height:1.22;color:${C.paper}">
        ${r.slice(0, L.n).concat(Array(Math.max(0, L.n - r.length)).fill("")).map((c, j) => cell(c, j, `font-weight:${j === 0 || on ? 600 : 400};color:${on ? C.red : j === 0 || L.num[j] ? C.paper : C.text2}`)).join("")}
      </div>${barDiv}
    </div>`;
  }).join("");
  return `<div style="display:flex;flex-direction:column;width:${TBL_W}px;margin-top:44px">${headRow}${body}</div>`;
}

// ---- v2 tasarım (kullanıcı isteği 2026-11-22; ESPN, Bleacher Report, BOXROX, Morning Chalk Up incelemesi):
// fotoğraf tüm kareyi kaplar, başlık iri ve tek vurgulu kelime kırmızı, branş etiketi dolu kırmızı rozet, varsa tek dev sayı.
function pill(ctx, extra) {
  const k = CATEGORY[ctx.cat] ?? CATEGORY.genel;
  const counter = ctx.total > 1 ? `<div style="display:flex;margin-left:16px;color:${C.paper};opacity:0.75;font-size:22px">${String(ctx.index).padStart(2, "0")}/${String(ctx.total).padStart(2, "0")}</div>` : "";
  return `<div style="display:flex;align-items:center;margin-bottom:26px"><div style="display:flex;background:${C.red};padding:10px 18px;font-family:Body;font-weight:700;font-size:24px;letter-spacing:3px;color:${C.paper}">${esc(trUpper(kickerText(k.label, extra)))}</div>${counter}</div>`;
}
// Branş etiketi + kicker: kicker branşla başlıyorsa tekrar yazılmaz ("HYROX · HYROX POZNAN" yerine "HYROX POZNAN", denetim G4)
function kickerText(label, extra) {
  if (!extra) return label;
  const n = (x) => String(x).toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]/gu, "");
  return n(extra).startsWith(n(label)) ? extra : `${label} · ${extra}`;
}
// Vurgu karşılaştırması noktalama ve eki yok sayar: "İSTANBUL" vurgusu "İSTANBUL'DA" kelimesini de boyar
// İ/I farkı da sayılmaz: model vurguyu "SEMİFİNAL" yazarken başlık "SEMIFINALS" çizilebilir
const bare = (w) => String(w).replace(/[^\p{L}\p{N}]/gu, "").replace(/İ/g, "I");
/** Başlık: kelime kelime; s.hl (vurgu) içindeki kelimeler kırmızı */
function head2(text, size, hl = "") {
  const hw = new Set(trUpper(hl).split(/\s+/).filter(Boolean));
  const words = trUpper(text).split(/\s+/).filter(Boolean);
  return `<div style="display:flex;flex-wrap:wrap;font-family:Head;font-weight:800;font-size:${size}px;line-height:0.95;color:${C.paper}">${words.map((w) => `<div style="display:flex;margin-right:${Math.round(size * 0.2)}px;color:${[...hw].some((h) => (bare(h).length >= 2 ? bare(w).startsWith(bare(h)) : bare(h) !== "" && bare(w) === bare(h))) ? C.red : C.paper}">${esc(w)}</div>`).join("")}</div>`;
}

/** Fotoğrafsız haberde etkinliğin logosu kapağın ana görseli olur (çizim yerine sade zemin). Küçük logo büyütülünce bulanıklaşır: o zaman yalnızca çizim kalır. */
export function heroLogo(photo, l, slide = {}) {
  if (!photo?.art || !photo.plain || !l) return null;
  // Yazıdan kalan yer: kutunun kenarlığı ve iç boşluğu ile üstteki 12, alttaki 24 px boşluk ve 30 px pay düşülür; uzun metinde logo küçülür
  const bos = INNER_H - 44 - coverTextH(slide) - (!l.tile ? 76 : l.bg && !l.round ? 64 : 8) - 66;
  const w = Math.round(Math.min(l.round ? 300 : 600, 300 * l.ratio, Math.max(0, bos) * l.ratio, (l.nat ?? 0) * 1.5));
  return w >= 220 || w / l.ratio >= 200 ? { ...l, w, h: Math.round(w / l.ratio) } : null;
}
/** Kapaktaki rozet, büyük sayı, başlık ve alt başlığın yaklaşık yüksekliği (px); harf eni ortalama, küsurat fazlaya yuvarlanır */
function coverTextH(s) {
  const satir = (t, harf, bosluk) => { let n = 1, x = 0; for (const k of String(t).split(/\s+/).filter(Boolean)) { const g = k.length * harf; if (x && x + g + bosluk > W - 2 * PAD) { n++; x = 0; } x += g + bosluk; } return n; };
  const f = headSize(s.title ?? "", s.stat ? 130 : 172);
  return 78 + (s.stat ? 235 : 0) + satir(s.title ?? "", f * 0.46, f * 0.2) * f * 0.95 + (s.subtitle ? 24 + satir(s.subtitle, 17.5, 9) * 42 : 0);
}
const heroHtml = (l) => `<div style="display:flex;flex:1;align-items:center;justify-content:center;margin:12px 0 24px 0"><div style="display:flex;border-radius:${l.round ? 999 : 24}px;overflow:hidden;border:4px solid ${C.paper}${!l.tile ? `;background:${l.chip};padding:34px 44px` : l.bg && !l.round ? `;background:${l.bg};padding:28px` : ""}"><img src="${l.uri}" style="width:${l.w}px;height:${l.h}px" /></div></div>`;

const T = {
  cover2: (s, ctx) => frame({ ...ctx, photo: ctx.photo ? { ...ctx.photo, uri: ctx.hero ? ctx.photo.plain : ctx.photo.fullUri ?? ctx.photo.uri } : null, photoMode: ctx.photo?.art ? "art" : "full2", footerRight: ctx.total > 1 ? "KAYDIR →" : ctx.date, inner: `
    <div style="display:flex;flex-direction:column;justify-content:flex-end;flex:1;padding-bottom:44px">
      ${ctx.hero ? heroHtml(ctx.hero) : ctx.eventLogo ? `<div style="display:flex;align-self:flex-start;margin-bottom:30px;border-radius:${ctx.eventLogo.round ? 999 : 16}px;overflow:hidden;border:3px solid ${C.paper}${ctx.eventLogo.tile ? "" : `;background:${ctx.eventLogo.chip};padding:16px 22px`}"><img src="${ctx.eventLogo.uri}" style="width:${Math.round(ctx.eventLogo.w * 0.7)}px;height:${Math.round(ctx.eventLogo.h * 0.7)}px" /></div>` : ""}
      ${pill(ctx, s.kicker)}
      ${s.stat ? `<div style="display:flex;align-items:flex-end;margin-bottom:10px"><div style="display:flex;font-family:Head;font-weight:800;font-size:${String(s.stat).length > 5 ? 190 : 240}px;line-height:0.85;color:${C.paper}">${esc(s.stat)}</div>${s.statLabel ? `<div style="display:flex;font-family:Body;font-weight:700;font-size:28px;letter-spacing:2px;color:${C.red};margin-left:22px;margin-bottom:18px;max-width:360px">${esc(trUpper(s.statLabel))}</div>` : ""}</div>` : ""}
      ${head2(s.title, headSize(s.title, s.stat ? 130 : 172), s.hl)}
      ${s.subtitle ? `<div style="display:flex;font-size:32px;line-height:1.3;color:${C.text2};margin-top:24px">${esc(s.subtitle)}</div>` : ""}
    </div>` }),

  cover: (s, ctx) => frame({ ...ctx, photoMode: "full", footerRight: ctx.total > 1 ? "KAYDIR →" : ctx.date, inner: `
    <div style="display:flex;flex-direction:column;justify-content:flex-end;flex:1;padding-bottom:52px">
      ${ctx.eventLogo ? (ctx.eventLogo.tile
        ? `<div style="display:flex;align-self:flex-start;margin-bottom:36px;border-radius:22px;overflow:hidden;border:3px solid ${C.paper}"><img src="${ctx.eventLogo.uri}" style="width:${ctx.eventLogo.w}px;height:${ctx.eventLogo.h}px" /></div>`
        : `<div style="display:flex;align-self:flex-start;background:${ctx.eventLogo.chip};border:2px solid ${ctx.eventLogo.border};padding:20px 28px;border-radius:12px;margin-bottom:36px"><img src="${ctx.eventLogo.uri}" style="width:${ctx.eventLogo.w}px;height:${ctx.eventLogo.h}px" /></div>`) : ""}
      ${tag(ctx, s.kicker)}
      ${head(s.title, headSize(s.title, 150))}
      ${s.subtitle ? `<div style="display:flex;font-size:36px;line-height:1.35;color:${C.text2};margin-top:30px">${esc(s.subtitle)}</div>` : ""}
    </div>` }),

  text: (s, ctx) => frame({ ...ctx, photoMode: "band", footerRight: ctx.date, inner: `
    <div style="display:flex;flex-direction:column;justify-content:${ctx.photo ? "flex-end" : "center"};flex:1;padding-bottom:${ctx.photo ? 52 : 0}px">
      ${tag(ctx)}
      ${head(s.title, headSize(s.title, 100))}
      <div style="display:flex;flex-direction:column;margin-top:30px">
        ${s.body ? `<div style="display:flex;font-size:36px;line-height:1.42;color:${C.text2}">${esc(s.body)}</div>` : ""}
        ${(s.bullets ?? []).map((b) => `<div style="display:flex;gap:22px;margin-top:22px;align-items:flex-start">
          <div style="display:flex;width:14px;height:14px;margin-top:16px;background:${C.red}"></div>
          <div style="display:flex;flex:1;font-size:34px;line-height:1.36;color:${C.paper}">${esc(b)}</div></div>`).join("")}
      </div>
    </div>` }),

  stat: (s, ctx) => frame({ ...ctx, photoMode: "dim", footerRight: ctx.date, inner: `
    <div style="display:flex;flex-direction:column;justify-content:center;flex:1">
      ${tag(ctx, s.label)}
      <div style="display:flex;font-family:Head;font-weight:800;font-size:${s.value.length > 7 ? 220 : 300}px;line-height:0.9;color:${C.paper}">${esc(s.value)}</div>
      ${s.body ? `<div style="display:flex;font-size:36px;line-height:1.4;color:${C.text2};margin-top:40px">${esc(s.body)}</div>` : ""}
    </div>` }),

  table: (s, ctx) => frame({ ...ctx, photoMode: "dim", footerRight: ctx.date, inner: `
    <div style="display:flex;flex-direction:column;justify-content:center;flex:1">
      ${tag(ctx, s.label)}
      ${head(s.title ?? "", tableLayout(s).titleSize)}
      ${tableHtml(s)}
      ${s.note ? `<div style="display:flex;font-family:Body;font-size:24px;line-height:1.35;color:${C.text3};margin-top:34px">${cellText(s.note)}</div>` : ""}
    </div>` }),

  end: (s, ctx) => frame({ ...ctx, photoMode: "dim", footerRight: ctx.date, inner: `
    <div style="display:flex;flex-direction:column;justify-content:center;flex:1">
      ${tag(ctx)}
      ${head(s.title ?? "Sizce?", headSize(s.title ?? "", 120))}
      ${s.body ? `<div style="display:flex;font-size:36px;line-height:1.4;color:${C.text2};margin-top:30px">${esc(s.body)}</div>` : ""}
      <div style="display:flex;gap:16px;margin-top:60px">
        ${["KAYDET", "PAYLAŞ", "TAKİP ET"].map((x, i) => `<div style="display:flex;border:2px solid ${i === 2 ? C.red : C.paper};background:${i === 2 ? C.red : "transparent"};padding:16px 26px;font-family:Body;font-weight:700;font-size:24px;letter-spacing:2px;color:${C.paper}">${x}</div>`).join("")}
      </div>
    </div>` }),
};

/** Tek slayt -> JPEG Buffer */
export async function renderSlide(slide, ctx) {
  // Kullanıcı kararı (2026-11-22): yeni tasarım (v2) varsayılan; eski kapak yalnızca style: "v1" ile
  const tpl = (ctx.style !== "v1" && slide.type === "cover" ? T.cover2 : null) ?? T[slide.type] ?? T.text;
  const logo = await brandLogo();
  // Metin dizi içinde verilir: düz metinde satori-html her karakterde baştan tarıyor, büyük fotoğrafta çizim dakikalarca sürüyordu
  const svg = await satori(html([tpl(slide, { ...ctx, logo })]), { width: W, height: H, fonts: FONTS });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: W } }).render().asPng();
  return sharp(png).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}

// Slaytta fotoğrafın görünen kısmı: tam ekran düzende üstteki ~940px (altını başlık paneli kapatır), bant düzeninde üstteki 760px (alt kısmı uzun bir geçişle zemine erir).
// Fotoğraf bu görünen pencereye göre kırpılır: yatay fotoğraf gereksiz büyütülmez, kişiler kesilmez.
const VIS_FULL = 940, BAND_H = 760;

/** Fotoğrafı bw x bh pencereye kırp. focus (0-1 oran, görsel denetimden) varsa ana kişiler yatayda ortada, dikeyde fy oranında kalır. */
async function cropTo(buf, focus, bw, bh, fy) {
  const { data, info } = await sharp(buf).rotate().toBuffer({ resolveWithObject: true });
  if (!focus) return sharp(data).resize(bw, bh, { fit: "cover", position: "attention" }).toBuffer();
  const s = Math.max(bw / info.width, bh / info.height);
  const sw = Math.max(bw, Math.ceil(info.width * s)), sh = Math.max(bh, Math.ceil(info.height * s));
  const clamp = (v, max) => Math.min(Math.max(0, Math.round(v)), max);
  const left = clamp(focus.x * sw - bw / 2, sw - bw), top = clamp(focus.y * sh - bh * fy, sh - bh);
  return sharp(await sharp(data).resize(sw, sh, { fit: "fill" }).toBuffer()).extract({ left, top, width: bw, height: bh }).toBuffer();
}

// Fotoğraflar renkli (kullanıcı kararı, 2026-11-09): hafif kontrast, doygunluk biraz kısık; koyu zemin ve kırmızı vurgu ile uyumlu kalır
const style = (img) => img.modulate({ saturation: 0.92 }).linear(1.06, -6).jpeg({ quality: 84 }).toBuffer();

/** Ham foto -> { uri: 1080x1350 (fotoğraf üstteki görünen alanda, altı koyu zemin), bandUri: 1080x620 } renkli JPEG data URI */
async function toUri(buf, focus) {
  const top = await cropTo(buf, focus, W, VIS_FULL, 0.45);
  // Fotoğrafın alt kenarı zemine keskin girmesin: son ~420px yumuşak bir eğriyle (ease) zemin rengine erir
  const FADE = 420, steps = 12;
  const stops = Array.from({ length: steps + 1 }, (_, i) => { const t = i / steps; return `<stop offset="${t}" stop-color="${C.ink}" stop-opacity="${(t * t * (3 - 2 * t)).toFixed(3)}"/>`; }).join("");
  const fade = Buffer.from(`<svg width="${W}" height="${FADE}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient></defs><rect width="${W}" height="${FADE}" fill="url(#g)"/></svg>`);
  // composite sharp hattında en son uygulanır: önce birleştirip PNG al, renk/kontrast ayarı sonra
  const merged = await sharp({ create: { width: W, height: H, channels: 3, background: C.ink } }).composite([{ input: top, left: 0, top: 0 }, { input: fade, left: 0, top: VIS_FULL - FADE }]).png().toBuffer();
  const full = await style(sharp(merged));
  const band = await style(sharp(await cropTo(buf, focus, W, BAND_H, 0.5)));
  const whole = await style(sharp(await cropTo(buf, focus, W, H, 0.38)));
  return { fullUri: `data:image/jpeg;base64,${whole.toString("base64")}`, uri: `data:image/jpeg;base64,${full.toString("base64")}`, bandUri: `data:image/jpeg;base64,${band.toString("base64")}` };
}

/** Kapak slaytından 1080x1920 hikâye kartı: mürekkep zemin, kapak ortada, üstte küçük "YENİ PAYLAŞIM" etiketi. */
export async function renderStory(coverFile, outFile) {
  const SW = 1080, SH = 1920, top = Math.round((SH - H) / 2);
  const label = Buffer.from(`<svg width="${SW}" height="${top}" xmlns="http://www.w3.org/2000/svg">
    <rect x="${PAD}" y="${top - 92}" width="110" height="10" fill="${C.red}"/>
    <text x="${PAD}" y="${top - 40}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="26" letter-spacing="3" fill="${C.red}">YENİ PAYLAŞIM</text>
    <text x="${SW - PAD}" y="${top - 40}" text-anchor="end" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="24" letter-spacing="3" fill="${C.text3}">PROFİLDE</text>
  </svg>`);
  const buf = await sharp({ create: { width: SW, height: SH, channels: 3, background: C.ink } })
    .composite([{ input: coverFile, left: 0, top }, { input: label, left: 0, top: 0 }])
    .jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  fs.writeFileSync(outFile, buf);
  return outFile;
}

/**
 * Etkinlik logosunun oranı ve zemini. Kendi zemini olan logo rozetsiz karodur; saydam logo rozet ister, yoksa fotoğrafın üstünde kaybolur
 * (23 Aralık 2026, HYROX Helsinki: siyah amblem koyu fotoğrafta okunmadı). Açık renkli logo koyu, koyu renkli logo açık rozete konur.
 * round: yuvarlak kesilmiş Instagram profil resmi; rozetsiz, yuvarlak çerçeveyle.
 */
export async function logoBox(buf, round = false) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sum = 0, cnt = 0, transparent = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] > 128) { sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; cnt++; }
    if (data[i + 3] < 200) transparent++;
  }
  const light = cnt > 0 && sum / cnt > 150;
  // Dört köşesi aynı renk olan saydamsız logo: büyük kullanımda kutuya bu renkte kenar boşluğu konur (yazısı kenara yapışmasın)
  const kose = [0, info.width - 1, info.width * (info.height - 1), info.width * info.height - 1].map((i) => data.subarray(i * info.channels, i * info.channels + 4));
  const bg = kose.every((k) => k[3] > 200 && k.every((v, j) => Math.abs(v - kose[0][j]) <= 14)) ? `rgb(${kose[0][0]},${kose[0][1]},${kose[0][2]})` : "";
  return { uri: `data:image/png;base64,${buf.toString("base64")}`, ratio: info.width / info.height, round, nat: info.width, bg, tile: round || transparent / (info.width * info.height) < 0.02,
    chip: light ? C.ink : C.paper, border: light ? C.line : C.paper };
}

/**
 * Geri sayım hikâye kartı (1080x1920): "HYROX İSTANBUL'A / 7 / GÜN".
 * c: { kicker, number, unit, title, date, place, eventLogo?: {buf} }
 */
export async function renderCountdown(c, outFile) {
  const SW = 1080, SH = 1920;
  const L = await brandLogo();
  let logo = "";
  if (c.eventLogo?.buf) {
    const b = await logoBox(c.eventLogo.buf), w = Math.min(420, Math.round(b.ratio * 110));
    logo = `<div style="display:flex;align-self:flex-start;background:${b.tile ? C.paper : b.chip};border:2px solid ${b.tile ? C.paper : b.border};padding:18px 26px;border-radius:8px;margin-bottom:56px"><img src="${b.uri}" style="width:${w}px;height:${Math.round(w / b.ratio)}px" /></div>`;
  }
  const num = String(c.number);
  const markup = `<div style="display:flex;width:${SW}px;height:${SH}px;background:${C.ink};font-family:Body;color:${C.paper}"><div style="display:flex;flex-direction:column;width:${SW - 2 * PAD}px;height:${SH - 520}px;margin:260px ${PAD}px 260px ${PAD}px">
    <div style="display:flex">${logoHtml(L)}</div>
    <div style="display:flex;flex-direction:column;flex:1;justify-content:center">
      ${logo}
      <div style="display:flex;width:110px;height:10px;background:${C.red};margin-bottom:34px"></div>
      <div style="display:flex;font-weight:700;font-size:40px;letter-spacing:4px;color:${C.red}">${esc(trUpper(c.kicker))}</div>
      <div style="display:flex;align-items:flex-end;margin-top:10px">
        <div style="display:flex;font-family:Head;font-weight:800;font-size:${num.length > 2 ? 360 : 460}px;line-height:0.86;color:${C.paper}">${esc(num)}</div>
        <div style="display:flex;font-family:Head;font-weight:800;font-size:130px;line-height:1;color:${C.paper};margin-left:24px;margin-bottom:34px">${esc(trUpper(c.unit))}</div>
      </div>
      <div style="display:flex;margin-top:46px">${head(c.title, headSize(c.title, 110))}</div>
      <div style="display:flex;font-size:42px;color:${C.text2};margin-top:30px">${esc([c.date, c.place].filter(Boolean).join(" · "))}</div>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:34px;font-weight:600">
      <div style="display:flex">hibritportal</div>
      <div style="display:flex;color:${C.text3};font-size:28px;letter-spacing:3px">GERİ SAYIM</div>
    </div>
  </div></div>`;
  const svg = await satori(html([markup]), { width: SW, height: SH, fonts: FONTS });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: SW } }).render().asPng();
  const buf = await sharp(png).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  fs.writeFileSync(outFile, buf);
  return outFile;
}

/** Post (slayt listesi) -> dosyalar; dosya yollarını döner. post.photos: [{buf, credit}] (slayt sırasıyla, eksikse döngüsel) */
export async function renderPost(post, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const total = post.slides.length;
  const photos = [];
  for (const p of post.photos ?? []) photos.push(p.art ? { uri: `data:image/jpeg;base64,${p.buf.toString("base64")}`, plain: p.plain ? `data:image/jpeg;base64,${p.plain.toString("base64")}` : "", art: true } : { ...(await toUri(p.buf, p.focus)), credit: p.credit });
  // Etkinlik logosu kapakta belirgin gösterilir (kullanıcı isteği: daha büyük ve görünür).
  //  - Saydam zeminli logo: renk kontrastına göre açık ya da koyu rozet içinde, yükseklik 120px (geniş logolar en çok 520px)
  //  - Saydam olmayan kare/fotoğraf logo (ör. Instagram profil görseli): rozetsiz, köşeleri yuvarlatılmış 190px kare karo
  let eventLogo = null;
  if (post.eventLogo?.buf) {
    const b = await logoBox(post.eventLogo.buf, post.eventLogo.round);
    const w = b.round ? 160 : Math.min(520, Math.round(b.ratio * (b.tile ? 190 : 120))); // çok geniş logo kapaktan taşmasın
    eventLogo = { ...b, w, h: Math.round(w / b.ratio) };
  }
  const files = [];
  for (let i = 0; i < total; i++) {
    // Kullanıcı kuralı (2026-11-11): karoselde her slaytın fotoğrafı farklı; fotoğraf yetmezse slayt fotoğrafsız (tekrar yok)
    const photo = photos[i] ?? null;
    const location = [post.country, post.place].filter(Boolean).join(" · ").slice(0, 48);
    const buf = await renderSlide(post.slides[i], { style: post.style, location, cat: post.category, index: i + 1, total, source: post.source, date: post.dateLabel, photo, eventLogo: i === 0 && !photo?.plain ? eventLogo : null, hero: i === 0 ? heroLogo(photo, eventLogo, post.slides[0]) : null });
    const f = path.join(outDir, `${String(i + 1).padStart(2, "0")}.jpg`);
    fs.writeFileSync(f, buf);
    files.push(f);
  }
  return files;
}

/**
 * Millî/özel gün kartı (1080x1350, tek slayt): fotoğraf yok, sade tipografi.
 * c: { kicker, title, subtitle, mood: "anma" | "bayram", photo?: { buf, focus } }. Anma: kırmızı yok; bayram: kırmızı vurgu çizgisi.
 * Fotoğraf (elle seçilmiş, kamu malı arşiv fotoğrafı) üstte, yumuşak geçişle zemine erir; yazılar altta.
 */
export async function renderSpecial(c, outFile) {
  const L = await brandLogo();
  const ph = c.photo?.buf ? await toUri(c.photo.buf, c.photo.focus) : null;
  const accent = c.mood === "anma" ? C.paper : C.red;
  const markup = `<div style="display:flex;flex-direction:column;width:${W}px;height:${H}px;background:${C.ink};position:relative;font-family:Body;color:${C.paper}">
    ${ph ? photoLayer(ph, "full") : ""}
    <div style="display:flex;position:relative;padding:64px ${PAD}px 0 ${PAD}px">${logoHtml(L)}</div>
    <div style="display:flex;position:relative;flex-direction:column;flex:1;justify-content:${ph ? "flex-end" : "center"};padding:0 ${PAD}px ${ph ? 56 : 0}px ${PAD}px">
      <div style="display:flex;width:110px;height:${c.mood === "anma" ? 4 : 10}px;background:${accent};margin-bottom:38px"></div>
      <div style="display:flex;font-weight:700;font-size:34px;letter-spacing:5px;color:${c.mood === "anma" ? C.text2 : C.red};margin-bottom:30px">${esc(trUpper(c.kicker))}</div>
      ${head(c.title, Math.min(headSize(c.title, 130), ph ? 92 : 118))}
      <div style="display:flex;font-size:${ph ? 32 : 38}px;line-height:1.4;color:${C.text2};margin-top:${ph ? 26 : 40}px">${esc(c.subtitle)}</div>
    </div>
    <div style="display:flex;position:relative;padding:0 ${PAD}px 60px ${PAD}px">
      <div style="display:flex;font-family:Body;font-weight:600;font-size:28px;color:${C.paper}">${esc(BRAND.handle.replace(/^@/, ""))}</div>
    </div>
  </div>`;
  const svg = await satori(html([markup]), { width: W, height: H, fonts: FONTS });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: W } }).render().asPng();
  fs.writeFileSync(outFile, await sharp(png).jpeg({ quality: 92, mozjpeg: true }).toBuffer());
  return outFile;
}
