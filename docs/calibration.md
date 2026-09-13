# Calibration

`config/behavior.json` ships its thresholds at `0`, meaning "not measured yet",
and the runtime treats that as *disabled* rather than as "accept everything".
`pnpm calibrate` is the script that earns the right to change them.

```powershell
pnpm fetch:model     # YAMNet, ~13 MB
pnpm fetch:dataset   # ESC-50, ~600 MB
pnpm calibrate       # ~25 min on CPU
```

Results land in `docs/calibration/results.json`, including the full sweeps, so a
different precision/recall trade-off can be chosen without re-running inference.

## What it measures, and what it cannot

| Threshold | Measurable from ESC-50? | Why |
| --- | --- | --- |
| `thresholds.class_score` | **Yes** | Labelled clips give true and false positives directly |
| `thresholds.nn_cosine` | **Yes** | Same-category pairs are the "that sound again" case |
| `thresholds.loudness_rms` | **No** | ESC-50 gain levels are not your microphone in your room |

The loudness floor is a property of the user's hardware and the room, not of the
model. A number derived from a curated dataset would have a decimal point and no
meaning, so the script reports the distribution and explicitly declines to
recommend a value. That one stays `0` until it is measured on-device.

## Measured values (2026-09-13, 800 clips)

| Threshold | Value | Basis |
| --- | --- | --- |
| `class_score` | **0.30** | ESC-50 precision/recall curve + the observed on-device noise floor |
| `nn_cosine` | **0.62** | 1% false-match rate on same-category pairs |
| `loudness_rms` | **0** (unmeasured) | Not derivable from ESC-50 |

### `class_score = 0.30`

Two measurements, because neither alone is enough. ESC-50 gives the curve:

| threshold | precision | recall |
| --- | --- | --- |
| 0.0 | 0.856 | 0.839 |
| 0.2 | 0.860 | 0.833 |
| 0.4 | 0.874 | 0.828 |
| 0.8 | 0.938 | 0.708 |

Read alone, that curve recommends `0` — precision already clears the 0.80 bar.
But **every ESC-50 clip contains a sound**, so the curve cannot say what happens
when nothing is happening, and that is exactly where the live app failed. A quiet
room produced non-ambient runner-ups at 0.03–0.09 (`Rustle 0.03`, `Animal 0.04`,
`Rattle 0.09`), while genuine detections landed far higher (`Typing 0.95`,
`Telephone 0.88`, `Beep, bleep 0.68`, `Speech 0.62`).

0.30 sits above that observed floor and below real detections, and costs about 1%
of recall on the curve. The floor half of it is one machine's microphone in one
room, informally observed — it should be re-measured per device, and it is the
weakest number in this file.

### `nn_cosine = 0.62`

Matches 55.5% of same-category pairs at a 0.97% false-match rate.

ESC-50 "same category" means *different dogs and different doorbells*, whereas
Kiku matches the same doorbell in the same room through the same microphone — so
real recall should be better than 55.5%. The threshold is set for precision on
purpose: a false match means Kiku says "우리 집 초인종" about someone else's sound.

## What the measurement changed in the product

- **`class_score` and `nn_cosine` stopped being 0**, which switched on
  taught-sound recognition. Before this, naming a sound stored a vector that
  nothing ever consulted.
- **The ambient top-1 rule was deleted.** 42% of clips containing a real
  Kiku-relevant sound have an ambient top-1, and 31% have the correct group
  ranked directly underneath. Refusing to look past `Silence` was discarding
  roughly a third of the events this app exists to catch.
- **`config/behavior.json` groups were widened** from measured recall gaps: a
  bark that YAMNet calls `Animal` at 0.99 mapped to nothing, and a siren called
  `Emergency vehicle` mapped to nothing.

### Verified on-device after applying

Same quiet room, same 12 seconds, with the microphone live:

| `class_score` | events logged |
| --- | --- |
| 0 (before) | 20 |
| 0.30 (after) | 0 |

The 20 were the room itself — `Vehicle 14%`, `Mechanical fan 11%`,
`Mechanisms 13%` — all landing in the `unknown` group. Dev events still fire
normally, so the pipeline is intact; the threshold removed the floor and nothing
else.

## Known weaknesses in these numbers

