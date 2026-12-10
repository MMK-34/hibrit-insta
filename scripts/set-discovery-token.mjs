// Yeni IG_DISCOVERY_TOKEN'ı kaydeder: kullanıcı Graph API Explorer'dan aldığı (uzatılmış) kullanıcı token'ını yapıştırır.
// Betik: sayfa token'ını (süresiz) çıkarır, DM + Business Discovery ile dener, .env'e ve GitHub secret'a yazar.
// Token hiçbir yere yazdırılmaz. Çalıştır: node scripts/set-discovery-token.mjs
import "dotenv/config";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import readline from "node:readline";

const PAGE_ID = process.env.FB_PAGE_ID || "1341037402435449";
const IG_USER_ID = process.env.IG_USER_ID;
const G = "https://graph.facebook.com/v23.0";
// Meta hata mesajları anahtarı geri yansıtabiliyor: mesajdaki her EA... dizisi gizlenir
const hide = (j) => { if (j?.error?.message) j.error.message = String(j.error.message).replace(/EA[A-Za-z0-9]{20,}/g, "[gizli]"); return j; };
const get = (u) => fetch(u, { signal: AbortSignal.timeout(20000) }).then((r) => r.json()).then(hide).catch((e) => ({ error: { message: String(e.message) } }));

// Yapıştırılan token ekranda görünmesin
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl._writeToOutput = (s) => { if (/Token/.test(s)) process.stdout.write(s); };
// Çift yapıştırma (EA...EA...) olursa ilk anahtar alınır
const pasted = ((await new Promise((res) => rl.question("Token'ı yapıştır ve Enter'a bas (ekranda görünmez): ", res))).trim().match(/EA[A-Za-z0-9]+?(?=EA[A-Za-z0-9]{50,}$|$)/) ?? [""])[0];
rl.close();
console.log("");
if (!/^EA[A-Za-z0-9]{50,}$/.test(pasted)) { console.log("HATA: Bu bir Meta erişim anahtarına benzemiyor (EA ile başlamalı). Hiçbir şey değişmedi."); process.exit(1); }

// Kullanıcı token'ıysa sayfa token'ına çevir; zaten sayfa token'ıysa olduğu gibi kullan
let token = pasted;
const me = await get(`${G}/me?fields=id,name&access_token=${pasted}`);
if (me.error) { console.log("HATA: Token geçersiz:", me.error.message); process.exit(1); }
if (me.id !== PAGE_ID) {
  const acc = await get(`${G}/me/accounts?fields=id,name,access_token&limit=100&access_token=${pasted}`);
  let page = (acc.data ?? []).find((p) => p.id === PAGE_ID);
  // İşletme portföyüne bağlı sayfa me/accounts'ta çıkmayabiliyor (2026-12-11): sayfa anahtarı doğrudan sayfadan istenir
  if (!page) { const d = await get(`${G}/${PAGE_ID}?fields=id,name,access_token&access_token=${pasted}`); if (d.access_token) page = d; }
  if (!page) {
    console.log("HATA: Bu hesapta Hibrit Portal Facebook sayfası bulunamadı.", acc.error?.message ?? "");
    console.log("Hesap:", me.name, "| görünen sayfalar:", (acc.data ?? []).map((p) => `${p.name} (${p.id})`).join(", ") || "hiç yok");
    const perms = await get(`${G}/me/permissions?access_token=${pasted}`);
    console.log("Verilen izinler:", (perms.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission).join(", ") || perms.error?.message);
    process.exit(1);
  }
  token = page.access_token;
  console.log("Sayfa token'ı alındı:", page.name);
}

// Süre kontrolü
const dbg = await get(`${G}/debug_token?input_token=${token}&access_token=${token}`);
const exp = dbg.data?.expires_at;
console.log("Süre:", exp === 0 ? "süresiz" : exp ? new Date(exp * 1000).toLocaleString("tr-TR") : "bilinmiyor");
const scopes = dbg.data?.scopes ?? [];
for (const s of ["instagram_basic", "instagram_manage_messages", "pages_show_list", "pages_read_engagement"]) if (!scopes.includes(s)) console.log("UYARI: izin eksik:", s);

// Gerçek deneme: DM listesi ve Business Discovery
const dm = await get(`${G}/${PAGE_ID}/conversations?platform=instagram&limit=1&access_token=${token}`);
console.log("DM okuma:", dm.error ? `HATA (${dm.error.message})` : "tamam");
const bd = IG_USER_ID ? await get(`${G}/${IG_USER_ID}?fields=${encodeURIComponent("business_discovery.username(crossfitgames){username}")}&access_token=${token}`) : { error: { message: "IG_USER_ID yok" } };
console.log("Business Discovery:", bd.error ? `HATA (${bd.error.message})` : "tamam");
if (dm.error || bd.error) { console.log("Token kaydedilmedi. Eksik izinleri ekleyip tekrar dene."); process.exit(1); }

// .env: yalnızca IG_DISCOVERY_TOKEN satırı değişir (dosya içeriği yazdırılmaz)
const envFile = ".env";
let env = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "";
env = /^IG_DISCOVERY_TOKEN=.*$/m.test(env) ? env.replace(/^IG_DISCOVERY_TOKEN=.*$/m, `IG_DISCOVERY_TOKEN=${token}`) : `${env.replace(/\n?$/, "\n")}IG_DISCOVERY_TOKEN=${token}\n`;
fs.writeFileSync(envFile, env);
console.log(".env güncellendi.");

// GitHub secret (token stdin ile gider, komut satırında görünmez)
const r = spawnSync("gh", ["secret", "set", "IG_DISCOVERY_TOKEN", "-R", "MMK-34/hibrit-insta"], { input: token, encoding: "utf8", shell: process.platform === "win32" });
console.log("GitHub secret:", r.status === 0 ? "güncellendi" : `HATA ${String(r.stderr).trim()}`);
console.log(r.status === 0 ? "BİTTİ. Bot ve DM okuma yeni anahtarla çalışacak." : "Secret'ı elle güncelle: gh secret set IG_DISCOVERY_TOKEN -R MMK-34/hibrit-insta");
