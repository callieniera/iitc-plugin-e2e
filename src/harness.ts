import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { chromium } from 'playwright';
import type { Browser, BrowserContext, ConsoleMessage, Page, Route } from 'playwright';
import {
  createGmShimScript,
  parseUserscriptMetadata,
  wrapUserscriptWithMetadata,
} from './gm-shim.js';
import { createIntelMock } from './intel-mock.js';
import { resolveIitcBuild, resolveOfficialPlugin } from './releases.js';
import type {
  BrowserDevicePreset,
  ConsoleMessageEntry,
  DeprecationSource,
  DeprecationWarning,
  DeprecationWarningFilter,
  IitcBuildSpec,
  IitcHarness,
  IitcLaunchOptions,
  IntelMockController,
  IntelMockOptions,
  PluginInput,
  ViewportMode,
} from './types.js';

export const VIEWPORT_MODES: readonly ViewportMode[] = [
  'desktop',
  'smartphone',
] as const;

export const DESKTOP_PRESET: BrowserDevicePreset = {
  mode: 'desktop',
  viewport: { width: 1280, height: 800 },
  userAgent:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  deviceScaleFactor: 1,
  hasTouch: false,
  isMobile: false,
};

export const SMARTPHONE_PRESET: BrowserDevicePreset = {
  mode: 'smartphone',
  viewport: { width: 390, height: 844 },
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  deviceScaleFactor: 3,
  hasTouch: true,
  isMobile: true,
};

// 1x1 transparent PNG for deterministic offline map tile stubbing
const TRANSPARENT_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const SYSTEM_CHROMIUM_CANDIDATES: readonly string[] = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
];

const DEFAULT_BOOT_TIMEOUT_MS = 20_000;
const DEFAULT_HOOK_TIMEOUT_MS = 10_000;

const SOURCE_URL_DIRECTIVE_RE = /\/\/[#@]\s*sourceURL=/;
const IITC_WRAPPER_INJECT_RE =
  /(document\.createTextNode\(\s*['"]\(['"]\s*\+\s*wrapper\s*\+\s*['"]\)\(['"]\s*\+\s*JSON\.stringify\([^)]*\)\s*\+\s*['"]\);['"])(\s*\))/g;

function isIntelMockController(
  value: IntelMockOptions | IntelMockController | undefined,
): value is IntelMockController {
  return (
    typeof value === 'object' &&
    value !== null &&
    'handleApiRequest' in value &&
    typeof value.handleApiRequest === 'function'
  );
}

function isTeardownError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const msg = error.message;
  return (
    msg.includes('Target page, context or browser has been closed') ||
    msg.includes('Target closed') ||
    msg.includes('Browser has been closed') ||
    msg.includes('Route is already handled')
  );
}

function isDeprecationSource(value: unknown): value is DeprecationSource {
  return value === 'plugin' || value === 'iitc' || value === 'unknown';
}

function parseDeprecationWarning(raw: unknown): DeprecationWarning | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.message !== 'string' ||
    typeof obj.stack !== 'string' ||
    !isDeprecationSource(obj.source) ||
    typeof obj.timestamp !== 'number'
  ) {
    return null;
  }
  const pluginName =
    typeof obj.pluginName === 'string' && obj.pluginName.length > 0
      ? obj.pluginName
      : undefined;
  return {
    message: obj.message,
    stack: obj.stack,
    source: obj.source,
    ...(pluginName !== undefined ? { pluginName } : {}),
    timestamp: obj.timestamp,
  };
}

function normalizePluginTagName(rawName: string): string {
  const trimmed = rawName
    .trim()
    .replace(/\.user\.js$/i, '')
    .replace(/\.js$/i, '');
  return trimmed.length > 0 ? trimmed : 'plugin';
}

