import { Emitter } from '@kiku/shared';
import type { Unsubscribe } from '@kiku/shared';
import type { AudioFrame } from '../types/index.ts';
import { createAudioFrame } from '../types/index.ts';

export class MicrophonePermissionError extends Error {
  constructor(cause?: unknown) {
    super('[kiku] microphone permission was denied or no input device is available');
    this.name = 'MicrophonePermissionError';
    this.cause = cause;
  }
}

export interface AudioCaptureOptions {
  /** Length of the analysis window handed to the classifier. */
  readonly frameDurationMs?: number;
  /** How often a frame is emitted. Smaller than frameDurationMs gives overlap. */
  readonly hopMs?: number;
  /** Requested context rate. The browser may refuse and pick its own. */
  readonly sampleRate?: number;
}

/**
 * Opens the microphone and emits short, self-disposing frames.
 *
 * Implementations must hold a bounded amount of audio - one analysis window -
 * and must never accumulate a growing buffer, write to disk, or use MediaRecorder.
 */
export interface AudioCapture {
  readonly active: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  onFrame(listener: (frame: AudioFrame) => void): Unsubscribe;
  onError(listener: (error: Error) => void): Unsubscribe;
}

/** No-op capture for the main process, tests, and simulated-only runs. */
export class NullAudioCapture implements AudioCapture {
  readonly #frames = new Emitter<AudioFrame>();
  readonly #errors = new Emitter<Error>();
  #active = false;

  get active(): boolean {
    return this.#active;
  }

  async start(): Promise<void> {
    this.#active = true;
  }

  async stop(): Promise<void> {
    this.#active = false;
  }

  onFrame(listener: (frame: AudioFrame) => void): Unsubscribe {
    return this.#frames.subscribe(listener);
  }

  onError(listener: (error: Error) => void): Unsubscribe {
    return this.#errors.subscribe(listener);
  }
}

/**
 * YAMNet needs at least 0.975 s (15600 samples at 16 kHz) to emit a single
 * patch, so a 960 ms window - the figure usually quoted for YAMNet - is
 * actually just short and produces no prediction at all. 1024 ms is the
 * smallest round number that clears it.
 */
const DEFAULT_FRAME_MS = 1024;
const DEFAULT_HOP_MS = 512;

/**
 * Ask the browser for a 16 kHz AudioContext, which is what YAMNet expects.
 * Chromium resamples the microphone stream into the context for us, so the
 * classifier's own resampler stays a fallback rather than the normal path.
 */
const DEFAULT_SAMPLE_RATE = 16000;

/**
 * Web Audio microphone capture.
 *
 * Uses an AnalyserNode polled on a timer rather than MediaRecorder or a growing
 * buffer: the ring buffer below is allocated once, overwritten in place, and
 * zeroed on stop. Nothing is ever written to disk and no audio leaves this class
 * except as a short-lived AudioFrame that the consumer is expected to release.
 */
export class WebAudioCapture implements AudioCapture {
  readonly #frames = new Emitter<AudioFrame>();
  readonly #errors = new Emitter<Error>();
  readonly #frameDurationMs: number;
  readonly #hopMs: number;
  readonly #sampleRate: number;

  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
  #analyser: AnalyserNode | null = null;
  #sourceNode: MediaStreamAudioSourceNode | null = null;
  #ring: Float32Array | null = null;
  #ringWrite = 0;
  #ringFilled = 0;
  // The DOM typings require an ArrayBuffer-backed view, not a SharedArrayBuffer one.
  #scratch: Float32Array<ArrayBuffer> | null = null;
  #pollHandle: ReturnType<typeof setInterval> | null = null;
  #hopHandle: ReturnType<typeof setInterval> | null = null;
  #active = false;

