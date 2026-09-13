# CLAUDE.md — working on Kiku

Read this before changing anything. It is the short version of the rules that
make Kiku what it is.

## What Kiku is

Kiku is an Electron desktop mascot for **deaf and hard-of-hearing desktop users**.

It listens to environmental sound through the microphone, classifies it locally,
and communicates what it heard through an **animated mascot and speech bubbles** —
not through ordinary notification toasts.

Example lines: `초인종이에요.` / `누가 불러요.` / `전자레인지가 울렸어요.`

The product language is Korean. Code, comments and docs are English.

**Kiku is not a safety device.** It must never claim, imply, or be described as a
replacement for fire alarms, smoke alarms, gas detectors, emergency systems, or
certified accessibility hardware. Do not write copy that suggests otherwise.

## The pipeline (everything flows through it)

```
Audio Source → Audio Capture → Classifier → SoundEvent → User Sound Memory
  → Judgment → MascotCommand → Mascot State Machine → Renderer
```

`KikuRuntime` (`packages/core/src/runtime/kikuRuntime.ts`) owns this. Whatever you
add, it goes through the pipeline. In particular:

- **Never set mascot state directly from a UI event handler.** The dev buttons
  emit a classifier *label* into `SimulatedSoundSource` and stop there. That is
  deliberate: the simulated path must be a faithful rehearsal of the real one, so
  swapping in real inference requires no downstream change.
- Adding a new sound source means implementing `SoundSource`. Nothing else moves.

## Privacy rules — architectural, not negotiable

1. **Raw audio is never uploaded.** Anywhere. For any reason.
2. **Raw audio is never written to disk.** No `MediaRecorder`, no audio files.
3. Audio frames live in memory for one inference and are then released.
   `MicrophoneSoundSource` releases every frame in a `finally`.
4. Logs may contain **metadata only**: timestamp, label, group, confidence,
   loudness, chosen behaviour, user feedback. That is the `EventLogEntry` type —
   if you want to add a field, first ask whether it could reconstruct the sound.
5. **No speech transcription.** Kiku reports that speech is *present*. It never
   reports what was said, and must never load an ASR model.
6. **No direction or distance.** A single microphone cannot know either. Do not
   display a guess to someone who is relying on this to understand their room.
   If multi-mic hardware ever exists, this can be revisited — not before.
7. If an LLM is ever used, it may receive **`JudgmentTextContext` and nothing
   else**: text metadata. Never audio, never embeddings, never a transcript.
   Urgency and action stay local; an LLM may only rephrase the sentence.

These are enforced in three places, all of which you should keep working:

- **Types**: `AudioFrame` throws on `toJSON()`, so serialising or IPC-sending one
  fails loudly. `ClassificationResult` and `SoundEvent` carry no samples.
- **Lint**: `eslint.config.js` bans `MediaRecorder` and `SpeechRecognition`.
- **`pnpm check:privacy`**: `scripts/check-privacy.mjs` greps for the specific
  mistakes that would break the promises above, including any network API inside
  `packages/audio`.

Renderer CSP sets `connect-src 'none'` in production builds: the window that
touches audio is physically incapable of making a network request.

## Directory boundaries

| Path | Owns | Must not |
| --- | --- | --- |
| `packages/shared` | primitives, `Emitter`, IPC contract | know about audio or React |
| `packages/audio` | capture, classifier, embedding, sources | have any network surface; know about mascots |
| `packages/core` | events, judgment, behaviour, memory, runtime | import React or Electron |
| `packages/ui` | React mascot components + the runtime hook | contain behaviour logic or thresholds |
| `apps/desktop` | Electron shell, window, IPC | reimplement any mascot UI or logic |
| `apps/web` | browser demo shell | reimplement any mascot UI or logic |
| `config/` | `behavior.json`, the tuning source of truth | contain code |

**Mascot logic lives in `packages/core/behavior`; mascot UI lives in
`packages/ui`.** Both apps are thin shells that mount the same `<KikuStage/>`.
This is why there is no `apps/desktop/src/mascot` — duplicating it between
Electron and web is the thing this structure exists to prevent.

## Recognition and the feedback loop

Recognition is **YAMNet** (521 AudioSet classes) running in the renderer. The
model is vendored by `pnpm fetch:model` into `assets/models/yamnet/`
(gitignored) and is **never fetched at runtime**: main reads the bytes from disk
and passes them over IPC, so the renderer keeps `connect-src none`. Do not
replace this with `loadGraphModel(url)` — that trades a verifiable guarantee
for one line of convenience.

If the model is missing, `FallbackAudioClassifier` falls back to the mock and
the UI says so. **Never let a degraded classifier look normal.** A deaf user
cannot tell "listening and recognising nothing" from "listening and nothing
happened", so the app has to say which one it is.

A 521-class model always returns a top label, including for a silent room.
`ignore.labels` in the config lists the classes that describe the room rather
than an event; when the top guess is one of them, nothing happened. Reaching
further down the ranked list is gated on a measured `class_score`, because the
runner-up is otherwise the noise floor.

