import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * electron-vite externalises everything listed in `dependencies` by default,
 * which is right for real npm packages and wrong for ours: the `@kiku/*`
 * workspace packages are consumed as TypeScript source, so an externalised
 * `require('@kiku/shared')` has nothing to resolve at runtime. In a sandboxed
 * preload that fails outright with "module not found" and the bridge silently
 * never appears on `window`.
 *
 * Keep every workspace package listed here.
 */
const WORKSPACE_PACKAGES = ['@kiku/shared', '@kiku/audio', '@kiku/core', '@kiku/ui'];

/**
 * Production gets `connect-src 'none'`: the renderer is then incapable of making
 * a network request at all, which is the strongest available guarantee that
 * audio-derived data never leaves the machine. Dev needs the HMR socket.
 */
function cspPlugin(isDev: boolean): Plugin {
  return {
    name: 'kiku-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(html: string): string {
        const connectSrc = isDev ? "'self' ws://localhost:* http://localhost:*" : "'none'";
        return html.replace('%KIKU_CSP_CONNECT_SRC%', connectSrc);
      },
    },
  };
}

export default defineConfig(({ command }) => {
  const isDev = command === 'serve';

  return {
    main: {
      build: {
        externalizeDeps: { exclude: WORKSPACE_PACKAGES },
        // electron-vite leaves minification off by default; a shipped build
        // should not carry readable source for no reason.
        minify: !isDev,
        rollupOptions: {
          input: resolve(here, 'electron/main/index.ts'),
        },
      },
    },
    preload: {
      build: {
        externalizeDeps: { exclude: WORKSPACE_PACKAGES },
        minify: !isDev,
        rollupOptions: {
          input: resolve(here, 'electron/preload/index.ts'),
        },
      },
    },
    renderer: {
      root: here,
      plugins: [react(), cspPlugin(isDev)],
      build: {
        minify: !isDev,
        rollupOptions: {
          input: resolve(here, 'index.html'),
        },
      },
    },
  };
});
