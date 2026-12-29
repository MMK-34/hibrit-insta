import { isForeignAthx } from "./guard.mjs";
import { eventAccounts } from "./event-photos.mjs";
import { safeGet } from "./safe-net.mjs";
// Organizatör Instagram hesaplarını izleme: yalnızca Instagram'da duyurulan yarışları (ör. @wonderwomanscup) kaçırmamak için.
// Instagram Graph API "Business Discovery" ile herkese açık işletme/içerik üreticisi hesaplarının son paylaşımları okunur.
// Gereken izin: Instagram hesabının bağlı olduğu bir Facebook sayfası + token'da pages_show_list / pages_read_engagement.
// İzin yoksa (hata #10) sessizce boş döner; bot diğer kaynaklarla çalışmaya devam eder.
// İzlenen hesaplar: aşağıdaki sabit liste + circle21'deki Türkiye yarışlarının organizatör hesapları + IG_WATCH ortam değişkeni.

// İzlenen hesaplar (hepsi scripts/ig-check.mjs ile var ve okunabilir olduğu doğrulandı, 2026-11-08).
// Kişisel hesaplar (ör. @wonderwomanscup) Business Discovery ile okunamaz; listeye alınmaz.
// Türkiye ve yakın bölge: yarış organizatörleri (tüm yeni paylaşımlar)
export const IG_WATCH_TR = [
  // CrossFit / fonksiyonel fitness yarışları
  "alsancakteam_series", "olympos.games", "eurasiathrowdown", "battleofanatolia", "xchallenge.tr", "elitefitnessgames",
  "istanbulcitychampionship", "wsiathleticchamp", "expothrowdown", "quattrogamestr",
  // Resmî HYROX Türkiye ve hibrit/CrossFit topluluk ve fuar hesapları
  "hyroxturk", "hybridx_turkiye", "metcon.turkiye", "exposportfair",
  // Koşu, trail ve ultra
  "cappadociaultratrail", "kackarbyutmb", "lycianwayultramarathon", "uludagultratrail", "runtalyamarathon", "bodrumyarimaratonu", "trabzonyarimaratonu",
  // Yakın bölge (Türk sporcuların sık gittiği yarışlar)
  "athensthrowdown", "tiranathrowdown", "belgradegames", "bulgariathrowdown", "varnathrowdown", "hyroxgreece",
];
// Dünya: büyük CrossFit / HYROX / OCR organizasyonları (az sayıda, yalnızca son paylaşımlar)
export const IG_WATCH_GLOBAL = [
  "hyroxworld", "hyroxuk", "athx_games", "crossfitgames", "crossfit", "worldfitnessproject", "rogueinvitational", "wodapalooza",
  "frenchthrowdown", "lowlandsthrowdown", "italianshowdown", "syndicatecrown", "torianpro", "spartanrace",
  "fallseriesthrowdown", "germanthrowdown", "theamsterdamthrowdown", "lxgameslisboa", "ubl_italianchampionship", "uaestormgames", "fareastthrowdown",
];
// Salonlar (box): kendi yarışmalarını düzenleyen salonlar. Çoğu paylaşım antrenman olduğu için yalnızca yarışma geçen paylaşımlar aday olur.
export const IG_WATCH_BOX = ["wolfhavencf"]; // yalnızca açık katılımlı yarışma düzenleyen salonlar (kullanıcı kararı: salon içi yarışmalar duyurulmaz)
export const IG_WATCH = [...IG_WATCH_TR, ...IG_WATCH_GLOBAL, ...IG_WATCH_BOX];
const COMP_RE = /yar[ıi][sş]ma|yar[ıi][sş]|competition|throwdown|games|challenge|championship|şampiyona|in-house|inhouse|kay[ıi]t|registration|qualifier|ön eleme|leaderboard/i;

