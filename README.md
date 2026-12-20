# iitc-plugin-e2e

Playwright-based TypeScript library for end-to-end testing [IITC-CE](https://iitc.app/) plugins in real **desktop** and **smartphone** Chromium browsers against official IITC-CE releases (current or historical archives) and a stateful mocked Ingress Intel backend — no Niantic login or live network flakiness required.

## Features

- **Desktop & Smartphone Browsers**: Built-in `DESKTOP_PRESET` (`1280x800`) and `SMARTPHONE_PRESET` (`390x844`, touch + Android Mobile UA so `IITC.utils.isSmartphone()` is `true` natively), plus `forEachViewportMode()` for matrix testing.
- **Official & Archived IITC-CE Builds**: Automatically fetches and disk-caches `'release'`, `{ archive: 'YYYY-MM-DD_HH-MM' }`, `{ version: '0.42.0' }`, `{ file: './local.user.js' }`, or `{ url }` — plus matching official built-in IITC plugins (`officialPlugins: ['bookmarks', 'draw-tools']`) and `forEachIitcBuild()`.
- **Deprecation & Console Error Attribution**: Captures `console.warn` deprecation messages via `harness.getDeprecationWarnings()` and `console.error` / browser console errors via `harness.getConsoleErrors()` with source attribution (`'plugin' | 'iitc' | 'unknown'`) and `pluginName` (while keeping `harness.consoleErrors` backwards compatible).
- **Greasemonkey / Tampermonkey Shims**: Injects `unsafeWindow`, `GM_info`, `GM_getValue`/`GM_setValue`/`GM_deleteValue`/`GM_listValues`, `GM_addStyle`, `GM_xmlhttpRequest`, and async `GM.*` APIs so unmodified `.user.js` plugins run as-is.
- **Stateful Mock Intel Backend**: Intercepts `https://intel.ingress.com/` and `/r/*` RPCs (`getEntities`, `getPortalDetails`, `getPlexts`, `getGameScore`, `getRegionScoreDetails`, `redeemReward`, `getArtifactPortals`, `getHasActiveSubscription`) with exact upstream IITC-CE wire formats, route overrides, and request inspection.
- **Deterministic & Fast**: Stubs external map tiles with 1x1 transparent PNGs by default and supports sharing one Chromium browser instance across tests.

## Installation

```bash
bun add -d iitc-plugin-e2e playwright
# or
npm install -D iitc-plugin-e2e playwright
```

Install Playwright's Chromium binary if not already installed on your machine:

```bash
npx playwright install chromium
```

## Quickstart (Bun Test / Vitest / Playwright Test)

```ts
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Browser } from 'playwright';
import {
  forEachViewportMode,
  launchChromiumBrowser,
  launchIitc,
} from 'iitc-plugin-e2e';

let browser: Browser;

beforeAll(async () => {
  browser = await launchChromiumBrowser({ headless: true });
});

afterAll(async () => {
  await browser.close();
});

describe('my IITC plugin', () => {
  test('works on desktop and smartphone', async () => {
    await forEachViewportMode(async (mode) => {
      const harness = await launchIitc({
        browser,
        mode, // 'desktop' | 'smartphone'
        iitc: 'release', // or { archive: '2025-11-20_10-30' } | { version: '0.42.0' } | { file: '...' }
        officialPlugins: ['bookmarks'],
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        intelMock: {
          portals: [
            {
              guid: 'clock-tower.16',
              title: 'Clock Tower',
              lat: 22.2936,
              lng: 114.1696,
              team: 'ENLIGHTENED',
              level: 8,
            },
          ],
          plexts: [
            {
              guid: 'msg-1.d',
              text: 'Hello COMM',
              channel: 'all',
              sender: 'TestAgent',
            },
          ],
        },
        plugins: [
          { file: './dist/my-plugin.user.js', timing: 'before-boot' },
        ],
      });

      try {
        expect(await harness.isSmartphone()).toBe(mode === 'smartphone');
        await harness.selectPortal('clock-tower.16');
        expect(harness.getPageErrors()).toHaveLength(0);
      } finally {
        await harness.close();
      }
    });
  });
});
```

## Selecting IITC-CE Versions & Caching

| Spec | Behavior |
| --- | --- |
| `'release'` | Fetches `https://iitc.app/build/release/total-conversion-build.user.js` |
| `{ archive: '2025-11-20_10-30' }` | Fetches a specific timestamp directory from `release_archive/` |
| `{ version: '0.42.0' }` | Checks current `release` first, then scans `release_archive/` and caches `version-index.json` |
| `{ file: './custom.user.js' }` | Loads a local build from disk |
| `{ url: 'https://...' }` | Fetches an arbitrary URL and caches by SHA-256 hash |

Cached builds live under `options.releaseOptions.cacheDir ?? process.env.IITC_E2E_CACHE_DIR ?? ~/.cache/iitc-plugin-e2e`. Pass `releaseOptions: { offline: true }` to strictly require cached builds with zero network access.

## Testing Across Multiple IITC Versions

Share a single `launchChromiumBrowser()` instance and combine `forEachIitcBuild()` with `forEachViewportMode()` to test your plugin across a full **IITC version × desktop/smartphone** matrix:

### Static Version Matrix

```ts
import {
  forEachIitcBuild,
  forEachViewportMode,
  launchChromiumBrowser,
  launchIitc,
  type IitcBuildSpec,
} from 'iitc-plugin-e2e';

const builds: readonly IitcBuildSpec[] = [
  'release',
  { version: '0.42.0' },
  { archive: '2025-11-20_10-30' },
  { file: './vendor/custom-iitc.user.js' },
];

const browser = await launchChromiumBrowser({ headless: true });
try {
  await forEachIitcBuild(builds, async (iitc) => {
    await forEachViewportMode(async (mode) => {
      const harness = await launchIitc({
        browser,
        mode,
        iitc,
        plugins: [{ file: './dist/my-plugin.user.js' }],
      });
      try {
        expect(harness.getPageErrors()).toHaveLength(0);
      } finally {
        await harness.close();
      }
    });
  });
} finally {
  await browser.close();
}
```

### Dynamic Archive Discovery (Latest *N* Releases)

Use `listReleaseArchives()` to automatically discover and test against the most recent archived IITC-CE releases:

```ts
import {
  forEachIitcBuild,
  launchChromiumBrowser,
  launchIitc,
  listReleaseArchives,
} from 'iitc-plugin-e2e';

const archives = await listReleaseArchives();
const latestThree = archives.slice(0, 3).map((entry) => ({
  archive: entry.timestamp,
}));

const browser = await launchChromiumBrowser({ headless: true });
try {
  await forEachIitcBuild(['release', ...latestThree], async (iitc) => {
    const harness = await launchIitc({
      browser,
      iitc,
      plugins: [{ file: './dist/my-plugin.user.js' }],
    });
    try {
      expect(harness.getPageErrors()).toHaveLength(0);
    } finally {
      await harness.close();
    }
  });
} finally {
  await browser.close();
}
```

## Detecting Deprecated IITC APIs

Every injected script is tagged with a `//# sourceURL=` directive (`iitc-core.user.js`, `iitc-official-plugin:<name>.user.js`, or `iitc-plugin:<name>.user.js`). When any `console.warn` message matches `/deprecated/i`, the harness records the message, stack trace, timestamp, `source` (`'plugin' | 'iitc' | 'unknown'`), and `pluginName`.

Use `harness.getDeprecationWarnings({ source: 'plugin' })` in CI to fail tests if your plugin calls a deprecated IITC-CE, Leaflet, or jQuery API while ignoring unrelated upstream warnings:

```ts
const harness = await launchIitc({
  browser,
  iitc: 'release',
  plugins: [{ file: './dist/my-plugin.user.js', name: 'my-plugin' }],
});

try {
  // Inspect all captured deprecation warnings (plugin + IITC core + unknown)
  const allDeprecations = harness.getDeprecationWarnings();

  // Fail CI if your plugin triggered any deprecation warning
  const pluginDeprecations = harness.getDeprecationWarnings({
    source: 'plugin',
  });
  expect(pluginDeprecations).toEqual([]);
} finally {
  await harness.close();
}
```

## Seeding & Overriding the Mock Intel Backend

```ts
harness.intelMock.addPortal({ guid: 'p2.16', title: 'Pier', lat: 22.294, lng: 114.169, team: 'RESISTANCE', level: 6 });
harness.intelMock.addLink({ guid: 'l1.9', team: 'ENLIGHTENED', origin: { guid: 'p1.16', lat: 22.2936, lng: 114.1696 }, destination: { guid: 'p2.16', lat: 22.294, lng: 114.169 } });
harness.intelMock.setGameScore({ enlightened: 600_000, resistance: 400_000 });

// Simulate a transient API retry or custom response
harness.intelMock.overrideRoute('/r/getPortalDetails', () => ({ error: 'RETRY' }));
```

## License

MIT + NO CLAUDE License (MITNC-1.0)
