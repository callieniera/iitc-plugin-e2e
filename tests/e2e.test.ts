import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Browser } from 'playwright';
import {
  forEachIitcBuild,
  forEachViewportMode,
  launchChromiumBrowser,
  launchIitc,
  listReleaseArchives,
} from '../src/index.js';
import type {
  LinkFixture,
  PlextFixture,
  PortalFixture,
} from '../src/index.js';

const E2E_CACHE_DIR = '/tmp/gemini-cloud-dev-e2e-cache';

const SAMPLE_PORTALS: readonly PortalFixture[] = [
  {
    guid: 'e2e-portal-clock-tower.16',
    title: 'Tsim Sha Tsui Clock Tower',
    lat: 22.2936,
    lng: 114.1696,
    team: 'ENLIGHTENED',
    level: 8,
    health: 100,
    resCount: 8,
    owner: 'E2EAgent',
    mods: [
      {
        owner: 'E2EAgent',
        name: 'Portal Shield',
        rarity: 'VERY_RARE',
        stats: { MITIGATION: '60' },
      },
      null,
      null,
      null,
    ],
    resonators: [
      { owner: 'E2EAgent', level: 8, energy: 6000 },
      { owner: 'E2EAgent', level: 8, energy: 6000 },
    ],
  },
  {
    guid: 'e2e-portal-star-ferry.16',
    title: 'Star Ferry Pier',
    lat: 22.2938,
    lng: 114.1688,
    team: 'RESISTANCE',
    level: 6,
    health: 85,
    resCount: 8,
    owner: 'BlueAgent',
  },
];

const SAMPLE_LINKS: readonly LinkFixture[] = [
  {
    guid: 'e2e-link-harbour.9',
    team: 'ENLIGHTENED',
    origin: { guid: 'e2e-portal-clock-tower.16', lat: 22.2936, lng: 114.1696 },
    destination: { guid: 'e2e-portal-star-ferry.16', lat: 22.2938, lng: 114.1688 },
  },
];

const SAMPLE_PLEXTS: readonly PlextFixture[] = [
  {
    guid: 'e2e-plext-1.d',
    timestamp: 1_700_000_000_000,
    text: 'Welcome to mocked Ingress Intel!',
    team: 'ENLIGHTENED',
    channel: 'all',
    sender: 'E2EAgent',
  },
];

const SAMPLE_PLUGIN_USERSCRIPT = `// ==UserScript==
// @id             iitc-plugin-e2e-sample@test
// @name           IITC plugin: E2E Sample Plugin
// @version        1.2.3
// @namespace      https://github.com/callieniera/iitc-plugin-e2e
// @description    Sample plugin exercising GM_* APIs, hooks, and toolbox UI
// ==/UserScript==

function wrapper(plugin_info) {
  if (typeof window.plugin !== 'function') window.plugin = function () {};
  window.plugin.e2eSample = {
    booted: false,
    isSmartphoneAtBoot: null,
    lastSelectedPortalTitle: null,
    storedValue: null,
  };

  function setup() {
    GM_setValue('e2eSampleKey', 'persisted-via-gm');
    window.plugin.e2eSample.storedValue = GM_getValue('e2eSampleKey', null);
    GM_addStyle('#e2e-sample-toolbox-link { color: #00ff88; font-weight: bold; }');

    window.plugin.e2eSample.booted = true;
    window.plugin.e2eSample.isSmartphoneAtBoot = Boolean(
      window.IITC && window.IITC.utils && window.IITC.utils.isSmartphone
        ? window.IITC.utils.isSmartphone()
        : window.isSmartphone && window.isSmartphone(),
    );

    var link = document.createElement('a');
    link.id = 'e2e-sample-toolbox-link';
    link.textContent = 'E2E Sample';
    link.href = '#';
    var toolbox = document.getElementById('toolbox');
    if (toolbox) {
      toolbox.appendChild(link);
    } else {
      document.body.appendChild(link);
    }

    window.addHook('portalDetailsUpdated', function (data) {
      if (data && data.portalDetails) {
        window.plugin.e2eSample.lastSelectedPortalTitle = data.portalDetails.title;
        link.setAttribute('data-selected-portal', data.portalDetails.title);
      }
    });
  }

  setup.info = plugin_info;
  if (!window.bootPlugins) window.bootPlugins = [];
  window.bootPlugins.push(setup);
  if (window.iitcLoaded && typeof setup === 'function') setup();
}

var info = {};
if (typeof GM_info !== 'undefined' && GM_info && GM_info.script) {
  info.script = {
    version: GM_info.script.version,
    name: GM_info.script.name,
    description: GM_info.script.description,
  };
}
wrapper(info);
`;

