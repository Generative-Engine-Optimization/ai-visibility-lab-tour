/* POST /api/richiesta: riceve i moduli del sito (Avvisami / proponi una città, Contatti), li controlla e li inoltra
   al webhook di Make. Pages Function di Cloudflare: la cartella functions/ viene caricata con "wrangler pages deploy".
   Variabili del progetto Pages (in locale in .dev.vars):
   - MAKE_WEBHOOK: indirizzo del webhook (secret);
   - TURNSTILE_SECRET: chiave segreta di Turnstile (facoltativa: senza, la verifica antispam è spenta);
   - RATE_DB (binding D1) e RATE_SALT (secret): limite di invii (facoltativi: senza, il limite è spento).
   Ordine dei controlli: dimensione e formato, origine, campo trappola, campi, Turnstile, limite, Make.
   Nei log non va mai il contenuto dei moduli. */
import { TIPI, ARGOMENTI, LIMITI, MESSAGGIO_MIN, AZIONE_TURNSTILE, emailOk, sitoOk, telefonoOk } from "../../src/lab/lib/moduli.js";

const CORPO_MAX = 16 * 1024;
const TEMPO_MAKE = 6000, TEMPO_TURNSTILE = 5000, TEMPO_DB = 2000;
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/* limite di invii: per finestra di 15 minuti */
const FINESTRA = 15 * 60 * 1000;
const MAX_IP = 5, MAX_MODULO = 30;

/* ---------- campi ammessi: nome e lunghezza massima. Tutto il resto si scarta ---------- */
const TESTI = {
  tipo: 20, nome: LIMITI.nome, email: LIMITI.email, struttura: LIMITI.struttura, telefono: LIMITI.telefono,
  pagina: 80, inviatoIl: 40, url: 2000, referrer: 2000, lingua: 100, schermo: 20, gclid: 500, fbclid: 500, msclkid: 500
};
const AVVISAMI = Object.assign({}, TESTI, { citta: LIMITI.citta, tipoStruttura: 80, sito: LIMITI.sito });
const CONTATTO = Object.assign({}, TESTI, { argomento: 80, messaggio: LIMITI.messaggio });
const CAMPI = new Map([["avvisami", AVVISAMI], ["proposta", AVVISAMI], ["contatto", CONTATTO]]);
const CONSENSI = ["consensoPrivacy", "consensoStatistiche", "consensoMarketing"];
const UTM = /^utm_[a-z0-9_]{1,40}$/, UTM_CHIAVI = 10, UTM_MAX = 200;
/* un valore troppo lungo si taglia, tranne dove il taglio lo renderebbe sbagliato */
const NON_TAGLIARE = ["email", "sito", "telefono"];

