import type { SoundGroup } from '@kiku/audio';
import type { Timestamp } from '@kiku/shared';

/**
 * Why Kiku is asking.
 *
 * Each reason has a different question, because "I have never heard this
 * before" and "I think this was a doorbell, was it?" are different admissions
 * and deserve different wording.
 */
export type AskReason = 'unknown-sound' | 'novel-label' | 'low-confidence' | 'periodic';

/**
 * A question Kiku is putting to the user about a sound it just reported.
 *
 * This is how Kiku improves: a generic AudioSet label ("Ding-dong") becomes
 * *your* doorbell only because you told it so. Everything here is text and
 * metadata; the sound itself is long gone by the time the question appears.
 */
export interface FeedbackRequest {
  readonly id: string;
  readonly eventId: string;
  /** The model label Kiku reported. */
  readonly label: string;
  readonly group: SoundGroup;
  readonly reason: AskReason;
  /** The question, in the product's language. */
  readonly question: string;
  /** What Kiku said it was, so the user can simply confirm or deny. */
  readonly suggestion: string | null;
  /**
   * Whether naming this sound would actually work. Teaching needs an embedding,
   * and simulated events do not have one - offering a text box that silently
   * discards the answer would be worse than not offering it.
   */
  readonly canTeach: boolean;
  readonly askedAt: Timestamp;
  readonly expiresAt: Timestamp;
}

export type FeedbackAnswer =
  | { readonly kind: 'correct' }
  | { readonly kind: 'wrong' }
  /** "This is our doorbell." The name is stored against the embedding. */
  | { readonly kind: 'teach'; readonly name: string }
  | { readonly kind: 'dismiss' };

export const FEEDBACK_QUESTIONS: Readonly<Record<AskReason, string>> = {
  'unknown-sound': '이게 무슨 소리였어요?',
  'novel-label': '처음 듣는 소리예요. 뭐라고 부를까요?',
  'low-confidence': '잘 못 알아들었어요. 이거 맞나요?',
  periodic: '방금 그거, 맞게 알아들었나요?',
};
