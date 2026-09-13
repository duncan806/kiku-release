# Kiku

An Electron desktop mascot that makes environmental sound **visible**, for deaf
and hard-of-hearing desktop users.

Kiku listens through the microphone, classifies sounds locally, and tells you
what it heard through an animated mascot and speech bubbles — `초인종이에요.`,
`누가 불러요.`, `전자레인지가 울렸어요.` — rather than notification toasts.

Audio never leaves your machine and is never written to disk. Kiku does not
transcribe speech.

> **Kiku is not a safety device.** It does not replace fire alarms, smoke alarms,
> gas detectors, emergency alert systems, or certified accessibility hardware.

## Requirements

| Tool | Version used here |
| --- | --- |
| Node.js | 24.15.0 (≥ 20.19 required) |
| pnpm | 10.33.2 |
| Git | 2.47.1 |
| OS | Windows 11 (primary target; macOS later) |

If you do not have pnpm:

```powershell
corepack enable
corepack prepare pnpm@10.33.2 --activate
```

## Setup (Windows / PowerShell)

```powershell
cd C:\kiku
pnpm install
pnpm fetch:model
```

`pnpm install` also downloads the Electron binary — Electron 44 no longer ships a
postinstall script, so `apps/desktop` runs `install-electron` itself.

`pnpm fetch:model` vendors YAMNet (~13 MB) into `assets/models/yamnet/`. It is
gitignored, so run it once after a clean clone. Skip it and Kiku still runs, but
recognises nothing — and says so in the UI rather than pretending.

## Run

```powershell
pnpm dev
```

One command, one terminal. It builds the main and preload bundles, starts the
Vite dev server for the renderer, and launches Electron. A small transparent
mascot window appears at the bottom right of your primary display, always on top.

Drag the mascot to move the window. Click the speech bubble to dismiss it.

**To quit**, use the `⋯` menu in the panel, or right-click the tray icon. The
same menu offers **위치 초기화** (recentre, if you dragged the window somewhere
awkward) and **마우스 클릭 통과** (let clicks fall through to whatever is behind).

Click-through can only be turned off from the **tray** - once it is on, nothing
in the window itself receives a click.

To open DevTools alongside it:

```powershell
$env:KIKU_DEVTOOLS = "1"; pnpm dev
```

Renderer console output is mirrored into the terminal in dev, so you do not need
DevTools open just to see an error.

### Browser demo

```powershell
pnpm dev:web
```

Then open <http://localhost:5174>. Same mascot UI, same pipeline, no microphone and
no model — use the dev buttons.

## Trying it out

The microphone is on by default and recognition is real: YAMNet over 521 AudioSet
classes, running locally. Make a noise near the mic and the panel fills with what
it heard — `Typing 95%`, `Speech 62%`, `Beep, bleep 68%`.

A quiet room produces nothing, on purpose. YAMNet reports room tone as
`Silence`, which `config/behavior.json` lists under `ignore.labels`; treating
that as an event would have the mascot reacting twice a second to nothing.

The status line under the mic toggle says what Kiku can actually do —
`인식 yamnet@1 · 521종` when the model loaded, or a plain "꺼짐 — 소리를
구분하지 못해요" when it did not.

### 지난 소리 — what you missed

The panel keeps a running history with an unseen counter, collapsed by default.
It is the part you come back to after leaving the desk: a speech bubble lasts a
few seconds, and you cannot ask the room what happened while you were gone.

Labels are shown in Korean where a translation exists (`차량`, `초인종`), with
the model's own AudioSet name underneath. Untranslated labels stay in English
rather than being guessed at.

### Teaching Kiku your sounds

Now and then Kiku asks what a sound was: when it hears something it cannot place,
the first time it hears a given label, or as an occasional spot-check.

* **맞아요 / 아니에요** — records whether the label was right.
* **이름 알려주기** — name the sound ("우리 집 초인종"). Kiku stores the name
  against the sound's *embedding*, a feature vector. The audio itself was
  discarded milliseconds after it was classified and cannot be recovered or
  played back.

