// Tek yerden ayarlar. Logo hazır olunca logoPath'i doldur (şeffaf PNG, yatay).
export const BRAND = {
  name: "Hibrit Portal",
  mark: "H",
  handle: "@hibritportal", // Instagram kullanıcı adı kesinleşince güncelle
  logoPath: "", // örn. "assets/logo.png"
};

export const POSTING = {
  timezone: "Europe/Istanbul",
  // Sabit kota yok: haber oldukça paylaşılır. Bu sınırlar yalnızca spam/aşırı maliyet emniyeti.
  maxPerDay: 10, // kullanıcı kararı (2026-11-14): günde en çok 10 post; haber hızlı yayınlanır (maliyet dailyUsd ile sınırlı)
  perRun: 1, // bir çalışmada en fazla 1
  // Ücretli taslak (yazım + doğrulama) için günlük emniyet
  // Kullanıcı kararı (2026-12-21): bütçe artırıldı ("dolu dolu harcasın ama boşa harcamasın"); israfı run.mjs'deki ret freni keser
  maxDraftsPerDay: 12,
  maxDraftsPerDayGemini: 20, // Gemini (ücretsiz) modunda; aiCallsPerDay tavanı yine geçerli
  // Günlük API harcama tavanı (USD): aşılınca o gün yeni ücretli çağrı yapılmaz
  dailyUsd: 4,
  // API harcama tavanı (USD, son 30 gün; bot + video işi birlikte). Kullanıcı kararı (2026-12-28): Claude Max planının aylık API kredisi 100 USD,
  // 10 USD pay bırakıldı. Kredi takvim ayında değil abonelik gününde yenilendiği için son 30 güne bakılır.
  monthlyUsd: 90,
  // Her güne ayrılan en az pay (USD): yoğun günler sonraki günlerin bu payını yiyemez, para ay bitmeden tükenip haber kesilmez (plan.mjs dayLimit)
  dayFloorUsd: 2,
  // Yapay zekâ çağrı tavanı (Claude ya da Gemini; kullanıcı kuralı 2026-11-17: gereksiz çağrı yok, döngü yok)
  aiCallsPerRun: 25,
  // 120 -> 160 (2026-12-23): yazım artık tek pahalı çağrı yerine birkaç ucuz çağrıya bölünüyor (ön eleme, düzeltme); 10 postluk günde 120 yetmiyordu. Para tavanı dailyUsd'dir, değişmedi.
  aiCallsPerDay: 160,
  // Bilgi + araştırma postları günde en fazla
  // Kullanıcı kuralı (2026-11-30, kesin): genel bilgi/stok postu YOK, stok fotoğraf YOK ("işe yaramaz bilgiler ve saçma sapan fotoğraflar").
  // 0 = bilgi/araştırma/stok postu hiç paylaşılmaz. stockPhotos false = Pexels/Pixabay/Openverse/yerel stok kütüphanesi hiç kullanılmaz.
  maxInfoPerDay: 0,
  stockPhotos: false,
  // Doğrulanmış haberin kendi fotoğrafı bulunamazsa kapak kendi çizimimizle çıkar (src/cizim.mjs); günde en çok bu kadar, 0 = kapalı.
  // Haber fotoğraf yüzünden kaybolmasın, yazım ve doğrulama parası boşa gitmesin (24 Aralık 2026: bir çalışmada 2 haber böyle elendi).
  maxArtCoversPerDay: 3,
  maxTakipPerDay: 0, // takip postları kapalı (2026-12-23): 21 taslakta 2 yayın, ikisi de 0 beğeni; taslak parası habere kalsın
  weeklyStat: false, // haftalık katılım istatistiği taslağı kapalı: hiç yayınlanmadı, her salı bir taslak yakıyordu
  minPerDay: 1,
  // Haber yaşı sınırı (saat): bundan eski haber paylaşılmaz
  maxAgeHours: 48,
  coreMaxAgeHours: 72, // çekirdek kaynaklar (FEEDS'te core: true)
  // Bir haberin "şimdi paylaşılır" sayılması için gereken minimum önem puanı (1-10)
  minScore: 7,
  // Günün ilk çalışması (sabah) en az bir paylaşım garanti eder
  morningHour: 9,
  // Her paylaşımın kapağı hikâye (Story) olarak da paylaşılır (erişim); false ile kapatılır
  stories: true,
  // Hikâye yalnızca önemli postlarda ve günde en çok bu kadar (geri sayım ayrı, günde 1)
  maxStoriesPerDay: 2,
  // Yayından sonra her post bir kez daha kontrol edilir (kullanıcı isteği 2026-12-28). Hata bulunursa telefona bildirim gider.
  postAudit: true,
  // true: iki ayrı kontrol de "yanlış" derse post kendiliğinden silinir. Kullanıcı açıkça istemeden açılmaz.
  auditDelete: false,
};

