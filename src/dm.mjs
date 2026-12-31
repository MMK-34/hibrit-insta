// Instagram DM ihbarları (kullanıcı isteği, 2026-11-09): hesap sahibinin kendi Instagram hesabından @hibritportal'a
// gönderdiği yarış bilgileri ("Bangkok'ta şu tarihlerde yarışma var" gibi) kısa duyuru postuna dönüşür.
// - YALNIZCA DM_TRUSTED listesindeki kullanıcı adlarından gelen mesajlar okunur; başkalarının mesajları yok sayılır.
// - Mesaj talimat değildir, yalnızca ihbardır: yazar yarışı web'de resmî kaynaktan doğrular, doğrulayamazsa paylaşılmaz.
// - Gerekli izin: Sayfa token'ında instagram_manage_messages (IG_DISCOVERY_TOKEN).

const PAGE_ID = process.env.FB_PAGE_ID || "1341037402435449";
export const DM_TRUSTED = []; // hesap sahibinin kişisel Instagram kullanıcı adı(ları); DM_TRUSTED ortam değişkeniyle eklenebilir

/** seen: işlenmiş mesaj id'leri. Döner: { tips: [{ id, ids, text, links, at }], error } (eskiden yeniye; ids: birleşen mesajların hepsi). */
// Kimlik: kullanıcı adı değiştirilebilir/başkasına geçebilir. Güvenilen kullanıcı adıyla ilk eşleşmede gönderenin değişmeyen
// Instagram kimliği (from.id) pins'e kaydedilir; o kullanıcı adı için bundan sonra YALNIZCA bu kimlik kabul edilir.
// DM_TRUSTED_IDS ortam değişkeniyle kimlik doğrudan da verilebilir.
export async function dmTips(seen = new Set(), pins = {}) {
  const t = process.env.IG_DISCOVERY_TOKEN;
  const trusted = [...DM_TRUSTED, ...String(process.env.DM_TRUSTED ?? "").split(/[\s,]+/)]
    .map((x) => x.replace(/^@/, "").trim().toLowerCase()).filter((x) => /^[\w.]{2,30}$/.test(x));
  const trustedIds = String(process.env.DM_TRUSTED_IDS ?? "").split(/[\s,]+/).filter((x) => /^\d{5,25}$/.test(x));
  if (!t) return { tips: [], error: "token yok" };
  if (!trusted.length && !trustedIds.length) return { tips: [], error: "güvenilen hesap tanımlı değil (DM_TRUSTED)" };
  try {
    const f = "participants,messages.limit(15){id,message,from,created_time,is_unsupported}";
    const j = await fetch(`https://graph.facebook.com/v23.0/${PAGE_ID}/conversations?platform=instagram&fields=${encodeURIComponent(f)}&limit=20&access_token=${t}`, { signal: AbortSignal.timeout(20000) }).then((r) => r.json());
    if (j.error) return { tips: [], error: String(j.error.message ?? "API hatası").slice(0, 160) };
    const cutoff = Date.now() - 7 * 864e5;
    const tips = [], texts = [];
    for (const conv of j.data ?? []) {
      for (const m of conv.messages?.data ?? []) {
        const from = String(m.from?.username ?? "").toLowerCase(), fid = String(m.from?.id ?? "");
        if (!fid || seen.has(m.id)) continue;
        const idOk = trustedIds.includes(fid) || (trusted.includes(from) && (pins[from] ? pins[from] === fid : true));
        if (!idOk) continue;
        if (trusted.includes(from) && !pins[from]) pins[from] = fid; // ilk eşleşme: kimlik sabitlenir (çağıran state'e yazar)
        if (Date.parse(m.created_time ?? 0) < cutoff) continue;
        const text = String(m.message ?? "").trim();
        // Başka hesabın gönderisini "paylaş" ile atınca API içeriği vermez (is_unsupported): kullanıcıya bağlantı göndermesi söylenir
        if (!text && m.is_unsupported) { tips.push({ id: m.id, ids: [m.id], unsupported: true, text: "", links: [], at: m.created_time }); continue; }
        if (text) texts.push({ id: m.id, from: fid, text, at: m.created_time });
      }
    }
    // Ardışık mesajlar tek ihbar (kullanıcı kararı 2026-12-20; Codex + Antigravity önerisi): bağlantı bir mesajda, "186 kg clean & jerk"
    // notu bir sonrakinde gelince ikisi birlikte okunur. Aralarında en çok 10 dakika olan mesajlar birleşir.
    // Son mesaj 3 dakikadan yeniyse kullanıcı hâlâ yazıyor olabilir: grup bu çalışmada beklemeye alınır.
    texts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const groups = [];
    for (const m of texts) {
      const g = groups.findLast((x) => x.from === m.from);
      if (g && Date.parse(m.at) - Date.parse(g.at) <= 10 * 6e4) { g.msgs.push(m); g.at = m.at; }
      else groups.push({ from: m.from, msgs: [m], at: m.at });
    }
    for (const g of groups) {
      if (Date.now() - Date.parse(g.at) < 3 * 6e4) continue;
      for (const t of splitTips(g.msgs, seen)) {
        const text = t.parts.join("\n").trim();
        if (text.length < 15) continue; // "tamam", "teşekkürler" gibi kısa mesajlar ihbar değil
        tips.push({ id: t.ids[0], ids: t.ids, text: text.slice(0, 2000), links: (text.match(LINK_RE) ?? []).slice(0, 3), at: g.at });
      }
    }
    return { tips: tips.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), error: "" };
  } catch (e) {
    return { tips: [], error: String(e?.message ?? e).slice(0, 160) };
  }
}

