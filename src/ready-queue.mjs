// Hazır gönderi sırası (state/manual-queue.json) için seçim kuralı. Yan etkisi yok, duman testinde sınanır.
// quiet: habersiz gün görseli; yalnızca bot "bugün hiç gönderi çıkmadı" dediğinde istenir, olağan sıraya karışmaz.
// until: "YYYY-MM-DD", paylaşılabileceği son gün (takvim görseli eskiyince çıkmasın).
export const readyDue = (x, nowS, quiet = false) => !!x?.publishAt && x.publishAt <= nowS && (x.quiet === true) === quiet;
export const readyExpired = (x, today) => !!x?.until && today > x.until;

/**
 * Hazır gönderi eskisinin düzeltilmişiyse (replaces: eski gönderinin medya kimliği) önce eskisi kaldırılır (kullanıcı kararı 2026-12-31: Level 2 kursu
 * haberinde salon üyelerinin fotoğrafı çıktı, "sil, fotoğrafsız yeniden paylaş"). Yalnızca botun son 7 günde paylaştığı kayıtlı gönderi silinir.
 * Döner: "yok" (kaldırılacak bir şey yok), "silindi" ya da "kaldi" (silinemedi: yenisi çıkmaz, aynı haber iki kez görünmesin).
 */
export async function removeReplaced(posts, mediaId, { gone, del, now = Date.now() }) {
  if (!/^\d{5,30}$/.test(String(mediaId ?? ""))) return { state: mediaId ? "kaldi" : "yok", error: mediaId ? "geçersiz medya kimliği" : "" };
  const old = posts.find((p) => String(p.media ?? "") === String(mediaId));
  if (!old) return posts.some((p) => String(p.removed ?? "") === String(mediaId)) ? { state: "yok" } : { state: "kaldi", error: "kayıtta böyle bir gönderi yok" };
  if (!(now - Date.parse(old.at ?? 0) < 7 * 864e5)) return { state: "kaldi", error: "gönderi 7 günden eski" };
  if (!(await gone(old.media))) { const r = await del(old.media); if (!r.ok) return { state: "kaldi", error: r.error, old }; }
  old.deleted = new Date(now).toISOString(); old.removed = String(old.media); old.media = null; delete old.audit; delete old.tagged; // etiket hakkı yenisine kalır (aynı hesap günde bir kez etiketlenir)
  return { state: "silindi", old };
}
