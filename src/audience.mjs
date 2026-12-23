// Kitle kuralı: hangi haber Türkiye'deki okura gider? run.mjs'ten ayrıldı (2026-12-23) ki aynı kural ücretli yazımdan ÖNCE, kaynak metnine de uygulanabilsin.
import { TR_PLACE } from "./guard.mjs";

// Kullanıcı kuralı (2026-11-22): sayfa, Türkiye'de yaşayanların katılabileceği/gidebileceği CrossFit, HYROX, ATHX ve koşu yarışları için.
// Uzak ülkelerin yerel yarış/hikaye haberleri (ABD, Hindistan, Güney Afrika...) Türk sporcu yoksa ve çok önemli değilse elenir.
export const NEAR = /^(türkiye|kktc|kıbrıs|yunanistan|bulgaristan|arnavutluk|sırbistan|romanya|gürcistan|azerbaycan|karadağ|kuzey makedonya|bosna hersek|hırvatistan|slovenya|macaristan|polonya|çekya|slovakya|avusturya|almanya|fransa|italya|ispanya|portekiz|hollanda|belçika|isviçre|birleşik krallık|ingiltere|irlanda|danimarka|isveç|norveç|finlandiya|birleşik arap emirlikleri|bae|katar|suudi arabistan|mısır|ürdün|lübnan)$/i;
const HYBRID = ["crossfit", "hyrox", "fonksiyonel"], ENDURANCE = ["kosu", "doga", "su", "bisiklet"];
const TR_HOMETOWN = /(^|[^\p{L}])(istanbul|izmir|antalya|ankara|bursa|bodrum|mersin|adana|eskişehir|kocaeli|konya|kayseri|gaziantep|samsun|trabzon|muğla|denizli|aydın|kuşadası|kapaklı|tekirdağ|edirne|çanakkale|sakarya|balıkesir|manisa|malatya|erzurum|diyarbakır|hatay|ordu|rize|sivas)l[ıiuü](?=$|[^\p{L}]|lar|ler)/u;
const fold = (t) => String(t ?? "").toLocaleLowerCase("tr").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").replace(/[’‘]/g, "'");

/** Dünya maraton majorları ("BMW Berlin-Marathon", "New York City Marathon", "Londra Maratonu'nda") ve maraton/yarı maraton dünya rekoru. */
export function isMajorRun(text) {
  const t = fold(text);
  return /(berlin|londra|london|boston|chicago|sikago|new york|nyc|tokyo|sidney|sydney)[\s-]+((city|20\d\d)[\s-]+)?(maraton|marathon)/.test(t) || /(maraton|marathon)\s+major/.test(t)
    || (/dunya rekoru|world record/.test(t) && /maraton|marathon/.test(t));
}

