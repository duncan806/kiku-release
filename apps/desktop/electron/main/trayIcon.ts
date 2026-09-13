import { nativeImage } from 'electron';
import type { NativeImage } from 'electron';

/**
 * The tray icon.
 *
 * PLACEHOLDER, like `MascotFigure`: a warm blob with two eyes, so the project
 * still needs no artwork to run.
 *
 * Embedded as a 32x32 PNG data URL rather than built with
 * `nativeImage.createFromBitmap`. The bitmap route looks like it works -
 * `isEmpty()` is false, `getSize()` reports 32x32, `new Tray()` does not throw -
 * but the icon never actually appears in the Windows notification area.
 * `createFromDataURL` does.
 *
 * Regenerate with `node scripts/make-tray-icon.mjs` if the placeholder changes,
 * and replace this whole file with `nativeImage.createFromPath(...)` once real
 * artwork exists.
 */
const TRAY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAA1UlEQVR42u2XwQ3DIAxFM1APlZiBGZiB' +
  'FbwDW+XiCdiBHdCvkLhUoimEmLhSLf0LAfyCLWO27W+/ZGCyYApg2sGUwJSrUh0r36yEYw+mCCZ0qsz1' +
  'Vzg29c9wUmWtOevc1ePFpMoe7oxzXCw3cuxZACB3hWMy5l9zoifbISx/BBAXAMSjIoNFsi2A8GmBeT7e' +
  'NDuv+BpKPgGAvQWQFgKkFkBeCJCHACSK0lAIBJRWV8CuJAwLAYK+QnR7KVZxGd1+HatoSG5vyVQ0pSra' +
  'chUPEzVPM0l7AU2i5yrzRymPAAAAAElFTkSuQmCC';

export function createTrayIcon(): NativeImage {
  return nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_PNG_BASE64}`);
}
