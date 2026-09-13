import type { Judgment, JudgmentEngine, JudgmentInput, JudgmentTextEnhancer } from './judgment.ts';
import { toTextContext } from './judgment.ts';

/**
 * Wraps a deterministic engine with an optional text enhancer (an LLM, later).
 *
 * Three rules this class exists to enforce:
 *  1. The local judgment always runs first, so Kiku works offline and with no key.
 *  2. Only {@link toTextContext} output reaches the enhancer - text metadata, never audio.
 *  3. Urgency and action are decided locally and are NOT enhanceable. A remote
 *     model may rephrase the sentence; it may not decide how alarmed to be.
 */
export class EnhancedJudgmentEngine {
  readonly #base: JudgmentEngine;
  readonly #enhancer: JudgmentTextEnhancer;
  readonly #timeoutMs: number;

  constructor(base: JudgmentEngine, enhancer: JudgmentTextEnhancer, timeoutMs = 1500) {
    this.#base = base;
    this.#enhancer = enhancer;
    this.#timeoutMs = timeoutMs;
  }

  judge(input: JudgmentInput): Judgment {
    return this.#base.judge(input);
  }

  /** Returns the enhanced line, or the deterministic one if anything goes wrong. */
  async judgeAsync(input: JudgmentInput): Promise<Judgment> {
    const judgment = this.#base.judge(input);
    try {
      const line = await withTimeout(
        this.#enhancer.enhance(toTextContext(input, judgment)),
        this.#timeoutMs,
      );
      const trimmed = line.trim();
      return trimmed.length === 0 ? judgment : { ...judgment, line: trimmed };
    } catch (error) {
      console.warn('[kiku] judgment enhancer failed; using the local line', error);
      return judgment;
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = setTimeout(() => {
      reject(new Error(`[kiku] judgment enhancer timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(handle);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(handle);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
