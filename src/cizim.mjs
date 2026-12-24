// Fotoğrafsız kapak çizimleri: doğrulanmış haberin kendi fotoğrafı bulunamadığında stok ya da alakasız fotoğraf yerine
// spor dalını anlatan kendi çizimimiz kullanılır. Çizimde yazı, marka, sayı ve kişi yoktur; bilgi taşımaz.
// Alan: 1080x1350; çizim üst yarıda (y 150-640) durur, altı koyu kalır ve başlık oraya gelir.
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";

const W = 1080, H = 1350;
const C = { ink: "#0e0f12", ink2: "#15171c", cell: "#1d1f25", line: "#3a3c43", gray: "#5c5e65", t3: "#8e897f", t2: "#cfc9be", paper: "#f3efe7", red: "#e8321e" };
const cz = (d, renk = C.paper, w = 9, ek = "") => `<path d="${d}" fill="none" stroke="${renk}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${ek}/>`;
const da = (x, y, r, dolgu, renk = "none", w = 0) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${dolgu}" stroke="${renk}" stroke-width="${w}"/>`;
const kare = (x, y, w, h, r, dolgu, renk = C.paper, k = 8) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${dolgu}" stroke="${renk}" stroke-width="${k}"/>`;
const yer = (y) => cz(`M0 ${y}H${W}`, C.line, 6);

