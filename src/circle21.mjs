// circle21: CrossFit / fonksiyonel fitness yarışlarının resmî kayıt platformu (circle21.events). Herkese açık API.
// Türkiye'deki yarışların RESMÎ adı, başlangıç/bitiş tarihleri, kayıt tarihleri, ücret, adres ve organizatör Instagram'ı buradan alınır.
// İki kullanım:
//  1) circle21Candidates(): yeni duyurulan ya da kaydı kapanmak üzere olan Türkiye yarışları haber adayı olur.
//  2) circle21Reference(text): bir haber Türkiye'deki bir yarıştan bahsediyorsa eşleşen resmî kayıt yazara ve doğrulayıcıya verilir
//     (ör. "Kuşadası'nda CrossFit şampiyonası" haberi = ALSANCAK TEAM SERIES 2026).
import { nameInText } from "./event-match.mjs";
import { safeGet } from "./safe-net.mjs";

const API = "https://api.circle21.events/api/competition";
const COUNTRIES = new Set(["TR", "CY"]);
// Yakın ülkeler (kullanıcı kararı 2026-12-20: Türk sporcuların gittiği Balkan yarışları; Codex + Antigravity önerisi).
// Yalnızca haber adayı olur (yeni duyuru ve son kayıt alarmı); geri sayım, referans eşleştirme ve Instagram izleme Türkiye listesinde kalır.
export const NEAR_COUNTRIES = { GR: "Yunanistan", BG: "Bulgaristan", AL: "Arnavutluk", RS: "Sırbistan", RO: "Romanya", MK: "Kuzey Makedonya", ME: "Karadağ", GE: "Gürcistan" };
const UA = "Mozilla/5.0 (compatible; hibrit-portal-news/1.0)";

const strip = (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
// Tarih, yarışın kendi ülkesindeki gündür. Bitiş ve son kayıt gece yarısı verildiyse (20 Şubat 00.00) son gün bir öncekidir (19 Şubat).
const ZONE = { CY: "Asia/Nicosia", GR: "Europe/Athens", BG: "Europe/Sofia", AL: "Europe/Tirane", RS: "Europe/Belgrade", RO: "Europe/Bucharest", MK: "Europe/Skopje", ME: "Europe/Podgorica", GE: "Asia/Tbilisi",
  GB: "Europe/London", IE: "Europe/Dublin", PT: "Europe/Lisbon", AE: "Asia/Dubai" };
// Kaydın kendi saat dilimi varsa o geçerlidir. Listede olmayan ülke (elle istenen yarış) Orta Avrupa saatindedir; Türkiye ve ülkesi yazılmayan kayıt İstanbul
const okZone = (tz) => { try { return !!new Intl.DateTimeFormat("tr-TR", { timeZone: tz }); } catch { return false; } };
const zoneOf = (e) => e?.tz ?? ZONE[e?.country] ?? (!e?.country || e.country === "TR" ? "Europe/Istanbul" : "Europe/Berlin");
const local = (iso, e, last, loc, opt) => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? "" : new Date(t - (last ? 60e3 : 0)).toLocaleDateString(loc, { timeZone: zoneOf(e), ...opt }); };
const LONG = { day: "numeric", month: "long", year: "numeric" };
const day = (iso, e) => local(iso, e, false, "tr-TR", LONG);
/** Son gün. from: başlangıç; ikisi de aynı gece yarısı verilen tek günlük yarışta son gün başlangıçtan önceye düşmez. */
const lastDay = (iso, e, from) => { const end = local(iso, e, true, "sv-SE"), start = local(from, e, false, "sv-SE"); return end && start && end < start ? day(from, e) : local(iso, e, true, "tr-TR", LONG); };
const span = (from, to, e) => `${day(from, e)} - ${lastDay(to, e, from)}`;
/** Geri sayım için yerel günler (YYYY-AA-GG): başlangıç ve son kayıt günü. */
export const c21Days = (e) => ({ start: local(e?.start, e, false, "sv-SE"), regTo: local(e?.regTo, e, true, "sv-SE") });

async function page(params) {
  try {
    const r = await safeGet(`${API}?${params}&public=1&published=1`, { timeout: 25000, maxBytes: 12e6, headers: { "user-agent": UA, accept: "application/json" }, allowHttp: false });
    if (!r?.ok) return [];
    return JSON.parse(r.buf.toString("utf8"))?.data ?? [];
  } catch { return []; }
}

