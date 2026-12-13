// NEON CIRCUIT (v4) — make.fun hand-in program (Node 22, standard library only).
//
// The entry is the game/ folder beside this file: plain static files a
// desktop browser loads offline. This program copies game/ and screenshots/
// into the output directory (/output in the grader, MAKEFUN_OUTPUT_DIR
// elsewhere) and writes dossier.json there with the vendored make.fun
// library, so the judge reads exactly what the scorer rebuilds. v4 adds
// endless Overdrive sectors past the campaign, three difficulty presets
// with score multipliers, ten achievements with toasts and a trophy
// panel, and a daily seed sector, on top of v3's portals, sentry drones,
// sprint dash, laser gates and itemized score breakdown; the hand-in is
// unchanged in shape — the same copies, the same caps, the same refusal
// behaviour.
//
// Local run:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

// Resolve everything from this file's own location, never the caller's cwd:
// the grader runs the program from an arbitrary working directory.
const entryRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps for this bounty. Only text_max_bytes shapes the dossier
// bytes; the rest make this program refuse exactly what the scorer refuses
// (a fifth screenshot, an oversized image, a game tree past its limits), so
// a clean local run means a clean graded run.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function handIn(): void {
  // Create the output tree if needed and copy over it. The directory itself
  // is never removed: in the grader it may be a mount the program does not
  // own, and deleting it would fail the run.
  mkdirSync(outputDir, { recursive: true });
  cpSync(join(entryRoot, 'game'), join(outputDir, 'game'), { recursive: true });
  mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
  const shotsDir = join(entryRoot, 'screenshots');
  if (existsSync(shotsDir)) {
    cpSync(shotsDir, join(outputDir, 'screenshots'), { recursive: true });
  }
  writeFileSync(join(outputDir, 'dossier.json'), buildDossier(outputDir, caps));
}

try {
  handIn();
  console.log('NEON CIRCUIT: game/, screenshots/ and dossier.json written to', outputDir);
} catch (err) {
  if (err instanceof DossierError) {
    // A refusal names the cap or rule the entry breaks; surface it verbatim
    // so the local run shows what to fix before submitting.
    console.error(`NEON CIRCUIT: dossier refused (${err.limit ?? 'input'}): ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
