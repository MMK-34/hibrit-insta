// Önemli haber takibi (kullanıcı 2026-12-23: "hiçbir haberi kaçırmayalım, gerekirse sistem oluştur").
// Camianın takip ettiği resmî gelişmeler (CrossFit Games/Open/yarı finaller, HYROX, World Fitness Project, büyük throwdown'lar: tarih, bilet, kayıt,
// eleme, kural, sonuç) temel kaynaklarda çıkınca burada izlenir. Seçici düşük puan verirse taban puan uygulanır; birkaç çalışma boyunca hiç
// seçilmezse aday olarak öne alınır; yine de çıkmazsa gerekçesiyle gün sonu özetine yazılır. Yapay zeka çağrısı yapmaz, kayıt state.watch içindedir.
import { igHasDate } from "./ig-watch.mjs";

const TOPIC = /\bcrossfit\b[^.]{0,40}\b(games|open|quarter-?finals?|semi-?finals?|season|rulebook)\b|\b(quarter|semi)-?finals?\b|\bhyrox\b|\bworld fitness (project|championships?|series)\b|\bwfp\b|\bwfc\b|rogue invitational|wodapalooza|\bwza\b|throwdown|\bathx\b|\bdeka\b|masters fitness (championship|collective)|mayhem (classic|madness)|copa sur|syndicate crown|torian pro|\btfx\b|mad fitness/i;
const ACTION = /\b(dates?|schedule|calendar|tickets?|registrations?|host(s|ed)?|host city|venue|location|headed to|heads to|moves? to|returns? to|comes? to|coming to|heading to|expands?|adds?|added|new (race|city|event|format|division|rules?)|rulebook|rule changes?|format|qualif\w*|roster|line-?up|field|results?|winners?|wins?|won|crowned|rankings?|leaderboard|records?|announce[sd]?|announcement|unveil\w*|reveal\w*|confirm\w*|launch(es|ed)?|cancel\w*|postpone\w*|the end of|walks? away|to retire|bans?|banned|prize|olympics?)\b/i;
const NOISE = /\b(how to(?! (qualify|register|enter|get tickets|buy tickets))|how i|tips|guide|training plan|program(me)?s?|training (for|tips|block)|best (shoes|gear|supplements?)|shoes?|review(ed|s)?|deals?|discounts?|(?<!on )sale|coupon|podcast|opinion|why (you|i|we)|my (first|race)|i (ran|tried|did|learned)|beginner'?s?|nutrition|diet|supplements?|recipes?|mobility|injur\w*|die[sd]?|death|dead|tragedy|tragic|killed|arrest\w*|lawsuits?|sued|sponsor\w*|partnership|partners with|official [\w&' -]{0,30}partners?|net worth|wife|husband|girlfriend|boyfriend|vs\.? )\b/i;

// Yazıma hiç gitmeyecek konular, yapay zekaya sorulmadan elenir. Türkçede \b çalışmaz (ş, ğ, ı): harf sınırı elle yazılır.
const JUNK = [
  [/\b(tragedy|tragic|dies|died|death|dead|killed|fatal|funeral|obituary)\b|(?<!\p{L})(öldü|ölüm\p{L}*|hayatını kaybet\p{L}*|vefat\p{L}*|cenaze\p{L}*|kazada|kaza geçir\p{L}*)(?!\p{L})/iu, "ölüm/kaza haberi"],
  [/otel rezervasyon|konaklama duyuru|vize seminer|gelişim seminer|hakem semineri|antrenör semineri/iu, "seminer/konaklama duyurusu"],
];
export function junkReason(item) {
  // Büyük harfli Türkçe başlık da yakalansın: JS'in harf duyarsız araması "I" ile "ı"yı, "İ" ile "i"yi eşleştirmez
  const t = String(item.title ?? ""), low = t.toLocaleLowerCase("tr");
  // Rekor "ölü" gibi mecazlar değil, yalnızca başlık: gövdede geçen tek sözcük haberi elemesin
  return (JUNK.find(([re]) => re.test(t) || re.test(low)) ?? [])[1] ?? "";
}