// Haber sinyali (kullanıcı kararı 2026-12-20, "içi dolu, takibe değer haber"; Codex + Antigravity ortak önerisi):
// izlenen hesapların paylaşımı yalnızca somut bir gelişme taşıyorsa aday olur: tarih, sonuç/derece, açıklanan workout,
// ya da açılan/kapanan kayıt. Motivasyon, hatıra, teşekkür ve tarihsiz "hazır olun" paylaşımları seçim ve ön elemeye bile gitmez
// (12 günde "@bodrumyarimaratonu: keyifli anlar", "@trabzonyarimaratonu: küçük koşucular" post oldu; birçoğu yazımda boşa para yaktı).
const MONTHS = "ocak|şubat|subat|mart|nisan|mayıs|mayis|haziran|temmuz|ağustos|agustos|eylül|eylul|ekim|kasım|kasim|aralık|aralik|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre";
const DATE_RE = new RegExp(`(^|[^\\p{L}\\d])(\\d{1,2}(st|nd|rd|th)?\\s*([-–]|to|ve)?\\s*(\\d{1,2}\\s*)?(${MONTHS})(?![\\p{L}])|(${MONTHS})\\.?\\s+\\d{1,2}(?!\\d)|(0?[1-9]|[12]\\d|3[01])[./](0?[1-9]|1[0-2])[./](20)?\\d{2}(?!\\d)|20\\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])|(${MONTHS})\\s+20\\d{2}(?!\\d))`, "u");
const STRONG_RE = /sonu[çc]lar|sonucu|results?\b|winners?\b|kazanan|kazandı|birinci|ikinci|üçüncü|\d\.\s?oldu|kürsü|madalya|medal|ertelendi|erteleme|iptal|postponed|cancel+ed|şampiyon|champion|podium|podyum|leaderboard|sıralama|rekor|record|\bwon\b|\bwins\b|workouts?\s*[\d.]*\s+(is\s+|are\s+)?(released|announced|revealed|live)|workout\w*\s+açıkland|açıklanan\s+workout|ön\s+eleme|qualif\w*\s+(open|results|workouts?)|duyuruldu|announced|açıklandı|yeni\s+(şehir|yarış|etkinlik)|new\s+(city|venue|event|race)/iu;
const REG_RE = /kay[ıi]t|registration|register|sign\s?-?ups?|tickets?|bilet|iscrizion|inscri/iu;
const REG_OPEN_RE = /açıld|açık|başlad|doldu|kontenjan|\bopen|\blive\b|\bnow\b|available|aperte|kapan|clos(e|es|ed|ing)\b|son\s+gün|deadline|last\s+(chance|call|day|spots?)|sold\s+out|tükendi/iu;
// İki küçük harf biçimi: "tr" yerelinde "CHAMPIONS" -> "champıons" olur; İngilizce paylaşımlar için düz küçük harf de denenir
const lowers = (caption) => { const raw = String(caption ?? ""); return [raw.toLocaleLowerCase("tr"), raw.toLowerCase()]; };
/** Metinde gün ve ayıyla yazılmış bir tarih var mı? */
export const igHasDate = (caption) => lowers(caption).some((c) => DATE_RE.test(c));
export function igNewsSignal(caption) {
  return lowers(caption).some((c) => DATE_RE.test(c) || STRONG_RE.test(c) || (REG_RE.test(c) && REG_OPEN_RE.test(c)));
}

const HANDLE = /^[A-Za-z0-9_.]{2,30}$/;
let warned = false;

