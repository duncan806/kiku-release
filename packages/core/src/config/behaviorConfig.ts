import type { SoundGroup } from '@kiku/audio';
import { SOUND_GROUPS } from '@kiku/audio';
import type { Urgency } from '@kiku/shared';
import type { MascotAction } from '../behavior/mascotState.ts';
import { isMascotAction } from '../behavior/mascotState.ts';

/**
 * The parsed form of `config/behavior.json`.
 *
 * Everything tunable lives here rather than in code. If you find yourself
 * writing a number into a `.ts` file to decide whether a sound matters, it
 * belongs in this file instead.
 */
export interface BehaviorConfig {
  readonly version: number;
  /** group -> the model labels that belong to it. */
  readonly groups: Readonly<Record<string, readonly string[]>>;
  readonly urgency: Readonly<Record<string, Urgency>>;
  readonly stateByGroup: Readonly<Record<string, MascotAction>>;
  /**
   * Labels that describe the room rather than an event.
   *
   * A 521-class model always returns a top-1 label, so without this an ordinary
   * quiet room produces a continuous stream of "Silence" events and the mascot
   * reacts non-stop to nothing at all.
   */
  readonly ignoredLabels: ReadonlySet<string>;
  readonly thresholds: Thresholds;
  readonly windowsSeconds: TimeWindows;
  readonly feedback: FeedbackConfig;
  /** Reserved for user-taught sounds; populated by the memory layer, not by hand. */
  readonly userTaught: Readonly<Record<string, UserTaughtEntry>>;
}

/**
 * When Kiku asks the user "what was that?".
 *
 * Note the difference from {@link Thresholds}: the cadence values here are
 * product decisions about how often it is acceptable to interrupt someone, so
 * they ship with real defaults. `lowConfidenceBelow` is a *measurement* and
 * therefore follows the usual rule - 0 means not measured yet, so that trigger
 * is disabled rather than firing on everything.
 */
export interface FeedbackConfig {
  /** Ask when the sound does not map to any known group. */
  readonly askOnUnknownGroup: boolean;
  /** Ask the first time a given label is heard. */
  readonly askOnNovelLabel: boolean;
  /** Ask when confidence is below this. 0 means "not measured yet". */
  readonly lowConfidenceBelow: number;
  /** Spot-check after this many events without a question. 0 disables. */
  readonly periodicEveryNEvents: number;
  /** Minimum gap between questions. 0 disables. */
  readonly cooldownSeconds: number;
  /** Hard cap on interruptions per hour. 0 disables. */
  readonly maxAsksPerHour: number;
  /** How long an unanswered question stays on screen. 0 means it never expires. */
  readonly promptTimeoutSeconds: number;
}

export interface Thresholds {
  /**
   * Minimum RMS before a sound is considered at all. 0 means "not measured yet"
   * and is treated as no threshold.
   */
  readonly loudnessRms: number;
  /** Minimum classifier score. 0 means "not measured yet". */
  readonly classScore: number;
  /** Minimum cosine similarity for a user-taught match. 0 means "not measured yet". */
  readonly nnCosine: number;
}

export interface TimeWindows {
  /** Seconds an unacknowledged event waits before the mascot goes to `missed`. 0 disables. */
  readonly missedAfter: number;
  /** Seconds during which a repeat of the same label is suppressed. 0 disables. */
  readonly desensitize: number;
  /** Hours of metadata-only event log to retain. 0 disables trimming by age. */
  readonly logRetentionHours: number;
}

export interface UserTaughtEntry {
  readonly name: string;
  readonly group: SoundGroup;
}

export class BehaviorConfigError extends Error {
  constructor(message: string) {
    super(`[kiku] invalid behavior config: ${message}`);
    this.name = 'BehaviorConfigError';
  }
}

/**
 * Validate untrusted JSON into a {@link BehaviorConfig}.
 *
 * Hand-rolled on purpose: one config file does not justify a schema dependency,
 * and the error messages here are more useful than a generic validator's.
 */