  constructor(options: AudioCaptureOptions = {}) {
    this.#frameDurationMs = options.frameDurationMs ?? DEFAULT_FRAME_MS;
    this.#hopMs = options.hopMs ?? DEFAULT_HOP_MS;
    this.#sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  }

  get active(): boolean {
    return this.#active;
  }

  async start(): Promise<void> {
    if (this.#active) return;

    if (typeof navigator === 'undefined' || navigator.mediaDevices === undefined) {
      throw new MicrophonePermissionError('navigator.mediaDevices is unavailable');
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch (error) {
      throw new MicrophonePermissionError(error);
    }

    // A browser may ignore the requested rate; the frame reports whatever rate
    // it actually got, and the classifier resamples if it has to.
    const context = new AudioContext({ sampleRate: this.#sampleRate });
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;

    const sourceNode = context.createMediaStreamSource(stream);
    sourceNode.connect(analyser);
    // Deliberately not connected to context.destination: Kiku must not play the
    // microphone back through the speakers.

    const ringLength = Math.max(
      analyser.fftSize,
      Math.round((this.#frameDurationMs / 1000) * context.sampleRate),
    );

    this.#stream = stream;
    this.#context = context;
    this.#analyser = analyser;
    this.#sourceNode = sourceNode;
    this.#ring = new Float32Array(ringLength);
    this.#scratch = new Float32Array(analyser.fftSize);
    this.#ringWrite = 0;
    this.#ringFilled = 0;
    this.#active = true;

    // Poll fast enough that consecutive reads overlap rather than drop samples.
    const pollMs = Math.max(10, Math.floor((analyser.fftSize / context.sampleRate) * 1000 * 0.5));
    this.#pollHandle = setInterval(() => {
      this.#poll();
    }, pollMs);
    this.#hopHandle = setInterval(() => {
      this.#emitFrame();
    }, this.#hopMs);
  }

  async stop(): Promise<void> {
    if (!this.#active) return;
    this.#active = false;

    if (this.#pollHandle !== null) clearInterval(this.#pollHandle);
    if (this.#hopHandle !== null) clearInterval(this.#hopHandle);
    this.#pollHandle = null;
    this.#hopHandle = null;

    this.#sourceNode?.disconnect();
    this.#sourceNode = null;
    this.#analyser = null;

    for (const track of this.#stream?.getTracks() ?? []) {
      track.stop();
    }
    this.#stream = null;

    const context = this.#context;
    this.#context = null;
    if (context !== null) {
      await context.close().catch(() => undefined);
    }

    // Wipe the residue rather than waiting for the collector.
    this.#ring?.fill(0);
    this.#scratch?.fill(0);
    this.#ring = null;
    this.#scratch = null;
    this.#ringWrite = 0;
    this.#ringFilled = 0;
  }

  onFrame(listener: (frame: AudioFrame) => void): Unsubscribe {
    return this.#frames.subscribe(listener);
  }

  onError(listener: (error: Error) => void): Unsubscribe {
    return this.#errors.subscribe(listener);
  }

  #poll(): void {
    const analyser = this.#analyser;
    const ring = this.#ring;
    const scratch = this.#scratch;
    if (analyser === null || ring === null || scratch === null) return;

    try {
      analyser.getFloatTimeDomainData(scratch);
    } catch (error) {
      this.#errors.emit(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    for (let i = 0; i < scratch.length; i += 1) {
      ring[this.#ringWrite] = scratch[i] ?? 0;
      this.#ringWrite = (this.#ringWrite + 1) % ring.length;
    }
    this.#ringFilled = Math.min(ring.length, this.#ringFilled + scratch.length);
  }

  #emitFrame(): void {
    const ring = this.#ring;
    const context = this.#context;
    if (ring === null || context === null) return;
    if (this.#ringFilled < ring.length) return;
    if (this.#frames.size === 0) return;

    // Copy the ring into chronological order. This copy is the only audio that
    // escapes the class, and the consumer releases it after inference.
    const samples = new Float32Array(ring.length);
    for (let i = 0; i < ring.length; i += 1) {
      samples[i] = ring[(this.#ringWrite + i) % ring.length] ?? 0;
    }

    this.#frames.emit(
      createAudioFrame({
        samples,
        sampleRate: context.sampleRate,
        startedAt: Date.now() - this.#frameDurationMs,
      }),
    );
  }
}
