// Ağsız duman testi: API anahtarı ve gerçek ağ isteği olmadan tüm src/*.mjs modüllerinin
// yüklenmesini ve temel akışları (images, insights, render) doğrular.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { MockAgent } from "undici";

// Modüller import anında .env'den gerçek anahtar çekmesin veya eksik env yüzünden çökmesin
const DUMMY_ENV = {
  ANTHROPIC_API_KEY: "smoke-test-anthropic-key",
  GEMINI_API_KEY: "",
  PEXELS_API_KEY: "",
  PIXABAY_API_KEY: "smoke-test-pixabay-key",
  IG_USER_ID: "000000000000000",
  IG_ACCESS_TOKEN: "smoke-test-ig-token",
  IG_DISCOVERY_TOKEN: "",
  GH_TOKEN: "smoke-test-gh-token",
  GH_REPO: "smoke-test/repo",
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_CHAT_ID: "",
  NTFY_TOPIC: "",
  CALENDAR_URL: "",
};
for (const [k, v] of Object.entries(DUMMY_ENV)) process.env[k] = v;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, "..", "src");
// Yalnızca botun (run.mjs) içe aktardığı kütüphane modülleri yüklenir. src/ altındaki tek başına çalışan araç betikleri
// (check.mjs, container-test.mjs, render-test.mjs, profil kiti vb.) içe aktarılınca ağa çıkıyor ya da dosya üretiyor (Claude incelemesi).
const RUN_IMPORTS = new Set([...fs.readFileSync(path.join(SRC_DIR, "run.mjs"), "utf8").matchAll(/from "\.\/([a-z0-9-]+\.mjs)"/g)].map((m) => m[1]));
const SKIP = { has: (f) => !RUN_IMPORTS.has(f) };