export function parseBehaviorConfig(input: unknown): BehaviorConfig {
  const root = asRecord(input, 'root');

  const groups: Record<string, readonly string[]> = {};
  const rawGroups = asRecord(root['groups'] ?? {}, 'groups');
  for (const [group, labels] of Object.entries(rawGroups)) {
    if (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string')) {
      throw new BehaviorConfigError(`groups.${group} must be an array of strings`);
    }
    groups[group] = labels as string[];
  }

  const urgency: Record<string, Urgency> = {};
  const rawUrgency = asRecord(root['urgency'] ?? {}, 'urgency');
  for (const [group, value] of Object.entries(rawUrgency)) {
    if (value !== 1 && value !== 2 && value !== 3) {
      throw new BehaviorConfigError(`urgency.${group} must be 1, 2 or 3`);
    }
    urgency[group] = value;
  }

  const stateByGroup: Record<string, MascotAction> = {};
  const rawStates = asRecord(root['state_by_group'] ?? {}, 'state_by_group');
  for (const [group, value] of Object.entries(rawStates)) {
    if (!isMascotAction(value)) {
      throw new BehaviorConfigError(
        `state_by_group.${group} is "${String(value)}", which is not a mascot action`,
      );
    }
    stateByGroup[group] = value;
  }

  const rawThresholds = asRecord(root['thresholds'] ?? {}, 'thresholds');
  const thresholds: Thresholds = {
    loudnessRms: asNumber(rawThresholds['loudness_rms'], 'thresholds.loudness_rms'),
    classScore: asNumber(rawThresholds['class_score'], 'thresholds.class_score'),
    nnCosine: asNumber(rawThresholds['nn_cosine'], 'thresholds.nn_cosine'),
  };

  const rawWindows = asRecord(root['windows_seconds'] ?? {}, 'windows_seconds');
  const windowsSeconds: TimeWindows = {
    missedAfter: asNumber(rawWindows['missed_after'], 'windows_seconds.missed_after'),
    desensitize: asNumber(rawWindows['desensitize'], 'windows_seconds.desensitize'),
    logRetentionHours: asNumber(
      rawWindows['log_retention_hours'],
      'windows_seconds.log_retention_hours',
    ),
  };

  const rawIgnore = asRecord(root['ignore'] ?? {}, 'ignore');
  const rawIgnoreLabels = rawIgnore['labels'] ?? [];
  if (!Array.isArray(rawIgnoreLabels) || rawIgnoreLabels.some((l) => typeof l !== 'string')) {
    throw new BehaviorConfigError('ignore.labels must be an array of strings');
  }
  const ignoredLabels = new Set((rawIgnoreLabels as string[]).map((l) => l.trim().toLowerCase()));

  const rawFeedback = asRecord(root['feedback'] ?? {}, 'feedback');
  const feedback: FeedbackConfig = {
    askOnUnknownGroup: asBoolean(rawFeedback['ask_on_unknown_group'], true),
    askOnNovelLabel: asBoolean(rawFeedback['ask_on_novel_label'], true),
    lowConfidenceBelow: asNumber(
      rawFeedback['low_confidence_below'],
      'feedback.low_confidence_below',
    ),
    periodicEveryNEvents: asNumber(
      rawFeedback['periodic_every_n_events'],
      'feedback.periodic_every_n_events',
    ),
    cooldownSeconds: asNumber(rawFeedback['cooldown_seconds'], 'feedback.cooldown_seconds'),
    maxAsksPerHour: asNumber(rawFeedback['max_asks_per_hour'], 'feedback.max_asks_per_hour'),
    promptTimeoutSeconds: asNumber(
      rawFeedback['prompt_timeout_seconds'],
      'feedback.prompt_timeout_seconds',
    ),
  };

  const userTaught: Record<string, UserTaughtEntry> = {};
  const rawTaught = asRecord(root['user_taught'] ?? {}, 'user_taught');
  for (const [id, value] of Object.entries(rawTaught)) {
    const entry = asRecord(value, `user_taught.${id}`);
    const name = entry['name'];
    const group = entry['group'];
    if (typeof name !== 'string') {
      throw new BehaviorConfigError(`user_taught.${id}.name must be a string`);
    }
    if (!isKnownGroup(group)) {
      throw new BehaviorConfigError(`user_taught.${id}.group must be a known sound group`);
    }
    userTaught[id] = { name, group };
  }

  const version = root['version'];

  return {
    version: typeof version === 'number' ? version : 1,
    groups,
    urgency,
    stateByGroup,
    ignoredLabels,
    thresholds,
    windowsSeconds,
    feedback,
    userTaught,
  };
}

/**
 * Resolve a model label to its configured group.
 *
 * AudioSet display names are synonym lists: the class Kiku cares about is called
 * `"Smoke detector, smoke alarm"`, `"Baby cry, infant cry"`, `"Thump, thud"`.
 * Requiring `config/behavior.json` to repeat those verbatim would make the file
 * hard to read and easy to get subtly wrong, so each comma-separated alias of
 * the *model's* label is matched against the configured names.
 *
 * Only the model label is split. A configured name is never widened, so a config
 * entry cannot accidentally start matching sounds it was not meant to.
 */
export function groupForLabel(config: BehaviorConfig, label: string): SoundGroup {
  const aliases = labelAliases(label);

  for (const [group, labels] of Object.entries(config.groups)) {
    for (const candidate of labels) {
      if (aliases.has(candidate.trim().toLowerCase())) {
        return isKnownGroup(group) ? group : 'unknown';
      }
    }
  }

  return 'unknown';
}

/**
 * True when a label describes the room rather than something that happened.
 *
 * Matched alias-by-alias like {@link groupForLabel}, so the config stays
 * readable against AudioSet's synonym names.
 */
export function isIgnoredLabel(config: BehaviorConfig, label: string): boolean {
  for (const alias of labelAliases(label)) {
    if (config.ignoredLabels.has(alias)) return true;
  }
  return false;
}

/** `"Smoke detector, smoke alarm"` -> `{"smoke detector, smoke alarm", "smoke detector", "smoke alarm"}`. */
export function labelAliases(label: string): ReadonlySet<string> {
  const full = label.trim().toLowerCase();
  const aliases = new Set<string>([full]);
  for (const part of full.split(',')) {
    const trimmed = part.trim();
    if (trimmed.length > 0) aliases.add(trimmed);
  }
  return aliases;
}

export function isKnownGroup(value: unknown): value is SoundGroup {
  return value === 'unknown' || (SOUND_GROUPS as readonly unknown[]).includes(value);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BehaviorConfigError(`${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asNumber(value: unknown, path: string): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BehaviorConfigError(`${path} must be a finite number`);
  }
  return value;
}
