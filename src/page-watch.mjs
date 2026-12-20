// RSS'i olmayan Türkiye federasyon sayfalarını izleme (kullanıcı kararı 2026-12-20: "Türkiye'deki hiçbir yarışma haberini kaçırmayalım";
// Codex ve Antigravity ortak önerisi). Haber/duyuru listesindeki bağlantılar okunur; daha önce görülmemiş bağlantı 48 saat boyunca aday olur.
// İlk çalışmada sayfadaki mevcut bağlantılar yalnızca "görüldü" sayılır (eski duyurular haber olarak çıkmasın).
// Sayfa metni güvenilmez veridir; yazar ve doğrulayıcı her zamanki gibi asıl sayfayı okur.
import { safeGet } from "./safe-net.mjs";
import { POSTING } from "./config.mjs";

const UA = "Mozilla/5.0 (compatible; hibrit-portal-news/1.0)";

export const PAGE_WATCH = [
  // Türkiye Triatlon Federasyonu: triatlon, duatlon, aquatlon yarış ve kayıt duyuruları (hibrit yarışlarla ilgili kararlar da burada çıkıyor)
  { source: "Türkiye Triatlon Federasyonu", url: "https://www.triatlon.org.tr/haberler.html", base: "https://www.triatlon.org.tr", path: /href="(\/[a-z0-9-]+-\d{3,6}\.html)"/gi, cat: "kosu" },
  { source: "Türkiye Triatlon Federasyonu", url: "https://www.triatlon.org.tr/duyurular.html", base: "https://www.triatlon.org.tr", path: /href="(\/[a-z0-9-]+-\d{3,6}\.html)"/gi, cat: "kosu" },
  // Türkiye Kürek Federasyonu: şampiyona, beach sprint, ergometre yarışları
  { source: "Türkiye Kürek Federasyonu", url: "https://tkf.gov.tr/tr/haberler", base: "https://tkf.gov.tr", path: /href="(\/tr\/haberler\/detay\/[a-z0-9-]{4,250})"/gi, cat: "su" },
  { source: "Türkiye Kürek Federasyonu", url: "https://tkf.gov.tr/tr/duyurular", base: "https://tkf.gov.tr", path: /href="(\/tr\/duyurular\/detay\/[a-z0-9-]{4,250})"/gi, cat: "su" },
];

const decode = (s) => String(s ?? "").replace(/&amp;/g, "&").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const slugTitle = (p) => p.split("/").pop().replace(/-\d{3,6}\.html$/, "").replace(/[-_]+/g, " ").trim();

async function html(url) {
  try {
    const r = await safeGet(url, { timeout: 15000, maxBytes: 2e6, headers: { "user-agent": UA, accept: "text/html" }, allowHttp: false });
    return r?.ok ? r.buf.toString("utf8") : "";
  } catch { return ""; }
}

/**
 * seen: { [sayfaUrl]: { [yol]: ilkGörülmeMs } } (state.pageSeen; yerinde güncellenir, çağıran kaydeder).
 * Döner: son 48 saatte ilk kez görülen duyurular (haber adayı biçiminde).
 */
export async function pageWatchCandidates(seen = {}) {
  const now = Date.now(), out = [];
  for (const pg of PAGE_WATCH) {
    const body = await html(pg.url);
    if (!body) continue;
    const paths = [...new Set([...body.matchAll(pg.path)].map((m) => m[1]))].slice(0, 40);
    if (!paths.length) continue;
    const first = !seen[pg.url];
    const known = (seen[pg.url] ??= {});
    for (const p of paths) if (!(p in known)) known[p] = first ? 0 : now; // 0: ilk tarama, aday olmaz
    // Liste şişmesin: en yeni 200 kayıt tutulur; sayfada hala duran bağlantılar silinmez (silinirse "yeni" sanılırdı, Antigravity incelemesi)
    const onPage = new Set(paths);
    const keys = Object.keys(known).filter((k) => !onPage.has(k));
    const extra = Object.keys(known).length - 200;
    if (extra > 0) for (const k of keys.sort((a, b) => known[a] - known[b]).slice(0, extra)) delete known[k];
    const fresh = paths.filter((p) => known[p] && now - known[p] < (POSTING.maxAgeHours ?? 48) * 36e5).slice(0, 8);
    for (const p of fresh) {
      const url = pg.base + p;
      // Başlık: duyuru sayfasının og:title / <title> etiketi; okunamazsa bağlantı adından
      const page = await html(url);
      const og = (page.match(/<meta[^>]+property="og:title"[^>]+content="([^"]{10,250})"/i) ?? page.match(/<title>([^<]{10,250})<\/title>/i) ?? [])[1];
      const ogTitle = decode(og).replace(/\s*[|–-]\s*(Türkiye|T\.C\.|TKF|TTF)[^|–-]*$/i, "");
      // Bazı siteler her sayfada sitenin genel başlığını/tanıtımını verir (tkf.gov.tr): o zaman bağlantı adı kullanılır
      const generic = !ogTitle || ogTitle.length < 15 || ogTitle.toLocaleLowerCase("tr") === pg.source.toLocaleLowerCase("tr");
      const title = generic ? slugTitle(p) : ogTitle;
      const desc = generic ? "" : decode((page.match(/<meta[^>]+(?:property="og:description"|name="description")[^>]+content="([^"]{10,600})"/i) ?? [])[1]);
      out.push({
        id: `page:${url}`, url, title, source: pg.source, feedCat: pg.cat,
        date: new Date(known[p]).toISOString(), ageH: Math.round((now - known[p]) / 36e5),
        snippet: (desc || title).slice(0, 400),
      });
    }
  }
  return out;
}
