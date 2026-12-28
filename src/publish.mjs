// Instagram Content Publishing API: container -> (carousel) -> publish.
import { userTags } from "./tags.mjs";

// Gerekli env: IG_USER_ID, IG_ACCESS_TOKEN
// Token EAA... (Unified login / system-user, süresiz) -> graph.facebook.com; IGAA... -> graph.instagram.com
const GRAPH = () => `https://${process.env.IG_ACCESS_TOKEN?.startsWith("IGAA") ? "graph.instagram.com" : "graph.facebook.com"}/v23.0`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Geçici Graph hataları: 1 (bilinmeyen), 2 (servis), 4 (uygulama hız sınırı), 17 (kullanıcı hız sınırı),
// 9007 (medya henüz hazır değil), -2 (geçici); ayrıca HTTP 5xx ve ağ hatası / zaman aşımı.
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 9007, -2]);

class IgError extends Error {
  constructor(message, transient) { super(message); this.transient = transient; }
}

async function call(method, path, params) {
  const token = process.env.IG_ACCESS_TOKEN;
  if (!token) throw new Error("IG_ACCESS_TOKEN yok (.env)");
  const qs = new URLSearchParams({ ...params, access_token: token });
  let r;
  try {
    r = await fetch(`${GRAPH()}/${path}${method === "GET" ? `?${qs}` : ""}`, {
      ...(method === "GET" ? {} : { method, body: qs }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    throw new IgError(`IG ${path}: ağ hatası (${e?.name ?? ""} ${e?.message ?? e})`, true);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const transient = r.status >= 500 || TRANSIENT_CODES.has(j.error?.code) || j.error?.is_transient === true;
    throw new IgError(`IG ${path}: HTTP ${r.status} ${JSON.stringify(j.error ?? j).slice(0, 400)}`, transient);
  }
  return j;
}

/** Geçici hatalarda en fazla 3 kez artan beklemeyle yeniden dener. */
async function retry(label, fn, retries = 3) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (!e.transient || attempt >= retries) throw e;
      console.warn(`${label}: geçici hata, ${attempt + 1}. yeniden deneme: ${e.message.slice(0, 200)}`);
      await sleep(5000 * 2 ** attempt);
    }
  }
}

function userId() {
  const id = process.env.IG_USER_ID;
  if (!id) throw new Error("IG_USER_ID yok (.env / Actions secret)");
  return id;
}

async function waitReady(id, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const { status_code } = await retry(`IG durum ${id}`, () => call("GET", id, { fields: "status_code" }));
    if (status_code === "FINISHED") return;
    if (status_code === "ERROR" || status_code === "EXPIRED") throw new Error(`IG container ${id}: ${status_code}`);
    await sleep(4000);
  }
  throw new Error(`IG container ${id}: zaman aşımı`);
}

const capKey = (s = "") => String(s).replace(/\s+/g, " ").trim().slice(0, 80);
// Graph zaman damgası "2026-11-08T10:00:00+0000" biçiminde
const igTime = (t = "") => Date.parse(String(t).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));

/** Son windowMin dakikada aynı caption başlangıcıyla yayımlanmış medya (yanıtı kaybolan media_publish için; G18). */
export async function findRecentDuplicate(me, caption, windowMin = 15) {
  const j = await call("GET", `${me}/media`, { fields: "id,caption,timestamp,permalink", limit: "5" });
  const key = capKey(caption);
  return (j.data ?? []).find((m) => capKey(m.caption) === key && Date.now() - igTime(m.timestamp) < windowMin * 60e3) ?? null;
}

/**
 * Görsele hesap etiketi (fotoğrafçı, yarış). Etiket kabul edilmezse (kapalı, silinmiş ya da etiketlemeye izin vermeyen hesap)
 * önce yalnızca ilk hesapla, sonra etiketsiz denenir: etiket yüzünden paylaşım durmaz.
 */
async function withTags(label, path, params, list = []) {
  const tries = [list, list.length > 1 ? list.slice(0, 1) : null, []].filter((x, i) => x && (i === 2 || x.length));
  for (const [i, t] of tries.entries()) {
    try { return await retry(label, () => call("POST", path, t.length ? { ...params, user_tags: userTags(t) } : params), t.length ? 1 : 3); } catch (e) {
      if (i === tries.length - 1) throw e;
      console.warn(`Etiket kabul edilmedi (${t.join(", ")}): ${String(e?.message ?? e).slice(0, 160)}`);
    }
  }
}