const origFetch = globalThis.fetch;
const ghCalls = [];
// Sahte yapay zeka yanıtı (akış biçimi); yalnızca denetim 26 kullanır
let aiAnswer = () => { throw new Error("ağsız testte beklenmeyen yapay zeka isteği"); };
const sse = (o) => new Response([{ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(o) } }, { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }, { type: "message_stop" }].map((d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input?.url ?? String(input);
  if (url.startsWith("https://pixabay.com/api/")) {
    return new Response(JSON.stringify({
      total: 1,
      totalHits: 1,
      hits: [
        {
          id: 987654,
          largeImageURL: "https://cdn.pixabay.com/photo/smoke-test.png",
          tags: "protein smoothie nutrition healthy food bowl",
        },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://api.anthropic.com/")) return aiAnswer(JSON.parse(init.body));
  if (url.startsWith("https://api.openverse.org/")) {
    return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://api.github.com/repos/smoke-test/repo/issues")) {
    ghCalls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(init.body) : null });
    if ((init?.method ?? "GET") === "GET") {
      return new Response(JSON.stringify([{ number: 1, title: "Bot raporları (otomatik)", user: { login: "smoke-test" } }]), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: 1 }), { status: 201, headers: { "content-type": "application/json" } });
  }
  throw new Error(`ağsız duman testinde beklenmeyen ağ isteği: ${url}`);
};

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failed++;
    console.error(`FAIL [${name}]: ${e?.message ?? e}`);
  }
}

let mockAgent = null;
let safeNetMod = null;
let origDispatch = null;

try {
  const modFiles = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith(".mjs") && !SKIP.has(f)).sort();
  const mods = new Map();

  for (const f of modFiles) {
    await check(`import src/${f}`, async () => {
      const mod = await import(pathToFileURL(path.join(SRC_DIR, f)).href);
      mods.set(f, mod);
    });
  }

  // 1) images.mjs: sahte Pixabay JSON + sahte görsel indirmesi (ağa çıkmadan)
  await check("images.mjs findImages (Pixabay)", async () => {
    const imagesMod = mods.get("images.mjs");
    safeNetMod = mods.get("safe-net.mjs");
    if (!imagesMod || !safeNetMod) throw new Error("images.mjs veya safe-net.mjs yüklenemedi");

    // download() >20000 bayt ve >=400px genişlik ister; sıkıştırmasız 420x525 PNG (~660 KB)
    const fakeImg = await sharp({
      create: { width: 420, height: 525, channels: 3, background: { r: 30, g: 60, b: 90 } },
    }).png({ compressionLevel: 0 }).toBuffer();

    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    mockAgent
      .get("https://cdn.pixabay.com")
      .intercept({ path: "/photo/smoke-test.png", method: "GET" })
      .reply(200, fakeImg, {
        headers: { "content-type": "image/png", "content-length": String(fakeImg.length) },
      })
      .persist();

    origDispatch = safeNetMod.SAFE_AGENT.dispatch.bind(safeNetMod.SAFE_AGENT);
    safeNetMod.SAFE_AGENT.dispatch = (opts, handler) => mockAgent.dispatch(opts, handler);

    process.env.PEXELS_API_KEY = "";
    process.env.PIXABAY_API_KEY = "smoke-test-pixabay-key";

    // Kullanıcı kuralı 2026-11-30: stok kapalıyken findImages hiç sonuç döndürmemeli; sonra boru hattı açık anahtarla sınanır
    const { POSTING } = await import("../src/config.mjs");
    if (POSTING.stockPhotos !== false) throw new Error("POSTING.stockPhotos false olmalı (stok fotoğraf yasağı)");
    const off = await imagesMod.findImages(["protein smoothie"], 1, "bilim", new Set(), "Sporcularda protein ve beslenme");
    if (off.length) throw new Error(`stok kapalıyken sonuç geldi: ${off.length}`);
    POSTING.stockPhotos = true;
    const res = await imagesMod.findImages(
      ["protein smoothie"],
      1,
      "bilim",
      new Set(),
      "Sporcularda protein ve beslenme",
    ).finally(() => { POSTING.stockPhotos = false; });
    if (!Array.isArray(res) || res.length < 1) {
      throw new Error(`en az 1 sonuç beklendi, gelen: ${res?.length ?? 0}`);
    }
    if (!String(res[0].id ?? "").startsWith("pixabay:")) {
      throw new Error(`id "pixabay:" ile başlamalı, gelen: ${res[0].id}`);
    }
    if (!Buffer.isBuffer(res[0].buf) || res[0].buf.length <= 20000) {
      throw new Error("geçerli görsel tamponu dönmedi");
    }
  });

  // 2) insights.mjs: weeklySummary örnek state ile özet üretir
  await check("insights.mjs weeklySummary", async () => {
    const insightsMod = mods.get("insights.mjs");
    if (!insightsMod) throw new Error("insights.mjs yüklenemedi");
    const now = Date.now();
    const state = {
      posts: [
        { media: "m1", kind: "haber", headline: "HYROX İstanbul duyuruldu", at: new Date(now - 6 * 36e5).toISOString(), ins: { reach: 4200, likes: 180, comments: 14, saved: 55, shares: 30 } },
        { media: "m2", kind: "bilgi", headline: "Sporcularda protein zamanlaması", at: new Date(now - 30 * 36e5).toISOString(), ins: { reach: 6800, likes: 240, comments: 22, saved: 120, shares: 48 } },
        { media: "m3", kind: "duyuru", headline: "Eurasia Throwdown kayıtları açıldı", at: new Date(now - 54 * 36e5).toISOString(), ins: { reach: 3100, likes: 110, comments: 8, saved: 25, shares: 15 } },
      ],
    };
    const summary = insightsMod.weeklySummary(state);
    if (typeof summary !== "string" || !summary.includes("Haftalık etkileşim özeti (3 post)")) {
      throw new Error("özet başlığı üretilemedi");
    }
    if (!summary.includes("1. Sporcularda protein zamanlaması")) {
      throw new Error("en yüksek skorlu post ilk sırada değil");
    }
    if (insightsMod.weeklySummary({ posts: [] }) !== "") {
      throw new Error("yetersiz veride boş string dönmeli");
    }
  });

  // 3) render.mjs: repo içi fontlarla 1 kapak slaytı çizimi
  await check("render.mjs renderSlide (kapak)", async () => {
    const renderMod = mods.get("render.mjs");
    if (!renderMod) throw new Error("render.mjs yüklenemedi");
    const jpeg = await renderMod.renderSlide(
      {
        type: "cover",
        kicker: "Duman testi",
        title: "HYROX İstanbul kayıtları açıldı",
        hl: "HYROX İstanbul",
        subtitle: "Ağsız kapak render kontrolü.",
      },
      {
        cat: "hyrox",
        index: 1,
        total: 1,
        date: "24 KASIM 2026",
        location: "Türkiye · İstanbul",
        photo: null,
        eventLogo: null,
      },
    );
    if (!Buffer.isBuffer(jpeg) || jpeg.length < 10000) {
      throw new Error(`kapak JPEG üretilemedi (boyut: ${jpeg?.length ?? 0})`);
    }
    const meta = await sharp(jpeg).metadata();
    if (meta.format !== "jpeg" || meta.width !== 1080 || meta.height !== 1350) {
      throw new Error(`beklenmeyen kapak biçimi: ${meta.format} ${meta.width}x${meta.height}`);
    }
    // Saydam logo zeminsiz çizilmez: koyu logo açık, açık logo koyu rozete konur; kendi zemini olan logo rozetsizdir (23 Aralık 2026, HYROX amblemi okunmadı)
    const logo = (fill, bg = "none") => sharp(Buffer.from(`<svg width="300" height="150" xmlns="http://www.w3.org/2000/svg"><rect width="300" height="150" fill="${bg}"/><rect x="60" y="20" width="180" height="110" fill="${fill}"/></svg>`)).png().toBuffer();
    const koyu = await renderMod.logoBox(await logo("#000")), acik = await renderMod.logoBox(await logo("#fff")), karo = await renderMod.logoBox(await logo("#fff", "#123"));
    if (!(await renderMod.logoBox(await logo("#000"), true)).tile) throw new Error("yuvarlak profil logosu rozete kondu");
    if (koyu.tile || acik.tile || !karo.tile || koyu.chip === acik.chip || koyu.ratio !== 2) throw new Error(`logo rozeti: ${JSON.stringify([koyu, acik, karo].map(({ uri: _u, ...x }) => x))}`);
    const cizim = async (l) => { const { data, info } = await sharp(await renderMod.renderSlide({ type: "cover", kicker: "x", title: "Test" }, { cat: "hyrox", index: 1, total: 1, date: "", location: "", photo: null, eventLogo: { ...l, w: 240, h: 120 } })).grayscale().raw().toBuffer({ resolveWithObject: true });
      let n = 0; for (let y = 0; y < info.height; y++) if (data[(y * info.width + 100) * info.channels] > 200) n++; return n; };
    const [k, a] = [await cizim(koyu), await cizim(acik)];
    if (k < 90 || a > 40) throw new Error(`logo zemini çizilmedi (açık piksel satırı: koyu logo ${k}, açık logo ${a})`);
  });

  // 4) countdown.mjs: Türkçe büyük harf eşleşmesi + seen anahtarında yıl/aksan soyma (G18)
  await check("countdown.mjs isBigRace + countdownRaceKey (G18)", async () => {
    const cdMod = mods.get("countdown.mjs");
    if (!cdMod?.isBigRace) throw new Error("isBigRace dışa aktarılmamış");
    if (!cdMod?.countdownRaceKey) throw new Error("countdownRaceKey dışa aktarılmamış");
    for (const nm of ["İSTANBUL YARI MARATONU", "BODRUM YARI MARATONU", "HYROX İZMİR", "Runtalya 2027"]) {
      if (!cdMod.isBigRace(nm)) throw new Error(`büyük yarış eşleşmedi: ${nm}`);
    }
    if (cdMod.isBigRace("Küçük İlçe Halk Koşusu")) throw new Error("küçük koşu büyük yarış sayıldı");
    if (cdMod.countdownRaceKey("HYROX Istanbul", "2027-02-13") !== cdMod.countdownRaceKey("HYROX İstanbul 2027", "2027-02-13")) {
      throw new Error("yıl/aksan farklı aynı yarış farklı seen anahtarı üretti");
    }
    if (cdMod.countdownRaceKey("HYROX Istanbul 2027", "2027-02-13") === cdMod.countdownRaceKey("HYROX Istanbul 2028", "2028-02-12")) {
      throw new Error("farklı tarihli yarışlar aynı seen anahtarı üretti");
    }
  });

  // 5) collect.mjs: upcomingEvents salon içi (box/50%/simülasyon) kayıtlarını aday yapmaz
  await check("collect.mjs upcomingEvents (salon/50% filtresi)", async () => {
    const colMod = mods.get("collect.mjs");
    if (!colMod?.upcomingEvents) throw new Error("upcomingEvents yüklenemedi");
    const day = (n) => new Date(Date.now() + 3 * 36e5 + n * 864e5).toISOString().slice(0, 10), it = (id, name, x = {}) => ({ id, name, type: "crossfit", status: "confirmed", city: "Box Sokağı, İzmir", country: "Türkiye", startDate: day(7), endDate: day(8), ...x });
    const items = [it("a", "İzmir Throwdown"), it("b", "VU BOX Yarışı"), it("c", "HYROX SİMÜLASYON"), it("d", "Hybrid 50%"), it("e", "Bekleniyor Cup", { status: "expected" }), it("f", "Uzak Yarış", { country: "Almanya", startDate: day(20) }), it("g", "HYROX Eski Tarih", { source: "hyrox", stale: true })];
    const f0 = globalThis.fetch; process.env.CALENDAR_URL = "https://takvim.test/calendar.json";
    globalThis.fetch = async () => new Response(JSON.stringify({ items }), { status: 200 });
    const up = await colMod.upcomingEvents().finally(() => { globalThis.fetch = f0; process.env.CALENDAR_URL = ""; });
    if (up.map((e) => e.id).join() !== "cal:a") throw new Error(`adaylar: ${up.map((x) => x.title).join(", ")}`);
  });

  // 6) notify.mjs: issue #1 yönlendirme süzgeci (📈/⚠️/📊/🎬 yazar, ✅ yazmaz)
  await check("notify.mjs issue #1 yönlendirme", async () => {
    const notifyMod = mods.get("notify.mjs");
    if (!notifyMod?.notify) throw new Error("notify yüklenemedi");
    ghCalls.length = 0;
    await notifyMod.notify("✅ Paylaşıldı (test)");
    if (ghCalls.some((c) => c.method === "POST")) throw new Error("✅ bildirimi issue #1'e yazılmamalıydı");
    await notifyMod.notify("📈 Haftalık etkileşim özeti (test)");
    if (!ghCalls.some((c) => c.method === "POST" && c.url.endsWith("/issues/1/comments"))) {
      throw new Error("📈 bildirimi issue #1'e yazılmadı");
    }
  });

  // 7) event-match.mjs: sponsor ön ekli tekrar etkinlik eşleştirmesi (G14, pozitif + negatif senaryolar)
  await check("event-match.mjs sameEventMatch (G14 senaryoları)", async () => {
    const emMod = mods.get("event-match.mjs");
    if (!emMod?.sameEventMatch) throw new Error("sameEventMatch yüklenemedi");
    const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "event-match-fixtures.json"), "utf8"));
    const errs = [];
    for (const tc of fx.cases ?? []) {
      const got = Boolean(emMod.sameEventMatch(tc.postedEventName, tc.candidate));
      if (got !== Boolean(tc.expectMatch)) errs.push(`${tc.id}: beklenen ${tc.expectMatch}, gelen ${got}`);
    }
    if (errs.length) throw new Error(errs.join(" | "));
  });

  // 8) circle21.mjs: circle21Reference (ağsız sahte API yanıtı; circle21Events veriyi safeGet/SAFE_AGENT üzerinden çeker)
  await check("circle21.mjs circle21Reference (G15 senaryoları)", async () => {
    const c21Mod = mods.get("circle21.mjs");
    if (!c21Mod?.circle21Reference) throw new Error("circle21Reference yüklenemedi");
    if (!mockAgent) {
      safeNetMod = mods.get("safe-net.mjs");
      if (!safeNetMod) throw new Error("safe-net.mjs yüklenemedi");
      mockAgent = new MockAgent();
      mockAgent.disableNetConnect();
      origDispatch = safeNetMod.SAFE_AGENT.dispatch.bind(safeNetMod.SAFE_AGENT);
      safeNetMod.SAFE_AGENT.dispatch = (opts, handler) => mockAgent.dispatch(opts, handler);
    }
    const startIso = new Date(Date.now() + 5 * 864e5).toISOString();
    const endIso = new Date(Date.now() + 6 * 864e5).toISOString();
    const gece = (n) => `${new Date(Date.now() + 3 * 36e5 + n * 864e5).toISOString().slice(0, 10)}T21:00:00.000000Z`;
    const fakeEvents = [
      { id: "c21-eurasia", name: "Eurasia Throwdown", slug: "eurasia", country: "TR", date_from: gece(13), date_to: gece(15), registration_to: gece(3), competition_address: "34710 Kadıköy/İstanbul", onsite: true },
      { id: "c21-vubox", name: "VU BOX Hybrid (HYROX-style) simulation", slug: "vu-box-hybrid-simulation", country: "TR", date_from: startIso, date_to: endIso, competition_address: "34340 Beşiktaş/İstanbul", onsite: true },
      { id: "c21-alsancak", name: "ALSANCAK TEAM SERIES 2026", slug: "alsancak-team-series-2026", country: "TR", date_from: startIso, date_to: endIso, competition_address: "35220 Konak/İzmir", onsite: true },
      { id: "c21-open", name: "Open Cup", slug: "open-cup", country: "TR", date_from: startIso, date_to: endIso, competition_address: "06510 Çankaya/Ankara", onsite: true },
      { id: "c21-kartal", name: "Kartal SİMÜLASYON", slug: "kartal-simulasyon", country: "TR", date_from: startIso, date_to: endIso, competition_address: "34710 Kadıköy/İstanbul", onsite: true },
      // 28 Aralık 2026: ayırt edici kelimesi olmayan ad, yarışa 95 gün var, kayıt açık
      { id: "c21-xch", name: `X CHALLENGE ${gece(95).slice(0, 4)}`, slug: "x-challenge", country: "TR", instagram: "https://www.instagram.com/xchallenge.tr/", date_from: gece(95), date_to: gece(97), registration_from: gece(-28), registration_to: gece(69), competition_address: "Manavgat/Antalya", onsite: true },
      { id: "c21-cz", name: `CZECHIA THROWDOWN ${gece(120).slice(0, 4)} - ONLINE QUALIFIERS`, slug: "czechia-q", country: "CZ", instagram: "https://instagram.com/czechiathrowdown", date_from: gece(88), date_to: gece(137), registration_from: gece(35), registration_to: gece(137), onsite: false },
      { id: "c21-izmir", name: "Izmir CrossFit Challenge", slug: "izmir-cc", country: "TR", date_from: gece(110), date_to: "", registration_from: gece(-3), onsite: true },
      { id: "c21-show", name: "The Showdown", slug: "the-showdown", country: "US", date_from: gece(40), date_to: gece(41), onsite: true },
    ];
    const c21Payload = Buffer.from(JSON.stringify({ data: fakeEvents }), "utf8");
    mockAgent
      .get("https://api.circle21.events")
      .intercept({ path: /^\/api\/competition/, method: "GET" })
      .reply(200, c21Payload, {
        headers: { "content-type": "application/json", "content-length": String(c21Payload.length) },
      })
      .persist();

    const r1 = await c21Mod.circle21Reference("PUMA Hybrid HYROX shoe");
    if (r1 !== null) throw new Error(`PUMA metni null dönmeliydi, gelen: ${r1?.event?.name}`);

    const r2 = await c21Mod.circle21Reference("Alsancak'ta CrossFit yarışı");
    if (r2?.event?.id !== "c21-alsancak" || r2?.event?.name !== "ALSANCAK TEAM SERIES 2026") {
      throw new Error(`Alsancak kaydı eşleşmedi, gelen: ${r2?.event?.name ?? "null"}`);
    }

    const r3 = await c21Mod.circle21Reference("Salon reopen CrossFit haberi");
    if (r3 !== null) throw new Error(`reopen metni Open kaydına bağlanmamalıydı, gelen: ${r3?.event?.name}`);

    const r4 = await c21Mod.circle21Reference("Kartal CrossFit yarışı");
    if (r4 !== null) throw new Error(`Kartal SİMÜLASYON referans olmamalıydı, gelen: ${r4?.event?.name}`);

    // Tam ad ya da organizatör hesabı: tarih uzak olsa da resmî kayıt bulunur, kayıt durumu açıkça yazılır
    for (const [t, handles, want] of [["@xchallenge.tr Instagram paylaşımı: Yarış için Antalya'da görüşürüz", ["xchallenge.tr"], "c21-xch"], ["Yeni sezon antrenman kampımız başlıyor", ["xchallenge.tr"], undefined], ["X CHALLENGE KAYITLARI 2019 CrossFit", ["xchallenge.tr"], "c21-xch"], [`${c21Mod.c21Days({ start: gece(95), end: gece(97) }).start.split("-").map(Number).reverse()[0]} ${["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"][Number(c21Mod.c21Days({ start: gece(95), end: gece(97) }).start.slice(5, 7)) - 1]}'da buradayız`, ["xchallenge.tr"], "c21-xch"], ["İzmir CrossFit Challenge açıklandı", [], "c21-izmir"], ["X Challenge'ın CrossFit yarışı Antalya'da", [], "c21-xch"], ["Czechia Throwdown finali Prag'da", ["czechiathrowdown"], "c21-cz"],
      ["HYROX Challenger 15 takvimi", [], undefined], ["The Showdown CrossFit haberi", [], undefined], ["X Challenge 2019 CrossFit sonuçları, rekor kayıtla", ["xchallenge.tr"], undefined], ["Kapadokya'da yeni bir koşu", ["baskahesap"], undefined]]) {
      const r = await c21Mod.circle21Reference(t, { handles });
      if (r?.event?.id !== want) throw new Error(`tam ad/hesap: "${t}" -> ${r?.event?.name ?? "null"} (beklenen ${want})`);
      if (want === "c21-xch" && !/Kayıt durumu \(bugün\): açık, son gün/.test(r.text)) throw new Error("kayıt açık yazılmadı");
      if (want === "c21-cz" && !(/henüz açılmadı/.test(r.text) && /ön elemesinindir/.test(r.text))) throw new Error("eleme kaydının durumu yazılmadı");
    }
    if (!/^kapandı/.test(c21Mod.c21RegState({ regFrom: "2026-01-01T00:00:00Z", regTo: "2026-02-01T00:00:00Z" })) || c21Mod.c21RegState({}) || c21Mod.c21RegState({ regFrom: "2026-01-01T00:00:00Z" }) !== "açık") throw new Error("kayıt durumu");
  });

  // 9) brand.mjs: brandInText marka tespiti (G15 senaryoları)
  await check("brand.mjs brandInText (G15 senaryoları)", async () => {
    const brandMod = mods.get("brand.mjs");
    if (!brandMod?.brandInText) throw new Error("brandInText yüklenemedi");
    const cases = [
      ["kapak ASICS YENİ", { slides: [{ type: "cover", title: "ASICS YENİ" }] }, true],
      ["kapak NİKE", { slides: [{ type: "cover", title: "NİKE" }] }, true],
      ["caption Nike", { caption: "a\nNike b", slides: [] }, true],
      ["bullets GARMIN", { slides: [{ type: "list", bullets: ["GARMIN saat"] }] }, true],
      ["rows ROGUE FITNESS", { slides: [{ type: "table", rows: [["ROGUE FITNESS", "x"]] }] }, true],
      ["Rogue Echo Bike", { caption: "2027 yarı finallerinde Rogue Echo Bike zorunlu", slides: [] }, true],
      ["Echo Bike", { slides: [{ type: "cover", title: "Echo Bike ilk kez yarı finalde" }] }, true],
      ["SkiErg", { caption: "HYROX istasyonunda SkiErg rekoru", slides: [] }, true],
      ["Red Bull", { caption: "Red Bull sporcuları parkurda", slides: [] }, true],
      ["Görsel Redbull", { caption: "Kaynak: x\nGörsel: Redbull", slides: [] }, true],
      ["Haley Brooks", { caption: "Haley Brooks kazandı", slides: [{ title: "Haley Brooks kazandı" }] }, false],
      ["Rogue Invitational", { caption: "Rogue Invitational", slides: [{ title: "Rogue Invitational" }] }, false],
      ["Decathlon rekoru", { caption: "Decathlon rekoru", slides: [{ title: "Decathlon rekoru" }] }, false],
      ["boş nesne", {}, false],
      ["kelime içi niketon", { caption: "Niketon koşusu" }, false],
    ];
    const errs = [];
    for (const [label, post, want] of cases) {
      const got = Boolean(brandMod.brandInText(post));
      if (got !== want) errs.push(`${label}: beklenen ${want}, gelen ${got}`);
    }
    if (errs.length) throw new Error(errs.join(" | "));
  });

  // 10) guard.mjs: stripCta çağrı cümlesi temizliği (kullanıcı kuralı 2026-11-25)
  await check("guard.mjs stripCta (çağrı cümlesi yok)", async () => {
    const g = mods.get("guard.mjs");
    if (!g?.stripCta) throw new Error("stripCta yüklenemedi");
    const cases = [
      ["Katılacak mısın?\nBirlikte yarışmak istediğin arkadaşına gönder.", "Katılacak mısın?"],
      ["Tanıdığın biri var mı? Ona gönder.", "Tanıdığın biri var mı?"],
      ["Salonunda Echo Bike var mı?\nYarı final hedefi olan arkadaşına gönder.", "Salonunda Echo Bike var mı?"],
      ["Hangisini seçerdin?\nYarış planın için kaydet.", "Hangisini seçerdin?"],
      ["Antrenmanı yapıp videoyla gönderiyorsun.", "Antrenmanı yapıp videoyla gönderiyorsun."],
      ["Yeni rekor kaydetti.\n\nNe düşünüyorsun?", "Yeni rekor kaydetti.\n\nNe düşünüyorsun?"],
      ["Paylaşım rekor kırdı.", "Paylaşım rekor kırdı."],
      // Antigravity CTA-inceleme itirazları
      ["Canlı sonuçları federasyon sitesinden takip edin. Kayıt 10 Nisan'da.\n\nHazır mısın?", "Canlı sonuçları federasyon sitesinden takip edin. Kayıt 10 Nisan'da.\n\nHazır mısın?"],
      ["Hazır mısın?\nArkadaşına gönder 👇", "Hazır mısın?"],
      ["Hazır mısın?\nPaylaşmayı unutma.", "Hazır mısın?"],
      ["Hazır mısın?\nBunu arkadaşlarına gönderebilirsin.", "Hazır mısın?"],
      ["Hazır mısın?\nTakipte kalın!", "Hazır mısın?"],
      ["Hazır mısın?\nGÖNDERİN.", "Hazır mısın?"],
      ["Tanıdığın biri var mı?Ona gönder.", "Tanıdığın biri var mı?"],
      ["A geldi.\nYarış arkadaşını etiketle.\nB geldi.", "A geldi.\nB geldi."],
      ["Mesafe 3.5 km. Kayıt açık.", "Mesafe 3.5 km. Kayıt açık."],
      ["Arkadaşına gönderdiği mesaj viral oldu.", "Arkadaşına gönderdiği mesaj viral oldu."],
    ];
    const errs = [];
    for (const [inp, want] of cases) { const got = g.stripCta(inp); if (got !== want) errs.push(`${JSON.stringify(inp)} -> ${JSON.stringify(got)}`); }
    if (errs.length) throw new Error(errs.join(" | "));
  });

  // 11) insights.mjs: collectInsights silinmiş IG postunu atlar ve sonrakileri günceller; token hatasında durur (G17)
  await check("insights.mjs collectInsights (silinmiş post atla, token hatasında dur)", async () => {
    const insightsMod = mods.get("insights.mjs");
    if (!insightsMod?.collectInsights) throw new Error("collectInsights yüklenemedi");
    const now = Date.now();
    const mk = (id, hrsAgo) => ({ media: id, kind: "haber", at: new Date(now - hrsAgo * 36e5).toISOString() });
    const st1 = { posts: [mk("m-ok-1", 72), mk("m-gone", 60), mk("m-ok-2", 30)] };
    const seen = [];
    const r1 = await insightsMod.collectInsights(st1, {
      fetchInsights: async (id) => {
        seen.push(id);
        if (id === "m-gone") throw new Error('IG m-gone: HTTP 400 {"message":"Unsupported get request. Object with ID \'m-gone\' does not exist","code":100,"error_subcode":33}');
        return { likes: 12, comments: 2, reach: 500 };
      },
    });
    if (r1.n !== 2 || r1.skipped !== 1 || r1.err !== "") throw new Error(`beklenen n=2 skipped=1 err="", gelen: ${JSON.stringify(r1)}`);
    if (!st1.posts[1].insMissing || !st1.posts[2].ins) throw new Error("silinmiş post işaretlenmedi veya sonraki post güncellenmedi");
    // İkinci turda insMissing olan post bir daha çağrılmaz
    seen.length = 0;
    st1.posts[2].ins.at = new Date(now - 25 * 36e5).toISOString();
    const r1b = await insightsMod.collectInsights(st1, { fetchInsights: async (id) => { seen.push(id); return { likes: 15, comments: 3 }; } });
    if (seen.includes("m-gone") || r1b.n !== 1) throw new Error(`insMissing tekrar çağrıldı: ${seen.join(",")}`);
    // Token/izin hatasında hemen durmalı
    const st2 = { posts: [mk("m-a", 48), mk("m-b", 36)] };
    const r2 = await insightsMod.collectInsights(st2, {
      fetchInsights: async () => { throw new Error('IG m-a: HTTP 401 {"code":190,"message":"Invalid OAuth access token"}'); },
    });
    if (r2.n !== 0 || !r2.err || st2.posts[0].insMissing || st2.posts[1].ins) throw new Error(`token hatasında durmadı: ${JSON.stringify(r2)}`);
  });

  // 12) followups.mjs: aynı yarış için ikinci kısa Reels engellenir (kullanıcı 2026-11-28, Wolf Haven iki kez çıktı)
  await check("followups.mjs shortRaceSame (aynı yarış farklı başlık)", async () => {
    const f = mods.get("followups.mjs");
    if (!f?.shortRaceSame) throw new Error("shortRaceSame yüklenemedi");
    const cases = [
      ["Wolf Haven Yarışması", "wolfhaven2event", true],
      ["Wolf Haven 2. Event", "wolfhavenyarismasigeliyor", true],
      ["Athens Throwdown 2027", "athensthrowdown2027", true],
      ["Athens Throwdown 2027", "wolfhaven2event", false],
      ["HYROX İstanbul", "hyroxankara", false],
      ["HYROX İstanbul", "athxistanbul", false],
      ["İda Ultra", "kapadokyaultratrail", false],
      ["Lykos Yarışması", "lykos2event", true],
      ["Lykos Yarışı başlıyor", "lykosthrowdown", true],
      ["", "wolfhaven2event", false],
    ];
    const errs = cases.filter(([a, b, want]) => f.shortRaceSame(a, b) !== want).map(([a, b, want]) => `${a} ~ ${b} != ${want}`);
    if (errs.length) throw new Error(errs.join(" | "));
  });

  // 12b) guard.mjs: kısa videonun başlığında yabancı sporcu adı yok (kullanıcı kuralı 2026-11-11)
  await check("guard.mjs athleteInTitle", async () => {
    const { athleteInTitle: f, screenText: s } = mods.get("guard.mjs");
    const own = "HYROX Paris'te kadınlarda üst üste 5. galibiyet";
    for (const [title, athlete, post, ev, want] of [["Ravera üst üste 5. kez kazandı", "Élodie Ravera", own, "HYROX Paris", "Ravera"], ["HYROX Paris'te 5. galibiyet", "Élodie Ravera", own, "HYROX Paris", ""], ["RAVERA'NIN 5. GALİBİYETİ", "Elodie Ravera", "", "", "Ravera"],
      ["Kibare Şakar yarı finalde", "Kibare Şakar", "Şakar Dünya Kupası'nda yarı finalde", "", ""], ["HYROX Vancouver sonuçlandı", "Ann Van Dijk", "", "", ""], ["HYROX Seul'de son tur, 3 gün", "Min-Soo Son Gun", "", "", ""], ["HYROX Sydney'de rekor", "Sydney Wells", "", "HYROX Sydney", ""], ["Wells rekor kırdı", "Sydney Wells", "HYROX Sydney'de rekor", "HYROX Sydney", "Wells"],
      ["Ann Lee kazandı", "Ann Lee", "", "", "Ann Lee"], ["O'Brien kazandı", "Pat O’Brien", "", "", "O’Brien"], ["HYROX Helsinki'de 7 saniye", "", "", "", ""]]) if (f(title, athlete, post, ev) !== want) throw new Error(`${title} -> ${f(title, athlete, post, ev)}`);
    const kutu = (o) => { const x = s({ kicker: "HYROX · Paris", headline: "Kısa başlık", stat: "", statLabel: "", ...o }); return [x.headline, x.stat, x.statLabel].join("|"); };
    for (const [o, want] of [[{ stat: "1:00:20", statLabel: "Moriarty'nin birincilik süresi" }, "Kısa başlık|1:00:20|Moriarty'nin birincilik süresi"], [{ stat: "1.500.000", statLabel: "katılımcı" }, "Kısa başlık||"], [{ stat: "815", statLabel: "Kasım ayındaki yarışa kayıt yaptıran sporcu" }, "Kısa başlık||"],
      [{ headline: own, stat: "5." }, `${own}||`], [{ headline: `${own} serisi devam ediyor` }, `${own} serisi devam||`]]) if (kutu(o) !== want) throw new Error(`ekran yazısı: ${kutu(o)}`);
  });

  // 12c) event-photos.mjs: videoda yalnızca anlatılan yarışın hesabı (2026-12-01: İstanbul Yarı Maratonu -> @bodrumyarimaratonu)
  await check("event-photos.mjs eventAccounts", async () => {
    const { eventAccounts, eventTokens, matchEvent, otherWodapalooza } = mods.get("event-photos.mjs"), { IG_WATCH } = mods.get("ig-watch.mjs");
    for (const [ev, want] of [["Türkiye İş Bankası 22. İstanbul Yarı Maratonu", ""], ["Valencia Maratonu", ""], ["48. İstanbul Maratonu", ""], ["Bodrum Ultra Maratonu", ""], ["Salomon Cappadocia Magic Trails", "cappadociaultratrail"], ["CrossFit Hybrid Level 2 İstanbul", ""], ["Uluslararası CrossFit Şampiyonası", ""], ["CrossFit Open 2027", ""], ["HYROX x PUMA Challenge İstanbul", ""], ["X PUMA Challenge", ""], ["X-Challenge Antalya", "xchallenge.tr"], ["Hybrid X İzmir", "hybridx_turkiye"], ["TYR Wodapalooza", "wodapalooza"], ["World Fitness Project Finals", "worldfitnessproject"], ["Uludağ Premium Ultra", "uludagultratrail"], ["Uludağ Kayak Kupası", ""], ["Likya Yolu Ultra", "lycianwayultramarathon"], ["Norwegian Showdown", ""],
      ["10. Uluslararası Bodrum Yarı Maratonu", "bodrumyarimaratonu"], ["Uluslararası Trabzon Yarı Maratonu", "trabzonyarimaratonu"], ["Kapadokya Ultra Trail", "cappadociaultratrail"], ["Runtalya 2027", "runtalyamarathon"], ["X Challenge 2027", "xchallenge.tr"], ["Athens Throwdown 2027", "athensthrowdown"],
      ["Kaçkar by UTMB", "kackarbyutmb"], ["Wolf Haven Competition", "wolfhavencf"], ["Italian Showdown", "italianshowdown"], ["Wodapalooza Mexico", "wodapalooza"], ["", ""],
      ["Likya Yolu Ultra Maratonu", "lycianwayultramarathon"], ["Bodrum Yarı Maraton", "bodrumyarimaratonu"], ["Trabzon Half Marathon", "trabzonyarimaratonu"], ["Kaçkar UTMB", "kackarbyutmb"], ["Bodrum Maratonu", ""], ["İstanbul Yarı Maraton", ""], ["CrossFit French Throwdown", "frenchthrowdown"], ["Uludağ Premium Ultra Trail", "uludagultratrail"]]) {
      const got = eventAccounts(ev, IG_WATCH).join(" "); if (got !== want) throw new Error(`${ev} -> ${got}`);
    }
    for (const ad of ["TYR Wodapalooza", "Gymreapers Wodapalooza 2027"]) if (eventTokens(ad).length) throw new Error(`sponsor adı yarışı ayırt eden sözcük sayıldı: ${ad}`);
    // Aynı serinin başka şehirdeki yarışı: sponsor adı ya da "beach" tek başına yetmez
    for (const [metin, want] of [["Gymreapers Wodapalooza SoCal, Huntington Beach", false], ["Gymreapers Wodapalooza Miami finals", true], ["Finals #WodapaloozaMiami", true]]) if (matchEvent("Gymreapers Wodapalooza Miami Beach 2027", metin) !== want) throw new Error(`Wodapalooza Miami ~ ${metin}`);
    for (const [h, ad, metin, want] of [["wodapalooza", "Wodapalooza Miami Beach", "SoCal, Huntington Beach day 2", true], ["wodapalooza", "Wodapalooza Miami Beach", "Day 2 is underway!", false], ["wodapalooza", "Wodapalooza Miami Beach", "From SoCal to Miami", false], ["Wodapalooza", "Wodapalooza Mexico", "Day 2 is underway!", true],
      ["wodapalooza", "Wodapalooza Mexico", "WZA México final", false], ["wodapalooza", "Wodapalooza 2027", "SoCal", false], ["wodapalooza", "Wodapalooza SoCal", "Finals #WodapaloozaSoCal", false], ["wodapalooza", "Wodapalooza SoCal", "Day 2 in Huntington Beach, California", false],
      ["wodapalooza", "Wodapalooza Meksika", "WZA México", false], ["wodapalooza", "Wodapalooza Miami", "From #WodapaloozaSoCal to #WodapaloozaMiami", false], ["wodapalooza", "WODAPALOOZA MİAMİ", "Day 2 is underway!", false], ["wodapalooza", "Wodapalooza Miami", "WZA Me\u0301xico final", true], ["athensthrowdown", "Athens Throwdown 2027", "SoCal", false], ["", "Wodapalooza Miami", "", false]]) if (otherWodapalooza(h, ad, metin) !== want) throw new Error(`@${h} ${ad} ~ ${metin}`);
  });

  // 13) guard.mjs: 'giriş seviyesi' ve boş country ile yurt dışı ATHX reddi (G18)
  await check("guard.mjs G18 (giriş seviyesi + boş country yurt dışı ATHX)", async () => {
    const g = mods.get("guard.mjs");
    if (!g?.guardPost) throw new Error("guardPost yüklenemedi");
    const base = {
      slides: [{ type: "cover", title: "HYROX İstanbul yarış takvimi açıklandı" }],
      caption: "HYROX İstanbul yarışı için kayıtlar açıldı.",
      hashtags: ["#hyrox"],
      country: "Türkiye",
    };
    const rCat = g.guardPost({ ...base, caption: "Yarışta giriş seviyesi sporcular için parkur hazırlandı." }, { sourceName: "HYROX resmi sitesi" });
    if (rCat.ok || !String(rCat.reason ?? "").includes("kategori/seviye")) {
      throw new Error(`'giriş seviyesi' reddedilmedi: ${JSON.stringify(rCat)}`);
    }
    const rAthxForeign = g.guardPost({
      slides: [{ type: "cover", title: "ATHX Londra yarış takvimi açıklandı" }],
      caption: "ATHX Londra hibrit fitness yarışı duyuruldu.",
      hashtags: ["#athx"],
      country: "",
    }, { sourceName: "ATHX resmi sitesi" });
    if (rAthxForeign.ok || !String(rAthxForeign.reason ?? "").includes("yurt dışı ATHX")) {
      throw new Error(`boş country yurt dışı ATHX reddedilmedi: ${JSON.stringify(rAthxForeign)}`);
    }
    const rAthxTr = g.guardPost({
      slides: [{ type: "cover", title: "ATHX İstanbul yarış takvimi açıklandı" }],
      caption: "ATHX İstanbul hibrit fitness yarışı duyuruldu.",
      hashtags: ["#athx"],
      country: "",
    }, { sourceName: "ATHX resmi sitesi" });
    if (!rAthxTr.ok) {
      throw new Error(`boş country Türkiye ATHX geçmeliydi: ${JSON.stringify(rAthxTr)}`);
    }
  });

  // 14) Küçük metin düzeltmesi (repair.mjs): model sorunlu satırın düzeltilmiş halini tam yazar, kod yalnızca o satırı değiştirir ve kaynakta/postta olmayan bilgiyi reddeder
  await check("repair.mjs applyLines", async () => {
    const { applyLines, repairPrompt, repairPost } = mods.get("repair.mjs");
    const post = {
      caption: "HYROX Helsinki sonuçları belli oldu.\n\nDearden 57:10 ile kazandı. Yarış 17-20 Aralık'ta yapıldı.\n\nGeçen yıl 17 sporcu yarışmıştı.", eventName: "HYROX Helsinki", country: "Finlandiya", place: "Helsinki", hashtags: ["#hyroxhelsinki", "#hyrox"],
      slides: [{ type: "cover", kicker: "", title: "HYROX Helsinki'de Dearden kazandı", hl: "Dearden" }, { type: "text", title: "Yarış", body: "Dearden 57:10 ile kazandı.", bullets: ["2. sırada Moriarty var", "Final 20 Aralık'ta"] }, { type: "stat", value: "57:10", label: "Dearden'in derecesi" }, { type: "end", title: "Sizce?" }],
    };
    const src = "Moriarty wins by seven seconds as Dearden takes the HYROX Helsinki title in 57:17. The race ran 17-20 December, final on 19 December. Published 21.12.2026";
    // İstemdeki numara ile kodun yazdığı satır aynıdır; boş alan ve boş paragraf numara almaz
    const rows = (p) => repairPrompt(p, ["tarih: x"], [{ source: "Kaynak", text: src }]).user.split("TASLAK:\n")[1].split("\n\nSORUNLAR:")[0].split("\n").map((l) => l.match(/^<satir no="(\d+)" yer="([^"]+)">(.*)<\/satir>$/));
    const T = rows(post), no = (where, part = "") => { const x = T.find((r) => r[2] === where && r[3].includes(part)); if (!x) throw new Error(`istemde satır yok: ${where} ${part}`); return Number(x[1]); };
    if (T.some((r, i) => !r || Number(r[1]) !== i + 1) || T.length !== 15 || T.some((r) => !r[3].trim())) throw new Error(`istem satırları: ${JSON.stringify(T).slice(0, 300)}`);
    const flat = (p) => rows(p).map((r) => r[3]);
    for (const [, n, , text] of T) {
      const r = applyLines(post, [{ no: Number(n), text: `${text} 2` }], "2"), F = r.ok ? flat(r.post) : [];
      if (!r.ok || r.applied !== 1 || F.length !== T.length || F.some((t, i) => t !== (i + 1 === Number(n) ? `${text} 2` : T[i][3]))) throw new Error(`${n}. satır yalnız kendi yerine yazılmalı: ${JSON.stringify(r).slice(0, 200)}`);
    }
    const one = (lines, s = src, p = post) => applyLines(p, lines, s);
    // Aynı yanlış birkaç satırda: hepsi birlikte düzelir; doğru aralık ("17-20 Aralık") ve başka anlamdaki "17 sporcu" yerinde kalır, özgün post değişmez
    const ok = one([{ no: no("açıklama", "57:10"), text: "Dearden 57:17 ile kazandı. Yarış 17-20 Aralık'ta yapıldı." }, { no: no("slayt 2 body"), text: "Dearden 57:17 ile kazandı." }, { no: no("slayt 3 value"), text: "57:17" }, { no: no("slayt 2 madde 2"), text: "Final 19 Aralık'ta" }]);
    if (!ok.ok || ok.applied !== 4 || JSON.stringify(flat(ok.post)).includes("57:10") || !ok.post.caption.includes("17-20 Aralık'ta") || !ok.post.caption.includes("17 sporcu") || ok.post.slides[1].bullets[1] !== "Final 19 Aralık'ta" || post.caption.includes("57:17") || post.slides[1].bullets[1] !== "Final 20 Aralık'ta") throw new Error(`çok satırlı düzeltme: ${JSON.stringify(ok).slice(0, 300)}`);
    // Reddedilenler: kaynakta olmayan sayı/ad, adres ya da hesap, olmayan satır, aynı satırın iki hali, değişmeyen satır, yeniden yazım, boş kalan başlık/açıklama
    const b = no("slayt 2 body"), cap = T.filter((r) => r[2] === "açıklama").map((r) => ({ no: Number(r[1]), text: "" }));
    for (const [lines, why] of [[[{ no: b, text: "Dearden 56:01 ile kazandı." }], "sayı"], [[{ no: b, text: "Yarışı 57:17 ile Hunter McIntyre kazandı." }], "ad"], [[{ no: b, text: "Dearden kazandı, ayrıntı @hyroxworld hesabında." }], "adres"], [[{ no: b, text: "Dearden kazandı: www.hyrox.com" }], "adres"],
      [[{ no: 99, text: "x" }], "satır yok"], [[{ no: 0, text: "x" }], "satır yok"], [[{ text: "x" }], "satır yok"], [[{ no: b }], "metni yok"], [[{ no: b, text: "Dearden kazandı." }, { no: b, text: "Dearden 57:17 ile kazandı." }], "2 ayrı"], [[], "değişen satır yok"], [null, "değişen satır yok"], [[{ no: b, text: " Dearden 57:10 ile kazandı. " }], "değişen satır yok"],
      [[{ no: b, text: "yarış bitti ".repeat(60) }], "büyük"], [[{ no: no("slayt 1 (kapak) title"), text: "" }], "boş kaldı"], [cap, "boş kaldı"], [[{ no: b, text: "Dearden 57:17 ile kazandı." }, { no: no("slayt 3 value"), text: "56:59" }], "sayı"]]) { const r = one(lines); if (r.ok || !r.reason.includes(why)) throw new Error(`reddedilmeliydi (${why}): ${JSON.stringify(r).slice(0, 200)}`); }
    // Kabul edilenler: yazıyla verilen sayı (seven), noktalı tarih (21.12.2026), çeviriyle gelen şehir ve ülke adı, postta geçen ad, tümü büyük harfli satır
    for (const text of ["Fark 7 saniye oldu.", "Haber 21 Aralık 2026 tarihli.", "Yarış Londra ile aynı hafta yapıldı.", "Moriarty ile Dearden yarıştı.", "Yarışı Danimarkalı ve İngiliz sporcular izledi.", "SIRALAMA DEĞİŞTİ"]) if (!one([{ no: b, text }]).ok) throw new Error(`kabul edilmeliydi: ${text} (${one([{ no: b, text }]).reason})`);
    // Kaynaktan çeviriyle ya da doğrudan çıkan ad ve sayı reddedilmez (Antigravity incelemesi); uydurma olan reddedilir
    for (const [text, s, want] of [["Yarışı Thomas Strøier kazandı.", "Der Däne Thomas Strøier gewann", true], ["Bu yılın Dünya Şampiyonası ABD'de yapılacak.", "World Championships in the United States", true], ["Bu 25. yarış, 2.500 sporcu geldi.", "the twenty-fifth edition, two thousand five hundred athletes", true],
      ["Kazanan 57:18 yaptı, parkur 10 km.", "57:18.4 over 10.0 km", true], ["Kapılar 18.30'da açılıyor.", "doors open at 6:30 p.m.", true], ["Yarışa 2.500 sporcu, finale 1.700 kişi geldi.", "2 bin 500 sporcu, finale bin 700 kişi", true], ["Fark 1 dakika 12 saniye, süre 1:02:14 oldu.", "won by 1:12 in 1 hour 2 minutes 14 seconds", true], ["Fark 1 dakika 13 saniye oldu.", "won by 1:12", false], ["400 m, 1 dakika 12 saniye sürdü.", "400m in 1:12", true], ["FARK 1 DAKİKA 12 SANİYE, 2.500 SPORCU VARDI.", "1:12, 2,5 BİN SPORCU", true], ["Yarışa 5.000 sporcu geldi.", "2,5 BİN SPORCU", false], ["İzmit'teki RAX7 salonu yarış düzenliyor.", "RAX7 gym in İzmit", true], ["İzmit'teki TAX7 salonu yarış düzenliyor.", "RAX7 gym in İzmit", false], ["Bu 26. yarış oldu.", "the twenty-fifth edition", false], ["Yarışa 2.000 kişi, 300 gönüllü geldi.", "iki bin. Üç yüz gönüllü", true], ["Yarışa 2.500 kişi, sergiye 40.000 kişi geldi.", "2,5 bin sporcu; over 40K visitors", true], ["Bu yılın Dünya Şampiyonası Orlando'da yapılacak.", "World Championships in Miami", false]])
      if (one([{ no: b, text }], s).ok !== want) throw new Error(`${want ? "kabul edilmeliydi" : "reddedilmeliydi"}: ${text} (${one([{ no: b, text }], s).reason})`);
    // Türkiye saatine çevrilen saat kaynakta yazmaz: yalnızca "Türkiye saatiyle" geçen postta kabul edilir
    const clock = { slides: [{ type: "cover", title: "Kayıtlar 20.00'de açılıyor" }], caption: "Kayıtlar 7 Ocak'ta Türkiye saatiyle 20.00'de açılıyor." }, saat = [{ no: 1, text: "Kayıtlar 23.00'te açılıyor" }, { no: 2, text: "Kayıtlar 7 Ocak'ta Türkiye saatiyle 23.00'te açılıyor." }];
    if (!one(saat, "12:00 PT", clock).ok || one([{ no: 1, text: "Kayıtlar 23.00'te açılıyor" }], "12:00 PT", { ...clock, caption: "Kayıtlar 7 Ocak'ta açılıyor." }).ok) throw new Error("Türkiye saati");
    const gece = (d) => one([{ no: 2, text: `Kayıtlar ${d} Ocak'ta Türkiye saatiyle 04.00'te açılıyor.` }], "January 7, 8:00 PM ET", clock).ok; if (!gece(8) || gece(9)) throw new Error("Türkiye saatiyle ertesi güne kayan tarih");
    const kapak = (d) => one([{ no: 1, text: `KAYITLAR ${d} OCAK'TA AÇILIYOR` }], "January 7, 8:00 PM ET", { ...clock, slides: [{ type: "cover", title: "Kayıtlar 7 Ocak'ta açılıyor" }] }).ok; if (!kapak(8) || kapak(9)) throw new Error("kayan tarih, saat başka satırda");
    // Silme: madde ve paragraf iz bırakmadan kalkar, içi boşalan slayt atılır, etkinlik adı boşaltılamaz
    const del = one([{ no: no("slayt 2 madde 1"), text: "" }, { no: no("açıklama", "57:10"), text: "" }, { no: no("etkinlik adı"), text: "" }]);
    if (del.post?.caption !== "HYROX Helsinki sonuçları belli oldu.\n\nGeçen yıl 17 sporcu yarışmıştı." || del.post.slides[1].bullets.join() !== "Final 20 Aralık'ta" || del.post.eventName !== "HYROX Helsinki") throw new Error(`silme: ${JSON.stringify(del).slice(0, 300)}`);
    const empty = one(["slayt 2 body", "slayt 2 madde 1", "slayt 2 madde 2"].map((w) => ({ no: no(w), text: "" }))); if (empty.post?.slides.length !== 3 || empty.post.slides[1].type !== "stat") throw new Error(`içi boşalan slayt atılmalıydı: ${JSON.stringify(empty).slice(0, 200)}`);
    if (one([{ no: no("etkinlik adı"), text: "" }]).reason !== "değişen satır yok (etkinlik adı boş bırakılamaz)") throw new Error("yalnız etkinlik adı silinince aynı post yeniden denetlenmemeli");
    const etap = one([{ no: 3, text: "" }], "", { slides: [{ type: "cover", title: "Sonuçlar" }, { type: "text", title: "Miami etabı", body: "Yarış kıyıda." }], caption: "Sonuçlar belli oldu.", hashtags: ["#hyrox", "#hyroxmiami"] }); if (etap.post?.slides.length !== 1 || etap.post.hashtags.join() !== "#hyrox") throw new Error(`atılan slaytın etiketi: ${JSON.stringify(etap).slice(0, 200)}`);
    for (const [text, want] of [["3 | açıklama | ", "• Koşu"], ["3 | Yüzme", "• Koşu\nYüzme"], ["açıklama | Yüzme", "• Koşu\nYüzme"], ['<satir no="3" yer="açıklama">Yüzme</satir>', "• Koşu\nYüzme"], ["slayt 1 (kapak) title | Yüzme", undefined], ["ülke: Yüzme", undefined], ["3. açıklamaya göre yüzme ertelendi.", "• Koşu\n3. açıklamaya göre yüzme ertelendi."]]) if (one([{ no: 3, text }], "3", { slides: [{ type: "cover", title: "Program" }], caption: "• Koşu\n• Kürek" }).post?.caption !== want) throw new Error(`satır başı kopyası: ${text}`);
    if (one([{ no: 3, text: "" }], "", { slides: [{ type: "cover", title: "Program" }], caption: "• Koşu\n• Yüzme\n• Bisiklet" }).post?.caption !== "• Koşu\n• Bisiklet") throw new Error("listeden silinen satır boşluk bırakmamalı");
    // Metinde artık geçmeyen yanlış ad etikette de kalmaz; satırın başındaki numara metne karışmaz; "<" işareti geri gelir
    const mia = { slides: [{ type: "cover", title: "HYROX Miami başladı" }], caption: "HYROX Miami başladı.", eventName: "HYROX Miami", hashtags: ["#hyroxmiami", "#hyrox"] }, orl = one([{ no: 1, text: "1 | slayt 1 (kapak) title | HYROX Orlando başladı" }, { no: 2, text: "HYROX Orlando başladı." }, { no: 3, text: "HYROX Orlando" }], "HYROX Orlando", mia);
    if (orl.post?.hashtags.join() !== "#hyrox" || orl.post.slides[0].title !== "HYROX Orlando başladı" || orl.post.eventName !== "HYROX Orlando") throw new Error(`etiket ya da satır başı: ${JSON.stringify(orl).slice(0, 250)}`);
    if (one([{ no: 2, text: "Süre ‹ 60 dakika olmalı." }], "60", { slides: [{ type: "cover", title: "Kural" }], caption: "Süre < 50 dakika olmalı." }).post?.caption !== "Süre < 60 dakika olmalı.") throw new Error("\"<\" işareti");
    // Sporcu adı düzelince önceki sporcunun hesabı kalmaz (ad aynıysa kalır)
    const kisi = { slides: [{ type: "cover", title: "Dearden kazandı" }], caption: "Dearden kazandı.", athleteName: "James Dearden", athleteInstagram: "dearden" }, hesap = (lines) => one(lines, "Tom Moriarty", kisi).post?.athleteInstagram;
    if (hesap([{ no: 3, text: "Tom Moriarty" }]) !== "" || hesap([{ no: 2, text: "Moriarty kazandı." }]) !== "dearden") throw new Error("sporcu hesabı");
    // Reddedilen düzeltme gerekçesiyle bir kez daha istenir; denetçinin notundaki değer bilinen sayılır, ret gerekçesindeki sayılmaz
    const sor = async (issues, ...cevap) => { const istek = []; aiAnswer = (body) => { istek.push(JSON.stringify(body.messages)); return sse({ canFix: true, why: "x", lines: cevap[Math.min(istek.length, cevap.length) - 1] }); }; const r = await repairPost(post, issues, [{ source: "Kaynak", text: src }]); return { ...r, istek }; };
    const s1 = await sor(["sayilar: süre 57:17"], [{ no: b, text: "Dearden 56:01 ile kazandı." }], [{ no: b, text: "Dearden 57:17 ile kazandı." }]), s2 = await sor(["sayilar: süre yanlış"], [{ no: b, text: "Dearden 56:01 ile kazandı." }]), s3 = await sor(["tarih: Türkiye saatiyle 22 Aralık eder"], [{ no: b, text: "Sonuçlar 22 Aralık'ta kesinleşti." }]);
    if (s1.post?.slides[1].body !== "Dearden 57:17 ile kazandı." || s1.istek.length !== 2 || !s1.istek[1].includes("uygulanamadı") || !s1.istek[1].includes("5601")) throw new Error(`gerekçeli ikinci deneme: ${JSON.stringify(s1).slice(0, 200)}`);
    if (s2.post || s2.istek.length !== 2 || !s2.reason.includes("5601") || s3.istek.length !== 1 || s3.post?.slides[1].body !== "Sonuçlar 22 Aralık'ta kesinleşti.") throw new Error(`ikinci ret ya da nottaki değer: ${JSON.stringify([s2.reason, s2.istek.length, s3.reason])}`);
  });

  // 15) Denetçi sonucu: düzeltilebilir / düzeltilemez ayrımı (verify.mjs)
  await check("verify.mjs fixableFails", async () => {
    const v = mods.get("verify.mjs"), f = (item, note = "yanlış") => ({ model: "x", item, note });
    if (!v.fixableFails([f("tarih"), f("dil")])) throw new Error("tarih/dil düzeltilebilir olmalı");
    for (const bad of [[], [f("kaynak", "kaynak açılamadı")], [f("tarih"), f("hata")], [f("tarih", "Madde denetlenmedi")]]) if (v.fixableFails(bad)) throw new Error(`düzeltilebilir sayılmamalı: ${JSON.stringify(bad)}`);
    // Tek denetçi yalnızca birincil metin elimizdeyken; yazarın bulduğu sayfa ya da DM gönderisi varsa ikinci denetçi de bakar
    const long = { label: "Kaynak metni", text: "a".repeat(400) }, weak = { label: "kanıt", text: "a".repeat(900), weak: true };
    for (const [list, opt, want] of [[[long], {}, true], [[long, weak], {}, false], [[weak], {}, false], [[{ ...long, dm: true }], {}, false], [[{ text: "a".repeat(100), official: true }], {}, true], [[{ text: "a".repeat(100) }], {}, false],
      [[{ ...long, label: "@x: BİRİNCİL KANIT DEĞİL" }], {}, false], [[long], { unread: true }, false], [[long], { dm: true }, false], [[long], { referenceIsSource: true, dm: true }, false], [[long], { referenceIsSource: true }, true], [[{ text: "a".repeat(90) }], { referenceIsSource: true }, true], [[long, weak], { referenceIsSource: true }, false], [[weak], { referenceIsSource: true }, false], [[], { referenceData: "x" }, true], [[weak], { referenceIsSource: true, unread: true }, false], [[], { referenceData: "x", unread: true }, false],
      // Kayıt eşleşmesi DM ihbarını, doğrulanmamış hesabı ya da yazarın bulduğu sayfayı tek denetçilik yapmaz
      [[{ ...long, dm: true }], { referenceData: "x" }, false], [[{ ...long, label: "@x: BİRİNCİL KANIT DEĞİL" }], { referenceData: "x" }, false], [[long, weak], { referenceData: "x" }, false], [[{ text: "a".repeat(100) }], { referenceData: "x" }, false],
      [[{ ...long, ref: true }], { referenceData: "x" }, false], [[{ ...long, dm: true }, { ...long, ref: true }], { referenceData: "x" }, false], [[{ ...long, label: "@x: BİRİNCİL KANIT DEĞİL" }, { ...long, ref: true }], { referenceData: "x" }, false], [[long, { ...long, ref: true }], { referenceData: "x" }, true]]) if (v.strongSource(list, opt) !== want) throw new Error(`strongSource ${JSON.stringify(list).slice(0, 80)} != ${want}`);
  });

  // 16) Kaynak metni hazırlığı (sources.mjs + article.mjs)
  await check("sources.mjs kategori temizliği, eski haber, kanıt sayfası", async () => {
    const { dropCategories, bestText, staleReason, evidenceUrls, allStale } = mods.get("sources.mjs");
    // Tarihsiz sayfa yalnızca eski sayfayla aynı haberse düşer; ilgisizse kalır ve uyarı alır. Instagram kaynağı ve tarihli taze sayfa adayı korur
    const sk = (...L) => { const items = L.map(([title, x = {}]) => ({ title, ...x })), sim = (a, b) => Number(a.split(" ")[0] === b.split(" ")[0]); return [allStale(items, { sim, day: () => "28 Kasım 2026" }), items.map((s) => (s.doubt ? "u" : "-")).join("")].join(" "); }, eski = { stale: true, published: "2026-11-28" }, tarihsiz = { undated: true };
    for (const [L, want] of [[[["Antalya", tarihsiz], ["Kadın", eski]], "false u-"], [[["Antalya x", tarihsiz], ["Antalya y", eski]], "true --"], [[["Kadın", eski]], "true -"], [[["Antalya", tarihsiz]], "false -"], [[["Antalya x"], ["Antalya y", eski]], "false --"], [[["Antalya x", tarihsiz], ["Antalya y", eski], ["@hesap"]], "false u--"]]) if (sk(...L) !== want) throw new Error(`eski kaynak ${JSON.stringify(L)}: ${sk(...L)}`);
    // Geçen yılın yazısı yeni yılın tarihsiz kayıt sayfasını düşürmez; eski yazının kendi yılı ileriyse aynı haberdir
    for (const [a, b, want] of [["Amanos 2027 kayıtları", "Amanos 2026 koşuldu", false], ["Amanos 2027 kayıtları", "Amanos koşuldu", false], ["Amanos 2027 tarihi", "Amanos 2027 takvimi", true], ["Amanos 2026 sonuçları", "Amanos sonuçları", true], ["Kaçkar 2050 m parkuru 2027 kayıtları", "Kaçkar 2050 m parkuru koşuldu", false]]) if (allStale([{ title: a, ...tarihsiz }, { title: b, ...eski }], { sim: () => 1 }) !== want) throw new Error(`eski kaynak yılı: ${a} / ${b}`);
    for (const [k, want] of [[0.5, false], [0.6, true]]) if (allStale([{ title: "HYROX Vancouver", ...tarihsiz }, { title: "HYROX Helsinki", ...eski }], { sim: () => k }) !== want) throw new Error(`eski kaynak eşiği ${k}`);
    // Noktasız Instagram açıklaması tümüyle silinmemeli (Athens Throwdown 2027 haberi böyle kayboldu)
    const ig = "ATHENS THROWDOWN 2027\nOnline Qualifier: 11-25 January\nFinals 16-18 April 2027 in Athens\nElite Division, RX Division, Scaled Division\nRegister now";
    const d = dropCategories(ig);
    if (!/16-18 April 2027/.test(d) || !/11-25 January/.test(d)) throw new Error(`tarih satırları silindi: ${d}`);
    if (dropCategories("Yarış 5 Mayıs'ta. Kategoriler: Elite, RX ve Masters. Kayıtlar 1 Mart'ta açılacak. Parkur sahilde kurulacak ve ulaşım ücretsiz olacak.").includes("Masters")) throw new Error("kategori cümlesi kaldı");
    const one = "Elite Division final April 2027 Athens";
    if (dropCategories(one) !== one) throw new Error("tek cümlelik metin boşaltıldı");
    if (bestText("", "a".repeat(900)).length !== 900 || bestText("b".repeat(500), "a".repeat(900))[0] !== "b") throw new Error("bestText");
    const now = Date.parse("2026-12-23T09:00:00Z");
    const st = [[{ published: "2026-08-23T10:00:00Z" }, "haber", true], [{ published: "2026-12-22T10:00:00Z" }, "haber", false], [{ published: "" }, "haber", false],
      [{ published: "2026-12-01T10:00:00Z" }, "duyuru", false], [{ published: "2025-10-13T10:00:00Z", modified: "2026-12-16T10:00:00Z" }, "duyuru", false], [{ published: "2025-10-13T10:00:00Z" }, "duyuru", true]];
    for (const [p, k, want] of st) if (!!staleReason(p, k, now) !== want) throw new Error(`staleReason ${JSON.stringify(p)} ${k}`);
    const ev = evidenceUrls([{ url: "https://a.com/x" }, { url: "https://b.com/y/" }, { url: "https://b.com/y" }, { url: "https://www.instagram.com/p/abc/" }, { url: "http://c.com/z" }, { url: "" }], ["https://www.a.com/x/"]);
    if (JSON.stringify(ev) !== JSON.stringify(["https://b.com/y/"])) throw new Error(`evidenceUrls: ${JSON.stringify(ev)}`);
    if (evidenceUrls(["h", "i", "a", "b", "c", "d"].map((x) => ({ url: `https://${x}.com/` })), [], 5).length !== 5) throw new Error("evidenceUrls sınırı");
    const { pageText } = await import("../src/article.mjs");
    const html = `<html><body><nav>Menü</nav><article><p>${"Yarış 5 Mayıs 2027 tarihinde Antalya sahilinde başlayacak. ".repeat(8)}</p></article><footer>Çerez politikası</footer></body></html>`;
    if (!/5 Mayıs 2027/.test(pageText(html)) || /Çerez/.test(pageText(html))) throw new Error("pageText");
  });

  // 23) Sayfa okuma: bozuk ve sıra dışı sayfalar metni kaybettirmesin, botu kilitlemesin (article.mjs)
  await check("article.mjs sıra dışı sayfalar", async () => {
    const { htmlLines, pageText, feedText, pageDates, decodeHtml } = await import("../src/article.mjs");
    // Boş hücreli tablo satırı üstel süreye düşüyordu (30 hücre dakikalar sürüyordu); süre sınırı yavaş makinede de yeter
    const t0 = Date.now(), row = htmlLines(`<table><tr>${"<td></td>".repeat(60)}<td>Final</td>${"<td> </td>".repeat(60)}</tr></table>`);
    pageText(`<body><p>${"Yarış uzun bir paragraf. ".repeat(30)}</p><a ${"b=\"".repeat(20000)}`);
    if (Date.now() - t0 > 3000 || row[0]?.t !== "Final") throw new Error(`boş hücre/bozuk etiket: ${Date.now() - t0} ms, ${JSON.stringify(row).slice(0, 80)}`);
    const p = "Bu cümle deneme amacıyla yazılmış uzun bir paragraf cümlesidir. ".repeat(12);
    const has = [["kendinden kapanan svg", pageText(`<body><svg class="a" />menü<article><h1>Deneme</h1><p>${p}</p></article><svg class="b"><path d="M0 0"/></svg></body>`)], ["logo başlığı", pageText(`<body><h1 class="logo">Spor Haberleri</h1><div><p>${p}</p></div></body>`)],
      ["kesme işaretli tırnaksız öznitelik", pageText(`<body><article><h1>Deneme</h1><a title=Runner's href="/x">x</a><p>${p}</p></article></body>`)]];
    for (const [ad, text] of has) if (text.length < 600) throw new Error(`${ad}: ${text.length} karakter`);
    if (pageText(`<body><h1>Antrenör semineri duyurusu</h1><p><a href="x.pdf">Ek dosya için tıklayınız</a></p><p>Türkiye Halter Federasyonu Ulus Mahallesi Spor Sokak No 5 Altındağ Ankara, telefon ve belgegeçer bilgileri</p></body>`)) throw new Error("altbilgi makale sanıldı");
    if (feedText(`<p>Başlık satırı</p><p>${"kelime ".repeat(1500)}</p>`).length < 5000) throw new Error("tek blok makale başlığa kesildi");
    if (!pageText(`<body><svg class="icon icon-menu-buyuk" @click="open = a => !a" /><article><p>${"Yarışta yeni dünya rekoru kırıldı ve kürsü değişti. ".repeat(12)}</p></article><svg><path d="M0"/></svg></body>`)) throw new Error("kendinden kapanan svg makaleyi sildi");
    // Kapanmamış yorum ve betik metne karışmaz; "ilgili haberler" kutusundan sonra süren makale okunur, kutu ve kuyruk alınmaz
    const art = (x) => pageText(`<body><article><h1>Deneme</h1><p>${p}</p>${x}</article></body>`), kutu = '<h3>İlgili haberler</h3><ul><li><a href="/1">Başka haber başlığı</a></li></ul>';
    if (/gizli/.test(art(`<script>var gizli = 1; ${"x(); ".repeat(50)}`) + art(`<!-- gizli ${"kod ".repeat(50)}`))) throw new Error("kapanmamış yorum ya da betik metne karıştı");
    if (!/DEVAM/.test(art(`${kutu}<p>${p}DEVAM</p><p>${p}</p>`)) || /Başka haber/.test(art(`${kutu}<p>${p}</p><p>${p}</p>`) + art(kutu))) throw new Error("ilgili haberler kutusu");
    // Betikteki "<!--" yorum başlangıcı değildir; ilgili haber kartlarının özetleri, etiketler ve yazar tanıtımı makaleye karışmaz
    if (!/DEVAM/.test(pageText(`<body><script>var a = "<!--";</script><article><h1>Deneme</h1><p>${p}</p><script>b("<!--")</script><p>${p}DEVAM</p></article></body>`))) throw new Error("betikteki yorum işareti makaleyi sildi");
    const kart = [1, 2, 3].map((n) => `<div><h4><a href="/${n}">Başka haber ${n}</a></h4><p>YABANCI ${p}</p></div>`).join("");
    if (/YABANCI/.test(art(`<h3>İlgili haberler</h3>${kart}`) + art(`<h3>Related Posts</h3><p>Tags: CrossFit, HYROX</p><h3>About the Author</h3><p>YABANCI ${p}</p><p>YABANCI ${p}</p>`))) throw new Error("ilgili haber kartı ya da yazar tanıtımı makaleye karıştı");
    const ld = (d) => `<script type="application/ld+json">{"datePublished":"${d}"}</script>`, side = '<time itemprop="datePublished" datetime="2025-05-10">x</time>';
    for (const [h, want] of [['<meta name="DC.date.issued" content="2026-12-22T23:10:12+03:00" />', "2026-12-22"], [`<head>${ld("2026-12-23T08:00:00Z")}</head><body>${side}</body>`, "2026-12-23"], [`<head>${ld("23.12.2026")}</head><body><time itemprop="datePublished" datetime="2026-12-22T10:00:00Z">x</time></body>`, "2026-12-22"], ['<meta property="article:published_time" content="05/12/2026">', ""]])
      if (pageDates(h).published.slice(0, 10) !== want) throw new Error(`pageDates: ${pageDates(h).published} (beklenen ${want || "boş"})`);
    const tr = "Şampiyona için kayıtlar açıldı, ölçüm günü. ".repeat(20);
    if (!/Şampiyona için kayıtlar açıldı/.test(decodeHtml(Buffer.concat([Buffer.from(`<meta charset="utf-8"><p>${tr}</p>`), Buffer.from([0xa0])])))) throw new Error("bir baytı bozuk UTF-8 sayfa bozuldu");
    if (!/kayıt açıldı/.test(decodeHtml(Buffer.from(`<html>${" a".repeat(30000)} kay\u00fdt a\u00e7\u00fdld\u00fd`, "latin1")))) throw new Error("windows-1254 sayfa çözülmedi");
  });

  // 24) Metin onarımı: sayı, silinen adres, kopuk etiket ve geçmiş tarih (text-fix.mjs)
  await check("text-fix.mjs sayı, adres, zaman", async () => {
    const { fixNumbers, neutralUrls, brokenText, tenseIssue } = await import("../src/text-fix.mjs");
    const same = (x) => [x, x];
    const nums = [["İki bina arasında", "2 bina arasında"], ["Madalyonun iki yüzü var", "Madalyonun 2 yüzü var"], ["İki yüzden fazla koşucu", "200'den fazla koşucu"], ["Yarışın iki yüzüncü yılı", "Yarışın 200. yılı"], ["yirmi ikinci edisyon", "22. edisyon"], ["On altın madalya", "10 altın madalya"],
      ["yirmi altını var", "20 altını var"], ["yüzde elli arttı", "yüzde 50 arttı"], ["altı-sekiz sporcu", "6-8 sporcu"], ["On/on beş dakika", "10/15 dakika"], ["iki-iki buçuk saat", "2-2,5 saat"], ["altı, yedi ve sekiz Mart", "6, 7 ve 8 Mart"], ["altı sporcu yarıştı", "6 sporcu yarıştı"], ["Yirmi altıncı sırada", "26. sırada"], ["Elli Türk sporcu yarışacak", "50 Türk sporcu yarışacak"], ["On altıncı edisyon", "16. edisyon"], ["İki yüzü aşkın sporcu", "200'ü aşkın sporcu"],
      ["Beş yüzün üzerinde koşucu", "500'ün üzerinde koşucu"], ["Altı ya da yedi sporcu", "6 ya da 7 sporcu"], ["Altı ila sekiz hafta", "6 ila 8 hafta"], ["Yüz, iki yüz ve üç yüz metre", "100, 200 ve 300 metre"], ["iki yüz, yüz ve elli metre", "200, 100 ve 50 metre"], ["Bisiklete bin, yüz ve beş kilometre koş", "Bisiklete bin, yüz ve 5 kilometre koş"], ["Suda yüz ve beş kilometre koş", "Suda yüz ve 5 kilometre koş"], ["Bisiklete bin ve on kilometre koş", "Bisiklete bin ve 10 kilometre koş"],
      ["Bisiklete bin, iki bin metre kürek çek", "Bisiklete bin, 2000 metre kürek çek"], ["İki CrossFit Games şampiyonu buluştu", "2 CrossFit Games şampiyonu buluştu"], ["Elli amatör sporcu yarıştı", "50 amatör sporcu yarıştı"], ["Parkurda 8 km ve altı istasyon var", "Parkurda 8 km ve 6 istasyon var"], ["Madalyonun iki yüzü bulunuyor", "Madalyonun 2 yüzü bulunuyor"],
      ...["3:00 altı maraton koştu", "16 yaş ve altı takım yarışı var", "10 km ve altı yarışlar", "10 km ve altı şehir koşusu", "21 km ve altı etap yarışı", "5 km ve altı ülke rekoru", "18 ve altı salon yarışı", "2 saat ve altı hafta sonu koşusu", "4 ve altı kişilik takımlar", "Elli öndeki yarışmacıyı geçti", "Elli HYROX Londra'yı kazandı", "Üç Deniz Ultra 5 Mayıs'ta"].map(same), ...["Önce yüz ve bir tur koş", "Bisiklete bin ve bir tur at"].map(same),
      ...["40 dk altı koşanlar", "10K altı yarışlar", "Diz altı kayışlar", "30 saniye ceza yedi ve elendi", "On the road serisi", "18 yaş ve altı sporcular", "3:00 altı koşanlar", "İlk yüz yüze yarış", "Elli Stenfors kazandı", "Dokuz Eylül Üniversitesi parkuru", "Flex Add-On bileti", "5 bin 10K koşucusu"].map(same)];
    for (const [a, want] of nums) { const r = fixNumbers(a); if (r.text !== want || r.left.length) throw new Error(`sayı: ${a} -> ${JSON.stringify(r)} (beklenen ${want})`); }
    for (const a of ["yirmi altının sahibi", "Seyirciler dört gözle bekliyor", "Yirmi beşinciliği kazandı", "On altıncısı düzenlendi"]) if (!fixNumbers(a).left.length) throw new Error(`belirsiz sayı bildirilmedi: ${a}`);
    const url = /[a-z0-9]+\.(?:com|org)(?![a-z])/g;
    for (const [a, want] of [["Sorular için info@x.com'a yazın.", "Sorular için e-posta adresine yazın."], ["Not: olympos.com yeni tarihleri açıkladı.", "Not: internet sitesi yeni tarihleri açıkladı."], ["Kayıt: hyrox.com", "Kayıt: internet sitesi üzerinden"], ["Ayrıntılar bodrum.org'da.", "Ayrıntılar internet sitesinde."], ["Bilet platformu bilet.com'un duyurusu", "Bilet platformunun duyurusu"],
      ["Biletler satışta. hyrox.com. Yarış 5 Mayıs'ta.", "Biletler satışta. Yarış 5 Mayıs'ta."], ["5 Mayıs 2027, hyrox.com", "5 Mayıs 2027"], ["Tarihler:\n- 5 Mayıs\n- hyrox.com", "Tarihler:\n- 5 Mayıs"], ["Yarış Orlando'da (bkz. hyrox.com).", "Yarış Orlando'da."], ["Yarış Orlando'da (Bkz. hyrox.com).", "Yarış Orlando'da."], ["Yer St. Petersburg, Fla., hyrox.com'da", "Yer St. Petersburg, Fla., internet sitesinde"], ["42K ve 10K: hyrox.com", "42K ve 10K"], ["Kayıtlar runtalya.org web sitesi üzerinden yapılacak.", "Kayıtlar web sitesi üzerinden yapılacak."], ["Bilgi hyrox.com resmi web sitesinde var.", "Bilgi resmi web sitesinde var."], ["Yarışın sonuçları açıklandı: hyresult.com", "Yarışın sonuçları açıklandı"],
      ["Biletler tükendi: hyrox.com", "Biletler tükendi"], ["Kayıtlar başladı: hyrox.com", "Kayıtlar başladı"], ["Detaylı program yayınlandı: hyrox.com", "Detaylı program yayınlandı"], ["Yarış kaydı: hyrox.com", "Yarış kaydı: internet sitesi üzerinden"], ["Yarış 5 Mayıs'ta. Alan adı: hyrox.com", "Yarış 5 Mayıs'ta."], ["Kayıtlar açıldı... Detaylar: hyrox.com. Son gün 5 Mayıs.", "Kayıtlar açıldı... Son gün 5 Mayıs."]])
      if (neutralUrls(a, url) !== want) throw new Error(`adres: ${a} -> ${neutralUrls(a, url)} (beklenen ${want})`);
    if (brokenText("Açıklandı.\n\nKayıt bilgileri:\n\n- Tarih: 5 Mayıs") || !brokenText("Açıklandı.\n\nKayıt:\n\nSon")) throw new Error("etiket altındaki liste");
    if (!brokenText("Yarış ayın 'sinde başlıyor.") || !brokenText("Kayıtlar 'dan alınıyor.") || brokenText("Yarış ayın 5'inde, 'Pro' yok.")) throw new Error("öksüz ek");
    const now = new Date(2026, 11, 23);
    for (const [t, late, opt] of [["Yarış 5 Aralık'ta koşulacak.", true], ["Kayıtlar 20 Kasım'da açılacak.", true], ["Kayıtlar 20 Kasım'da açılacak.", false, { nextYear: true }], ["Yarış 18 Aralık'ta koşulacak.", true, { nextYear: true }], ["Koşu bandı yarışı 5 Aralık'ta yapılacak.", true], ["Ordu'da yarış 5 Aralık'ta yapılacak.", true],
      ["5 Aralık'ta bacaklar için antrenman önerisi", false], ["5 Aralık'taki etabın kazananı, serinin liderini belirleyecek.", false],
      ["5 Aralık'taki elemelerin ardından kazananlar finalde belli olacak.", false], ["5 Aralık'ta yapıldığı duyurulan yarışın sonuçları açıklanacak.", false], ["5 Aralık'ta birinci çıkan sporcu finalde yarışacak.", false], ["5 Aralık'ta yapılacak olan yarış", true], ["5 Aralık'ta yapılması planlanan yarış için kayıtlar sürüyor.", true], ["İtalyan sporcu 5 Aralık'ta yarışacak.", true], ["Kayıtlar 1 Aralık'tan itibaren alınıyor.", false], ["Yarış 5 Aralık'ta koşuldu.", false], ["20 Aralık'taki finalin kazananı belli olacak.", true], ["20 Aralık'taki finalin kazananı bu akşam belli olacak.", true], ["20 Aralık'taki finalin kazananı belirlenecek.", true], ["20 Aralık'taki finalin galibi kim olacak?", true], ["20 Aralık'taki finalin kazananını jüri belirleyecek.", true], ["20 Aralık'taki finalin kazananı belli: Vellner, Miami'de de yarışacak.", false], ["20 Aralık'taki finalin sonuçları yarın açıklanacak.", false], ["20 Aralık'taki finalin kazananı Barselona'da yarışacak.", false], ["20 Aralık'taki yarışın sonuçları 5 Ocak 2027'de açıklanacak.", false]])
      if (!!tenseIssue(t, now, opt) !== late) throw new Error(`zaman: ${t} -> ${!late}`);
    const ocak = new Date(2027, 0, 12);
    for (const [t, late] of [["Şampiyona 10-12 Aralık'ta yapılacak.", false], ["Yarış 9 Ocak'ta koşulacak.", true], ["Yarış 12 Ocak'ta koşulacak.", false], ["Yarış 12 Ocak 2027'de koşulacak.", false], ["Yarış 11 Ocak 2027'de koşulacak.", true]]) if (!!tenseIssue(t, ocak) !== late) throw new Error(`ocak ayında zaman: ${t}`);
    const { guardPost } = mods.get("guard.mjs");
    const g = guardPost({ slides: [{ type: "cover", title: "HYROX İzmir kayıtları" }, { type: "text", title: "Kayıt bilgileri:", bullets: ["Yarış 5 Eylül 2027'de"] }], caption: "HYROX İzmir 2027 kayıtları 20 Kasım'da açılacak.", hashtags: [] }, { sourceName: "HYROX", now });
    if (!g.ok) throw new Error(`maddeli başlık ya da gelecek yılın yılsız tarihi reddedildi: ${g.reason}`);
    // Resmî adında "Masters" geçen yarış yazılabilir; kategori olarak kullanılan Masters ve Elite 15 yine elenir
    for (const [ad, want] of [["Masters Fitness Championship", true], ["World Masters Weightlifting Championships", true], ["European Masters Games", true], ["Masters Semifinal", false], ["Masters Division Championship", false], ["HYROX London Elite 15", false], ["Masters ve Teens Championship", false],
      ["World Masters Track and Field Championships", true], ["Masters CrossFit Championship", true], ["Masters Age Group Championship", false], ["Masters Beginner Championship", false], ["Masters Hybrid Cup", false], ["Masters Rx Championship", false]]) {
      const r = guardPost({ slides: [{ type: "cover", title: "Yarış sonuçları açıklandı" }, { type: "text", title: "Ne oldu?", body: `${ad} tamamlandı.` }], caption: `${ad} tamamlandı. Sonuçlar açıklandı.`, hashtags: [] }, { sourceName: "HYROX", now });
      if (r.ok !== want) throw new Error(`yarış adı/kategori: ${ad} -> ${r.ok} ${r.reason ?? ""}`);
    }
    // "Elli" hem 50 hem sporcu adı: adı geçen postta ad kalır, sayı cümlesi rakama döner
    const elli = (body, caption) => guardPost({ slides: [{ type: "cover", title: "HYROX Londra sonuçları" }, { type: "text", title: "Yarış", body }], caption, hashtags: [] }, { sourceName: "HYROX", now }).post?.slides[1].body;
    for (const [body, caption, want] of [["Elli yarışı önde bitirdi.", "Elli Stenfors HYROX Londra'yı kazandı.", "Elli yarışı önde bitirdi."], ["Elli yarışı önde bitirdi.", "Kadınlarda birinciliği Elli kazandı.", "Elli yarışı önde bitirdi."], ["Elli sporcu finale kaldı.", "Elli Stenfors HYROX Londra'yı kazandı.", "50 sporcu finale kaldı."], ["Elli Türk sporcu yarıştı.", "Londra'da yarış bitti.", "50 Türk sporcu yarıştı."]]) if (elli(body, caption) !== want) throw new Error(`Elli: ${body} -> ${elli(body, caption)}`);
    // Silinen adresten geriye çift nokta ya da satır başı noktası kalmaz
    for (const [cap, want] of [["HYROX İzmir 2027 kayıtları açıldı. Son gün 5 Ocak 2027. Detaylar: hyrox.com. Yarış İzmir'de.", "Son gün 5 Ocak 2027. Yarış İzmir'de."], ["HYROX İzmir kayıtları açıldı.\n\nDetaylar: hyrox.com. Son gün 5 Mayıs 2027.", "açıldı.\n\nSon gün 5 Mayıs 2027."]]) { const r = guardPost({ slides: [{ type: "cover", title: "HYROX İzmir kayıtları" }, { type: "text", title: "Yarış", body: "Kayıtlar sürüyor." }], caption: cap, hashtags: [] }, { sourceName: "HYROX", now }); if (!r.post?.caption.includes(want)) throw new Error(`nokta temizliği: ${r.post?.caption ?? r.reason}`); }
    // Aralığın içindeki yılsız gün de o yarışa aittir
    const ara = guardPost({ slides: [{ type: "cover", title: "HYROX Melbourne takvimi" }, { type: "text", title: "Final", body: "Finaller 21 Aralık'ta koşulacak." }], caption: "HYROX Melbourne 19-22 Aralık 2027'de yapılacak.", hashtags: [] }, { sourceName: "HYROX", now });
    if (!ara.ok) throw new Error(`aralığın içindeki gün geçmiş sayıldı: ${ara.reason}`);
    const bos = guardPost({ slides: [{ type: "cover", title: "HYROX İzmir kayıtları" }, { type: "text", title: "Kayıt adresi", body: "hyrox.com" }, { type: "text", title: "Tarih", body: "Yarış 5 Eylül 2027'de." }], caption: "HYROX İzmir 2027 kayıtları açıldı.", hashtags: [] }, { sourceName: "HYROX", now });
    if (!bos.ok || bos.post.slides.length !== 2) throw new Error(`adresi silinince boşalan slayt: ${bos.reason ?? bos.post.slides.length}`);
  });

  // 24b) "Kayıt bilgisi henüz paylaşılmadı" (X Challenge, 28 Aralık 2026): kaynağın susması haber değildir
  await check("text-fix.mjs bilgi yok iddiası", async () => {
    const { dropUnknowns, unknownClaim } = await import("../src/text-fix.mjs");
    for (const [a, want] of [["Kayıt bilgisi henüz paylaşılmadı", ""], ["Yarış Antalya'da. Kayıt açılış tarihi, format ve katılım koşulları paylaşımda yer almıyor.", "Yarış Antalya'da."], ["Kayıt, eleme süreci ve workout'larla ilgili bilgiler henüz açıklanmadı. Yarış Prag'da.", "Yarış Prag'da."], ["Yarış 8 Mayıs'ta.\n\nProgram ayrıntıları kaynakta bulunmuyor.\n\nHangi mesafe?", "Yarış 8 Mayıs'ta.\n\nHangi mesafe?"]]) {
      const r = dropUnknowns(a);
      if (r.text !== want || r.left) throw new Error(`silinmedi: ${a} -> ${JSON.stringify(r)}`);
    }
    for (const a of ["Bu yıl programda maraton yer almıyor.", "Kayıtlar açık, son gün 7 Mart.", "Sonuçlar henüz açıklanmadı.", "Yarış programında mola verilmedi.", "Kayıtlı sporcular açıklandı."]) if (unknownClaim(a) || dropUnknowns(a).text !== a) throw new Error(`gerçek bilgi silindi: ${a}`);
    if (dropUnknowns("Kayıt bilgisi bulunmuyor.").text) throw new Error("çekimli bilgi sözcüğü kaçtı");
    if (["Kayıtlar 5 Ocak'ta açılacak, bilet bilgisi açıklanmadı.", "Yarış İstanbul'da yapılacak ve kayıt bilgisi henüz paylaşılmadı."].some((a) => !dropUnknowns(a).left)) throw new Error("bilgi taşıyan cümle düzeltmeye gitmedi");
    const { guardPost } = mods.get("guard.mjs"), now = new Date(2026, 11, 28);
    const post = (body, title = "Kayıt") => ({ slides: [{ type: "cover", title: "X Challenge 2027 Antalya'da" }, { type: "text", title: "Tarih", body: "Yarış 2-4 Nisan 2027'de." }, { type: "text", title, body }], caption: "X Challenge 2027 CrossFit yarışı Antalya'da.\n\nKayıt bilgisi henüz paylaşılmadı.", hashtags: [] });
    const g = guardPost(post("Kayıt bilgisi henüz paylaşılmadı."), { sourceName: "xchallenge.tr", now });
    if (!g.ok || g.post.slides.length !== 2 || /paylaşılmadı/.test(JSON.stringify(g.post))) throw new Error(`postta kaldı: ${g.reason ?? JSON.stringify(g.post.slides)}`);
    if (guardPost(post("Yarış Antalya'da.", "Kayıt bilgisi açıklanmadı"), { sourceName: "xchallenge.tr", now }).ok) throw new Error("başlıktaki iddia geçti");
  });

  // 24c) Fotoğrafçı ve yarış hesabı etiketleri (kullanıcı isteği 2026-12-28)
  await check("tags.mjs fotoğrafçı ve yarış etiketi", async () => {
    const t = mods.get("tags.mjs"), ig = mods.get("ig-watch.mjs"), eq = (ad, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${ad}: ${JSON.stringify(a)} (beklenen ${JSON.stringify(b)})`); };
    for (const [c, want] of [["Finaller başlıyor 📸 @celik.sinan", ["@celik.sinan"]], ["📷: @a_b & @c.d harika", ["@a_b", "@c.d"]], ["Photo by @John.Doe.", ["@john.doe"]], ["Fotoğraf: @ali_k, @veli", ["@ali_k", "@veli"]], ["📸 1-3 @ab", ["@ab"]], ["Photo credit to @ef", ["@ef"]], ["📸 @xchallenge.tr", []],
      ["Photo of @sporcu", []], ["Photo with @dost", []], ["see more photos on @sayfa", []], ["Thanks to @sponsor for the photos", []], ["Fotoğraf @sayfa'da", []], ["", []],
      ["📸 @foto1\n@sporcu @sponsor", ["@foto1"]], ["📸 @foto1 @sporcu", ["@foto1"]], ["Send your photos to @hesap", []], ["Harika fotoğraf @sporcu", []], ["Güzel fotoğraf. @sporcu parkurda", []], ["Great shot - @sporcu", []], ["Program credit: @antrenor", []], ["Yarış bitti\nCredit: @foto2", ["@foto2"]], ["Fotoğraf - @foto3", ["@foto3"]], ["Foto: bilgi@ajans.com", []], ["Shot by @foto4 and @foto5", ["@foto4", "@foto5"]], ["ph: @foto6", ["@foto6"]]]) eq(c, t.photoCredit(c, "xchallenge.tr"), want);
    const iptc = (no, v) => Buffer.concat([Buffer.from([0x1c, 2, no, 0, Buffer.byteLength(v)]), Buffer.from(v)]);
    for (const [no, v, ad, stok] of [[116, "© 2026 flsportsguy photography", "flsportsguy photography", false], [80, "Ayşe Yılmaz", "Ayşe Yılmaz", false], [110, "Getty Images", "", true], [116, "www.site.com", "", false], [80, "Adobe Photoshop", "", false]]) { eq(`dosya ${v}`, t.fileCredit({ iptc: iptc(no, v) }), ad); eq(`stok ${v}`, t.isStockFile({ iptc: iptc(no, v) }), stok); }
    eq("boş dosya", [t.fileCredit({}), t.isStockFile({})], ["", false]);
    const ph = [{ source: "@xchallenge.tr", by: ["@celik.sinan"] }, { source: "@xchallenge.tr", by: [] }, { source: "Milliyet", by: ["Milliyet"] }];
    eq("satır", t.creditLine(ph), "@celik.sinan / @xchallenge.tr, Milliyet");
    eq("slayt etiketi", t.slideTags(ph, 4, "xchallenge.tr"), [["xchallenge.tr", "celik.sinan"], ["xchallenge.tr"], [], []]);
    eq("bugün etiketlenen", t.slideTags(ph, 2, "XChallenge.tr", ["xchallenge.tr"]), [["celik.sinan"], []]);
    eq("çizim", t.slideTags([{ art: true, source: "@x_y" }], 1), [[]]);
    eq("hazır post", t.captionTags("Metin @baska\n\nYarışın Instagram hesabı: @xchallenge.tr\n\nKaynak: A\nGörsel: @celik.sinan / X Challenge"), [["xchallenge.tr", "celik.sinan"]]);
    eq("etiketsiz", t.captionTags("Kaynak: A"), []);
    eq("hazır post, bugün etiketlenen", t.captionTags("Görsel: @celik.sinan, info@ajans.com", ["@Celik.sinan"]), []);
    for (const [ad, ulke, want] of [["HYROX Helsinki", "Finlandiya", "hyroxworld"], ["HYROX İstanbul", "Türkiye", "hyroxturk"], ["HYROX İzmir", "TÜRKİYE", "hyroxturk"], ["X Challenge", "Türkiye", "xchallenge.tr"], ["CrossFit Semifinals 2027", "", "crossfitgames"], ["Gazi Yarı Maratonu", "Türkiye", ""], ["", "", ""]]) eq(`hesap ${ad}`, ig.eventHandleGuess(ad, ulke), want);
    eq("site hesabı", ig.linkedHandle('<a href="https://www.instagram.com/konyayarimaratonu/">x</a><a href="https://instagram.com/p/AbC/">y</a>', "Konya Yarı Maratonu"), "konyayarimaratonu");
    eq("ajans hesabı", ig.linkedHandle('<a href="https://instagram.com/ajans_a">x</a>', "Konya Yarı Maratonu"), "");
    eq("tek site hesabı", ig.linkedHandle('<a href="https://instagram.com/xchallenge.tr">x</a>', "X Challenge"), "xchallenge.tr");
    eq("belirsiz site", ig.linkedHandle('<a href="https://instagram.com/ajans_a">x</a><a href="https://instagram.com/ajans_b">y</a>', "Konya Yarı Maratonu"), "");
  });

  // 24d) Etiket reddedilirse paylaşım durmaz (publish.mjs, ağsız)
  await check("publish.mjs etiket reddi", async () => {
    const pub = mods.get("publish.mjs"), f0 = globalThis.fetch, env = [process.env.IG_USER_ID, process.env.IG_ACCESS_TOKEN], w0 = console.warn, posts = [];
    process.env.IG_USER_ID = "1"; process.env.IG_ACCESS_TOKEN = "EAAtest"; console.warn = () => {};
    globalThis.fetch = async (url, o = {}) => {
      const q = o.body ? Object.fromEntries(new URLSearchParams(String(o.body))) : {}, r = (status, j) => ({ ok: status < 400, status, json: async () => j });
      if (o.method !== "POST") return r(200, { status_code: "FINISHED", permalink: "https://ornek" });
      if (/media_publish/.test(url)) return r(200, { id: "yayin" });
      posts.push(q);
      return /kapali/.test(q.user_tags ?? "") ? r(400, { error: { code: 110, message: "Invalid user" } }) : r(200, { id: String(posts.length) });
    };
    try {
      const res = await pub.publish(["https://a/1.jpg", "https://a/2.jpg"], "metin", { tags: [["yaris", "kapali"], ["fotografci"]] });
      const kabul = posts.filter((p) => !/kapali/.test(p.user_tags ?? "")).map((p) => (p.user_tags ? JSON.parse(p.user_tags).map((x) => x.username).join() : "-"));
      if (res.id !== "yayin" || kabul.join("|") !== "yaris|fotografci|-") throw new Error(`${res.id} ${kabul.join("|")}`);
      posts.length = 0;
      if ((await pub.publish(["https://a/1.jpg"], "metin", { tags: [["kapali"]] })).id !== "yayin" || posts.at(-1).user_tags) throw new Error("tek görselde etiketsiz deneme yok");
      posts.length = 0; await pub.publishStory("https://a/s.jpg", ["yaris"]);
      if (!/"username":"yaris"/.test(posts[0].user_tags) || posts[0].media_type !== "STORIES") throw new Error("hikaye etiketi");
    } finally { globalThis.fetch = f0; console.warn = w0; for (const [i, k] of ["IG_USER_ID", "IG_ACCESS_TOKEN"].entries()) if (env[i] === undefined) delete process.env[k]; else process.env[k] = env[i]; }
  });

  // 24e) Yayın sonrası kontrol (kullanıcı isteği 2026-12-28)
  await check("audit.mjs yayın sonrası kontrol", async () => {
    const a = mods.get("audit.mjs"), pub = mods.get("publish.mjs"), { POSTING } = await import("../src/config.mjs");
    const now = Date.parse("2026-12-28T12:00:00Z"), at = (dk) => new Date(now - dk * 6e4).toISOString(), P = (id, dk, x = {}) => ({ id, media: "1", audit: {}, at: at(dk), ...x });
    const due = a.auditDue([P("eski", 49 * 60), P("ilk", 300), P("yeni", 10), P("bitti", 60, { audited: "dogru" }), P("silinen", 60, { deleted: at(5) }), P("metinsiz", 60, { audit: undefined }), P("son", 40), P("orta", 90)], now).map((p) => p.id).join();
    if (due !== "son,orta") throw new Error(`sıra: ${due}`);
    if (POSTING.postAudit !== true || POSTING.auditDelete !== false) throw new Error("kontrol açık, kendiliğinden silme kapalı olmalı");
    const m = a.auditPrompt({ slides: [], caption: "Kayıt <b>bilgisi</b> yok", srcUrls: ["https://ornek.com/a", "javascript:1"], eventName: "X Challenge", at: at(60) }, "Kayıt durumu (bugün): AÇIK", now);
    for (const s of ["28 Aralık 2026 14:00", "28 Aralık 2026 15:00", "AÇIK", "https://ornek.com/a"]) if (!m.includes(s)) throw new Error(`metinde yok: ${s}\n${m.slice(0, 300)}`);
    if (/<b>|javascript:/.test(m)) throw new Error("güvensiz metin temizlenmedi");
    if (!/iki kontrol de/.test(a.auditAlert({ title: "T" }, [{ what: "x", why: "y" }], true)) || !/olabilir/.test(a.auditAlert({ title: "T" }, [], false))) throw new Error("bildirim metni");
    const f0 = globalThis.fetch, t0 = process.env.IG_ACCESS_TOKEN, u0 = process.env.IG_USER_ID; process.env.IG_ACCESS_TOKEN = "EAAtest"; process.env.IG_USER_ID = "1";
    try {
      const yok = { error: { code: 100, error_subcode: 33, message: "Object does not exist" } };
      const say = async (status, j, liste = ["777"]) => { globalThis.fetch = async (u) => (/\/1\/media/.test(u) ? { ok: Boolean(liste), status: liste ? 200 : 400, json: async () => (liste ? { data: liste.map((id) => ({ id })) } : yok) } : { ok: status < 400, status, json: async () => j }); return pub.mediaGone("123456"); };
      const r = [await say(200, { id: "123456" }), await say(400, yok), await say(500, { error: { code: 1 } }), await say(400, { error: { code: 190, message: "token" } }), await say(400, yok, null), await say(400, yok, ["123456"]), await say(400, yok, [])];
      if (r.join() !== "false,true,false,false,false,false,false") throw new Error(`silinmiş gönderi: ${r}`);
    } finally { globalThis.fetch = f0; if (t0 === undefined) delete process.env.IG_ACCESS_TOKEN; else process.env.IG_ACCESS_TOKEN = t0; if (u0 === undefined) delete process.env.IG_USER_ID; else process.env.IG_USER_ID = u0; }
  });

  // 24f) API bütçesi: Claude Max kredisi 100 USD (kullanıcı kararı 2026-12-28); en yoğun ayda bile aşılmaz, hiçbir gün habersiz kalmaz
  await check("plan.mjs 30 günlük bütçe", async () => {
    const { dayLimit } = mods.get("plan.mjs"), { POSTING } = await import("../src/config.mjs");
    const gun = (i) => new Date(Date.UTC(2027, 0, 1) + i * 864e5).toISOString().slice(0, 10);
    if (POSTING.monthlyUsd > 90) throw new Error(`tavan ${POSTING.monthlyUsd}`);
    // Farklı geçmişler ve harcama biçimleri: hep sınıra kadar, dalgalı, önce sakin sonra yoğun
    const bicim = { hep: () => 1, dalgali: (i) => (i % 3 ? 1 : 0.2), sonradan: (i) => (i < 40 ? 0.3 : 1) };
    for (const bas of [0, 1.6, 2]) for (const [ad, oran] of Object.entries(bicim)) {
      const h = {}, d = {}; let enAz = Infinity, enCok = 0;
      for (let i = -40; i < 150; i++) {
        const l = i < 0 ? bas : dayLimit(d, gun(i)).limit;
        h[i] = i < 0 ? bas : l * oran(i); d[gun(i)] = { usd: h[i] };
        if (i >= 0) { enAz = Math.min(enAz, l); let s = 0; for (let k = i - 29; k <= i; k++) s += h[k]; enCok = Math.max(enCok, s); }
      }
      if (enCok > 90.001 || enAz < 1.999) throw new Error(`geçmiş ${bas}, ${ad}: 30 günde en çok ${enCok.toFixed(1)}, günlük sınır en az ${enAz.toFixed(2)}`);
      if (process.env.BUTCE_YAZ) console.log("bütçe: geçmiş", bas, ad, "30 günde en çok", enCok.toFixed(1), "günlük sınır en az", enAz.toFixed(2));
    }
    // Video harcaması sayılır; 30 günden eski ve bozuk kayıt sayılmaz; botun bugünkü harcaması left'ten düşülmez
    const u = dayLimit({ "2027-01-31": { usd: 1 }, "2027-01-03": { usd: 2 }, "2027-01-02": { usd: 5 }, "2027-02-01": { usd: 9 }, "2027-01-20": {} }, "2027-02-01", [{ day: "2027-01-10", usd: 0.5 }, { day: "2027-02-01", usd: 0.25 }, null]);
    if (u.left !== 86.25 || u.used !== 3.75 || u.limit !== POSTING.dailyUsd) throw new Error(`son 30 gün: ${JSON.stringify(u)}`);
    if (dayLimit({ "2027-01-31": { usd: 95 } }, "2027-02-01").limit !== 0 || dayLimit(undefined, "2027-02-01", undefined).limit !== POSTING.dailyUsd) throw new Error("sınır uçları");
  });

  // 24g) DM'den gelen Instagram bağlantısı: 28 Aralık'ta @black.sea.games profili okunamadı, kaynağı da "Black Instagram" yazıldığı için haber elendi
  await check("ig-watch.mjs DM profil bağlantısı, noktalı kaynak adı", async () => {
    const { igLink, profilePosts } = mods.get("ig-watch.mjs"), { guardPost } = mods.get("guard.mjs");
    for (const [url, want] of [["https://www.instagram.com/black.sea.games?lqvp=YXZz", { handle: "black.sea.games" }], ["https://instagram.com/hyroxworld/", { handle: "hyroxworld" }], ["https://www.instagram.com/hyroxworld/reels/", { handle: "hyroxworld" }],
      ["https://www.instagram.com/p/DhdXTi8OkVS/?igsh=1", { code: "DhdXTi8OkVS" }], ["https://www.instagram.com/black.sea.games/p/DhffnMRCJbs/", { code: "DhffnMRCJbs" }], ["https://www.instagram.com/reel/DhhkYcLyTz3/", { code: "DhhkYcLyTz3" }], ["https://www.instagram.com/reels/DhhkYcLyTz3/", { code: "DhhkYcLyTz3" }],
      ["https://www.instagram.com/reels/audio/123456/", {}], ["https://www.instagram.com/explore/", {}], ["https://www.instagram.com/share/reel/BA12345678/", {}], ["https://www.instagram.com/hyroxworld/reels/audio/123456/", {}], ["https://www.instagram.com/stories/hyroxworld/123/", {}], ["https://www.instagram.com/", {}], ["https://instagram.com.kotu.site/hyroxworld", {}], ["http://instagram.com/hyroxworld", {}], ["bozuk", {}]])
      if (JSON.stringify(igLink(url)) !== JSON.stringify(want)) throw new Error(`${url}: ${JSON.stringify(igLink(url))}`);
    const now = Date.parse("2026-12-29T12:00:00Z"), g = (code, gun, caption, x = {}) => ({ id: code, permalink: `https://www.instagram.com/p/${code}/`, timestamp: new Date(now - gun * 864e5).toISOString(), caption, media_type: "IMAGE", media_url: `https://x.cdninstagram.com/${code}.jpg`, ...x });
    const uzun = "Yeni sezon için hazırlıklarımız sürüyor, hepinizi aramızda görmek isteriz.", media = [g("AAAAA1", 1, uzun), g("AAAAA2", 2, "Daha sonra açıklanacak."), g("AAAAA3", 3, "Black Sea Challenge 1 Şubat 2027'de başlıyor, kayıtlar açıldı."), g("AAAAA4", 4, "Black Sea Challenge 1 Şubat 2027'de başlıyor, kayıtlar açıldı."), g("AAAAA5", 45, "Eski yarış 5 Kasım 2026'da yapıldı, sonuçlar açıklandı."), g("AAAAA6", 5, undefined)];
    const f0 = globalThis.fetch, env = [process.env.IG_USER_ID, process.env.IG_DISCOVERY_TOKEN]; process.env.IG_USER_ID = "1"; process.env.IG_DISCOVERY_TOKEN = "EAAtest";
    try {
      let cevap = { business_discovery: { media: { data: media } } }, n = 0; globalThis.fetch = async () => { n++; return { ok: true, json: async () => cevap }; };
      const p = await profilePosts("black.sea.games", now);
      if (p.map((x) => x.code).join() !== "AAAAA3,AAAAA1" || p[0].images.length !== 1) throw new Error(`gönderiler: ${JSON.stringify(p)}`);
      cevap = { error: { code: 110, message: "kişisel hesap" } }; if ((await profilePosts("kisisel", now)).length) throw new Error("okunamayan hesap");
      n = 0; if ((await profilePosts("x){id}", now)).length || n) throw new Error("geçersiz ad sorguya gitti");
    } finally { globalThis.fetch = f0; for (const [i, k] of ["IG_USER_ID", "IG_DISCOVERY_TOKEN"].entries()) if (env[i] === undefined) delete process.env[k]; else process.env[k] = env[i]; }
    const kaynak = (sourceName) => { const r = guardPost({ slides: [{ type: "cover", title: "Yarış kayıtları açıldı" }, { type: "text", title: "Ne zaman?", body: "Yarış 5 Eylül 2027'de." }], caption: "Yarış kayıtları açıldı. Yarış 5 Eylül 2027'de.", hashtags: [] }, { sourceName, now: new Date(now) }); return r.ok ? r.post.caption.match(/Kaynak: ([^\n]*)/)?.[1] : r.reason; };
    for (const [ad, want] of [["@black.sea.games Instagram", "Black Sea Games Instagram"], ["@xchallenge.tr Instagram", "Xchallenge Instagram"], ["@hyroxworld Instagram", "hyroxworld Instagram"], ["Vietnam.vn", "Vietnam"], ["@circle21.app", "Circle21"]])
      if (kaynak(ad) !== want) throw new Error(`${ad}: ${kaynak(ad)}`);
  });

  // 24h) DM'de 2 ayrı bağlantı 2 ayrı haberdir (31 Aralık: Oslo Throwdown, Level 2 gönderisinin içinde kayboldu)
  await check("dm.mjs splitTips, dmTips, dmCategory", async () => {
    const { splitTips, dmTips, dmCategory } = mods.get("dm.mjs"), A = "https://www.instagram.com/p/AAAAA1/?x=1", B = "https://www.instagram.com/p/BBBBB2/", H = "https://haber.example.com/yazi";
    const bol = (...t) => splitTips(t.map((text, i) => ({ id: `m${i + 1}`, text }))).map((g) => `${g.ids.join("+")}:${g.parts.join(" ").replaceAll(A, "A").replaceAll(B, "B").replaceAll(H, "H").replace(/\s+/g, " ")}`).join(" | ");
    for (const [t, want] of [[[A], "m1:A"], [[`${A}\n${B}`], "m1#1:A | m1#2:B"], [[A, B], "m1:A | m2:B"], [[A, "186 kg clean & jerk"], "m1+m2:A 186 kg clean & jerk"], [["şuna bak", A, B, "bunun tarihi önemli"], "m1+m2:şuna bak A | m3+m4:B bunun tarihi önemli"],
      [[`Yeni rekor kırıldı, haberi de burada ${A} ${H}`], "m1:Yeni rekor kırıldı, haberi de burada A H"], [[`Bu ikisini de paylaşalım ${A} ${B}`], "m1#1:Bu ikisini de paylaşalım A | m1#2:Bu ikisini de paylaşalım B"], [[`${A} ${A}`], `m1:A A`], [["yalnızca yazı", "devamı"], "m1+m2:yalnızca yazı devamı"], [[], ""]])
      if (bol(...t) !== want) throw new Error(`${JSON.stringify(t)} -> ${bol(...t)}`);
    const f0 = globalThis.fetch, env = Object.fromEntries(["IG_DISCOVERY_TOKEN", "DM_TRUSTED_IDS"].map((k) => [k, process.env[k]])); process.env.IG_DISCOVERY_TOKEN = "EAAtest"; process.env.DM_TRUSTED_IDS = "123456";
    try {
      const at = new Date(Date.now() - 36e5).toISOString(); globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: [{ messages: { data: [{ id: "x", message: `${A}\n${B}`, from: { id: "123456" }, created_time: at }] } }] }) });
      const ids = async (...seen) => (await dmTips(new Set(seen))).tips.map((t) => `${t.ids.join("+")}=${t.links.length}`).join();
      const got = [await ids(), await ids("x#1"), await ids("x#1", "x#2"), await ids("x")].join(" | "); if (got !== "x#1=1,x#2=1 | x#2=1 |  | ") throw new Error(got);
      const sonra = splitTips([{ id: "x", text: `${A}\n${B}` }, { id: "y", text: "yeni ve ayrı bir haber" }], new Set(["x#1", "x#2"])); if (sonra.length !== 1 || sonra[0].ids.join() !== "y") throw new Error(JSON.stringify(sonra));
    } finally { globalThis.fetch = f0; for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    for (const [own, post, want] of [[A, "CrossFit Level 2 Certificate Course, kayıtlar açıldı", "crossfit"], [A, "Berlin Marathon registration is open", "kosu"], ["HYROX Ankara tarihleri", "CrossFit", "hyrox"], [`Gloria Ironman kayıtları açıldı ${A}`, "10k run", "yaris"], ["https://www.instagram.com/p/5K-abcd1/", "CrossFit", "crossfit"], [A, "Rowing regatta", "yaris"], [A, "", "yaris"]])
      if (dmCategory(own, post) !== want) throw new Error(`${post}: ${dmCategory(own, post)}`);
  });

  // 24i) Fotoğraf yalnızca etkinliğin kendisinden: salonun başka paylaşımı elenir, yarışın kendi hesabında eski gönderilere de bakılır (31 Aralık)
  await check("event-photos.mjs igPhotoCands, captionFits, eski gönderiler", async () => {
    const { igPhotoCands, captionFits, eventPhotos } = mods.get("event-photos.mjs"), now = Date.now();
    const L2 = "CrossFit Hybrid Level 2 Certificate Course";
    for (const [ev, metin, want] of [[L2, "Better #stronger Together… Bizimle olduğunuz için teşekkür ederiz", false], [L2, "Take it to the next level with our coaches", false], [L2, "hybrid training günü", false], [L2, "CrossFit Level 1 kursu bu hafta sonu", false], [L2, "CrossFit Level 2 sertifika kursu, 13 Şubat", true], [L2, "L2 course weekend", true], [L2, "Level 1 ve Level 2 kursları", true],
      ["CrossFit Level 2 İstanbul", "İstanbul'da yılbaşı antrenmanı", false], ["CrossFit Level 2 İstanbul", "Level 2 kursu İstanbul", true], ["Gothenburg Throwdown 2027", "Thank you Gothenburg Throwdown!", true], ["Gothenburg Throwdown 2027", "Oslo weekend", false]])
      if (captionFits(ev, metin) !== want) throw new Error(`${ev} ~ ${metin}`);
    const g = (gun, caption, n = 1) => ({ timestamp: new Date(now - gun * 864e5).toISOString(), caption, ...(n === 1 ? { media_type: "IMAGE", media_url: `https://x.cdninstagram.com/${gun}.jpg` } : { media_type: "CAROUSEL_ALBUM", children: { data: Array.from({ length: n }, (_, i) => ({ media_type: "IMAGE", media_url: `https://x.cdninstagram.com/${gun}-${i}.jpg` })) } }) });
    const al = (m, o) => igPhotoCands(m, { now, ...o }).map((c) => `${c.url.match(/([\d-]+)\.jpg/)[1]}${c.own ? "*" : ""}${c.by.join("")}`).join();
    const salon = al([g(3, "Christmas Challenge, teşekkürler", 2), g(1, "Level 2 kursu 13 Şubat'ta")], { username: "crossfit34", eventName: L2, ownAccount: "crossfit34" }); if (salon !== "1") throw new Error(`salon: ${salon}`);
    const sehir = al([g(3, "Christmas Challenge", 2)], { username: "crossfitistanbul", eventName: "CrossFit Level 2 Kursu İstanbul", ownAccount: "crossfitistanbul" }); if (sehir) throw new Error(`şehir adlı salon: ${sehir}`);
    const oslo = [g(1, "Registration opens January 15th"), g(80, "Day 2", 4), g(82, "Day 1 📸 @krohnmedia"), g(420, "2025", 3)], o = { username: "oslo.throwdown", eventName: "Oslo Throwdown 2027" };
    const yeni = al(oslo, o), eski = al(oslo, { ...o, days: 400, deep: true }); if (yeni !== "1,80-0,80-1,80-2,80-3,82@krohnmedia" || eski !== "82@krohnmedia,80-0,80-1,1") throw new Error(`oslo: ${yeni} / ${eski}`);
    // Uçtan uca: yeni gönderiler afiş, temiz kare 2. sayfada
    const f0 = globalThis.fetch, env = Object.fromEntries(["IG_USER_ID", "IG_DISCOVERY_TOKEN"].map((k) => [k, process.env[k]])), sorgu = []; process.env.IG_USER_ID = "1"; process.env.IG_DISCOVERY_TOKEN = "EAAtest";
    try {
      globalThis.fetch = async (u) => { const q = decodeURIComponent(String(u)); sorgu.push(q.match(/media\.limit\(\d+\)(?:\.after\(\w+\))?/)?.[0]); return { ok: true, json: async () => ({ business_discovery: { media: { data: /after/.test(q) ? [g(500, "eski")] : [g(130, "afiş")], paging: { cursors: { after: "ABCD" } } } } }) }; };
      const r = await eventPhotos({ pages: [], instagram: "oslo.throwdown", topic: "Oslo", n: 3, eventName: "Oslo Throwdown 2027" });
      if (r.length || sorgu.filter(Boolean).join() !== "media.limit(15),media.limit(50).after(ABCD)") throw new Error(`sorgular: ${sorgu.join()} / ${r.length}`);
    } finally { globalThis.fetch = f0; for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  // 25) Aynı haberin kopyaları: temel kaynağın işareti ve tam metni kalır (collect.mjs)
  await check("collect.mjs uniqueNews", async () => {
    const { uniqueNews } = mods.get("collect.mjs"), it = (id, x = {}) => ({ id, title: "2027 CrossFit Games dates", snippet: "", date: "2026-12-23", ...x });
    const r = uniqueNews([it("g"), it("ft", { feedText: "tam metin" }), it("c", { core: true }), it("b", { title: "Başka haber", date: "2026-12-24" })]);
    if (r.length !== 2 || r[0].id !== "b" || r[1].id !== "c" || r[1].feedText !== "tam metin") throw new Error(JSON.stringify(r));
  });

  // 26) Habersiz gün sırası: onaylı görsel olağan sıraya karışmaz, son günü geçince çıkmaz (ready-queue.mjs); tablo başlığı komşusuna taşmaz
  await check("ready-queue.mjs + tablo başlığı", async () => {
    const { readyDue, readyExpired } = mods.get("ready-queue.mjs"), { tableLayout } = mods.get("render.mjs");
    const now = "2027-01-05T20:40", a = { publishAt: "2027-01-05T10:00" }, q = { ...a, quiet: true, until: "2027-01-05" };
    if (!readyDue(a, now) || readyDue(a, now, true) || readyDue(q, now) || !readyDue(q, now, true) || readyDue({ ...q, publishAt: "2027-01-06T10:00" }, now, true) || readyDue({ quiet: true }, now, true)) throw new Error("readyDue");
    if (readyExpired(q, "2027-01-05") || !readyExpired(q, "2027-01-06") || readyExpired(a, "2030-01-01")) throw new Error("readyExpired");
    // Düzeltilmiş gönderi: eskisi yalnızca kayıtlı ve yeni ise silinir, silinemezse yenisi bekler, ikinci denemede yeniden silinmez
    {
      const { removeReplaced } = mods.get("ready-queue.mjs"), t0 = Date.parse("2026-12-31T16:00:00Z");
      const P = () => [{ media: "18093538436301613", at: "2026-12-31T14:44:38Z", audit: {}, tagged: ["crossfit34"] }, { media: "18000000000000001", at: "2026-12-01T10:00:00Z" }];
      const run = async (posts, id, isGone, ok) => { let n = 0; const r = await removeReplaced(posts, id, { gone: async () => isGone, del: async () => (n++, ok ? { ok: true } : { ok: false, error: "izin yok" }), now: t0 }); return `${r.state}/${n}`; };
      const p1 = P(), p2 = P();
      const got = [await run(p1, "18093538436301613", false, true), await run(p1, "18093538436301613", false, true), await run(p2, "18093538436301613", false, false), await run(P(), "18093538436301613", true, false),
        await run(P(), "18000000000000001", false, true), await run(P(), "18999999999999999", false, true), await run(P(), "abc", false, true), await run(P(), undefined, false, true)].join(" ");
      if (got !== "silindi/1 yok/0 kaldi/1 silindi/0 kaldi/0 kaldi/0 kaldi/0 yok/0") throw new Error(`removeReplaced: ${got}`);
      if (p1[0].media !== null || p1[0].tagged || !p1[0].deleted || p1[0].removed !== "18093538436301613" || p2[0].media === null || p2[0].deleted) throw new Error("removeReplaced kaydı");
    }
    const { widths } = tableLayout({ title: "3 hafta, 3 antrenman", columns: ["Antrenman", "Açılış", "Kapanış"], rows: [["27.1", "17 Şubat Çarşamba 23.00", "23 Şubat Salı 04.00"], ["27.2", "24 Şubat Çarşamba 23.00", "2 Mart Salı 04.00"]] });
    if (widths[0] < 150) throw new Error(`"ANTRENMAN" başlığı ${widths[0]} piksele sığmaz`);
  });

  // 27) Yayın kapısı: denetçi bir maddeyi reddeder, atlar ya da yanıt vermezse post yayınlanmaz (verify.mjs)
  await check("verify.mjs verifyGate", async () => {
    const { verifyGate, CHECK_ITEMS } = mods.get("verify.mjs"), all = CHECK_ITEMS.map(([item]) => ({ item, pass: true, evidenceUrl: "", note: "" }));
    const run = (checks) => { aiAnswer = typeof checks === "function" ? checks : () => sse({ sourceAccessible: true, secondSource: "", checks }); return verifyGate({ slides: [{ type: "cover", title: "HYROX" }], caption: "x" }, { sourceUrls: [], photos: [], sourceName: "HYROX", sourceTexts: [{ label: "Kaynak metni", url: "", text: "a".repeat(400) }] }); };
    if (!(await run(all)).ok) throw new Error("hepsi geçen post reddedildi");
    for (const [ad, c] of [["ret", all.map((x) => (x.item === "tarih" ? { ...x, pass: false, note: "yanlış" } : x))], ["eksik madde", all.filter((x) => x.item !== "sayilar")], ["istek hatası", () => new Response('{"type":"error","error":{"type":"invalid_request_error","message":"x"}}', { status: 400, headers: { "content-type": "application/json" } })]])
      if ((await run(c)).ok) throw new Error(`${ad}: kapı geçirdi`);
  });

  // 30) Görsel denetiminde kesinti: botta haber sonraki çalışmaya kalır, haftalık bültende yalnızca o kare atlanır (event-photos.mjs)
  await check("event-photos.mjs screenPhotos kesintisi", async () => {
    const { screenPhotos } = mods.get("event-photos.mjs"), sharp = (await import("sharp")).default, argv = process.argv[1], warn = console.warn;
    const buf = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#456" } }).jpeg().toBuffer();
    aiAnswer = () => new Response('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', { status: 529, headers: { "content-type": "application/json", "retry-after-ms": "1" } });
    const run = async (file, ...arg) => { process.argv[1] = file; process.argv.push(...arg); console.warn = () => {}; try { return (await screenPhotos([{ buf }], "HYROX", "event")).length; } catch { return "hata"; } finally { process.argv[1] = argv; process.argv.length -= arg.length; console.warn = warn; } };
    const got = [await run("src/run.mjs"), await run("reels/weekly.mjs"), await run("reels/weekly.mjs", "--short")].join();
    if (got !== "hata,0,hata") throw new Error(got);
    // Aynı görselin tekrarı fotoğrafta elenir; videonun birbirine benzeyen ardışık karelerinde elenmez
    aiAnswer = () => Response.json({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: JSON.stringify({ items: [{ n: 1, ok: true, ayni: 0 }, { n: 2, ok: true, ayni: 1 }, { n: 3, ok: false, ayni: 0 }] }) }] });
    const kare = async (o) => (await screenPhotos(["a", "b", "c"].map((id) => ({ id, buf })), "HYROX", "event", o)).map((x) => x.id).join("");
    const kareler = [await kare(), await kare({ frames: true })].join(); if (kareler !== "a,ab") throw new Error(`ardışık kareler: ${kareler}`);
  });

  // 28) Geri sayım: yalnızca kesinleşmiş yarış, gün sayısı yarışın yerel gününe göre (countdown.mjs)
  await check("countdown.mjs countdownsDue", async () => {
    const day = (n) => new Date(Date.now() + 3 * 36e5 + n * 864e5).toISOString().slice(0, 10), it = (name, n, x = {}) => ({ name, status: "confirmed", city: "İstanbul", startDate: day(n), ...x });
    const items = [it("HYROX Istanbul", 7), it("HYROX İzmir", 7, { status: "expected" }), it("HYROX Antalya", 8), it("HYROX Ankara Spectator", 7), it("Athens Throwdown 2027 — Online Qualifier", 14), it("Belgrade Games Qualifiers", 7), it("HYROX ANKARA SEYİRCİ BİLETİ", 7), it("Athens Throwdown", 14), it("BATTLE OF ANATOLIA — KAYIT AÇILIŞI", 3)], read = fs.readFileSync;
    fs.readFileSync = (p, ...a) => (/calendar\.json$/.test(String(p?.href ?? p)) ? JSON.stringify({ items }) : read(p, ...a));
    const cd = await mods.get("countdown.mjs").countdownsDue().finally(() => { fs.readFileSync = read; });
    const got = cd.map((c) => `${c.title} ${c.kicker} ${c.number}`).join("; ");
    // Süresi en az kalan önce (kayıt kapanışı dahil); aynı gün başlayan iki kayıttan aşaması yazılı olan önce
    if (got !== "BATTLE OF ANATOLIA Kayıtların açılmasına 3; Eurasia Throwdown Kayıtların kapanmasına 3; HYROX Istanbul Yarışa 7; Belgrade Games Qualifiers Online elemeye 7; Athens Throwdown 2027 Online elemeye 14; Athens Throwdown Yarışa 14; Eurasia Throwdown Yarışa 14") throw new Error(got);
  });

  // 29) Takvim senkronu yerel gün çevrimini ve eksik liste korumasını kullanıyor
  await check("sync-calendar.mjs yerel gün", async () => {
    const sync = fs.readFileSync(path.join(SRC_DIR, "..", "cal", "scripts", "sync-calendar.mjs"), "utf8");
    for (const x of ["= localRange(ev.startDate, ev.endDate)", "start = dayIn(e.date_from, zone)", "ahead(got) >= had / 2"]) if (!sync.includes(x)) throw new Error(`senkron: ${x}`);
  });

  // 17) Kitle kuralı: ücretli yazımdan önce kaynak metnine uygulanan hali (audience.mjs)
  await check("audience.mjs offAudienceSource + isMajorRun", async () => {
    const { offAudienceSource, isMajorRun } = mods.get("audience.mjs");
    const long = " The runners completed the local course in heavy rain and the organisers thanked every volunteer.".repeat(5);
    const cases = [
      [{ kind: "haber", category: "kosu", score: 7 }, `County half marathon draws record crowd.${long}`, true],
      [{ kind: "haber", category: "kosu", score: 7 }, `County half marathon won by Turkish runner Aras Kaya.${long}`, false],
      [{ kind: "haber", category: "kosu", score: 7 }, `BMW Berlin-Marathon 2027 registration opens.${long}`, false],
      [{ kind: "haber", category: "kosu", score: 7 }, "Kısa özet", false],
      [{ kind: "haber", category: "crossfit", score: 7 }, `Local throwdown results.${long}`, false],
      [{ kind: "hikaye", category: "crossfit", score: 9 }, `He lost his leg and still trains.${long}`, true],
      [{ kind: "haber", category: "su", score: 7 }, `Istanbul Bosphorus swim opens entries.${long}`, false],
      [{ kind: "haber", category: "kosu", score: 9 }, `New world record in the mile.${long}`, false],
      ...["14. İznik Ultra kayıtları açıldı", "Edirne'de yarı maraton", "İda Ultra heyecanı", "Rize'de dağ koşusu", "SAKARYA GRAN FONDO", "TCS NYC Marathon dates", "World Marathon Majors 2027 list"].map((t) => [{ kind: "haber", category: "kosu", score: 7 }, `${t}.${long}`, false]),
      ...["Side street race, koşuya karşı", "Batman charity run", "Paris yarı maratonu tarihi"].map((t) => [{ kind: "haber", category: "kosu", score: 7 }, `${t}.${long}`, true]),
    ];
    for (const [pick, text, want] of cases) if (!!offAudienceSource(pick, [{ title: text.slice(0, 60), text }]) !== want) throw new Error(`${pick.kind}/${pick.category}: ${text.slice(0, 50)} != ${want}`);
    const { offAudience } = mods.get("audience.mjs");
    if (!offAudience({ caption: "Kayıtlar açıldı.", slides: [{ title: "Paris yarı maratonu" }], country: "Fransa" }, { kind: "haber", category: "kosu", score: 7 })) throw new Error("yabancı küçük koşu kitle süzgecinden geçti");
    const major = [["BMW Berlin-Marathon", true], ["New York City Marathon", true], ["Londra Maratonu'nda", true], ["2027 London Marathon", true], ["Yarı maraton dünya rekoru kırıldı", true], ["Worcester City Marathon", false], ["İzmir Yarı Maratonu", false], ["TCS NYC Marathon 2027", true], ["Abbott World Marathon Majors", true]];
    for (const [t, want] of major) if (isMajorRun(t) !== want) throw new Error(`isMajorRun ${t} != ${want}`);
  });

  // 21) Yapay zeka kesintisi haberi düşürmez, istek hatası ve kredi hatası kesinti sayılmaz
  await check("plan.mjs isAiOutage", async () => {
    const { isAiOutage, BudgetError } = mods.get("plan.mjs"), { default: A } = await import("@anthropic-ai/sdk");
    const err = (status, type, message) => A.APIError.generate(status, { type: "error", error: { type, message } }, undefined, new Headers());
    for (const x of [new Error("Gemini yanıt vermedi: 503"), err(529, "overloaded_error", "Overloaded"), err(500, "api_error", "x"), err(429, "rate_limit_error", "x"), new A.APIConnectionError({ message: "Connection error." }), new A.APIConnectionTimeoutError(), new A.AnthropicError("terminated"), new A.AnthropicError("request ended without sending any chunks")]) if (!isAiOutage(x)) throw new Error(`kesinti sayılmadı: ${x.message}`);
    for (const x of [err(400, "invalid_request_error", "bad"), err(401, "authentication_error", "x"), err(400, "invalid_request_error", "Your credit balance is too low"), err(429, "rate_limit_error", "You have reached your usage limit"), new Error("x"), new BudgetError("x"), new A.AnthropicError("Could not resolve authentication method")]) if (isAiOutage(x)) throw new Error(`kesinti sayıldı: ${x.message}`);
    // Kaynağın yayımlandığı gün: ABD'de hala önceki günse o da yazılır; saati bilinmeyen tarihte yazılmaz
    const { pubDay } = mods.get("plan.mjs"), gece = pubDay("2026-12-23T22:30:00Z");
    if (!/^24 Aralık 2026.*ABD'de 23 Aralık 2026/.test(gece) || /ABD/.test(pubDay("2026-12-23")) || pubDay("") || pubDay("x")) throw new Error(`pubDay: ${gece}`);
    // Yayından sonra güncellenen sayfada "gelecek yıl" hangi güne göre bilinmez: iki gün de yazılır, göreli söz tarihe çevrilmez
    const { pageDay, dayText } = mods.get("plan.mjs"), eski = dayText(pageDay({ published: "2025-10-13T08:00:00Z", modified: "2026-12-16T08:00:00Z" })), yeni = dayText(pageDay({ published: "2026-12-20T08:00:00Z", modified: "2026-12-21T08:00:00Z" }));
    if (!/13 Ekim 2025.*16 Aralık 2026.*belli değil/.test(eski) || !/20 Aralık 2026.*bu güne göre/.test(yeni) || /21 Aralık/.test(yeni) || dayText(pageDay({ modified: "2026-12-21T08:00:00Z" })) || dayText(pageDay(null))) throw new Error(`dayText: ${eski} | ${yeni}`);
  });

  // 31) Yanıt başladıktan sonra akış içinde gelen hata da ücretlidir: harcamaya yazılmazsa günlük tavan delinir (plan.mjs)
  await check("plan.mjs yarım kalan yanıtın harcaması", async () => {
    const { claude, spend, isAiOutage } = mods.get("plan.mjs"), before = spend.usd, ev = (d) => `event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`;
    aiAnswer = () => new Response(ev({ type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20000, output_tokens: 1 } } }) + ev({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    const e = await claude({ system: "s", user: "u", model: "claude-opus-5-5", tool: { name: "x", description: "x", input_schema: { type: "object", properties: { a: { type: "string" } }, required: ["a"] } } }).catch((x) => x);
    if (!isAiOutage(e) || !(spend.usd - before > 0.01)) throw new Error(`${e?.message}: ${(spend.usd - before).toFixed(4)} USD sayıldı`);
  });

  // 18) Önemli haber takibi (news-watch.mjs)
  await check("news-watch.mjs önemli haber takibi", async () => {
    const n = mods.get("news-watch.mjs"), core = (title) => ({ id: title, title, core: true, url: "https://ornek.com/a" });
    const yes = ["2027 World Fitness Championship Headed to ESPN Wide World of Sports in Orlando", "2026 World Fitness Project Season Results", "2027 CrossFit Games Rulebook Released: Fixed Prize Purse, Pairs Division, and Key Dates",
      "How to Qualify for the 2027 Far East Throwdown: New 3-Stage Path for Individuals", "2027 CrossFit Games Tickets Go on Sale in January", "HYROX Targets Brisbane 2032 Through the Host City Route After IOC Snub", "Driscoll Defends Title as Eybergen Wins Women's Pro at HYROX Vancouver", "Bye, Buddy: Rich Froning Signals the End of the Mayhem Classic for 2027", "Mayhem Walks Away From 2027 Mayhem Classic Over FloElite Production Mandate"];
    const no = ["How to Train for Your First HYROX", "5 Fantastic Benefits of The Bus Driver Exercise", "HYROX Shoes on Sale: Best Deals", "Why I Quit CrossFit After My First Open", "Will HYROX Be an Olympic Sport?", "CrossFit Games Athlete Injured in Training", "Puma Named Official Footwear Partner of the 2027 HYROX Season Schedule"];
    for (const t of yes) if (!n.mustCover(core(t))) throw new Error(`önemli sayılmadı: ${t}`);
    for (const t of no) if (n.mustCover(core(t))) throw new Error(`önemli sayıldı: ${t}`);
    if (n.mustCover({ ...core(yes[0]), core: false })) throw new Error("temel kaynak olmayan haber önemli sayıldı");
    const ig = (text) => ({ id: "ig:1", title: `@hesap Instagram paylaşımı: ${text.split("\n")[0]}`, text, curated: true });
    for (const t of ["EURASIA THROWDOWN 2027 TARİHLERİ AÇIKLANDI\n15-17 Mayıs 2027", "ATHENS THROWDOWN 2027\nOnline Qualifier 11-25 January 2027\nRegistration is now open", "Kayıtlar 5 Ocak'ta açılıyor", "Final results\nSaturday, December 19"]) if (!n.mustCover(ig(t))) throw new Error(`organizatör duyurusu önemli sayılmadı: ${t}`);
    for (const t of ["3 days to go, are you ready?", "Registration is open, link in bio", "Harika bir gündü, 19 Aralık'tan kareler", "Podium moments from the 2026 season"]) if (n.mustCover(ig(t))) throw new Error(`organizatör paylaşımı önemli sayıldı: ${t}`);
    for (const [t, want] of [["Tragedy Strikes HYROX Event as Coach Dies", true], ["Maratonda kazada hayatını kaybetti", true], ["Antrenör Vize Semineri duyurusu", true], ["ANTRENÖR VİZE SEMİNERİ DUYURUSU", true], ["SPORCU HAYATINI KAYBETTİ", true], ["Ravera üst üste 5. kez kazandı", false], ["CrossFit Games'te kazanan isimler", false], ["Deadline approaching for entries", false]]) if (!!n.junkReason({ title: t }) !== want) throw new Error(`junkReason ${t} != ${want}`);
    const now = Date.parse("2026-12-23T09:00:00Z"), items = [{ ...core(yes[0]), must: "x" }, { ...core(yes[3]), must: "x" }, core(no[0])], watch = {};
    for (let k = 0; k < 2; k++) { n.trackMust(watch, items, now + k * 36e5); if (n.overduePicks(watch, items, []).length) throw new Error("3 turdan önce öne alındı"); }
    n.trackMust(watch, items, now + 2 * 36e5);
    const late = n.overduePicks(watch, items, []);
    if (late.length !== 1 || late[0].kind !== "duyuru" || late[0].category !== "crossfit" || late[0].score !== 7) throw new Error(`overduePicks: ${JSON.stringify(late)}`);
    if (n.overduePicks(watch, items, [], { isDup: () => true }).length) throw new Error("tekrar öne alındı");
    if (n.overduePicks(watch, items, []).length) throw new Error("sonuçlanan haber yeniden öne alındı");
    if (n.missedMust(watch, now + 3 * 36e5).length !== 0) throw new Error("tekrar olan haber kaçan sayıldı");
    n.markMust(watch, [items[0].id], "elendi", "kaynak: açılamadı", now + 2 * 36e5);
    if (n.missedMust(watch, now + 3 * 36e5)[0]?.why !== "kaynak: açılamadı" || n.missedMust(watch, now + 27 * 36e5).length) throw new Error("kaçan haber gerekçesi");
    const picks = [{ ids: [items[0].id], score: 6 }, { ids: [items[1].id], score: 4 }, { ids: [items[2].id], score: 6 }];
    n.raiseMust(picks, items, 7);
    if (picks.map((p) => p.score).join() !== "7,4,6") throw new Error(`raiseMust: ${picks.map((p) => p.score)}`);
    n.trackMust(watch, [], now + 11 * 864e5);
    if (Object.keys(watch).length) throw new Error("eski kayıt silinmedi");
    // Seçim yapılmayan çalışma tur sayılmaz, gerekçesi özete yazılır; haber sıraya girince gerekçe silinir
    const w2 = {};
    for (let k = 0; k < 4; k++) n.trackMust(w2, items, now + k * 36e5, { count: false, why: "günlük bütçe doluydu, sıra gelmedi" });
    if (n.overduePicks(w2, items, []).length || n.missedMust(w2, now + 4 * 36e5)[0]?.why !== "günlük bütçe doluydu, sıra gelmedi") throw new Error("seçimsiz çalışma sayıldı ya da gerekçe yok");
    n.trackMust(w2, items, now + 4 * 36e5);
    if (w2[items[0].id].n !== 1 || w2[items[0].id].why) throw new Error(`sıraya giren haber: ${JSON.stringify(w2[items[0].id])}`);
    // Gönderi haberden sonra çıktıysa tekrardır; haber daha yeniyse benzerlik yalnızca "belki": öne alınmaz, silinmez, özette görünür
    const post = { media: "1", at: "2026-12-05T10:00:00Z", title: "HYROX London doubles results" }, cov = (hour, title = post.title, ev = null) => n.coveredBy({ title, date: `2026-12-05T${hour}:00:00Z` }, [post], { ev, sim: (a, b) => Number(a === b) }, Date.parse("2026-12-06T10:00:00Z"));
    if (cov("08") !== true || cov("12") !== "belki" || cov("12", "x") !== false || cov("08", "x", post) !== true || cov("12", "x", post) !== "belki") throw new Error("coveredBy");
    const w3 = {}; for (let k = 0; k < 3; k++) n.trackMust(w3, items, now + k * 36e5);
    if (n.overduePicks(w3, items, [], { isDup: () => "belki" }).length || w3[items[0].id].st || !w3[items[0].id].why) throw new Error("benzer başlıklı haber öne alındı ya da silindi");
    // Benzer gönderimiz ön elemeye ve yazara gösterilir: aynı haber ikinci siteden yeniden yazılmaz, yeni gelişme kaybolmaz
    const { precheckPost, writePost } = mods.get("plan.mjs"), eskiler = [{ ...post, day: "2026-12-05", headline: "HYROX Londra'da çiftler belli oldu", audit: { caption: "Çiftlerde Jacquelot kazandı.\n\nKaynak: X" } }, { ...post, title: "x", at: "2026-11-01T10:00:00Z" }, { ...post, title: "y" }], at = Date.parse("2026-12-06T10:00:00Z");
    const near = n.nearPosts([{ title: post.title }], eskiler, { sim: (a, b) => (a === b ? 0.67 : 0) }, at);
    if (near.length !== 1 || n.nearPosts([{ title: "z" }], eskiler, { sim: () => 0.4 }, at).length || n.nearPosts([{ title: "z" }], eskiler, { sim: () => 0, same: (p) => p.title === "y" }, at)[0]?.title !== "y") throw new Error("nearPosts");
    // Son kayıt alarmı hatırlatmadır: 5 gün önceki gönderi yüzünden "zaten paylaşıldı" denmesin, 3 gün öncekiyle karşılaştırılsın
    for (const [gun, id, want] of [[5, "c21son:1", 0], [3, "c21son:1", 1], [5, "c21:1", 1]]) if (n.nearPosts([{ id, title: post.title }], [{ ...post, at: new Date(at - gun * 864e5).toISOString() }], { sim: () => 0.9 }, at).length !== want) throw new Error(`son kayıt alarmı: ${gun} gün, ${id}`);
    let istem = ""; const src = [{ id: "x", source: "BOXROX", title: "HYROX London results", text: "a".repeat(400) }];
    for (const [ad, f] of [["ön eleme", () => precheckPost({ kind: "haber", category: "hyrox", score: 7 }, src, { near })], ["yazar", () => writePost({ kind: "haber", category: "hyrox", format: "single" }, src, "", { near })]]) {
      aiAnswer = (b) => { istem = JSON.stringify(b.messages); return sse({ fact: "", ok: false, reason: "zaten paylaşıldı", factsOk: false, factsNote: "zaten paylaşıldı", slides: [], caption: "" }); };
      const r = await f();
      if (!/<onceki_gonderi gün=.{1,3}5 Aralık 2026/.test(istem) || !/Jacquelot/.test(istem) || /Kaynak: X/.test(istem) || (r.ok ?? r.factsOk) !== false) throw new Error(`${ad}: benzer gönderi istemde yok ya da yanıt okunmadı: ${JSON.stringify(r).slice(0, 120)}`);
    }
    // Elle hazırlanan gönderinin metni "text" alanındadır; uzun metnin sonu da görünür, metni olmayan açıkça söylenir
    const oncekiyle = async (p) => { aiAnswer = (b) => { istem = JSON.stringify(b.messages); return sse({ fact: "", ok: false, reason: "zaten paylaşıldı" }); }; await precheckPost({ kind: "haber", category: "hyrox", score: 7 }, src, { near: [p] }); return istem; };
    if (!/SONUNDA/.test(await oncekiyle({ title: "a", at: "2026-12-05T10:00:00Z", text: `${"uzun metin ".repeat(120)}SONUNDA` })) || !/elimizde yok/.test(await oncekiyle({ title: "a", at: "2026-12-05T10:00:00Z" }))) throw new Error("önceki gönderinin metni");
    // "Zaten paylaşıldı" denen önemli haber kaçan sayılmaz, özette ayrıca görünür
    const w5 = {}; n.trackMust(w5, items.slice(0, 2), now); n.markMust(w5, [items[0].id], "tekrar", "ön eleme: zaten paylaşıldı", now); n.markMust(w5, [items[1].id], "tekrar", "aynı etkinlik yakın zamanda paylaşıldı: X", now);
    if (n.repeatedMust(w5, now).length !== 1 || n.missedMust(w5, now).length || n.repeatedMust(w5, now + 25 * 36e5).length) throw new Error("repeatedMust");
    // Yazımdan sonra düşen önemli haber özetten kaybolmaz: aynı haberse "yeni bilgi yok" listesinde, yalnızca aynı etkinlikse gerekçesiyle kaçanlarda
    for (const [why, tekrar, kacan] of [["tekrar: aynı haber: HYROX Helsinki", 1, 0], ["tekrar: aynı etkinlik: HYROX Helsinki", 0, 1]]) { const w = {}; n.trackMust(w, [items[0]], now); n.markMust(w, [items[0].id], "tekrar", why, now); if (n.repeatedMust(w, now).length !== tekrar || n.missedMust(w, now).length !== kacan) throw new Error(`özet: ${why}`); }
    // Dün görülüp bugün elenen haber bugünün özetinde görünür
    const w4 = {}; n.trackMust(w4, [items[0]], now - 28 * 36e5); n.markMust(w4, [items[0].id], "elendi", "tarih", now);
    if (n.missedMust(w4, now)[0]?.why !== "tarih") throw new Error("ertesi gün elenen haber özette yok");
  });

  // 19) Kapak yazısı: İngilizce adlarda noktalı büyük İ yok, Türkçe ekte var (render.mjs)
  await check("render.mjs trUpper", async () => {
    const { trUpper } = mods.get("render.mjs");
    const cases = [["CrossFit'in 2027 takvimi", "CROSSFIT'İN 2027 TAKVİMİ"], ["Semifinals: Italian Showdown", "SEMIFINALS: ITALIAN SHOWDOWN"], ["HYROX'un ilk yarışı", "HYROX'UN İLK YARIŞI"], ["Ultra-Trail Cappadocia", "ULTRA-TRAIL CAPPADOCIA"], ["Berlin'de kayıtlar açıldı", "BERLİN'DE KAYITLAR AÇILDI"], ["Fikowski’nin derecesi", "FIKOWSKI’NİN DERECESİ"],
      ["Final'de rekor, yarı final", "FİNAL'DE REKOR, YARI FİNAL"], ["Giro d'Italia", "GIRO D'ITALIA"], ["'CrossFit' haberi", "'CROSSFIT' HABERİ"], ["Sprint'te birincilik", "SPRİNT'TE BİRİNCİLİK"]];
    for (const [a, want] of cases) if (trUpper(a) !== want) throw new Error(`${a} -> ${trUpper(a)} (beklenen ${want})`);
  });

  // 22) Yarış tarihi: UTC damgası yerel güne çevrilir (HYROX Melbourne postu 1 gün erken tarihle çıkmıştı)
  await check("takvim yerel gün (cal/scripts/lib.mjs, circle21.mjs)", async () => {
    const { localRange, dayIn } = await import(pathToFileURL(path.join(SRC_DIR, "..", "cal", "scripts", "lib.mjs")).href);
    const cases = [["2027-01-27 23:00:00+00", "2027-01-31 23:00:00+00", "2027-01-28 2027-01-31"], ["2027-01-20 00:00:00+00", "2027-02-01 00:00:00+00", "2027-01-20 2027-01-31"], ["2027-06-09 16:00:00+00", "2027-06-13 16:00:00+00", "2027-06-10 2027-06-13"],
      ["2027-03-12 07:00:00+00", "2027-03-15 06:00:00+00", "2027-03-12 2027-03-14"], ["2027-02-03 11:00:00+00", "2027-02-07 11:00:00+00", "2027-02-04 2027-02-07"], ["2027-03-27 00:00:00+00", "2027-03-28 23:00:00+00", "2027-03-27 2027-03-28"],
      ["2027-01-22", "2027-01-31", "2027-01-22 2027-01-31"], ["2026-12-10T00:00:00+01:00", undefined, "2026-12-10 2026-12-10"],
      // Hindistan (UTC+5.30) ve Adelaide: gece yarısı buçuklu saate düşer; akşam biten Amerika, sabah biten Sidney yarışı yerel günüyle; bozuk tarih hata fırlatmaz
      ["2027-01-15 18:30:00+00", "2027-01-17 18:30:00+00", "2027-01-16 2027-01-17"], ["2027-05-01 14:30:00+00", "2027-05-03 14:30:00+00", "2027-05-02 2027-05-03"], ["2027-05-01 05:00:00+00", "2027-05-03 03:00:00+00", "2027-05-01 2027-05-02"],
      ["2027-06-09 13:00:00+00", "2027-06-12 22:00:00+00", "2027-06-10 2027-06-13"], ["2027-13-01 00:00:00+00", undefined, " "], ["2027-05-01 08:30:00+00", "2027-05-03 08:30:00+00", "2027-05-01 2027-05-03"]];
    for (const [a, b, want] of cases) if (localRange(a, b).join(" ") !== want) throw new Error(`${a} -> ${localRange(a, b).join(" ")} (beklenen ${want})`);
    if (dayIn("2027-01-31T23:00:00Z", "Europe/Berlin") !== "2027-02-01" || dayIn("2027-02-19T21:00:00.000000Z", "Europe/Istanbul", { end: true }) !== "2027-02-19") throw new Error("dayIn");
    const { c21Days, c21Facts } = mods.get("circle21.mjs");
    const e = { name: "X", address: "", country: "GR", start: "2027-04-15T21:00:00Z", end: "2027-04-18T21:00:00Z", regFrom: "2026-11-14T10:00:00Z", regTo: "2027-01-09T22:00:00Z" };
    // Aynı gece yarısıyla verilen tek günlük yarış ters aralık olmaz; listede olmayan Avrupa ülkesi kendi saatindedir
    const one = c21Facts({ ...e, country: "TR", start: "2027-05-15T21:00:00Z", end: "2027-05-15T21:00:00Z" }), de = c21Facts({ ...e, country: "DE", start: "2027-05-13T22:00:00Z", end: "2027-05-16T22:00:00Z" });
    if (!/16 Mayıs 2027 - 16 Mayıs 2027/.test(one) || !/14 Mayıs 2027 - 16 Mayıs 2027/.test(de)) throw new Error(`c21 tek gün / Almanya: ${one} ${de}`);
    // Kaydın kendi saat dilimi ülke listesinden önce gelir
    const ny = c21Facts({ ...e, country: "US", tz: "America/New_York", start: "2027-05-15T04:00:00Z", end: "2027-05-17T04:00:00Z" });
    if (!/15 Mayıs 2027 - 16 Mayıs 2027/.test(ny)) throw new Error(`c21 saat dilimi: ${ny}`);
    if (Object.values(c21Days(e)).join(" ") !== "2027-04-16 2027-01-09" || !/16 Nisan 2027 - 18 Nisan 2027/.test(c21Facts(e)) || !/14 Kasım 2026 - 9 Ocak 2027/.test(c21Facts(e))) throw new Error(`c21: ${JSON.stringify(c21Days(e))} ${c21Facts(e)}`);
  });

  // 20) Sayfası sunucuya açılmayan yayın (403): metin kendi haber akışından alınır (collect.mjs)
  await check("collect.mjs articlePage akış yedeği", async () => {
    if (!mockAgent) throw new Error("sahte ağ kurulmadı");
    const body = "Dünya şampiyonası Orlando'da yapılacak ve biletler ocakta satışa çıkacak. ".repeat(12);
    const site = mockAgent.get("https://thebarbellspin.com");
    let asked = 0;
    site.intercept({ path: (x) => x.startsWith("/haber-1/"), method: "GET" }).reply(() => { asked++; return { statusCode: 403, data: "Forbidden", responseOptions: { headers: { "content-type": "text/html" } } }; }).persist();
    site.intercept({ path: "/feed/", method: "GET" }).reply(200, `<?xml version="1.0"?><rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>Haber</title><link>https://thebarbellspin.com/haber-1/</link><content:encoded><![CDATA[<p>${body}</p>]]></content:encoded></item></channel></rss>`, { headers: { "content-type": "application/rss+xml" } }).persist();
    site.intercept({ path: "/kural.pdf", method: "GET" }).reply(200, `%PDF-1.7 ${"stream obj ".repeat(200)}`, { headers: { "content-type": "application/pdf" } }).persist();
    const { articlePage } = mods.get("collect.mjs");
    if ((await articlePage("https://thebarbellspin.com/kural.pdf")).text) throw new Error("PDF içeriği metin sanıldı");
    const p = await articlePage("https://thebarbellspin.com/haber-1/?utm=x");
    if (!asked || !/Orlando/.test(p.text)) throw new Error(`akış metni alınamadı (sayfa ${asked} kez istendi): ${JSON.stringify(p).slice(0, 160)}`);
  });

  // 21) Kendi fotoğrafı bulunamayan doğrulanmış haber: kapak kendi çizimimizle çıkar, haber kaybolmaz (cizim.mjs)
  await check("cizim.mjs fotoğrafsız haber kapağı", async () => {
    const { CIZIMLER, cizimGecmisi, cizimKurali, cizimOlur, cizimSayisi, cizimSec, haberCizimi } = mods.get("cizim.mjs"), { CATEGORY, heroLogo, renderPost } = mods.get("render.mjs");
    const post = { eventName: "French Throwdown" }, gun = "2026-12-24", posts = [{ day: "2026-12-23", photos: ["cizim:halter"] }, { day: gun, photos: ["event:x", "cizim:halka"] }];
    if (cizimGecmisi(posts).join() !== "cizim:halter,cizim:halka") throw new Error("geçmiş");
    // Günlük sınır post sayar: silinen post ve aynı posttaki 2. çizim sayılmaz
    if (cizimSayisi([...posts, { day: gun, deleted: "x", photos: ["cizim:kutu"] }, { day: gun, photos: ["cizim:kutu", "cizim:sure"] }], gun) !== 2) throw new Error("günlük sayı");
    // Yalnızca haber türlerinde, sporcu haberi değilse ve günlük sınır dolmadıysa; sınır 0 ise kapalı
    const olur = [cizimOlur(post, "haber", posts, gun, 2), cizimOlur(post, "haber", posts, gun, 1), cizimOlur(post, "haber", [], gun, 0), cizimOlur(post, "bilgi", [], gun, 3), cizimOlur({ ...post, athleteName: "X" }, "haber", [], gun, 3), cizimOlur({ ...post, athleteInstagram: "x" }, "haber", [], gun, 3), cizimOlur({ ...post, noArt: true }, "haber", [], gun, 3)].map(Number).join("");
    if (olur !== "1000000") throw new Error(`izin: ${olur}`);
    const c = { art: true }, f = { specific: true };
    if (cizimKurali(post, [c], "duyuru") || !cizimKurali(post, [c, f], "duyuru") || !cizimKurali({ athleteName: "X" }, [c], "haber") || !cizimKurali({ noArt: true }, [c], "haber") || !cizimKurali(post, [c], "stok")) throw new Error("fotoğraf kuralı");
    // Art arda aynı çizim gelmez; her spor dalının çizimi vardır ve hepsi çizilir
    let used = []; for (let i = 0; i < 6; i++) { const ad = `cizim:${cizimSec("crossfit", used)}`; if (ad === used.at(-1)) throw new Error("aynı çizim art arda"); used.push(ad); }
    if (new Set(used).size !== 3) throw new Error(`çeşit: ${used}`);
    for (const k of Object.keys(CATEGORY)) if (!CIZIMLER.includes(cizimSec(k))) throw new Error(`çizimi yok: ${k}`);
    const a = await haberCizimi("hyrox"), m = await sharp(a.buf).metadata();
    if (m.width !== 1080 || m.height !== 1350 || !a.art || a.id !== "cizim:kizak" || a.buf.equals(a.plain)) throw new Error("çizim biçimi");
    // Etkinliğin logosu yeterince büyükse kapağın ana görseli olur; küçük logo ve fotoğraflı kapak değişmez
    const l = { ratio: 2, nat: 600, uri: "x" };
    if (heroLogo({ art: true, plain: "p" }, l)?.w !== 600 || heroLogo({ art: true, plain: "p" }, { ...l, nat: 90 }) || heroLogo({ uri: "f" }, l) || heroLogo({ art: true }, l)) throw new Error("büyük logo");
    // Uzun başlık, alt başlık ve büyük sayı birlikte gelince logo yazıya yapışmaz: küçülür, yer kalmazsa hiç konmaz
    const uzun = { title: "Antrenmanlarını gönderenlerin değerlendirilmesi tamamlandı, sonuçlandırıldı", subtitle: "Uzun alt başlık ".repeat(10).trim() }, kare = { ratio: 1, nat: 600, uri: "x" }, kap = { art: true, plain: "p" };
    const boy = [{ title: "Kısa" }, uzun, { ...uzun, subtitle: uzun.subtitle.repeat(3) }].map((x) => heroLogo(kap, kare, x)?.h ?? 0);
    if (boy[0] !== 300 || !(boy[1] >= 200 && boy[1] < 300) || boy[2]) throw new Error(`uzun metinde logo: ${boy}`);
    const png = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#1c3f94" } }).png().toBuffer(), dir = path.join(__dirname, "..", "out", "smoke-cizim");
    const [duz] = await renderPost({ slides: [{ type: "cover", title: "Deneme" }], photos: [a], category: "hyrox" }, path.join(dir, "a")), [logolu] = await renderPost({ slides: [{ type: "cover", title: "Deneme" }], photos: [a], eventLogo: { buf: png }, category: "hyrox" }, path.join(dir, "b"));
    const orta = async (f) => [...(await sharp(f).extract({ left: 640, top: 540, width: 4, height: 4 }).raw().toBuffer()).subarray(0, 3)];
    const [x, y] = [await orta(duz), await orta(logolu)]; fs.rmSync(dir, { recursive: true, force: true });
    if (!(y[2] > 110 && y[2] > y[0] + 60) || x[2] > 90) throw new Error(`logo kapakta büyük durmuyor: ${x} / ${y}`);
  });
} finally {
  if (safeNetMod && origDispatch) safeNetMod.SAFE_AGENT.dispatch = origDispatch;
  globalThis.fetch = origFetch;
  if (mockAgent) await mockAgent.close().catch(() => {});
  if (safeNetMod?.SAFE_AGENT) await safeNetMod.SAFE_AGENT.close().catch(() => {});
}

const total = passed + failed;
if (failed > 0) {
  console.error(`duman testi: ${passed}/${total} geçti, ${failed} kaldı`);
  process.exit(1);
}
console.log(`duman testi: ${passed}/${total} geçti`);