async function discover(handle, limit = 8) {
  // Business Discovery: Facebook sayfası token'ı (IG_DISCOVERY_TOKEN, süresiz) gerekir; yayın token'ı bu izne sahip değil
  const t = process.env.IG_DISCOVERY_TOKEN || process.env.IG_ACCESS_TOKEN, id = process.env.IG_USER_ID;
  if (!t || !id) return { ok: false, perm: false, media: [] };
  const host = t.startsWith("IGAA") ? "graph.instagram.com" : "graph.facebook.com";
  const f = `business_discovery.username(${handle}){username,media.limit(${limit}){id,caption,timestamp,permalink,media_type,media_url,children{media_url,media_type}}}`;
  try {
    const r = await fetch(`https://${host}/v23.0/${id}?fields=${encodeURIComponent(f)}&access_token=${t}`, { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    // code 4 / 32 / 613: uygulama istek sınırı (saatlik); çağıran okumayı bu çalışmada bırakır
    if (j?.error) return { ok: false, perm: j.error.code === 10 || j.error.code === 200, limit: [4, 17, 32, 613].includes(j.error.code), media: [] };
    return { ok: true, media: j?.business_discovery?.media?.data ?? [] };
  } catch { return { ok: false, perm: false, media: [] }; }
}

const NOT_PROFILE = new Set(["p", "reel", "reels", "tv", "stories", "explore", "accounts", "direct", "share", "s", "about", "legal", "developer", "web", "api", "popular", "challenge"]);
/** Instagram bağlantısı: { code } gönderi, { handle } profil, ikisi de değilse {}. */
export function igLink(url) {
  let u; try { u = new URL(url); } catch { return {}; }
  if (u.protocol !== "https:" || !/^(?:www\.|m\.)?instagram\.com$/.test(u.hostname)) return {};
  const s = u.pathname.split("/").filter(Boolean), own = HANDLE.test(s[0] ?? "") && !NOT_PROFILE.has(s[0].toLowerCase()); // own: adres hesap adıyla başlıyor
  const [type, code] = own ? s.slice(1) : s;
  if (/^(?:p|reels?|tv)$/.test(type ?? "") && /^[\w-]{5,20}$/.test(code ?? "") && code !== "audio") return { code };
  return own && (s.length === 1 || (s.length === 2 && /^(?:reels|tagged)$/.test(type))) ? { handle: s[0] } : {};
}
const mediaImages = (m) => [m.media_type === "IMAGE" ? m.media_url : null, ...(m.children?.data ?? []).filter((c) => c.media_type === "IMAGE").map((c) => c.media_url)].filter(Boolean).slice(0, 6);
/**
 * Hesap sahibinin DM ile gönderdiği profilin son 30 gündeki gönderileri: önce somut gelişme taşıyanlar, sonra en yeniler, en çok 4.
 * Aynı açıklamayla iki kez paylaşılan gönderi bir kez alınır. Kişisel hesap okunamaz: boş döner.
 */
export async function profilePosts(handle, now = Date.now()) {
  if (!HANDLE.test(handle)) return [];
  const seen = new Set();
  return (await discover(handle, 12)).media
    .map((m) => ({ code: igLink(m.permalink).code, at: Date.parse(m.timestamp ?? 0), text: String(m.caption ?? "").trim(), images: mediaImages(m) }))
    .filter((p) => p.code && p.text.length >= 40 && p.at > now - 30 * 864e5 && !seen.has(p.text) && seen.add(p.text))
    .sort((a, b) => igNewsSignal(b.text) - igNewsSignal(a.text) || b.at - a.at).slice(0, 4);
}

/** Son 3 günün paylaşımları haber adayı olur. extra: ek kullanıcı adları (ör. circle21 organizatörleri). */
export async function igWatchCandidates(extra = []) {
  const env = String(process.env.IG_WATCH ?? "").split(/[\s,]+/);
  const handles = [...new Set([...IG_WATCH, ...extra, ...env].map((h) => String(h ?? "").replace(/^@/, "").trim()).filter((h) => HANDLE.test(h)))].slice(0, 60);
  const cutoff = Date.now() - 3 * 864e5;
  const out = [];
  const curatedSet = new Set([...IG_WATCH, ...env].map((h) => String(h).replace(/^@/, "").trim()));
  // Meta "aşırı otomasyon" uyarısı (2026-11-10, işletme hesabı geçici kısıtlandı): sorgu sıklığı düşük tutulur.
  // Türkiye/bölge organizatörleri 3 saatte bir; dünya hesapları ve salonlar günde 3 kez (UTC 06, 12, 18).
  const hr = new Date().getUTCHours();
  if (hr % 3 !== 0) return [];
  const slowHour = hr % 6 === 0 && hr !== 0;
  for (const h of handles) {
    const box = IG_WATCH_BOX.includes(h);
    if ((IG_WATCH_GLOBAL.includes(h) || box) && !slowHour) continue;
    // Elle seçilmiş liste (IG_WATCH / ortam değişkeni) güvenilir organizatör hesabıdır; circle21 kaydından gelen hesaplar doğrulanmamış sayılır
    const curated = curatedSet.has(h);
    const global = IG_WATCH_GLOBAL.includes(h);
    // Dünya hesaplarından son 2 günün en çok 3 paylaşımı (aday listesi şişmesin); Türkiye/bölge hesaplarından son 3 gün
    const res = await discover(h, global ? 3 : 8);
    if (!res.ok) {
      if (res.limit) { console.warn("Instagram izleme: uygulama istek sınırı doldu; bu çalışmada kalan hesaplar atlandı."); return out; }
      if (res.perm) {
        if (!warned) console.warn("Instagram izleme: Business Discovery izni yok (Facebook sayfası bağlantısı gerekli); atlandı.");
        warned = true;
        return out;
      }
      continue;
    }
    for (const m of res.media) {
      const ts = Date.parse(m.timestamp ?? 0);
      const cap = String(m.caption ?? "").trim();
      if (ts < (global ? Date.now() - 2 * 864e5 : cutoff) || cap.length < 40) continue;
      if (box && !COMP_RE.test(cap)) continue;
      if (!igNewsSignal(cap)) continue; // somut gelişme yok (motivasyon, hatıra, teaser): ücretsiz eleme
      if (isForeignAthx(cap)) continue; // kullanıcı kuralı: yurt dışı ATHX yarışları aday olmaz
      if (/flash sale|indirim|discount|\d+\s?% off|sponsorumuz|kampanya kodu|promo code|promosyon/i.test(cap)) continue; // reklam/indirim haber değil (G10)
      const images = mediaImages(m);
      out.push({
        id: `ig:${m.id}`, handle: h, curated, url: m.permalink, images,
        title: `@${h} Instagram paylaşımı: ${cap.split("\n")[0].slice(0, 140)}`,
        source: curated ? `@${h} (izlenen organizatör hesabı)` : `@${h} (circle21 kaydından bulunan hesap, doğrulanmamış)`, feedCat: "genel",
        date: new Date(ts).toISOString(), ageH: Math.round((Date.now() - ts) / 36e5),
        snippet: cap.slice(0, 600), text: cap.slice(0, 3000),
      });
    }
  }
  return out;
}

const norm = (s) => String(s ?? "").toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i");
const GENERIC = new Set(["2025", "2026", "2027", "the", "and", "official", "crossfit", "hyrox", "games", "series", "team", "race", "yaris", "maraton", "marathon"]);

/**
 * Açıklamaya eklenecek etkinlik hesabı (@etiket) için doğrulama. Hesap gerçekten var olmalı (Business Discovery okuyabilmeli) ve
 * ya izlenen listede (IG_WATCH / IG_WATCH ortam değişkeni) olmalı ya da KULLANICI ADI etkinlik adının ayırt edici bir kelimesini
 * (en az 5 harf) içermeli ve hesap en az 1000 takipçili olmalı. Biyografi/ad eşleşmesine güvenilmez (taklit hesap riski).
 * trusted: hesap yarışın resmî kaydından ya da kendi sitesinden alındı; yalnızca gerçekten var olduğu denetlenir.
 * Döner: doğrulanmış kullanıcı adı ya da "".
 */
export async function verifiedEventHandle(handle, eventName = "", { trusted = false } = {}) {
  const h = String(handle ?? "").replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "").trim();
  if (!HANDLE.test(h)) return "";
  const t = process.env.IG_DISCOVERY_TOKEN, id = process.env.IG_USER_ID;
  if (!t || !id) return "";
  try {
    const f = `business_discovery.username(${h}){username,followers_count}`;
    const j = await fetch(`https://graph.facebook.com/v23.0/${id}?fields=${encodeURIComponent(f)}&access_token=${t}`, { signal: AbortSignal.timeout(15000) }).then((r) => r.json());
    const b = j?.business_discovery;
    if (!b?.username) return "";
    if (trusted) return b.username;
    // igWatchCandidates ile aynı ayrıştırma: boşluk/virgül, @ temizliği, geçerli kullanıcı adı denetimi
    const curated = [...IG_WATCH, ...String(process.env.IG_WATCH ?? "").split(/[\s,]+/)]
      .map((x) => String(x).replace(/^@/, "").trim()).filter((x) => HANDLE.test(x)).map((x) => x.toLowerCase());
    if (curated.includes(b.username.toLowerCase())) return b.username;
    const user = norm(b.username).replace(/[^a-z0-9]/g, "");
    const words = norm(eventName).split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !GENERIC.has(w));
    return (b.followers_count ?? 0) >= 1000 && words.some((w) => user.includes(w)) ? b.username : "";
  } catch { return ""; }
}