**Feedback is how Kiku actually improves.** "Ding-dong" is what the model heard;
"우리 집 초인종" is what it means, and only the person in the room can connect
them. `FeedbackPolicy` decides when to ask, and — more importantly — when not
to: cooldown, hourly cap, never twice about the same label, and questions expire
instead of nagging. A mascot that interrogates you gets muted, and a muted Kiku
helps nobody. Tune the cadence in config, not in code.

Teaching stores `name + embedding`. Never store the audio, and never offer to
teach when no embedding exists (a dev-button event has none) — an input box that
silently discards the answer is worse than no input box.

## Thresholds belong in config

`config/behavior.json` is the single source of truth for label→group mapping,
urgency, mascot action, thresholds and time windows.

**The zeros in it are deliberate placeholders meaning "not measured yet."** The
runtime treats a `0` threshold or window as *disabled*, never as "accept
everything". Two consequences you will notice:

- The `missed` state never fires, because `windows_seconds.missed_after` is `0`.
- A loud-but-unclassified sound produces no reaction, because
  `thresholds.loudness_rms` is `0`. Staying silent is correct: claiming to have
  heard something we cannot distinguish from room tone is a lie told to someone
  who cannot check it themselves.

Do not invent production values. Measure them, then set them.

## UI rules

The audience cannot hear the app, so every signal has to be carried visually and
every mode has to be visible.

- **Never let a degraded state look normal.** A mascot recognising nothing looks
  exactly like a mascot that has heard nothing; a window ignoring clicks looks
  exactly like a window that is broken. Both are stated in the UI.
- **Urgency is the alert.** There is no loudness to carry it, so urgency 3 is
  visually distinct at a glance - ring, size, pulse - not one border colour away
  from urgency 1. Under `prefers-reduced-motion` the pulse is replaced by a
  stronger static treatment, never dropped.
- **Korean, not model output.** `displayLabel()` maps AudioSet strings to Korean
  and falls back to the raw label. An untranslated label is better than a wrong
  one, because the reader cannot check it against the sound.
- **The history is a feature, not a debug view.** Someone who stepped away cannot
  ask the room what happened. The unseen badge answers "did I miss anything?"
  without being opened.
- **The panel is near-opaque on purpose.** It floats over arbitrary desktop
  content; at 0.92 you could read a chat window through it. `backdrop-filter`
  does nothing here - Electron does not composite the desktop into the page.
- **There must always be a way to quit.** The window is frameless with no close
  button, and Windows 11 hides new tray icons behind an overflow chevron, so the
  tray alone is not enough. Both the in-window `⋯` menu and the tray offer quit,
  recentre, and click-through. Click-through in particular *must* stay reachable
  from the tray, since in that mode nothing in the window can be clicked.

## Coding conventions

- TypeScript strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`,
  `erasableSyntaxOnly`. **Avoid `any`** — it is a lint error.
- Relative imports carry the `.ts` / `.tsx` extension. Workspace packages are
  consumed as TypeScript source and bundled by Vite; none of them has a build step.
- Prefer boring code. No clever abstractions, no framework where a function will do.
- Inject `Clock` rather than calling `Date.now()` / `setTimeout` in logic that
  needs testing.
- Comments explain *why*, especially where a rule above is being enforced.

## Commands

```powershell
pnpm install     # also downloads the Electron binary via apps/desktop postinstall
pnpm fetch:model # vendors YAMNet into assets/models/ (once, ~13 MB)
pnpm fetch:dataset # vendors ESC-50 for calibration (once, ~600 MB)
pnpm calibrate   # measures the thresholds that ship as 0
pnpm dev         # launches the Electron mascot (single terminal)
pnpm dev:web     # browser demo on http://localhost:5174
pnpm build       # typecheck + build desktop and web
pnpm typecheck
pnpm lint
pnpm test        # node:test, no test framework dependency
pnpm check:privacy
pnpm check       # typecheck + lint + privacy + test
```

## Electron rules

`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Do not relax
any of them. The preload exposes exactly seven methods and no generic invoke
escape hatch; the renderer gets no filesystem or shell access. IPC payloads are
validated on both sides.

Workspace packages must be excluded from electron-vite's dependency
externalisation (`WORKSPACE_PACKAGES` in `electron.vite.config.ts`) — they are TS
source, and an externalised `require('@kiku/shared')` fails in a sandboxed preload.

## What NOT to do

- Do not record, persist, upload, or transcribe audio.
- Do not display direction or distance.
- Do not claim Kiku replaces a safety device.
- Do not bypass the event pipeline to move the mascot.
- Do not hardcode thresholds in `.ts` files.
- Do not add a backend, a database, auth, or cloud audio processing.
- Do not duplicate mascot UI between `apps/desktop` and `apps/web`.
- Do not add a dependency without a concrete reason it beats ~30 lines of code.
- Do not fetch the model (or anything else) from the renderer.
- Do not let the mascot react to ambience, or to a label the model scored at 3%.
- Do not make Kiku ask more often than the config allows.

## Platform

**Windows is the initial target** and the development platform (WebStorm).
macOS is later. Do not build OS abstraction layers before the second OS exists.
