# Tuning `config/behavior.json`

This file is the single source of truth for how a detected sound becomes a mascot
reaction. It is read from disk by the Electron main process at startup, so you can
edit it and restart the app without a rebuild. The bundled copy is the fallback if
the file is missing or invalid.

## Shape

```jsonc
{
  "version": 2,
  "groups":         { "<group>": ["<AudioSet display name>", ...] },
  "urgency":        { "<group>": 1 | 2 | 3 },
  "state_by_group": { "<group>": "<mascot action>" },
  "ignore":         { "labels": ["Silence", ...] },
  "thresholds":     { "loudness_rms": 0, "class_score": 0, "nn_cosine": 0 },
  "windows_seconds":{ "missed_after": 0, "desensitize": 0, "log_retention_hours": 0 },
  "feedback":       { "ask_on_novel_label": true, "cooldown_seconds": 90, ... },
  "user_taught":    {}
}
```

Groups are `notification`, `alert`, `human`, `animal`, `impact`. Mascot actions are
`alert`, `startle`, `run_to_door`, `sign`, `turn_around`, `missed`.

An invalid file is rejected with a specific message by `parseBehaviorConfig` and
the app falls back to the bundled copy rather than starting in a broken state.

## Labels

Labels are AudioSet display names, matched case-insensitively against YAMNet's
output.

**Synonym names.** AudioSet calls things `"Smoke detector, smoke alarm"`,
`"Baby cry, infant cry"`, `"Thump, thud"`. Each comma-separated alias of the
*model's* label is matched against the configured names, so writing
`"Smoke detector"` here is enough.

Only the model label is split. A configured name is never widened, so an entry
cannot quietly start matching sounds it was not meant to.

## `ignore.labels`

A 521-class model always returns a ranked list, so a quiet room comes back as
`Silence: 1.00` rather than as no answer at all. Left alone, that becomes an
event twice a second forever and the mascot reacts continuously to nothing. This
is not hypothetical — it is what the first run with real inference did.

`ignore.labels` lists the AudioSet classes that describe the *room* rather than
an event: `Silence`, `Inside, small room`, `Environmental noise`, `White noise`
and friends. When the model's own top guess is one of them, the honest reading is
that nothing happened.

Kiku only looks *further down* the ranked list once `thresholds.class_score` has
been measured. Without a floor the runner-up is typically noise — real captures
showed `Rustle: 0.03`, `Animal: 0.01` — and reporting that as "누가 불러요" to
someone who cannot check by ear is the worst thing this app can do.

## Zero means "not measured yet"

Every threshold and window ships as `0`. That is deliberate, and the runtime
treats `0` as **disabled** — never as "accept everything".

| Field | At `0` | Once measured |
| --- | --- | --- |
| `thresholds.loudness_rms` | Unclassified sounds are ignored; the `alert` state never fires | Sounds at or above this RMS trigger `alert` before classification |
| `thresholds.class_score` | Every prediction is accepted, and Kiku never looks past an ambient top-1 | Low-confidence predictions are dropped; ambient top-1 can be looked past |
| `thresholds.nn_cosine` | Taught sounds are **stored but never matched back** | Nearest-neighbour matches above this similarity win |
| `windows_seconds.missed_after` | The `missed` state never fires | An unacknowledged reaction lapses into `missed` after this long |
| `windows_seconds.desensitize` | Repeats are counted but never suppressed | A repeat of the same label inside the window is suppressed |
| `windows_seconds.log_retention_hours` | The log is bounded by size only | Entries older than this are dropped |

Please do not fill these in with plausible-looking numbers. A guessed
`loudness_rms` means Kiku tells a deaf user "something happened" when nothing did,
and they have no way to check. Measure first.

### How to measure them

1. **`loudness_rms`** — log frame RMS for a few minutes of an ordinary quiet room,
   then for real events (a door, a knock, a doorbell). Pick a value above the
   noise floor's 99th percentile and below the quietest real event.
2. **`class_score`** — the event log now records `feedback` (`correct` / `wrong`)
   against every label, which is exactly the data this needs. Collect a few
   hundred answered events and choose the point where precision matters more
   than recall. Kiku reporting nothing is better than Kiku reporting the wrong
   thing.
3. **`nn_cosine`** — teach several sounds, then measure the similarity
   distribution of matches versus non-matches and take the separating value.
   Until this is set, teaching stores vectors that are never consulted.
4. **`desensitize`** — how long a repeated doorbell should stay one event.
   Seconds, chosen by feel, not by measurement.
5. **`missed_after`** — how long a reaction can go unacknowledged before it is
   worth showing as missed. Also a design choice.

## `feedback`

When Kiku asks the user what a sound was.

| Field | Meaning |
| --- | --- |
| `ask_on_unknown_group` | Ask when the label maps to no group |
| `ask_on_novel_label` | Ask the first time a label is heard |
| `low_confidence_below` | Ask below this score. **0 = not measured, trigger off** |
| `periodic_every_n_events` | Spot-check after this many quiet events. 0 disables |
| `cooldown_seconds` | Minimum gap between questions. 0 disables |
| `max_asks_per_hour` | Hard cap on interruptions. 0 disables |
| `prompt_timeout_seconds` | How long a question waits before withdrawing. 0 = forever |

The cadence values ship with **real defaults**, unlike the thresholds. They are
product decisions about how often interrupting someone is acceptable — the same
category as the mascot's hold durations — not measurements. Getting them wrong
makes Kiku annoying; getting a threshold wrong makes it lie.

`low_confidence_below` is the exception. It is a measurement, so it follows the
zero rule.

Tune these downward rather than upward. A mascot that interrogates you after
every sound gets muted within a day, and a muted Kiku helps nobody.

## What is *not* in this file

Two urgency adjustments live in `LocalJudgmentEngine` because they are behaviour
rules, not measurements:

- a sound repeating three or more times raises urgency by one;
- a sound during quiet hours (23:00–06:00) raises urgency by one, if it was
  already urgency 2 or above.

Speech-bubble copy lives in `packages/core/src/judgment/lines.ts`, the questions
in `packages/core/src/feedback/feedback.ts`, and hold durations per urgency in
`packages/core/src/behavior/mascotCommand.ts`.