let cache = null, raw = null;
const rawLists = () => (raw ??= Promise.all([page("upcoming=1&page=1&per_page=200"), page("live=1&page=1&per_page=100"), page("finished=1&page=1&per_page=100")]));
/** Türkiye (ve KKTC) yarışları: yaklaşan + canlı + son bitenler. Tek çalışmada bir kez çekilir. */
export async function circle21Events() {
  if (cache) return cache;
  const lists = await rawLists();
  const seen = new Set();
  cache = lists.flat().filter((d) => d && COUNTRIES.has(d.country) && !seen.has(d.id) && seen.add(d.id)).map(toEvent);
  return cache;
}
/** Bütün ülkelerin yarışları (aynı istekten, ek istek yok). Yalnızca adıyla ya da organizatör hesabıyla kesin eşleşen habere referans olur. */
async function circle21AllEvents() {
  const seen = new Set();
  return (await rawLists()).flat().filter((d) => d && !seen.has(d.id) && seen.add(d.id)).map(toEvent);
}
/** Yakın ülke (Balkanlar, Gürcistan) yarışları; aynı istekten süzülür, ek istek yok. */
export async function circle21NearEvents() {
  const lists = await rawLists();
  const seen = new Set();
  return lists.flat().filter((d) => d && NEAR_COUNTRIES[d.country] && !seen.has(d.id) && seen.add(d.id)).map(toEvent);
}

/** Tek bir circle21 yarışı (kimliğiyle). Listelerde görünmeyen (kaydı henüz açılmamış) yarışlar için. */
export async function circle21ById(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id ?? ""))) return null;
  try {
    const r = await safeGet(`${API}/${id}`, { timeout: 25000, maxBytes: 4e6, headers: { "user-agent": UA, accept: "application/json" }, allowHttp: false });
    if (!r?.ok) return null;
    const j = JSON.parse(r.buf.toString("utf8"));
    const d = j?.data ?? j;
    return d?.id && d.public ? toEvent(d) : null;
  } catch { return null; }
}

