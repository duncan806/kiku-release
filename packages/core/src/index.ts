// --- config -----------------------------------------------------------------
export type {
  BehaviorConfig,
  FeedbackConfig,
  Thresholds,
  TimeWindows,
  UserTaughtEntry,
} from './config/behaviorConfig.ts';
export {
  BehaviorConfigError,
  parseBehaviorConfig,
  groupForLabel,
  labelAliases,
  isIgnoredLabel,
  isKnownGroup,
} from './config/behaviorConfig.ts';
export { BUNDLED_BEHAVIOR_CONFIG, resolveBehaviorConfig } from './config/loadBehaviorConfig.ts';

// --- events -----------------------------------------------------------------
export type { SoundEvent, TaughtMatchSummary } from './events/soundEvent.ts';
export type { EventLogEntry, UserFeedback } from './events/eventLog.ts';
export { EventLog } from './events/eventLog.ts';
export type {
  EventPipelineOptions,
  PipelineOutcome,
  PipelineRejection,
} from './events/eventPipeline.ts';
export { EventPipeline } from './events/eventPipeline.ts';

// --- judgment ---------------------------------------------------------------
export type {
  CalendarHint,
  Judgment,
  JudgmentEngine,
  JudgmentInput,
  JudgmentTextContext,
  JudgmentTextEnhancer,
} from './judgment/judgment.ts';
export { actionForGroup, urgencyForGroup, toTextContext } from './judgment/judgment.ts';
export { LocalJudgmentEngine } from './judgment/localJudgmentEngine.ts';
export { EnhancedJudgmentEngine } from './judgment/enhancedJudgmentEngine.ts';
export {
  LINES_BY_GROUP,
  LINES_BY_LABEL,
  LINE_MISSED,
  LINE_UNCLASSIFIED,
} from './judgment/lines.ts';
export {
  LABEL_NAMES_KO,
  GROUP_NAMES_KO,
  displayLabel,
  hasDisplayName,
} from './judgment/labelNames.ts';

// --- behaviour --------------------------------------------------------------
export type { MascotAction, MascotState } from './behavior/mascotState.ts';
export {
  MASCOT_ACTIONS,
  MASCOT_STATES,
  isMascotAction,
  isMascotState,
} from './behavior/mascotState.ts';
export type { MascotCommand } from './behavior/mascotCommand.ts';
export { toMascotCommand } from './behavior/mascotCommand.ts';
export type { MascotSnapshot, MascotStateMachineOptions } from './behavior/mascotStateMachine.ts';
export { MascotStateMachine } from './behavior/mascotStateMachine.ts';

// --- feedback ---------------------------------------------------------------
export type { AskReason, FeedbackAnswer, FeedbackRequest } from './feedback/feedback.ts';
export { FEEDBACK_QUESTIONS } from './feedback/feedback.ts';
export type { FeedbackPolicyOptions, ConsiderInput } from './feedback/feedbackPolicy.ts';
export { FeedbackPolicy } from './feedback/feedbackPolicy.ts';

// --- memory -----------------------------------------------------------------
export type {
  RememberInput,
  TaughtSound,
  TaughtSoundMatch,
  TaughtSoundSummary,
  UserSoundMemory,
} from './memory/userSoundMemory.ts';
export { InMemoryUserSoundMemory } from './memory/userSoundMemory.ts';
export { RecentEmbeddings } from './memory/recentEmbeddings.ts';

// --- runtime ----------------------------------------------------------------
export type { KikuRuntimeOptions, KikuRuntimeState } from './runtime/kikuRuntime.ts';
export { KikuRuntime } from './runtime/kikuRuntime.ts';
export type { BrowserRuntime, BrowserRuntimeOptions } from './runtime/createKikuRuntime.ts';
export { createBrowserKikuRuntime } from './runtime/createKikuRuntime.ts';

// --- dev tooling ------------------------------------------------------------
export type { DevEventDefinition } from './devEvents.ts';
export { DEV_EVENTS } from './devEvents.ts';