/** imageUrls: 1 => tekli, 2-10 => karosel. tags: slayt sırasıyla etiketlenecek hesaplar. Yayınlanan medya id ve permalink döner. */
export async function publish(imageUrls, caption, { collaborators = [], tags = [] } = {}) {
  const me = userId();
  // Ortak gönderi (Collab) daveti: organizatör kabul ederse post onun profilinde ve takipçilerinde de görünür.
  // Davet desteklenmezse (hesap türü, sınır) container davetsiz yeniden oluşturulur; paylaşım durmaz.
  const collab = collaborators.length ? { collaborators: JSON.stringify(collaborators.slice(0, 3)) } : {};
  const withCollab = async (label, params, list = []) => {
    if (!collaborators.length) return withTags(label, `${me}/media`, params, list);
    try { return await withTags(label, `${me}/media`, { ...params, ...collab }, list); } catch (e) {
      console.warn(`Collab daveti kabul edilmedi (${String(e?.message ?? e).slice(0, 120)}); davetsiz paylaşılıyor.`);
      return withTags(label, `${me}/media`, params, list);
    }
  };
  let creationId;
  if (imageUrls.length === 1) {
    const c = await withCollab("IG container", { image_url: imageUrls[0], caption }, tags[0]);
    await waitReady(c.id);
    creationId = c.id;
  } else {
    const children = [];
    for (const [i, url] of imageUrls.slice(0, 10).entries()) {
      // Karoselde video öğesi (.mp4): Instagram işlemesi birkaç dakika sürebilir
      const video = /\.mp4($|\?)/i.test(url);
      const params = video ? { media_type: "VIDEO", video_url: url, is_carousel_item: "true" } : { image_url: url, is_carousel_item: "true" };
      const c = await withTags("IG karosel öğesi", `${me}/media`, params, video ? [] : tags[i]);
      children.push({ id: c.id, video });
    }
    for (const ch of children) await waitReady(ch.id, ch.video ? 90 : 30);
    const c = await withCollab("IG karosel", { media_type: "CAROUSEL", children: children.map((ch) => ch.id).join(","), caption });
    await waitReady(c.id);
    creationId = c.id;
  }
  // media_publish: yeniden denemeden önce, yanıt kaybolmuş ama paylaşım gerçekleşmiş mi diye bak (çift paylaşım olmasın)
  let pub, permalink = "";
  for (let attempt = 0; ; attempt++) {
    try { pub = await call("POST", `${me}/media_publish`, { creation_id: creationId }); break; } catch (e) {
      await sleep(5000);
      const dup = await findRecentDuplicate(me, caption).catch(() => null);
      if (dup) { console.warn(`media_publish hata verdi ama post yayında bulundu (${dup.id}); başarılı sayıldı.`); pub = { id: dup.id }; permalink = dup.permalink ?? ""; break; }
      if (!e.transient || attempt >= 3) throw e;
      console.warn(`IG media_publish: geçici hata, ${attempt + 1}. yeniden deneme: ${e.message.slice(0, 200)}`);
      await sleep(5000 * 2 ** attempt);
    }
  }
  if (!permalink) permalink = (await call("GET", pub.id, { fields: "permalink" }).catch(() => ({}))).permalink ?? "";
  return { id: pub.id, permalink };
}

/**
 * Hikâye (Story) paylaşımı: 1080x1920 JPEG URL'si. Business hesaplarda media_type=STORIES desteklenir.
 * Hata fırlatır; çağıran taraf hikâyeyi isteğe bağlı sayıp yutar (ana post yayında kalır).
 */
export async function publishStory(imageUrl, tags = []) { // tags: hikayede anılan hesaplar (yarış kendi hikayesinde tek dokunuşla paylaşabilir)
  const me = userId();
  const c = await withTags("IG hikaye container", `${me}/media`, { image_url: imageUrl, media_type: "STORIES" }, tags);
  await waitReady(c.id);
  const pub = await call("POST", `${me}/media_publish`, { creation_id: c.id }); // yeniden deneme yok: yanıt kaybolursa çift hikâye riski
  return { id: pub.id };
}

/**
 * Reels paylaşımı: herkese açık MP4 URL'si (H.264/AAC, 9:16). Video işlenmesi birkaç dakika sürebilir.
 * share_to_feed: profil ızgarasında da görünür.
 */
