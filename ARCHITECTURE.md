# Kiku architecture

## The pipeline

```
                     ┌──────────────────────────────────────────┐
                     │  Audio Source                            │
                     │  microphone  ·  dev buttons  ·  fixtures  │
                     └────────────────────┬─────────────────────┘
                                          │
                     ┌────────────────────▼─────────────────────┐
   raw PCM, in       │  Audio Capture            [REAL]         │
   memory only  ───► │  WebAudioCapture: 16 kHz ring buffer     │
                     └────────────────────┬─────────────────────┘
                                          │ AudioFrame
                     ┌────────────────────▼─────────────────────┐
                     │  Classifier               [REAL]         │
                     │  YAMNet · 521 AudioSet classes           │
                     │  → scores + 1024-d embedding             │
                     └────────────────────┬─────────────────────┘
                                          │ ClassificationResult
          ╔═══════════════════════════════╪══════════════════════╗
          ║  no audio exists past this line                      ║
          ╚═══════════════════════════════╪══════════════════════╝
                                          │
                     ┌────────────────────▼─────────────────────┐
                     │  Event Pipeline           [REAL]         │
                     │  ambience filter · thresholds · grouping │
                     │  repetition · taught-sound match         │
                     └────────────────────┬─────────────────────┘
                                          │ SoundEvent
                     ┌────────────────────▼─────────────────────┐
                     │  Judgment                 [REAL, LOCAL]  │
                     │  LocalJudgmentEngine (+ optional LLM)    │
                     └──────────┬───────────────────┬───────────┘
                                │ MascotCommand     │ SoundEvent
                     ┌──────────▼──────────┐  ┌─────▼────────────────┐
                     │ Mascot State Machine│  │ Feedback Policy      │
                     │      [REAL]         │  │      [REAL]          │
                     └──────────┬──────────┘  └─────┬────────────────┘
                                │ MascotSnapshot    │ FeedbackRequest
                     ┌──────────▼───────────────────▼───────────┐
                     │  Renderer                 [REAL]         │
                     │  @kiku/ui, shared by Electron and web    │
                     └────────────────────┬─────────────────────┘
                                          │ FeedbackAnswer
                     ┌────────────────────▼─────────────────────┐
                     │  User Sound Memory     [REAL, IN-MEMORY] │
                     │  name + embedding → cosine match         │
                     └──────────────────────────────────────────┘
```

`KikuRuntime` owns every arrow. A dev button and a YAMNet prediction enter at the
top and take exactly the same route.

The loop closes at the bottom: a stored name feeds back into the pipeline's
taught-sound match, so "Ding-dong" becomes "우리 집 초인종" the next time.

## What is real and what is a mock today

| Piece | Status | Notes |
| --- | --- | --- |
| `WebAudioCapture` | **Real** | 16 kHz `AnalyserNode` into a fixed ring buffer, 1024 ms windows. Never records. |
| `YamnetAudioClassifier` | **Real** | YAMNet over 521 AudioSet classes, in the renderer, WebGL backend. Emits scores + a 1024-d embedding. |
| `MockAudioClassifier` | **Fallback** | Used only when the model is not downloaded. The UI says so out loud. |
| `MockAudioEmbeddingProvider` | **Unused in practice** | Only runs if a classifier supplies no embedding. YAMNet does. |
| `SimulatedSoundSource` | **Real** | The dev event source. Production-quality; how the behaviour layer is exercised. |
| `EventPipeline` | **Real** | Ambience filtering, thresholds, grouping, repetition, taught matching. |
| `FeedbackPolicy` | **Real** | Decides when to ask, and — mostly — when not to. |
| `InMemoryUserSoundMemory` | **Real, not persisted** | Teaching works end to end. Nothing survives a restart yet. |
| `LocalJudgmentEngine` | **Real** | Deterministic, offline, no model. This is what ships. |
| `EnhancedJudgmentEngine` | **Scaffold** | Wraps the local engine with an optional text enhancer. No adapter written. |
| `MascotStateMachine` | **Real** | Full transition set including `missed`. |
| `MascotFigure` | **Placeholder art** | CSS blob with eyes. Throwaway; the state contract is what matters. |
| `createTrayIcon` | **Placeholder art** | The same blob as an embedded 32x32 PNG. |
| `HistoryPanel` | **Real** | Metadata-only history with an unseen counter. |
| `WindowControls` | **Real** | Quit, recentre, click-through, in-window. |
| `displayLabel` | **Real, partial** | Korean names for the labels that matter; raw label otherwise. |

