// Hazır gönderi sırası (state/manual-queue.json) için seçim kuralı. Yan etkisi yok, duman testinde sınanır.
// quiet: habersiz gün görseli; yalnızca bot "bugün hiç gönderi çıkmadı" dediğinde istenir, olağan sıraya karışmaz.
// until: "YYYY-MM-DD", paylaşılabileceği son gün (takvim görseli eskiyince çıkmasın).
export const readyDue = (x, nowS, quiet = false) => !!x?.publishAt && x.publishAt <= nowS && (x.quiet === true) === quiet;
export const readyExpired = (x, today) => !!x?.until && today > x.until;
