// Fotoğrafçı ve yarış hesabı etiketleri (kullanıcı isteği 2026-12-28: fotoğrafı kim çektiyse o, yarışın da kendi hesabı etiketlensin).
// Ücretsiz: yapay zeka çağrısı yok. Yalnızca kaynağın kendi yazdığı ad kullanılır, tahmin yok.

const HANDLE = "(?<![A-Za-z0-9_.])@[A-Za-z0-9_](?:[A-Za-z0-9_.]{0,28}[A-Za-z0-9_])(?![A-Za-z0-9_])"; // önünde harf varsa e-posta adresidir
const S = "[^\\S\\r\\n]*"; // satır içi boşluk: alt satırdaki hesaplar (sporcu, sponsor) fotoğrafçı sayılmaz
const LIST = `(${HANDLE}(?:${S}(?:[,&+/|]|(?:ve|and)(?=\\s))${S}${HANDLE}){0,3})(?!['’])`;
const NOUN = "(?:photos?|pics?|pictures?|images?|photograph(?:y|er|ers)?|foto(?:ğraf|graf)?(?:lar|çı|ci)?|görsel(?:ler)?|çekim|kadraj)";
// Kredi sayılanlar: "📸 @ad", "Photo by @ad", "Foto: @ad", "ph @ad", satır başında "Fotoğraf - @ad" ve "Credit: @ad".
// Sayılmayanlar: "Photo of @sporcu", "Photo with @ad", "send your photos to @ad", "Harika fotoğraf @sporcu", "Program credit: @antrenör"
const CREDIT_RES = [
  new RegExp(`(?:📸|📷|🎥|📹)\\uFE0F?${S}(?:(?:photos?|video|foto\\p{L}*|görsel\\p{L}*|credits?|by)${S}){0,2}[:\\-–|]?${S}(?:\\d[\\d ,\\-–]*)?${LIST}`, "giu"),
  new RegExp(`(?<!\\p{L})${NOUN}${S}(?:(?:credits?|courtesy)?${S}(?:by|[:|])|credits? to|courtesy of)${S}${LIST}`, "giu"),
  new RegExp(`(?<!\\p{L})(?:shot|captured|photographed) by${S}${LIST}`, "giu"),
  new RegExp(`^${S}(?:${NOUN}${S}[-–]|credits?${S}(?:[:\\-–|]|to|by))${S}${LIST}`, "gimu"),
  new RegExp(`(?<!\\p{L})(?:ph|pc)${S}[.:\\-–|]?${S}${LIST}`, "giu"),
];
const handles = (s) => (String(s).match(new RegExp(HANDLE, "g")) ?? []).map((h) => h.toLowerCase());
/** Paylaşım metninde yazılı fotoğrafçı hesapları (en çok 3). skip: paylaşımı yapan hesap ve kendi hesabımız. */
export function photoCredit(caption, skip = "") {
  const no = new Set(["@hibritportal", `@${String(skip).replace(/^@/, "").toLowerCase()}`]);
  const out = [];
  for (const re of CREDIT_RES) for (const m of String(caption ?? "").matchAll(re)) for (const h of handles(m[1])) if (!no.has(h) && !out.includes(h)) out.push(h);
  return out.slice(0, 3);
}