/** Temel kaynaktaki (config core) ya da izlenen resmî hesaptaki önemli gelişme mi? Gerekçe metni ya da "". */
export function mustCover(item) {
  const t = String(item.title ?? "").replace(/^@\S+ Instagram paylaşımı:\s*/, "");
  if (item.curated) {
    // Organizatör paylaşımlarının çoğu tekrar ve geri sayım: yalnızca konusu (kayıt, eleme, bilet, yer, sonuç) VE açık tarihi olan paylaşım önemli sayılır
    const raw = `${t}\n${item.text ?? ""}`, c = `${raw}\n${raw.toLocaleLowerCase("tr")}`;
    return /\b(registrations?|register|qualif\w*|results?|tickets?|venue|save the date|announce[sd]?|champions?|rulebook)\b|kayıt|kayit|ön eleme|sonuç|açıkland|bilet/iu.test(c) && igHasDate(c) ? "organizatör duyurusu" : "";
  }
  if (!item.core || NOISE.test(t) || /\?\s*$/.test(t)) return "";
  const topic = t.match(TOPIC);
  return topic && ACTION.test(t) ? `resmî gelişme: ${topic[0].toLowerCase().slice(0, 40)}` : "";
}

const DAY = 864e5;
/**
 * Önemli adayları kayda geçirir ve kaç seçim turunda göründüğünü sayar. 10 günden eski kayıt silinir.
 * count=false: bu çalışmada seçim yapılmadı (kota, bütçe); tur sayılmaz, haber hiç sıraya girmediyse gerekçesi (why) yazılır.
 */
export function trackMust(watch, items, now = Date.now(), { count = true, why = "" } = {}) {
  for (const [id, w] of Object.entries(watch)) if (now - Date.parse(w.last ?? 0) > 10 * DAY) delete watch[id];
  for (const i of items) {
    if (!i.must) continue;
    const w = (watch[i.id] ??= { t: String(i.title ?? "").slice(0, 160), u: String(i.url ?? "").slice(0, 300), first: new Date(now).toISOString(), n: 0, st: "", why: "" });
    if (!w.n && !w.st) w.why = count ? "" : why;
    if (count) w.n++;
    w.last = new Date(now).toISOString();
  }
  return watch;
}

/** Sonucu yazar: "yayında", "elendi", "tekrar", "bekliyor". Kayıtta olmayan haber için bir şey yapmaz. */
export function markMust(watch, ids, st, why = "", now = Date.now()) {
  for (const id of ids ?? []) if (watch[id]) { watch[id].st = st; watch[id].at = new Date(now).toISOString(); watch[id].why = String(why).replace(/\s+/g, " ").slice(0, 200); }
}

/** Seçici önemli habere 5-6 verdiyse eşik puanına çıkarılır (ön eleme, süzgeç ve denetçi yine çalışır). */
export function raiseMust(picks, items, floor) {
  for (const p of picks) {
    const it = items.find((i) => (p.ids ?? []).includes(i.id) && i.must);
    if (!it) continue;
    p.must = it.must;
    if (p.score >= 5 && p.score < floor) { p.was = p.score; p.score = floor; }
  }
  return picks;
}

const guessKind = (t) => (/\b(dates?|schedule|tickets?|registrations?|venue|headed to|qualif\w*|coming to|comes to|adds?|new (race|city|event))\b/i.test(t) && !/\b(results?|wins?|won|winners?|crowned|rankings?)\b/i.test(t) ? "duyuru" : "haber");
const guessCategory = (t, cat) => (/hyrox/i.test(t) ? "hyrox" : /\bathx\b|\bdeka\b|spartan/i.test(t) ? "fonksiyonel" : /crossfit|semi-?final|quarter-?final|throwdown|world fitness|\bwf[pc]\b|rogue|wodapalooza|\bwza\b|mayhem|copa sur|games/i.test(t) ? "crossfit" : cat || "genel");
/**
 * En az `minRuns` seçim turunda görünüp hiç seçilmeyen önemli haber aday olarak eklenir (yalnızca temel haber siteleri; organizatör
 * hesapları aynı çağrıyı her gün yinelediği için dahil değil). Zaten sonuçlanan ya da benzeri paylaşılan haber eklenmez.
 */
export function overduePicks(watch, items, picks, { minRuns = 3, max = 1, score = 7, isDup = () => false } = {}) {
  const chosen = new Set(picks.flatMap((p) => p.ids ?? [])), out = [];
  for (const i of items) {
    if (out.length >= max) break;
    const w = watch[i.id];
    if (!i.must || i.curated || !w || w.st || w.n < minRuns || chosen.has(i.id)) continue;
    const dup = isDup(i);
    if (dup === "belki") { w.why = "benzer başlıklı gönderi var, öne alınmadı"; continue; } // aday kalır, gün sonu özetinde görünür
    if (dup) { markMust(watch, [i.id], "tekrar", "benzeri daha önce paylaşıldı"); continue; }
    out.push({ ids: [i.id], score, category: guessCategory(i.title, i.feedCat), kind: guessKind(i.title), format: "carousel", why: "önemli haber takibi: seçilmeden bekliyordu", must: i.must });
  }
  return out;
}

