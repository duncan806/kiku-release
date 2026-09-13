import type { ClassificationResult, SoundSource, SoundSourceStatus } from '@kiku/audio';
import { Emitter, systemClock } from '@kiku/shared';
import type { Clock, Unsubscribe } from '@kiku/shared';
import type { BehaviorConfig } from '../config/behaviorConfig.ts';
import { MascotStateMachine } from '../behavior/mascotStateMachine.ts';
import type { MascotSnapshot } from '../behavior/mascotStateMachine.ts';
import { toMascotCommand } from '../behavior/mascotCommand.ts';
import { EventLog } from '../events/eventLog.ts';
import type { EventLogEntry, UserFeedback } from '../events/eventLog.ts';
import { EventPipeline } from '../events/eventPipeline.ts';
import type { SoundEvent } from '../events/soundEvent.ts';
import type { JudgmentEngine } from '../judgment/judgment.ts';
import { LINE_UNCLASSIFIED } from '../judgment/lines.ts';
import type { TaughtSoundSummary, UserSoundMemory } from '../memory/userSoundMemory.ts';
import { RecentEmbeddings } from '../memory/recentEmbeddings.ts';
import type { FeedbackAnswer, FeedbackRequest } from '../feedback/feedback.ts';
import { FeedbackPolicy } from '../feedback/feedbackPolicy.ts';

export interface KikuRuntimeOptions {
  readonly config: BehaviorConfig;
  readonly sources: readonly SoundSource[];
  readonly judgment: JudgmentEngine;
  readonly memory?: UserSoundMemory;
  readonly clock?: Clock;
}

export interface KikuRuntimeState {
  readonly mascot: MascotSnapshot;
  readonly log: readonly EventLogEntry[];
  readonly error: string | null;
  /** The question Kiku is currently asking, if any. */
  readonly feedback: FeedbackRequest | null;
  /** What the hearing layer is actually capable of right now. */
  readonly recognition: SoundSourceStatus | null;
  /** Sounds the user has named, newest first. */
  readonly taughtSounds: readonly TaughtSoundSummary[];
}

/**
 * The one object that owns the pipeline:
 *
 *   SoundSource -> EventPipeline -> SoundEvent -> JudgmentEngine
 *               -> MascotCommand -> MascotStateMachine -> subscribers
 *
 * Every source goes through the same path. Adding real inference later means
 * constructing a different `SoundSource`; nothing in this file changes.
 */
export class KikuRuntime {
  readonly #emitter = new Emitter<KikuRuntimeState>();
  readonly #pipeline: EventPipeline;
  readonly #machine: MascotStateMachine;
  readonly #judgment: JudgmentEngine;
  readonly #log: EventLog;
  readonly #clock: Clock;
  readonly #sources: readonly SoundSource[];
  readonly #subscriptions: Unsubscribe[] = [];
  readonly #feedbackPolicy: FeedbackPolicy;
  readonly #recentEmbeddings: RecentEmbeddings;
  readonly #memory: UserSoundMemory | undefined;
  #feedbackTimer: number | null = null;
  /**
   * The embedding for the question currently on screen, held apart from the
   * ring buffer.
   *
   * With a real classifier an event arrives every few hundred milliseconds, so
   * a FIFO buffer evicts the embedding long before the user has read the
   * question, let alone answered it. Whatever Kiku is asking about has to
   * survive exactly as long as the asking does, so it gets pinned here and is
   * released the moment the question closes.
   */
  #pendingEmbedding: { eventId: string; embedding: Float32Array } | null = null;

  #config: BehaviorConfig;
  #state: KikuRuntimeState;
  #started = false;
  /**
   * Bumped by every start/stop. `start()` awaits each source, so a stop issued
   * while that is in flight must be able to invalidate it - otherwise the late
   * `wake()` wins and the mascot looks awake with nothing listening.
   */
  #generation = 0;