### Two things that are real but gated off

Both are gated by the unmeasured-threshold rule, not by missing code:

- **Taught-sound recognition.** A name and its embedding are stored correctly,
  but `thresholds.nn_cosine` is `0`, so `match()` returns `null` and a taught
  sound is never recognised yet. Storing is done; matching needs a measured
  similarity threshold.
- **The `alert` and `missed` states.** Gated on `thresholds.loudness_rms` and
  `windows_seconds.missed_after`, both still `0`.

## Layers

### Ear — `packages/audio`

`AudioCapture` → `AudioClassifier` → `ClassificationResult`.

`AudioFrame` is the only type that holds PCM. It throws on `toJSON()`, zeroes its
buffer on `release()`, and is released in a `finally` after every inference.
Nothing below this layer can see a sample.

**YAMNet specifics that cost real debugging time:**

- It needs **16 kHz** mono. `WebAudioCapture` asks for a 16 kHz `AudioContext`
  and the classifier resamples as a fallback if the browser refuses.
- It needs **at least 0.975 s** (15600 samples) to produce one patch. The
  commonly quoted "0.96 s window" is *just* short and yields no prediction at
  all, so the capture window is 1024 ms.
- Outputs must be bound **by name**. `model.outputs` reports
  `[Identity_2, Identity_1, Identity]` — the spectrogram first — so positional
  destructuring silently reads the wrong tensor.
- Scores are collapsed across patches with **max, not mean**: a doorbell
  occupying half the window should not be averaged away by the silence around it.
- The embedding is taken from the **most salient patch**, not averaged, for the
  same reason.

**Model delivery.** The model is never fetched at runtime. `pnpm fetch:model`
vendors it into `assets/models/yamnet/` (gitignored, ~13 MB), the Electron main
process reads it from disk, and the bytes cross IPC once via
`tf.io.fromMemory`. That is more work than `loadGraphModel(url)` and it buys
something specific: the renderer — the process that touches the microphone —
keeps a production CSP of `connect-src 'none'` and is *incapable* of making a
network request of any kind.

### Ambience filtering

A 521-class model always returns a ranked list, so a quiet room comes back as
`Silence: 1.00` rather than as no answer. Without filtering that becomes an event
twice a second, forever, and the mascot reacts continuously to nothing.

`config/behavior.json`'s `ignore.labels` lists the AudioSet classes that describe
the room rather than an event. When the model's own top guess is one of them, the
honest reading is that nothing happened.

Reaching *further down* the ranked list is deliberately gated on
`thresholds.class_score`: without a measured floor the runner-up is typically the
noise floor (`Rustle: 0.03`, `Animal: 0.01`), and turning that into "누가 불러요"
for someone who cannot check by ear is the worst failure this app has. The
deeper search switches itself on once a threshold exists.

### Memory and feedback — `packages/core/memory`, `packages/core/feedback`

`audio → embedding → discard audio → store vector`. The source audio is never
kept, so a taught sound cannot be played back — by construction, not by policy.

Feedback is how a generic AudioSet label becomes a sound the user recognises.
`FeedbackPolicy` decides when to ask:

| Trigger | Fires when |
| --- | --- |
| `unknown-sound` | The label maps to no configured group |
| `novel-label` | First time this label has been heard |
| `low-confidence` | Below `feedback.low_confidence_below` (0 = off) |
| `periodic` | A spot-check every N events |

The harder half is deciding when *not* to ask — a mascot that interrogates you
after every sound gets muted within a day, and a muted Kiku helps nobody. So
every trigger is subject to a cooldown, an hourly cap, and a rule against asking
about the same label twice. Questions expire unanswered rather than nagging.

**Embedding pinning.** The embedding behind the question currently on screen is
pinned in `KikuRuntime`, separately from the bounded `RecentEmbeddings` buffer.
This is not premature: with real inference producing an event every few hundred
milliseconds, the FIFO buffer evicted the pending question's vector long before
anyone could answer, and teaching failed every single time. The pinned copy is
released the moment the question closes.

### Judgment — `packages/core/judgment`

Takes `SoundEvent` + recent events + hour and returns `{ line, urgency, action }`.

