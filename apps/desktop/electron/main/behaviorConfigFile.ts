import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';

export interface ReadBehaviorConfigOptions {
  readonly isDev: boolean;
}

/**
 * Read `config/behavior.json` from disk.
 *
 * In development this comes from the repository, so thresholds can be edited and
 * reloaded without a rebuild. In a packaged build the file ships alongside the
 * app resources. Either way the renderer validates the result and falls back to
 * the bundled copy, so a missing or broken file degrades rather than crashes.
 *
 * This is the only filesystem read in the whole application, and its result is
 * plain JSON - the renderer never receives a path or a handle.
 */
export async function readBehaviorConfigFile(options: ReadBehaviorConfigOptions): Promise<unknown> {
  const candidates = options.isDev
    ? [join(app.getAppPath(), '..', '..', 'config', 'behavior.json')]
    : [join(process.resourcesPath, 'config', 'behavior.json')];

  for (const candidate of candidates) {
    try {
      const contents = await readFile(candidate, 'utf8');
      return JSON.parse(contents) as unknown;
    } catch {
      // Try the next candidate; the renderer's bundled fallback is the backstop.
    }
  }

  return null;
}
