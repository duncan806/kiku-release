import rawBehaviorConfig from '@kiku/behavior-config' with { type: 'json' };
import type { BehaviorConfig } from './behaviorConfig.ts';
import { parseBehaviorConfig } from './behaviorConfig.ts';

/**
 * The build-time copy of `config/behavior.json`, exposed as the tiny
 * `@kiku/behavior-config` workspace package so that Node, TypeScript and Vite all
 * resolve the same file with no bundler-only alias.
 */
export const BUNDLED_BEHAVIOR_CONFIG: BehaviorConfig = parseBehaviorConfig(rawBehaviorConfig);

/**
 * Prefer a config supplied at runtime (the Electron main process reads the file
 * from disk so it can be edited without a rebuild), and fall back to the bundled
 * copy if it is missing or invalid.
 */
export function resolveBehaviorConfig(runtimeConfig: unknown): BehaviorConfig {
  if (runtimeConfig === null || runtimeConfig === undefined) {
    return BUNDLED_BEHAVIOR_CONFIG;
  }
  try {
    return parseBehaviorConfig(runtimeConfig);
  } catch (error) {
    console.warn('[kiku] falling back to the bundled behavior config:', error);
    return BUNDLED_BEHAVIOR_CONFIG;
  }
}
