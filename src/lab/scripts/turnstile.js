/* Verifica antispam dei moduli (Cloudflare Turnstile), un widget per modulo.
   La site key arriva alla build da PUBLIC_TURNSTILE_SITE_KEY: senza, e nell'anteprima, non si carica nulla.
   Lo script di Cloudflare si carica solo quando l'utente comincia a usare un modulo.
   A decidere è sempre il server: se il widget non si carica si invia senza token, e la risposta dice se serviva. */
import { ANTEPRIMA } from "../lib/url.js";
import { AZIONE_TURNSTILE } from "../lib/moduli.js";

const CHIAVE = ANTEPRIMA ? "" : (import.meta.env.PUBLIC_TURNSTILE_SITE_KEY || "").trim();
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const ATTESA = 10000; /* quanto aspettare un token dopo il clic su "Invia" */

let caricamento = null;
function carica(){
  if (window.turnstile) return Promise.resolve();
  if (!caricamento) caricamento = new Promise(function(ok, ko){
    const s = document.createElement("script");
    s.src = SCRIPT; s.async = true;
    s.onload = function(){ if (window.turnstile) ok(); else ko(); };
    s.onerror = function(){ s.remove(); ko(); };
    document.head.appendChild(s);
  }).catch(function(e){ caricamento = null; throw e; }); /* si riprova alla prossima interazione */
  return caricamento;
}

/* f: il modulo; p: prefisso degli id; attivo: false sugli host da cui i moduli non inviano */
export function creaVerifica(f, p, attivo){
  if (!CHIAVE || !attivo) return { token: function(){ return Promise.resolve(""); }, azzera: function(){}, togli: function(){} };

  let id = null, token = "", daCompletare = false, sospeso = null;
  /* chiude l'attesa di un invio, se ce n'è uno in corso */
  const chiudi = function(err){ if (sospeso){ const s = sospeso; sospeso = null; clearTimeout(s.timer); if (err) s.ko(err); else s.ok(token); } };

  /* la verifica è finita senza un token valido */
  const senzaToken = function(){ token = ""; daCompletare = false; };

  const prepara = function(){
    if (id !== null || !f.querySelector("#" + p + "-verifica")) return;
    carica().then(function(){
      const box = f.querySelector("#" + p + "-verifica"); /* il modulo può essere cambiato nel frattempo */
      if (id !== null || !box) return;
      box.hidden = false;
      const w = window.turnstile.render(box, {
        sitekey: CHIAVE, action: AZIONE_TURNSTILE, language: "it", theme: "light",
        size: box.clientWidth >= 300 ? "flexible" : "compact",
        "response-field": false, "refresh-expired": "auto",
        callback: function(t){ token = t; daCompletare = false; chiudi(); },
        "expired-callback": senzaToken,
        "timeout-callback": senzaToken,
        "error-callback": function(){ senzaToken(); chiudi(); return true; },
        "unsupported-callback": function(){ senzaToken(); chiudi(); },
        "before-interactive-callback": function(){ daCompletare = true; chiudi({ code: "attesa" }); },
        "after-interactive-callback": function(){ daCompletare = false; }
      });
      if (w == null) box.hidden = true; else id = w;
    }).catch(function(){
      const box = f.querySelector("#" + p + "-verifica"); if (box && id === null) box.hidden = true;
      chiudi();
    });
  };
  f.addEventListener("focusin", prepara);
  f.addEventListener("pointerdown", prepara);

  return {
    /* il token da inviare, oppure "" se il widget non è riuscito a darne uno */
    token: function(){
      if (token) return Promise.resolve(token);
      if (daCompletare) return Promise.reject({ code: "attesa" });
      return new Promise(function(ok, ko){
        sospeso = { ok: ok, ko: ko, timer: setTimeout(function(){ chiudi(); }, ATTESA) };
        prepara();
      });
    },
    /* dopo un errore: il token vale per un solo invio, ne serve uno nuovo */
    azzera: function(){
      if (id === null || daCompletare) return;
      token = ""; window.turnstile.reset(id);
    },
    /* prima di sostituire il contenuto del modulo */
    togli: function(){
      if (id !== null) window.turnstile.remove(id);
      id = null; token = ""; daCompletare = false;
    }
  };
}