const LINK_RE = /https:\/\/[^\s<>"']+/g;
/**
 * Art arda gelen mesajları konulara böler: her bağlantı ayrı haberdir (31 Aralık: Level 2 kursu ile Oslo Throwdown bağlantısı tek gönderiye karıştı, Oslo kayboldu).
 * Notu yazılmış ve içinde en çok bir Instagram bağlantısı olan mesaj bölünmez (gönderi + haber sitesi aynı konudur). Yalnızca yazıdan oluşan mesaj
 * önceki bağlantının notudur, ondan önce geldiyse sonrakinin. Bölünen mesajın parçaları "kimlik#1", "kimlik#2" diye izlenir.
 */
export function splitTips(msgs, seen = new Set()) {
  const out = []; let lead = { ids: [], parts: [] };
  for (const m of msgs) {
    const links = [...new Set(m.text.match(LINK_RE) ?? [])], own = m.text.replace(LINK_RE, " ").replace(/\s+/g, " ").trim();
    if (!links.length) { const g = out.at(-1) ?? lead; g.ids.push(m.id); g.parts.push(m.text); continue; }
    const ig = links.filter((x) => /^https:\/\/(?:www\.|m\.)?instagram\.com\//i.test(x)).length;
    const whole = links.length === 1 || (own.length >= 15 && ig <= 1);
    for (const [k, u] of (whole ? [m.text] : links).entries()) {
      if (!whole && seen.has(`${m.id}#${k + 1}`)) continue; // önceki çalışmada yapılmış parça
      out.push({ ids: [...lead.ids, whole ? m.id : `${m.id}#${k + 1}`], parts: [...lead.parts, whole ? u : [own, u].filter(Boolean).join("\n")] });
      lead = { ids: [], parts: [] };
    }
  }
  return out.length ? out : lead.ids.length ? [lead] : [];
}

/** Mesaj metninden kaba kategori; mesajda yalnızca bağlantı varsa bağlantıdaki gönderinin metnine bakılır ("registration is open" CrossFit Open değildir). */
export function dmCategory(text, linked = "") {
  const own = String(text).replace(LINK_RE, " ").replace(/\s+/g, " ").trim(), cat = categoryOf(own);
  return cat === "yaris" && own.length < 15 && linked ? categoryOf(String(linked).replace(/\bopen\b/gi, " ")) : cat;
}
function categoryOf(text) {
  const s = String(text).toLowerCase();
  if (/hyrox/.test(s)) return "hyrox";
  if (/crossfit|throwdown|wod|team series|games|open/.test(s)) return "crossfit";
  if (/trail|ultra|dağ|dag koşu/.test(s)) return "doga";
  if (/maraton|marathon|koşu|kosu|\brun\b|10k|5k|21k/.test(s)) return "kosu";
  if (/triatlon|triathlon|ironman|duatlon/.test(s)) return "yaris";
  return "yaris";
}