`LocalJudgmentEngine` is deterministic and has no dependencies. Group → action
and group → urgency come from `config/behavior.json`. Two behaviour rules are in
code because they are rules, not measurements: a sound repeating ≥3 times and a
sound during quiet hours each raise urgency by one.

An LLM, if ever added, receives `JudgmentTextContext` — label, group, urgency,
hour, repetition count, the local line — and may only return a rephrased
sentence. It cannot change urgency or action, and there is no parameter through
which audio could reach it.

### Body — `packages/core/behavior` + `packages/ui`

```
mic off              → sleeping
mic on               → idle
loud, unclassified   → alert          (gated on a measured loudness threshold)
notification group   → run_to_door
alert / impact group → startle
human group          → turn_around
animal group         → sign
hold elapsed, unseen → missed         (gated on a measured missed_after window)
acknowledged         → idle
```

The machine holds an action for a duration derived from urgency, then releases to
idle. It owns no React state and no DOM, which is what lets Electron, the web
demo and the tests drive the same machine.

## The window, and why it needs a tray

A frameless, transparent, always-on-top window has no chrome, which means no
close button, no menu bar, and in production no taskbar entry. It is also
draggable, so it can be pushed off the edge of a display.

Three escape hatches exist, and all three are necessary:

| Route | Covers |
| --- | --- |
| In-window `⋯` menu | Quit, recentre, click-through - discoverable, always visible |
| Tray menu | The same, plus show/hide. Survives the window being unclickable |
| Global accelerator | Click-through only. Survives *both* the window being unclickable and the tray icon being hidden |

The tray alone is not enough: Windows 11 files new tray icons behind an overflow
chevron, so anything living only there is effectively hidden. The accelerator
alone is not enough either - `globalShortcut.register` returns false rather than
throwing when another application already owns the combination, which happened on
the first machine this was tested on. `ClickThroughController` tries a list of
candidates and reports which one won, and the UI names a key only if one did.

`ClickThroughController` also exists because three separate controls can change
one piece of state. Before it, the tray kept its own copy and showed the opposite
of reality after a toggle from the window.

## Structure, and one deviation from the brief

```
apps/
  desktop/        Electron shell: window, IPC, config + model file reads
    electron/main, electron/preload
    src/          thin renderer that mounts <KikuStage/>
  web/            browser demo that mounts the same <KikuStage/>
packages/
  shared/         primitives, Emitter, IPC contract
  audio/          capture, classifier (YAMNet + mock), embedding, sources
  core/           config, events, judgment, behavior, memory, feedback, runtime
  ui/             React mascot components + useKikuRuntime
config/           behavior.json (also the @kiku/behavior-config package)
assets/models/    vendored YAMNet (gitignored; `pnpm fetch:model`)
scripts/          check-privacy.mjs, fetch-yamnet.mjs
```

The brief sketched `apps/desktop/src/mascot/`. **Mascot UI lives in
`packages/ui` instead**, with mascot *logic* in `packages/core/behavior`. The
brief also required that `apps/web` reuse the React mascot UI without
duplication, and those two things cannot both be true: whatever lives under
`apps/desktop/src` is not importable by `apps/web` without one app depending on
the other. Hoisting it into a package makes both apps thin shells.

`config/` is also a workspace package (`@kiku/behavior-config`) exporting
`behavior.json`, so Node, TypeScript and Vite all resolve the same file the same
way with no bundler-only alias.

## Packages have no build step

Every `@kiku/*` package exports `./src/index.ts` directly and is bundled by the
consuming app. There is no intermediate `dist`, no build ordering, no stale
output.

Two consequences worth remembering:

- electron-vite externalises `dependencies` by default, and an externalised
  workspace package fails to resolve at runtime — fatally so in a sandboxed
  preload. They are excluded explicitly in `electron.vite.config.ts`.
- TensorFlow.js is imported **dynamically** inside `YamnetAudioClassifier`, so
  the web demo and the tests never pull it into their bundles.

## Process model and trust

The microphone is opened by the **renderer**, classified in the renderer, and
released there. PCM never crosses a process boundary — there is no IPC channel
that could carry it.

The main process does a handful of things: create the window, read
`config/behavior.json`, read the model bytes, and toggle click-through.
`contextIsolation`, `sandbox` and `nodeIntegration: false` are all at their safe
settings, and the preload exposes seven methods with no generic invoke.
