// Yayın öncesi metin onarımı: ücretsiz, yapay zeka çağrısı yok. guard.mjs kullanır (2026-12-23 denetimi).
// Amaç: parası ödenmiş taslak küçük bir biçim hatası yüzünden (yazıyla sayı, kapakta kullanılmayan alan) çöpe gitmesin;
// silinen adresten kalan kopuk cümle ("ayrıntılar 'da.") ve tarihi geçmiş "açılıyor" haberi de yayınlanmasın.

const lower = (t) => String(t ?? "").toLocaleLowerCase("tr");
const isUpper = (w) => w.length > 1 && w === w.toLocaleUpperCase("tr") && w !== w.toLocaleLowerCase("tr");
const isCapital = (w) => /^\p{Lu}/u.test(w) && !isUpper(w);
/** Metnin bu noktası cümle ya da satır başı mı? */
const atStart = (before) => /(?:^|[.!?:;•(\n-])[ \t"']*$/.test(before);

// ---------------------------------------------------------------- yazıyla sayı -> rakam (kullanıcı kuralı: tüm sayılar rakamla)
const UNIT = new Map([["bir", 1], ["iki", 2], ["üç", 3], ["dört", 4], ["beş", 5], ["altı", 6], ["yedi", 7], ["sekiz", 8], ["dokuz", 9]]);
const TEN = new Map([["on", 10], ["yirmi", 20], ["otuz", 30], ["kırk", 40], ["elli", 50], ["altmış", 60], ["yetmiş", 70], ["seksen", 80], ["doksan", 90]]);
const isNum = (w) => UNIT.has(w) || TEN.has(w) || w === "yüz" || w === "bin";
// Eşsesliler: altı (alt), yedi (yemek), on, yüz (surat, yüzmek), bin (binmek). Yalnızca sayı bağlamında çevrilir.
const AMBIGUOUS = new Set(["altı", "yedi", "on", "yüz", "bin"]);
const COUNTED = /^(?:sporcu|koşucu|yarışmacı|yarışçı|atlet|kişi|takım|ekip|çift|ülke|şehir|şehr|ilçe|kıta|gün(?!eş)|hafta|yıl|sezon|saat|dakika|saniye|salise|kilometre|metre|santim|kilo|gram|litre|kalori|tekrar|kez|kere|defa|tur|set|seri|raunt|raund|round|istasyon|etap|etab|parkur|bölüm|hareket|antrenman|seans|ders|yarış|maraton|etkinlik|organizasyon|turnuva|madalya|kupa|rekor|derece|puan|sıra|basamak|katılımcı|kadın|erkek|çocuk|genç|gönüllü|hakem|antrenör|uzman|salon|kulüp|kulüb|merkez|nokta|adım|başlık|başlığ|madde|soru|kural|kategori|sınıf|grup|grub|branş|farklı|ayrı|yeni|büyük|küçük|kısa|uzun|ana|türk|yabancı|yerli|milli|bölgesel|ulusal|uluslararası|wod|workout|event|kontenjan|bilet|kota|finalist|şampiyon|dünya|avrupa|burpee|wall|squat|lunge|pull|push|box|deadlift|thruster|snatch|clean|barfiks|şınav|mekik|yaş)|^(?:ay(?:lık|da|dan|ı|a|ın|dır)?|il(?:de|den)?|mil|km|m|kg)$/u;
const PERSON = /^(?:sporcu|koşucu|yarışmacı|yarışçı|atlet|kişi|katılımcı|gönüllü|seyirci|izleyici|taraftar|öğrenci|çocuk|genç|kadın|erkek|üye|bisikletçi|yüzücü)/u;
const NUMBERY_BEFORE = new Set(["ilk", "son", "toplam", "tam", "yaklaşık", "yüzde", "iyi", "artı"]);
// "23 yaş altı", "3 saat altı", "su altı": sayı değil, "altında"
const UNDER_BEFORE = /^(?:yaş|saat|dakika|saniye|kilometre|km|metre|su|deniz|yer|ayak|çatı|gün|kilo|kg|ton|sıfır|peynir|baraj)/u;
const DISTRIBUTIVE = /^(?:birer|ikişer|üçer|dörder|beşer|altışar|yedişer|sekizer|dokuzar|onar|yirmişer|otuzar|kırkar|ellişer|altmışar|yetmişer|seksener|doksanar|yüzer|biner)$/u;
const INFLECTION = /^(?:[nys]?[ıiuü](?:n|n[ıiuü]n?|nd[ae]n?)?|y?[ae]|[dt][ae]n?)$/u;
const ORDINAL = /^[ıiuü]?nc[ıiuü]$/u;

const dots = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
// Binlik nokta 5+ hanede ve kişi sayısında (2.000 koşucu, 42.195 m); ölçüde 4 hane ayraçsız (1000 m)
const fmt = (n, person) => (n >= 10000 || (n >= 1000 && person) ? dots(n) : String(n));

/** w[i]'den başlayan geçerli en uzun sayı (1-999.999): { v, j } ya da null. "iki bin beş yüz" -> 2500, "iki üç" -> 2 */
function readNumber(w, i) {
  const small = (k) => {
    let v = 0, j = k;
    if ((UNIT.get(w[j]) ?? 0) > 1 && w[j + 1] === "yüz") { v = UNIT.get(w[j]) * 100; j += 2; }
    else if (w[j] === "yüz") { v = 100; j++; }
    if (TEN.has(w[j])) { v += TEN.get(w[j]); j++; }
    if (UNIT.has(w[j])) { v += UNIT.get(w[j]); j++; }
    return j > k ? { v, j } : null;
  };
  const a = w[i] === "bin" ? { v: 1, j: i } : small(i);
  if (!a) return null;
  if (w[a.j] !== "bin" || (w[i] !== "bin" && a.v === 1)) return a;
  const b = small(a.j + 1);
  return { v: a.v * 1000 + (b?.v ?? 0), j: b?.j ?? a.j + 1 };
}

/** "yüzden", "bine", "ikisi", "ikinci" -> { stem, suf }; sayı sözcüğü değilse null */
function inflected(w) {
  for (const stem of [...UNIT.keys(), ...TEN.keys(), "yüz", "bin"]) {
    const forms = stem === "dört" ? ["dört", "dörd"] : [stem];
    for (const f of forms) {
      if (!w.startsWith(f) || w.length === f.length) continue;
      const suf = w.slice(f.length);
      if (INFLECTION.test(suf) || ORDINAL.test(suf)) return { stem, suf };
    }
  }
  return null;
}

/**
 * Yazıyla sayıları rakama çevirir. keep: dokunulmayacak özel ad (etkinlik adı, ör. "Yedi Tepe Koşusu").
 * Döner: { text, left } (left: çevrilemeyen açık sayı sözcükleri; süzgeç bunlarda reddeder).
 */
export function fixNumbers(text, keep = "") {
  let src = String(text ?? "");
  if (!/\p{L}/u.test(src)) return { text: src, left: [] };
  const left = [];
  src = src.replace(/(?<!\p{L})(d[öÖ]rt b[iİ]r) (?=(?:yan|taraf|köşe|kent|bölge)\p{L}*)/giu, (m) => (isUpper(m.trim().split(" ")[0]) ? "HER " : isCapital(m) ? "Her " : "her "));
  // 2 bin koşucu -> 2.000 koşucu; 41 bin 400 -> 41.400; 1 milyon 500 bin -> 1.500.000
  const personAhead = (s) => (s.match(/^[ \u00a0]+(\p{L}+)(?:[ \u00a0]+(\p{L}+))?/u) ?? []).slice(1).some((x) => x && PERSON.test(lower(x)));
  src = src.replace(/(?<![\p{L}\d.,:])(\d{1,3})[ \u00a0]+m[iİ]lyon[ \u00a0]+(\d{1,3})[ \u00a0]+b[iİ]n(?![\p{L}'])/giu, (m, a, b) => dots(Number(a) * 1e6 + Number(b) * 1e3));
  src = src.replace(/(?<![\p{L}\d.,:])(\d{1,3}(?:,\d)?)[ \u00a0]+b[iİ]n(?![\p{L}'])(?:[ \u00a0]+(\d{3}|\d{1,2}(?![ \u00a0]+(?:km|kilometre|metre|m|dakika|saniye|saat|kg|ocak|şubat|mart|nisan|mayıs|haziran|temmuz|ağustos|eylül|ekim|kasım|aralık)(?!\p{L})))(?![\d.,:]*\d))?/giu,
    (m, a, b, off, all) => fmt(Math.round(Number(a.replace(",", ".")) * 1000) + Number(b ?? 0), personAhead(all.slice(off + m.length))));

  const lowSrc = lower(src);
  const spans = [];
  const kw = lower(keep).replace(/\s*\b20\d\d\b\s*/g, " ").trim();
  if (kw.length >= 5 && lowSrc.length === src.length && kw.split(/\s+/).some(isNum)) for (let p = lowSrc.indexOf(kw); p >= 0; p = lowSrc.indexOf(kw, p + 1)) spans.push([p, p + kw.length]);
  const kept = (t) => spans.some(([a, b]) => t.s >= a && t.e <= b);

  const tok = [...src.matchAll(/\p{L}+/gu)].map((m) => ({ s: m.index, e: m.index + m[0].length, raw: m[0], w: lower(m[0]) }));
  const adj = (k) => k + 1 < tok.length && /^[ \u00a0]+$/.test(src.slice(tok[k].e, tok[k + 1].s));
  let out = "", pos = 0;
  const put = (s, e, t) => { out += src.slice(pos, s) + t; pos = e; };

  for (let k = 0; k < tok.length;) {
    if (!isNum(tok[k].w) || kept(tok[k])) { k++; continue; }
    let n = k + 1;
    while (n < tok.length && adj(n - 1) && isNum(tok[n].w) && !kept(tok[n])) n++;
    const run = tok.slice(k, n), words = run.map((t) => t.w);
    const next = adj(n - 1) ? tok[n] : null, next2 = next && adj(n) ? tok[n + 1] : null;
    const prev = k > 0 && adj(k - 1) ? tok[k - 1].w : "";
    const first = run[0], begins = atStart(src.slice(0, first.s));
    k = n;
    // Cümle ortasında büyük harfle başlayıp büyük harfle süren sayı özel addır ("Üç Deniz Ultra", "On" markası)
    if (!begins && isCapital(first.raw) && ((next && isCapital(next.raw)) || (first.w === "on" && run.length === 1))) continue;
    if (first.w === "on" && run.length === 1 && isCapital(first.raw) && next && /^(?:koşu|spor|ayakkabı|running|sponsor|ekib|marka)/u.test(next.w)) continue;
    if (next && DISTRIBUTIVE.test(next.w)) { left.push(`${first.raw} ${next.raw}`); continue; }
    const person = [next, next2].some((t) => t && PERSON.test(t.w));
    // "iki yüzden fazla" -> 200'den fazla, "yirmi ikinci" -> 22.
    const inf = next && !kept(next) ? inflected(next.w) : null;
    if (inf) {
      const all = [...words, inf.stem], r = readNumber(all, 0);
      if (r && r.j === all.length && r.v > 1) {
        const tail2 = adj(n) && adj(n + 1) ? tok[n + 2] : null;
        const p2 = [next2, tail2].some((t) => t && PERSON.test(t.w));
        put(first.s, next.e, ORDINAL.test(inf.suf) ? `${r.v}.` : `${fmt(r.v, p2)}'${isUpper(next.raw) ? inf.suf.toLocaleUpperCase("tr") : inf.suf}`);
        k = n + 1;
        continue;
      }
    }
    // Ardışık sayılar: "iki üç hafta" -> 2-3 hafta, "bir iki" -> 1-2; "bir beş kilometre" -> bir 5 kilometre
    const parts = [];
    for (let i = 0; i < words.length;) { const r = readNumber(words, i); if (!r) break; parts.push({ v: r.v, a: i, b: r.j }); i = r.j; }
    const items = [];
    for (let i = 0; i < parts.length; i++) {
      const a = parts[i], b = parts[i + 1];
      if (b && a.v < b.v && b.v - a.v <= Math.max(5, a.v) && (a.v > 1 || b.v === 2)) { items.push({ a: a.a, b: b.b, t: `${fmt(a.v, person)}-${fmt(b.v, person)}`, range: true }); i++; } else items.push({ a: a.a, b: a.b, v: a.v });
    }
    for (const [i, it] of items.entries()) {
      const s = run[it.a].s, e = run[it.b - 1].e, one = it.b - it.a === 1 ? words[it.a] : "", last = i === items.length - 1;
      if (it.range) { put(s, e, it.t); continue; }
      if (last && next?.w === "buçuk") { put(s, next.e, `${it.v},5`); k = Math.max(k, n + 1); continue; }
      if (one === "bir") continue; // "bir" yazıyla kalır
      if (one && AMBIGUOUS.has(one)) {
        const nx = last ? next : run[it.b];
        const pv = it.a > 0 ? words[it.a - 1] : prev;
        if (one === "altı" && UNDER_BEFORE.test(pv)) continue;
        if (!(nx && COUNTED.test(nx.w)) && !NUMBERY_BEFORE.has(pv)) {
          // Sayı mı değil mi belli olmayan "altı", "yedi", "on" + sözcük: süzgece bildirilir; tek başına kalan "yüz", "bin", "yedi." serbest
          if (nx && ["altı", "yedi", "on"].includes(one) && !/^(?:binlerce|milyonlarca|suyu)$/.test(nx.w)) left.push(`${one} ${nx.w}`);
          continue;
        }
      }
      // Deyim ("dört gözle"): rakamla yazılmaz, cümle değişmeli
      if (last && next && /^(?:gözle|dörtlük|elle)$/.test(next.w)) { left.push(`${one || words[it.a]} ${next.w}`); continue; }
      put(s, e, fmt(it.v, person));
    }
  }
  return { text: out + src.slice(pos), left };
}

// ---------------------------------------------------------------- silinen adres ve @hesap yerine anlamlı söz
// Eskiden adres silinip eki kalıyordu: "ayrıntılar 'da.", "Kayıtlar adresinden alınıyor." (Bodrum, Antalya Ultra, Italian Showdown postları)
const CASE = [[/^[dt][ae]$/, "nde"], [/^[dt][ae]n$/, "nden"], [/^n?[ıiuü]n$/, "nin"], [/^y?[ae]$/, "ne"], [/^y?[ıiuü]$/, "ni"], [/^y?l[ae]$/, "yle"], [/^[dt][ae]ki$/, "ndeki"]];
const caseOf = (suf) => (CASE.find(([re]) => re.test(lower(suf))) ?? [])[1];
const HARD = { nde: "nda", nden: "ndan", nin: "nın", ne: "na", ni: "nı", yle: "yla", ndeki: "ndaki" };
const POSSESSED = /(sitesi|adresi|sayfası|platformu|portalı|hesabı|profili)[ \t]+(?:olan[ \t]+)?$/iu;
const addCase = (noun, c) => noun + (/[ıau]$/iu.test(noun) ? HARD[c] ?? "" : c);

/** Metindeki adresleri "internet sitesi" sözüne çevirir; ekini ve ardından gelen "adresinden" gibi sözü uyumlu yazar. */
export function neutralUrls(text, urlRe) {
  const src = String(text ?? "").replace(/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?:'\p{L}{1,5})?/gu, "e-posta");
  const re = new RegExp(urlRe.source, urlRe.flags.includes("g") ? urlRe.flags : `${urlRe.flags}g`);
  let out = "", pos = 0, hit = false, m;
  while ((m = re.exec(src))) {
    let raw = m[0], end = m.index + raw.length;
    const tail = (raw.match(/[.,;:!?)\]"”»…]+$/) ?? [""])[0];
    raw = raw.slice(0, raw.length - tail.length); end -= tail.length;
    let suf = "";
    const inRaw = raw.match(/'(\p{L}{1,5})$/u), after0 = src.slice(end).match(/^'(\p{L}{1,5})(?!\p{L})/u);
    if (inRaw) suf = inRaw[1]; else if (after0) { suf = after0[1]; end += after0[0].length; }
    let before = out + src.slice(pos, m.index), rest = src.slice(end), put = "";
    hit = true;
    const paren = before.match(/[ \t]*[([][ \t]*(?:[\p{L} ]{0,30}:[ \t]*)?$/u);
    const noun = rest.match(/^[ \t]+(adres|site|sayfa|platform|portal|sistem|uygulama)(\p{L}*)/iu);
    const poss = before.match(POSSESSED);
    const label = before.match(/(?:^|(?<=[.!?\n]))[ \t]*[-•]?[ \t]*([^.!?:\n]{0,40}):[ \t]*$/u);
    if (paren && /^[ \t]*[)\]]/.test(rest)) { before = before.slice(0, paren.index); rest = rest.replace(/^[ \t]*[)\]]/, ""); } else if (noun) {
      const isAdr = /^adres$/i.test(noun[1]), form = lower(noun[2]);
      const c = (form.match(/^(?:s?[ıiuü])?(n[dt][ae]n|n[dt][ae]ki|n[dt][ae]|n[ıi]n|n[ae]|n[ıi]|yl[ae])$/u) ?? [])[1];
      if (poss) { before = before.slice(0, poss.index) + (c ? addCase(poss[1], c.replace(/ı/g, "i").replace(/a/g, "e")) : poss[1]); rest = rest.slice(noun[0].length); } else {
        put = /(?:internet|web)[ \t]+$/iu.test(before) ? "" : "internet ";
        if (isAdr) { put += c ? addCase("sitesi", c.replace(/ı/g, "i").replace(/a/g, "e")) : "sitesi"; rest = rest.slice(noun[0].length); } else rest = rest.replace(/^[ \t]+/, "");
      }
    } else if (/^[ \t]+(?:üzerinden|aracılığıyla|yoluyla|vasıtasıyla|kanalıyla)(?!\p{L})/iu.test(rest)) put = poss ? "" : "internet sitesi";
    else if (suf) {
      const c = caseOf(suf);
      if (c && poss) before = before.slice(0, poss.index) + addCase(poss[1], c);
      else if (c) put = addCase(/(?:internet|web)[ \t]+$/iu.test(before) ? "sitesi" : "internet sitesi", c);
      else put = "internet sitesi";
    } else if (label) {
      if (/kayıt|kayd|başvuru|bilet|katılım/iu.test(label[1])) put = "internet sitesi üzerinden"; else before = before.slice(0, label.index);
    } else if (poss || /(?:site|adres|sayfa|platform|portal)\p{L}*[ \t]*[,:]?[ \t]*$/iu.test(before) || !/[^\s]/.test(before.split("\n").pop()) && !/^[^\n]*\p{L}/u.test(rest)) put = "";
    else put = "internet sitesi";
    if (put.startsWith("internet") && !/:[ \t]*$/.test(before) && atStart(before)) put = `İ${put.slice(1)}`;
    out = before + put;
    // Kalan metin yeni baştan taranmaz: rest'in kaynaktaki yeri korunur
    pos = src.length - rest.length;
    re.lastIndex = Math.max(pos, m.index + 1);
  }
  out += src.slice(pos);
  return hit ? tidy(out) : out;
}

/** "@hesap" etiketi yazılmaz; adı kalır, cümle bozulmaz: "@crossfitgames paylaşımına göre" -> "crossfitgames Instagram paylaşımına göre" */
export function neutralMentions(text) {
  const src = String(text ?? "");
  if (!src.includes("@")) return src;
  const out = src
    .replace(/[ \t]*\([ \t]*(?:[\p{L} ]{0,20}:[ \t]*)?@[\w.]{2,30}[ \t]*\)/gu, "")
    .replace(/(^|\n)[ \t]*[-•]?[ \t]*(?:Instagram|IG|Hesap|Takip)[ \t]*:[ \t]*@[\w.]{2,30}[ \t]*(?=\n|$)/giu, "$1")
    .replace(/(?<![\w.@/])@([\w.]{1,29}\w)(?:'(\p{L}{1,5})(?!\p{L}))?(?=([ \t]+\p{L}+)?)/gu, (m, h, suf, nx, off, all) => {
      const name = h.replace(/[._]+/g, " ").trim(), igBefore = /instagram[ \t]+$/iu.test(all.slice(0, off)), igNext = /instagram/iu.test(nx ?? "");
      if (suf) { const c = caseOf(suf); return `${name}${igBefore ? "" : " Instagram"} ${addCase("hesabı", c ?? "")}`; }
      return /^[ \t]+(?:hesab|sayfa|profil|paylaşım|gönderi|hikaye|reel|açıklama|duyuru)/iu.test(nx ?? "") && !igNext && !igBefore ? `${name} Instagram` : name;
    });
  return out === src ? src : tidy(out);
}

/** Silme sonrası artıklar: boş parantez, noktalama öncesi boşluk, çift boşluk, yalnızca noktalama kalan satır. */
function tidy(t) {
  return t.replace(/\([ \t]*\)|\[[ \t]*\]/g, "").replace(/[ \t]+([.,;!?])(?!\d)/g, "$1").replace(/([.!?])[ \t]*[.,](?=\s|$)/g, "$1").replace(/,[ \t]*\./g, ".").replace(/[ \t]{2,}/g, " ")
    .split("\n").map((l) => l.replace(/[ \t]+$/, "")).filter((l) => !/^[ \t]*[-•.,;:]+[ \t]*$/.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Kesmeli ekin uyumu: ad ya da sayı değişince ek de uyar ("Miami'de" -> "Orlando'da", "2027'de" -> "2026'da")
const DIGIT_NAME = ["sıfır", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"], TEN_NAME = ["", "on", "yirmi", "otuz", "kırk", "elli", "altmış", "yetmiş", "seksen", "doksan"];
const spoken = (w) => {
  const d = (String(w).match(/(\d{1,2})[.:]00$/) ?? String(w).match(/(\d+)$/))?.[1];
  if (!d) return lower(w);
  return /000$/.test(d) ? "bin" : /00$/.test(d) ? "yüz" : /\d0$/.test(d) ? TEN_NAME[Number(d.at(-2))] : DIGIT_NAME[Number(d.at(-1))];
};
export function fitSuffix(word, suf) {
  const w = spoken(word), v = (w.match(/[aeıioöuü]/g) ?? []).pop(), s = lower(suf);
  if (!v) return suf;
  const y = /[aeıioöuü]$/.test(w), A = "aıou".includes(v) ? "a" : "e", I = { a: "ı", ı: "ı", e: "i", i: "i", o: "u", u: "u", ö: "ü", ü: "ü" }[v], D = /[fstkçşhpx]$/.test(w) ? "t" : "d";
  const m = s.match(/^[dt][ae](n|ki)?$/);
  const form = m ? `${D}${A}${m[1] ?? ""}` : /^n?[ıiuü]n$/.test(s) ? `${y ? "n" : ""}${I}n` : /^y?[ae]$/.test(s) ? `${y ? "y" : ""}${A}` : /^y?[ıiuü]$/.test(s) ? `${y ? "y" : ""}${I}` : /^y?l[ae]$/.test(s) ? `${y ? "y" : ""}l${A}` : s;
  return form === s ? suf : isUpper(suf) ? form.toLocaleUpperCase("tr") : form;
}

/** Önünde sözcük kalmamış kesmeli ek (" 'da") ya da içeriği silinmiş "Kayıt:" satırı: bozuk cümle örneği, yoksa "". */
export function brokenText(text) {
  const t = String(text ?? "");
  const orphan = t.match(/(?:^|[\s(])'(?:[dt][ae]n?|[dt][ae]ki|n?[ıiuü]n|y?[ae]|y?[ıiuü]|y?l[ae])(?!\p{L})[^\n]{0,30}/u);
  if (orphan) return orphan[0].trim();
  const label = t.match(/(?:^|\n)[ \t]*[-•]?[ \t]*((?:kayıt|başvuru|bilet|detay|ayrıntı|bilgi|site|web|adres|internet)[\p{L} ]{0,24}:)[ \t]*(?=\n[ \t]*\n|$)/iu);
  return label ? label[1].trim() : "";
}

// ---------------------------------------------------------------- yayıncı adı: alan adından türeyen "Thebarbellspin", "Haberturk" yerine doğru yazım
const PUBLISHERS = {
  thebarbellspin: "The Barbell Spin", roxlyfe: "Rox Lyfe", boxrox: "BOXROX", athletechnews: "Athletech News", hyrox: "HYROX", crossfit: "CrossFit", crossfitgames: "CrossFit Games", games: "CrossFit Games",
  runnersworld: "Runner's World", irunfar: "iRunFar", trailrunnermag: "Trail Runner", triathlonmagazine: "Triathlon Magazine", worldathletics: "World Athletics", worldmarathonmajors: "World Marathon Majors", worldrowing: "World Rowing", sortiraparis: "Sortir à Paris",
  taf: "Türkiye Atletizm Federasyonu", haberturk: "Habertürk", hurriyet: "Hürriyet", ntv: "NTV", ntvspor: "NTV Spor", trthaber: "TRT Haber", trtspor: "TRT Spor", cnnturk: "CNN Türk", dha: "DHA", iha: "İHA", aa: "AA", sozcu: "Sözcü", milliyet: "Milliyet", cumhuriyet: "Cumhuriyet",
  yeniasir: "Yeni Asır", yenimesaj: "Yeni Mesaj", yenisafak: "Yeni Şafak", turkiyegazetesi: "Türkiye Gazetesi", fotomac: "Fotomaç", gazeteduvar: "Gazete Duvar",
};
export function prettySource(name) {
  const n = String(name ?? "").trim();
  const key = n.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?/, "").replace(/\.(?:com|net|org|co|events|tv|news|info|me|io)(?:\.tr)?(?:\/.*)?$/, "").replace(/[^a-z0-9]/g, "");
  return Object.hasOwn(PUBLISHERS, key) ? PUBLISHERS[key] : n;
}

// ---------------------------------------------------------------- slayt alanları: yalnızca görselde çizilen alanlar kalır
// Kapakta çizilmeyen "value" alanı 10 karakter sınırına takılıp taslağı (kullanıcının DM ihbarı dahil) çöpe atıyordu; denetçi de görünmeyen alanı denetliyordu.
const DRAWN = { cover: ["kicker", "title", "subtitle"], text: ["title", "body"], stat: ["label", "value", "body"], table: ["label", "title"], end: ["title", "body"] };
const MOVE = { cover: [["body", "subtitle"]], text: [["subtitle", "body"]], stat: [["title", "label"], ["subtitle", "body"]], table: [["kicker", "label"], ["subtitle", "title"]], end: [["subtitle", "body"]] };
export function drawnFields(slide, type) {
  const v = (k) => (typeof slide?.[k] === "string" || typeof slide?.[k] === "number" ? String(slide[k]).trim() : "");
  // Türü yanlış seçilmiş rakam slaytı: yalnızca etiket + değer dolu
  const t = type === "text" && !v("title") && !v("body") && v("value") && v("value").length <= 10 && v("label") ? "stat" : type;
  const o = { type: t };
  for (const k of DRAWN[t]) if (v(k)) o[k] = v(k);
  for (const [from, to] of MOVE[t]) if (!o[to] && v(from) && !(t === "cover" && v(from).length > 160)) o[to] = v(from);
  if (["text"].includes(t) && Array.isArray(slide?.bullets)) o.bullets = slide.bullets;
  return o;
}

// ---------------------------------------------------------------- tarihi geçmiş olay gelecek ya da şimdiki zamanla yazılmasın
// HYROX London Olympia (12 Aralık'ta çıktı): "11 Aralık'ta açılıyor".
const MONTHS = ["ocak", "şubat", "mart", "nisan", "mayıs", "haziran", "temmuz", "ağustos", "eylül", "ekim", "kasım", "aralık"];
const DATE_RE = new RegExp(`(?<![\\d.:,])(\\d{1,2})(?:[ \\u00a0]*-[ \\u00a0]*(\\d{1,2}))?[ \\u00a0]+(${MONTHS.join("|")})(?!\\p{L})(?:[ \\u00a0]+(20\\d\\d))?`, "gu");
const FUTURE = /(?:acak|ecek)(?:lar|ler|t[ıi]r|lard[ıi]r|lerd[ıi]r)?$/u;
const NOW_VERB = /(?:ıyor|iyor|uyor|üyor)(?:lar|ler)?$/u;
const PAST_VERB = /^\p{L}*(?:(?:[aeıioöuü][lnr]|[şzyğ]|[ıiuü]|l[ae]|n[ae])d[ıiuü]|(?:[şçkps]|[aeiu]t)t[ıiuü]|m[ıiuü]ş(?:t[ıiuü]r?)?)(?:lar|ler|k)?$/u;
const PAST_PART = /(?:[ıiuü]l|[aeıiuü]n|[şyç])[ae]n$|^(?:biten|eren|giden|gelen|kıran)$/u;
const NOT_VERB = new Set(["kendi", "efendi", "kaydı", "soyadı", "üstü", "hattı", "testi", "postu", "dostu", "yurdu", "bayan", "bacak", "gelecek", "yiyecek", "içecek", "giyecek"]);
const sentences = (t) => String(t ?? "").split(/\n+|(?<=[^\d\s][.!?…])\s+|(?<=\d{4}[.!?])\s+(?=\p{Lu})/u).filter((x) => x.trim());
const dayNo = (y, m, d) => Math.round(Date.UTC(y, m, d) / 864e5);

/** Bir cümledeki tarihlerin hepsi geçmişteyse ama fiil gelecek ya da şimdiki zamansa o cümleyi döner; sorun yoksa "". now: TR yerel Date. */
export function tenseIssue(text, now = new Date()) {
  const today = dayNo(now.getFullYear(), now.getMonth(), now.getDate());
  for (const s of sentences(text)) {
    const low = lower(s);
    let n = 0, past = 0;
    for (const m of low.matchAll(DATE_RE)) {
      n++;
      const d = Number(m[2] ?? m[1]), mo = MONTHS.indexOf(m[3]);
      if (m[4]) { if (dayNo(Number(m[4]), mo, d) < today) past++; continue; }
      // Yıl yazılmamışsa en yakın yıl; 45 günden eski ise belirsiz sayılır (gelecek yılki tarih olabilir)
      const y = now.getFullYear(), near = [y - 1, y, y + 1].map((x) => dayNo(x, mo, d) - today).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      if (near < 0 && near >= -45) past++;
    }
    if (!n || past < n) continue;
    // Yalnızca ay adı ya da gelecek yıl geçiyorsa ("5 Aralık tarihli duyuruya göre yarış nisanda / 2027'de yapılacak") fiil o tarihe aittir
    const other = low.replace(DATE_RE, " ");
    if (new RegExp(`(?<!\\p{L})(?:${MONTHS.join("|")}|göre|tarihli|itibarıyla|itibariyle)(?!\\p{L})`, "u").test(other)) continue;
    if ([...other.matchAll(/(20\d\d)(?:'[dt][ae]|\s+(?:yıl|sezon)ında|\s+(?:yıl|sezon)unda)/gu)].some((m) => Number(m[1]) > now.getFullYear())) continue;
    const w = (low.match(/\p{L}+/gu) ?? []).filter((x) => !NOT_VERB.has(x));
    if (w.some((x) => x.length > 3 && (PAST_VERB.test(x) || PAST_PART.test(x)))) continue;
    const future = w.some((x) => FUTURE.test(x)), current = w.some((x) => NOW_VERB.test(x)) || /kadar\s+açık(?!\p{L})/u.test(low);
    // "1 Aralık'tan itibaren alınıyor" doğru kullanımdır
    if (future || (current && !/(?<!\p{L})(?:itibaren|beri|bu yana)(?!\p{L})/u.test(low))) return s.trim();
  }
  return "";
}
