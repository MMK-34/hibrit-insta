// Geri sayım hikâyeleri: YALNIZCA büyük yarışlar için (kullanıcı kararı: küçük/salon yarışları yok; tarafsız haber kanalı).
// "HYROX İstanbul'a 7 gün", "Eurasia Throwdown kayıtlarının kapanmasına 3 gün" gibi 9:16 kart, hikâye olarak paylaşılır.
// Tarihler yalnızca yapılandırılmış kaynaklardan: sitenin yarış takvimi (cal/src/data/calendar.json, durumu "confirmed")
// ve circle21 resmî kayıtları. Model üretimi tarih yok.
import fs from "node:fs";
import { c21Days, circle21Events } from "./circle21.mjs";

// Büyük yarışlar (elle seçilmiş). Yalnızca bu adlarla eşleşen yarışlara geri sayım yapılır.
export const BIG_RACES = [
  /\bHYROX\b.*(İstanbul|Istanbul|İzmir|Izmir|Antalya|Ankara|World Championships?|Dünya Şampiyonası)/i,
  /Eurasia Throwdown/i,
  /Alsancak Team Series/i,
  /Battle of Anatolia/i,
  /İstanbul Maratonu|Istanbul Marathon|İstanbul Yarı Maratonu|Istanbul Half Marathon/i,
  /Runtalya/i,
  /Cappadocia Ultra[- ]?Trail|Kapadokya Ultra/i,
  /Kaçkar by UTMB|Kackar by UTMB/i,
  /Uludağ Premium Ultra|Uludag Premium Ultra/i,
  /Lycian Way Ultra|Likya Yolu Ultra/i,
  /Bodrum Yarı Maratonu|Bodrum Half Marathon/i,
  /CrossFit Open/i,
  /CrossFit Games\b/i,
  /Athens Throwdown|Tirana Throwdown|Belgrade Games/i,
];
const toTrTitle = (s) => String(s ?? "").toLocaleLowerCase("tr").replace(/(^|\s)(\p{L})/gu, (m, sp, c) => sp + c.toLocaleUpperCase("tr"));
// JS /i bayrağı Türkçe "İ"/"i" ve "I"/"ı" eşleştirmez: başlık düzeniyle iki kez denenir (G13)
export const isBigRace = (name) => {
  const nm = String(name ?? "");
  const title = toTrTitle(nm);
  return BIG_RACES.some((re) => re.test(nm) || re.test(title));
};
// Tamamı büyük harfli Türkçe adda ("SEYİRCİ BİLETİ", "KAYIT AÇILIŞI") /i bayrağı İ ve I'yı eşleştirmez: küçük harfli haline de bakılır
const inName = (re, name) => { const t = String(name ?? ""); return re.test(t) || re.test(t.toLocaleLowerCase("tr")); };
const isBig = (name) => isBigRace(name) && !inName(/spectator|seyirci|ticket|bilet/i, name);

// Yarış başlangıcına ve kayıt kapanışına kalan gün eşikleri
const START_DAYS = [30, 14, 7, 3, 1];
const REG_DAYS = [7, 3, 1];

const AY = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const trDate = (iso) => { const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`); return `${d.getUTCDate()} ${AY[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
// İstanbul'a göre bugünden o tarihe kalan gün
function daysUntil(iso) {
  const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Istanbul" }));
  const t0 = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).getTime();
  return Math.round((d - t0) / 864e5);
}
// seen anahtarında yıl ve Türkçe/ASCII farkı soyulur: "HYROX Istanbul" ve "HYROX İstanbul 2027" aynı yarış sayılır (G18)
export const countdownRaceKey = (name, start) => {
  const base = String(name ?? "")
    .toLocaleLowerCase("tr")
    .replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ş/g, "s").replace(/ü/g, "u")
    .replace(/\b(19|20)\d\d\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return `${base}|${String(start ?? "").slice(0, 10)}`;
};

/** Bugün eşiğe denk gelen geri sayımlar. Döner: [{ key, kicker, number, title, date, place, logoUrl }] */
export async function countdownsDue() {
  const races = [];
  try {
    const cal = JSON.parse(fs.readFileSync(new URL("../cal/src/data/calendar.json", import.meta.url), "utf8"));
    for (const e of cal.items ?? []) {
      if (e.status !== "confirmed" || !isBig(e.name) || !e.startDate) continue;
      races.push({ name: e.name, start: e.startDate, regTo: e.registration?.to ?? "", place: e.city ?? "", logoUrl: /^https:\/\//.test(e.logo ?? "") ? e.logo : "" });
    }
  } catch { /* takvim yoksa yalnızca circle21 */ }
  for (const e of await circle21Events().catch(() => [])) {
    if (!isBig(e.name) || !e.start) continue;
    const city = (e.address.match(/\d{5}\s+([^/,]+)\//) ?? [])[1]?.trim() ?? "";
    races.push({ name: e.name, ...c21Days(e), place: city, logoUrl: e.logo || "" });
  }
  // Aynı gün başlayan iki kayıttan aşaması yazılı olan ("Ad — online qualifier") önce gelir: doğru yazılanı çıksın
  const staged = (r) => /\s[—–-]\s/.test(r.name);
  races.sort((a, b) => String(a.start).slice(0, 10).localeCompare(String(b.start).slice(0, 10)) || staged(b) - staged(a));
  // Aynı yarış iki kaynakta: yılsız ad + başlangıç tarihine göre tekilleştir (G18)
  const seen = new Set(), out = [];
  for (const r of races) {
    const id = countdownRaceKey(r.name, r.start);
    // Eski biçim anahtar (G18 öncesi): state.countdowns içindeki eski kayıtlar da sayılsın, aynı gün eşik tekrar atılmasın
    const oldId = `${String(r.name ?? "").toLocaleLowerCase("tr").replace(/[^a-z0-9ğüşöçı]+/g, " ").trim()}|${r.start}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const ds = daysUntil(r.start);
    // Takvimde "Ad — kayıt açılışı / online qualifier / Final" biçiminde aşama kayıtları var: yazı aşamaya göre seçilir
    const [base, stage = ""] = String(r.name).split(/\s+[—–-]\s+/);
    const title = base.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const kicker = inName(/kayıt açılış|registration open/i, stage) ? "Kayıtların açılmasına"
      : inName(/qualifier|eleme/i, r.name) ? "Online elemeye"
      : /CrossFit Open/i.test(title) ? "Open'ın başlamasına"
      : "Yarışa";
    if (START_DAYS.includes(ds)) out.push({ key: `cd:${id}:start:${ds}`, oldKey: `cd:${oldId}:start:${ds}`, kicker, number: ds, title, date: trDate(r.start), place: r.place, logoUrl: r.logoUrl });
    if (r.regTo) {
      const dr = daysUntil(r.regTo);
      if (REG_DAYS.includes(dr)) out.push({ key: `cd:${id}:reg:${dr}`, oldKey: `cd:${oldId}:reg:${dr}`, kicker: "Kayıtların kapanmasına", number: dr, title, date: `Son kayıt: ${trDate(r.regTo)}`, place: r.place, logoUrl: r.logoUrl });
    }
  }
  // Günde tek hikaye var: süresi en az kalan (kayıt kapanışı dahil) önce
  return out.sort((a, b) => a.number - b.number);
}