Naming is only offered when an embedding exists, so dev-button events do not
offer it. The counter next to the recognition status (`+1`) shows how many
sounds you have taught.

Kiku will not ask twice about the same label, holds a cooldown between questions,
caps them per hour, and lets an unanswered question expire rather than nagging.
All of that is tunable in `config/behavior.json` under `feedback`.

> **Known limitation:** taught sounds are stored but not yet *matched back*.
> Matching needs `thresholds.nn_cosine`, which is still the unmeasured `0`
> placeholder, and nothing survives a restart yet.

### Dev event simulator

Use the **DEV · 이벤트 시뮬레이터** panel to drive the pipeline without making
noise:

| Button | Emits | Result |
| --- | --- | --- |
| 초인종 | `Doorbell` | `run_to_door`, "초인종이에요." |
| 사람 말소리 | `Speech` | `turn_around`, "누가 말하고 있어요." |
| 충격음 | `Glass` | `startle`, "유리 깨지는 소리가 났어요." |
| 동물 | `Dog` | `sign`, "강아지가 짖고 있어요." |
| 경보음 | `Fire alarm` | `startle`, "화재경보기 소리 같아요." |
| 미분류 소리 | `Chirp` | unmapped label → generic reaction |
| 초기화 | — | clears the bubble and the log |

These buttons do not set mascot state. They emit a classifier *label* into a
simulated sound source, and the event then travels the full
`SoundEvent → judgment → MascotCommand → state machine → UI` path — the same one
YAMNet uses. That is the point of the panel.

The panel appears in development builds only.

## Commands

```powershell
pnpm install        # install dependencies + the Electron binary
pnpm fetch:model    # vendor YAMNet into assets/models/ (once)
pnpm fetch:dataset  # vendor ESC-50 for calibration (once, ~600 MB)
pnpm calibrate      # measure the thresholds that ship as 0
pnpm dev            # launch the desktop mascot
pnpm dev:web        # browser demo on :5174
pnpm build          # typecheck, then build desktop and web
pnpm typecheck      # tsc across every package and app
pnpm lint           # ESLint
pnpm format         # Prettier (write)
pnpm test           # node:test — no test framework dependency
pnpm check:privacy  # scan for code that would break the privacy rules
pnpm check          # typecheck + lint + privacy + test
```

## Privacy

These are architectural constraints, not settings:

- Raw audio is **never uploaded** and **never written to disk**.
- The model is vendored locally and read from disk, never fetched at runtime —
  the renderer that touches the microphone cannot make a network request at all.
- Audio frames exist in memory for one inference and are then zeroed.
- Logs hold metadata only: timestamp, label, group, confidence, loudness, chosen
  behaviour, feedback.
- **No speech transcription.** Kiku reports that speech is present, nothing more.
- **No direction or distance.** One microphone cannot know either, so Kiku does
  not guess.
- If an LLM is ever used, it receives text metadata only — never audio.

Enforced by the type system (`AudioFrame` refuses to serialise), by ESLint, by
`pnpm check:privacy`, and by a production CSP of `connect-src 'none'` on the
window that touches the microphone.

## Layout

```
apps/desktop     Electron shell (main, preload, thin renderer)
apps/web         browser demo — same mascot UI, no duplication
packages/shared  primitives, Emitter, IPC contract
packages/audio   capture, YAMNet classifier, embedding, sound sources
packages/core    events, judgment, behaviour, memory, feedback, runtime
packages/ui      React mascot components
config           behavior.json — the tuning source of truth
assets/models    vendored YAMNet (gitignored; `pnpm fetch:model`)
docs             deeper notes
scripts          privacy checker, model fetcher
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the pipeline and what is currently
mocked, [docs/behavior-config.md](docs/behavior-config.md) for tuning,
[docs/privacy.md](docs/privacy.md) for how the privacy rules are enforced, and
[CLAUDE.md](CLAUDE.md) for the rules to follow when changing any of it.

## WebStorm

Open `C:\kiku` as the project root. It will pick up `tsconfig.base.json`, the
per-package `tsconfig.json` files, ESLint flat config, and Prettier automatically.
Run configurations are not committed; `pnpm dev` from the terminal is enough.