function encodeSourceUrlSegment(value: string): string {
  return encodeURIComponent(value).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

function formatPluginSourceUrl(
  prefix: 'iitc-plugin' | 'iitc-official-plugin',
  name: string,
): string {
  return `${prefix}:${encodeSourceUrlSegment(name)}.user.js`;
}

function appendSourceUrl(code: string, sourceUrl: string): string {
  const inlineDirective = JSON.stringify(`\n//# sourceURL=${sourceUrl}`);
  let output = code.replace(
    IITC_WRAPPER_INJECT_RE,
    `$1 + ${inlineDirective}$2`,
  );
  if (!SOURCE_URL_DIRECTIVE_RE.test(output)) {
    output = `${output}\n//# sourceURL=${sourceUrl}\n`;
  }
  return output;
}

function createDeprecationTrackerScript(): string {
  return `(function () {
  if (window.__iitcE2eDeprecationTrackerInstalled) {
    return;
  }
  window.__iitcE2eDeprecationTrackerInstalled = true;
  window.__iitcE2eDeprecations = [];

  var pendingReports = [];
  window.__iitcE2eFlushDeprecations = function () {
    if (pendingReports.length === 0) {
      return Promise.resolve();
    }
    var snapshot = pendingReports.slice();
    return Promise.all(snapshot).then(function () {});
  };

  var origWarn = console.warn;
  var pluginFrameRe = /iitc-plugin:([^\\s:()]+?)\\.user\\.js/;

  function formatArg(arg) {
    if (typeof arg === 'string') {
      return arg;
    }
    if (arg instanceof Error) {
      return arg.message || String(arg);
    }
    if (arg === null || arg === undefined || typeof arg !== 'object') {
      return String(arg);
    }
    try {
      return JSON.stringify(arg);
    } catch (_err) {
      return String(arg);
    }
  }

  function classifyStack(stack) {
    var pluginMatch = pluginFrameRe.exec(stack);
    if (pluginMatch && pluginMatch[1]) {
      var decoded = pluginMatch[1];
      try {
        decoded = decodeURIComponent(pluginMatch[1]);
      } catch (_err) {
        // Keep raw match if URI decoding fails
      }
      return { source: 'plugin', pluginName: decoded };
    }
    if (
      stack.indexOf('iitc-core.user.js') !== -1 ||
      stack.indexOf('iitc-official-plugin:') !== -1
    ) {
      return { source: 'iitc' };
    }
    return { source: 'unknown' };
  }

  console.warn = function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i += 1) {
      parts.push(formatArg(arguments[i]));
    }
    var message = parts.join(' ');
    if (/deprecated/i.test(message)) {
      var stack = new Error().stack || '';
      var classified = classifyStack(stack);
      var record = {
        message: message,
        stack: stack,
        source: classified.source,
        timestamp: Date.now(),
      };
      if (classified.pluginName) {
        record.pluginName = classified.pluginName;
      }
      window.__iitcE2eDeprecations.push(record);
      if (typeof window.__iitcE2eReportDeprecation === 'function') {
        try {
          var maybePromise = window.__iitcE2eReportDeprecation(record);
          if (maybePromise && typeof maybePromise.then === 'function') {
            var tracked = Promise.resolve(maybePromise)
              .catch(function () {
                // Ignore binding delivery errors during teardown
              })
              .then(function () {
                var idx = pendingReports.indexOf(tracked);
                if (idx !== -1) {
                  pendingReports.splice(idx, 1);
                }
              });
            pendingReports.push(tracked);
          }
        } catch (_err) {
          // Ignore synchronous binding delivery errors during teardown
        }
      }
    }
    return origWarn.apply(console, arguments);
  };
})();
`;
}

/**
 * Resolves a usable Chromium executable path: explicit option, env var,
 * Playwright's bundled browser, or common system Chromium binaries.
 */
export function resolveChromiumExecutablePath(
  explicitPath?: string,
): string | undefined {
  if (explicitPath) {
    return explicitPath;
  }
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (envPath && fsSync.existsSync(envPath)) {
    return envPath;
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && fsSync.existsSync(bundled)) {
      return bundled;
    }
  } catch {
    // Fall through to system binaries
  }
  for (const candidate of SYSTEM_CHROMIUM_CANDIDATES) {
    if (fsSync.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Launches a Chromium browser using the auto-detected executable path.
 * Useful for sharing one browser instance across multiple test cases.
 */
export async function launchChromiumBrowser(options?: {
  readonly headless?: boolean;
  readonly executablePath?: string;
}): Promise<Browser> {
  const executablePath = resolveChromiumExecutablePath(options?.executablePath);
  return chromium.launch({
    headless: options?.headless ?? true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
}

/**
 * Returns the device preset for `'desktop'` or `'smartphone'`.
 */
export function getDevicePreset(mode: ViewportMode): BrowserDevicePreset {
  return mode === 'smartphone' ? SMARTPHONE_PRESET : DESKTOP_PRESET;
}

/**
 * Convenience helper for running a callback across viewport modes
 * (defaults to `['desktop', 'smartphone']`).
 */
export async function forEachViewportMode<T>(
  fn: (mode: ViewportMode, preset: BrowserDevicePreset) => Promise<T> | T,
  modes: readonly ViewportMode[] = VIEWPORT_MODES,
): Promise<readonly T[]> {
  const results: T[] = [];
  for (const mode of modes) {
    results.push(await fn(mode, getDevicePreset(mode)));
  }
  return results;
}

/**
 * Convenience helper for running a callback sequentially across multiple
 * IITC-CE build specifications (e.g., `'release'`, `{ version }`, `{ archive }`,
 * `{ file }`).
 */
export async function forEachIitcBuild<T>(
  builds: readonly IitcBuildSpec[],
  fn: (spec: IitcBuildSpec, index: number) => Promise<T> | T,
): Promise<readonly T[]> {
  const results: T[] = [];
  for (let i = 0; i < builds.length; i += 1) {
    const spec = builds[i];
    if (spec !== undefined) {
      results.push(await fn(spec, i));
    }
  }
  return results;
}

function buildIntelUrl(options: IitcLaunchOptions): string {
  const url = new URL('https://intel.ingress.com/');
  if (options.initialLocation) {
    const { lat, lng, zoom } = options.initialLocation;
    url.searchParams.set('ll', `${lat},${lng}`);
    url.searchParams.set('z', String(zoom));
  }
  if (options.vpParam) {
    url.searchParams.set('vp', options.vpParam);
  }
  return url.toString();
}

function buildAndroidStubScript(
  stub: boolean | Readonly<Record<string, unknown>>,
): string {
  const customEntries =
    typeof stub === 'object' && stub !== null ? JSON.stringify(stub) : '{}';
  return `(function () {
  var defaults = {
    bootFinished: function () {},
    setProgress: function () {},
    setPermalink: function () {},
    setLayers: function () {},
    setActiveBaseLayer: function () {},
    setActiveOverlay: function () {},
    addPane: function () {},
    switchToPane: function () {},
    dialogOpened: function () {},
    dialogFocused: function () {},
    intentPosLink: function () {},
    shareString: function () {},
    copy: function () {},
    getVersionName: function () { return '0.43.2-e2e'; },
    getVersionCode: function () { return 4302; },
  };
  window.android = Object.assign(defaults, ${customEntries.replace(/</g, '\\u003c')});
})();
`;
}

function resolvePluginName(
  plugin: PluginInput,
  index: number,
  rawCode?: string,
): string {
  if (plugin.name && plugin.name.trim().length > 0) {
    return normalizePluginTagName(plugin.name);
  }
  if ('file' in plugin) {
    return normalizePluginTagName(path.basename(plugin.file));
  }
  if (rawCode !== undefined) {
    const parsed = parseUserscriptMetadata(rawCode);
    if (parsed.name && parsed.name !== 'IITC Userscript') {
      return normalizePluginTagName(parsed.name);
    }
  }
  return `plugin-${index}`;
}

async function resolvePluginCode(
  plugin: PluginInput,
  index: number,
): Promise<string> {
  if ('file' in plugin) {
    const absPath = path.resolve(plugin.file);
    const code = await fs.readFile(absPath, 'utf8');
    const pluginName = resolvePluginName(plugin, index, code);
    const wrapped = wrapUserscriptWithMetadata(code, plugin.name);
    return appendSourceUrl(
      wrapped,
      formatPluginSourceUrl('iitc-plugin', pluginName),
    );
  }
  if ('code' in plugin) {
    const pluginName = resolvePluginName(plugin, index, plugin.code);
    const wrapped = wrapUserscriptWithMetadata(plugin.code, plugin.name);
    return appendSourceUrl(
      wrapped,
      formatPluginSourceUrl('iitc-plugin', pluginName),
    );
  }
  const pluginName = resolvePluginName(plugin, index);
  const serializedName = JSON.stringify(pluginName).replace(/</g, '\\u003c');
  const wrapped = `(function () {
  var setup = ${plugin.setup.toString()};
  setup.info = {
    pluginId: ${serializedName},
    script: {
      name: ${serializedName},
      version: '0.0.0',
    },
  };
  if (!window.bootPlugins) {
    window.bootPlugins = [];
  }
  window.bootPlugins.push(setup);
  if (window.iitcLoaded && typeof setup === 'function') {
    setup();
  }
})();
`;
  return appendSourceUrl(
    wrapped,
    formatPluginSourceUrl('iitc-plugin', pluginName),
  );
}

function isLikelyImageOrTileUrl(url: URL, resourceType: string): boolean {
  if (resourceType === 'image') {
    return true;
  }
  const href = url.href.toLowerCase();
  return (
    /\.(png|jpg|jpeg|webp|gif|ico)(\?|$)/.test(url.pathname.toLowerCase()) ||
    href.includes('tile.') ||
    href.includes('basemaps.cartocdn.com') ||
    href.includes('maps/vt')
  );
}

async function handleRoute(
  route: Route,
  intel: IntelMockController,
  blockExternal: boolean,
): Promise<void> {
  const request = route.request();
  const rawUrl = request.url();
  if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
    await route.continue();
    return;
  }

  const url = new URL(rawUrl);

  if (url.hostname === 'intel.ingress.com') {
    if (
      request.method() === 'GET' &&
      (url.pathname === '/' || url.pathname === '/intel')
    ) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: {
          'Set-Cookie': 'csrftoken=mock-csrf-token; Path=/',
        },
        body: intel.getHtmlShell(),
      });
      return;
    }

    if (url.pathname.startsWith('/r/')) {
      let body: unknown = {};
      const postData = request.postData();
      if (postData) {
        try {
          body = JSON.parse(postData);
        } catch {
          body = postData;
        }
      }
      const response = await intel.handleApiRequest(url.pathname, body);
      await route.fulfill({
        status: response.status,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(response.body),
      });
      return;
    }

    if (isLikelyImageOrTileUrl(url, request.resourceType())) {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: TRANSPARENT_PNG_BUFFER,
      });
      return;
    }

    await route.fulfill({ status: 204, body: '' });
    return;
  }

  if (blockExternal) {
    if (isLikelyImageOrTileUrl(url, request.resourceType())) {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: TRANSPARENT_PNG_BUFFER,
      });
      return;
    }
    if (request.resourceType() === 'script') {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: '',
      });
      return;
    }
    if (request.resourceType() === 'stylesheet') {
      await route.fulfill({
        status: 200,
        contentType: 'text/css; charset=utf-8',
        body: '',
      });
      return;
    }
    await route.fulfill({ status: 204, body: '' });
    return;
  }

  await route.continue();
}

