// main.ts — packs the finished game for judging.
// Copies game/ and screenshots/ (beside this file) into $MAKEFUN_OUTPUT_DIR (default /output) and writes dossier.json.
// Node 22 standard library only; the dossier itself comes from the vendored platform module.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, type DossierCaps } from './vendor/makefun-game.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

// Replace any earlier copy so the output never carries stale files from a previous run.
function fresh(name: string): void {
  const from = join(here, name);
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new Error(`missing ${name}/ beside main.ts`);
  const to = join(out, name);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

mkdirSync(out, { recursive: true });
fresh('game');
fresh('screenshots');

const dossier = buildDossier(out, caps);
writeFileSync(join(out, 'dossier.json'), dossier);

const files = readdirSync(join(out, 'game')).length;
console.log(`dossier.json ${dossier.byteLength} bytes; ${files} top-level entries in game/; output ${out}`);
