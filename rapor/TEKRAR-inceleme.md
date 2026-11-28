# TEKRAR İnceleme (claude/tekrar-dm)
- **İtiraz 1 — DM yeni gelişme engeli ve yanlış bildirim (`src/run.mjs:552`, `publishDmTip`):** `dm: /^dm/.test(...)` tüm DM ihbarlarını `pick.kind` ayırmadan 14 gün blokluyor; duyurudan günler sonra DM'den gelen sonuç/yeni gelişme (`kind === "haber"`) de atlanır ve `publishDmTip` bunu "doğrulanamadı" diye bildirir. Öneri: `dm` 14 gün engeli yalnızca `pick.kind === "duyuru"` için uygulansın ve tekrar atlaması ayrı bildirilsin.
- **İtiraz 2 — Hazır sırada meşru sonuç postu kaybı (`src/run.mjs:166-174`):** `item` kuyruktan silindikten sonra `recentSameEvent` (12s/2g; koşuda 30g) çalışıyor ve istisna bayrağı (`allowRepeat`/`force`) yok; aynı gün (<12s) veya 30 gün içindeki koşu için elle hazırlanan sonuç/ikinci-açı postu kalıcı düşürülür. Ayrıca `text: item.title` verilmediğinden `eventName` boşsa etkinlik eşleşmesi atlanır; satır 452 yorumu ("ve hazır sıra") `dm: true` geçirilmediği için kodla çelişir.
- **Döngü etkisi (`main` 3'lü döngü):** `return true` kuyruktan düşen öğede sonsuz döngü yapmaz, `todayCount` artırmaz ve sıradaki posta geçer; yalnızca atlanan her tekrar 3'lük turdan 1 hak tüketir (kabul edilebilir).
- **Bildirim (`src/run.mjs:172`):** `push(..., { title: "Tekrar önlendi", level: "warn", click })` `src/notify.mjs` ile uyumlu.
- **Görsel denetimi & README (`src/event-photos.mjs:101`, `manual/README.md`):** Sorun yok; sonradan basılmış tasarım yazısı ile doğal sahne yazısı/küçük köşe logosu ayrımı net.
Karar: İtiraz (2)

## İkinci bakış
- İtiraz 1 giderildi: `RESULT_RE` ile sonuç/derece başlıkları DM 14 gün penceresinden muaf (`kind=haber` duyuruları yine yakalanır); `lastDup` ile tekrar atlaması `publishDmTip`'te ayrı bildiriliyor.
- İtiraz 2 giderildi: `allowRepeat` bayrağı `manual/make.mjs` ve `manual/README.md`'ye eklendi, `recentSameEvent`'e `text: item.title ?? ""` geçirildi, yorum düzeltildi.
- Yeni hata yok.
Karar: Onay
