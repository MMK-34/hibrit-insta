// Instagram haber sinyali kapısı testi (src/ig-watch.mjs igNewsSignal). Çalıştır: node scripts/ig-signal-test.mjs
import { igNewsSignal } from "../src/ig-watch.mjs";
const cases = [
  ["Parkurda paylaşılan keyifli anlar, kocaman gülümsemeler ve unutulmaz bir gün. Teşekkürler Bodrum!", false],
  ["Küçük koşucular, büyük heyecan! 🧒👧 Çocuk koşumuzda minikler çok eğlendi.", false],
  ["PREPARATI ALL’ISCRIZIONE 🔥 Something big is coming. Stay tuned!", false],
  ["New year, new trails, new challenge. Who is ready for Kaçkar?", false],
  ["THE ROAD BACK IS NEVER EASY. THE FINISH LINE IS WORTH IT.", false],
  ["Sabah antrenmanından kareler, enerjiniz için teşekkürler ekip 💪 4.5 km koşu yaptık", false],
  ["You had the cheaper option. Now it is gone. See you on the floor!", false],
  ["Mark your calendar! Athens Throwdown 2027 will take place on 14-16 May at the Olympic venue.", true],
  ["Only 3 weeks left until registration closes for Athens Throwdown!", true],
  ["Kayıtlar açıldı! Eurasia Throwdown 2027 için yerinizi ayırtın.", true],
  ["🔥 WE ARE THE CHAMPIONS 🔥 Team Wolf Haven won the team division", true],
  ["Workout 1 is released! 21-15-9 thrusters and pull-ups for the online qualifier.", true],
  ["Etkinlik 12.04.2027 tarihinde İzmir'de yapılacak, detaylar yakında", true],
  ["HYROX LONDON OLYMPIA 2027 | PUBLIC LAUNCH IS LIVE. Tickets available now", true],
  ["Geçen yıl 180’den fazla sporcu buradaydı. 7 Mart'ta yine Ankara'dayız!", true],
  ["Event date: 2027-04-12, venue to be announced soon", true],
  ["Sporcumuz 2:08:15 ile birinci oldu, tebrikler!", true],
  ["Hava koşulları nedeniyle yarışımız ertelendi.", true],
  ["Bu akşam 19:00'da ortak antrenman var, herkesi bekliyoruz 💪", false],
  ["We know you love this place. Deliver your best every day!", false],
  ["Yeni yarışımız Kasım 2027'de Antalya'da!", true],
  ["Takımımız kürsüye çıktı, 3 madalya ile döndük", true],
];
let bad = 0;
for (const [c, want] of cases) { const got = igNewsSignal(c); if (got !== want) { bad++; console.log(`YANLIŞ (beklenen ${want}):`, c); } }
console.log(`igNewsSignal: ${cases.length - bad}/${cases.length} doğru`);
process.exit(bad ? 1 : 0);
