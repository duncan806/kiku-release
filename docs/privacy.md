# Privacy design

Kiku's users cannot verify by ear what their computer is doing with their
microphone. That asymmetry is the reason these are architectural constraints
rather than a settings page.

## The promises

1. Raw audio is never uploaded to a server.
2. Raw audio is never written to disk.
3. Audio frames exist in memory only, for the duration of one inference.
4. Logs contain metadata only.
5. No speech transcription.
6. No inferred direction or distance.
7. If an LLM is used, it receives text metadata only.

## How each one is enforced

### 1 & 2 — no upload, no disk

- **CSP.** The production renderer is served with `connect-src 'none'`. The
  window that opens the microphone cannot make a network request of any kind:
  no `fetch`, no `XMLHttpRequest`, no `WebSocket`. A future bug cannot turn it
  into an uploader because there is nothing to turn.
- **The model is not an exception.** YAMNet is vendored to disk by
  `pnpm fetch:model` and read by the *main* process, which never touches audio;
  the bytes cross IPC once and are loaded with `tf.io.fromMemory`.
  `loadGraphModel(url)` would have been one line, but it would have meant
  loosening the CSP on the one window that handles microphone audio. The
  guarantee is worth more than the line.
- **`pnpm check:privacy`** fails the build if any network *call* appears anywhere
  in `packages/audio`, or if `MediaRecorder` appears anywhere at all.
- **ESLint** bans `MediaRecorder` and `SpeechRecognition` as restricted syntax.
- `.gitignore` excludes audio file extensions as a last line of defence — a
  backstop, not a permitted location.

### 3 — frames are short-lived

`AudioFrame` (`packages/audio/src/types/index.ts`) is the only type in the
codebase holding PCM:

- `release()` zeroes the buffer **in place** and detaches it, so the caller's
  original array is wiped too, not just Kiku's reference.
- `toJSON()` throws. An accidental `JSON.stringify`, a console dump, or a
  structured-clone IPC send fails loudly in development instead of silently
  leaking a recording.
- `MicrophoneSoundSource` releases every frame in a `finally`, so a classifier
  that throws cannot leave PCM alive.
- `WebAudioCapture` allocates its ring buffer once and overwrites it in place. It
  never grows a buffer, and it zeroes everything on `stop()`.
- The capture graph is deliberately **not** connected to
  `context.destination`: Kiku does not play the microphone back.

### 4 — metadata-only logs

`EventLogEntry` is the only shape Kiku may persist or display as history:
timestamp, label, group, confidence, loudness, action, urgency, the line Kiku
itself wrote, and user feedback. There is no samples field, no embedding, and no
transcript.

A unit test asserts the exact key set of a log entry, so adding an
audio-bearing field fails the suite.

Embeddings deliberately stop at the pipeline: `EventPipeline` uses them to match
taught sounds and does not attach them to the resulting `SoundEvent`.

**Embeddings held for feedback.** When Kiku asks "what was that?", the answer has
to attach itself to something, and the audio is long gone. So the embedding is
kept — in a bounded, TTL'd buffer, plus one pinned copy for the question actually
on screen. Both are released when the question closes, cleared when Kiku stops
listening, and never written to disk.

A 1024-d feature vector is not audio and cannot be played back, but it is still
the most sound-adjacent thing Kiku retains. It is therefore held for seconds, not
indefinitely, and the bound is on entry count *and* age.

### 4b — teaching stores a name, not a recording

`audio → embedding → discard audio → store vector`. When you name a sound, what
is stored is the name, the group, the embedding, and which model produced it.
There is no audio to store: it was released milliseconds after inference, before
the question was even asked.

The UI says so at the point of decision rather than burying it —
"소리는 저장하지 않아요. 특징 값만 기기 안에 남습니다." — and the naming option is
hidden entirely when no embedding exists, because an input box that silently
discards the answer is its own kind of dishonesty.

### 5 — no transcription

Kiku classifies `Speech` as a *presence*, turns the mascot around, and says
`누가 말하고 있어요.` It never reports content. YAMNet is a 521-class event
classifier, not an ASR model, and no ASR model may be added. The lint rules block
the browser speech APIs.

### 6 — no direction or distance

A single microphone provides neither. Presenting a guess as fact to someone who
is relying on Kiku to understand their room would be worse than saying nothing.
`pnpm check:privacy` flags identifiers like `soundDirection` and
`estimateDistance`.

If multi-microphone hardware ever exists, this can be revisited — with real
data, not an estimate.

### 7 — the LLM boundary

`JudgmentTextContext` is the whole of what an enhancer may see:

```ts
{ label, group, urgency, action, hour, repetitionCount, taughtName?, baseLine }
```

There is no parameter through which an `AudioFrame`, a sample buffer, or an
embedding could reach a network call — the boundary is a type, not a convention.

`EnhancedJudgmentEngine` additionally runs the local engine first and keeps
urgency and action local. A remote model may rephrase the sentence; it may not
decide how alarmed to be, and it may not prevent Kiku from working offline.

## A related honesty rule

Not a privacy rule, but it comes from the same place: **Kiku must not appear to
be working when it is not.**

A mascot that recognises nothing looks exactly like a mascot that recognises
everything and has heard nothing, and the person relying on it is the one who
cannot tell the difference by ear. So when the model fails to load, the fallback
is stated in the UI rather than logged to a console nobody opens, and the
recognition badge always says which classifier is live and how many classes it
knows.

## Threat model, honestly stated

This design defends against **accidental** leakage — a well-meaning change that
posts a buffer somewhere, a debug log that serialises a frame, a dependency that
phones home from the audio layer. Those are the realistic failure modes for a
small local app, and they are the ones the type system, the CSP and the checker
catch.

It does not defend against a malicious maintainer, a compromised dependency in
the main process, or someone with local machine access. Nothing in an Electron
app can.

## Adding something new

Before adding a field, a channel, or a dependency, ask:

1. Could this reconstruct the sound, or what was said?
2. Could this leave the device?
3. Does it claim knowledge Kiku does not have — direction, distance, certainty?

If any answer is yes, it does not go in.