  constructor(options: KikuRuntimeOptions) {
    this.#config = options.config;
    this.#clock = options.clock ?? systemClock;
    this.#judgment = options.judgment;
    this.#sources = options.sources;
    this.#log = new EventLog();
    this.#pipeline = new EventPipeline({
      config: options.config,
      ...(options.memory === undefined ? {} : { memory: options.memory }),
      clock: this.#clock,
    });
    this.#machine = new MascotStateMachine({
      clock: this.#clock,
      missedAfterSeconds: options.config.windowsSeconds.missedAfter,
    });
    this.#memory = options.memory;
    this.#feedbackPolicy = new FeedbackPolicy({
      config: options.config.feedback,
      clock: this.#clock,
    });
    // Long enough to survive the question being on screen, and no longer.
    this.#recentEmbeddings = new RecentEmbeddings({
      ttlMs: Math.max(60_000, (options.config.feedback.promptTimeoutSeconds + 60) * 1000),
    });

    this.#state = {
      mascot: this.#machine.getSnapshot(),
      log: this.#log.recent(),
      error: null,
      feedback: null,
      recognition: null,
      taughtSounds: [],
    };

    this.#subscriptions.push(
      this.#machine.subscribe((mascot) => {
        this.#publish({ ...this.#state, mascot });
      }),
    );

    for (const source of this.#sources) {
      this.#subscriptions.push(
        source.onResult((result) => {
          void this.#handleResult(source, result);
        }),
        source.onError((error) => {
          this.#publish({ ...this.#state, error: error.message });
        }),
      );
    }
  }

  getState(): KikuRuntimeState {
    return this.#state;
  }

  subscribe(listener: (state: KikuRuntimeState) => void): Unsubscribe {
    return this.#emitter.subscribe(listener);
  }

  get config(): BehaviorConfig {
    return this.#config;
  }

  setConfig(config: BehaviorConfig): void {
    this.#config = config;
    this.#pipeline.setConfig(config);
    this.#machine.setMissedAfterSeconds(config.windowsSeconds.missedAfter);
    this.#feedbackPolicy.setConfig(config.feedback);
  }

  /** Start every source and wake the mascot. */
  async start(): Promise<void> {
    if (this.#started) return;
    const generation = ++this.#generation;
    this.#publish({ ...this.#state, error: null });

    const failures: string[] = [];
    for (const source of this.#sources) {
      try {
        await source.start();
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }

    if (this.#generation !== generation) return;

    // The simulated source cannot fail, so Kiku still wakes when the microphone
    // is unavailable - the dev pipeline stays usable and the reason is shown.
    this.#started = this.#sources.some((source) => source.listening);
    if (this.#started) this.#machine.wake();

    // Ask the sources what they can actually do now that they have loaded. A
    // degraded classifier has to reach the UI, not just the console.
    this.#publish({
      ...this.#state,
      recognition: this.#currentRecognition(),
      error: failures.length > 0 ? failures.join('; ') : this.#state.error,
    });
  }

  async stop(): Promise<void> {
    this.#generation += 1;
    for (const source of this.#sources) {
      try {
        await source.stop();
      } catch (error) {
        console.warn('[kiku] failed to stop a sound source', error);
      }
    }
    this.#started = false;
    this.#clearFeedback();
    // Nothing about the last sounds outlives listening.
    this.#recentEmbeddings.clear();
    this.#machine.sleep();
  }

  acknowledge(): void {
    const eventId = this.#state.mascot.lastEventId;
    this.#machine.acknowledge();
    if (eventId !== null) this.#log.setFeedback(eventId, 'unknown');
  }

  recordFeedback(eventId: string, feedback: UserFeedback): void {
    this.#log.setFeedback(eventId, feedback);
    this.#publish({ ...this.#state, log: this.#log.recent() });
  }

  /**
   * Answer the question Kiku is currently asking.
   *
   * This is the only way a generic AudioSet label becomes a sound the user
   * recognises: "Ding-dong" is what the model heard, "우리 집 초인종" is what it
   * means, and only the person in the room can make that connection.
   *
   * Teaching stores the embedding under the given name. There is no audio to
   * store - it was released right after inference - so what is kept cannot be
   * played back.
   */
  async answerFeedback(requestId: string, answer: FeedbackAnswer): Promise<void> {
    const request = this.#state.feedback;
    // Ignore answers to a question that has already expired or been replaced,
    // so a slow click cannot label the wrong event.
    if (request === null || request.id !== requestId) return;

    // Take the pinned embedding before clearing, since clearing releases it.
    const pinned =
      this.#pendingEmbedding?.eventId === request.eventId ? this.#pendingEmbedding.embedding : null;
    this.#clearFeedback();

    switch (answer.kind) {
      case 'correct':
        this.#log.setFeedback(request.eventId, 'correct');
        this.#feedbackPolicy.markKnown(request.label);
        break;

      case 'wrong':
        this.#log.setFeedback(request.eventId, 'wrong');
        break;

      case 'teach':
        await this.#teach(request, answer.name, pinned);
        break;

      case 'dismiss':
        break;
    }

    this.#recentEmbeddings.forget(request.eventId);
    this.#publish({
      ...this.#state,
      log: this.#log.recent(),
      taughtSounds: await this.#listTaught(),
    });
  }

  /** Clear the bubble and the history without stopping the sources. */
  reset(): void {
    this.#pipeline.reset();
    this.#log.clear();
    this.#machine.reset();
    this.#clearFeedback();
    this.#feedbackPolicy.reset();
    this.#recentEmbeddings.clear();
    this.#publish({
      ...this.#state,
      mascot: this.#machine.getSnapshot(),
      log: this.#log.recent(),
      error: null,
      feedback: null,
    });
  }

  /**
   * Terminal: after this the runtime stops publishing and cannot be restarted.
   *
   * React callers should NOT call this from an effect cleanup - StrictMode's
   * double-invoke would tear down a runtime that `useMemo` then hands back on
   * the second pass, leaving a live-looking object that never updates. Call
   * `stop()` there instead; the runtime holds no OS resources once stopped.
   */
  dispose(): void {
    for (const unsubscribe of this.#subscriptions) unsubscribe();
    this.#subscriptions.length = 0;
    this.#clearFeedback();
    this.#recentEmbeddings.clear();
    this.#machine.dispose();
    this.#emitter.clear();
  }

  async #handleResult(source: SoundSource, result: ClassificationResult): Promise<void> {
    // Loud-but-unclassified is a first-class state: Kiku says "something
    // happened" before it can say what, rather than staying silent.
    //
    // But it is gated on a *measured* loudness threshold. While
    // `thresholds.loudness_rms` is still the 0 placeholder there is no way to
    // tell a door slamming from room tone, and reacting anyway would mean
    // telling someone who cannot hear that a sound occurred when we do not
    // know that. Silence is the honest default until the threshold is measured.
    if (result.classifications.length === 0) {
      const threshold = this.#config.thresholds.loudnessRms;
      if (threshold > 0 && result.loudness >= threshold) {
        this.#machine.notice(LINE_UNCLASSIFIED);
      }
      return;
    }

    const outcome = await this.#pipeline.process(result, source.kind);
    if (outcome.kind !== 'event') return;

    const { event } = outcome;

    // Hold the embedding briefly so that if Kiku asks "what was that?", the
    // user's answer has a vector to attach itself to. The audio is already gone.
    if (result.embedding !== undefined) {
      this.#recentEmbeddings.remember(event.id, result.embedding, this.#clock.now());
    }
    const judgment = this.#judgment.judge({
      event,
      recentEvents: this.#pipeline.recentEvents,
      hour: new Date(event.timestamp).getHours(),
    });

    // Metadata only. There is no path from here back to a sample buffer.
    this.#log.append({
      eventId: event.id,
      timestamp: event.timestamp,
      label: event.label,
      group: event.group,
      confidence: event.confidence,
      loudness: event.loudness,
      action: judgment.action,
      urgency: judgment.urgency,
      line: judgment.line,
      feedback: 'unknown',
    });
    this.#log.trimOlderThan(this.#config.windowsSeconds.logRetentionHours, this.#clock.now());

    this.#state = { ...this.#state, log: this.#log.recent() };
    this.#machine.apply(toMascotCommand(event, judgment));

    // React first, ask second. The user should see what Kiku thinks happened
    // before being asked to grade it.
    this.#maybeAsk(event.id, event);
  }

  #maybeAsk(eventId: string, event: SoundEvent): void {
    // One question at a time. Stacking prompts turns help into an interrogation.
    if (this.#state.feedback !== null) return;

    const embedding = this.#recentEmbeddings.get(eventId, this.#clock.now());
    const request = this.#feedbackPolicy.consider({
      event,
      canTeach: this.#memory !== undefined && embedding !== undefined,
    });
    if (request === null) return;

    // Pin it. The ring buffer will have evicted this long before an answer
    // arrives, because real inference keeps filling it.
    this.#pendingEmbedding = embedding === undefined ? null : { eventId, embedding };
    this.#publish({ ...this.#state, feedback: request });

    if (Number.isFinite(request.expiresAt)) {
      this.#feedbackTimer = this.#clock.setTimeout(() => {
        this.#feedbackTimer = null;
        // An unanswered question disappears rather than nagging. Silence is a
        // legitimate answer, and the log entry simply stays 'unknown'.
        if (this.#state.feedback?.id === request.id) {
          this.#publish({ ...this.#state, feedback: null });
        }
      }, request.expiresAt - request.askedAt);
    }
  }

  async #teach(
    request: FeedbackRequest,
    rawName: string,
    pinned: Float32Array | null,
  ): Promise<void> {
    const name = rawName.trim();
    const memory = this.#memory;
    if (name.length === 0 || memory === undefined) return;

    // The pinned copy is the one that matters; the ring buffer is only a
    // fallback for a question raised before pinning existed.
    const embedding = pinned ?? this.#recentEmbeddings.get(request.eventId, this.#clock.now());
    if (embedding === undefined || embedding === null) {
      // The window closed before the answer arrived. Say so rather than
      // pretending the sound was learned.
      this.#publish({
        ...this.#state,
        error: '소리를 기억할 시간이 지났어요. 다음에 다시 물어볼게요.',
      });
      return;
    }

    await memory.remember({
      name,
      group: request.group,
      providerId: this.#state.recognition?.classifierId ?? 'unknown',
      embedding,
    });

    this.#log.setFeedback(request.eventId, 'correct');
    this.#feedbackPolicy.markKnown(request.label);
  }

  async #listTaught(): Promise<readonly TaughtSoundSummary[]> {
    if (this.#memory === undefined) return [];
    const sounds = await this.#memory.list();
    return [...sounds].sort((a, b) => b.createdAt - a.createdAt);
  }

  #currentRecognition(): SoundSourceStatus | null {
    for (const source of this.#sources) {
      const status = source.getStatus();
      if (status !== null) return status;
    }
    return null;
  }

  #clearFeedback(): void {
    if (this.#feedbackTimer !== null) {
      this.#clock.clearTimeout(this.#feedbackTimer);
      this.#feedbackTimer = null;
    }
    // The question is over, so the reason to keep its embedding is over too.
    this.#pendingEmbedding = null;
    if (this.#state.feedback !== null) {
      this.#state = { ...this.#state, feedback: null };
    }
  }

  #publish(state: KikuRuntimeState): void {
    this.#state = state;
    this.#emitter.emit(state);
  }
}
