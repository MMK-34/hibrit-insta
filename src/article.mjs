// Haber sayfasından makale metni ve yayın tarihi (2026-12-23 denetimi). Saf metin işleme: ağ ve yapay zeka çağrısı yok.
// Eski yöntem yalnızca 60 karakterden uzun <p> satırlarını alıyordu: sonuç tabloları, madde listeleri ve <br> ile yazılmış
// Türkçe haber siteleri kayboluyor, denetçi "kaynakta yok" deyip doğru taslağı reddediyordu.

/** Yazara ve denetçiye giden kaynak metninin ortak üst sınırı: ikisi aynı metni görmeli. */
export const SOURCE_CHARS = 7000;

const NAMED = {
  nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", amp: "&", quot: '"', apos: "'", lt: "‹", gt: "›", rsquo: "'", lsquo: "'", sbquo: "'", ldquo: '"', rdquo: '"', bdquo: '"', laquo: '"', raquo: '"', prime: "'", Prime: '"',
  ndash: "-", mdash: ", ", minus: "-", hellip: "...", deg: "°", euro: "€", pound: "£", dollar: "$", times: "x", middot: "·", bull: "•", percnt: "%", trade: "", reg: "", copy: "", shy: "", zwnj: "", zwj: "",
  uuml: "ü", Uuml: "Ü", ouml: "ö", Ouml: "Ö", ccedil: "ç", Ccedil: "Ç", scedil: "ş", Scedil: "Ş", gbreve: "ğ", Gbreve: "Ğ", inodot: "ı", imath: "ı", Idot: "İ", auml: "ä", Auml: "Ä", eacute: "é", Eacute: "É", egrave: "è", ecirc: "ê", euml: "ë",
  agrave: "à", aacute: "á", acirc: "a", Acirc: "A", atilde: "ã", aring: "å", Aring: "Å", aelig: "æ", iacute: "í", icirc: "i", iuml: "ï", oacute: "ó", ocirc: "ô", otilde: "õ", oslash: "ø", Oslash: "Ø", uacute: "ú", ugrave: "ù", ucirc: "u", ntilde: "ñ", Ntilde: "Ñ", yacute: "ý", scaron: "š", Scaron: "Š", zcaron: "ž", szlig: "ß",
};
// "<" ve ">" etiket sanılmasın diye benzer işarete döner; kontrol ve vekil karakterler atılır
const point = (c) => (c === 60 ? "‹" : c === 62 ? "›" : c === 160 ? " " : c > 31 && c < 0x110000 && !(c >= 0xd800 && c <= 0xdfff) && !(c >= 127 && c < 160) ? String.fromCodePoint(c) : " ");
export const decodeEntities = (s = "") => String(s)
  .replace(/&#x([0-9a-f]{1,6});?/gi, (_, h) => point(parseInt(h, 16)))
  .replace(/&#(\d{1,7});?/g, (_, d) => point(Number(d)))
  .replace(/&([a-z]{2,8});/gi, (_, n) => NAMED[n] ?? NAMED[n.toLowerCase()] ?? " ")
  .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "");

/** Sayfa baytları -> metin. UTF-8 değilse (eski Türkçe haber siteleri: iso-8859-9 / windows-1254) doğru kodlamayla okur. */
export function decodeHtml(buf) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf, { stream: true }); } catch { /* UTF-8 değil */ }
  const head = buf.subarray(0, 4096).toString("latin1");
  const named = (head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i) ?? head.match(/<\?xml[^>]+encoding\s*=\s*["']([\w-]+)/i) ?? [])[1] ?? "";
  if (named && !/^utf-?8$/i.test(named)) { try { return new TextDecoder(named).decode(buf); } catch { /* bilinmeyen kodlama adı */ } }
  const utf = buf.toString("utf8"), broken = (utf.match(/\uFFFD/g) ?? []).length;
  return broken <= 20 && broken * 2000 < utf.length ? utf : new TextDecoder("windows-1254").decode(buf);
}

const DROP = /<(script|style|noscript|template|svg|iframe|nav|footer|aside|button|select|figcaption|video|audio|object)\b[\s\S]*?<\/\1\s*>/gi;
// Öznitelik içinde ">" geçebilir (BOXROX: @click="... => ..."): tırnaklı değerler bütün olarak atlanır
const TAG = /<\/?[a-z][^\s"'<>]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
/** Etiketleri sadeleştirir: adı kalır, öznitelikleri atılır; class/id ve articleBody işareti korunur. */
const slim = (html) => String(html).replace(TAG, (t) => {
  const n = (t.match(/^<\/?[a-z][a-z0-9:-]*/i) ?? ["<x"])[0];
  if (n[1] === "/" || t.length < 40) return t.replace(/=\s*(?:"[^"]*[<>][^"]*"|'[^']*[<>][^']*')/g, "");
  const keep = [...t.matchAll(/\s(class|id|itemprop|property)\s*=\s*("[^"<>]{0,400}"|'[^'<>]{0,400}')/gi)].map((m) => ` ${m[1]}=${m[2]}`).join("");
  return `${n}${keep}>`;
});
const strip = (html) => slim(String(html).replace(/<!--[\s\S]*?-->/g, " ").replace(/<head\b[\s\S]*?<\/head\s*>/i, " ").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")).replace(DROP, " ")
  // ASP.NET siteleri bütün sayfayı tek <form> içine koyar: yalnızca küçük formlar (arama, bülten) atılır
  .replace(/<form\b[\s\S]*?<\/form\s*>/gi, (m) => (m.length < 3000 ? " " : m));

const JUNK = /^(?:view this post on instagram|bu gönderiyi instagram'da gör|a post shared by.*|share|tweet|facebook|twitter|x|whatsapp|telegram|linkedin|pinterest|e-?mail|print|copy link|advertisement|sponsored|menu|search|loading|reklam|paylaş|yazdır|abone ol|giriş yap|kaydet|ara|a\+|a-|google news'te takip et|\d+\s*(?:comments?|shares?|yorum|dk|min(?:ute)?s?(?: read)?)|(?:son )?güncelle(?:me|nme)\b.{0,40}|(?:photo|image|foto(?:ğraf)?|görsel)\s*(?:credit|by|:).{0,80})$/i;
const STOP = /^(?:related|other news|more (?:news|from|stories|on)|you (?:may|might) (?:also )?(?:like|enjoy)|read (?:more|next|also)|recommended|trending|latest (?:news|posts|stories|articles)|most (?:read|popular)|popular (?:posts|now)|up next|share this|leave a (?:reply|comment)|comments?\b|post navigation|about the author|sign up|subscribe|newsletter|join (?:our|the) |tags?:|(?:son|diğer|ilgili|benzer|öne çıkan|güncel) haberler|ilgini(?:zi)? çekebilir|bunlar da|bu haberler de|günün (?:manşetleri|haberleri)|(?:en )?çok okunan|yorumlar\b|yorum (?:yap|yaz)|etiketler|yazarın diğer|sıradaki haber|diğer$)/i;

// "DİĞER", "İLGİLİ HABERLER": /i bayrağı İ harfini tanımaz, Türkçe küçük harfle de bakılır
const hits = (re, t) => re.test(t) || re.test(t.toLocaleLowerCase("tr"));
/** HTML parçası -> satırlar: [{ t, kind }] (kind: "h" başlık, "li" madde, "tr" tablo satırı, "" düz metin). Menü satırları atılır. */
export function htmlLines(html) {
  const s = strip(html)
    .replace(/\s+/g, " ")
    .replace(/<a\b[^>]*>/gi, "\u0001").replace(/<\/a\s*>/gi, "\u0002")
    .replace(/<\/t[dh]\s*>/gi, " | ").replace(/<t[dh]\b[^>]*>/gi, "")
    .replace(/<h[1-6]\b[^>]*>/gi, "\n\u0003").replace(/<li\b[^>]*>/gi, "\n\u0004").replace(/<tr\b[^>]*>/gi, "\n\u0005")
    // Tablo hücresindeki <p>/<div>/<br> satırı bölmesin: yalnızca tablo dışında satır başı olur (aşağıda birleştirilir)
    .replace(/<br\s*\/?>|<\/?(?:p|div|section|article|header|main|ul|ol|dl|dt|dd|blockquote|table|tbody|thead|figure|h[1-6]|hr)\b[^>]*>|<\/(?:li|tr)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  const out = [];
  let row = null;
  for (const raw of s.split("\n")) {
    // Satır içindeki tablo parçaları tek satırda toplanır
    if (/^\s*\u0005/.test(raw)) row = { t: "", kind: "tr", links: 0 };
    const kind = /^\s*\u0003/.test(raw) ? "h" : /^\s*\u0004/.test(raw) ? "li" : /^\s*\u0005/.test(raw) ? "tr" : "";
    const links = [...raw.matchAll(/\u0001([^\u0001\u0002]*)\u0002/g)].map((m) => decodeEntities(m[1]).trim()).join(" ").length;
    const t = decodeEntities(raw.replace(/[\u0001-\u0005]/g, "")).replace(/\s+/g, " ").trim();
    if (row && (kind === "tr" || (!kind && / \|\s*$|^\|/.test(raw.replace(/[\u0001-\u0005]/g, ""))))) {
      row.t = `${row.t} ${t}`.trim(); row.links += links;
      if (!out.includes(row)) out.push(row);
      continue;
    }
    if (t) row = null;
    if (t) out.push({ t, kind, links });
  }
  return out.map((l) => ({ ...l, t: l.t.replace(/(?:\s*\|\s*)+$/, "").replace(/^(?:\|\s*)+/, "").replace(/(?:\s*\|\s*){2,}/g, " | ").trim() }))
    .filter((l) => l.t && /[\p{L}\p{N}]/u.test(l.t) && !hits(JUNK, l.t) && !(l.links > l.t.length * 0.8 && l.t.length < 120));
}

const size = (lines) => lines.reduce((a, l) => a + l.t.length + 1, 0);
/** "İlgili haberler", "Trending" gibi bölüm başlığında kesilir (makale başladıktan sonra). */
function cutTail(lines) {
  let n = 0;
  for (const [i, l] of lines.entries()) {
    if (n >= 300 && l.t.length < 70 && hits(STOP, l.t)) return lines.slice(0, i);
    n += l.t.length + 1;
  }
  return lines;
}
const print = (lines) => {
  const seen = new Set();
  // Aynı uzun satır (mobil + masaüstü kopyası) bir kez
  return lines.filter((l) => l.t.length < 40 || (!seen.has(l.t) && seen.add(l.t))).map((l) => (l.kind === "li" ? `- ${l.t}` : l.t)).join("\n");
};

/** Açılış etiketinden başlayıp eşleşen kapanışa kadar olan iç HTML (iç içe aynı etiketler sayılır). */
function inner(html, at, tag) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = at;
  let depth = 0, start = -1, m;
  while ((m = re.exec(html))) {
    if (m[1]) { if (--depth <= 0) return html.slice(start, m.index); } else { if (!depth++) start = re.lastIndex; }
  }
  return start >= 0 ? html.slice(start) : "";
}
const BODY_CLASS = /<(div|section|td|span)\b[^>]*(?:class|id)\s*=\s*["'][^"']*(?<![\w-])(?:entry-content|post-content|article-(?:body|content|text)|article__(?:body|content)|story-(?:body|content)|news-(?:detail|content|text)|haber-?(?:detay|icerik|metni?)|content-(?:detail|text)|detay|icerik|td-post-content|single-content|page-content)(?![\w-])[^"']*["'][^>]*>/gi;

function ldBody(html) {
  let best = "";
  for (const m of String(html).matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const b = m[1].match(/"articleBody"\s*:\s*"((?:[^"\\]|\\[\s\S])*)"/);
    if (!b) continue;
    let t = "";
    try { t = JSON.parse(`"${b[1].replace(/[\u0000-\u001F]/g, " ")}"`); } catch { continue; }
    t = print(htmlLines(decodeEntities(t).replace(/‹(\/?(?:p|br|li|ul|h\d)\b[^›]*)›/gi, "<$1>")));
    if (t.length > best.length) best = t;
  }
  return best;
}

/** Makale metni: en uzun <article>, articleBody alanı ya da bilinen içerik kutusu; yoksa ilk başlıktan sonrası. */
export function pageText(html, max = SOURCE_CHARS) {
  const src = String(html ?? "");
  const cleaned = strip(src);
  const picks = [];
  const add = (part) => { const l = cutTail(htmlLines(part)); if (size(l) >= 400) picks.push(l); };
  for (const m of cleaned.matchAll(/<article\b[^>]*>/gi)) add(inner(cleaned, m.index, "article"));
  for (const m of cleaned.matchAll(/<(\w+)\b[^>]*(?:itemprop|property)\s*=\s*["']articleBody["'][^>]*>/gi)) add(inner(cleaned, m.index, m[1]));
  if (!picks.length) for (const m of [...cleaned.matchAll(BODY_CLASS)].slice(0, 12)) add(inner(cleaned, m.index, m[1]));
  let text = picks.length ? print(picks.sort((a, b) => size(b) - size(a))[0]) : "";
  if (!text) {
    // Kap yok: ilk <h1>'den sonrası (sonraki <h1> başka haberdir); ilk ve son uzun paragraf arasındaki liste/tablo da kalır
    const h = cleaned.search(/<h1\b/i), rest = h >= 0 ? cleaned.slice(h) : cleaned, next = rest.slice(4).search(/<h1\b/i);
    const cut = (part) => { const l = cutTail(htmlLines(part)), long = l.map((x, i) => (x.t.length >= 60 && !x.kind ? i : -1)).filter((i) => i >= 0); return long.length ? l.filter((x, i) => i >= long[0] && i <= Math.max(long.at(-1), ...l.map((y, k) => (y.kind === "tr" || y.kind === "li" ? k : -1)).filter((k) => k <= long.at(-1) + 25)) && (x.kind || x.t.length >= 25)) : []; };
    let l = next > 0 ? cut(rest.slice(0, next + 4)) : cut(rest);
    if (size(l) < 400) l = cut(cleaned);
    text = print(l);
    // Metinsiz sayfa (yalnızca PDF bağlantısı): altbilgi/adres satırları makale sanılmasın. Başlıktan hiç sözcük geçmiyorsa metin yok sayılır.
    const title = decodeEntities((src.match(/<h1\b[^>]*>([\s\S]*?)<\/h1/i) ?? src.match(/<title\b[^>]*>([\s\S]*?)<\/title/i) ?? [])[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr");
    const words = (title.match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 6));
    const low = text.toLocaleLowerCase("tr").split("\n").filter((x) => x.length >= 25 && !title.includes(x.replace(/^- /, ""))).join("\n");
    if (words.length && words.filter((w) => low.includes(w)).length < Math.min(2, words.length)) text = "";
  }
  const ld = ldBody(src);
  if (ld.length >= 400 && text.length < ld.length * 0.7) text = ld;
  return text.length > max ? text.slice(0, max).replace(/\n[^\n]*$/, "") : text;
}

/** RSS'in içindeki tam makale (content:encoded) -> metin. */
export function feedText(html, max = SOURCE_CHARS) {
  const t = print(cutTail(htmlLines(html))).replace(/\n?(?:The post|Yazı) .{0,200} (?:appeared first on|ilk önce) .{0,80}$/i, "");
  return t.length > max ? t.slice(0, max).replace(/\n[^\n]*$/, "") : t;
}

const iso = (v) => { const d = new Date(String(v ?? "").trim()); return Number.isNaN(d.getTime()) || d.getFullYear() < 2005 ? "" : d.toISOString(); };
/** Sayfanın yayın ve güncelleme zamanı (ISO; yoksa ""). Google News eski haberi yeni gibi getirdiğinde yakalanır. */
export function pageDates(html) {
  const h = String(html ?? "");
  const pick = (names) => {
    for (const n of names) {
      const m = h.match(new RegExp(`<(?:meta|time|span)\\b[^>]*(?:property|name|itemprop)\\s*=\\s*["']${n}["'][^>]*?(?:content|datetime)\\s*=\\s*["']([^"']{8,40})["']`, "i"))
        ?? h.match(new RegExp(`<(?:meta|time|span)\\b[^>]*(?:content|datetime)\\s*=\\s*["']([^"']{8,40})["'][^>]*?(?:property|name|itemprop)\\s*=\\s*["']${n}["']`, "i"))
        ?? h.match(new RegExp(`"${n}"\\s*:\\s*"([^"]{8,40})"`));
      const d = m && iso(m[1]);
      if (d) return d;
    }
    return "";
  };
  return { published: pick(["article:published_time", "datePublished", "og:article:published_time", "pubdate"]), modified: pick(["article:modified_time", "dateModified", "og:updated_time"]) };
}
