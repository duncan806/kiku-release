#!/usr/bin/env node
/**
 * Measure the thresholds that `config/behavior.json` currently leaves at 0.
 *
 * The project rule is that a `0` threshold means "not measured yet" and is
 * treated as disabled, and that nobody invents a value. This is the script that
 * earns the right to change them.
 *
 * Inputs:  ESC-50 (`pnpm fetch:dataset`) + vendored YAMNet (`pnpm fetch:model`)
 * Outputs: docs/calibration/results.json and a summary on stdout
 *
 * Run with `pnpm calibrate`. Takes ~20 minutes on CPU for the default sample.
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadYamnet,
  decodeWav,
  resampleLinear,
  runYamnet,
  computeRms,
  cosineSimilarity,
  YAMNET_SAMPLE_RATE,
} from './lib/yamnetRunner.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const esc50Dir = join(repoRoot, 'assets', 'datasets', 'esc50');
const modelDir = join(repoRoot, 'assets', 'models', 'yamnet');
const outDir = join(repoRoot, 'docs', 'calibration');

/** Clips per ESC-50 category. 40 is all of them; 12 keeps the run to ~20 min. */
const PER_CATEGORY = Number(process.env['KIKU_CALIBRATE_PER_CATEGORY'] ?? 12);

/**
 * ESC-50 category -> the Kiku group that category *should* produce.
 *
 * These are the sounds Kiku explicitly claims: reporting the group is a true
 * positive, reporting nothing is a miss.
 *
 * The first version of this table listed only eight categories and scored
 * everything else as a negative, which made precision look like 0.51. Most of
 * those "errors" turned out to be correct behaviour judged against a wrong
 * answer key - `church_bells` really is a `Bell`, and `laughing` really is a
 * person being present, which is all Kiku's `human` group claims.
 */
const EXPECTED_GROUP = {
  doorbell: 'notification',
  clock_alarm: 'notification',
  church_bells: 'notification',
  siren: 'alert',
  crying_baby: 'human',
  door_wood_knock: 'human',
  laughing: 'human',
  coughing: 'human',
  sneezing: 'human',
  clapping: 'human',
  dog: 'animal',
  cat: 'animal',
  glass_breaking: 'impact',
};

/**
 * Defensible but not claimed. Scored neither way.
 *
 * These genuinely belong to the group acoustically, but are not part of what
 * Kiku promises, so counting them as failures would understate precision and
 * counting them as successes would flatter recall. A rooster is an animal; a
 * firework does sound like an impact; footsteps are a person moving about.
 *
 * The discipline that keeps this honest: a category goes here only if a user
 * seeing that reaction would shrug, not object. Anything a user would call wrong
 * stays a negative.
 */
const ACCEPTABLE_GROUP = {
  chirping_birds: 'animal',
  crow: 'animal',
  hen: 'animal',
  rooster: 'animal',
  pig: 'animal',
  sheep: 'animal',
  cow: 'animal',
  frog: 'animal',
  insects: 'animal',
  crickets: 'animal',
  fireworks: 'impact',
  breathing: 'human',
  snoring: 'human',
  footsteps: 'human',
  brushing_teeth: 'human',
  drinking_sipping: 'human',
  car_horn: 'alert',
};

