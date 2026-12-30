/* Prove di scripts/controlla-deploy.mjs: si esegue solo il controllo, nessuna pubblicazione. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/controlla-deploy.mjs", import.meta.url));
function controlla(vars, file){
  const cwd = mkdtempSync(join(tmpdir(), "deploy-")), env = { ...process.env, ...vars };
  for (const k of ["PUBLIC_TURNSTILE_SITE_KEY", "SENZA_TURNSTILE"]) if (!(k in vars)) delete env[k];
  if (file) writeFileSync(join(cwd, ".env"), file);
  try { return spawnSync(process.execPath, [SCRIPT], { cwd, env, encoding: "utf8" }).status; } finally { rmSync(cwd, { recursive: true }); }
}
test("senza site key il deploy si ferma, con SENZA_TURNSTILE=1 procede", () => {
  assert.equal(controlla({}), 1);
  assert.equal(controlla({ PUBLIC_TURNSTILE_SITE_KEY: "  " }), 1);
  assert.equal(controlla({ SENZA_TURNSTILE: "0" }), 1);
  assert.equal(controlla({ SENZA_TURNSTILE: "1" }), 0);
});
test("con la site key procede, da variabile o da .env", () => {
  assert.equal(controlla({ PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAAfinta" }), 0);
  assert.equal(controlla({}, "PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAAfinta\n"), 0);
});
test("le chiavi di prova non si pubblicano, nemmeno con SENZA_TURNSTILE=1", () => {
  assert.equal(controlla({ PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA", SENZA_TURNSTILE: "1" }), 1);
});