/** coverUrl: isteğe bağlı kapak görseli (JPEG, 9:16); profil ızgarasında ortadaki 3:4 alan görünür */
export async function publishReel(videoUrl, caption, coverUrl = "") {
  const me = userId();
  const c = await retry("IG reels container", () => call("POST", `${me}/media`, { media_type: "REELS", video_url: videoUrl, caption, share_to_feed: "true", ...(coverUrl ? { cover_url: coverUrl } : {}) }));
  for (let i = 0; i < 60; i++) {
    const { status_code, status } = await retry(`IG reels durum ${c.id}`, () => call("GET", c.id, { fields: "status_code,status" }));
    if (status_code === "FINISHED") break;
    if (status_code === "ERROR" || status_code === "EXPIRED") throw new Error(`IG reels ${c.id}: ${status_code} ${status ?? ""}`);
    if (i === 59) throw new Error(`IG reels ${c.id}: zaman aşımı`);
    await sleep(10000);
  }
  // media_publish hata/zaman aşımında yanıt kaybolmuş ama Reels yayına girmiş olabilir: son 30 dk kontrolü (G18)
  let pub, permalink = "";
  try {
    pub = await call("POST", `${me}/media_publish`, { creation_id: c.id }); // yeniden deneme yok: çift paylaşım riski
  } catch (e) {
    await sleep(5000);
    const dup = await findRecentDuplicate(me, caption, 30).catch(() => null);
    if (!dup) throw e;
    console.warn(`Reels media_publish hata verdi ama medya yayında bulundu (${dup.id}); başarılı sayıldı.`);
    pub = { id: dup.id };
    permalink = dup.permalink ?? "";
  }
  if (!permalink) permalink = (await call("GET", pub.id, { fields: "permalink" }).catch(() => ({}))).permalink ?? "";
  return { id: pub.id, permalink };
}

/** Ücretli çağrılardan önce token + hesap kontrolü. Başarısızsa hata fırlatır. */
export async function preflight() {
  const me = userId();
  const j = await retry("IG ön kontrol", () => call("GET", me, { fields: "id,username" }));
  if (!j.id) throw new Error(`IG ön kontrol: beklenmeyen yanıt ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

/** 60 günlük token'ı yeniler (token en az 24 saatlik olmalı). Yeni token döner. */
export async function refreshToken() {
  const j = await call("GET", "refresh_access_token", { grant_type: "ig_refresh_token" });
  return j; // { access_token, token_type, expires_in }
}

/**
 * Yayınlanmış medyayı siler (yayın sonrası denetimde ciddi hata bulunursa). instagram_manage_contents izni gerekir;
 * izin yoksa { ok: false, error } döner ve çağıran kullanıcıya elle silme uyarısı gönderir.
 */
/**
 * Son 48 saatte çıkmış gönderi elle silinmiş mi? Instagram "yok" ile "yetki yok" için aynı hatayı verdiğinden hesabın son gönderi
 * listesine de bakılır: liste okunuyor ve gönderi orada da yoksa silinmiştir. Emin olunamazsa false.
 */
export async function mediaGone(mediaId) {
  try { await call("GET", String(mediaId), { fields: "id" }); return false; } catch (e) {
    const m = String(e?.message ?? e);
    if (!/HTTP 400\b/.test(m) || !(/does not exist/i.test(m) || /"error_subcode"\s*:\s*33\b/.test(m))) return false;
  }
  const ids = await call("GET", `${userId()}/media`, { fields: "id", limit: "50" }).then((j) => (j.data ?? []).map((x) => String(x.id)), () => []);
  return ids.length > 0 && !ids.includes(String(mediaId));
}

/** Etkileşim verisi (yalnızca okuma). Önce insights (instagram_manage_insights izni), olmazsa temel sayılar (beğeni, yorum). */
export async function mediaInsights(mediaId, isReel = false) {
  const metrics = isReel ? "reach,likes,comments,saved,shares,views" : "reach,likes,comments,saved,shares";
  try {
    const j = await retry(`insights ${mediaId}`, () => call("GET", `${mediaId}/insights`, { metric: metrics }));
    const o = {};
    for (const m of j.data ?? []) o[m.name] = m.values?.[0]?.value ?? m.total_value?.value ?? null;
    return o;
  } catch (e) {
    const b = await retry(`media ${mediaId}`, () => call("GET", mediaId, { fields: "like_count,comments_count" }));
    return { likes: b.like_count ?? null, comments: b.comments_count ?? null, basic: true, why: String(e.message).slice(0, 120) };
  }
}

export async function deleteMedia(mediaId) {
  if (!/^\d{5,30}$/.test(String(mediaId ?? ""))) return { ok: false, error: "geçersiz medya kimliği" };
  let last = "";
  for (const token of [process.env.IG_ACCESS_TOKEN, process.env.IG_DISCOVERY_TOKEN].filter(Boolean)) {
    try {
      const host = String(token).startsWith("IGAA") ? "graph.instagram.com" : "graph.facebook.com";
      const r = await fetch(`https://${host}/v23.0/${mediaId}?access_token=${token}`, { method: "DELETE", signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && (j.success === true || j === true)) return { ok: true };
      last = JSON.stringify(j.error ?? j).slice(0, 200);
    } catch (e) { last = String(e?.message ?? e).slice(0, 200); }
  }
  return { ok: false, error: last };
}