/** Dosyanın içine yazılmış fotoğrafçı/telif bilgisi (IPTC, XMP). sharp metadata() çıktısı verilir. */
function rawCredits(m) {
  const out = [], t = m?.iptc, x = m?.xmp ? Buffer.from(m.xmp).toString("utf8") : "";
  // IPTC 2:80 fotoğrafçı, 2:110 kredi, 2:115 kaynak, 2:116 telif
  if (t) for (let k = 0; k < t.length - 5; k++) if (t[k] === 0x1c && t[k + 1] === 2 && [80, 110, 115, 116].includes(t[k + 2])) { const n = t.readUInt16BE(k + 3); out.push([t[k + 2], t.subarray(k + 5, k + 5 + n).toString("utf8")]); }
  for (const [no, re] of [[80, /<dc:creator>[\s\S]{0,200}?<rdf:li[^>]*>([^<]+)/], [110, /photoshop:Credit(?:="|>)([^"<]+)/], [115, /photoshop:Source(?:="|>)([^"<]+)/], [116, /<dc:rights>[\s\S]{0,200}?<rdf:li[^>]*>([^<]+)/]]) { const v = x.match(re); if (v) out.push([no, v[1]]); }
  return out.map(([no, v]) => [no, v.replace(/\s+/g, " ").trim()]).filter(([, v]) => v);
}
// Stok ve yabancı ajans fotoğrafı haber sitesinde de olsa bizde kullanılmaz (stok yasağı 2026-11-30; adı dosyanın içinde yazıyor)
const STOCK_OWNER = /getty|shutterstock|alamy|imago|depositphotos|dreamstime|istock|adobe ?stock|reuters|(?<!\p{L})(?:afp|epa|ap photo|associated press)(?!\p{L})/iu;
export const isStockFile = (m) => rawCredits(m).some(([, v]) => STOCK_OWNER.test(v));
/** Fotoğrafçının dosyada yazan adı ya da "" (yazılım, makine, site adı, e-posta ve cümle sayılmaz) */
export function fileCredit(m) {
  for (const want of [80, 116]) for (const [no, v] of rawCredits(m)) {
    if (no !== want) continue;
    const s = v.replace(/[\u00e2\u00c2\u00ee\u00ce\u00fb\u00db]/g, (c) => ({ "\u00e2": "a", "\u00c2": "A", "\u00ee": "i", "\u00ce": "İ", "\u00fb": "u", "\u00db": "U" })[c]).replace(/©|\(c\)|copyright|all rights reserved|(?<!\d)(?:19|20)\d\d(?!\d)/giu, " ").replace(/\s+/g, " ").replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "");
    if (/^[\p{L}\p{N} .'&_-]{4,40}$/u.test(s) && /\p{L}{3}/u.test(s) && s.split(" ").length <= 4 && !/adobe|canon|nikon|sony|picasa|unknown|admin|user|editor|\.(?:com|net|org|tr)\b|www|photographer$/i.test(s)) return s;
  }
  return "";
}

/** "Görsel:" satırı: "@fotografci / @yaris, Milliyet". label: kaynak adını düzelten işlev. */
export function creditLine(photos, label = (x) => x) {
  const by = new Map(), key = (x) => String(x).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  for (const p of photos) { const src = label(p.source); if (!src) continue; const s = by.get(src) ?? new Set(); for (const b of p.by ?? []) if (key(b) !== key(src)) s.add(b); by.set(src, s); }
  return [...by].map(([src, s]) => (s.size ? `${[...s].join(", ")} / ${src}` : src)).join(", ");
}

const MAX_PER_SLIDE = 3, MAX_PER_POST = 5;
const noTag = (skip) => new Set(["hibritportal", ...skip.map((x) => String(x).replace(/^@/, "").toLowerCase())]);
/** Fotoğraf etiketleri, slayt sırasıyla: her fotoğrafta onu çeken ve paylaşan hesap, kapakta ayrıca yarışın hesabı. skip: bugün zaten etiketlenenler. */
export function slideTags(photos, slides, eventHandle = "", skip = []) {
  const no = noTag(skip), all = new Set();
  return Array.from({ length: slides }, (_, i) => {
    const p = photos[i], out = [];
    for (const h of [...(i === 0 && eventHandle ? [`@${String(eventHandle).replace(/^@/, "")}`] : []), ...(p && !p.art ? [...(p.by ?? []), p.source ?? ""] : [])]) {
      const u = /^@[A-Za-z0-9_.]{2,30}$/.test(h) ? h.slice(1).toLowerCase() : "";
      if (!u || no.has(u) || out.includes(u) || out.length >= MAX_PER_SLIDE || (!all.has(u) && all.size >= MAX_PER_POST)) continue;
      out.push(u); all.add(u);
    }
    return out;
  });
}
/** Hazır (elle) postlarda etiketler açıklamadaki "Görsel:" ve "Instagram hesabı:" satırlarından alınır, kapağa konur. */
export function captionTags(caption, skip = []) {
  const no = noTag(skip);
  const lines = String(caption ?? "").split("\n").filter((l) => /^(?:Görsel:|.{0,40}Instagram hesabı:)/u.test(l)).join("\n");
  const hs = [...new Set(handles(lines).map((h) => h.slice(1)))].filter((h) => !no.has(h)).slice(0, MAX_PER_SLIDE);
  return hs.length ? [hs] : [];
}
/** Graph API user_tags alanı: hesaplar görselin altına yan yana dizilir (dokununca görünür) */
export const userTags = (list) => JSON.stringify(list.map((username, i) => ({ username, x: Number(((i + 1) / (list.length + 1)).toFixed(2)), y: 0.9 })));
