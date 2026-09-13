#!/usr/bin/env node
/**
 * Kiku privacy guard.
 *
 * A grep with opinions. It is not a substitute for review, but it catches the
 * specific mistakes that would break Kiku's core promises, and it fails the
 * build rather than leaving them to be noticed later.
 *
 * Run with `pnpm check:privacy`.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const SCAN_DIRS = ['apps', 'packages'];
const SCAN_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'out', '.git', '.vite']);

/** Each rule is `{ id, pattern, message, allow }`. `allow` lists exempt paths. */
const RULES = [
  {
    id: 'no-audio-recording',
    pattern: /\bMediaRecorder\b/,
    message: 'MediaRecorder records audio to a buffer or file. Kiku must never record.',
    allow: [],
  },
  {
    id: 'no-speech-recognition',
    pattern: /\b(webkitSpeechRecognition|SpeechRecognition)\b/,
    message: 'Kiku detects that speech is present; it must never transcribe it.',
    allow: [],
  },
  {
    id: 'no-audio-file-writes',
    pattern: /writeFile\s*\(\s*[^)]*\.(wav|mp3|ogg|webm|flac|pcm|raw)\b/i,
    message: 'Raw audio must never be written to disk.',
    allow: [],
  },
  {
    id: 'no-network-from-audio-layer',
    // Match a call, not a word: an error message that mentions `pnpm fetch:model`
    // is not a network request, and a checker that cries wolf gets switched off.
    pattern: /(\bfetch\s*\(|\bnew\s+(XMLHttpRequest|WebSocket|EventSource)\b|\.(ajax|axios)\s*\()/,
    message:
      'The audio layer must have no network surface at all. Move any network code above the ' +
      'judgment boundary, where only text metadata exists.',
    allow: [],
    onlyIn: ['packages/audio'],
  },
  {
    id: 'no-audio-in-ipc',
    pattern: /(ipcRenderer|ipcMain)\.[a-zA-Z]+\([^)]*\b(AudioFrame|samples|pcm|Float32Array)\b/,
    message: 'Audio must not cross a process boundary. Send ClassificationResult metadata instead.',
    allow: [],
  },
  {
    id: 'no-direction-or-distance-claims',
    pattern: /\b(soundDirection|estimateDistance|directionOfArrival|angleOfArrival)\b/,
    message:
      'A single microphone cannot know direction or distance. Do not present a guess as a fact ' +
      'to someone relying on it.',
    allow: [],
  },
];

async function* walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      yield* walk(join(dir, entry.name));
    } else if (SCAN_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) {
      yield join(dir, entry.name);
    }
  }
}

function isRuleApplicable(rule, relativePath) {
  const normalized = relativePath.split(sep).join('/');
  if (rule.allow.some((allowed) => normalized.startsWith(allowed))) return false;
  if (rule.onlyIn !== undefined) {
    return rule.onlyIn.some((prefix) => normalized.startsWith(prefix));
  }
  return true;
}

const violations = [];

for (const scanDir of SCAN_DIRS) {
  for await (const file of walk(join(repoRoot, scanDir))) {
    const relativePath = relative(repoRoot, file);
    const contents = await readFile(file, 'utf8');
    const lines = contents.split(/\r?\n/);

    for (const rule of RULES) {
      if (!isRuleApplicable(rule, relativePath)) continue;

      lines.forEach((line, index) => {
        // A line that explains the ban is not a line that breaks it.
        const trimmed = line.trim();
        if (trimmed.startsWith('*') || trimmed.startsWith('//')) return;
        if (!rule.pattern.test(line)) return;

        violations.push({
          file: relativePath.split(sep).join('/'),
          line: index + 1,
          rule: rule.id,
          message: rule.message,
          text: trimmed.slice(0, 120),
        });
      });
    }
  }
}

if (violations.length === 0) {
  console.log(`privacy check passed (${RULES.length} rules)`);
  process.exit(0);
}

console.error(`\nprivacy check FAILED with ${violations.length} violation(s):\n`);
for (const violation of violations) {
  console.error(`  ${violation.file}:${violation.line}  [${violation.rule}]`);
  console.error(`    ${violation.message}`);
  console.error(`    > ${violation.text}\n`);
}
process.exit(1);