async function main() {
  const config = JSON.parse(await readFile(join(repoRoot, 'config', 'behavior.json'), 'utf8'));
  const groupsByLabel = buildLabelIndex(config.groups);
  const ignored = new Set((config.ignore?.labels ?? []).map((l) => l.trim().toLowerCase()));

  const meta = parseMeta(await readFile(join(esc50Dir, 'meta', 'esc50.csv'), 'utf8'));
  const sampled = sampleByCategory(meta, PER_CATEGORY);
  console.log(
    `Calibrating on ${sampled.length} clips (${PER_CATEGORY}/category over ${new Set(meta.map((m) => m.category)).size} categories)`,
  );

  const context = await loadYamnet(modelDir);

  // Resolve ambience to class indices so patch selection matches the app.
  const ambientIndices = new Set();
  context.labels.forEach((label, index) => {
    if (isIgnored(label, ignored)) ambientIndices.add(index);
  });
  console.log(`  ${ambientIndices.size} of ${context.labels.length} classes marked ambient`);
  const rows = [];
  const started = Date.now();

  for (const [index, entry] of sampled.entries()) {
    const buffer = await readFile(join(esc50Dir, 'audio', entry.filename));
    const { samples, sampleRate } = decodeWav(buffer);
    const waveform = resampleLinear(samples, sampleRate, YAMNET_SAMPLE_RATE);

    const { classifications, embedding } = runYamnet(context, waveform, ambientIndices);
    const bestAny = classifications[0] ?? null;
    const bestEvent = classifications.find((c) => !isIgnored(c.label, ignored)) ?? null;

    rows.push({
      filename: entry.filename,
      category: entry.category,
      expectedGroup: EXPECTED_GROUP[entry.category] ?? null,
      acceptableGroup: ACCEPTABLE_GROUP[entry.category] ?? null,
      rms: computeRms(waveform),
      topLabel: bestAny?.label ?? null,
      topScore: bestAny?.score ?? 0,
      topIsAmbient: bestAny === null ? false : isIgnored(bestAny.label, ignored),
      eventLabel: bestEvent?.label ?? null,
      eventScore: bestEvent?.score ?? 0,
      predictedGroup:
        bestEvent === null ? null : (groupsByLabel.get(normalise(bestEvent.label)) ?? null),
      embedding,
    });

    if ((index + 1) % 50 === 0) {
      const rate = (Date.now() - started) / (index + 1);
      const remaining = Math.round(((sampled.length - index - 1) * rate) / 1000);
      console.log(`  ${index + 1}/${sampled.length}  (~${remaining}s left)`);
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    model: 'yamnet@1',
    dataset: `ESC-50 (${sampled.length} clips, ${PER_CATEGORY}/category)`,
    ambientTopOne: analyseAmbientTopOne(rows),
    classScore: analyseClassScore(rows),
    nnCosine: analyseNnCosine(rows),
    loudness: analyseLoudness(rows),
    confusions: analyseConfusions(rows),
    recallGaps: analyseRecallGaps(rows),
  };

  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'results.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  // Per-clip output, so a different criterion can be tried without spending
  // another half hour on inference. This is the artefact that makes the run
  // re-analysable; the summary above is just one reading of it.
  await writeFile(
    join(outDir, 'clips.csv'),
    [
      'filename,category,expected_group,rms,top_label,top_score,top_is_ambient,event_label,event_score,predicted_group',
      ...rows.map((r) =>
        [
          r.filename,
          r.category,
          r.expectedGroup ?? '',
          r.rms.toFixed(5),
          JSON.stringify(r.topLabel ?? ''),
          r.topScore.toFixed(4),
          r.topIsAmbient,
          JSON.stringify(r.eventLabel ?? ''),
          r.eventScore.toFixed(4),
          r.predictedGroup ?? '',
        ].join(','),
      ),
    ].join('\n') + '\n',
    'utf8',
  );

  printReport(report);
  console.log(`\nWritten to ${join(outDir, 'results.json')} and clips.csv`);
}

// --- analyses ---------------------------------------------------------------

/**
 * How often is the model's top-1 an ambience label even though a real event is
 * present?
 *
 * This decides whether "top-1 is ambient means nothing happened" is a safe rule.
 * Scores are collapsed with max across patches, and a 5-second clip containing a
 * one-second bark is four seconds of silence - so `Silence` can take the max
 * while `Dog` sits below it.
 */
function analyseAmbientTopOne(rows) {
  const events = rows.filter((r) => r.expectedGroup !== null);
  const ambientTop = events.filter((r) => r.topIsAmbient);
  const recoverable = ambientTop.filter((r) => r.predictedGroup === r.expectedGroup);

  return {
    eventClips: events.length,
    ambientTopOne: ambientTop.length,
    ambientTopOneRate: ratio(ambientTop.length, events.length),
    correctUnderneath: recoverable.length,
    note:
      'Clips that contain a real Kiku-relevant event but whose top-1 label is ambience. ' +
      'If this is non-trivial, treating an ambient top-1 as "nothing happened" drops real events.',
  };
}

/**
 * Sweep `thresholds.class_score`.
 *
 * Positives: clips whose ESC-50 category maps to a Kiku group.
 * Negatives: every other category - rain, wind, chainsaw. A negative that gets
 * confidently mapped into a Kiku group is a false alarm, which for this audience
 * costs more than a miss: a mascot that cries doorbell at the rain gets muted.
 */
function analyseClassScore(rows) {
  const sweep = [];

  for (let t = 0; t <= 0.9; t += 0.02) {
    const threshold = Number(t.toFixed(2));
    const fired = rows.filter((r) => r.predictedGroup !== null && r.eventScore >= threshold);

    const truePositive = fired.filter((r) => r.predictedGroup === r.expectedGroup).length;
    // Defensible reactions are excluded from the denominator rather than
    // counted either way - see ACCEPTABLE_GROUP.
    const acceptable = fired.filter(
      (r) => r.predictedGroup !== r.expectedGroup && r.predictedGroup === r.acceptableGroup,
    ).length;
    const falsePositive = fired.length - truePositive - acceptable;
    const positives = rows.filter((r) => r.expectedGroup !== null).length;

    sweep.push({
      threshold,
      fired: fired.length,
      truePositive,
      acceptable,
      falsePositive,
      precision: ratio(truePositive, truePositive + falsePositive),
      recall: ratio(truePositive, positives),
    });
  }

  // Precision-first: the cheapest way to lose this user's trust is a confident
  // wrong answer they cannot check by ear.
  const viable = sweep.filter((s) => s.precision >= 0.8 && s.recall > 0);
  const recommended = viable.sort((a, b) => b.recall - a.recall)[0] ?? null;

  return { sweep, recommended, criterion: 'highest recall at precision >= 0.80' };
}

/**
 * Sweep `thresholds.nn_cosine` for taught-sound matching.
 *
 * Positive pairs: two clips of the same ESC-50 category (the same kind of sound,
 * different recordings) - which is what "that is my doorbell again" looks like.
 * Negative pairs: different categories.
 */
function analyseNnCosine(rows) {
  const positives = [];
  const negatives = [];

  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const similarity = cosineSimilarity(rows[i].embedding, rows[j].embedding);
      (rows[i].category === rows[j].category ? positives : negatives).push(similarity);
    }
  }

  positives.sort((a, b) => a - b);
  negatives.sort((a, b) => a - b);

  const sweep = [];
  for (let t = 0.3; t <= 0.99; t += 0.01) {
    const threshold = Number(t.toFixed(2));
    const tp = countAtLeast(positives, threshold);
    const fp = countAtLeast(negatives, threshold);
    sweep.push({
      threshold,
      truePositiveRate: ratio(tp, positives.length),
      falsePositiveRate: ratio(fp, negatives.length),
      precision: ratio(tp, tp + fp),
    });
  }

  // A false match means Kiku says "우리 집 초인종" about someone else's sound.
  // Target a 1% false-positive rate and report whatever recall that leaves.
  const recommended = sweep.find((s) => s.falsePositiveRate <= 0.01) ?? null;

  return {
    positivePairs: positives.length,
    negativePairs: negatives.length,
    positiveMedian: percentile(positives, 0.5),
    negativeMedian: percentile(negatives, 0.5),
    negativeP99: percentile(negatives, 0.99),
    sweep,
    recommended,
    criterion: 'lowest threshold with false-positive rate <= 1%',
  };
}

