import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { releaseJsonPlugin } from './scripts/build/releaseJsonPlugin';
import { updateCatalogPlugin } from './scripts/build/updateCatalogPlugin';

// MAZER-FB-001: the build id the in-game feedback popup sends with a rating (mazer.mazer_feedback.build_id, which the
// database accepts only as ^[A-Za-z0-9._+-]{1,64}$). The short commit sha of the build: the deploy platform's sha when
// present, else the local checkout's, else null (the client then sends no build id; a rating is never lost over it).
const resolveBuildId = (): string | null => {
  let sha = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || '').trim();
  if (sha === '') {
    try {
      sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      sha = '';
    }
  }
  return /^[0-9a-f]{7,64}$/i.test(sha) ? sha.slice(0, 12).toLowerCase() : null;
};

export default defineConfig({
  define: {
    __MAZER_BUILD_ID__: JSON.stringify(resolveBuildId())
  },
  build: {
    chunkSizeWarningLimit: 1300,
    reportCompressedSize: false,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        'proof-surfaces': resolve(__dirname, 'proof-surfaces.html'),
        'watch-pass-preview': resolve(__dirname, 'watch-pass-preview.html'),
        'watch-pass-paywall': resolve(__dirname, 'watch-pass-paywall.html'),
        'watch-pass-setup': resolve(__dirname, 'watch-pass-setup.html'),
        'visual-proof': resolve(__dirname, 'visual-proof.html'),
        'future-phaser': resolve(__dirname, 'future-phaser.html'),
        planet3d: resolve(__dirname, 'planet3d.html')
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/phaser')) {
            return 'phaser';
          }

          if (id.includes('node_modules')) {
            return 'vendor';
          }
        }
      }
    }
  },
  plugins: [
    updateCatalogPlugin(__dirname),
    releaseJsonPlugin(__dirname, resolveBuildId()),
    VitePWA({
      filename: 'app-sw.js',
      registerType: 'autoUpdate',
      injectRegister: false,
      manifestFilename: 'manifest.webmanifest',
      // MAZER-PERF-011: icons/mazer-app-icon.png (934 KB, the manifest 'any' icon) is not listed here and is in
      // workbox.globIgnores below (the glob would otherwise precache everything in dist). Served from public/, fetched on demand.
      includeAssets: [
        'favicon.ico',
        'icons/mazer-app-icon.ico',
        'icons/apple-touch-icon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/icon-192-maskable.png',
        'icons/icon-512-maskable.png',
        'fonts/space-grotesk/space-grotesk-latin-wght-normal.woff2',
        'fonts/oxanium/oxanium-latin-wght-normal.woff2'
      ],
      manifest: false,
      // Keep localhost development SW-free to prevent stale caches while iterating.
      devOptions: {
        enabled: false
      },
      workbox: {
        cacheId: 'mazer-v1',
        // MAZER-PWA-006: the install download is the offline game shell only. Dev/QA entry pages, the chunks only they
        // use, and the legacy cleanup worker (public/sw.js) stay on the network; offline they fall back to index.html.
        globIgnores: [
          'sw.js',
          'release.json',
          'robots.txt',
          'icons/mazer-app-icon.png',
          '{proof-surfaces,visual-proof,watch-pass-preview,watch-pass-paywall,watch-pass-setup,planet3d,future-phaser}.html',
          'assets/{proof-surfaces,visual-proof,watch-pass-preview,watch-pass-paywall,watch-pass-setup,planet3d,future-phaser}-*',
          'assets/{snapshotCard,RuntimeAdapterBridge,preferences,IntentBus}-*'
        ],
        // Versioned icon URLs map to Workbox's content-revisioned precache
        // entries instead of bypassing the offline install assets.
        ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
        navigateFallbackDenylist: [/^\/__/, /^\/@vite\//, /[?&](?:code|state|error|error_description)=/],
        runtimeCaching: [
          {
            // OAuth callbacks carry one-time authorization material. Keep
            // them out of the precache/navigation fallback and every queue.
            urlPattern: ({ request, url }) => request.mode === 'navigate'
              && url.origin === self.location.origin
              && ['code', 'state', 'error', 'error_description'].some((key) => url.searchParams.has(key)),
            handler: 'NetworkOnly'
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://bxtcuhkotumitoqtrcej.supabase.co'
              && url.pathname === '/auth/v1/oauth/token',
            handler: 'NetworkOnly'
          },
          {
            // BootScene preloads the HUD icons and the tile-font atlas on every boot, but they are
            // deliberately NOT precached (boot-payload-budget.test.ts keeps raster art out of the
            // install download). Without this entry an offline launch fails those loads
            // (MAZER-PWA-004, scripts/analysis/verify-offline-shell.mjs). They are cached the first
            // time a controlled page boots online and revalidated in the background afterwards.
            urlPattern: ({ url }) => url.origin === self.location.origin
              && (url.pathname.startsWith('/assets/hud/') || url.pathname.startsWith('/fonts/mazer-tile-font/')),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'mazer-boot-art-v1',
              expiration: { maxEntries: 16 }
            }
          }
        ],
        skipWaiting: true,
        clientsClaim: true
      }
    })
  ]
});
