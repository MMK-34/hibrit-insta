# Elle (Claude Code) haber postu hazırlama

API kredisi yokken ya da bot duraklatılmışken postlar Claude Code oturumunda hazırlanır, `state/manual-queue.json` sırasına konur.
Bulut bot (post.yml, saatte bir) sırası gelen postu Claude API çağırmadan paylaşır.

## Akış
1. `node manual/cands.mjs` → aday haberler + bugün paylaşılanlar + son 40 başlık + sıra.
2. 1-2 haber seç (kurallar aşağıda). `node manual/fetch.mjs <url> ...` → `manual/work/s{k}.txt` metin, `i{k}-{n}.jpg` fotoğraflar.
3. Metni oku. Postu YALNIZCA bu metindeki bilgilerle yaz. Fotoğraflara bak (Read), haberin kendi fotoğrafını seç.
4. `manual/work/posts.json` yaz (biçim aşağıda), `node manual/make.mjs` → `out/manual/<id>/` çizimler; görsellere bak.
5. Doğrulama: her ad/tarih/sayı kaynak metinde geçiyor mu; kural ihlali var mı. Sorun yoksa:
   `GH_REPO=MMK-34/hibrit-insta GH_TOKEN=$(gh auth token) node manual/make.mjs --publish`
6. `git add state/manual-queue.json && git commit -m "..." && git pull --rebase && git push`

## Kurallar (kullanıcının kesin kuralları)
- Odak: CrossFit, HYROX, ATHX, hibrit fitness; Türkiye'deki yarışlar ve Türk sporcular öncelikli. Dünyadaki büyük CrossFit/HYROX yarışları da haberdir.
- ATHX: yurt dışındaki ATHX yarışları paylaşılmaz; yalnızca Türkiye'de olursa (kullanıcı kararı, 2026-11-10).
- Koşu: yalnızca büyük/popüler yarışlar (İstanbul Maratonu, Runtalya, Mersin/Antalya/İzmir maratonları, Kapadokya, Kaçkar, Uludağ, Likya, Bodrum, maraton majorları) ve olağanüstü rekorlar. Belediye/halk koşuları ve küçük yerel koşular YOK.
- Kurslar (CrossFit L1/L2, HYROX antrenör vb.) YALNIZCA Türkiye'de olduğunda.
- Salonlar: yalnızca Wolf Haven; salon içi yarışmalar yok.
- Yarış kategorisi/divizyon adı ASLA yazılmaz (Beginner, Scaled, RX, Elite, Masters, Pro, Doubles...). Ücret/fiyat yazılmaz. Şapkalı harf yok (hala, resmi).
- Yalnızca kaynak metinde olan bilgi; tahmin, yorum, abartı, övgü sıfatı yok. Haber kanalı dili, en fazla 1 ünlem.
- Kişi adı: yalnızca haberin kendisi olan sporcu(lar) ve sonuç sıralaması.
- BAŞLIK (kullanıcı kuralı 2026-11-11): Kapak başlığında ve caption'ın ilk satırında yabancı sporcu adı YAZILMAZ; branş ve olay yazılır ("Yarı maratonda yeni dünya rekoru onaylandı", "HYROX Birmingham'da kadınlarda kazanan belli oldu"). Ad ayrıntı slaytında ve caption gövdesinde geçer. İstisna: Türk sporcular.
- Fotoğraf: etkinlik haberinde o etkinliğin kendi fotoğrafı; sporcu haberinde o sporcunun fotoğrafı; ilgisiz fotoğraf yok. Son 10 postta kullanılan fotoğraf tekrar yok. Marka belirgin görünüyorsa caption'a "Reklam / Tanıtım" satırı.
- Fotoğraf seçimi (kullanıcı kuralı 2026-11-28): yüz bulanıklaştırma/sansür YOK. Temiz yarış karesi seç; üzerine basılmış tasarım yazısı (slogan, başlık, tarih) olan görsel kullanma. Fotoğraf zayıfsa başlık okunur kalsın diye çizimi kontrol et.
- Tekrar kontrolü: post hazırlamadan önce `state/posted.json` içinde aynı etkinliği ara (bot DM ihbarlarını kendisi işler; 2026-11-28 X Challenge iki kez çıktı). Ararken düz alt dize kullan, `?` gibi kalıp karakterleri değil. Bot da hazır sırayı yayından önce tekrar kontrolünden geçirir; bilerek hazırlanan ikinci post (ör. aynı gün sonuç) için posts.json öğesine `"allowRepeat": true` yaz.
- Günde en çok 10 post (bot + elle toplam). BİLGİ POSTU YOK ve STOK FOTOĞRAF YOK (kullanıcı kuralı 2026-11-30, kesin: "işe yaramaz bilgiler ve saçma sapan fotoğraflar yüklemekten vazgeç"). Her fotoğraf anlatılan olayın ya da sporcunun kendisinden olmalı; yoksa post hazırlanmaz. Aynı haberi tekrar etme (son 40 başlığa bak).
- Caption: 1. satır haberin kendisi (≤70 karakter); 2. satır bağlam; 2-4 kısa paragraf; habere özgü tek soru; caption soruyla biter.
  Çağrı cümlesi YOK (kullanıcı kuralı 2026-11-25): "arkadaşına gönder", "ona gönder", "kaydet", "etiketle", "takip et", "paylaş" yazılmaz.
  Link, URL, @kullanıcı adı yok; "Kaynak:" satırını yazma (sistem ekler).