/**
 * Loudness, reported but deliberately NOT recommended.
 *
 * ESC-50 clips are curated recordings at their own gain levels, not this room
 * through this microphone. An RMS threshold derived from them would be a number
 * with a decimal point and no meaning. The noise floor is a property of the
 * user's hardware and has to be measured on the device.
 */
function analyseLoudness(rows) {
  const events = rows
    .filter((r) => r.expectedGroup !== null)
    .map((r) => r.rms)
    .sort((a, b) => a - b);

  return {
    eventRmsP05: percentile(events, 0.05),
    eventRmsMedian: percentile(events, 0.5),
    recommended: null,
    note:
      'NOT transferable. ESC-50 gain levels are not this microphone in this room, so ' +
      'thresholds.loudness_rms must stay 0 until it is measured on-device.',
  };
}

/**
 * What the false positives actually are.
 *
 * A bare precision number is not actionable: it cannot distinguish "the model is
 * wrong" from "behavior.json maps a label too broadly" from "the ground truth
 * here is too strict". This lists the confusions so the difference is visible.
 *
 * Several are arguable rather than wrong - church bells really are a bell, and
 * fireworks really do sound like an impact - which is exactly why the table
 * belongs in the output instead of being folded into one ratio.
 */
function analyseConfusions(rows) {
  const counts = new Map();

  for (const row of rows) {
    if (row.predictedGroup === null) continue;
    if (row.predictedGroup === row.expectedGroup) continue;
    if (row.predictedGroup === row.acceptableGroup) continue;

    const key = `${row.category} -> ${row.predictedGroup}`;
    const entry = counts.get(key) ?? {
      category: row.category,
      group: row.predictedGroup,
      count: 0,
      labels: new Map(),
    };
    entry.count += 1;
    entry.labels.set(row.eventLabel, (entry.labels.get(row.eventLabel) ?? 0) + 1);
    counts.set(key, entry);
  }

  return [...counts.values()]
    .sort((a, b) => b.count - a.count)
    .map((entry) => ({
      category: entry.category,
      predictedGroup: entry.group,
      count: entry.count,
      viaLabels: [...entry.labels.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([l, n]) => `${l} x${n}`),
      expectedByGroundTruth: EXPECTED_GROUP[entry.category] ?? null,
    }));
}