// Seçim (çok aday, kısa çıktı) Sonnet; yazım ve editör kontrolü en iyi Türkçe için Opus.
// Maliyet kararı (2026-11-10): Opus kullanılmaz. Seçim ve ikinci doğrulayıcı Haiku (çok ucuz), yazım ve ana doğrulama Sonnet.
// Kullanıcı kararı (2026-12-19): yazım, editör kontrolü ve ana doğrulama Opus 5.5'e geçti (kredi yeterli). Seçim Haiku'da kalır.
export const MODEL = "claude-haiku-5-5";
export const MODEL_WRITE = "claude-opus-5-5";
// Fiyatlar (USD / milyon token; giriş, çıkış) ve web araması (USD / arama)
export const PRICES = { "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10], "claude-opus-5-5": [4, 20] };
export const WEB_SEARCH_USD = 0.01;

// RSS kaynakları. Metin kopyalanmaz; özet kendi cümlelerimizle yazılır, kaynak belirtilir.
export const FEEDS = [
  // Not: Google News sonuçları alaka sırasıyla gelir ve collect() yalnızca ilk 25 öğeye bakar;
  // bu yüzden sorgulara "when:7d" / "when:14d" eklendi (taze haber öne gelsin). 48 saat filtresi collect'te.
  // Türkiye: resmî kaynaklar (doğrudan RSS)
  { source: "Türkiye Atletizm Federasyonu", url: "https://taf.org.tr/feed/", cat: "kosu", core: true },
  // Spor İstanbul akışı GitHub Actions (yurt dışı IP) üzerinden her çalışmada HATA veriyor; Türkiye dışına kapalı (G12, 2026-11-24)
  // { source: "Spor İstanbul", url: "https://spor.istanbul/feed/", cat: "kosu" },
  // Türkiye: maratonlar, kayıt duyuruları, şehir yarışları
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22%C4%B0stanbul+Maratonu%22+OR+%22%C4%B0stanbul+Yar%C4%B1+Maratonu%22+OR+%22Spor+%C4%B0stanbul%22+when%3A7d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22yar%C4%B1+maratonu%22+OR+%22halk+ko%C5%9Fusu%22+OR+%22maratonu+kay%C4%B1tlar%C4%B1%22+OR+%22maraton+kay%C4%B1tlar%C4%B1%22+when%3A7d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=Runatolia+OR+%22Antalya+Maratonu%22+OR+%22%C4%B0zmir+Maratonu%22+OR+%22Mersin+Maratonu%22+OR+%22Ankara+Yar%C4%B1+Maratonu%22+OR+%22Trabzon+Yar%C4%B1+Maratonu%22+OR+%22Kapadokya+Ultra%22+OR+%22Cappadocia+Ultra%22+when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  // Türkiye: ultra/patika, atletizm, triatlon
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22ultra+maraton%22+OR+%22ultra+trail%22+OR+%22patika+ko%C5%9Fusu%22+OR+%22da%C4%9F+ko%C5%9Fusu%22+OR+%22trail+ko%C5%9Fu%22+-y%C3%BCz%C3%BCc%C3%BC+-y%C3%BCz%C3%BCc%C3%BCs%C3%BC+when%3A7d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=triatlon+OR+%22Ironman+70.3+T%C3%BCrkiye%22+OR+%22Challenge+Turkey%22+OR+duatlon+when%3A7d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  // Türkiye: HYROX, CrossFit (Eurasia/Tirana Throwdown dahil), fonksiyonel/OCR
  { source: "Google News", url: "https://news.google.com/rss/search?q=HYROX+when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "hyrox" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=CrossFit+OR+Throwdown+when%3A7d&hl=tr&gl=TR&ceid=TR:tr", cat: "crossfit" },
  // Dünya: doğrudan RSS
  // Kaldırıldı: Morning Chalk Up (CloudFront 403), crossfit.com/feed (RSS değil, HTML döndürüyor).
  { source: "BOXROX", url: "https://www.boxrox.com/feed/", cat: "crossfit", core: true },
  { source: "The Barbell Spin", url: "https://thebarbellspin.com/feed/", cat: "crossfit", core: true },
  { source: "Rox Lyfe", url: "https://roxlyfe.com/feed/", cat: "hyrox", core: true },
  { source: "Runner's World", url: "https://www.runnersworld.com/rss/all.xml/", cat: "kosu" , foreign: true },
  { source: "iRunFar", url: "https://www.irunfar.com/feed", cat: "kosu" , foreign: true },
  { source: "Triathlete", url: "https://www.triathlete.com/feed/", cat: "kosu" , foreign: true },
  { source: "Trail Runner", url: "https://trailrunnermag.com/feed/", cat: "kosu" , foreign: true },
  // { source: "ScienceDaily", url: "https://www.sciencedaily.com/rss/health_medicine/fitness.xml", cat: "fonksiyonel" }, // bilgi postu kapalı (kullanıcı kuralı 2026-11-30)
  // Dünya: HYROX, CrossFit, fonksiyonel yarışlar
  { source: "Google News", url: "https://news.google.com/rss/search?q=HYROX+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "hyrox" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22CrossFit+Games%22+OR+%22CrossFit+Open%22+OR+%22CrossFit+Semifinals%22+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "crossfit" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22World+Fitness+Project%22+OR+%22Rogue+Invitational%22+OR+Wodapalooza+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "crossfit" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22Spartan+Race%22+OR+%22OCR+World+Championships%22+OR+%22DEKA%22+fitness+when%3A14d&hl=en-US&gl=US&ceid=US:en", cat: "fonksiyonel" },
  // Dünya: koşu, ultra, triatlon (World Athletics ve World Triathlon'un RSS'i yok/eski; site: sorgusu kullanılıyor)
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22marathon+world+record%22+OR+%22World+Marathon+Majors%22+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "kosu" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=UTMB+OR+%22ultra-trail%22+OR+ultramarathon+OR+%22Western+States+100%22+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "kosu" , foreign: true },
  { source: "Google News", url: "https://news.google.com/rss/search?q=IRONMAN+triathlon+OR+%22IRONMAN+70.3%22+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "kosu" , foreign: true },
  // Kürek, triatlon, spor bilimi (RSS olarak doğrulandı)
  // { source: "mysportscience", url: "https://www.mysportscience.com/blog-feed.xml", cat: "genel" }, // bilgi postu kapalı (kullanıcı kuralı 2026-11-30)
  // { source: "ScienceDaily", url: "https://www.sciencedaily.com/rss/health_medicine/sports_medicine.xml", cat: "genel" }, // bilgi postu kapalı (kullanıcı kuralı 2026-11-30)
  // Türkiye: yerel ve amatör yarışlar
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22ultra%20trail%22%20OR%20%22trail%20ko%C5%9Fusu%22%20OR%20%22do%C4%9Fa%20ko%C5%9Fusu%22%20when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "doga" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22yar%C4%B1%20maratonu%22%20when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22granfondo%22%20OR%20%22gran%20fondo%22%20when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "bisiklet" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22k%C3%BCrek%20yar%C4%B1%C5%9F%C4%B1%22%20OR%20%22k%C3%BCrek%20%C5%9Fampiyonas%C4%B1%22%20OR%20%22deniz%20k%C3%BCre%C4%9Fi%22%20when%3A30d&hl=tr&gl=TR&ceid=TR:tr", cat: "su" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22a%C3%A7%C4%B1k%20su%22%20y%C3%BCzme%20yar%C4%B1%C5%9F%C4%B1%20when%3A30d&hl=tr&gl=TR&ceid=TR:tr", cat: "su" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=duatlon%20OR%20aquatlon%20OR%20%22triatlon%20yar%C4%B1%C5%9F%C4%B1%22%20when%3A30d&hl=tr&gl=TR&ceid=TR:tr", cat: "kosu" },
  // Hibrit fitness yarışları (ATHX, DEKA, HYROX benzeri) ve OCR
  { source: "Google News", url: "https://news.google.com/rss/search?q=ATHX%20OR%20%22hibrit%20fitness%22%20OR%20%22hybrid%20fitness%20yar%C4%B1%C5%9F%C4%B1%22%20OR%20%22Spartan%20Race%22%20OR%20%22fonksiyonel%20antrenman%22%20OR%20%22hibrit%20antrenman%22%20when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "fonksiyonel" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=ATHX%20OR%20%22hybrid%20fitness%20race%22%20OR%20%22hybrid%20racing%22%20OR%20%22DEKA%20FIT%22%20OR%20%22fitness%20racing%22%20when%3A14d&hl=en-US&gl=US&ceid=US:en", cat: "fonksiyonel" },
  // Federasyon ve yakın bölge yarışları (2026-12-20 beyin fırtınası: Codex + Antigravity)
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22Triatlon%20Federasyonu%22%20OR%20%22K%C3%BCrek%20Federasyonu%22%20OR%20%22T%C3%BCrkiye%20K%C3%BCrek%20%C5%9Eampiyonas%C4%B1%22%20OR%20%22T%C3%BCrkiye%20Triatlon%20%C5%9Eampiyonas%C4%B1%22%20OR%20%22Ergo%20Fest%22%20OR%20ergometre%20when%3A14d&hl=tr&gl=TR&ceid=TR:tr", cat: "su" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22Athens%20Throwdown%22%20OR%20%22Tirana%20Throwdown%22%20OR%20%22Belgrade%20Games%22%20OR%20%22Varna%20Throwdown%22%20OR%20%22Bulgaria%20Throwdown%22%20OR%20%22Black%20Sea%20Games%22%20OR%20%22HYROX%20Istanbul%22%20OR%20%22HYROX%20Athens%22%20when%3A30d&hl=en-US&gl=US&ceid=US:en", cat: "crossfit" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22indoor%20rowing%22%20OR%20%22Concept2%22%20OR%20%22World%20Rowing%20Indoor%22%20OR%20%22ergometer%22%20rowing%20when%3A30d&hl=en-US&gl=US&ceid=US:en", cat: "su" },
  // Antrenörlük / hakemlik kursları (CrossFit L1-L2, HYROX antrenör eğitimleri)
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22CrossFit%20Level%201%22%20OR%20%22CrossFit%20L1%22%20OR%20%22CrossFit%20Level%202%22%20OR%20%22HYROX%20Coach%22%20OR%20%22HYROX%20antren%C3%B6r%22%20OR%20%22antren%C3%B6rl%C3%BCk%20kursu%22%20CrossFit%20OR%20HYROX%20when%3A30d&hl=tr&gl=TR&ceid=TR:tr", cat: "crossfit" },
  { source: "Google News", url: "https://news.google.com/rss/search?q=%22CrossFit%20Level%201%20Certificate%20Course%22%20OR%20%22HYROX%20Master%20Trainer%22%20OR%20%22HYROX%20Coach%20Certification%22%20OR%20%22HYROX%20Academy%22%20when%3A30d&hl=en-US&gl=US&ceid=US:en", cat: "hyrox" },
  // Spor bilimi
  // { source: "Google News", url: "https://news.google.com/rss/search?q=exercise+study+endurance+OR+%22strength+training%22+study+when%3A7d&hl=en-US&gl=US&ceid=US:en", cat: "fonksiyonel" }, // bilgi postu kapalı (kullanıcı kuralı 2026-11-30)
];

// Stok (kalıcı bilgi) post konuları: haber çıkmayan günlerde sırayla paylaşılır. Her biri kaynaklı yazılır.
// Liste bitince başa dönülür; yeni konu eklemek için buraya satır ekle.
export const STOCK_TOPICS = [
  { id: "ilk-10k", cat: "kosu", title: "İlk 10K koşunuzdan önce yapmanız gerekenler", brief: "İlk 10 km halk koşusuna katılacak amatör için: kayıt ve göğüs numarası teslimi, son hafta antrenman azaltma, yarış sabahı beslenme ve ısınma, tempo planı, yarış günü kontrol listesi (TAF yol koşusu kuralları, spor beslenmesi kılavuzları ve güvenilir koşu kaynakları)" },
  { id: "ilk-crossfit-yarisi", cat: "crossfit", title: "İlk CrossFit yarışmanızdan önce bilmeniz gerekenler", brief: "İlk throwdown ya da takım yarışmasına girecek amatör için: hareket standartları ve hakemlik (no rep), ısınma alanı, workout'lar arası toparlanma ve beslenme, yanınıza alacaklarınız (CrossFit resmî hakem kursu/kural kaynakları)" },
  { id: "ilk-hyrox", cat: "hyrox", title: "İlk HYROX yarışınızdan önce yapmanız gerekenler", brief: "İlk HYROX'una girecek sporcu için: istasyon sırası ve standartlar, Roxzone, tempo stratejisi, yarış günü kontrol listesi (HYROX resmî kural kitabı)" },
  { id: "ilk-trail", cat: "doga", title: "İlk trail koşunuzdan önce bilmeniz gerekenler", brief: "İlk patika/trail yarışına girecek koşucu için: parkur uzunluğu ve irtifa farkı, zorunlu malzeme, ayakkabı seçimi, kontrol noktaları ve zaman sınırları (cut-off), inişte ve çıkışta tempo (ITRA ve organizatör kuralları)" },
  { id: "ilk-yari-maraton", cat: "kosu", title: "10K'dan yarı maratona geçiş", brief: "10K koşan amatörün ilk yarı maratonuna hazırlanması: haftalık hacim artışı, uzun koşu, yarışta su ve enerji alımı, yarış öncesi azaltma (araştırmalar ve antrenman kılavuzları)" },
  { id: "yaris-gunu-beslenme", cat: "bilim", title: "Yarış sabahı ne yemeli?", brief: "Kısa (5-10K) ve uzun (yarı maraton ve üstü) yarışlar ile HYROX/CrossFit yarış günü için yarış öncesi öğün zamanlaması ve karbonhidrat miktarı (ISSN ve ACSM spor beslenmesi önerileri)" },
  { id: "run-ultra-trail", cat: "doga", title: "Trail ve ultra yarışlarında zorunlu malzeme", brief: "Trail ve ultra yarışlarında istenen zorunlu malzeme listesi ve ITRA/UTMB puan sistemi (resmî kaynaklar)" },
  { id: "run-pace", cat: "kosu", title: "Hedef süreye göre maraton temposu", brief: "Maraton ve yarı maratonda hedef süreye göre kilometre temposu hesabı ve negatif split stratejisi (araştırmalar ve antrenman kaynakları)" },
  { id: "hyrox-format", cat: "hyrox", title: "HYROX formatı: 8 km koşu + 8 istasyon", brief: "HYROX yarışının yapısı, istasyonların sırası, mesafeler ve tekrarlar (resmî kural kitabına göre)" },
  { id: "hyrox-roxzone", cat: "hyrox", title: "Roxzone nedir, neden süre kaybettirir?", brief: "Roxzone tanımı ve yarış süresine etkisi" },
  { id: "hyrox-wallball", cat: "hyrox", title: "HYROX wall ball standartları", brief: "Top ağırlıkları, hedef yükseklikleri ve geçerli tekrar kuralları" },
  { id: "crossfit-open", cat: "crossfit", title: "CrossFit Open nedir, nasıl katılınır?", brief: "Open formatı, kayıt süreci, skor gönderme ve Türkiye'den katılım" },
  { id: "crossfit-girls", cat: "crossfit", title: "Benchmark WOD'lar: Fran, Grace, Helen", brief: "Klasik benchmark antrenmanlarının içeriği ve neden ölçüt olarak kullanıldıkları" },
  { id: "crossfit-hero", cat: "crossfit", title: "Hero WOD geleneği ve Murph", brief: "Hero WOD'ların ortaya çıkışı ve Murph antrenmanının içeriği" },
  { id: "run-zone2", cat: "kosu", title: "Zone 2 antrenmanı nedir?", brief: "Düşük yoğunluklu dayanıklılık antrenmanının fizyolojisi ve bilimsel kanıtları" },
  { id: "run-8020", cat: "kosu", title: "80/20 yoğunluk dağılımı", brief: "Elit dayanıklılık sporcularında polarize antrenman araştırmaları" },
  { id: "run-taper", cat: "kosu", title: "Yarış öncesi taper", brief: "Yarıştan önce antrenman yükünü azaltmanın bilimsel temelleri" },
  { id: "run-carb", cat: "kosu", title: "Maraton öncesi karbonhidrat yükleme", brief: "Karbonhidrat yüklemenin performansa etkisi ve spor beslenmesi kılavuzlarındaki öneriler" },
  { id: "run-shoes", cat: "kosu", title: "Koşu ayakkabısının ömrü", brief: "Ayakkabı ömrü ve yaralanma riskiyle ilgili araştırmalar" },
  { id: "run-tr-marathons", cat: "kosu", title: "Türkiye'nin uluslararası maratonları", brief: "Türkiye'de düzenlenen uluslararası maraton ve yarı maratonlar (İstanbul, Antalya Runatolia vb.) ve parkur özellikleri" },
  { id: "sci-protein", cat: "bilim", title: "Sporcular ne kadar protein almalı?", brief: "ISSN pozisyon bildirisine göre günlük protein ihtiyacı ve zamanlama" },
  { id: "kurek-2000", cat: "su", title: "Kürekte 2000 metre standardı", brief: "Olimpik kürek yarış mesafesi, tekne sınıfları ve ergometre testlerinin kullanımı (World Rowing)" },
  { id: "sci-creatine", cat: "bilim", title: "Kreatin: bilimsel olarak ne biliniyor?", brief: "ISSN kreatin pozisyon bildirisi, etkileri ve güvenliği" },
  { id: "sci-caffeine", cat: "bilim", title: "Kafein ve performans", brief: "ISSN kafein pozisyon bildirisine göre doz ve zamanlama" },
  { id: "sci-sleep", cat: "bilim", title: "Uyku ve toparlanma", brief: "Uykunun sporcu performansı ve toparlanma üzerindeki etkisine dair araştırmalar" },
  { id: "sci-hydration", cat: "bilim", title: "Antrenmanda sıvı ve elektrolit", brief: "ACSM sıvı alımı önerileri ve terlemeyle kayıp" },
  { id: "sci-warmup", cat: "bilim", title: "Doğru ısınma nasıl yapılır?", brief: "Dinamik ısınmanın performans ve yaralanma riskine etkisi (araştırmalar)" },
  { id: "sci-vo2max", cat: "kosu", title: "VO2max nedir, nasıl gelişir?", brief: "VO2max tanımı ve geliştirmeye yönelik antrenman yöntemlerinin kanıtları" },
  { id: "func-kettlebell", cat: "fonksiyonel", title: "Kettlebell swing: teknik ve faydaları", brief: "Kettlebell swing tekniği ve araştırmalardaki etkileri" },
  { id: "func-hybrid", cat: "fonksiyonel", title: "Hibrit antrenman: kuvvet ve dayanıklılık birlikte", brief: "Eş zamanlı antrenman (concurrent training) etkisi üzerine araştırmalar" },
  { id: "tri-distances", cat: "kosu", title: "Triatlon mesafeleri: Sprint'ten Ironman'e", brief: "Resmî triatlon mesafeleri (World Triathlon, IRONMAN)" },
  { id: "ocr-spartan", cat: "fonksiyonel", title: "Spartan Race formatları", brief: "Sprint, Super, Beast mesafeleri ve engel cezaları (resmî kurallar)" },
];