/** Yazar hesabı bilmediğinde yarışın hesabı: önce izlenen organizatör listesi, yoksa serinin resmî hesabı. Doğrulama çağıranda. */
export function eventHandleGuess(eventName, country = "") {
  const own = eventAccounts(eventName ?? "", IG_WATCH)[0];
  if (own) return own;
  const n = String(eventName ?? "");
  return /(?<!\p{L})hyrox(?!\p{L})/iu.test(n) ? (/^(?:t[üu]rkiye|turkey)$/.test(String(country).trim().toLocaleLowerCase("tr")) ? "hyroxturk" : "hyroxworld")
    : /(?<!\p{L})athx(?!\p{L})/iu.test(n) ? "athx_games"
    : /crossfit (?:games|open|quarterfinals?|semifinals?)/i.test(n) ? "crossfitgames"
    : /world fitness project|(?<!\p{L})wfp(?!\p{L})/iu.test(n) ? "worldfitnessproject" : "";
}
/** Sayfada bağlantısı olan ve adı yarışın adını taşıyan tek Instagram hesabı (site altındaki ajans ya da sponsor hesabı alınmaz) */
export function linkedHandle(html, eventName = "") {
  const all = [...new Set([...String(html ?? "").matchAll(/instagram\.com\/([A-Za-z0-9_.]{2,30})(?=["'/?\\<\s])/gi)].map((m) => m[1].toLowerCase()))].filter((h) => !/^(?:p|reel|reels|explore|stories|tv|accounts|share|sharer|direct|about|legal|developer|embed\.js)$/.test(h));
  const own = eventAccounts(eventName, all);
  return own.length === 1 ? own[0] : "";
}
/** Yarışın resmî sitesindeki Instagram bağlantısı. Adresin yarışa ait olduğunu çağıran denetler. */
export async function siteHandle(url, eventName = "") {
  if (!/^https:\/\//.test(url ?? "")) return "";
  const r = await safeGet(url, { timeout: 12000, maxBytes: 3e6, headers: { "user-agent": "Mozilla/5.0 (compatible; hibrit-portal-news/1.0)", accept: "text/html" }, allowHttp: false }).catch(() => null);
  return r?.ok ? linkedHandle(r.buf.toString("utf8"), eventName) : "";
}
