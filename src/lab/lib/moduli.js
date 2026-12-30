/* Regole dei moduli, uguali nel browser (src/lab/scripts/tour.js) e sul server (functions/api/richiesta.js).
   Questo file finisce anche nella Function: qui non vanno importati altri moduli. */

/* voci dei menu a tendina */
export const TIPI = ["Hotel balneare o stagionale","Hotel di città o business","Gruppo o catena","Struttura extralberghiera","DMO o ente del turismo","Tour operator o travel brand"];
export const ARGOMENTI = ["Informazioni sul Lab", "Partecipare a una tappa", "Organizzare una tappa nel mio territorio", "Collaborazioni e sponsor", "Stampa", "Altro"];

/* lunghezza massima dei campi scritti a mano */
export const LIMITI = { citta: 120, nome: 200, email: 254, struttura: 200, sito: 500, telefono: 40, messaggio: 4000 };
export const MESSAGGIO_MIN = 5;

/* azione dichiarata al widget Turnstile e ricontrollata dal server */
export const AZIONE_TURNSTILE = "tour-richiesta";

export function emailOk(v){ return v.length <= LIMITI.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v); }

/* solo http e https, con un nome di dominio completo */
export function sitoOk(v){
  if (v.length > LIMITI.sito || !/^https?:\/\/[^\s.]+\.\S{2,}$/i.test(v)) return false;
  try { return /^https?:$/.test(new URL(v).protocol); } catch(e){ return false; }
}

/* da 6 a 15 cifre, senza contare spazi e punteggiatura */
export function telefonoOk(v){ return v.length <= LIMITI.telefono && /^\d{6,15}$/.test(v.replace(/[\s\p{P}\p{S}]/gu, "")); }
