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

  // 14) Küçük metin düzeltmesi (repair.mjs): yalnızca kaynakta/postta olan bilgiyle değiştirir, yarım düzeltme bırakmaz
  await check("repair.mjs applyEdits", async () => {
    const { applyEdits } = mods.get("repair.mjs");
    const post = {
      caption: "HYROX Helsinki sonuçları belli oldu. Dearden 57:10 ile kazandı.", eventName: "HYROX Helsinki", country: "Finlandiya", place: "Helsinki",
      slides: [{ type: "cover", title: "HYROX Helsinki'de Dearden kazandı", hl: "Dearden" }, { type: "text", title: "Yarış", body: "Dearden 57:10 ile kazandı.", bullets: ["2. sırada Moriarty var"] }, { type: "end", title: "Sizce?" }],
    };
    const src = "Moriarty wins by seven seconds as Dearden takes the HYROX Helsinki title in 57:17 in January.";
    const ok = applyEdits(post, [{ find: "57:10", replace: "57:17" }], src);
    if (!ok.ok || !ok.post.caption.includes("57:17") || !ok.post.slides[1].body.includes("57:17") || post.caption.includes("57:17")) throw new Error(`sayı düzeltmesi: ${JSON.stringify(ok).slice(0, 200)}`);
    if (!applyEdits(post, [{ find: "2. sırada Moriarty var", replace: "Fark 7 saniye oldu" }], src).ok) throw new Error("yazıyla verilen sayı (seven) kabul edilmeliydi");
    const bad = [
      [[{ find: "57:10", replace: "56:01" }], "sayı"], [[{ find: "Dearden 57:10 ile kazandı.", replace: "Yarışı Hunter McIntyre kazandı." }], "ad"],
      [[{ find: "belli oldu", replace: "@hyroxworld sayfasında" }], "adres"], [[{ find: "Postta olmayan parça", replace: "x" }], "bulunamadı"], [[], "boş"],
      [[{ find: post.caption, replace: "" }], "boş kaldı"], [[{ find: "57:10", replace: "57:17" }, { find: "Helsinki", replace: "Tampere şehri 2031" }], "sayı"],
    ];
    for (const [ed, why] of bad) { const r = applyEdits(post, ed, src); if (r.ok || !r.reason.includes(why)) throw new Error(`reddedilmeliydi (${why}): ${JSON.stringify(r).slice(0, 160)}`); }
    // Parça sözcüğün ya da sayının ortasında değiştirilmez; ardındaki ek yeni ada uyar
    const p2 = { caption: "Yarış 15 Ocak 2015'te Miami'de yapıldı. Final 2027'de.", slides: [{ type: "cover", title: "MİAMİ'DE YARIŞ" }] };
    const r2 = applyEdits(p2, [{ find: "15", replace: "16" }, { find: "Miami", replace: "Orlando" }, { find: "2027", replace: "2026" }, { find: "MİAMİ", replace: "ORLANDO" }], "16 Orlando 2026");
    if (r2.post?.caption !== "Yarış 16 Ocak 2015'te Orlando'da yapıldı. Final 2026'da." || r2.post.slides[0].title !== "ORLANDO'DA YARIŞ") throw new Error(`sınır/ek: ${JSON.stringify(r2).slice(0, 220)}`);
    const big = applyEdits(post, [{ find: "belli oldu", replace: "belli oldu ".repeat(200) }], src);
    if (big.ok || !big.reason.includes("büyük")) throw new Error("çok büyük düzeltme kabul edildi");
    const drop = applyEdits(post, [{ find: "Dearden 57:10 ile kazandı.", replace: "" }, { find: "2. sırada Moriarty var", replace: "" }], src);
    // Kısa parça uzununu bozmaz; tek harflik parça kabul edilmez; içi boşalan ayraç silinir
    const one = (caption, edits, s) => { const r = applyEdits({ caption, slides: [{ type: "cover", title: "HYROX" }] }, edits, s); return r.post?.caption ?? r.reason; };
    if (one("Dearden 57:10 ile 2. oldu.", [{ find: "57:10", replace: "57:17" }, { find: "57:10 ile 2. oldu", replace: "57:17 ile 1. oldu" }], "57:17 first") !== "Dearden 57:17 ile 1. oldu.") throw new Error("uzun parça önce uygulanmadı");
    if (!/kısa/.test(one("Yarış a grubunda.", [{ find: "a", replace: "b" }, { find: "Yarış", replace: "Koşu" }], "")) || one("Yarış Orlando'da (7 Mart) yapıldı.", [{ find: "7 Mart", replace: "" }], "") !== "Yarış Orlando'da yapıldı.") throw new Error("kısa parça ya da boş ayraç");
    if (drop.ok !== true || drop.post.slides.length !== 2) throw new Error(`içi boşalan slayt atılmalıydı: ${JSON.stringify(drop).slice(0, 200)}`);
    // [açıklama, aranan, yeni, kaynak, beklenen açıklama ya da ret gerekçesi]
    const cases = [
      ["Yarış ayın 20'sinde başlıyor.", "20", "15", "15", "Yarış ayın 15'inde başlıyor."], ["Ayın 15'inden sonra kayıt yok.", "15", "20", "20", "Ayın 20'sinden sonra kayıt yok."], ["Ayın 15'indeki yarış dolu.", "15", "20", "20", "Ayın 20'sindeki yarış dolu."], ["Kayıtlar ayın 20'sine kadar açık.", "20", "15", "15", "Kayıtlar ayın 15'ine kadar açık."],
      ["Yarış Miami'de koşulacak.", "Yarış Miami", "", "", "koşulacak."], ["Yarış Miami'de koşulacak.", "Miami", "Florida eyaletinde", "Florida", "Yarış Florida eyaletinde koşulacak."],
      ["Program açıklandı, Pro yok.", "Pro", "", "", "Program açıklandı, yok."], ["Yarış London'da koşuldu.", "London", "Londra", "", "Yarış Londra'da koşuldu."],
      ["Yayın Türkiye saatiyle 20.00'de başlıyor.", "20.00", "23.00", "12:00 PT", "Yayın Türkiye saatiyle 23.00'te başlıyor."], ["Yayın 20.00'de başlıyor.", "20.00", "23.00", "12:00 PT", "sayı"],
      ["Yarış 14 Ocak 2027'de.", "14 Ocak 2027", "15 Aralık 2026", "Tarih: 15.12.2026", "Yarış 15 Aralık 2026'da."],
      ["180 kg'la rekor kırdı.", "180 kg", "186 kg", "186 kg", "186 kg'la rekor kırdı."], ["10 km'lik parkur.", "10 km", "15 km", "15 km", "15 km'lik parkur."], ["MİAMİ'DE YARIŞ", "MİAMİ", "ORLANDO'DA", "Orlando", "ORLANDO'DA YARIŞ"],
      ["Fitness Park HYROX Paris 8 Ocak'ta. HYROX Paris'te 2 salon var.", "HYROX Paris", "Fitness Park HYROX Paris", "Fitness Park", "Fitness Park HYROX Paris 8 Ocak'ta. Fitness Park HYROX Paris'te 2 salon var."],
    ];
    // Bir düzeltmenin yazdığı metni sonraki düzeltme değiştirmez: kaydırılan tarihler ve yer değiştiren dereceler tek değere düşüyordu
    for (const [cap, ed, want] of [["Yarış 9 Ocak'ta başlıyor, 10 Ocak'ta bitiyor.", [["9 Ocak", "8 Ocak"], ["10 Ocak", "9 Ocak"]], "Yarış 8 Ocak'ta başlıyor, 9 Ocak'ta bitiyor."], ["Yarış 16 Ocak'ta başlıyor, 17 Ocak'ta bitiyor.", [["16 Ocak", "17 Ocak"], ["17 Ocak", "18 Ocak"]], "Yarış 17 Ocak'ta başlıyor, 18 Ocak'ta bitiyor."],
      ["Birinci 51:57, ikinci 56:06 ile bitirdi.", [["51:57", "56:06"], ["56:06", "51:57"]], "Birinci 56:06, ikinci 51:57 ile bitirdi."], ["57:10 ile 2. oldu. Derecesi 57:10.", [["57:10", "57:01"], ["57:10 ile 2. oldu", "57:10 ile 3. oldu"]], "57:01 ile 3. oldu. Derecesi 57:01."]])
      if (one(cap, ed.map(([find, replace]) => ({ find, replace })), `${cap} ${ed.flat().join(" ")}`) !== want) throw new Error(`zincir düzeltme: ${one(cap, ed.map(([find, replace]) => ({ find, replace })), ed.flat().join(" "))}`);
    // Uzun parçanın içinde aynen kalan yer kısa düzeltmeye açıktır, düzeltmenin yazdığı yer kapalıdır; sayı ve saatin ortasına dokunulmaz
    for (const [cap, ed, want] of [["HYROX London Elite 15 12 Aralık'ta yapılacak. HYROX London Elite 15 biletleri satışta.", [["HYROX London Elite 15 12 Aralık'ta", "HYROX London Elite 15 13 Aralık'ta"], ["Elite 15", ""]], "HYROX London 13 Aralık'ta yapılacak. HYROX London biletleri satışta."],
      ["Yarış 9 Ocak'ta başlıyor, 10 Ocak'ta bitiyor. Kayıtlar 9 Ocak'ta kapanıyor.", [["9 Ocak'ta başlıyor, 10 Ocak'ta bitiyor", "7 Ocak'ta başlıyor, 9 Ocak'ta bitiyor"], ["9 Ocak", "8 Ocak"]], "Yarış 7 Ocak'ta başlıyor, 9 Ocak'ta bitiyor. Kayıtlar 8 Ocak'ta kapanıyor."],
      ["15150 m parkurda 15 istasyon var.", [["15", "150"]], "15150 m parkurda 150 istasyon var."], ["Yayın 20.00'de başlıyor. 20 sporcu yarışacak.", [[".00'de", ".30'da"], ["20", "25"]], "Yayın 20.30'da başlıyor. 25 sporcu yarışacak."],
      ["Yarış 9 Ocak'ta başlıyor, 10 Ocak'ta bitiyor.", [["9 Ocak'ta başlıyor", "8 Ocak'ta başlıyor"], ["başlıyor, 10", "başlıyor, 9"]], "Yarış 8 Ocak'ta başlıyor, 9 Ocak'ta bitiyor."]])
      if (one(cap, ed.map(([find, replace]) => ({ find, replace })), `${cap} ${ed.flat().join(" ")}`) !== want) throw new Error(`iç içe düzeltme: ${one(cap, ed.map(([find, replace]) => ({ find, replace })), `${cap} ${ed.flat().join(" ")}`)}`);
    // Yer değiştiren sayı ya da ad düzeltmenin yazdığı metindir, kısa düzeltme onu bozmaz; eki ya da virgülü değişen ad ise kısa düzeltmeye açıktır
    for (const [cap, ed, want] of [["Yarış 16 ve 17 Ocak'ta. 17 sporcu katılacak.", [["16 ve 17", "17 ve 18"], ["17 sporcu", "20 sporcu"]], "Yarış 17 ve 18 Ocak'ta. 20 sporcu katılacak."], ["Dereceler 51:57 ve 56:06 oldu. 56:06 rekor.", [["51:57 ve 56:06", "56:06 ve 51:57"], ["56:06", "51:57"]], "Dereceler 56:06 ve 51:57 oldu. 51:57 rekor."],
      ["Finalde Ravera, Dearden'i geçti. Dearden kazandı.", [["Ravera, Dearden'i", "Dearden, Ravera'yı"], ["Dearden", "Ravera"]], "Finalde Dearden, Ravera'yı geçti. Ravera kazandı."], ["Can 2. oldu. Can ilk kez yarıştı.", [["Can 2. oldu", "Fransız Can 2. oldu"], ["Can", "Jean"]], "Fransız Jean 2. oldu. Jean ilk kez yarıştı."],
      ["HYROX Londra Elite 15'te yarışacak. Londra parkuru düz.", [["HYROX Londra Elite 15", "HYROX Londra"], ["Londra", "Viyana"]], "HYROX Viyana'da yarışacak. Viyana parkuru düz."], ["HYROX Londra, 12 Aralık'ta. Londra parkuru düz.", [["HYROX Londra, 12 Aralık", "HYROX Londra 13 Aralık"], ["Londra", "Viyana"]], "HYROX Viyana 13 Aralık'ta. Viyana parkuru düz."],
      // Düzeltmeler özgün metne göre birlikte uygulanır: cümle ve içindeki sayı ayrı ayrı istenince "17 ve 17 Ocak" olmaz, üst üste binen parçalar yarım kalmaz
      ["Yarış 15 ve 16 Ocak'ta.", [["Yarış 15 ve 16 Ocak'ta", "Yarış 16 ve 17 Ocak'ta"], ["16", "17"]], "Yarış 16 ve 17 Ocak'ta."], ["Etap 15, 16 ve 17 Şubat'ta.", [["15, 16", "14, 16"], ["16 ve 17", "15 ve 17"], ["17 Şubat", "16 Şubat"]], "Etap 14, 15 ve 16 Şubat'ta."],
      ["HYROX Londra Elite 15'te yarışacak.", [["HYROX Londra Elite 15", "HYROX Londra"], ["Londra", "Paris"]], "HYROX Paris'te yarışacak."], ["Can 57:10 ile kazandı.", [["Can 57:10 ile kazandı", "Can 57:12 ile kazandı"], ["57:10", "57:15"]], "Can 57:12 ile kazandı."],
      // Uzun düzeltme söz ekleyip çıkarsa da değiştirmediği yer başka düzeltmeye açıktır; aralığın iki ucu ayrı değişebilir; yer değiştiren ad bölünme yeri olmaz
      ["Can 57:10 ile 2. oldu. Derecesi 57:10.", [["Can 57:10 ile 2. oldu", "Fransız Can 57:10 ile 3. oldu"], ["57:10", "57:01"]], "Fransız Can 57:01 ile 3. oldu. Derecesi 57:01."], ["Yarış 16-17 Ocak'ta.", [["Yarış 16-17 Ocak", "Yarış 16-18 Ocak"], ["16", "15"]], "Yarış 15-18 Ocak'ta."],
      ["Can ve Ali finalde.", [["Can ve Ali finalde", "Ali ve arkadaşı Can finalde"], ["Can", "Ali"]], "Ali ve arkadaşı Can finalde."],
      // Silinen ada söz ekleyen düzeltme boşta söz bırakmaz; ek, sonunda ardına düştüğü ada uyar
      ["HYROX Paris 8 Ocak'ta.", [["HYROX Paris 8 Ocak'ta", "8 Ocak'ta"], ["HYROX Paris", "Fitness Park HYROX Paris"]], "8 Ocak'ta."], ["HYROX Londra Elite 15'te yarışacak.", [["HYROX Londra Elite 15", "HYROX Londra"], ["HYROX Londra", "HYROX Londra 2027"]], "HYROX Londra 2027'de yarışacak."],
      ["Yarış Paris'te başlıyor.", [["Paris'te başlıyor", "Paris'ten geçiyor"], ["Paris", "Londra"]], "Yarış Londra'dan geçiyor."], ["Finale 'rahatça' çıktı.", [["Finale ", ""]], "'rahatça' çıktı."],
      // Tek günü düzelten satır, o gün tek başına da geçiyorsa kaynakta yazan aralığın sonuna dokunmaz; yalnızca aralıkta geçiyorsa değiştirir
      ["Yarış 14-17 Ekim 2027'de. Çocuk koşusu 17 Ekim 2027'de.", [["17 Ekim 2027", "16 Ekim 2027"]], "Yarış 14-17 Ekim 2027'de. Çocuk koşusu 16 Ekim 2027'de."], ["Yarış 14-17 Ekim 2027'de.", [["17 Ekim 2027", "16 Ekim 2027"]], "Yarış 14-16 Ekim 2027'de."],
      // Tek başına verilen sayı iki ayrı anlamda geçiyorsa tahmin edilmez; aynı anlamdaysa değişir
      ["Yarış 17 Ocak'ta. 17 sporcu katılacak.", [["17", "20"]], '"17" postta birden çok yerde farklı anlamda geçiyor'], ["Yarış 3. istasyonda bitti, Can 3. oldu.", [["3.", "2."]], '"3." postta birden çok yerde farklı anlamda geçiyor'], ["17 sporcu geldi. Finale 17 sporcudan 5'i kaldı.", [["17", "20"]], "20 sporcu geldi. Finale 20 sporcudan 5'i kaldı."],
      // Eklemenin ardındaki tırnak ek değildir, tırnaklı sözcük silinmez; adı değişen yere eski adın ek sözü yapışmaz
      ["HYROX 'yeni' kuralları duyurdu.", [["HYROX 'yeni' kuralları", "HYROX 2027 'yeni' kuralları"], ["yeni", "eski"]], "HYROX 2027 'eski' kuralları duyurdu."], ["Yarış HYROX Paris 8 Ocak'ta.", [["HYROX Paris 8 Ocak'ta", "etkinlik 8 Ocak'ta"], ["HYROX Paris", "Fitness Park HYROX Paris"]], "Yarış etkinlik 8 Ocak'ta."]])
      if (one(cap, ed.map(([find, replace]) => ({ find, replace })), `${cap} ${ed.flat().join(" ")}`) !== want) throw new Error(`yer değiştiren parça: ${one(cap, ed.map(([find, replace]) => ({ find, replace })), `${cap} ${ed.flat().join(" ")}`)}`);
    // Aralığın sonu kaynağa göre: kaynak aynı aralığı yazıyorsa (ISO, İngilizce ya da iki aya yayılan biçimde de) korunur, yazmıyorsa o da yanlıştır ve birlikte düzelir.
    // Yanlış yıl her durumda düzelir; saat, ondalık sayı, yaş, başka ayın aralığı ve yan yana yazılan iki gün aralık sayılmaz
    for (const [cap, [find, replace], src, want] of [["Yarış 14-17 Ekim 2027'de. Çocuk koşusu 17 Ekim 2027'de.", ["17 Ekim 2027", "16 Ekim 2027"], "Yarış 14-16 Ekim 2027, çocuk koşusu 16 Ekim", "Yarış 14-16 Ekim 2027'de. Çocuk koşusu 16 Ekim 2027'de."],
      ["Yarış 14-17 Ekim'de. Çocuk koşusu 17 Ekim'de.", ["17 Ekim", "16 Ekim"], "Tarih: 2027-10-14 - 2027-10-17. Kids run 16 Oct", "Yarış 14-17 Ekim'de. Çocuk koşusu 16 Ekim'de."], ["Yarış 14-17 Ekim'de. Çocuk koşusu 17 Ekim'de.", ["17 Ekim", "16 Ekim"], "October 14 to October 17, 2027. Kids run October 16", "Yarış 14-17 Ekim'de. Çocuk koşusu 16 Ekim'de."],
      ["Yarış 28 Ekim - 2 Kasım'da. Final 2 Kasım'da.", ["2 Kasım", "1 Kasım"], "28 October - 2 November, final 1 November", "Yarış 28 Ekim - 2 Kasım'da. Final 1 Kasım'da."], ["Yarış 14-17 Ekim'de. Çocuk koşusu 17 Ekim'de.", ["17 Ekim", "16 Ekim"], "14 km koşusuna 17 sporcu geldi, 16 Ekim", "Yarış 14-16 Ekim'de. Çocuk koşusu 16 Ekim'de."],
      ["Yarış 14-17 Ekim 2026'da. Final 17 Ekim 2026'da.", ["17 Ekim 2026", "17 Ekim 2027"], "October 14-17, 2027. Final 17 October 2027", "Yarış 14-17 Ekim 2027'de. Final 17 Ekim 2027'de."], ["Yarış 14-17 Ekim 2026'da. Final 17 Ekim 2026'da.", ["17 Ekim 2026", "16 Ekim 2027"], "October 14-17, 2027. Final 16 October 2027", "Yarış 14-17 Ekim 2027'de. Final 16 Ekim 2027'de."],
      ["Yarış 14-17 Ekim 2027'de. Geçen yılın finali 17 Ekim 2027'de yapıldı.", ["17 Ekim 2027", "17 Ekim 2026"], "October 14-17, 2027. Last year's final: 17 October 2026", "Yarış 14-17 Ekim 2027'de. Geçen yılın finali 17 Ekim 2026'da yapıldı."],
      ["Yarış 14-17 Ekim'de. Final 17 Ekim'de.", ["17 Ekim", "17 Kasım"], "14-17 November, final 17 November", "Yarış 14-17 Kasım'da. Final 17 Kasım'da."], ["Yarış 14-17 Ekim'de. Final 17 Ekim'de.", ["17 Ekim", "17 Kasım"], "14-17 October, final 17 November", "Yarış 14-17 Ekim'de. Final 17 Kasım'da."],
      ["Yarış 15.30-17.30 arası. Ödül töreni 17.30'da.", ["17.30", "17.45"], "15:30-17:45, awards 17:45", "Yarış 15.30-17.45 arası. Ödül töreni 17.45'te."], ["Parkur 2,5-3,5 km. Uzun tur 3,5 km.", ["3,5 km", "3,8 km"], "2.5-3.8 km, long lap 3.8 km", "Parkur 2,5-3,8 km. Uzun tur 3,8 km."],
      ["Final 14-17 Ekim'de. Çocuk koşusu 17 Ekim'de.", ["17 Ekim", "16 Ekim"], "Ages 14-17. Qualifier 14-17 September. 14 sporcu ile 17 gönüllü. Final 14-16 October, kids 16 October", "Final 14-16 Ekim'de. Çocuk koşusu 16 Ekim'de."],
      ["Yarış 14-17 Ekim'de. Çocuk koşusu 17 Ekim'de.", ["17 Ekim", "16 Ekim"], "14-17 October. 14 Oct - opening, 16 Oct - kids run", "Yarış 14-17 Ekim'de. Çocuk koşusu 16 Ekim'de."],
      // Tek günü düzelten satırın eki, cümle devamı ve yıl silmesi doğrulanan aralığa işlenmez; günü değiştirmeyen satır olduğu gibi uygulanır
      ["Yarış 14-17 Ocak'ta. Final 17 Ocak'ta.", ["17 Ocak'ta", "16 Ekim'de"], "14-17 January. Final 16 October", "Yarış 14-17 Ocak'ta. Final 16 Ekim'de."], ["Yarış 14-17 Ekim'de yapılacak. Çocuk koşusu 17 Ekim'de yapılacak.", ["17 Ekim'de yapılacak", "16 Ekim'e ertelendi"], "14-17 October. Kids run postponed to 16 October", "Yarış 14-17 Ekim'de yapılacak. Çocuk koşusu 16 Ekim'e ertelendi."],
      ["Yarış 14-17 Ekim'de Bursa'da. Final 17 Ekim'de Bursa'da.", ["17 Ekim'de Bursa'da", "17 Ekim'de Ankara'da"], "14-17 October, Ankara", "Yarış 14-17 Ekim'de Ankara'da. Final 17 Ekim'de Ankara'da."], ["Yarış 14-17 Ekim 2026'da. Final 17 Ekim 2026'da.", ["17 Ekim 2026", "16 Ekim"], "14-17 October 2027. Final 16 October", "Yarış 14-17 Ekim 2027'de. Final 16 Ekim'de."],
      // Kaynak aralığın yılını yazmıyorsa posttaki yıl yalnızca kaynakta hiç geçmiyorsa düzelir
      ["Yarış 14-17 Ekim 2027'de. Geçen yılın finali 17 Ekim 2027'de yapıldı.", ["17 Ekim 2027", "17 Ekim 2026"], "The 2027 Championship runs 14-17 October. Last year's final: 17 October 2026", "Yarış 14-17 Ekim 2027'de. Geçen yılın finali 17 Ekim 2026'da yapıldı."], ["Yarış 14-17 Ekim 2026'da. Final 17 Ekim 2026'da.", ["17 Ekim 2026", "17 Ekim 2027"], "Race 14-17 October. Final 17 October 2027", "Yarış 14-17 Ekim 2027'de. Final 17 Ekim 2027'de."],
      ["Yarış 14-17 Mayıs'ta. Çocuk koşusu 17 Mayıs'ta.", ["17 Mayıs", "16 Mayıs"], "Ages 14-17 may register. Race 14-16 May, kids 16 May", "Yarış 14-16 Mayıs'ta. Çocuk koşusu 16 Mayıs'ta."], ["Yarış 9-14 Ekim'de. Final 14 Ekim'de.", ["14 Ekim", "13 Ekim"], "10/09/2027 - 10/14/2027. Final 10/13/2027", "Yarış 9-14 Ekim'de. Final 13 Ekim'de."],
      ["Yarış 12-13 Haziran'da. Çocuk koşusu 13 Haziran'da.", ["13 Haziran", "12 Haziran"], "El 12 y 13 de junio de 2027. Niños 12 de junio", "Yarış 12-13 Haziran'da. Çocuk koşusu 12 Haziran'da."]])
      if (one(cap, [{ find, replace }], src) !== want) throw new Error(`aralığın sonu: ${one(cap, [{ find, replace }], src)} (beklenen ${want})`);
    if (one("Kayıtlar 25 Kasım 00.03'te açılıyor.", [{ find: "00.03", replace: "00.00" }], "00.00") !== "Kayıtlar 25 Kasım 00.00'da açılıyor.") throw new Error("00.00 saatinin eki");
    // Kaynaktaki tarih aralığı 9 dilde ve sayfalarda görülen biçimlerde okunur; ayı yazmayan aralık alınmaz
    for (const [t, want] of [["5-6 Aralık 2026", "5-6/12 5-6/12/2026"], ["9–10 Kasım", "9-10/11"], ["26 Şub – 16 Mar 2026", "26-16/3 26-16/3/2026"], ["30 Nisan-1 Mayıs 2027", "30-1/5 30-1/5/2027"], ["14 Ekim 2027 - 17 Ekim 2027", "14-17/10 14-17/10/2027"],
      ["from 18 to 20 December 2026", "18-20/12 18-20/12/2026"], ["March 8–17, 2027", "8-17/3 8-17/3/2027"], ["July 29-Aug. 1", "29-1/8"], ["March 15 through Monday, March 22.", "15-22/3"], ["June 4th to 6th, 2027", "4-6/6 4-6/6/2027"], ["16 au 30 novembre 2026", "16-30/11 16-30/11/2026"], ["1er au 11 novembre", "1-11/11"],
      ["1. Februar – 21. Februar 2027", "1-21/2 1-21/2/2027"], ["Vom 19. bis 20. Juni 2027", "19-20/6 19-20/6/2027"], ["17. Dec. 2026 – 20. Dec. 2026", "17-20/12 17-20/12/2026"], ["del 29 de julio al 1 de agosto de 2027", "29-1/8 29-1/8/2027"], ["dal 4 al 6 dicembre", "4-6/12"], ["2027-01-28 - 2027-01-31", "28-31/1 28-31/1/2027"],
      ["26.3.2027 - 14.5.2027", "26-14/5 26-14/5/2027"], ["14.–17.10.2027", "14-17/10 14-17/10/2027"], ["10/14/2027 - 10/17/2027", "14-17/10 14-17/10/2027"], ["17, 18 and 19 September 2027", "17-19/9 17-19/9/2027"], ["14-15-16 Mayıs 2027", "14-16/5 14-16/5/2027"], ["9 ve 10 Kasım'da", "9-10/11"], ["between 14 and 17 October 2027", "14-17/10 14-17/10/2027"], ["vom 14. bis zum 17. Oktober", "14-17/10"], ["du vendredi 14 au dimanche 17 octobre 2027", "14-17/10 14-17/10/2027"],
      ["dal 9 all'11 ottobre", "9-11/10"], ["14 ila 17 Ekim 2027", "14-17/10 14-17/10/2027"], ["14 Ekim'den 17 Ekim'e kadar", "14-17/10"], ["14 Ekim 2027 Perşembe - 17 Ekim 2027 Pazar", "14-17/10 14-17/10/2027"], ["2027-10-14T09:00:00Z - 2027-10-17T18:00:00Z", "14-17/10 14-17/10/2027"], ["10/04/2027 - 10/06/2027", "10-10/6 10-10/6/2027 4-6/10 4-6/10/2027"],
      ["14.10 - 17.10.2027", "14-17/10 14-17/10/2027"], ["28 Aralık 2026 - 3 Ocak", "28-3/1 28-3/1/2027"], ["October 14-17, November 20-22", "14-17/10 20-22/11"], ["from December 19, 2026, through January 3, 2027", "19-3/1 19-3/1/2027"], ["Thursday, June 17, until Monday, June 21", "17-21/6"], ["14-17 Eylül, 20-22 Kasım", "14-17/9 20-22/11"], ["14 gen - 17 gen 2027", "14-17/1 14-17/1/2027"], ["1st, 8th, 15th and 22nd Jan", ""], ["5 Ekim, 6 sporcu", ""], ["14 Ekim, 10-12 km (14-17 yaş)", ""],
      ["3 set 8-12 tekrar, ara 2-3 dk", ""], ["14-17 kas grubu", ""], ["ages 14-17 may register", ""], ["Two years ago, 14-17 runners", ""], ["Yaş 14-17", ""], ["Saat 15.30-17.30, 14 Ekim", ""], ["10-12 km", ""], ["14 Ekim: açılış, 16 Ekim: final", ""]]) {
      const got = [...mods.get("repair.mjs").dateRanges(t)].sort().join(" "); if (got !== want) throw new Error(`tarih aralığı "${t}": ${got || "yok"} (beklenen ${want || "yok"})`);
    }
    for (const [cap, find, replace, s, want] of cases) { const r = applyEdits({ caption: cap, slides: [{ type: "cover", title: "HYROX" }] }, [{ find, replace }], s); if (r.ok ? r.post.caption !== want : !r.reason.includes(want)) throw new Error(`${cap} [${find} -> ${replace}]: ${r.post?.caption ?? r.reason}`); }
    const tags = applyEdits({ ...p2, athleteName: "Miami Koşucusu", hashtags: ["#hyroxmiami", "#hyrox"] }, [{ find: "Miami", replace: "Orlando" }, { find: "MİAMİ", replace: "ORLANDO" }], "Orlando");
    if (tags.post?.hashtags.join() !== "#hyrox" || tags.post.athleteName !== "Orlando Koşucusu") throw new Error(`etiket/sporcu adı: ${JSON.stringify(tags).slice(0, 200)}`);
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