export async function onRequest({ request, env }){
  if (request.method !== "POST") return risposta({ ok: false, errore: "usare POST" }, 405, { Allow: "POST" });
  if (!env.MAKE_WEBHOOK) return risposta({ ok: false, errore: "webhook non configurato" }, 500);

  const testo = await leggiCorpo(request);
  if (testo === null) return risposta({ ok: false, errore: "corpo troppo grande" }, 413);
  let dati;
  try { dati = JSON.parse(testo); } catch(e){ return risposta({ ok: false, errore: "corpo non valido" }, 400); }
  if (!dati || typeof dati !== "object" || Array.isArray(dati)) return risposta({ ok: false, errore: "corpo non valido" }, 400);

  const indirizzo = new URL(request.url), h = request.headers;
  const origine = h.get("Origin");
  if (origine !== null && origine !== indirizzo.origin) return risposta({ ok: false, errore: "origine non ammessa" }, 403);

  /* campo trappola, invisibile alle persone: chi lo compila riceve una conferma, ma non si inoltra nulla */
  if (dati.extra_field !== undefined && dati.extra_field !== null && dati.extra_field !== "") return risposta({ ok: true });

  const { rec, errore } = controlla(dati);
  if (errore) return risposta({ ok: false, errore }, 400);

  if (env.TURNSTILE_SECRET && !(await verificaTurnstile(dati.turnstileToken, indirizzo.hostname, env.TURNSTILE_SECRET))){
    return risposta({ ok: false, codice: "verifica", errore: "verifica antispam non riuscita" }, 403);
  }

  const ip = h.get("CF-Connecting-IP") || "";
  if (await oltreLimite(env, ip, rec.tipo === "contatto" ? "contatti" : "avvisami")){
    return risposta({ ok: false, codice: "limite", errore: "troppi invii, riprovare più tardi" }, 429, { "Retry-After": String(FINESTRA / 1000) });
  }

  /* quello che vede solo il server: rete, posizione stimata, browser */
  const cf = request.cf || {};
  const lead = Object.assign({}, rec, {
    ricevutoIl: new Date().toISOString(),
    sito: indirizzo.hostname,
    ip: ip,
    paese: cf.country || h.get("CF-IPCountry") || "",
    regione: cf.region || "",
    citta_ip: cf.city || "",
    cap_ip: cf.postalCode || "",
    fusoOrario: cf.timezone || "",
    userAgent: h.get("User-Agent") || "",
    lingua: h.get("Accept-Language") || "",
    refererHttp: h.get("Referer") || ""
  });

  try {
    const r = await fetch(env.MAKE_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(lead), signal: AbortSignal.timeout(TEMPO_MAKE) });
    if (r.ok) return risposta({ ok: true });
    console.error("richiesta: Make ha risposto " + r.status);
  } catch(e){
    console.error("richiesta: Make non raggiungibile (" + (e && e.name) + ")");
  }
  return risposta({ ok: false, errore: "invio non riuscito" }, 502);
}

/* il corpo come testo, oppure null se supera CORPO_MAX: si contano i byte letti, Content-Length può mancare o mentire */
async function leggiCorpo(request){
  if (Number(request.headers.get("Content-Length")) > CORPO_MAX) return null;
  if (!request.body) return "";
  const lettore = request.body.getReader(), dec = new TextDecoder();
  let testo = "", letti = 0;
  for (;;){
    const { done, value } = await lettore.read();
    if (done) return testo + dec.decode();
    letti += value.byteLength;
    if (letti > CORPO_MAX){ lettore.cancel().catch(function(){}); return null; }
    testo += dec.decode(value, { stream: true });
  }
}

/* toglie i caratteri di controllo; gli a capo restano solo nel messaggio */
function pulisci(v, righe){
  return (righe ? v.replace(/\r\n?/g, "\n") : v.replace(/[\t\r\n]+/g, " ")).replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "").trim();
}
function taglia(v, max){ return v.length > max ? v.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : v; }

/* tiene solo i campi ammessi per quel tipo di modulo e controlla quelli obbligatori */
function controlla(dati){
  const campi = CAMPI.get(dati.tipo);
  if (!campi) return { errore: "tipo non valido" };

  const rec = {};
  let utm = 0;
  for (const k of Object.keys(dati)){
    const v = dati[k];
    if (CONSENSI.includes(k)){ if (typeof v === "boolean") rec[k] = v; continue; }
    if (typeof v !== "string") continue;
    if (Object.hasOwn(campi, k)){
      const p = pulisci(v, k === "messaggio");
      rec[k] = NON_TAGLIARE.includes(k) ? p : taglia(p, campi[k]);
    } else if (UTM.test(k) && utm < UTM_CHIAVI){ utm++; rec[k] = taglia(pulisci(v), UTM_MAX); }
  }

  if (!rec.nome || !rec.email || rec.consensoPrivacy !== true) return { errore: "dati mancanti" };
  if (!emailOk(rec.email)) return { errore: "email non valida" };
  if (rec.telefono && !telefonoOk(rec.telefono)) return { errore: "telefono non valido" };
  if (dati.tipo === "contatto"){
    if (!ARGOMENTI.includes(rec.argomento)) return { errore: "argomento non valido" };
    if (!rec.messaggio || rec.messaggio.length < MESSAGGIO_MIN) return { errore: "messaggio mancante" };
  } else {
    if (!rec.citta || !rec.struttura) return { errore: "dati mancanti" };
    if (!TIPI.includes(rec.tipoStruttura)) return { errore: "tipo di struttura non valido" };
    if (rec.sito && !sitoOk(rec.sito)) return { errore: "sito non valido" };
  }
  return { rec };
}

