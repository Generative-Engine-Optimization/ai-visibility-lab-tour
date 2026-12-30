/* Prove di functions/api/richiesta.js, senza rete: Make e siteverify sono finti, D1 è un SQLite in memoria. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest } from "../functions/api/richiesta.js";
import { TIPI, ARGOMENTI } from "../src/lab/lib/moduli.js";

const SITO = "https://visibility-lab.rankwit.ai", MAKE = "https://make.example/finto";
const IP = "203.0.113.7";
let aMake, aTurnstile, esitoMake, esitoTurnstile, log;
const fetchVero = globalThis.fetch, erroreVero = console.error;

beforeEach(() => {
  aMake = []; aTurnstile = []; log = [];
  esitoMake = () => new Response("ok");
  esitoTurnstile = () => ({ success: true, hostname: "visibility-lab.rankwit.ai", action: "tour-richiesta" });
  globalThis.fetch = async (u, opz) => {
    if (u === MAKE){ aMake.push(JSON.parse(opz.body)); return esitoMake(); }
    if (u === "https://challenges.cloudflare.com/turnstile/v0/siteverify"){ aTurnstile.push(JSON.parse(opz.body)); return Response.json(esitoTurnstile()); }
    throw new Error("rete non ammessa nelle prove: " + u);
  };
  console.error = (...a) => log.push(a.join(" "));
});
afterEach(() => { globalThis.fetch = fetchVero; console.error = erroreVero; });

const CONTESTO = { url: SITO + "/?utm_source=google&gclid=abc", referrer: "https://www.google.com/", lingua: "it-IT", schermo: "1440x900",
  utm_source: "google", utm_campaign: "tour", gclid: "abc", fbclid: "def", msclkid: "ghi", consensoStatistiche: true, consensoMarketing: false };
const AVVISAMI = { tipo: "avvisami", citta: "Bologna", nome: "Anna Prova", email: "anna@example.com", struttura: "Hotel Prova", tipoStruttura: TIPI[0],
  sito: "https://hotelprova.example", telefono: "+39 055 123-4567", consensoPrivacy: true, pagina: "home", inviatoIl: "2026-12-30T10:00:00.000Z", ...CONTESTO };
const PROPOSTA = { ...AVVISAMI, tipo: "proposta", citta: "Lecce", sito: "", telefono: "" };
const CONTATTO = { tipo: "contatto", argomento: ARGOMENTI[0], messaggio: "Buongiorno,\nvorrei informazioni.", nome: "Anna Prova", email: "anna@example.com",
  struttura: "", telefono: "", consensoPrivacy: true, pagina: "contatti", inviatoIl: "2026-12-30T10:00:00.000Z", ...CONTESTO };
/* quello che aggiunge il server */
const SERVER = { sito: "visibility-lab.rankwit.ai", ip: IP, paese: "IT", regione: "Toscana", citta_ip: "Firenze", cap_ip: "50100",
  fusoOrario: "Europe/Rome", userAgent: "Prova/1.0", lingua: "it-IT,it;q=0.9", refererHttp: SITO + "/" };

async function invia(dati, { env = {}, base = SITO, headers = {}, ip = IP } = {}){
  const request = new Request(base + "/api/richiesta", { method: "POST", body: typeof dati === "string" ? dati : JSON.stringify(dati),
    headers: { "Content-Type": "application/json", Origin: base, "User-Agent": "Prova/1.0", "Accept-Language": "it-IT,it;q=0.9", Referer: base + "/", "CF-Connecting-IP": ip, ...headers } });
  request.cf = { country: "IT", region: "Toscana", city: "Firenze", postalCode: "50100", timezone: "Europe/Rome" };
  const r = await onRequest({ request, env: { MAKE_WEBHOOK: MAKE, ...env } });
  return { stato: r.status, corpo: await r.json(), headers: r.headers };
}
async function rifiutato(dati, stato, opz){
  const r = await invia(dati, opz);
  assert.equal(r.stato, stato, JSON.stringify(r.corpo)); assert.equal(r.corpo.ok, false); assert.equal(aMake.length, 0);
  return r;
}

/* ---------- invii validi ---------- */
for (const [nome, dati] of Object.entries({ AVVISAMI, PROPOSTA, CONTATTO })){
  test("invio valido, arriva a Make con gli stessi campi: " + nome, async () => {
    const r = await invia({ ...dati, extra_field: "" });
    assert.equal(r.stato, 200); assert.deepEqual(r.corpo, { ok: true });
    assert.equal(aMake.length, 1);
    const { ricevutoIl, ...resto } = aMake[0];
    assert.ok(Math.abs(Date.now() - Date.parse(ricevutoIl)) < 5000);
    assert.deepEqual(resto, { ...dati, ...SERVER });
  });
}
test("HTML e segnaposto nel nome restano testo", async () => {
  for (const nome of ["<script>alert(1)</script>", "{{7*7}}"]){ await invia({ ...AVVISAMI, nome }); assert.equal(aMake.pop().nome, nome); }
});
test("tutti i tipi di struttura e gli argomenti dei menu sono ammessi", async () => {
  for (const tipoStruttura of TIPI) assert.equal((await invia({ ...AVVISAMI, tipoStruttura })).stato, 200);
  for (const argomento of ARGOMENTI) assert.equal((await invia({ ...CONTATTO, argomento })).stato, 200);
});