- **No ambient-only negatives.** ESC-50 has no "quiet room" class, so the false
  alarm rate while nothing is happening is unmeasured. This is the gap the
  on-device work should close first.
- **`door_wood_creaks` is heard as `Crying, sobbing`.** A creaking door telling a
  deaf user that someone is crying is the worst error this app can make, and 0.30
  does not reliably suppress it.
- **`glass_breaking` is often heard as `Breaking`**, which the config does not
  map. Easy to add, but every added label widens the false-positive surface, so
  it wants a measurement rather than a guess.

## Method

**Data.** ESC-50: 2000 clips, 50 environmental categories, 5 seconds each
(CC BY-NC 3.0, K. J. Piczak). The script samples evenly across all 50 categories
rather than only the relevant ones, because the categories Kiku does *not* care
about — rain, wind, chainsaw, helicopter — are what make false positives
measurable.

**Positives** are the categories Kiku explicitly claims:

| ESC-50 | Group |
| --- | --- |
| `doorbell`, `clock_alarm`, `church_bells` | notification |
| `siren` | alert |
| `door_wood_knock`, `crying_baby`, `laughing`, `coughing`, `sneezing`, `clapping` | human |
| `dog`, `cat` | animal |
| `glass_breaking` | impact |

**Defensible but unclaimed** categories are scored neither way: a rooster really
is an animal, a firework really does sound like an impact, footsteps really are a
person moving about. Counting those as failures understates precision; counting
them as successes flatters recall.

The discipline that keeps this from becoming metric-gaming: a category goes in
that list only if a user seeing the reaction would shrug rather than object.
Anything a user would call wrong stays a negative.

This table was wrong at first. It listed eight categories and scored everything
else as a negative, which produced a precision of 0.51 — and inspecting the
confusions showed most of the "errors" were correct behaviour judged against a
bad answer key. `church_bells → notification` via the label `Bell` is not a
mistake. Fixing the answer key moved precision to 0.856 without changing a line
of product code, which is a good reminder that a metric is only as honest as its
ground truth.

**Negatives** are the remaining categories. A negative that gets confidently
mapped into a Kiku group is a false alarm — and for this audience a false alarm
costs more than a miss. A mascot that cries "초인종" at the rain gets muted, and a
muted Kiku helps nobody. So `class_score` is chosen precision-first: the highest
recall available at precision ≥ 0.80.

**Pairing for `nn_cosine`.** Two clips of the same ESC-50 category are two
recordings of the same kind of sound, which is exactly the "that is my doorbell
again" case. Different categories are the negative case. The threshold is chosen
at a 1% false-positive rate, because a false match means Kiku confidently says
"우리 집 초인종" about someone else's sound.

**Fidelity.** `scripts/lib/yamnetRunner.mjs` mirrors `YamnetAudioClassifier`
exactly: 16 kHz, outputs bound by name, scores collapsed with max across patches,
embedding taken from the most salient non-ambient patch. If the two drift apart,
the measured thresholds stop describing the app. That is a real risk and the
reason the duplication is deliberate rather than refactored away.

## Two bugs this found before it measured anything

Both were invisible in normal use and would have quietly degraded the product.

**1. The embedding was being taken from silence.** `selectEmbedding` picked the
patch with the highest score of any class. In a five-second clip holding a
one-second bark, the four quiet patches score `Silence: 1.00` while the loud one
reaches only `Dog: 0.59` — so the *silent* patch won, and Kiku stored the
embedding of nothing. Every such vector resembles every other, which showed up as
cosine ≈ 1.0 between unrelated clips. Taught-sound matching would have fired on
any quiet room. Patch selection now ignores ambient classes.

**2. "Ambient top-1 means nothing happened" was dropping real events.** The same
max-across-patches aggregation means a genuine doorbell in a mostly-quiet window
can rank below `Silence`. Measured on ESC-50, a large fraction of real
Kiku-relevant clips have an ambient top-1 — see `ambientTopOne` in the results.
The rule was safe against false alarms and expensive in misses, which is the
wrong trade for the one job this app has.

## Re-running

`KIKU_CALIBRATE_PER_CATEGORY` controls the sample size (default 12; 40 uses every
clip). Raise it before trusting a threshold to more decimal places than the
sample supports.

Re-run whenever the model changes, `ignore.labels` changes, or the aggregation in
`YamnetAudioClassifier` changes — all three move the numbers.
