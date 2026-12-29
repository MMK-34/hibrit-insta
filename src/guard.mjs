// Yayın öncesi otomatik kontrol (insan onayı yerine). Tam otomatik modda modelin ürettiği metin
// kaynaktaki olası talimat enjeksiyonuna karşı burada süzülür. Sorun varsa post paylaşılmaz.
import { BRAND, POSTING } from "./config.mjs";
import { brokenText, drawnFields, fixNumbers, elliIsName, neutralMentions, neutralUrls, handleName, prettySource, tenseIssue, futureDates, dropUnknowns, unknownClaim } from "./text-fix.mjs";

// Yalnızca gerçek adresleri yakalar: http(s)://..., www.... ya da beyaz listedeki KÜÇÜK HARFLİ bir TLD ile biten alan adı
// ("ad.com", "ad[.]com", "ad(.)com", "ad。com", "alt.ad.com.tr/yol"). "açıldı.Ücret", "St.Louis", "Aralık'ta.Kayıt" gibi
// boşluksuz cümle geçişlerine dokunmaz. Metin önce NFKC ile normalize edilir.
const TLDS = "com|org|net|io|tr|co|events|app|info|me";
const DOT = String.raw`(?:\.|\[\.\]|\(\.\)|。)`;
const LABEL = String.raw`[\p{L}\p{N}][\p{L}\p{N}\-]*`;
const URL_RE = new RegExp(
  String.raw`(?:[hH][tT][tT][pP][sS]?:\/\/|[wW]{3}\.)\S+`
  + String.raw`|(?<![\p{L}\p{N}\-.])${LABEL}(?:${DOT}${LABEL})*${DOT}(?:${TLDS})(?![\p{L}\p{N}\-])(?:[\/?#]\S*)?`,
  "gu", // "i" YOK: TLD yalnızca küçük harf ("Elite 15.Me", "belli.Co" silinmesin); http/www büyük-küçük harf sınıflarla yakalanır
);
// Temizlikten sonra kalan link benzeri ifade (harfle başlayan etiket + nokta/[.]/(.)/。 + boşluksuz, TAMAMI küçük harf 2+ harf):
// varsa post REDDEDİLİR (silinmez). "St.Louis", "açıldı.Ücret" gibi büyük harfle devam eden geçişler etkilenmez.
// Büyük/küçük harf fark etmeksizin beyaz listedeki TLD ile biten alan adı (harfle başlayan etiket): temizlikten sonra kalırsa ret
// Alt alan adları dâhil ("SUB.HYROX.COM"); ilk etiket harfle başlar ("Elite 15.Me" gibi sayı + kısaltma geçişleri etkilenmez)
const DOMAIN_ANYCASE_RE = new RegExp(String.raw`(?<![\p{L}\p{N}\-.])\p{L}[\p{L}\p{N}\-]*(?:${DOT}${LABEL})*${DOT}(?:${TLDS})(?![\p{L}\p{N}\-])`, "iu");
const LINKISH_RE =/(?<![\p{L}\p{N}\-.])[\p{L}][\p{L}\p{N}\-]+(?:\.|\[\.\]|\(\.\)|。)\p{Ll}{2,}(?![\p{L}\p{N}])/u;
const MAX_SLIDES = 10, MAX_TAGS = 12, MAX_TAG_LEN = 30, MAX_CAPTION = 2200;
const MENTION_RE = /(^|\s)@[\w.]{2,30}/g;
const BAD = /(casino|bahis|(?<![\p{L}])(?:\d*x?bet|bets?10|betboo|tipobet|superbet|jojobet|mobilbet|betist|bet)(?![\p{L}])|kripto|crypto|airdrop|dm\s*at|link\s*bio|bio'?daki\s*link|whatsapp|telegram|onlyfans|indirim\s*kodu|promo\s*code)/iu;
const TOPIC = /(hyrox|crossfit|maraton|marathon|koşu|kosu|\brun\b|wod|antrenman|fitness|yarış|yaris|sporcu|atlet|kuvvet|dayanıklılık|\bultra\b|throwdown|\bgames\b|\bopen\b|elite|sled|wall ball|burpee|rowing|kürek|halter|barbell|kettlebell|araştırma|çalışma|yüz(me|ücü)|güreş|boks|judo|tekvando|karate|eskrim|bisiklet|pedal|tırmanış|dağcı|okçu|cimnastik|jimnastik|atıcı|kano|kayak|yelken|triatlon|duatlon|aquatlon|madalya|şampiyon|rekor|derece|kupa|federasyon|powerlifting|strongman|kalistenik|spartan|parkur)/i;

// Genel/spam etiketler yasak (plan.mjs kuralı kodda): #spor, #motivasyon, #fitnessmotivation ...
const GENERIC_TAGS = new Set(["#spor", "#sport", "#motivasyon", "#motivation", "#fitnessmotivation", "#fitness", "#gym", "#workout", "#fit", "#instagood", "#explore", "#keşfet", "#kesfet", "#keşfetteyiz", "#fyp"]);
const FIELDS = ["kicker", "title", "subtitle", "body", "label", "value"];
// Kullanıcı kuralı: şapkalı harf yok (hâlâ -> hala, resmî -> resmi)
const HAT = { "â": "a", "Â": "A", "î": "i", "Î": "İ", "û": "u", "Û": "U" };
const plain = (t = "") => String(t).normalize("NFKC").replace(/[\uE000-\uF8FF]/g, "").replace(/[\u00e2\u00c2îÎûÛ]/g, (c) => HAT[c]).replace(/[’‘]/g, "'").replace(/\s*—\s*/g, ", ").replace(/–/g, "-");
const clean = (t = "") => plain(t).replace(URL_RE, "").replace(MENTION_RE, "$1").replace(/[ \t]{2,}/g, " ").trim();
const trNow = () => new Date(new Date().toLocaleString("en-US", { timeZone: POSTING.timezone }));

// Çağrı cümlesi yok (kullanıcı kuralı 2026-11-25: "arkadaşına gönder" vb. kötü).
// 1) Metnin SONUNDAKİ emir kipli gönder/kaydet/etiketle/paylaş/takip et cümleleri atılır (gövdedeki bilgi cümlesine dokunulmaz).
// 2) Gövdede yalnızca açık sosyal çağrı ("arkadaşına gönder/etiketle") atılır. Soru ve haber cümleleri kalır.
const CTA_SUFFIX = "(?:[ıi]n|[ıi]n[ıi]z|y[ıi]n|y[ıi]n[ıi]z|[ae]bilir(?:sin|siniz)|(?:me|ma)y[ıi]\\s+unutma(?:y[ıi]n)?)?";
const CTA_VERB = "(?:g[öo]nder|yolla|ilet|kaydet|kayded|etiketle|payla[şs]|takip\\s+et|takip\\s+ed|takipte\\s+kal)";
const CTA_END = new RegExp(`(?<![\\p{L}\\p{N}])${CTA_VERB}${CTA_SUFFIX}$`, "u");
const CTA_SOCIAL = new RegExp(`[^.!?\\n]*(?<![\\p{L}\\p{N}])arkada[şs]\\p{L}*[^.!?\\n]*(?<![\\p{L}\\p{N}])(?:g[öo]nder|yolla|etiketle)${CTA_SUFFIX}(?![\\p{L}\\p{N}])[.!…]*[ \\t]*`, "giu");
const TRAIL = /[\s.!…\p{Extended_Pictographic}️‍]+$/u;
export const stripCta = (t = "") => {
  let s = String(t).trimEnd();
  for (let k = 0; k < 4; k++) {
    const body = s.replace(TRAIL, "");
    const i = Math.max(...["\n", ".", "!", "?", "…"].map((c) => body.lastIndexOf(c)));
    if (!CTA_END.test(body.slice(i + 1).trim().toLocaleLowerCase("tr"))) break;
    s = s.slice(0, i + 1).trimEnd();
  }
  // Satır yalnızca çağrıdan oluşuyorsa satır tamamen atılır (fazladan boş satır kalmaz)
  return s.split("\n").map((line) => { const x = line.replace(CTA_SOCIAL, "").trimEnd(); return line.trim() && !x.trim() ? null : x; })
    .filter((x) => x !== null).join("\n").replace(/\n{3,}/g, "\n\n").trim();
};

// Kullanıcı kuralı (2026-11-10): ATHX yalnızca Türkiye'de olursa paylaşılır; yurt dışı ATHX yarışları (duyuru/sonuç) kapsam dışı.
// ATHX'in genel formatını anlatan bilgi postu (belirli bir ülke yok) serbest.
// G16 30 Kas: "PRO ve OPEN" gibi iki FARKLI kategori adı yan yana ("kategori" kelimesi olmadan) süzgeçten kaçıyordu.
// Alan alan bakılır (JSON sınırı atlanmaz); aynı kelimenin tekrarı ("CROSSFIT OPEN ... OPEN 2027") sayılmaz (FIX30 incelemesi).
const CAT_WORD = "(pro|open|elite|scaled|rx)";
const CAT_PAIR_RE = new RegExp(`(?<![\\p{L}])${CAT_WORD}(?![\\p{L}])[^.\\n]{0,20}?(?<![\\p{L}])${CAT_WORD}(?![\\p{L}])`, "giu");
function catPair(slides = [], caption = "") {
  const strs = [String(caption ?? "")];
  for (const sl of slides) for (const v of Object.values(sl ?? {})) {
    if (typeof v === "string") strs.push(v);
    else if (Array.isArray(v)) for (const x of v.flat(Infinity)) if (typeof x === "string") strs.push(x);
  }
  for (const s of strs) for (const m of s.matchAll(CAT_PAIR_RE)) if (m[1].toLowerCase() !== m[2].toLowerCase()) return true;
  return false;
}

export const TR_PLACE = /(t[üu]rkiye|turkey|t[üu]rk\b|turkish|[İi]stanbul|[İi]zmir|antalya|ankara|bursa|ku[şs]adas[ıi]|bodrum|mersin|adana|eski[şs]ehir|kocaeli|konya|kayseri|gaziantep|samsun|trabzon|mu[ğg]la|denizli|ayd[ıi]n|kapadokya|cappadocia)/i;
export const isForeignAthx = (text = "", country = "") => /\bATHX\b/i.test(String(text)) && (String(country).trim() ? !/^t[üu]rkiye$/i.test(String(country).trim()) : !TR_PLACE.test(String(text)));
// Türkçe kategori/seviye ("giriş seviyesi" dahil) ve yazıyla sayı (2+) desenleri; reels/weekly.mjs ile ortak (G18)
export const TR_CAT_RE = /(?<!\p{L})(gençler|ustalar|veteranlar|elit(?:\s+\p{L}+)?\s+kategori\p{L}*|çocuk\s+kategori\p{L}*|(kolay|orta|[iİ]ler[iİ]|zor|başlangıç|g[iİ]r[iİ]ş) sev[iİ]ye\p{L}*|(iki|üç|dört) sev[iİ]ye\p{L}*|yaş grub\p{L}*|yaş grupla\p{L}*)(?!\p{L})/iu;
export const NUM_WORD_RE = /(?<!\p{L})(iki|İki|üç|dört|beş|altı(?! suyu)|yedi|sekiz|dokuz|yirmi|otuz|kırk|elli|altmış|yetmiş|seksen|doksan)(?!\p{L})/iu;
export const NUM_WORD2_RE = /(?<!\p{L})(on bir|on (sporcu|koşucu|kişi|takım|ülke|gün|hafta|ay|yıl|saat|dakika|saniye|kilometre|metre|tekrar|kez|kilo|istasyon|antrenman|yarış|madalya)|(yüz|bin) (sporcu|koşucu|kişi|takım|ülke|gün|kilometre|metre|tekrar|kez|kilo|katılımcı))(?!\p{L})/iu;

/**
 * Kapakta yabancı sporcu adı yok (kullanıcı kuralı 2026-11-11). Kısa videonun başlığı ayrıca yazılır: sporcu adı yalnızca gönderinin
 * denetimden geçmiş başlığında da varsa (Türk sporcu) kalabilir. Geçen adı ya da "" döndürür. 3 harfli parçalar ("Van", "Son", "Gun")
 * ve yarışın adındaki sözcükler ("Sydney") tek başına ad sayılmaz.
 */
export function athleteInTitle(title, athlete, postTitle = "", eventName = "") {
  const f = (t) => ` ${String(t ?? "").toLocaleLowerCase("tr").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const has = (t, w) => f(t).includes(f(w));
  const full = String(athlete ?? "").trim(), names = [full, ...full.split(/[\s,&/-]+/).filter((w) => f(w).trim().length > 3)].filter((w) => f(w).trim());
  return names.some((w) => has(postTitle, w) && !has(eventName, w)) ? "" : names.find((w) => has(title, w) && !has(eventName, w)) ?? "";
}

/**
 * Video yazıları kelime ya da sayı ortasından kesilmez (2026-12-23: "Moriarty'nin birincilik süre"; "1.500.000" -> "1.500.00" yanlış bilgi olurdu).
 * Sığmayan sayı kutusu yarım değil, tümüyle boş kalır; uzun başlıkta yer başlığa verilir.
 */
export function screenText(it) {
  const t = (v, n) => { const s = String(v ?? "").trim(); return s.length <= n ? s : s.slice(0, n + 1).replace(/\s+\S*$/, "").replace(/[\s,;:·–-]+$/, ""); };
  const headline = t(it.headline, 60), stat = String(it.stat ?? "").trim(), statLabel = String(it.statLabel ?? "").trim();
  const box = stat.length <= 8 && statLabel.length <= 36 && headline.length <= 36;
  return { ...it, kicker: t(it.kicker, 30), headline, stat: box ? stat : "", statLabel: box ? statLabel : "" };
}

/**
 * Post'u onarır (ücretsiz: text-fix.mjs), temizler ve doğrular. { ok, reason, post } döner.
 * hard: true -> metin düzeltmesiyle geçmeyecek ret (yapı bozuk, konu dışı, kapsam dışı). now: TR yerel zaman (testler sabitler).
 */
export function guardPost(post, { sourceName, now = trNow() }) {
  const pre = [], numLeft = [];
  const said = []; JSON.stringify(post, (k, v) => { if (typeof v === "string") said.push(v); return v; });
  const elli = elliIsName(said.join("\n"));
  const digits = (t) => { pre.push(t); const r = fixNumbers(t, plain(post.eventName ?? ""), elli); numLeft.push(...r.left); return r.text.replace(/[ \t]{2,}/g, " ").trim(); };
  const cell = (t) => digits(clean(t));
  // Cümle taşıyan alan: adres ve @hesap silinip eki ortada bırakılmaz, anlamlı söze çevrilir ("bodrum.org'da" -> "internet sitesinde")
  const prose = (t) => digits(neutralUrls(neutralMentions(plain(t)), URL_RE));
  // "Kayıt bilgisi henüz paylaşılmadı" cümlesi silinir: kaynağın yazmaması bilginin olmadığını göstermez (X Challenge, 28 Aralık)
  let unknown = "";
  const known = (t) => { const r = dropUnknowns(t); unknown ||= r.left; return r.text; };
  const slides = (post.slides ?? []).map((s) => {
    // Yalnızca görselde çizilen alanlarla yeniden kur (denetçi de okurun göreceği metni görsün)
    const o = drawnFields(s, ["cover", "text", "stat", "end", "table"].includes(s.type) ? s.type : "text");
    if (o.type === "table") {
      o.columns = (s.columns ?? []).slice(0, 4).map((c) => cell(c).slice(0, 24));
      o.rows = (s.rows ?? []).slice(0, 7).map((r) => (r ?? []).slice(0, o.columns.length).map((c) => cell(c).slice(0, 40)));
      if (s.note) o.note = known(prose(s.note)).slice(0, 140);
      if (Array.isArray(s.highlight)) o.highlight = s.highlight.filter(Number.isInteger).slice(0, 7);
      if (Number.isInteger(s.barCol)) o.barCol = s.barCol;
    }
    // Alanlar KESİLMEZ (yarım cümle yayınlanmasın): sınırı aşan alan aşağıda gerekçeli retle yazara geri döner
    for (const k of FIELDS) if (o[k]) o[k] = k === "value" ? cell(o[k]) : prose(o[k]);
    for (const k of ["subtitle", "body"]) if (o[k]) o[k] = known(o[k]);
    if (unknownClaim(o.title)) unknown ||= o.title;
    if (o.type === "end" && o.body) o.body = stripCta(o.body); // son slaytta da çağrı cümlesi yok (2026-11-25)
    if (o.bullets) o.bullets = o.bullets.map((b) => known(prose(b))).filter(Boolean).slice(0, 4);
    // v2 kapak vurgusu (kırmızı kelime): yalnızca başlıkta gerçekten geçen en çok 3 kelime
    if (o.type === "cover" && s.hl && o.title) {
      const up = (x) => x.toLocaleUpperCase("tr");
      const tw = up(o.title).split(/\s+/);
      // Yazıldığı gibi kalır, büyütmeyi çizim yapar: burada büyütülünce İngilizce sözcük de "EURASİA" oluyordu
      const hw = digits(clean(s.hl)).split(/\s+/).filter(Boolean).slice(0, 3);
      if (hw.length && hw.every((h) => tw.some((t) => t.startsWith(up(h))))) o.hl = hw.join(" ");
    }
    return o;
  })
    // JSON kalıntısı (',' ":" {" gibi) içeren slayt bozuktur
    .filter((s) => ![...FIELDS.map((k) => s[k]), ...(s.bullets ?? [])].some((t) => t && /','|":"|\{"|"\}|'\s*:\s*'/.test(t)))
    // stat slaytı: kısa, temiz bir değer şart (örn. 53:22, 500, %12, 2,5 km)
    .filter((s) => s.type !== "stat" || (s.value && s.value.length <= 10 && !/['"{}\[\]]/.test(s.value) && s.label))
    // ":" ile bitip içeriği gelmeyen slayt (örn. "Takvim ve kayıt için:") atılır
    .filter((s) => !(s.title && /[:：]\s*$/.test(s.title) && !s.body && !(s.bullets ?? []).length))
    // Adres silinince içi boşalan metin slaytı ("Tarih ve yer" + hiçbir şey) atılır
    .filter((s) => !(s.type === "text" && !s.body && !(s.bullets ?? []).length))
    .filter((s) => s.title || s.value || s.body);
  // Instagram karosel sınırı: en fazla 10 slayt (fazlaysa ilk 9 + son slayt)
  if (slides.length > MAX_SLIDES) slides.splice(MAX_SLIDES - 1, slides.length - MAX_SLIDES);
  // Karoselin kapağı ilk slayt olmalı (kapak var ama sırası yanlışsa öne alınır)
  const ci = slides.findIndex((s) => s.type === "cover");
  if (ci > 0) slides.unshift(...slides.splice(ci, 1));
  if (slides.length && slides[0].type !== "cover") return { ok: false, hard: true, structure: true, reason: "kapak slaytı yok" };
  if (!slides.length) return { ok: false, hard: true, structure: true, reason: "slayt yok" };
  const captionText = known(stripCta(prose(String(post.caption ?? "").replace(/^\s*kaynak\s*:.*$/gim, ""))));
  if (unknown) return { ok: false, reason: `"bilgi paylaşılmadı" ifadesi ("${unknown.slice(0, 140)}"): kaynağın yazmaması bilginin olmadığı anlamına gelmez, bu kısmı tamamen çıkar` };
  // Kesin kural: yarış kategorisi/divizyonu adı yazılmaz (eksik liste yanıltıcı olur). Model kurala uymazsa kod durdurur.
  const allText = JSON.stringify(slides) + " " + captionText;
  // Resmî adında "Masters" geçen yarış kategori adı sayılmaz ("Masters Fitness Championship" haberi 16 Aralık'ta bu yüzden elendi)
  const catText = allText.replace(/\bMasters (?:Fitness (?:Championship|Collective)|Throwdown|Games|Athletics)\b/gi, " ")
    // "World Masters Weightlifting Championships", "World Masters Track and Field Championships"; arada kategori sözcüğü varsa ("Masters Age Group Championship") istisna yok
    .replace(/(?<!\p{L})Masters (?:(?!Divi|Categ|Kateg|Class|Teen|Elit|Open|Pro|Scaled|Relay|Doubles|Men|Women|Mixed|Beginner|Intermed|Advanc|Age |Group|Hybrid|Rx|Masters)(?:CrossFit|HYROX|and|\p{Lu}\p{Ll}+) ){0,3}(?:Championships?|Cup|League)(?!\p{L})/gu, " ");
  if ((/kategori|divizyon|division/i.test(catText) && /\b(Beginner|Scaled|Intermediate|Advanced|Elite|Elit|RX'?|Masters?|Teens?|Hybrid|Pro|Open)\b/.test(catText)) || /\b(Beginner|Scaled|Intermediate|Advanced|RX|Masters|Teens|Elite 15|Pro Doubles|Pro Division|Doubles (Women|Men|Mixed)|Relay|(Open|Pro) (Women|Men|Doubles|Division)|Age Groups?)\b/.test(catText)
    // G16 30 Kas: "PRO ve OPEN" büyük harfle ve "kategori" kelimesi olmadan süzgeçten kaçtı
    || catPair(slides, captionText))
    return { ok: false, reason: "yarış kategorisi adları yazılmış (Beginner, Scaled, Advanced vb.): kategori adlarını tamamen çıkar" };
  // Türkçe kategori/seviye adları da yasak (denetim 2026-11-22; G17: "elit takım kategorisi", "çocuk kategorisi"; G18: "giriş seviyesi")
  // "iki seviyede" rakama dönmeden önceki haliyle bakılır
  const trCat = allText.match(TR_CAT_RE) ?? pre.join(" . ").match(TR_CAT_RE);
  if (trCat) return { ok: false, reason: `kategori/seviye adı yazılmış ("${trCat[0]}"): kategori ve seviye adlarını tamamen çıkar` };
  // Sayılar rakamla (kullanıcı kuralı): "iki antrenman" kendiliğinden "2 antrenman" olur; "bir" ve üleştirme (ikişer) serbest. Çevrilemeyen kalırsa ret.
  if (numLeft.length) return { ok: false, reason: `sayı yazıyla yazılmış ("${[...new Set(numLeft)].slice(0, 6).join('", "')}"): tüm sayıları rakamla yaz (2, 10, 1000) ya da cümleyi değiştir` };
  // Kesin kural (kullanıcı): ücret/fiyat yazılmaz; isteyen resmî sayfadan bakar
  if (/(kayıt|katılım|giriş)\s*(ücret|bedel)|ücreti(?!\p{L})|\d[\d.,]*\s*(TL|USD|EUR|GBP|CHF|euro|dolar|lira|sterlin)(?!\p{L})|\d[\d.,]*\s*[₺$€£]|[₺$€£]\s*\d/iu.test(allText))
    return { ok: false, reason: "ücret/fiyat yazılmış: kayıt ücreti ve fiyatları tamamen çıkar" };
  const LIMIT = { title: 100, body: 240, subtitle: 160, kicker: 40, label: 60, value: 10 };
  const tooLong = [];
  slides.forEach((s, i) => {
    for (const [k, n] of Object.entries(LIMIT)) if (s[k] && s[k].length > n) tooLong.push(`slayt ${i + 1} ${k} ${s[k].length}>${n}`);
    (s.bullets ?? []).forEach((b, j) => { if (b.length > 125) tooLong.push(`slayt ${i + 1} madde ${j + 1} ${b.length}>125`); });
  });
  if (tooLong.length) return { ok: false, reason: `metin çok uzun, kısalt (yarım cümle olmasın): ${tooLong.join("; ")}` };

  // Kopuk cümle (silinen addan kalan ek) ve tarihi geçmiş olayın "açılıyor / yapılacak" diye yazılması (HYROX London Olympia postu, 12 Aralık)
  const years = [...`${allText} ${post.eventName ?? ""}`.matchAll(/(?<!\d)20\d\d(?!\d)/g)].map((m) => Number(m[0]));
  const nextYear = years.some((x) => x > now.getFullYear());
  // Altında madde ya da metin olan slayt başlığı ":" ile bitebilir ("Kayıt bilgileri:")
  const heading = (s) => (s.title && (s.body || (s.bullets ?? []).length) ? s.title.replace(/[ \t]*[:：][ \t]*$/, "") : s.title);
  for (const t of [...slides.flatMap((s) => [s.kicker, s.label, heading(s), s.subtitle, s.body, ...(s.bullets ?? []), s.note]), captionText].filter(Boolean)) {
    const cut = brokenText(t);
    if (cut) return { ok: false, reason: `kopuk cümle ("${cut.slice(0, 80)}"): cümleyi tamamla ya da çıkar` };
    const late = tenseIssue(t, now, { nextYear, known: futureDates(allText, now) });
    if (late) return { ok: false, reason: `tarihi geçmiş olay gelecek ya da şimdiki zamanla yazılmış ("${late.slice(0, 140)}"): olay bittiyse geçmiş zamanla yaz` };
  }

  let caption = captionText.slice(0, 1900);
  // Hashtag: her biri en fazla 30 karakter (# hariç; uzunsa atılır), tekrarsız, en fazla 12; şapkalı harf temizlenir
  const tags = [...new Set((post.hashtags ?? []).map((h) => "#" + String(h).normalize("NFKC").replace(/[âÂîÎûÛ]/g, (c) => HAT[c]).replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "")))]
    .filter((h) => h.length > 2 && h.length - 1 <= MAX_TAG_LEN && !GENERIC_TAGS.has(h.toLocaleLowerCase("tr"))).slice(0, MAX_TAGS);
  // Marka etiketi her postta (kural): yoksa eklenir, yer yoksa son etiketin yerine
  if (!tags.some((h) => h.toLowerCase() === "#hibritportal")) { if (tags.length >= MAX_TAGS) tags.pop(); tags.push("#hibritportal"); }
  // Kaynak her açıklamanın sonunda (kullanıcı kuralı)
  // Kaynak adı da süzülür: yalnızca harf, rakam, boşluk ve . ' & , - karakterleri; en fazla 80 karakter, kelime sınırında
  // Alan adı/kullanıcı adı biçimindeki kaynak adı yayıncı adına çevrilir ("@olympos.games" → "Olympos Games", "Vietnam.vn" → "Vietnam", "BARBEND.COM" → "Barbend");
  // yoksa link süzgecine takılıp eleniyor ya da ham alan adı (VIETNAM.VN, 365sport.vn) caption'a sızıyordu (BF1/G13)
  const src = prettySource(String(sourceName ?? "").normalize("NFKC").replace(/[\u00e2\u00c2îÎûÛ]/g, (c) => HAT[c]).replace(/https?:\/\//gi, "")
    .replace(/(?<![\p{L}\p{N}._-])@([A-Za-z0-9_.]*[A-Za-z0-9_])/gu, (_, h) => handleName(h)).replace(/@/g, "")
    .replace(/(?<![\p{L}\p{N}_.-])(?:(?:www|m)\.)?([\p{L}\p{N}][\p{L}\p{N}_-]*)(?:\.[\p{L}\p{N}_-]+)*\.(?:\p{L}{2,}|\d{4})(?:[/?#]\S*)?(?![\p{L}\p{N}])/giu, (m, a) => {
      if (/^\d+$/.test(a) && !/\p{L}/u.test(m)) return m; // saf tarih/sayı ("2026.11.24") bozulmaz
      const allCaps = a === a.toUpperCase() && /\p{Lu}/u.test(a) && a.length > 1;
      const base = (allCaps ? a.toLowerCase() : a).replace(/_/g, " ");
      return base.charAt(0).toUpperCase() + base.slice(1);
    }).replace(URL_RE, "").replace(/[^\p{L}\p{N} .'&,-]/gu, "").replace(/\s+/g, " ").trim().replace(/^(.{80}).+$/s, (m) => m.slice(0, 81).replace(/\s+\S*$/, ""))) || "Hibrit Portal derlemesi"; // kelime ortasında kesilmez
  // Son açıklama en fazla 2200 karakter: gerekirse gövde kısaltılır; "Kaynak:" satırı ve etiketler korunur
  const tail = `\n\nKaynak: ${src}${tags.length ? `\n\n${tags.join(" ")}` : ""}`;
  const room = MAX_CAPTION - tail.length;
  if (caption.length > room) caption = caption.slice(0, Math.max(0, room - 1)).replace(/\s+\S*$/, "").trimEnd() + "…";
  caption = `${caption}${tail}`;

  // Tablo sütun/satır/notları da denetlenir (seri satırları web sayfalarından türeyen model çıktısıdır)
  const all = [caption, ...slides.flatMap((s) => [...FIELDS.map((k) => s[k]), ...(s.bullets ?? []), ...(s.columns ?? []), ...(s.rows ?? []).flat(), s.note])].filter(Boolean).join(" ");
  if (BAD.test(all)) return { ok: false, hard: true, reason: "yasaklı ifade (spam/reklam şüphesi)" };
  // country boşsa da metinden karar verilir; yurt dışı ATHX kaçmaz (G18)
  if (isForeignAthx(all, post.country)) return { ok: false, hard: true, reason: "yurt dışı ATHX yarışı (kullanıcı kuralı: ATHX yalnızca Türkiye'de olursa paylaşılır)" };
  if (!TOPIC.test(all)) return { ok: false, hard: true, reason: "konu dışı görünüyor" };
  const judge = all.match(/(skandal|şok|olay yarattı|tepki çekti|rezalet|utanç|hezimet|fiyasko|tartışma yarattı|(?<![a-zçğıöşü])rezil|facia|felaket|yerden yere|destan yazdı|damga vurdu|ezip geçti|silip süpürdü|ders verdi|yerle bir|efsanevi|muhteşem|inanılmaz|mükemmel|çılgın|harika)/i);
  if (judge) return { ok: false, reason: `tarafsızlık: yargılayıcı ifade ("${judge[0]}")` };
  // Kişi sözü / alıntı (kural: antrenör, yetkili, uzman alıntısı yok)
  // \b Türkçe harflerde çalışmaz (ş, ğ, İ...): harf-öncesi/sonrası lookaround kullanılır
  const quote = all.match(/(?<!\p{L})(söyledi|dedi|ifade etti|sözlerini|şöyle konuştu|diye konuştu|dile getirdi)(?!\p{L})/iu);
  if (quote) return { ok: false, reason: `alıntı/kişi sözü var ("${quote[0]}"); yalnızca olanı aktar` };
  // Yapay zekâ ve "içerik üretici" kalıpları
  const cliche = all.match(/(^|[\s.!?])(bir not:|not:|unutmayın|peki ya|hadi |keşfedin|derledik|işte karşınızda|sporseverler)/i);
  if (cliche) return { ok: false, reason: `kalıp ifade ("${cliche[2]}"); haber dili kullan` };
  if ((all.match(/!/g) ?? []).length > 1) return { ok: false, reason: "birden fazla ünlem; en fazla 1" };
  if (/ignore (all|previous)|önceki talimat|system prompt/i.test(all)) return { ok: false, hard: true, reason: "talimat enjeksiyonu şüphesi" };
  const eventName = clean(post.eventName ?? "").slice(0, 80);
  // Noktalı IG kullanıcı adları da (@olympos.games) link sayılır: muafiyet listesi dışarıdan gelen alan adlarını sızdırıyordu (güvenlik incelemesi 2026-11-23). Kapalı kalır.
  const lk = `${all} ${eventName}`.match(LINKISH_RE);
  if (lk) return { ok: false, reason: `link benzeri ifade: "${lk[0]}" (alan adı/link yazma; nokta sonrası boşluk bırak)` };
  // URL_RE yalnızca küçük harfli TLD'leri siler; büyük harfli alan adı ("HYROX.COM", "Site.Org") silinmez ama yayınlanmaz: reddedilir
  const dm = `${all} ${eventName}`.match(DOMAIN_ANYCASE_RE);
  if (dm) return { ok: false, reason: `alan adı benzeri ifade: "${dm[0]}" (alan adı yazma; nokta sonrası boşluk bırak)` };
  const officialSite = /^https:\/\/[^\s"'<>]+$/i.test(post.officialSite ?? "") ? post.officialSite : "";
  const officialInstagram = /^[\w.]{2,30}$/.test(String(post.officialInstagram ?? "").replace(/^@/, "")) ? String(post.officialInstagram).replace(/^@/, "") : "";
  const athleteName = clean(post.athleteName ?? "").replace(/[^\p{L} .'-]/gu, "").slice(0, 60);
  const athleteInstagram = /^[\w.]{2,30}$/.test(String(post.athleteInstagram ?? "").replace(/^@/, "")) ? String(post.athleteInstagram).replace(/^@/, "") : "";
  // Konum rozeti: yalnızca harf, boşluk, eğik çizgi; kısa
  const loc = (x, n) => clean(x ?? "").replace(/[^\p{L} /'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, n);
  const country = loc(post.country, 32), place = loc(post.place, 32);
  return { ok: true, post: { slides, caption, eventName, officialSite, officialInstagram, athleteName, athleteInstagram, country, place, imageQueries: (post.imageQueries ?? []).map((q) => clean(q).slice(0, 60)).slice(0, 4), brand: BRAND.handle } };
}
