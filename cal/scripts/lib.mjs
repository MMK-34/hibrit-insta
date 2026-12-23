// Ortak yardımcılar: zaman aşımlı fetch, yeniden deneme, son-sağlam-veri koruma, slug.
import fs from "node:fs";
import path from "node:path";

export const UA = "Mozilla/5.0 (compatible; hibrit-portal-news/1.0)"; // botun genel adı; kişisel e-posta dış sitelere gönderilmez

export async function fetchJson(url, { timeout = 20000, retries = 2, headers = {} } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/json,text/html;q=0.8,*/*;q=0.5", ...headers }, signal: ctl.signal });
      clearTimeout(t);
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) return { ok: false, status: r.status, body: null };
      const ct = r.headers.get("content-type") ?? "";
      const body = ct.includes("json") ? await r.json() : await r.text();
      return { ok: true, status: r.status, body };
    } catch (e) {
      clearTimeout(t);
      lastErr = e;
      await sleep(1500 * (i + 1));
    }
  }
  return { ok: false, status: 0, body: null, error: String(lastErr) };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function slugify(s) {
  return String(s).toLowerCase()
    .replace(/ş/g, "s").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

/** Yeni veri boş/az ise eski veriyi koru; aksi hâlde yaz. Değişiklik olup olmadığını döner. */
export function writeIfBetter(file, next, { minItems = 1, listKey = "items" } = {}) {
  const prev = readJson(file, null);
  const nextList = next[listKey] ?? [];
  if (nextList.length < minItems && prev && (prev[listKey] ?? []).length >= minItems) {
    console.warn(`[keep] ${path.basename(file)}: yeni veri yetersiz (${nextList.length}), son sağlam veri korunuyor.`);
    return false;
  }
  const a = JSON.stringify({ ...prev, updated: undefined }), b = JSON.stringify({ ...next, updated: undefined });
  if (a === b) { console.log(`[same] ${path.basename(file)}: değişiklik yok.`); return false; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
  console.log(`[write] ${path.basename(file)}: ${nextList.length} kayıt.`);
  return true;
}

/** HTML içinden JSON-LD bloklarını çıkar */
export function jsonLdFrom(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) { try { const j = JSON.parse(m[1].trim()); out.push(...(Array.isArray(j) ? j : j["@graph"] ? j["@graph"] : [j])); } catch {} }
  return out;
}

export function isoDate(v) {
  if (!v) return undefined;
  // "2026-12-10T00:00:00+01:00" UTC'ye çevrilince 9 Aralık oluyordu (G16 30 Kas: HYROX tarihleri 1 gün erken).
  // Kaynak yerel takvim tarihi yazıyorsa onu olduğu gibi al.
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v).trim());
  if (m) return isNaN(Date.parse(m[1])) ? undefined : m[1];
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

const STAMP = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(?:Z|\+00(?::?00)?)$/;
/**
 * HYROX takvimi: yarışın yerel ilk ve son günü [başlangıç, bitiş].
 * hyresult yerel gece yarısını UTC damgasıyla veriyor: "2027-01-27 23:00:00+00" = Verona'da 28 Ocak 00.00. İlk 10 karakter alınınca tarih 1 gün
 * erken çıkıyordu (HYROX Melbourne postu 9-13 Aralık yerine 8-13 Aralık yazdı). Bitiş damgası da son günün ertesi gece yarısıdır.
 */
export function localRange(start, end) {
  const a = STAMP.exec(String(start ?? "").trim()), b = STAMP.exec(String(end ?? "").trim());
  // UTC+1..+13'te yerel gece yarısı önceki günün 11.00-23.59'una, UTC-10..0'da aynı günün 00.00-10.59'una düşer
  const day = (m, back = 0) => new Date(Date.parse(`${m[1]}T00:00:00Z`) + ((Number(m[2]) >= 11 ? 1 : 0) - back) * 864e5).toISOString().slice(0, 10);
  if (!a || a[3] !== "00") return [isoDate(start), isoDate(end ?? start)];
  const s = day(a);
  if (!b) return [s, isoDate(end) ?? s];
  // Yaz saati geçişinde saat 1 oynar (Las Vegas 07.00 -> 06.00); bunun dışındaki saat gerçek bitiş saatidir
  const gap = Math.abs(Number(b[2]) - Number(a[2])), midnight = b[3] === "00" && Math.min(gap, 24 - gap) <= 1;
  const e = midnight ? day(b, 1) : b[1];
  return [s, e < s ? s : e];
}

/** UTC damgasının o saat dilimindeki günü. end: gece yarısı biten kayıt önceki gün sayılır (20 Şubat 00.00 = 19 Şubat sonu). */
export function dayIn(v, timeZone, { end = false } = {}) {
  if (!v || !/\d{2}:\d{2}/.test(String(v))) return isoDate(v);
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? undefined : new Date(t - (end ? 60e3 : 0)).toLocaleDateString("en-CA", { timeZone });
}
