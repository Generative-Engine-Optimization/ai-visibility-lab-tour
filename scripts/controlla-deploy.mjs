/* Controllo prima di "npm run deploy": il sito vero non deve uscire senza la site key di Turnstile, perché con
   TURNSTILE_SECRET impostato nel progetto Pages tutti gli invii dei moduli verrebbero rifiutati.
   La chiave si legge dove la legge la build: variabili d'ambiente e file .env.
   Per pubblicare comunque senza widget: SENZA_TURNSTILE=1 npm run deploy */
import { loadEnv } from "vite";

const chiave = (loadEnv("production", process.cwd(), "PUBLIC_").PUBLIC_TURNSTILE_SITE_KEY || "").trim();
const ferma = (msg) => { console.error("Deploy fermato: " + msg); process.exit(1); };

if (/^[123]x0{10}/.test(chiave)) ferma("PUBLIC_TURNSTILE_SITE_KEY è una chiave di prova di Cloudflare.");
if (!chiave){
  if (process.env.SENZA_TURNSTILE !== "1") ferma("manca PUBLIC_TURNSTILE_SITE_KEY. Impostala, oppure usa SENZA_TURNSTILE=1 per pubblicare senza verifica antispam (vedi README, \"Moduli e lead\").");
  console.warn("Attenzione: si pubblica senza verifica antispam (SENZA_TURNSTILE=1). Nel progetto Pages TURNSTILE_SECRET non deve essere impostato.");
}
