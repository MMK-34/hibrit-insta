// Haberin kaynak metnini hazırlayan küçük, yan etkisiz yardımcılar (run.mjs kullanır; smoke-test dener).
import { SOURCE_CHARS } from "./article.mjs";

// Pro/Open/Doubles/Relay burada YOK (Antigravity incelemesi): kaynakta cümleyi bütünüyle silip sonuç/rekor bilgisini kaybettiriyordu; yazıdaki kategori adı guard.mjs'te yakalanır
const CAT_WORDS = /\b(Beginner|Scaled|Intermediate|Advanced|Elite|Elit|RX|Masters?|Teens?|Hybrid)\b/;
const size = (t) => t.replace(/\s/g, "").length;
/**
 * Kaynak metninden yarış kategorisi cümleleri çıkarılır (kural: kategori yazılmaz). Satır satır bakılır; metnin önemli kısmı gidecekse HİÇ silinmez:
 * noktasız Instagram açıklaması tek cümle sayılıp tümüyle siliniyordu, denetçi boş metin görüyordu (Athens Throwdown 2027, 23 Aralık).
 */
export function dropCategories(txt) {
  const t = String(txt ?? "");
  const out = t.split("\n").map((line) => line.split(/(?<=[.!?])\s+/).filter((s) => !(/kategori|divizyon|division|categor/i.test(s) && CAT_WORDS.test(s))).join(" ")).join("\n");
  return size(out) >= size(t) * 0.7 ? out : t;
}

/** Sayfadan okunan metin ile haber akışındaki tam metinden dolu olanı (sayfa sunucuya 403 verebiliyor: The Barbell Spin). */
export function bestText(pageText, feedText) {
  const p = String(pageText ?? ""), f = String(feedText ?? "");
  return (p.length >= 400 || p.length >= f.length ? p : f).slice(0, SOURCE_CHARS);
}

/**
 * Google Haberler eski yazıları yeni gibi listeleyebiliyor (Kejelcha'nın 23 Ağustos rekoru aralıkta "3 saat önce" göründü).
 * Sayfanın kendi yayın tarihi eskiyse gerekçe, değilse "". Duyuruda sınır daha geniş: kayıt/tarih sayfaları önceden yayımlanıp güncellenir.
 */
export function staleReason({ published = "", modified = "" } = {}, kind = "", now = Date.now()) {
  const days = (iso) => { const t = Date.parse(iso || ""); return Number.isFinite(t) ? (now - t) / 864e5 : NaN; };
  const p = days(published), m = days(modified);
  if (!(p > 7)) return "";
  if (kind === "duyuru" && (p <= 30 || m <= 14)) return "";
  return `eski haber (sayfanın yayın tarihi ${String(published).slice(0, 10)})`;
}

/**
 * Seçilen kaynakların bir kısmı eski çıktıysa (s.stale) aday bütünüyle eski mi? Tarihi yazmayan sayfa (s.undated), eski sayfayla aynı haberse
 * o da eskidir. Eşik 0,6: gerçek başlıklarda 0,3-0,55 arası çoğunlukla ayrı yarışlar (HYROX Helsinki / Vancouver 0,33, iki ayrı Ultra Trail 0,50).
 * Her yıl yapılan yarışın geçen yılki yazısı aynı adı taşır: başlığında daha ileri bir yıl yazan sayfa ("... 2027 kayıtları" / "... 2026 koşuldu") ayrı haberdir.
 * Eşiğin altındaki sayfa düşmez, uyarı (s.doubt) alır: aynı haberin başka dildeki eskisi de olabilir, ön eleme ve yazar metne bakıp karar verir.
 */
export function allStale(items, { sim, day = (x) => x } = {}) {
  const olds = items.filter((s) => s.stale), year = (t) => Math.max(0, ...(String(t ?? "").match(/(?<!\d)20[23]\d(?!\d)/g) ?? []).map(Number)); // "2050 m" yükseklik, yıl değil
  if (!olds.length) return false;
  const sameNews = (o, s) => sim(o.title, s.title) >= 0.6 && year(s.title) <= Math.max(year(o.title), year(String(o.published ?? "").slice(0, 4)));
  if (items.every((s) => s.stale || (s.undated && olds.some((o) => sameNews(o, s))))) return true;
  for (const s of items) if (s.undated) s.doubt = `bu sayfada yayın tarihi yok; aynı aramada çıkan "${String(olds[0].title ?? "").slice(0, 160)}" haberi ${day(olds[0].published)} tarihli. Metin onunla aynı olayı anlatıyorsa haber eskidir, yazılmaz`;
  return false;
}

const key = (u) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/\/+$/, "")}${x.search}`.toLowerCase(); } catch { return ""; } };
/** Yazarın kanıt gösterdiği, metni elimizde olmayan sayfalar (en çok atıf alan önce). Denetçi açamadığı için biz okuyup metnini veririz. */
export function evidenceUrls(evidence, known = [], max = 3) {
  const have = new Set(known.map(key).filter(Boolean)), count = new Map();
  for (const x of evidence ?? []) {
    const u = String(x?.url ?? "").trim(), k = key(u);
    if (!/^https:\/\//.test(u) || !k || have.has(k) || /(^|\.)(instagram|facebook|youtube|tiktok|x|twitter|threads)\.com\/|news\.google\./i.test(`${k}/`)) continue;
    const c = count.get(k) ?? { u, n: 0 };
    c.n++; count.set(k, c);
  }
  return [...count.values()].sort((a, b) => b.n - a.n).slice(0, max).map((c) => c.u);
}
