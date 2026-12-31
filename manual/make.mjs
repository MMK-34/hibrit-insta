// Elle yazılmış postlar: süzgeç -> çizim (-> --publish ile yükleme + hazır post sırası)
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { guardPost } from "../src/guard.mjs";
import { brandInText } from "../src/brand.mjs"; // hazır postlarda da marka tespiti (G18)
import { renderPost, renderStory } from "../src/render.mjs";
import { uploadFiles } from "../src/upload-github.mjs";
const UP = process.argv.includes("--publish");
const specs = JSON.parse(fs.readFileSync(process.env.SPEC || "manual/work/posts.json", "utf8")); // SPEC: ayrı dosya (zamanlanmış görevle çakışmasın)
const q = JSON.parse(fs.readFileSync("state/manual-queue.json", "utf8"));
const q0 = new Set(q.map((x) => x.id)); // çalışma başındaki sıra
const AY = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
for (const s of specs) {
  // Bot yalnızca TR 07:40-22:40 arasında çalışır (trigger-worker cron "40 4-19 * * *"): bu aralık dışındaki
  // yayın saati gece ya da ertesi sabah sapıtır (2026-11-13 ATHX 23:30 hatası). Aralık dışı saat kabul edilmez.
  const hm = String(s.publishAt ?? "").slice(11, 16);
  if (!/^\d{2}:\d{2}$/.test(hm) || hm < "07:00" || hm > "22:30") { console.log("SAAT:", s.id, `publishAt ${hm || "yok"}: 07:00-22:30 arasında olmalı (bot 07:40-22:40 TR çalışır)`); continue; }
  // Habersiz gün görseli sırada aylarca bekleyebilir: son paylaşım günü yazılmazsa tarihi geçmiş bilgi çıkar
  if (s.quiet === true && !(/^\d{4}-\d{2}-\d{2}$/.test(s.until ?? "") && s.until >= String(s.publishAt).slice(0, 10))) { console.log("SÜRE:", s.id, `until ${s.until ?? "yok"}: habersiz gün görselinde son paylaşım günü zorunlu (YYYY-AA-GG, publishAt'ten önce olamaz)`); continue; }
  // replaces: yerine geçeceği (silinecek) eski gönderinin medya kimliği; yanlış yazılırsa iki kopya çıkardı
  if (s.replaces !== undefined && !/^\d{5,30}$/.test(String(s.replaces))) { console.log("ESKİ GÖNDERİ:", s.id, "replaces yalnızca medya kimliği (rakam) olmalı"); continue; }
  const g = guardPost({ ...s.post, imageQueries: ["sport"] }, { sourceName: s.sourceName });
  if (!g.ok) { console.log("SÜZGEÇ:", s.id, g.reason); continue; }
  // Kullanıcı kuralı (2026-11-30, kesin): bilgi/stok postu yok, stok fotoğraf yok (Pixabay/Pexels/Openverse/yerel kütüphane)
  if (["bilgi", "arastirma", "stok"].includes(s.kind)) { console.log("YASAK:", s.id, `kind "${s.kind}": bilgi/stok postu paylaşılmaz (kullanıcı kuralı 2026-11-30)`); continue; }
  if ((s.photos ?? []).some((p) => /^(pixabay|pexels|ov|openverse|local|unsplash):/i.test(String(p.id ?? "")) || /pixabay|pexels|unsplash|openverse/i.test(String(p.credit ?? "")))) { console.log("YASAK:", s.id, "stok fotoğraf kullanılamaz (kullanıcı kuralı 2026-11-30)"); continue; }
  // Kullanıcı kuralı (2026-11-11): karoselde her slaytın fotoğrafı farklı ve konuyla ilgili
  // Fotoğraf yetmezse kalan slaytlar fotoğrafsız (sade zemin) çizilir; ilgisiz fotoğraf ve tekrar yok
  // noPhoto: kullanıcı kararıyla fotoğrafsız post (etkinliğin kendi fotoğrafı yok; 2026-12-10 Ergo Fest)
  if ((!s.photos.length && s.noPhoto !== true) || new Set(s.photos.map((p) => p.file)).size !== s.photos.length) { console.log("FOTOĞRAF:", s.id, "en az 1 ve birbirinden farklı fotoğraf gerekli"); continue; }
  // Koşu/doğa/su/bisiklet yarışları: yarış başına tek kısa post, en fazla 3 slayt (bot ile aynı kural, denetim G1)
  if (["kosu", "doga", "su", "bisiklet"].includes(s.category) && g.post.slides.length > 3) { console.log("SLAYT:", s.id, `${s.category} postu en fazla 3 slayt (şu an ${g.post.slides.length})`); continue; }
  const post = { ...g.post, athleteName: s.post.athleteName, country: s.post.country, place: s.post.place };
  // v2 tasarım alanları süzgeçte düşer: stil ve kapak sayısı (stat/statLabel) spec dosyasından geri eklenir; kapak vurgusu (hl) süzgeçten doğrulanmış gelir, ezilmez (denetim G1)
  if (s.post.style) post.style = s.post.style;
  post.slides = post.slides.map((sl, i) => ({ ...sl, ...["stat", "statLabel"].reduce((o, k) => (s.post.slides[i]?.[k] && sl.type === "cover" ? { ...o, [k]: s.post.slides[i][k] } : o), {}) }));
  let photos = [];
  for (const p of s.photos) photos.push({ art: p.art === true, id: p.id ?? `event:${s.id}`, buf: await sharp(`manual/work/${p.file}`).rotate().jpeg({ quality: 92 }).toBuffer(), credit: p.credit, source: p.credit });
  // Kullanıcı kuralı (2026-11-11): karoselde her fotoğrafın en az %50'si diğerlerinden farklı.
  // Fotoğraf slayt sayısından azsa: son fotoğraflardan başlayarak bazıları iki yarıya bölünür (yatay: sol/sağ, dikey: üst/alt; örtüşme %10).
  // Bölünen fotoğrafın tamamı ayrıca kullanılmaz (yarısı tamamının içinde kalırdı). Yine yetmezse kalan slaytlar fotoğrafsız.
  const need = s.post.slides.length;
  const split = async (ph) => {
    const m = await sharp(ph.buf).metadata();
    const wide = m.width >= m.height;
    const part = (i) => wide
      ? { left: Math.floor(m.width * 0.45 * i), top: 0, width: Math.floor(m.width * 0.55), height: m.height }
      : { left: 0, top: Math.floor(m.height * 0.45 * i), width: m.width, height: Math.floor(m.height * 0.55) };
    return Promise.all([0, 1].map(async (i) => ({ ...ph, buf: await sharp(ph.buf).extract(part(i)).jpeg({ quality: 92 }).toBuffer() })));
  };
  // Kendi çizimimiz (art) bölünmez: yarım takvim ya da yarım grafik olmaz
  if (s.split !== false) for (let k = photos.length - 1; k >= 0 && photos.length < need; k--) if (!photos[k].art) photos.splice(k, 1, ...(await split(photos[k])));
  const [y, m, d] = s.publishAt.slice(0, 10).split("-").map(Number);
  const outDir = path.join("out", "manual", s.id);
  fs.mkdirSync(outDir, { recursive: true });
  const files = await renderPost({ ...post, photos, category: s.category, source: s.sourceName, dateLabel: s.quiet === true ? "" : `${d} ${AY[m - 1]} ${y}` }, outDir); // habersiz gün görselinin çıkacağı gün belli değil: tarih yazılmaz
  const storyFile = path.join(outDir, "story.jpg");
  await renderStory(files[0], storyFile);
  let caption = !s.photos.some((p) => !p.art) ? post.caption : post.caption.replace(/(Kaynak:[^\n]*)/, `$1\nGörsel: ${[...new Set(s.photos.map((p) => String(p.credit ?? "").replace(/[âÂîÎûÛ]/g, (c) => ({ â: "a", Â: "A", î: "i", Î: "İ", û: "u", Û: "U" })[c])))].join(", ")}`);
  // Etkinliğin IG hesabı etiketlenir (botla aynı satır, run.mjs); kullanıcı adı guard'da doğrulanır
  const ig = s.igLabel === "salon" ? "Salonun Instagram hesabı" : "Yarışın Instagram hesabı"; // kurs haberinde hesap yarışın değil, ev sahibi salonun
  if (post.officialInstagram && !caption.includes(`@${post.officialInstagram}`)) caption = /\nKaynak:/.test(caption) ? caption.replace(/\nKaynak:/, `\n${ig}: @${post.officialInstagram}\n\nKaynak:`) : `${caption}\n\n${ig}: @${post.officialInstagram}`;
  // Metinde, slaytlarda veya görsel kredisinde ticari marka geçiyorsa Reklam / Tanıtım eklenir (G18)
  if ((s.brand === true || brandInText({ ...post, caption })) && !/Reklam \/ Tanıtım/.test(caption)) caption = /\nKaynak:/.test(caption) ? caption.replace(/\nKaynak:/, "\nReklam / Tanıtım\n\nKaynak:") : `${caption}\n\nReklam / Tanıtım`;
  fs.writeFileSync(path.join(outDir, "caption.txt"), caption);
  console.log("çizildi:", s.id, files.length, "slayt");
  if (!UP) continue;
  if (q.some((x) => x.id === s.id)) { console.log("zaten sırada:", s.id); continue; }
  const urls = await uploadFiles(files, `manual/${s.id}`);
  const [story] = await uploadFiles([storyFile], `manual/${s.id}-story`);
  q.push({ id: s.id, publishAt: s.publishAt, urls, story, caption, photos: s.photos.map((p) => p.id ?? `event:${s.id}`), title: post.slides[0].title, kind: s.kind, category: s.category, eventName: post.eventName, athlete: post.athleteName || undefined, srcUrl: s.srcUrl, storyOk: s.story === true, allowRepeat: s.allowRepeat === true || undefined, replaces: s.replaces || undefined, quiet: s.quiet === true || undefined, until: s.until || undefined });
  console.log("sıraya alındı:", s.id, s.publishAt);
}
// Yazmadan hemen önce sıra yeniden okunur ve yalnızca bu çalışmada eklenenler eklenir: aynı anda çalışan başka bir
// elle post işleminin (ör. zamanlanmış görev) eklediği postlar silinmez
if (UP) {
  const qf = "state/manual-queue.json";
  const cur = JSON.parse(fs.readFileSync(qf, "utf8"));
  for (const x of q) if (!q0.has(x.id) && !cur.some((y) => y.id === x.id)) cur.push(x);
  // Kuyruk yazımı atomik (.tmp + rename): kesintide JSON bozulmasın (G18)
  fs.writeFileSync(`${qf}.tmp`, JSON.stringify(cur, null, 2) + "\n");
  fs.renameSync(`${qf}.tmp`, qf);
}
