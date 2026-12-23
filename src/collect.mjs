// RSS/Atom toplama + makale metni çekme (yalnızca özetlemek için; yayına kopyalanmaz).
import { isForeignAthx } from "./guard.mjs";
import { safeGet, urlAllowed } from "./safe-net.mjs";
import { XMLParser } from "fast-xml-parser";
import { FEEDS, POSTING } from "./config.mjs";
import { isBigRace } from "./countdown.mjs";
import { decodeEntities, decodeHtml, feedText, pageDates, pageText } from "./article.mjs";

const UA = "Mozilla/5.0 (compatible; hibrit-portal-news/1.0)";
const MAX_BYTES = 2e6; // gövde üst sınırı ~2 MB
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@" });
const txt = (v) => (v == null ? "" : typeof v === "object" ? (v["#text"] ?? v["@href"] ?? "") : String(v));
const clean = (s = "") => decodeEntities(String(s).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

// SSRF koruması: safe-net.mjs (bağlantı anında IP denetimi, her yönlendirme adımı denetlenir, gövde ~2 MB ile sınırlı)
async function get(url, timeout = 15000) {
  const r = await safeGet(url, { timeout, maxBytes: MAX_BYTES, headers: { "user-agent": UA, accept: "*/*" } });
  if (!r?.ok || r.buf.subarray(0, 5).toString("latin1") === "%PDF-") return null;
  return decodeHtml(r.buf);
}

const FOREIGN_KEEP = /turk|türk|istanbul|antalya|cappadocia|kapadokya|world record|world champion|marathon majors?|(berlin|london|boston|chicago|new york( city)?|nyc|tokyo|sydney) marathon|utmb|western states|ironman world|kona|olympi/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isGNews = (u) => /^https?:\/\/news\.google\.com\//i.test(String(u ?? ""));

export async function collect() {
  const now = Date.now();
  const out = [];
  const report = {};
  const fetchFeed = async (f, retry = false) => {
    let xml = await get(f.url);
    if (!xml && retry) { await sleep(800); xml = await get(f.url); }
    if (!xml) { report[f.url] = "HATA"; return; }
    let doc;
    try { doc = parser.parse(xml); } catch { report[f.url] = "PARSE"; return; }
    const items = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? [];
    let n = 0;
    for (const it of [].concat(items).slice(0, 25)) {
      const title = clean(txt(it.title));
      let link = txt(it.link);
      if (Array.isArray(it.link)) link = txt(it.link.find((l) => l["@rel"] !== "self") ?? it.link[0]);
      const date = new Date(txt(it.pubDate) || txt(it.published) || txt(it.updated) || now);
      if (!title || !link || isNaN(date)) continue;
      const ageH = (now - date.getTime()) / 36e5;
      // Çekirdek kaynak (CrossFit/HYROX yayınları, federasyon): kota dolan günde kaçan haber ertesi gün de alınabilsin
      if (ageH > (f.core ? POSTING.coreMaxAgeHours : POSTING.maxAgeHours)) continue;
      // Google News başlıkları "Başlık - Yayın" biçiminde
      const src = it.source ? clean(txt(it.source)) : f.source;
      const t = f.source === "Google News" ? title.replace(/\s+-\s+[^-]+$/, "") : title;
      // Doğrudan RSS tam makaleyi taşıyor: sayfa GitHub'dan açılmasa da (The Barbell Spin 403) kaynak metni elde olur
      const full = isGNews(f.url) ? "" : feedText(txt(it["content:encoded"]) || txt(it.content));
      out.push({
        id: link.replace(/[?#].*$/, ""),
        title: t, url: link, source: src, feedCat: f.cat,
        date: date.toISOString(), ageH: Math.round(ageH),
        snippet: clean(txt(it.description) || txt(it.summary)).slice(0, 400),
        ...(f.foreign ? { foreign: true } : {}),
        ...(f.core ? { core: true } : {}),
        ...(full.length >= 400 ? { feedText: full } : {}),
      });
      n++;
    }
    report[f.url] = n;
  };
  // 26 Google News RSS isteği tek anda ateşlenince aynı runner IP'sinden 429/HATA dönüyordu (G17, 27 Kas);
  // doğrudan RSS'ler paralel, Google News ise 3'lü küçük gruplar + kısa aralıkla çekilir.
  const direct = FEEDS.filter((f) => !isGNews(f.url));
  const gnews = FEEDS.filter((f) => isGNews(f.url));
  await Promise.all([
    ...direct.map((f) => fetchFeed(f, false)),
    (async () => {
      for (let i = 0; i < gnews.length; i += 3) {
        if (i) await sleep(250);
        await Promise.all(gnews.slice(i, i + 3).map((f) => fetchFeed(f, true)));
      }
    })(),
  ]);
  return { items: uniqueNews(out), report };
}

/**
 * Aynı başlığı farklı kaynaklardan tekilleştirir. Google News kopyası ağ sırasına göre önce gelebiliyor: temel kaynağın (core) ve tam metinli akışın
 * kopyası öne alınır ki önemli haber işareti ve makale metni kaybolmasın.
 */
export function uniqueNews(list) {
  const seen = new Map();
  return [...list].sort((a, b) => Number(!!b.core) - Number(!!a.core) || Number(!!b.feedText) - Number(!!a.feedText)).filter((x) => {
    // Yabancı dergi süzgeci tekilleştirmeden önce: elenen aday başlığı "görüldü" sayılıp başka geçerli kaynağı engellemesin (Codex incelemesi)
    // Ham metin (/i: "Istanbul", "IRONMAN") ve tr küçük harf ("İstanbul" -> "istanbul") birlikte denenir (Antigravity incelemesi)
    const fk = `${x.title} ${x.snippet}`;
    if (x.foreign && !FOREIGN_KEEP.test(fk) && !FOREIGN_KEEP.test(fk.toLocaleLowerCase("tr"))) return false;
    const k = x.title.toLowerCase().replace(/[^a-z0-9ğüşıöç]/g, "").slice(0, 60);
    const kept = seen.get(k) ?? seen.get(x.id);
    if (kept) { if (x.feedText && !kept.feedText) kept.feedText = x.feedText; return false; }
    seen.set(k, x); seen.set(x.id, x);
    // Yabancı koşu/triatlon dergileri (foreign: true): Türk bağı ya da dünya çapında büyük etkinlik yoksa aday olmaz.
    // Bu akışlar günde onlarca ABD/İngiltere kişisel hikâyesi getiriyor, seçim listesini dolduruyor ve sonra eleniyordu (Antigravity önerisi, 2026-12-20).
    // Kullanıcı kuralı: yurt dışı ATHX haberleri aday bile olmaz (API harcanmasın)
    return !isForeignAthx(`${x.title} ${x.snippet}`);
  }).sort((a, b) => b.date.localeCompare(a.date));
}

/** Seçilen haberin makale metni (özet doğruluğu için). Google News linkleri yönlendirmeli; olmazsa snippet kullanılır. */
/**
 * Google News RSS bağlantısını (news.google.com/rss/articles/...) yayıncının asıl adresine çözer.
 * Bu bağlantılar JS ile yönlendirir: düz fetch sayfa metni vermez, doğrulayıcı da açamaz (url_too_long).
 * Yöntem: makale sayfasındaki imza (data-n-a-sg) ve zaman damgası (data-n-a-ts) ile Google'ın batchexecute ucu.
 * Yalnızca sabit news.google.com adresine istek atılır. Hata ya da beklenmeyen yanıtta özgün URL döner.
 */
export async function resolveNewsUrl(url) {
  const m = String(url ?? "").match(/^https:\/\/news\.google\.com\/(?:rss\/)?articles\/([A-Za-z0-9_-]+)/);
  if (!m) return url;
  const id = m[1];
  const headers = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "accept-language": "tr-TR,tr;q=0.9" };
  try {
    const page = await fetch(`https://news.google.com/rss/articles/${id}`, { headers, signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.text() : ""));
    const sg = page.match(/data-n-a-sg="([^"]+)"/)?.[1], ts = page.match(/data-n-a-ts="(\d+)"/)?.[1];
    if (!sg || !ts) return url;
    const req = [[["Fbv4je", JSON.stringify(["garturlreq", [["X", "X", ["X", "X"], null, null, 1, 1, "US:en", null, 1, null, null, null, null, null, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], id, Number(ts), sg]), null, "generic"]]];
    const r = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", {
      method: "POST", headers: { ...headers, "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `f.req=${encodeURIComponent(JSON.stringify(req))}`, signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return url;
    const t = await r.text();
    const j = JSON.parse(t.slice(t.indexOf("\n\n") + 2));
    const out = JSON.parse(j?.[0]?.[2] ?? "null")?.[1];
    // Yalnızca geçerli, herkese açık https adresi kabul edilir
    if (typeof out === "string" && /^https:\/\//.test(out) && URL.canParse(out) && urlAllowed(out, { allowHttp: false }) && !/news\.google\.com/.test(out)) return out;
  } catch { /* çözülemedi: özgün URL */ }
  return url;
}

/** Makale sayfası: { text, published, modified } (tarihler ISO, yoksa ""). Açılmazsa hepsi boş. */
export async function articlePage(url) {
  const page = await get(url, 20000);
  const out = page ? { text: pageText(page), ...pageDates(page) } : { text: "", published: "", modified: "" };
  if (out.text.length < 400) { const f = await feedTextFor(url).catch(() => ""); if (f.length > out.text.length) out.text = f; }
  return out;
}
/** Sayfası sunucuya açılmayan yayının (The Barbell Spin 403) metni kendi haber akışından alınır; akışta yoksa "". */
async function feedTextFor(url) {
  const bare = (u) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}`; } catch { return ""; } };
  const k = bare(url), host = k.split("/")[0];
  const f = host ? FEEDS.find((x) => !isGNews(x.url) && bare(x.url).split("/")[0] === host) : null;
  const xml = f ? await get(f.url) : "";
  if (!xml) return "";
  const it = [].concat(parser.parse(xml)?.rss?.channel?.item ?? []).find((x) => bare(txt(x.link)) === k);
  return it ? feedText(txt(it["content:encoded"])) : "";
}
export const articleText = async (url) => (await articlePage(url)).text;

/**
 * Yarış takvimi (portalın calendar.json'u): yaklaşan yarışlar duyuru adayı olur.
 * Türkiye'deki yarışlar 30 gün, diğerleri 10 gün önceden aday. Kaynak: CALENDAR_URL ya da ../src/data/calendar.json
 */
export async function upcomingEvents() {
  let data = null;
  if (process.env.CALENDAR_URL) {
    try { const r = await fetch(process.env.CALENDAR_URL, { signal: AbortSignal.timeout(20000) }); if (r.ok) data = await r.json(); } catch {}
  }
  if (!data) {
    try {
      const fs = await import("node:fs");
      for (const rel of ["../cal/src/data/calendar.json", "../../src/data/calendar.json"]) {
        const u = new URL(rel, import.meta.url);
        if (fs.existsSync(u)) { data = JSON.parse(fs.readFileSync(u, "utf8")); break; }
      }
      if (!data) return [];
    } catch { return []; }
  }
  const now = Date.now();
  return (data.items ?? []).filter((e) => {
    const d = (new Date(e.startDate).getTime() - now) / 864e5;
    const tr = /t[uü]rk/i.test(e.country ?? "");
    // Yalnızca kesinleşmiş yarışlar (G9: "expected" kayıt yanlış ad/tarihle aday oluyordu)
    if (e.status !== "confirmed") return false;
    if (e.stale && e.source === "hyrox" && !e.localDate) return false; // eski yöntemle yazılmış, 1 gün erken kayıt
    if (!e.city || !e.name) return false; // bozuk kayıt (G10: iF3 city undefined)
    if (/athx/i.test(e.name) && !tr) return false; // kullanıcı kuralı: yurt dışı ATHX aday olmaz
    // Kullanıcı kuralı: salon (box) içi yarışmalar ve simülasyonlar duyurulmaz (circle21.mjs:143 ile uyumlu; takvim üzerinden sızıntı engeli)
    // tr küçük harf + aksan silme: "SİMÜLASYON", "Simulasyon", "İN-HOUSE" da yakalanır (C21 incelemesi)
    if (/\bbox\b|simulation|simulasyon|in-?house|50%/.test(`${e.name} ${e.instagram ?? ""}`.toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i"))) return false;
    // Kullanıcı kuralı: koşudan yalnızca büyük ve popüler yarışlar. Takvimdeki küçük koşu/trail kayıtları (sitede görünür) bota aday olmaz (BF1-5)
    // Antigravity incelemesi: dünya maraton majorları da kabul; büyük harfli adlar (İSTANBUL YARI MARATONU) Türkçe başlık düzenine çevrilip denenir
    if (["kosu", "trail"].includes(e.type)) {
      const nm = String(e.name ?? "");
      const major = /(berlin|londra|london|boston|chicago|new york|tokyo|sidney|sydney) (maratonu|marathon)/i.test(nm);
      if (!major && !isBigRace(nm)) return false;
    }
    return d >= 0 && d <= (tr ? 30 : 10);
  }).map((e) => ({
    id: `cal:${e.id}`,
    eventName: e.name ?? "", // tekrar kontrolü için (run.mjs: takip serisi / son paylaşımlar)
    title: `Yaklaşan yarış: ${e.name} (${e.city}, ${e.country}) ${e.startDate}${e.endDate && e.endDate !== e.startDate ? ` – ${e.endDate}` : ""}`,
    url: e.url || e.sourceUrl || "", source: "Yarış takvimi", feedCat: e.type === "hyrox" ? "hyrox" : e.type === "crossfit" ? "crossfit" : e.type === "kosu" ? "kosu" : e.type === "trail" ? "doga" : "genel",
    date: new Date().toISOString(), ageH: 0,
    snippet: `Etkinlik: ${e.name}. Şehir: ${e.city}, ${e.country}. Tarih: ${e.startDate}${e.endDate ? ` - ${e.endDate}` : ""}. Durum: ${e.status ?? "?"}. Kayıt/bilgi: ${e.url || e.sourceUrl || "-"}`,
    text: "",
    calSource: e.sourceUrl || "",
  }));
}

// ---- CrossFit resmî kurs takvimi (Level 1, Level 2 vb.): cms-api.crossfit.com/seminars/geojson ----
// Türkiye ve Türkiye'den kolay gidilen yakın ülkeler. Yalnızca aktif, herkese açık, yüz yüze ve ileri tarihli kurslar.
const COURSE_COUNTRIES = { TR: "Türkiye", GR: "Yunanistan", BG: "Bulgaristan", CY: "Kıbrıs", AE: "BAE", GE: "Gürcistan", AZ: "Azerbaycan" };
const CITY_TR = { Athens: "Atina", Thessaloniki: "Selanik", Dubai: "Dubai", "Abu Dhabi": "Abu Dabi", Tbilisi: "Tiflis", Baku: "Bakü", Sofia: "Sofya", Nicosia: "Lefkoşa", Limassol: "Limasol", Istanbul: "İstanbul", Izmir: "İzmir", Ankara: "Ankara", Antalya: "Antalya" };
export async function crossfitCourses() {
  try {
    const r = await safeGet("https://cms-api.crossfit.com/seminars/geojson?expand=location", { timeout: 30000, maxBytes: 8e6, headers: { "user-agent": UA } });
    if (!r?.ok) return [];
    const j = JSON.parse(r.buf.toString("utf8"));
    const now = Date.now();
    return (j?.seminars?.features ?? []).map((f) => f.properties ?? {})
      .filter((p) => COURSE_COUNTRIES[p.country] && p.status === "Active" && !p.is_private && !p.is_online && p.start_date && Date.parse(p.start_date) > now)
      .map((p) => ({
        id: p.id, course: String(p.name ?? "").split(",")[0].replace(/\s+-\s+[^-]+$/, "").trim(), cityEn: p.city, city: CITY_TR[p.city] ?? p.city, country: p.country, countryTr: COURSE_COUNTRIES[p.country],
        host: String(p.location_name ?? "").trim(), start: p.start_date.slice(0, 10), end: String(p.end_date ?? p.start_date).slice(0, 10),
        url: /^https:\/\//.test(p.seminar_url ?? "") ? p.seminar_url : "https://www.crossfit.com/courses-near-you", price: p.price ?? "", language: p.language ?? "",
        published: p.date_published ?? "", waitlisted: !!p.is_waitlisted,
      }))
      .sort((a, b) => a.start.localeCompare(b.start));
  } catch { return []; }
}

/** Son 10 günde yayımlanan Türkiye/yakın ülke CrossFit kursları: duyuru adayı (Türkiye'dekiler öncelikli). */
export async function courseCandidates() {
  const list = await crossfitCourses();
  const cutoff = Date.now() - 10 * 864e5;
  // Tekil duyuru yalnızca Türkiye'deki kurslar: yurt dışı kurslar rutin, editör reddediyor; onlar aylık kurs tablosunda yer alır
  return list.filter((c) => Date.parse(c.published) > cutoff && c.country === "TR").map((c) => ({
    id: `cfcourse:${c.id}`, eventName: `${c.course} ${c.city}`,
    title: `${c.course}: ${c.city} (${c.countryTr}), ${c.start}${c.end !== c.start ? ` - ${c.end}` : ""}, ev sahibi ${c.host}`,
    url: c.url, source: "CrossFit kurs takvimi", feedCat: "crossfit", date: new Date().toISOString(), ageH: 0,
    snippet: `Resmî CrossFit kurs takvimine eklenen kurs. Kurs: ${c.course}. Şehir: ${c.city}, ${c.countryTr}. Tarih: ${c.start}${c.end !== c.start ? ` - ${c.end}` : ""}. Ev sahibi salon: ${c.host}. Ücret: ${c.price || "-"}. Dil: ${c.language || "-"}. Kayıt: ${c.url}`,
    text: "",
  }));
}