/**
 * Sounds Kiku should react to, heard correctly, and then dropped.
 *
 * The other half of the precision story. YAMNet labels a bark `Animal` at 0.99
 * and `config/behavior.json`'s animal group lists only Dog/Bark/Cat/Meow, so the
 * event maps to no group and nothing happens. That is a config gap, not a model
 * failure, and it is invisible in a precision number - the clip simply never
 * fires, so it is neither a true nor a false positive.
 *
 * Each row here is a label worth considering for the config.
 */
function analyseRecallGaps(rows) {
  const counts = new Map();

  for (const row of rows) {
    if (row.expectedGroup === null) continue;
    if (row.predictedGroup !== null) continue;
    if (row.eventLabel === null) continue;

    const key = `${row.category}|${row.eventLabel}`;
    const entry = counts.get(key) ?? { category: row.category, label: row.eventLabel, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }

  return [...counts.values()].sort((a, b) => b.count - a.count);
}

// --- helpers ----------------------------------------------------------------

function buildLabelIndex(groups) {
  const index = new Map();
  for (const [group, labels] of Object.entries(groups)) {
    for (const label of labels) index.set(normalise(label), group);
  }
  return index;
}

/** Match AudioSet synonym names the same way the app does. */
function isIgnored(label, ignored) {
  return aliases(label).some((alias) => ignored.has(alias));
}

function aliases(label) {
  const full = normalise(label);
  return [full, ...full.split(',').map((part) => part.trim())].filter((a) => a.length > 0);
}

function normalise(label) {
  return label.trim().toLowerCase();
}

function parseMeta(csv) {
  return csv
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [filename, fold, target, category] = line.split(',');
      return { filename, fold: Number(fold), target: Number(target), category };
    });
}