let sharedBrowser: Browser;

beforeAll(async () => {
  sharedBrowser = await launchChromiumBrowser({ headless: true });
}, 30_000);

afterAll(async () => {
  await sharedBrowser?.close();
});

describe('Chromium E2E Harness', () => {
  test(
    'desktop browser boots current IITC-CE release, runs before-boot plugin, and selects seeded portal',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        intelMock: {
          portals: SAMPLE_PORTALS,
          links: SAMPLE_LINKS,
          plexts: SAMPLE_PLEXTS,
        },
        plugins: [{ code: SAMPLE_PLUGIN_USERSCRIPT, timing: 'before-boot' }],
      });

      try {
        expect(await harness.isSmartphone()).toBe(false);
        expect(harness.getPageErrors()).toHaveLength(0);

        const pluginState = await harness.page.evaluate(() => {
          const w = window as unknown as {
            iitcLoaded?: boolean;
            plugin?: {
              e2eSample?: {
                booted: boolean;
                isSmartphoneAtBoot: boolean | null;
                storedValue: string | null;
              };
            };
          };
          return {
            iitcLoaded: w.iitcLoaded,
            sample: w.plugin?.e2eSample ?? null,
            toolboxLinkText:
              document.getElementById('e2e-sample-toolbox-link')?.textContent ??
              null,
          };
        });

        expect(pluginState.iitcLoaded).toBe(true);
        expect(pluginState.sample?.booted).toBe(true);
        expect(pluginState.sample?.isSmartphoneAtBoot).toBe(false);
        expect(pluginState.sample?.storedValue).toBe('persisted-via-gm');
        expect(pluginState.toolboxLinkText).toBe('E2E Sample');

        // Selecting a seeded portal hits /r/getPortalDetails and fires portalDetailsUpdated
        await harness.selectPortal('e2e-portal-clock-tower.16');

        const detailRequests = harness.intelMock
          .getRequests()
          .filter((r) => r.endpoint === 'getPortalDetails');
        expect(detailRequests.length).toBeGreaterThanOrEqual(1);

        const selectedTitle = await harness.page.evaluate(() => {
          const w = window as unknown as {
            plugin?: { e2eSample?: { lastSelectedPortalTitle: string | null } };
          };
          return {
            hookTitle: w.plugin?.e2eSample?.lastSelectedPortalTitle ?? null,
            domAttr:
              document
                .getElementById('e2e-sample-toolbox-link')
                ?.getAttribute('data-selected-portal') ?? null,
          };
        });

        expect(selectedTitle.hookTitle).toBe('Tsim Sha Tsui Clock Tower');
        expect(selectedTitle.domAttr).toBe('Tsim Sha Tsui Clock Tower');
        expect(harness.getPageErrors()).toHaveLength(0);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'smartphone browser boots current IITC-CE release in smartphone mode with plugin intact',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'smartphone',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        intelMock: {
          portals: SAMPLE_PORTALS,
        },
        plugins: [{ code: SAMPLE_PLUGIN_USERSCRIPT, timing: 'before-boot' }],
      });

      try {
        expect(await harness.isSmartphone()).toBe(true);
        expect(harness.getPageErrors()).toHaveLength(0);

        const mobileState = await harness.page.evaluate(() => {
          const w = window as unknown as {
            iitcLoaded?: boolean;
            smartphone?: { mapButton?: unknown; sideButton?: unknown };
            plugin?: {
              e2eSample?: {
                booted: boolean;
                isSmartphoneAtBoot: boolean | null;
              };
            };
          };
          return {
            iitcLoaded: w.iitcLoaded,
            hasMobileBodyClass:
              document.body.classList.contains('smartphone') ||
              document.body.classList.contains('show-controls'),
            hasSmartphoneButtons: Boolean(
              w.smartphone?.mapButton && w.smartphone?.sideButton,
            ),
            booted: w.plugin?.e2eSample?.booted ?? false,
            isSmartphoneAtBoot: w.plugin?.e2eSample?.isSmartphoneAtBoot ?? null,
          };
        });

        expect(mobileState.iitcLoaded).toBe(true);
        expect(mobileState.hasMobileBodyClass).toBe(true);
        expect(mobileState.hasSmartphoneButtons).toBe(true);
        expect(mobileState.booted).toBe(true);
        expect(mobileState.isSmartphoneAtBoot).toBe(true);
        expect(harness.getPageErrors()).toHaveLength(0);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'archived IITC-CE release boots cleanly in both desktop and smartphone modes',
    async () => {
      const archives = await listReleaseArchives({ cacheDir: E2E_CACHE_DIR });
      expect(archives.length).toBeGreaterThan(0);
      // Pick an older historical archive (2nd entry if available, else 1st)
      const targetArchive = archives[1] ?? archives[0];
      expect(targetArchive).toBeDefined();

      const buildResults = await forEachIitcBuild(
        [{ archive: targetArchive!.timestamp }],
        async (spec) =>
          forEachViewportMode(async (mode) => {
            const harness = await launchIitc({
              browser: sharedBrowser,
              mode,
              iitc: spec,
              releaseOptions: { cacheDir: E2E_CACHE_DIR },
              initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 15 },
              plugins: [
                {
                  name: 'archive-smoke-plugin',
                  setup: () => {
                    (
                      window as unknown as { __archivePluginRan?: boolean }
                    ).__archivePluginRan = true;
                  },
                },
              ],
            });

            try {
              const isMobile = await harness.isSmartphone();
              const ran = await harness.page.evaluate(
                () =>
                  Boolean(
                    (window as unknown as { __archivePluginRan?: boolean })
                      .__archivePluginRan,
                  ),
              );
              const errors = harness.getPageErrors();
              return {
                mode,
                isMobile,
                ran,
                version: harness.iitcBuild.version,
                errorCount: errors.length,
              };
            } finally {
              await harness.close();
            }
          }),
      );

      const results = buildResults[0] ?? [];
      expect(results).toHaveLength(2);
      expect(results[0]?.mode).toBe('desktop');
      expect(results[0]?.isMobile).toBe(false);
      expect(results[0]?.ran).toBe(true);
      expect(results[0]?.errorCount).toBe(0);

      expect(results[1]?.mode).toBe('smartphone');
      expect(results[1]?.isMobile).toBe(true);
      expect(results[1]?.ran).toBe(true);
      expect(results[1]?.errorCount).toBe(0);
    },
    45_000,
  );

  test(
    'official IITC plugin and after-boot user plugin load cleanly without errors',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        officialPlugins: ['bookmarks'],
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
      });

      try {
        // Load a user plugin dynamically AFTER boot
        await harness.loadPlugin({
          name: 'late-loaded-plugin',
          timing: 'after-boot',
          setup: () => {
            (
              window as unknown as { __latePluginLoaded?: boolean }
            ).__latePluginLoaded = true;
          },
        });

        const state = await harness.page.evaluate(() => {
          const w = window as unknown as {
            plugin?: { bookmarks?: unknown };
            __latePluginLoaded?: boolean;
          };
          return {
            hasBookmarks:
              typeof w.plugin?.bookmarks === 'function' ||
              (typeof w.plugin?.bookmarks === 'object' &&
                w.plugin.bookmarks !== null),
            lateLoaded: Boolean(w.__latePluginLoaded),
          };
        });

        expect(state.hasBookmarks).toBe(true);
        expect(state.lateLoaded).toBe(true);
        expect(harness.getPageErrors()).toHaveLength(0);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'detects deprecation warnings attributed to a plugin while reporting none for clean plugins',
    async () => {
      // 1. Plugin calling a real deprecated API bundled in IITC-CE (L.LineUtil._flat)
      const deprecatedHarness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        plugins: [
          {
            name: 'deprecated-api-plugin',
            setup: () => {
              const w = window as unknown as {
                L?: {
                  LineUtil?: {
                    _flat?: (latlngs: readonly (readonly [number, number])[]) => boolean;
                  };
                };
              };
              w.L?.LineUtil?._flat?.([[22.2936, 114.1696]]);
            },
          },
        ],
      });

      try {
        const pluginWarnings = deprecatedHarness.getDeprecationWarnings({
          source: 'plugin',
        });
        expect(pluginWarnings.length).toBeGreaterThanOrEqual(1);

        const warning = pluginWarnings[0];
        expect(warning).toBeDefined();
        expect(warning?.source).toBe('plugin');
        expect(warning?.pluginName).toBe('deprecated-api-plugin');
        expect(warning?.message).toMatch(/deprecated/i);
        expect(warning?.stack).toContain(
          'iitc-plugin:deprecated-api-plugin.user.js',
        );
        expect(warning?.timestamp).toBeGreaterThan(0);

        const allWarnings = deprecatedHarness.getDeprecationWarnings();
        expect(allWarnings.length).toBeGreaterThanOrEqual(pluginWarnings.length);
      } finally {
        await deprecatedHarness.close();
      }

      // 2. Clean plugin using non-deprecated IITC & Leaflet APIs produces zero plugin warnings
      const cleanHarness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        plugins: [
          {
            name: 'clean-modern-plugin',
            setup: () => {
              const w = window as unknown as {
                IITC?: { utils?: { isSmartphone?: () => boolean } };
                L?: {
                  LineUtil?: {
                    isFlat?: (latlngs: readonly (readonly [number, number])[]) => boolean;
                  };
                };
                __cleanPluginChecks?: {
                  isMobile: boolean;
                  isFlat: boolean;
                };
              };
              w.__cleanPluginChecks = {
                isMobile: Boolean(w.IITC?.utils?.isSmartphone?.()),
                isFlat: Boolean(w.L?.LineUtil?.isFlat?.([[22.2936, 114.1696]])),
              };
            },
          },
        ],
      });

      try {
        expect(
          cleanHarness.getDeprecationWarnings({ source: 'plugin' }),
        ).toEqual([]);
        expect(cleanHarness.getPageErrors()).toHaveLength(0);

        // 3. After-boot plugin with parentheses in its name loaded via loadPlugin()
        await cleanHarness.loadPlugin({
          name: 'My Plugin (Beta)',
          timing: 'after-boot',
          setup: () => {
            const w = window as unknown as {
              L?: {
                LineUtil?: {
                  _flat?: (
                    latlngs: readonly (readonly [number, number])[],
                  ) => boolean;
                };
              };
            };
            w.L?.LineUtil?._flat?.([[22.2936, 114.1696]]);
          },
        });

        const parenWarnings = cleanHarness.getDeprecationWarnings({
          source: 'plugin',
        });
        expect(parenWarnings.length).toBeGreaterThanOrEqual(1);
        const parenWarning = parenWarnings[0];
        expect(parenWarning?.source).toBe('plugin');
        expect(parenWarning?.pluginName).toBe('My Plugin (Beta)');
        expect(parenWarning?.stack).toContain(
          'iitc-plugin:My%20Plugin%20%28Beta%29.user.js',
        );
      } finally {
        await cleanHarness.close();
      }
    },
    45_000,
  );

  test(
    'desktop boot produces zero consoleErrors when /r/getArtifactPortals is mocked',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
      });

      try {
        // Wait for initial map refresh so /r/getArtifactPortals has fired
        await harness.waitForMapRefresh();
        expect(harness.consoleErrors).toEqual([]);
        expect(harness.getConsoleErrors()).toEqual([]);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'attributes JS console.error calls and browser-generated 404 errors without duplicates',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        plugins: [
          {
            name: 'error-emitter-plugin',
            setup: () => {
              console.error('plugin boom');
            },
          },
        ],
      });

      try {
        // Trigger a browser-generated 404 error without calling JS console.error
        await harness.page.evaluate(async () => {
          await fetch('/r/doesNotExistForConsoleErrorTest', { method: 'POST' });
        });
        await harness.page.waitForTimeout(100);

        const pluginErrors = harness.getConsoleErrors({ source: 'plugin' });
        expect(pluginErrors.length).toBe(1);
        expect(pluginErrors[0]?.source).toBe('plugin');
        expect(pluginErrors[0]?.pluginName).toBe('error-emitter-plugin');
        expect(pluginErrors[0]?.message).toContain('plugin boom');
        expect(pluginErrors[0]?.stack).toContain(
          'iitc-plugin:error-emitter-plugin.user.js',
        );
        expect(pluginErrors[0]?.timestamp).toBeGreaterThan(0);

        const unknownErrors = harness.getConsoleErrors({ source: 'unknown' });
        expect(
          unknownErrors.some((e) => e.message.includes('404 (Not Found)')),
        ).toBe(true);

        const allErrors = harness.getConsoleErrors();
        // Backwards compatible consoleErrors array length must match attributed entries (no duplicates)
        expect(allErrors.length).toBe(harness.consoleErrors.length);
        expect(allErrors.filter((e) => e.message.includes('plugin boom'))).toHaveLength(1);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'preserves rapid back-to-back distinct JS, object-arg, unknown, and browser 404 errors without mis-pairing',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        plugins: [
          {
            name: 'rapid-error-plugin',
            setup: () => {
              console.error('plugin obj err', { code: 42 });
              console.error('plugin str err');
            },
          },
        ],
      });

      try {
        await harness.page.evaluate(async () => {
          console.error('eval unknown err');
          await fetch('/r/doesNotExistRapidTest', { method: 'POST' });
        });
        await harness.page.waitForTimeout(100);

        const pluginErrors = harness.getConsoleErrors({ source: 'plugin' });
        expect(pluginErrors).toHaveLength(2);
        expect(
          pluginErrors.some(
            (e) =>
              e.pluginName === 'rapid-error-plugin' &&
              e.message.includes('plugin obj err') &&
              e.message.includes('"code":42'),
          ),
        ).toBe(true);
        expect(
          pluginErrors.some(
            (e) =>
              e.pluginName === 'rapid-error-plugin' &&
              e.message === 'plugin str err',
          ),
        ).toBe(true);

        const unknownErrors = harness.getConsoleErrors({ source: 'unknown' });
        expect(
          unknownErrors.some((e) => e.message === 'eval unknown err'),
        ).toBe(true);
        expect(
          unknownErrors.some((e) => e.message.includes('404 (Not Found)')),
        ).toBe(true);

        const allErrors = harness.getConsoleErrors();
        expect(allErrors.length).toBe(4);
        expect(harness.consoleErrors.length).toBe(4);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'deduplicates Error instances and arrays in getConsoleErrors()',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        plugins: [
          {
            name: 'err-array-plugin',
            setup: () => {
              console.error(new Error('bare boom'));
              console.error('failed:', new Error('prefixed boom'));
              console.error([1, 2, 3]);
              console.error('items:', [4, 5, 6]);
            },
          },
        ],
      });

      try {
        await harness.page.waitForTimeout(100);
        const pluginErrors = harness.getConsoleErrors({ source: 'plugin' });
        expect(pluginErrors).toHaveLength(4);
        expect(harness.getConsoleErrors()).toHaveLength(
          harness.consoleErrors.length,
        );
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'androidStub preserves custom function overrides and autoWait:false runs after-boot plugins on waitForIitcReady()',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'smartphone',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        autoWait: false,
        androidStub: {
          getVersionName: () => '9.9.9-custom',
          customFlag: 'enabled',
        },
        plugins: [
          {
            name: 'deferred-after-boot',
            timing: 'after-boot',
            setup: () => {
              (
                window as unknown as { __deferredAfterBootRan?: boolean }
              ).__deferredAfterBootRan = true;
            },
          },
        ],
      });

      try {
        await harness.waitForIitcReady();
        // Calling waitForIitcReady() a second time must not re-inject after-boot plugins
        await harness.waitForIitcReady();

        const state = await harness.page.evaluate(() => {
          const w = window as unknown as {
            android?: {
              getVersionName?: () => string;
              getVersionCode?: () => number;
              customFlag?: string;
            };
            __deferredAfterBootRan?: boolean;
          };
          return {
            versionName: w.android?.getVersionName?.(),
            versionCode: w.android?.getVersionCode?.(),
            customFlag: w.android?.customFlag,
            deferredRan: Boolean(w.__deferredAfterBootRan),
          };
        });

        expect(state.versionName).toBe('9.9.9-custom');
        expect(state.versionCode).toBe(4302);
        expect(state.customFlag).toBe('enabled');
        expect(state.deferredRan).toBe(true);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'GM_getValue isolates mutations and GM_xmlhttpRequest honors responseType=json and abort()',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        gmInitialValues: { nested: { items: [1, 2] } },
      });

      try {
        const result = await harness.page.evaluate(async () => {
          const w = window as unknown as {
            GM_getValue: (k: string, d?: unknown) => unknown;
            GM_setValue: (k: string, v: unknown) => void;
            GM_xmlhttpRequest: (opts: Record<string, unknown>) => {
              abort: () => void;
            };
          };

          const first = w.GM_getValue('nested') as { items: number[] };
          first.items.push(999);
          const second = w.GM_getValue('nested') as { items: number[] };

          const jsonResult = await new Promise<{
            response: unknown;
            responseText: string;
          }>((resolve) => {
            w.GM_xmlhttpRequest({
              method: 'POST',
              url: '/r/getGameScore',
              responseType: 'json',
              onload: (res: { response: unknown; responseText: string }) =>
                resolve(res),
            });
          });

          const abortEvents: string[] = [];
          await new Promise<void>((resolve) => {
            const req = w.GM_xmlhttpRequest({
              method: 'POST',
              url: '/r/getGameScore',
              onabort: () => abortEvents.push('abort'),
              onerror: () => abortEvents.push('error'),
              onloadend: () => {
                abortEvents.push('loadend');
                resolve();
              },
            });
            req.abort();
          });

          return {
            itemsAfterMutation: second.items,
            jsonResponse: jsonResult.response,
            abortEvents,
          };
        });

        expect(result.itemsAfterMutation).toEqual([1, 2]);
        expect(result.jsonResponse).toEqual({
          result: ['520000000', '480000000'],
        });
        expect(result.abortEvents).toEqual(['abort', 'loadend']);
      } finally {
        await harness.close();
      }
    },
    30_000,
  );

  test(
    'blockExternalTiles and blockExternalRequests operate independently',
    async () => {
      const harness = await launchIitc({
        browser: sharedBrowser,
        mode: 'desktop',
        iitc: 'release',
        releaseOptions: { cacheDir: E2E_CACHE_DIR },
        initialLocation: { lat: 22.2936, lng: 114.1696, zoom: 16 },
        blockExternalTiles: true,
        blockExternalRequests: false,
      });

      try {
        // External tile image must still be stubbed with 1x1 transparent PNG (200)
        const tileRes = await harness.page.evaluate(async () => {
          const r = await fetch('https://tile.openstreetmap.org/1/0/0.png');
          return { status: r.status, type: r.headers.get('content-type') };
        });
        expect(tileRes.status).toBe(200);
        expect(tileRes.type).toContain('image/png');
      } finally {
        await harness.close();
      }
    },
    30_000,
  );
});