/* ---------- formato e campi ---------- */
test("solo POST", async () => {
  const r = await onRequest({ request: new Request(SITO + "/api/richiesta"), env: { MAKE_WEBHOOK: MAKE } });
  assert.equal(r.status, 405);
});
test("corpo oltre 16 KB: 413, anche senza Content-Length o con uno falso", async () => {
  const grande = { ...CONTATTO, altro: "x".repeat(17000) };
  await rifiutato(grande, 413);
  await rifiutato(grande, 413, { headers: { "Content-Length": "10" } });
  await rifiutato({ ...CONTATTO, altro: "€".repeat(6000) }, 413); /* si contano i byte, non i caratteri */
});
test("corpo che non è un oggetto JSON: 400", async () => {
  for (const c of ["", "{", "null", "1", '"testo"', "[]", JSON.stringify([AVVISAMI])]) await rifiutato(c, 400);
});
test("origine diversa: 403; origine assente: si prosegue", async () => {
  await rifiutato(AVVISAMI, 403, { headers: { Origin: "https://altro.example" } });
  await rifiutato(AVVISAMI, 403, { headers: { Origin: "null" } });
  const request = new Request(SITO + "/api/richiesta", { method: "POST", body: JSON.stringify(AVVISAMI) });
  assert.equal((await onRequest({ request, env: { MAKE_WEBHOOK: MAKE } })).status, 200);
});
test("tipo sconosciuto: 400", async () => {
  for (const tipo of [undefined, "", "altro", "constructor", "__proto__", 1, {}, ["avvisami"]]) await rifiutato({ ...AVVISAMI, tipo }, 400);
});
test("campi obbligatori vuoti, di soli spazi, assenti o non testuali: 400", async () => {
  const obbligatori = { avvisami: [AVVISAMI, ["citta", "nome", "email", "struttura", "tipoStruttura"]], contatto: [CONTATTO, ["argomento", "messaggio", "nome", "email"]] };
  for (const [dati, campi] of Object.values(obbligatori)) for (const k of campi)
    for (const v of ["", "   ", "\u0000", undefined, null, 5, { a: 1 }, ["x"]]) await rifiutato({ ...dati, [k]: v }, 400);
  for (const v of [false, "true", 1, undefined]) await rifiutato({ ...AVVISAMI, consensoPrivacy: v }, 400);
});
test("valori non ammessi: 400", async () => {
  await rifiutato({ ...AVVISAMI, tipoStruttura: "Castello" }, 400);
  await rifiutato({ ...CONTATTO, argomento: "Castello" }, 400);
  await rifiutato({ ...CONTATTO, messaggio: "ciao" }, 400);
  for (const email of ["anna", "anna@example", "a b@example.com", "a".repeat(250) + "@example.com"]) await rifiutato({ ...AVVISAMI, email }, 400);
  for (const sito of ["javascript:alert(1)", "ftp://hotel.example", "hotel.example", "https://hotel", "https://hotel.example/ a"]) await rifiutato({ ...AVVISAMI, sito }, 400);
  for (const telefono of ["12345", "1234567890123456", "chiamami", "055 123456 int. 4"]) await rifiutato({ ...AVVISAMI, telefono }, 400);
});
test("telefoni scritti in modi diversi: ammessi e inoltrati come sono", async () => {
  for (const telefono of ["055123456", "+39 055 123456", "(055) 12.34.56", "0039-055/123456"]){ assert.equal((await invia({ ...AVVISAMI, telefono })).stato, 200); assert.equal(aMake.pop().telefono, telefono); }
});
test("chiavi in più, oggetti annidati e tipi sbagliati si scartano", async () => {
  const r = await invia({ ...AVVISAMI, admin: true, ip: "1.1.1.1", paese: "XX", ricevutoIl: "ieri", messaggio: "non previsto qui", utm_medium: { a: 1 }, "utm_A-B": "x", referrer: ["x"], struttura2: { a: { b: 1 } }, consensoMarketing: "sì" });
  assert.equal(r.stato, 200);
  const { ricevutoIl, ...resto } = aMake[0], attesi = { ...AVVISAMI, ...SERVER };
  delete attesi.referrer; delete attesi.consensoMarketing;
  assert.notEqual(ricevutoIl, "ieri");
  assert.deepEqual(resto, attesi);
});
test("caratteri di controllo tolti, testi lunghi tagliati, a capo solo nel messaggio", async () => {
  await invia({ ...CONTATTO, nome: "An\u0000na\u001b\nProva", messaggio: "riga uno\r\nriga\u0007 due" + "x".repeat(5000), url: "https://x.example/" + "a".repeat(3000) });
  assert.equal(aMake[0].nome, "Anna Prova");
  assert.ok(aMake[0].messaggio.startsWith("riga uno\nriga due")); assert.equal(aMake[0].messaggio.length, 4000);
  assert.equal(aMake[0].url.length, 2000);
});
test("al massimo 10 utm_*, valori fino a 200 caratteri", async () => {
  const utm = Object.fromEntries(Array.from({ length: 15 }, (_, i) => ["utm_x" + i, "v".repeat(300)]));
  const { utm_source, utm_campaign, ...base } = AVVISAMI;
  await invia({ ...base, ...utm });
  const chiavi = Object.keys(aMake[0]).filter((k) => k.startsWith("utm_"));
  assert.equal(chiavi.length, 10); assert.ok(chiavi.every((k) => aMake[0][k].length === 200));
});
test("campo trappola compilato: conferma, ma a Make non arriva nulla", async () => {
  const r = await invia({ ...AVVISAMI, extra_field: "x" }, { env: { TURNSTILE_SECRET: "segreto" } });
  assert.equal(r.stato, 200); assert.deepEqual(r.corpo, { ok: true });
  assert.equal(aMake.length, 0); assert.equal(aTurnstile.length, 0);
});

