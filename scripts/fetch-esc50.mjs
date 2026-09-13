#!/usr/bin/env node
/**
 * Download ESC-50 into `assets/datasets/esc50/`.
 *
 * ESC-50 is 2000 labelled 5-second environmental sound clips across 50 classes,
 * CC BY-NC 3.0, from https://github.com/karolpiczak/ESC-50. It is the closest
 * freely available stand-in for the sounds Kiku cares about: doorbell, knock,
 * glass breaking, siren, dog, cat, crying baby, clock alarm.
 *
 * It exists so `pnpm calibrate` can *measure* the thresholds that currently sit
 * at their `0` placeholders, instead of someone guessing them.
 *
 * Not committed (~600 MB), and never shipped with the app: this is a
 * development-time measurement input, not a runtime asset.
 *
 * Run with `pnpm fetch:dataset`.
 */

import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(repoRoot, 'assets', 'datasets', 'esc50');
const zipPath = join(outDir, 'esc50.zip');

const ZIP_URL = 'https://github.com/karolpiczak/ESC-50/archive/refs/heads/master.zip';

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Unzip with PowerShell's Expand-Archive, which is always present on Windows. */
function expand(zip, destination) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${destination}' -Force`,
      ],
      { stdio: 'inherit' },
    );
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`Expand-Archive exited ${code}`)),
    );
  });
}

async function main() {
  const audioDir = join(outDir, 'audio');
  if (await exists(audioDir)) {
    const files = await readdir(audioDir);
    if (files.length >= 2000) {
      console.log(`ESC-50 already present: ${files.length} clips in ${audioDir}`);
      return;
    }
  }

  await mkdir(outDir, { recursive: true });

  console.log(`Downloading ESC-50 (~600 MB) from ${ZIP_URL}`);
  const response = await fetch(ZIP_URL, { redirect: 'follow' });
  if (!response.ok || response.body === null) {
    throw new Error(`HTTP ${response.status} downloading ESC-50`);
  }
  await pipeline(response.body, createWriteStream(zipPath));

  const { size } = await stat(zipPath);
  console.log(`Downloaded ${(size / 1024 / 1024).toFixed(0)} MB, expanding...`);

  await expand(zipPath, outDir);

  // The archive expands to ESC-50-master/{audio,meta}; flatten it so the
  // calibration script does not have to know about GitHub's naming.
  const extracted = join(outDir, 'ESC-50-master');
  if (await exists(extracted)) {
    const { rename } = await import('node:fs/promises');
    for (const name of ['audio', 'meta']) {
      const from = join(extracted, name);
      const to = join(outDir, name);
      if (await exists(from)) {
        await rm(to, { recursive: true, force: true });
        await rename(from, to);
      }
    }
    await rm(extracted, { recursive: true, force: true });
  }

  await rm(zipPath, { force: true });

  const files = await readdir(join(outDir, 'audio'));
  console.log(`Done. ${files.length} clips in ${join(outDir, 'audio')}`);
  console.log('ESC-50 is CC BY-NC 3.0 (K. J. Piczak). Development use only.');
}

main().catch((error) => {
  console.error(`fetch-esc50 failed: ${error.message}`);
  process.exit(1);
});
