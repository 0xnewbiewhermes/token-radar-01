// Apex Token Radar entrypoint (Node 22, standard library only).
// Reads /input/snapshot.json (or --input <file|dir>), evaluates the empirical peer-calibrated
// valuation model in lib/model.ts, writes /output/board.json and /output/data.js, copies
// dashboard/ and screenshots/ into /output, and emits canonical /output/dossier.json.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = import.meta.dirname;
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function readArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit === undefined ? fallback : hit.slice(prefix.length);
}

function copyTree(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const names = readdirSync(fromDir).sort();
  const copied: string[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const src = join(fromDir, name);
    const dst = join(toDir, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      for (const sub of copyTree(src, dst)) copied.push(`${name}/${sub}`);
    } else if (st.isFile()) {
      copyFileSync(src, dst);
      copied.push(name);
    }
  }
  return copied;
}

const inputArg = readArg('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`apex-radar: missing snapshot at ${snapshotPath}\n`);
  process.exit(2);
}

const outDir = readArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);

const problem = boardIssue(board, snapshot);
if (problem !== null) {
  process.stderr.write(`apex-radar: board failed gate check: ${problem}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

const dashFiles = copyTree(join(ROOT, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyTree(join(ROOT, 'screenshots'), join(outDir, 'screenshots'));

if (shotFiles.length < 3 || shotFiles.length > 4) {
  process.stderr.write(`apex-radar: screenshots/ must hold 3 to 4 images, found ${shotFiles.length}\n`);
  process.exit(1);
}
for (const name of shotFiles) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`apex-radar: invalid screenshot name ${name}\n`);
    process.exit(1);
  }
}

const dossierBytes = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: DASHBOARD_CAPS,
});
writeFileSync(join(outDir, 'dossier.json'), dossierBytes);

process.stdout.write(
  `apex-radar: ${radar.board_size} pre-token rows (${radar.watchlist_size} watchlist + ${radar.early_size} early), ${radar.live_size} live comps\n` +
    `apex-radar: copied ${dashFiles.length} dashboard files, ${shotFiles.length} screenshots; dossier.json=${dossierBytes.length} bytes\n`,
);