- Karoselde her slaytın fotoğrafı farklı ve konuyla ilgili olmalı (kullanıcı kuralı 2026-11-11): kapakta etkinliğin/sporcunun kendi fotoğrafı, sonra aynı etkinliğin diğer fotoğrafları (kaynak sayfa, organizatörün Instagram'ı). Yazılı afiş ve stok KULLANMA (2026-11-22 kesin kural: anlatılan olayın kendi görüntüsü dışında görüntü yok; aynı etkinliğin geçmiş yıllardaki fotoğrafları kullanılabilir); yetmezse kalan slaytlar fotoğrafsız kalır (posts.json photos sırası = slayt sırası). Tekrar eden fotoğraf yasak.
- HIZ (kullanıcı kuralı 2026-11-14): Amaç olan haberi hızlı yayınlamak. Haber hazır olunca publishAt = şimdiki TR saati, sıraya al, push et ve `gh workflow run post.yml` ile hemen yayınlat (bot çalışma başına zamanı gelmiş en çok 3 postu atar). Günlük sınır 10; sırf sınır diye haber kaydırılmaz.
- YAYIN SAATİ (kesin kural, 2026-11-14): Bot yalnızca TR 07:40-22:40 arasında saat başı :40'ta çalışır. publishAt 07:00-22:30 arasında olmalı; make.mjs aralık dışını reddeder. Gece yayını planlama.
- TÜRKİYE TESTİ (kullanıcı kuralı 2026-11-13, her haber için zorunlu): "Türkiye'de CrossFit, HYROX, koşu ya da hibrit fitnessla ilgilenen biri bu haberi görmek ister, merak eder mi?" Cevap net evet değilse haberi seçme. Evet olanlar: Türkiye'deki yarışlar ve kayıtlar, Türk sporcular, Türkiye'den gidilen yakın yarışlar (Tiran, Atina, Sofya, Dubai), dünyanın en büyük etkinlikleri (CrossFit Games, HYROX Dünya Şampiyonası, büyük maratonlar), rekorlar ve sıra dışı yarış formatları (bunlar haber olarak; genel bilgi postu yok, 2026-11-30). Hayır olanlar: yabancı şirket, ürün, sponsorluk ve iş ortaklığı haberleri; ticari tur, gemi, otel ve kamp tanıtımları; Türkiye'den katılımı olmayan küçük yerel etkinlikler; sektör ve pazar haberleri. Haber Türkiye'yi doğrudan ilgilendirmek zorunda değil: "bak, Fransa'da gençler için ayrı bölüm açmışlar" gibi Türkiye'deki sporcunun merakını çeken, ilham veren ya da kıyas yapacağı gelişmeler de evet sayılır.
- AÇIKLAYICI OL (kullanıcı kuralı 2026-11-11): Az bilinen bir yarış, seri ya da kuruluş (WFP, ATHX, UTMB, Wodapalooza vb.) geçiyorsa caption'da 1-2 cümleyle ne olduğunu açıkla ("WFP nedir? ..."); bilgi kaynaktan ya da kuruluşun resmî sitesinden alınır.
- Konum rozeti: `country` (Türkçe ülke) ve `place` (il/şehir).

## posts.json biçimi
```json
[{ "id": "kisa-benzersiz-id", "publishAt": "2026-11-10T14:30", "kind": "haber|duyuru", "category": "crossfit|hyrox|kosu|fonksiyonel|doga|bisiklet|yaris",
   "sourceName": "Yayıncı adı", "srcUrl": "https://...", "photos": [{ "file": "i0-0.jpg", "credit": "site.com" }],
   "post": { "eventName": "", "country": "Türkiye", "place": "İstanbul", "athleteName": "",
     "slides": [{ "type": "cover", "kicker": "", "title": "", "subtitle": "" }, { "type": "text", "title": "", "bullets": ["", ""] },
                { "type": "stat", "label": "", "value": "" }, { "type": "end", "title": "habere özgü soru" }],
     "caption": "...", "hashtags": ["#...", "#hibritportal"] } }]
```
Slayt sınırları: başlık 100, madde 125, gövde 240, stat değeri 10 karakter. 3-5 slayt.

## Habersiz gün görseli (kullanıcı isteği 2026-12-23)
O gün hiç gönderi çıkmadıysa bot, saat 20:00'den sonraki ilk çalışmada sıradaki habersiz gün görselini paylaşır. Yapay zeka çağrısı harcamaz.
- Kayda `"quiet": true` eklenir. Olağan sıraya karışmaz. publishAt en erken gün, `"until": "YYYY-AA-GG"` son gündür ve zorunludur (yazılmazsa kayıt sıraya alınmaz: aylar sonra eski bilgi çıkmasın). Son günü geçen görsel sıradan kendiliğinden düşer. Slaytta ay ya da gün yazmaz, çünkü çıkacağı gün belli değildir.
- Stok fotoğraf yok: kapağı `manual/cizim.mjs` ile çiz, fotoğraf kaydını `{ "file": "...", "id": "cizim:...", "credit": "Hibrit Portal", "art": true }` olarak yaz.
- Sıraya almadan önce görseli kullanıcıya göster ve onayını al. Videolar her zaman önce kullanıcı onayına gider.