const CIZIM = {
  // Halter: önde büyük plaka, bar sola uzanır
  halter: () => `${cz("M-20 402H520", C.gray, 26)}${cz("M-20 396H520", C.t2, 7)}${kare(372, 262, 54, 280, 16, C.cell, C.gray, 8)}${kare(438, 222, 60, 360, 18, C.ink2, C.t3, 8)}
    ${da(760, 402, 262, C.ink2, C.paper, 12)}${da(760, 402, 222, "none", C.line, 6)}${da(760, 402, 176, "none", C.red, 26)}${da(760, 402, 128, "none", C.line, 6)}${da(760, 402, 74, C.cell, C.t2, 9)}${da(760, 402, 30, C.ink, C.paper, 9)}
    ${cz("M592 232A242 242 0 0 1 700 166M928 572A242 242 0 0 1 820 638", C.t3, 8)}`,
  // Jimnastik halkaları
  halka: () => [[430, 3], [806, -4]].map(([x, a]) => `<g transform="rotate(${a} ${x} -400)">${cz(`M${x - 13} -40V330M${x + 13} -40V330`, C.gray, 8)}${kare(x - 26, 214, 52, 40, 6, C.red, C.red, 4)}${da(x, 452, 122, "none", C.t3, 42)}${da(x, 452, 122, "none", C.paper, 26)}${cz(`M${x - 88} 368A122 122 0 0 1 ${x + 20} 332`, "#ffffff", 7, 'opacity="0.9"')}</g>`).join(""),
  // Kutu ve kettlebell
  kutu: () => `${yer(624)}${kare(128, 302, 420, 320, 10, C.ink2)}${cz("M128 302L200 236H620L548 302M620 236V552L548 622", C.paper, 8)}${cz("M150 324L526 600M526 324L150 600", C.line, 7)}${kare(276, 430, 124, 44, 22, C.ink, C.red, 8)}
    ${da(806, 512, 112, C.cell, C.paper, 10)}${cz("M738 430C716 300 742 248 806 248C870 248 896 300 874 430", C.paper, 32)}${cz("M738 430C716 300 742 248 806 248C870 248 896 300 874 430", C.ink2, 14)}${da(806, 520, 56, "none", C.red, 12)}${cz("M728 470A96 96 0 0 1 770 424", C.t2, 8)}`,
  // Kızak: şeritli zeminde itiş
  kizak: () => `<path d="M0 640L330 500H750L1080 640Z" fill="${C.ink2}"/>${cz("M0 640L330 500M1080 640L750 500M360 640L450 500M720 640L630 500", C.line, 6)}
    ${cz("M250 586H850M250 586Q212 582 198 540M850 586Q888 582 902 540", C.paper, 20)}${kare(330, 520, 420, 48, 8, C.cell)}${cz("M392 520V196M688 520V196M392 250H688", C.paper, 18)}${da(392, 190, 16, C.red)}${da(688, 190, 16, C.red)}
    ${[0, 1, 2].map((i) => kare(432, 470 - i * 58, 216, 48, 12, i === 1 ? C.red : C.ink2, i === 1 ? C.red : C.t2, 7)).join("")}${cz("M930 330H1030M996 296L1030 330L996 364M930 420H1000M966 386L1000 420L966 454", C.gray, 10)}`,
  // Duvar topu ve hedef
  top: () => `${cz("M150 120V640", C.line, 6)}${cz("M930 120V640", C.line, 6)}${da(540, 268, 128, "none", C.paper, 11)}${da(540, 268, 78, "none", C.red, 16)}${da(540, 268, 24, C.red)}
    ${cz("M330 636Q300 420 452 330M750 636Q780 420 628 330", C.gray, 8, 'stroke-dasharray="4 26"')}${da(540, 540, 100, C.cell, C.paper, 11)}<path d="M446 508Q540 538 634 508V574Q540 604 446 574Z" fill="${C.red}"/>${cz("M500 450Q492 484 494 520M580 450Q588 484 586 520M494 588Q492 612 502 630M586 588Q588 612 578 630", C.t3, 7)}`,
  // Pist: kulvarlar
  pist: () => `${[0, 1, 2, 3, 4, 5].map((i) => cz(`M-40 ${612 - i * 62}H470C${760 - i * 6} ${612 - i * 62} ${1010 - i * 64} ${470 - i * 44} ${1010 - i * 64} ${190 - i * 20}V60`, i === 2 ? C.red : i % 2 ? C.t3 : C.paper, i === 2 ? 16 : 8)).join("")}
    ${cz("M150 640V276", C.paper, 12)}${cz("M178 640V276", C.gray, 6)}`,
  // Kronometre
  sure: () => `${da(700, 416, 230, C.ink2, C.paper, 14)}${Array.from({ length: 60 }, (_, i) => { const a = (i * Math.PI) / 30, b = i % 5 === 0; return cz(`M${(700 + Math.sin(a) * (b ? 172 : 188)).toFixed(1)} ${(416 - Math.cos(a) * (b ? 172 : 188)).toFixed(1)}L${(700 + Math.sin(a) * 204).toFixed(1)} ${(416 - Math.cos(a) * 204).toFixed(1)}`, b ? C.paper : C.gray, b ? 9 : 4); }).join("")}
    <path d="M700 416L700 226A190 190 0 0 1 864.5 511Z" fill="${C.red}" opacity="0.24"/>${cz("M700 416L858 508", C.red, 14)}${cz("M700 416V268", C.paper, 11)}${da(700, 416, 21, C.red)}${kare(668, 134, 64, 46, 10, C.cell)}${cz("M646 124H754M874 226L908 192", C.paper, 20)}
    ${cz("M60 300H390M130 380H420M40 460H400M150 540H430", C.line, 14)}${cz("M250 380H420M300 460H400", C.red, 14)}`,
  // Dağ ve patika
  dag: () => `${da(764, 306, 116, C.red)}<path d="M-40 640L250 300L372 430L560 196L860 520L950 440L1120 640Z" fill="${C.ink2}"/>${cz("M-40 640L250 300L372 430L560 196L860 520L950 440L1120 640", C.paper, 11)}${cz("M482 292L540 330L582 290L640 346L672 318M206 352L250 378L298 352", C.t2, 8)}
    ${cz("M430 640C560 596 380 552 486 508C580 470 500 424 552 380", C.red, 10, 'stroke-dasharray="26 22"')}`,
  // Dalga ve kulvar (su sporları, kürek)
  dalga: () => `${[0, 1, 2, 3, 4].map((i) => cz(`M-60 ${300 + i * 76}q45 -46 90 0t90 0t90 0t90 0t90 0t90 0t90 0t90 0t90 0t90 0t90 0t90 0t90 0`, i === 2 ? C.red : i % 2 ? C.gray : C.paper, i === 2 ? 15 : 9)).join("")}`,
};
const DAL = {
  crossfit: ["halter", "halka", "kutu"], kuvvet: ["halter", "kutu"], olimpik: ["halter", "sure"],
  hyrox: ["kizak", "top", "sure"], fonksiyonel: ["kutu", "kizak", "top"],
  kosu: ["pist", "sure"], yaris: ["pist", "sure"], doga: ["dag", "sure"], su: ["dalga", "sure"],
};