function toEvent(d) {
  return {
    id: d.id, name: String(d.name ?? "").replace(/\s+/g, " ").trim(), slug: d.slug,
    url: `https://circle21.app/${d.slug}`, // 2026-12-28: site circle21.app'e taşındı, eski /events/<ad> adresi 404 veriyor
    start: d.date_from, end: d.date_to, regFrom: d.registration_from, regTo: d.registration_to,
    fee: d.entry_fee_value ? `${Number(d.entry_fee_value)} ${d.entry_fee_currency ?? ""}`.trim() : "",
    address: strip(d.competition_address), instagram: d.instagram ?? "", website: d.website ?? "",
    organizer: strip(d.organized_by).slice(0, 400), info: strip(d.info).slice(0, 2500),
    published: d.published_at ?? d.created_at, onsite: !!d.onsite, country: d.country, tz: d.timezone && !/^(?:etc\/)?(?:utc|gmt)/i.test(d.timezone) && okZone(d.timezone) ? d.timezone : undefined, // UTC: seçilmemiş alan, ülkenin saati geçerli
    // Yarış logosu: önce özgün yükleme (media/logo), yoksa küçük önizleme
    logo: (d.media ?? []).find((m) => m.collection_name === "logo")?.original_url || d.logo || "",
    // Organizatörün yüklediği kapak/galeri görselleri (etkinlik fotoğrafı adayı; görsel denetimden geçer)
    images: [...new Set([...(d.media ?? []).filter((m) => ["cover", "gallery", "images", "photos"].includes(m.collection_name) && /\.(jpe?g|png|webp)$/i.test(m.original_url ?? "")).map((m) => m.original_url), d.cover].filter((u) => /^https:\/\//.test(u ?? "")))].slice(0, 6),
  };
}

/** Organizatörün Instagram hesabı: yalnızca yapılandırılmış "instagram" alanından, doğrulanmış kullanıcı adı. */
export function c21Handle(e) {
  const m = String(e?.instagram ?? "").match(/^https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9_.]{2,30})\/?(?:\?.*)?$/);
  return m ? m[1] : "";
}

/** Kaydın bugünkü durumu. Model tarihten çıkarmaya çalışmasın: kaydı 1 Aralık'ta açılan yarışa "kayıt bilgisi henüz paylaşılmadı" yazıldı (2026-12-28). */
export function c21RegState(e, now = Date.now()) {
  const from = Date.parse(e?.regFrom ?? ""), to = Date.parse(e?.regTo ?? "");
  if (to < now) return `kapandı (${lastDay(e.regTo, e)})`;
  if (from > now) return `henüz açılmadı, ${day(e.regFrom, e)} tarihinde açılıyor`;
  if (from <= now) return to >= now ? `açık, son gün ${lastDay(e.regTo, e)}` : "açık";
  return "";
}
const regLines = (e) => [e.regFrom || e.regTo ? `Kayıt dönemi: ${span(e.regFrom, e.regTo, e)}` : "", c21RegState(e) ? `Kayıt durumu (bugün): ${c21RegState(e)}` : ""];
const QUAL_RE = /\bqualif\p{L}*|\beleme(?!nt)\p{L}*/iu;
// Eleme kaydının tarihi finalin tarihi sanılmasın (Czechia Throwdown: eleme mart-mayıs, final ağustos)
const qualLine = (e) => (QUAL_RE.test(e.name) ? "Not: Bu kayıt yarışın ön elemesinindir. Yukarıdaki tarihler elemeye aittir, finalin tarihi değildir." : "");

/**
 * Doğrulayıcıya "güvenilir referans" olarak giden kısım: yalnızca kodun biçimlediği yapılandırılmış alanlar
 * (ad, tarihler, kayıt dönemi, ücret, şehir). Organizatörün serbest metni (açıklama, organizatör yazısı) burada YOK.
 */
export function c21Facts(e) {
  const name = String(e.name ?? "").replace(/[^\p{L}\p{N} .'&-]/gu, "").slice(0, 80);
  // Yer: yalnızca "ilçe/il" biçimindeki iki kısa yer adı (harf, boşluk, nokta, kesme işareti, tire); uymazsa hiç yazılmaz
  const clean = (x) => x.trim().replace(/[^\p{L}\p{N} .'-]/gu, "").slice(0, 40);
  const parts = (e.address.match(/\d{5}\s+([^/,]{2,40})\/([^,]{2,40})(?:,|$)/) ?? []).slice(1).map(clean).filter((x) => /^[\p{L} .'-]{2,40}$/u.test(x));
  const city = parts.length === 2 ? parts.join(", ") : "";
  return [
    `Resmî ad: ${name}`,
    `Yarış tarihleri: ${span(e.start, e.end, e)}`,
    ...regLines(e),
    qualLine(e),
    city ? `Yer: ${city}` : "",
    `Biçim: ${e.onsite ? "yüz yüze" : "çevrim içi"}`,
  ].filter(Boolean).join("\n");
}

/** Resmî kayıt metni (yazar için kaynak; serbest metin alanları güvenilmez veridir). Kategori listesi bilerek verilmez (bkz. yazar kuralı). */
export function c21Text(e) {
  return [
    `Resmî ad: ${e.name}`,
    `Yarış tarihleri: ${span(e.start, e.end, e)}`,
    ...regLines(e),
    qualLine(e),
    e.address ? `Adres: ${e.address}` : "",
    e.onsite ? "Biçim: yüz yüze (on-site)" : "Biçim: çevrim içi",
    e.instagram ? `Resmî Instagram: ${e.instagram}` : "",
    e.website ? `Web sitesi: ${e.website}` : "",
    e.organizer ? `Organizatör: ${e.organizer}` : "",
    e.info ? `Açıklama: ${e.info}` : "",
    `Kayıt sayfası: ${e.url}`,
  ].filter(Boolean).join("\n");
}

const norm = (s) => String(s ?? "").toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i");
const CITY = new Set(["istanbul", "ankara", "izmir", "antalya", "bursa", "adana", "mersin", "kocaeli", "eskisehir", "samsun", "trabzon", "konya", "kayseri", "gaziantep", "mugla", "bodrum", "aydin", "kusadasi", "denizli", "nicosia", "lefkosa", "girne", "kyrenia", "famagusta", "gazimagusa", "cyprus", "kibris", "turkiye", "turkey", "city"]);
const STOP = new Set(["the", "games", "series", "team", "crossfit", "challenge", "cup", "throwdown", "hyrox", "style", "and",
  // Branş/biçim/aşama/kategori kelimeleri ayırt edici değil (2026-11-24: "VU BOX Hybrid (HYROX-style) simulation" kaydı
  // PUMA "Hybrid" ayakkabı haberine bağlandı; liste Antigravity incelemesiyle genişletildi, rapor/C21-inceleme.md)
  "hybrid", "hibrit", "simulation", "simulasyon", "fitness", "fonksiyonel", "functional", "race", "races", "racing", "competition", "competitions",
  "championship", "championships", "open", "league", "edition", "festival", "teams", "event", "events", "final", "finals", "qualifier", "qualifiers",
  "qualification", "live", "online", "training", "club", "world", "international", "national", "athx", "spartan", "deka", "winter", "summer", "spring",
  "elite", "masters", "doubles", "relay", "individual", "individuals", "partner", "mixed", "women", "womens",
  "yaris", "yarisi", "yarisma", "yarismasi", "sampiyona", "sampiyonasi", "takim", "turnuva", "turnuvasi", "kupa", "kupasi", "serisi", "oyunlari", "ligi",
  "uluslararasi", "ulusal"]);
// Salon (box) içi yarış / simülasyon: norm() sonrası denetlenir ("SİMÜLASYON", "Simulasyon", "İN-HOUSE" da yakalanır)
const inHouse = (e) => /\bbox\b|simulation|simulasyon|in-?house|50%/.test(norm(`${e.name} ${e.instagram ?? ""}`));

// Yarışın baştaki/sondaki aşama ve yıl ekleri olmadan çekirdek adı: "CZECHIA THROWDOWN 2027 - ONLINE QUALIFIERS" -> "CZECHIA THROWDOWN"
const STAGE = "(?:online|live|qualif\\p{L}*|finals?|finale|eleme(?!nt)\\p{L}*|individuals?|teams?|pairs|edition|event|elite|oq|qf)";
const STAGE_END = new RegExp(`(?:\\s+${STAGE})+$`, "iu"), STAGE_START = new RegExp(`^(?:${STAGE}\\s+)+`, "iu");
const coreName = (n) => String(n ?? "").replace(/(?<!\d)20\d\d(?!\d)/g, " ").replace(/[–—:|(),-]+/g, " ").replace(/\s+/g, " ").trim().replace(STAGE_END, "").replace(STAGE_START, "");
const VAGUE = new Set(["showdown", "classic", "classics", "arena", "community", "day", "cup", "party", "battle", "of"]);
/** Yarışın tam adı metinde geçiyor mu? Yalnızca genel kelimelerden oluşan ad ("Open Cup", "The Showdown") sayılmaz. */
function namedIn(e, text) {
  const n = coreName(e.name), w = norm(n).split(/[^a-z0-9]+/).filter(Boolean);
  return w.length >= 2 && (w.some((x) => !STOP.has(x) && !CITY.has(x) && !VAGUE.has(x) && !/^\d+$/.test(x)) || (w.length >= 3 && w.some((x) => CITY.has(x)))) && nameInText(n, text);
}
const DAY_MS = 864e5;
const MONTHS = ["ocak|january", "subat|february", "mart|march", "nisan|april", "mayis|may", "haziran|june", "temmuz|july", "agustos|august", "eylul|september", "ekim|october", "kasim|november", "aralik|december"];
/** Metin (norm) yarışın ilk gününü yazıyor mu: "2-4 Nisan", "April 2" */
function dayIn(e, t) {
  const [, m, d] = c21Days(e).start.split("-").map(Number);
  return !!m && new RegExp(`(?<!\\d)0?${d}(?!\\d)[^.\\n]{0,12}\\b(?:${MONTHS[m - 1]})|\\b(?:${MONTHS[m - 1]})\\s+0?${d}(?!\\d)`).test(t);
}
/**
 * Adıyla ya da organizatörün kendi hesabıyla kesin eşleşen, henüz bitmemiş kayıt (her ülke, 400 güne kadar ileri).
 * Tek kelimeye bakan aşağıdaki arama "X CHALLENGE 2027"yi (ayırt edici kelimesi yok, yarışa 95 gün var) hiç bulamıyordu.
 */
async function exactReference(text, handles) {
  const now = Date.now(), years = new Set(String(text).match(/(?<!\d)20\d\d(?!\d)/g) ?? []), t = norm(text);
  const hs = handles.map((h) => String(h ?? "").toLowerCase()).filter(Boolean);
  const live = (await circle21AllEvents()).filter((e) => {
    const s = Date.parse(e.start ?? 0), en = Date.parse(e.end || e.start || 0);
    if (!(en >= now && s <= now + 400 * DAY_MS) || inHouse(e)) return false;
    // Metin başka bir yılın yarışını anlatıyorsa (geçen yılın sonuçları) bu yılın kaydı referans olmaz
    return !years.size || years.has(c21Days(e).start.slice(0, 4)) || (/kayit|registration|register/.test(t) && !/sonuc|kazan|sampiyon|podyum|derece|result|winner|podium|recap/.test(t));
  });
  const branch = /crossfit|fonksiyonel|functional|hyrox|hibrit|hybrid|throwdown|\bwods?\b/.test(t), qual = QUAL_RE.test(text);
  // Hesabın yarışla ilgisi olmayan paylaşımına (kamp, sponsor) yarış kaydı bağlanmaz
  const about = /yaris|kayit|etkinlik|eleme|final|takvim|competition|\brace|registration|register|qualif|\bevent|save the date/.test(t);
  const hits = live.map((e) => ({ e, own: hs.includes(c21Handle(e).toLowerCase()) && (about || dayIn(e, t)), named: namedIn(e, text) })).filter((x) => x.own || (x.named && branch));
  // Hesabın birden çok yarışı varsa ve metinde adı geçmiyorsa hangisi olduğu bilinemez
  if (!hits.some((x) => x.named) && hits.length > 1) return null;
  // Adı geçen önce; aynı yarışın eleme ve final kaydı varsa metnin anlattığı aşama; sonra en yakın tarih
  const rank = (x) => (x.named ? 4 : 0) + (x.own ? 2 : 0) + (QUAL_RE.test(x.e.name) === qual ? 1 : 0);
  return hits.sort((a, b) => rank(b) - rank(a) || Date.parse(a.e.start) - Date.parse(b.e.start))[0]?.e ?? null;
}

/**
 * Haber metniyle eşleşen circle21 yarışı: önce tam ad ya da organizatör hesabı (handles), yoksa Türkiye listesinde yakın tarihli
 * (±25 gün) yarışlar arasında şehir ya da adın ayırt edici kelimesi. Döner: { event, text } ya da null.
 */
export async function circle21Reference(text, { handles = [] } = {}) {
  const exact = await exactReference(text, handles);
  if (exact) return { event: exact, text: c21Text(exact), facts: c21Facts(exact), handle: c21Handle(exact) };
  const t = norm(text);
  if (!t) return null;
  const tokens = t.split(/[^a-z0-9]+/).filter(Boolean);
  const now = Date.now();
  let best = null;
  for (const e of await circle21Events()) {
    const s = Date.parse(e.start ?? 0), en = Date.parse(e.end ?? e.start ?? 0);
    if (!(s - 25 * 864e5 <= now + 60 * 864e5 && en + 25 * 864e5 >= now)) continue;
    // Salon içi yarış/simülasyonlar aday olmadığı gibi başka habere referans da olmaz (circle21Candidates ile aynı kural)
    if (inHouse(e)) continue;
    let score = 0;
    // Adresteki ilçe/il ("09400 Kuşadası/Aydın")
    const place = (e.address.match(/\d{5}\s+([^/,]+)\/([^,]+)/) ?? []).slice(1).map((x) => norm(x.trim())).filter((x) => x.length > 3);
    // Ayırt edici ad kelimesi: şehir/ilçe adı sayılmaz (ör. "İstanbul City Championship" -> "istanbul" tek başına eşleştirmez)
    const words = norm(e.name).split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !/^\d+$/.test(w) && !STOP.has(w) && !CITY.has(w) && !place.includes(w));
    // Kelime başı eşleşmesi: Türkçe ek tutar ("alsancakta"), kelime içi tutmaz ("reopen", "colleague")
    if (words.some((w) => tokens.some((k) => k.startsWith(w)))) score += 2;
    if (place.some((p) => t.includes(p))) score += 1;
    if (/crossfit|fonksiyonel|hyrox|hibrit|throwdown|wod/.test(t)) score += 0.5;
    else continue; // koşu, bisiklet vb. haberler circle21 (CrossFit/fonksiyonel) kaydına bağlanmaz
    // Yalnızca şehir + branş eşleşmesi: yarış bugün sürüyor ya da ±3 gün içindeyse kabul (aynı şehirde başka yarışla karışmasın)
    const near = s - 3 * 864e5 <= now && now <= en + 3 * 864e5;
    if ((score >= 2.5 || (score >= 1.5 && near)) && (!best || score > best.score)) best = { score, event: e };
  }
  return best ? { event: best.event, text: c21Text(best.event), facts: c21Facts(best.event), handle: c21Handle(best.event) } : null;
}

/** Haber adayları: son 10 günde yayımlanan yeni yarışlar (duyuru) ve kaydı 7 gün içinde kapanacak yarışlar. */
export async function circle21Candidates() {
  const now = Date.now();
  const out = [];
  for (const e of await circle21Events()) {
    const start = Date.parse(e.start ?? 0);
    if (!(start > now)) continue;
    // Kullanıcı kuralı: salon (box) içi yarışmalar ve simülasyonlar duyurulmaz (Wolf Haven hariç; o Instagram izlemesinden gelir)
    if (inHouse(e)) continue;
    const pub = Date.parse(e.published ?? 0), regTo = Date.parse(e.regTo ?? 0);
    const base = {
      eventName: e.name, url: e.url, logo: e.logo, images: e.images, source: "circle21 resmî kayıt sayfası", feedCat: "crossfit", date: new Date().toISOString(), ageH: 0,
      snippet: c21Text(e).slice(0, 1500), text: c21Text(e), facts: c21Facts(e), handle: c21Handle(e),
    };
    if (now - pub < 10 * 864e5) out.push({ ...base, id: `c21:${e.id}`, title: `Yeni yarış duyurusu (resmî kayıt platformu): ${e.name}, ${day(e.start, e)}` });
    // Son kayıt alarmı: kayıt 72 saat içinde kapanıyorsa (aciliyet, arkadaşa gönderme)
    else if (regTo > now && regTo - now < 3 * 864e5) out.push({ ...base, id: `c21son:${e.id}`, title: `SON KAYIT ALARMI: ${e.name} kayıtları ${lastDay(e.regTo, e)} tarihinde kapanıyor (yarış ${day(e.start, e)})` });
  }
  // Yakın ülkeler: yalnızca yarışın kendisi ve ön elemesi (seyirci bileti, salon içi yarış yok)
  for (const e of await circle21NearEvents().catch(() => [])) {
    const start = Date.parse(e.start ?? 0);
    if (!(start > now) || inHouse(e) || /spectator|seyirci|ticket|bilet|volunteer|gönüllü|judge|hakem/i.test(e.name)) continue;
    const pub = Date.parse(e.published ?? 0), regTo = Date.parse(e.regTo ?? 0), ulke = NEAR_COUNTRIES[e.country];
    const text = `${c21Text(e)}\nÜlke: ${ulke}`;
    const base = {
      eventName: e.name, url: e.url, logo: e.logo, images: e.images, source: "circle21 resmî kayıt sayfası", feedCat: "crossfit", date: new Date().toISOString(), ageH: 0,
      snippet: text.slice(0, 1500), text, facts: `${c21Facts(e)}\nÜlke: ${ulke}`, handle: c21Handle(e),
    };
    if (now - pub < 10 * 864e5) out.push({ ...base, id: `c21:${e.id}`, title: `Yakın ülkede yeni yarış duyurusu (resmî kayıt platformu, ${ulke}): ${e.name}, ${day(e.start, e)}` });
    else if (regTo > now && regTo - now < 3 * 864e5) out.push({ ...base, id: `c21son:${e.id}`, title: `SON KAYIT ALARMI (${ulke}): ${e.name} kayıtları ${lastDay(e.regTo, e)} tarihinde kapanıyor (yarış ${day(e.start, e)})` });
  }
  return out;
}
