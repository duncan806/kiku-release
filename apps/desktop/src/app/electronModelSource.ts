import type { ModelBundle, ModelBundleSource } from '@kiku/audio';

/**
 * Gets the YAMNet bytes from the main process over IPC.
 *
 * Not `loadGraphModel('.../model.json')`, which would be one line, because the
 * renderer's production CSP is `connect-src 'none'` - it cannot fetch anything,
 * including from its own origin. That restriction is deliberate: the process
 * that handles microphone audio has no network surface at all, which makes
 * "audio never leaves the device" something you can check rather than trust.
 *
 * Returns null when the bridge is absent (the web demo) or the model has not
 * been downloaded, so the caller can fall back visibly.
 */
export class ElectronModelSource implements ModelBundleSource {
  readonly id = 'yamnet@1';

  async load(): Promise<ModelBundle | null> {
    const bridge = window.kiku;
    if (bridge === undefined) return null;

    const payload = await bridge.getModelBundle();
    if (payload === null) return null;

    return {
      modelTopology: payload.modelTopology,
      weightSpecs: payload.weightSpecs,
      weightData: payload.weightData,
      classMapCsv: payload.classMapCsv,
    };
  }
}