const zemin = () => {
  let s = `<defs><radialGradient id="isik" gradientUnits="userSpaceOnUse" cx="640" cy="390" r="760"><stop offset="0" stop-color="${C.red}" stop-opacity="0.2"/><stop offset="1" stop-color="${C.red}" stop-opacity="0"/></radialGradient>
    <linearGradient id="alt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.ink}" stop-opacity="0"/><stop offset="1" stop-color="${C.ink}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="${C.ink}"/>`;
  for (let y = 0; y <= H; y += 90) s += `<path d="M0 ${y}H${W}" stroke="#181a1f" stroke-width="2"/>`;
  for (let x = 0; x <= W; x += 90) s += `<path d="M${x} 0V${H}" stroke="#181a1f" stroke-width="2"/>`;
  return `${s}<rect width="${W}" height="${H}" fill="url(#isik)"/>`;
};

/** Spor dalına uygun çizimler; son kullanılan (used: eskiden yeniye "cizim:..." kimlikleri) en sona atılır, art arda aynı kapak çıkmaz */
export function cizimSec(category, used = []) {
  const liste = DAL[category] ?? ["sure", "kutu"], son = (ad) => used.lastIndexOf(`cizim:${ad}`);
  return [...liste].sort((a, b) => son(a) - son(b))[0];
}

/** Fotoğrafı olmayan haber için kapak görseli. Döner: renderPost'un beklediği biçimde { id, art, buf } */
export async function haberCizimi(category, used = []) {
  const ad = cizimSec(category, used);
  // plain: çizimsiz zemin; etkinliğin büyük logosu kapağa konduğunda kullanılır
  const [buf, plain] = await Promise.all([CIZIM[ad](), ""].map((ic) => sharp(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${zemin()}${ic}<rect x="0" y="520" width="${W}" height="200" fill="url(#alt)"/><rect x="0" y="719" width="${W}" height="${H - 719}" fill="${C.ink}"/></svg>`, { fitTo: { mode: "width", value: W }, font: { loadSystemFonts: false } }).render().asPng()).jpeg({ quality: 92 }).toBuffer()));
  return { id: `cizim:${ad}`, art: true, buf, plain, source: "", credit: "" };
}
export const CIZIMLER = Object.keys(CIZIM);

// ---- Ne zaman kullanılır: yalnızca doğrulanmış haberde ve günde en çok max kez. Sporcu haberinde kullanılmaz:
// orada kapak sporcunun ya da etkinliğin kendi fotoğrafı olmak zorunda (kullanıcı kuralı).
const TUR = ["haber", "duyuru", "takip"];
const cizimli = (p) => (p.photos ?? []).filter((id) => String(id).startsWith("cizim:"));
/** Yayınlanmış postlardaki çizim kimlikleri, eskiden yeniye */
export const cizimGecmisi = (posts) => (posts ?? []).flatMap(cizimli);
/** O gün yayında olan çizimli post sayısı (denetimde silinen post sayılmaz) */
export const cizimSayisi = (posts, day) => (posts ?? []).filter((p) => p.day === day && !p.deleted && cizimli(p).length).length;
export const cizimOlur = (post, kind, posts, day, max) => TUR.includes(kind) && !post.noArt && !post.athleteName && !post.athleteInstagram && cizimSayisi(posts, day) < (max ?? 0);
/** Fotoğraf kuralının çizimli hali: sorun yoksa "" */
export function cizimKurali(post, photos, kind) {
  if (!photos.every((p) => p.art)) return "kendi çizimimiz ile fotoğraf karışmış";
  if (post.athleteName || post.noArt) return `sporcu haberi (${post.athleteName || "adı düzeltmede silindi"}) çizimle paylaşılmaz`;
  return TUR.includes(kind) ? "" : `${kind || "bu"} postu çizimle paylaşılmaz`;
}
