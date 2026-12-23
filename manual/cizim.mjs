// Fotoğrafsız kapaklar için kendi çizimlerimiz, bot tasarımının renk ve yazı tipleriyle (kullanıcı isteği 2026-12-23: habersiz günde "aynı bizim tarzımızda" görsel).
// Kullanım: çizimi manual/work/ altına yaz, posts.json'da fotoğrafı { file, id: "cizim:...", credit: "Hibrit Portal", art: true } olarak ver.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";

const FONTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fonts"), W = 1080, H = 1350;
const C = { ink: "#0e0f12", paper: "#f3efe7", red: "#e8321e", mute: "#8e897f", line: "#2a2c31", cell: "#1d1f25", soft: "#5a2018", steel: "#4a4c52" };
const MONTHS = ["OCAK", "ŞUBAT", "MART", "NİSAN", "MAYIS", "HAZİRAN", "TEMMUZ", "AĞUSTOS", "EYLÜL", "EKİM", "KASIM", "ARALIK"];
const HEAD = 'font-family="Big Shoulders Display" font-weight="800"', TEXT = 'font-family="Inter" font-weight="600"';
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const draw = (body) => sharp(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${C.ink}"/>${body}</svg>`,
  { font: { fontFiles: ["BigShouldersDisplay-ExtraBold.ttf", "Inter-700.ttf", "Inter-600.ttf"].map((f) => path.join(FONTS, f)), loadSystemFonts: false } }).render().asPng()).jpeg({ quality: 95 }).toBuffer();

/** "2027-01-28".."2027-01-31" -> o günlerin kümesi. ranges: [[ilk, son], ...] */
const daySet = (ranges) => new Set(ranges.flatMap(([a, b]) => { const out = []; for (let t = Date.parse(a); t <= Date.parse(b ?? a); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; }));

/** Altı aylık takvim ızgarası. races: kırmızı günler (yarış), online: koyu kırmızı günler (çevrim içi dönem); ikisi de [[ilk gün, son gün], ...]. Döner: jpeg. */
export function calendarArt(year, firstMonth, races, online = []) {
  const red = daySet(races), soft = daySet(online), s = 28, g = 5, bw = 7 * s + 6 * g, gap = (W - 180 - 3 * bw) / 2;
  let o = "";
  for (let k = 0; k < 6; k++) {
    const first = new Date(Date.UTC(year, firstMonth - 1 + k, 1)), y = first.getUTCFullYear(), m = first.getUTCMonth(), lead = (first.getUTCDay() + 6) % 7, x0 = 90 + (k % 3) * (bw + gap), y0 = 172 + Math.floor(k / 3) * 262;
    o += `<text x="${x0}" y="${y0}" ${HEAD} font-size="38" fill="${C.paper}">${MONTHS[m]}</text>`;
    for (let d = 1; d <= new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); d++) {
      const c = lead + d - 1, key = new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
      o += `<rect x="${x0 + (c % 7) * (s + g)}" y="${y0 + 18 + Math.floor(c / 7) * (s + g)}" width="${s}" height="${s}" rx="6" fill="${red.has(key) ? C.red : soft.has(key) ? C.soft : C.cell}"/>`;
    }
  }
  const note = (x, fill, t) => `<rect x="${x}" y="674" width="20" height="20" rx="5" fill="${fill}"/><text x="${x + 32}" y="691" ${TEXT} font-size="21" fill="${C.mute}">${t}</text>`;
  return draw(o + note(90, C.red, "yarış günü") + (soft.size ? note(262, C.soft, "çevrim içi dönem") : ""));
}

/** Halterde üç plaka: [[büyük yazı, küçük yazı], ...]; ilki kırmızı. Döner: jpeg. */
export function plateArt(plates) {
  const y = 500, r = 158;
  return draw(`<rect x="0" y="${y - 11}" width="${W}" height="22" fill="#3a3c42"/>${plates.slice(0, 3).map(([big, small], i) => {
    const x = 218 + i * 322, hot = i === 0;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="#17191e" stroke="${hot ? C.red : C.steel}" stroke-width="10"/><circle cx="${x}" cy="${y}" r="${r - 26}" fill="none" stroke="${C.line}" stroke-width="3"/>`
      + `<text x="${x}" y="${y + 6}" text-anchor="middle" ${HEAD} font-size="78" fill="${C.paper}">${esc(big)}</text><text x="${x}" y="${y + 58}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="25" letter-spacing="2" fill="${hot ? C.red : C.mute}">${esc(small)}</text>`;
  }).join("")}`);
}