/**
 * Launches a Playwright-controlled Chromium page running an official or custom
 * IITC-CE build against a mocked Ingress Intel backend, in desktop or smartphone mode.
 */
export async function launchIitc(
  options: IitcLaunchOptions = {},
): Promise<IitcHarness> {
  const mode: ViewportMode = options.mode ?? options.viewport ?? 'desktop';
  const preset = getDevicePreset(mode);
  const intel: IntelMockController = isIntelMockController(options.intelMock)
    ? options.intelMock
    : createIntelMock(options.intelMock);

  const iitcSpec = options.iitc ?? 'release';
  const iitcBuild = await resolveIitcBuild(iitcSpec, options.releaseOptions);

  const officialPluginScripts = await Promise.all(
    (options.officialPlugins ?? []).map((name) =>
      resolveOfficialPlugin(name, iitcSpec, options.releaseOptions),
    ),
  );

  const ownsBrowser = !options.browser;
  const browser =
    options.browser ??
    (await launchChromiumBrowser({
      headless: options.headless ?? true,
      executablePath: options.executablePath,
    }));

  let context: BrowserContext | undefined;
  let page: Page | undefined;
  let closing = false;

  const close = async (): Promise<void> => {
    closing = true;
    try {
      if (page && !page.isClosed()) {
        await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
      }
      if (context) {
        await context.close();
      }
    } finally {
      if (ownsBrowser) {
        await browser.close();
      }
    }
  };

  try {
    context = await browser.newContext({
      viewport: options.customViewport ?? preset.viewport,
      userAgent: preset.userAgent,
      deviceScaleFactor: preset.deviceScaleFactor,
      hasTouch: preset.hasTouch,
      isMobile: preset.isMobile,
    });

    // Pre-seed csrftoken cookie so IITC's `readCookie('csrftoken')` always succeeds
    await context.addCookies([
      {
        name: 'csrftoken',
        value: 'mock-csrf-token',
        domain: 'intel.ingress.com',
        path: '/',
      },
    ]);

    page = await context.newPage();
    const activePage = page;
    const activeContext = context;

    const consoleMessages: ConsoleMessageEntry[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: Error[] = [];
    const deprecationWarnings: DeprecationWarning[] = [];

    await activePage.exposeFunction(
      '__iitcE2eReportDeprecation',
      (raw: unknown): void => {
        const entry = parseDeprecationWarning(raw);
        if (entry) {
          deprecationWarnings.push(entry);
        }
      },
    );

    activePage.on('console', (msg: ConsoleMessage) => {
      const entry: ConsoleMessageEntry = {
        type: msg.type(),
        text: msg.text(),
        timestamp: Date.now(),
      };
      consoleMessages.push(entry);
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    activePage.on('pageerror', (err: Error) => {
      pageErrors.push(err);
    });

    const blockExternal =
      options.blockExternalTiles !== false &&
      options.blockExternalRequests !== false;

    await activePage.route('**/*', async (route) => {
      if (closing) {
        await route.abort().catch(() => {});
        return;
      }
      try {
        await handleRoute(route, intel, blockExternal);
      } catch (err: unknown) {
        if (closing || isTeardownError(err)) {
          return;
        }
        await route.abort().catch(() => {});
      }
    });

    await activePage.addInitScript(createDeprecationTrackerScript());

    await activePage.addInitScript(
      createGmShimScript({
        initialValues: options.gmInitialValues,
      }),
    );

    if (options.androidStub) {
      await activePage.addInitScript(
        buildAndroidStubScript(options.androidStub),
      );
    }

    const targetUrl = buildIntelUrl(options);
    await activePage.goto(targetUrl, { waitUntil: 'domcontentloaded' });

    // Inject official built-in IITC plugins before IITC core boots
    for (const official of officialPluginScripts) {
      const officialName = normalizePluginTagName(official.filename);
      await activePage.addScriptTag({
        content: appendSourceUrl(
          wrapUserscriptWithMetadata(official.code),
          formatPluginSourceUrl('iitc-official-plugin', officialName),
        ),
      });
    }

    // Inject user 'before-boot' plugins
    let nextPluginIndex = 0;
    const allUserPlugins = options.plugins ?? [];
    const beforeBootPlugins = allUserPlugins.filter(
      (p) => (p.timing ?? 'before-boot') === 'before-boot',
    );
    const afterBootPlugins = allUserPlugins.filter(
      (p) => p.timing === 'after-boot',
    );

    for (const plugin of beforeBootPlugins) {
      const scriptContent = await resolvePluginCode(plugin, nextPluginIndex);
      nextPluginIndex += 1;
      await activePage.addScriptTag({ content: scriptContent });
    }

    // Inject IITC-CE core userscript
    await activePage.addScriptTag({
      content: appendSourceUrl(
        wrapUserscriptWithMetadata(iitcBuild.code),
        'iitc-core.user.js',
      ),
    });

    const flushPendingDeprecations = async (): Promise<void> => {
      if (closing || activePage.isClosed()) {
        return;
      }
      await activePage
        .evaluate(async () => {
          const w = window as unknown as {
            __iitcE2eFlushDeprecations?: () => Promise<void>;
          };
          if (typeof w.__iitcE2eFlushDeprecations === 'function') {
            await w.__iitcE2eFlushDeprecations();
          }
        })
        .catch((err: unknown) => {
          if (closing || isTeardownError(err)) {
            return;
          }
          throw err;
        });
    };

    const waitForIitcReady = async (
      timeoutMs: number = DEFAULT_BOOT_TIMEOUT_MS,
    ): Promise<void> => {
      await activePage.waitForFunction(
        () => {
          const w = window as unknown as Record<string, unknown>;
          return Boolean(w.iitcLoaded === true && w.map && w.IITC);
        },
        undefined,
        { timeout: timeoutMs },
      );
      await flushPendingDeprecations();
    };

    const waitForHook = async <T = unknown>(
      hookName: string,
      timeoutMs: number = DEFAULT_HOOK_TIMEOUT_MS,
    ): Promise<T> => {
      const result = await activePage.evaluate(
        ({ name, timeout }) => {
          return new Promise<unknown>((resolve, reject) => {
            const w = window as unknown as {
              addHook?: (event: string, cb: (data: unknown) => void) => void;
              removeHook?: (event: string, cb: (data: unknown) => void) => void;
            };
            if (typeof w.addHook !== 'function') {
              reject(new Error('window.addHook is not available'));
              return;
            }
            const safeClone = (val: unknown, depth = 0): unknown => {
              if (val === null || typeof val !== 'object') {
                return typeof val === 'function' ? undefined : val;
              }
              if (depth > 4) {
                return undefined;
              }
              if (Array.isArray(val)) {
                return val.map((item) => safeClone(item, depth + 1));
              }
              const out: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(
                val as Record<string, unknown>,
              )) {
                if (
                  k.startsWith('_') ||
                  k === 'portal' ||
                  k === 'link' ||
                  k === 'field' ||
                  k === 'map'
                ) {
                  continue;
                }
                const cloned = safeClone(v, depth + 1);
                if (cloned !== undefined) {
                  out[k] = cloned;
                }
              }
              return out;
            };

            const timer = window.setTimeout(() => {
              if (typeof w.removeHook === 'function') {
                w.removeHook(name, handler);
              }
              reject(
                new Error(
                  `Timed out waiting for IITC hook "${name}" after ${timeout}ms`,
                ),
              );
            }, timeout);

            const handler = (data: unknown): void => {
              window.clearTimeout(timer);
              if (typeof w.removeHook === 'function') {
                w.removeHook(name, handler);
              }
              resolve(safeClone(data));
            };

            w.addHook(name, handler);
          });
        },
        { name: hookName, timeout: timeoutMs },
      );
      return result as T;
    };

    const waitForMapRefresh = async (
      timeoutMs: number = DEFAULT_HOOK_TIMEOUT_MS,
    ): Promise<void> => {
      await waitForHook('mapDataRefreshEnd', timeoutMs);
    };

    const isSmartphone = async (): Promise<boolean> => {
      return activePage.evaluate(() => {
        const w = window as unknown as {
          IITC?: { utils?: { isSmartphone?: () => boolean } };
          isSmartphone?: () => boolean;
        };
        if (typeof w.IITC?.utils?.isSmartphone === 'function') {
          return Boolean(w.IITC.utils.isSmartphone());
        }
        if (typeof w.isSmartphone === 'function') {
          return Boolean(w.isSmartphone());
        }
        return false;
      });
    };

    const selectPortal = async (
      guid: string,
      timeoutMs: number = DEFAULT_HOOK_TIMEOUT_MS,
    ): Promise<void> => {
      // Wait until IITC's renderer has started its initial render pass so
      // `seenPortalsGuid` is initialized before `createPortalEntity` runs.
      await activePage.waitForFunction(
        () => {
          const w = window as unknown as {
            mapDataRequest?: {
              render?: { seenPortalsGuid?: unknown };
              renderer?: { seenPortalsGuid?: unknown };
            };
            IITC?: {
              map?: {
                request?: { renderer?: { seenPortalsGuid?: unknown } };
              };
            };
          };
          const renderer =
            w.IITC?.map?.request?.renderer ??
            w.mapDataRequest?.renderer ??
            w.mapDataRequest?.render;
          return !renderer || Boolean(renderer.seenPortalsGuid);
        },
        undefined,
        { timeout: timeoutMs },
      );

      await activePage.evaluate(
        ({ portalGuid, timeout }) => {
          return new Promise<void>((resolve, reject) => {
            const w = window as unknown as {
              addHook?: (event: string, cb: (data: unknown) => void) => void;
              removeHook?: (event: string, cb: (data: unknown) => void) => void;
              renderPortalDetails?: (g: string, forceSelect?: boolean) => void;
              portals?: Record<string, unknown>;
            };
            if (typeof w.renderPortalDetails !== 'function') {
              reject(new Error('window.renderPortalDetails is not available'));
              return;
            }
            if (typeof w.addHook !== 'function') {
              reject(new Error('window.addHook is not available'));
              return;
            }

            let settled = false;
            const cleanup = (): void => {
              window.clearTimeout(timer);
              if (typeof w.removeHook === 'function') {
                w.removeHook('portalDetailsUpdated', onUpdated);
                w.removeHook('portalDetailLoaded', onLoaded);
              }
            };

            const timer = window.setTimeout(() => {
              if (settled) return;
              settled = true;
              cleanup();
              reject(
                new Error(
                  `Timed out waiting for portalDetailsUpdated for "${portalGuid}" after ${timeout}ms`,
                ),
              );
            }, timeout);

            const onUpdated = (data: unknown): void => {
              const payload = data as { guid?: string } | null;
              if (payload?.guid && payload.guid !== portalGuid) {
                return;
              }
              if (settled) return;
              settled = true;
              cleanup();
              resolve();
            };

            const onLoaded = (data: unknown): void => {
              const payload = data as {
                guid?: string;
                success?: boolean;
              } | null;
              if (payload?.guid !== portalGuid || !payload.success || settled) {
                return;
              }
              window.setTimeout(() => {
                if (!settled && w.portals?.[portalGuid]) {
                  w.renderPortalDetails?.(portalGuid, true);
                }
              }, 0);
            };

            w.addHook('portalDetailsUpdated', onUpdated);
            w.addHook('portalDetailLoaded', onLoaded);
            w.renderPortalDetails(portalGuid);
          });
        },
        { portalGuid: guid, timeout: timeoutMs },
      );
      await flushPendingDeprecations();
    };

    const setMapView = async (
      lat: number,
      lng: number,
      zoom?: number,
    ): Promise<void> => {
      await activePage.evaluate(
        ({ targetLat, targetLng, targetZoom }) => {
          const w = window as unknown as {
            map?: {
              setView: (
                center: [number, number],
                z?: number,
                opts?: { animate: boolean },
              ) => void;
              getZoom: () => number;
            };
          };
          if (!w.map) {
            throw new Error('window.map is not available');
          }
          w.map.setView(
            [targetLat, targetLng],
            targetZoom ?? w.map.getZoom(),
            {
              animate: false,
            },
          );
        },
        { targetLat: lat, targetLng: lng, targetZoom: zoom },
      );
    };

    const loadPlugin = async (plugin: PluginInput): Promise<void> => {
      const scriptContent = await resolvePluginCode(plugin, nextPluginIndex);
      nextPluginIndex += 1;
      await activePage.addScriptTag({ content: scriptContent });
      await flushPendingDeprecations();
    };

    const getDeprecationWarnings = (
      filter?: DeprecationWarningFilter,
    ): readonly DeprecationWarning[] => {
      const sourceFilter = filter?.source;
      if (!sourceFilter || sourceFilter === 'all') {
        return [...deprecationWarnings];
      }
      return deprecationWarnings.filter((w) => w.source === sourceFilter);
    };

    if (options.autoWait !== false) {
      await waitForIitcReady(options.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS);
      for (const plugin of afterBootPlugins) {
        await loadPlugin(plugin);
      }
    }

    return {
      page: activePage,
      context: activeContext,
      intel,
      intelMock: intel,
      mode,
      viewport: mode,
      iitcBuild,
      consoleErrors,
      pageErrors,
      waitForIitcReady,
      waitForBoot: waitForIitcReady,
      waitForHook,
      waitForMapRefresh,
      isSmartphone,
      selectPortal,
      setMapView,
      setView: setMapView,
      loadPlugin,
      injectPlugin: loadPlugin,
      getConsoleMessages: () => [...consoleMessages],
      getPageErrors: () => [...pageErrors],
      getDeprecationWarnings,
      close,
    };
  } catch (err: unknown) {
    await close().catch(() => {});
    throw err;
  }
}

export const createIitcHarness = launchIitc;