/* ---------- Make ---------- */
test("Make in errore o irraggiungibile: 502 generico, senza lo stato di Make", async () => {
  for (const f of [() => new Response("no", { status: 410 }), () => { throw new TypeError("rete"); }]){
    esitoMake = f;
    const r = await invia(AVVISAMI);
    assert.equal(r.stato, 502); assert.deepEqual(r.corpo, { ok: false, errore: "invio non riuscito" });
  }
});
test("Make che non risponde: 502 dopo circa 6 secondi", async () => {
  const finto = globalThis.fetch;
  globalThis.fetch = (u, opz) => u === MAKE ? new Promise((_, ko) => opz.signal.addEventListener("abort", () => ko(opz.signal.reason))) : finto(u, opz);
  const tieni = setInterval(() => {}, 1000), inizio = Date.now(); /* il timer di AbortSignal non tiene vivo il processo */
  const r = await invia(AVVISAMI); clearInterval(tieni);
  assert.equal(r.stato, 502); assert.ok(Date.now() - inizio >= 5900 && Date.now() - inizio < 8000);
});

/* ---------- Turnstile ---------- */
const CON = { env: { TURNSTILE_SECRET: "segreto" } };
test("Turnstile: senza secret non si verifica nulla e il token non si inoltra", async () => {
  assert.equal((await invia({ ...AVVISAMI, turnstileToken: "tok" })).stato, 200);
  assert.equal(aTurnstile.length, 0); assert.ok(!JSON.stringify(aMake).includes("tok"));
});
test("Turnstile: token valido, l'invio passa e il token non si inoltra", async () => {
  assert.equal((await invia({ ...AVVISAMI, turnstileToken: "tok-123" }, CON)).stato, 200);
  assert.deepEqual(aTurnstile, [{ secret: "segreto", response: "tok-123" }]);
  assert.ok(!JSON.stringify(aMake).includes("tok-123")); assert.ok(!("turnstileToken" in aMake[0]));
});
test("Turnstile: token assente, non testuale o troppo lungo: 403 senza interrogare Cloudflare", async () => {
  for (const turnstileToken of [undefined, "", 5, { a: 1 }, "x".repeat(2049)]) assert.equal((await rifiutato({ ...AVVISAMI, turnstileToken }, 403, CON)).corpo.codice, "verifica");
  assert.equal(aTurnstile.length, 0);
});
test("Turnstile: token rifiutato, già usato, hostname o action sbagliati: 403", async () => {
  const buono = esitoTurnstile();
  for (const esito of [{ success: false, "error-codes": ["invalid-input-response"] }, { success: false, "error-codes": ["timeout-or-duplicate"] },
    { ...buono, hostname: "altro.example" }, { ...buono, action: "contact" }, { success: true, hostname: buono.hostname }, { success: true, hostname: "example.com" }, null]){
    esitoTurnstile = () => esito;
    assert.equal((await rifiutato({ ...CONTATTO, turnstileToken: "tok" }, 403, CON)).corpo.codice, "verifica");
  }
});
test("Turnstile non raggiungibile: 403", async () => {
  esitoTurnstile = () => { throw new TypeError("rete"); };
  await rifiutato({ ...AVVISAMI, turnstileToken: "tok" }, 403, CON);
});
test("Turnstile: con le chiavi di prova hostname e action si saltano solo in locale", async () => {
  esitoTurnstile = () => ({ success: true, hostname: "example.com" });
  for (const base of ["http://localhost:8788", "http://127.0.0.1:8788"]) assert.equal((await invia({ ...AVVISAMI, turnstileToken: "tok" }, { ...CON, base })).stato, 200);
  aMake = [];
  await rifiutato({ ...AVVISAMI, turnstileToken: "tok" }, 403, { ...CON, base: "https://prova.pages.dev" });
});