/**
 * Önemli haber zaten paylaşıldı mı? ev: aynı etkinliğin son gönderisi, sim: başlık benzerliği. Gönderi haberden SONRA çıktıysa onu anlatıyordur: true.
 * Haber gönderiden yeniyse ad benzerliği tek başına tekrar sayılmaz: "belki" (öne alınmaz, silinmez de).
 */
export function coveredBy(item, posts, { ev = null, sim }, now = Date.now()) {
  const born = Date.parse(item.date ?? 0) || 0, after = (p) => Date.parse(p.at ?? 0) >= born;
  if (ev && after(ev)) return true;
  let maybe = !!ev;
  for (const p of posts) {
    if (!p.media || now - Date.parse(p.at ?? 0) >= 14 * 864e5) continue;
    const s = Math.max(sim(item.title, p.title), sim(item.title, p.headline));
    if (s >= 0.6 && after(p)) return true;
    if (s >= 0.8) maybe = true;
  }
  return maybe && "belki";
}

/**
 * Son 60 günde aynı etkinliği, son 14 günde benzer başlığı anlatan gönderilerimiz (en benzeri önce, en çok 2).
 * 60 gün: X Challenge kaydının açıldığını 1 Aralık'ta yazmıştık; 14 günlük bakış bunu görmedi, 28 Aralık'ta "kayıt bilgisi yok" diyen ikinci post çıktı. Ön eleme ve yazar adayı bunlarla açıkça karşılaştırır:
 * ikinci bir siteden gelen aynı haber yeniden yazılmaz, gerçekten yeni gelişme (WFP takvimine eklenen yarış; başlık benzerliği 0,67) kaybolmaz.
 */
export function nearPosts(items, posts, { sim, same = () => false }, now = Date.now(), max = 2) {
  // Son kayıt alarmı bir hatırlatmadır, yeni bilgi taşımaz: eski gönderi yüzünden "zaten paylaşıldı" diye elenmesin, yalnızca son 4 güne bakılır
  const alarm = items.every((i) => String(i.id ?? "").startsWith("c21son:")), days = alarm ? 4 : 14, sameDays = alarm ? 4 : 60;
  const age = (p) => (now - Date.parse(p.at ?? 0)) / 864e5;
  return posts.filter((p) => p.media && age(p) < sameDays)
    .map((p) => ({ p, s: Math.max(...items.map((i) => Math.max(age(p) < days ? sim(i.title, p.title) : 0, age(p) < days ? sim(i.title, p.headline) : 0, same(p, i) ? 0.6 : 0))) }))
    .filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s || Date.parse(b.p.at) - Date.parse(a.p.at)).slice(0, max).map((x) => x.p);
}

/** Son `hours` saatte ön elemenin ya da yazarın "zaten paylaşıldı" dediği, yazımdan sonra da aynı haber çıkan önemli haberler: özet ayrıca gösterir. */
export const repeatedMust = (watch, now = Date.now(), hours = 24) => Object.values(watch).filter((w) => w.st === "tekrar" && /zaten paylaş|^tekrar: aynı haber/i.test(w.why ?? "") && now - Date.parse(w.at ?? 0) <= hours * 36e5).map((w) => w.t);

/**
 * Son `hours` saatte ilk kez görülen ya da sonuçlanan (ertesi gün elenen), yayınlanmamış önemli haberler, gerekçesiyle (gün sonu özeti).
 * Yazımdan sonra yalnızca aynı etkinliği anlattığı için düşen haber de buradadır: yeni bir gelişme (ör. o yarışta kırılan rekor) olabilir.
 */
export function missedMust(watch, now = Date.now(), hours = 24) {
  return Object.values(watch).filter((w) => now - Date.parse(w.at ?? w.first ?? 0) <= hours * 36e5 && (!["yayında", "tekrar"].includes(w.st) || /^tekrar: aynı etkinlik/i.test(w.why ?? "")))
    .map((w) => ({ title: w.t, url: w.u, why: w.why || (w.st === "elendi" ? "elendi" : "seçilmedi (puanı düşük ya da sırada)") }));
}