/* ---------- Turnstile ----------
   https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
   Se la verifica non si può fare, l'invio non passa. */
async function verificaTurnstile(token, host, secret){
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  let esito;
  try {
    const r = await fetch(SITEVERIFY, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: secret, response: token }), signal: AbortSignal.timeout(TEMPO_TURNSTILE) });
    esito = await r.json();
  } catch(e){
    console.error("richiesta: Turnstile non raggiungibile (" + (e && e.name) + ")");
    return false;
  }
  if (!esito || esito.success !== true){
    console.error("richiesta: Turnstile ha rifiutato (" + [].concat((esito && esito["error-codes"]) || "senza codice").join(", ") + ")");
    return false;
  }
  /* le chiavi di prova rispondono con hostname "example.com" e senza action: in locale non si confrontano */
  if (host === "localhost" || host === "127.0.0.1") return true;
  if (esito.hostname === host && esito.action === AZIONE_TURNSTILE) return true;
  console.error("richiesta: Turnstile, hostname o action diversi da quelli attesi");
  return false;
}

/* ---------- limite di invii ----------
   Un contatore per IP e uno per modulo, in D1. L'IP non si salva: nella chiave c'è solo un HMAC, diverso a ogni finestra.
   Se il database manca o non risponde l'invio passa: un contatore guasto non deve far perdere una richiesta. */
async function oltreLimite(env, ip, modulo){
  if (!env.RATE_DB) return false;
  if (!env.RATE_SALT){ console.error("richiesta: RATE_DB senza RATE_SALT, limite di invii spento"); return false; }
  let timer;
  const scaduto = new Promise(function(_, ko){ timer = setTimeout(function(){ ko(new Error("tempo scaduto")); }, TEMPO_DB); });
  try { return await Promise.race([conta(env.RATE_DB, env.RATE_SALT, ip, modulo), scaduto]); }
  catch(e){ console.error("richiesta: limite di invii non disponibile (" + (e && e.message) + ")"); return false; }
  finally { clearTimeout(timer); }
}
async function conta(db, sale, ip, modulo){
  const ora = Date.now(), finestra = Math.floor(ora / FINESTRA), scade = (finestra + 1) * FINESTRA;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS limite_invii (chiave TEXT PRIMARY KEY, n INTEGER NOT NULL, scade INTEGER NOT NULL)"),
    db.prepare("DELETE FROM limite_invii WHERE scade <= ?").bind(ora)
  ]);
  const piuUno = function(chiave){
    return db.prepare("INSERT INTO limite_invii (chiave, n, scade) VALUES (?, 1, ?) ON CONFLICT (chiave) DO UPDATE SET n = n + 1 RETURNING n")
      .bind("visibility-lab:" + chiave, scade).first("n");
  };
  /* prima l'IP: chi ha superato il suo limite non consuma quello del modulo */
  if (ip && await piuUno("ip:" + finestra + ":" + await hmac(sale, finestra + ":" + ip)) > MAX_IP) return true;
  return await piuUno("modulo:" + modulo + ":" + finestra) > MAX_MODULO;
}
async function hmac(sale, testo){
  const enc = new TextEncoder();
  const chiave = await crypto.subtle.importKey("raw", enc.encode(sale), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = new Uint8Array(await crypto.subtle.sign("HMAC", chiave, enc.encode(testo)));
  return Array.from(firma, function(b){ return b.toString(16).padStart(2, "0"); }).join("");
}

function risposta(corpo, stato = 200, extra = {}){
  return new Response(JSON.stringify(corpo), { status: stato, headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extra) });
}