function sampleByCategory(meta, perCategory) {
  const byCategory = new Map();
  for (const entry of meta) {
    const list = byCategory.get(entry.category) ?? [];
    if (list.length < perCategory) list.push(entry);
    byCategory.set(entry.category, list);
  }
  return [...byCategory.values()].flat();
}

function countAtLeast(sortedAscending, threshold) {
  let low = 0;
  let high = sortedAscending.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sortedAscending[mid] >= threshold) high = mid;
    else low = mid + 1;
  }
  return sortedAscending.length - low;
}

function percentile(sortedAscending, fraction) {
  if (sortedAscending.length === 0) return null;
  const index = Math.min(
    sortedAscending.length - 1,
    Math.max(0, Math.round(fraction * (sortedAscending.length - 1))),
  );
  return Number(sortedAscending[index].toFixed(4));
}

function ratio(numerator, denominator) {
  return denominator === 0 ? 0 : Number((numerator / denominator).toFixed(4));
}

function printReport(report) {
  const { ambientTopOne, classScore, nnCosine, loudness } = report;

  console.log(`\n=== ambient top-1 ===`);
  console.log(
    `  ${ambientTopOne.ambientTopOne}/${ambientTopOne.eventClips} real-event clips ` +
      `(${(ambientTopOne.ambientTopOneRate * 100).toFixed(1)}%) have an AMBIENT top-1 label`,
  );
  console.log(
    `  of those, ${ambientTopOne.correctUnderneath} have the correct group ranked underneath`,
  );

  console.log(`\n=== thresholds.class_score ===`);
  if (classScore.recommended === null) {
    console.log('  no threshold reached the precision target');
  } else {
    const r = classScore.recommended;
    console.log(
      `  recommend ${r.threshold}  (precision ${(r.precision * 100).toFixed(1)}%, ` +
        `recall ${(r.recall * 100).toFixed(1)}%)  [${classScore.criterion}]`,
    );
  }

  console.log(`\n=== thresholds.nn_cosine ===`);
  console.log(
    `  same-category median ${nnCosine.positiveMedian}, ` +
      `different-category median ${nnCosine.negativeMedian} (p99 ${nnCosine.negativeP99})`,
  );
  if (nnCosine.recommended === null) {
    console.log('  no threshold reached the false-positive target');
  } else {
    const r = nnCosine.recommended;
    console.log(
      `  recommend ${r.threshold}  (matches ${(r.truePositiveRate * 100).toFixed(1)}% of same-sound pairs, ` +
        `false matches ${(r.falsePositiveRate * 100).toFixed(2)}%)  [${nnCosine.criterion}]`,
    );
  }

  console.log(`\n=== confusions (what Kiku would report, vs the ground truth) ===`);
  for (const confusion of report.confusions.slice(0, 12)) {
    const expected = confusion.expectedByGroundTruth ?? 'nothing';
    console.log(
      `  ${String(confusion.count).padStart(3)}x  ${confusion.category} -> ${confusion.predictedGroup} ` +
        `(expected ${expected})  via ${confusion.viaLabels.slice(0, 2).join(', ')}`,
    );
  }

  console.log(`\n=== recall gaps (right sound, no configured label) ===`);
  for (const gap of report.recallGaps.slice(0, 10)) {
    console.log(`  ${String(gap.count).padStart(3)}x  ${gap.category}  heard as ${gap.label}`);
  }

  console.log(`\n=== thresholds.loudness_rms ===`);
  console.log(`  event RMS p05 ${loudness.eventRmsP05}, median ${loudness.eventRmsMedian}`);
  console.log(`  NO RECOMMENDATION - ${loudness.note}`);
}

main().catch((error) => {
  console.error(`calibrate failed: ${error.message}`);
  console.error(error.stack);
  process.exit(1);
});
