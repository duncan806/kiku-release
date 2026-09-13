#!/usr/bin/env node
/**
 * Download YAMNet into `assets/models/yamnet/`.
 *
 * The model is NOT committed (13 MB of weights) and is NOT fetched at runtime.
 * Kiku loads it from disk in the main process and hands the bytes to the
 * renderer over IPC, so the renderer keeps `connect-src 'none'` and remains
 * incapable of making a network request. This script is the only place Kiku
 * talks to the network, and it is a developer tool, not part of the app.
 *
 * Run with `pnpm fetch:model`.
 */

import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(repoRoot, 'assets', 'models', 'yamnet');

const MODEL_BASE = 'https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1';
const CLASS_MAP_URL =
  'https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv';

async function download(url, label) {
  process.stdout.write(`  ${label} ... `);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`${label}: HTTP ${response.status} from ${url}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  process.stdout.write(`${(bytes.length / 1024).toFixed(0)} KB\n`);
  return bytes;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function main() {
  await mkdir(outDir, { recursive: true });
  console.log(`Fetching YAMNet into ${outDir}`);

  // 1. Graph topology. `?tfjs-format=file` gets the raw model.json rather than
  //    the TF Hub HTML page.
  const modelJsonBytes = await download(`${MODEL_BASE}/model.json?tfjs-format=file`, 'model.json');
  const modelJson = JSON.parse(modelJsonBytes.toString('utf8'));
  await writeFile(join(outDir, 'model.json'), modelJsonBytes);

  // 2. Weight shards, named by the manifest so the loader never guesses.
  const shardPaths = modelJson.weightsManifest.flatMap((group) => group.paths);
  const files = { 'model.json': sha256(modelJsonBytes) };

  for (const path of shardPaths) {
    const bytes = await download(`${MODEL_BASE}/${path}?tfjs-format=file`, path);
    await writeFile(join(outDir, path), bytes);
    files[path] = sha256(bytes);
  }

  // 3. The AudioSet class map: index -> display name ("Doorbell", "Speech", ...).
  //    These display names are what `config/behavior.json` maps into groups.
  const classMapBytes = await download(CLASS_MAP_URL, 'yamnet_class_map.csv');
  await writeFile(join(outDir, 'yamnet_class_map.csv'), classMapBytes);
  files['yamnet_class_map.csv'] = sha256(classMapBytes);

  const classCount = classMapBytes.toString('utf8').trim().split(/\r?\n/).length - 1;
  if (classCount !== 521) {
    throw new Error(`expected 521 AudioSet classes, got ${classCount}`);
  }

  await writeFile(
    join(outDir, 'manifest.json'),
    `${JSON.stringify(
      {
        model: 'yamnet',
        source: MODEL_BASE,
        classMapSource: CLASS_MAP_URL,
        sampleRate: 16000,
        classCount,
        fetchedAt: new Date().toISOString(),
        files,
      },
      null,
      2,
    )}\n`,
  );

  console.log(`\nDone. ${classCount} classes, ${shardPaths.length} weight shards.`);
  console.log('These files are gitignored on purpose; re-run this script after a clean clone.');
}

main().catch(async (error) => {
  console.error(`\nfetch-yamnet failed: ${error.message}`);
  // Leave a breadcrumb so a half-finished download is obvious rather than
  // silently producing a broken model directory.
  try {
    await readFile(join(outDir, 'manifest.json'));
    console.error('An older manifest.json is still present; the model may be incomplete.');
  } catch {
    /* nothing downloaded yet */
  }
  process.exit(1);
});