/* ---------- limite di invii ---------- */
function fintoD1(){
  const db = new DatabaseSync(":memory:");
  const prepare = (sql, par = []) => ({
    bind: (...p) => prepare(sql, p),
    first: async (col) => { const r = db.prepare(sql).get(...par); return r ? r[col] : null; },
    esegui: () => db.prepare(sql).run(...par)
  });
  return { prepare, batch: async (l) => l.map((s) => s.esegui()), righe: () => db.prepare("SELECT * FROM limite_invii").all(), sql: db };
}
const conDb = () => { const RATE_DB = fintoD1(); return { RATE_DB, env: { RATE_DB, RATE_SALT: "sale" } }; };

test("limite: il sesto invio dallo stesso IP riceve 429, un altro IP passa", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T10:01:00Z") });
  const { env, RATE_DB } = conDb();
  for (let i = 0; i < 5; i++) assert.equal((await invia(i % 2 ? AVVISAMI : CONTATTO, { env })).stato, 200);
  const r = await invia(AVVISAMI, { env });
  assert.equal(r.stato, 429); assert.equal(r.corpo.codice, "limite"); assert.equal(r.headers.get("Retry-After"), "900");
  assert.equal(aMake.length, 5);
  assert.equal((await invia(AVVISAMI, { env, ip: "203.0.113.8" })).stato, 200);
  const righe = JSON.stringify(RATE_DB.righe());
  assert.ok(!righe.includes("203.0.113")); assert.ok(RATE_DB.righe().every((x) => x.chiave.startsWith("visibility-lab:")));
  /* finestra successiva: si riparte e le righe vecchie spariscono */
  t.mock.timers.tick(15 * 60 * 1000);
  assert.equal((await invia(AVVISAMI, { env })).stato, 200);
  assert.equal(RATE_DB.righe().length, 2);
});
test("limite: 30 invii per modulo da IP diversi, l'altro modulo resta aperto", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T10:01:00Z") });
  const { env } = conDb();
  for (let i = 0; i < 30; i++) assert.equal((await invia(i % 2 ? AVVISAMI : PROPOSTA, { env, ip: "198.51.100." + i })).stato, 200);
  assert.equal((await invia(AVVISAMI, { env, ip: "198.51.100.99" })).stato, 429);
  assert.equal((await invia(CONTATTO, { env, ip: "198.51.100.99" })).stato, 200);
});
test("limite: gli invii respinti prima non consumano la quota", async () => {
  const { env, RATE_DB } = conDb();
  esitoTurnstile = () => ({ success: false });
  await rifiutato({ ...AVVISAMI, turnstileToken: "tok" }, 403, { env: { ...env, TURNSTILE_SECRET: "segreto" } });
  await rifiutato({ ...AVVISAMI, nome: "" }, 400, { env });
  assert.throws(() => RATE_DB.righe(), /no such table/);
});
test("limite: D1 guasto o muto, o RATE_SALT assente: l'invio passa", async () => {
  const guasto = { prepare(){ throw new Error("guasto"); } };
  const muto = { prepare: () => ({ bind(){ return this; } }), batch: () => new Promise(() => {}) };
  assert.equal((await invia(AVVISAMI, { env: { RATE_DB: guasto, RATE_SALT: "sale" } })).stato, 200);
  assert.equal((await invia(AVVISAMI, { env: { RATE_DB: muto, RATE_SALT: "sale" } })).stato, 200);
  assert.equal(log.length, 2);
  assert.equal((await invia(AVVISAMI, { env: { RATE_DB: fintoD1() } })).stato, 200);
  assert.match(log[2], /RATE_SALT/); assert.equal(aMake.length, 3);
});

test("nei log non c'è il contenuto dei moduli", async () => {
  esitoMake = () => new Response("no", { status: 500 });
  await invia(AVVISAMI);
  esitoTurnstile = () => ({ success: false, "error-codes": ["invalid-input-response"] });
  await invia({ ...AVVISAMI, turnstileToken: "tok-segreto" }, CON);
  assert.equal(log.length, 2);
  for (const v of ["Anna", "example.com", "Hotel Prova", "tok-segreto", IP, MAKE]) assert.ok(!log.join().includes(v), v);
});