/** Yazılmış postun kitle dışı kalma gerekçesi; uygunsa "". */
export function offAudience(post, pick) {
  if (!["haber", "hikaye", "duyuru"].includes(pick.kind) || (pick.score >= 9 && pick.kind !== "hikaye")) return ""; // hikayede yüksek puan muafiyeti yok
  // toLocaleLowerCase("tr"): JS /i bayrağı "İ" ile "i"yi eşleştirmez (İspanya, İtalya eleniyordu)
  // HIKAYE incelemesi (Antigravity 30 Kas): harf duyarsız; "Türkiye'ye/nin", "Türkiye adına/şampiyonu/rekoru", "ay-yıldızlı" da Türk bağı.
  // Yalın "Türkiye'de(ki)" sayılmaz (yabancı haberde "Türkiye'deki okurlar" cümlesi sızmasın).
  const trText = `${post.caption ?? ""} ${post.slides?.[0]?.title ?? ""}`.toLocaleLowerCase("tr");
  const country = String(post.country ?? "").trim().toLocaleLowerCase("tr"),
    turk = /(^|[^\p{L}])(türk(?!iye)|türkiye'(den|yi|ye|nin|li)|türkiye (adına|şampiyon|rekor|temsil)|milli (sporcu|takım|atlet)|ay-?yıldızlı)/u.test(trText);
  if (turk || /^(türkiye|turkey|kktc|kıbrıs)$/.test(country)) return "";
  // Ülke boş ama yer Türkiye'de (ör. country "", place "İzmir") → Türkiye içi
  if (!country && TR_PLACE.test(String(post.place ?? "").toLocaleLowerCase("tr"))) return "";
  // Hemşehrilik: "Bodrumlu", "İzmirli sporcu" (Türk basını sporcusunu çoğu kez "Türk" demeden anlatır)
  if (TR_HOMETOWN.test(trText)) return "";
  // Kullanıcı kuralı (2026-11-22, ikinci açıklama): CrossFit/HYROX/ATHX/hibrit fitness haberleri dünyanın her yerinden kapsamda
  // (ABD'deki CrossFit gündemi, Avrupa ve Balkan yarışları, kamuya mal olmuş ünlü sporcular). Uzak ülke süzgeci yalnızca diğer branşlara uygulanır.
  // Hikaye (duygusal/başarı) postu yalnızca Türk sporcu ya da Türkiye bağı varsa; CrossFit/HYROX istisnası buna uygulanmaz
  // (kullanıcı 2026-11-29: "Kai Michelle HYROX Dallas" hikayesini sildi, "Türklere uygun değil")
  if (pick.kind === "hikaye") return "yurt dışı hikaye, Türk sporcu yok";
  if (HYBRID.includes(pick.category)) return "";
  // Dünya maraton majorları (kullanıcı kuralı: büyük ve popüler koşular kapsamda) istisna
  const major = isMajorRun(`${post.eventName ?? ""} ${post.slides?.[0]?.title ?? ""}`);
  if (ENDURANCE.includes(pick.category) && !major) return "yurt dışı koşu/dayanıklılık haberi, Türk sporcu yok";
  if (country && !major && !NEAR.test(country)) return `uzak ülke (${country}), Türkiye'den gidilmesi zor`;
  return "";
}

// Türkiye'deki iller ve yarış yerleri (harfleri sadeleştirilmiş). Başka anlamı olanlar yok: batman, van, muş, ağrı, kaş (kas), side, kemer.
const TR_TOWNS = new RegExp(`(^|[^a-z])(${("adana adiyaman afyon afyonkarahisar amasya ankara antalya artvin aydin balikesir bilecik bingol bitlis bolu burdur bursa canakkale cankiri corum denizli diyarbakir edirne elazig erzincan erzurum eskisehir "
  + "gaziantep giresun gumushane hakkari hatay isparta mersin istanbul izmir kars kastamonu kayseri kirklareli kirsehir kocaeli konya kutahya malatya manisa kahramanmaras mardin mugla nevsehir nigde ordu rize sakarya samsun siirt sinop sivas "
  + "tekirdag tokat trabzon tunceli sanliurfa usak yozgat zonguldak aksaray bayburt karaman kirikkale sirnak bartin ardahan igdir yalova karabuk kilis osmaniye duzce "
  + "iznik sapanca gelibolu gallipoli cesme alacati assos datca erciyes gokceada bozcaada ayvalik urla didim bergama efes ephesus pamukkale abant sarikamis goreme urgup bogazici bosphorus bodrum fethiye marmaris alanya kusadasi cappadocia kapadokya "
  + "uludag kackar kackarlar lycian likya olympos olimpos cirali gocek dalyan akyaka gokova seferihisar edremit gemlik mudanya agva kilyos latmos geyikbayiri aladaglar munzur salda egirdir").split(" ").join("|")}|ida ultra|kaz daglari|belgrad ormani)(?![a-z])`);

/**
 * Aynı kuralın ücretsiz ön hali: kaynak metninde Türkiye ile hiçbir bağ yoksa yazım parası harcanmaz (18-23 Aralık'ta 4 taslak yazıldıktan SONRA elendi).
 * offAudience'tan daha hoşgörülüdür: metinde Türkiye, Türk ya da bir Türk şehri geçmesi yeter. Metin okunamadıysa karar vermez.
 */
export function offAudienceSource(pick, srcItems) {
  if (!["haber", "hikaye", "duyuru"].includes(pick.kind) || (pick.score >= 9 && pick.kind !== "hikaye")) return "";
  if (pick.kind !== "hikaye" && !ENDURANCE.includes(pick.category)) return "";
  const raw = srcItems.map((s) => `${s.title ?? ""}\n${s.eventName ?? ""}\n${s.text || s.snippet || ""}`).join("\n");
  if (raw.replace(/\s/g, "").length < 250) return "";
  const t = fold(raw);
  if (/(^|[^a-z])(turk(?!s and|menistan)|kktc|kibris|milli (sporcu|takim|atlet)|ay-?yildizli)/.test(t)) return "";
  if (TR_PLACE.test(raw.toLocaleLowerCase("tr")) || TR_PLACE.test(raw.toLowerCase()) || TR_HOMETOWN.test(raw.toLocaleLowerCase("tr"))) return "";
  if (TR_TOWNS.test(t)) return "";
  if (pick.kind !== "hikaye" && isMajorRun(raw)) return "";
  return pick.kind === "hikaye" ? "yurt dışı hikaye, metinde Türkiye bağı yok" : "yurt dışı koşu/dayanıklılık haberi, metinde Türkiye bağı yok";
}
