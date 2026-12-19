import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  DEFAULT_USER_AGENT,
  listReleaseArchives,
  parseUserscriptVersion,
  resolveIitcBuild,
  resolveOfficialPlugin,
} from '../src/releases.js';
import type { FetchLike } from '../src/types.js';

const TEMP_ROOT = `/tmp/gemini-cloud-dev-phase1-${process.pid}`;
let testCounter = 0;

async function makeTempDir(label: string): Promise<string> {
  testCounter += 1;
  const dir = path.join(TEMP_ROOT, `${label}-${testCounter}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function makeUserscript(version: string, body = 'window.boot = true;'): string {
  return [
    '// ==UserScript==',
    '// @name           IITC: Ingress intel map total conversion',
    `// @version        ${version}`,
    '// ==/UserScript==',
    body,
  ].join('\n');
}

interface RecordedFetch {
  readonly url: string;
  readonly userAgent: string | null;
}

function createMockFetch(routes: Readonly<Record<string, string | number>>): {
  readonly fetch: FetchLike;
  readonly calls: RecordedFetch[];
} {
  const calls: RecordedFetch[] = [];
  const fetch: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = new Headers(init?.headers);
    calls.push({ url, userAgent: headers.get('user-agent') });
    const matched = routes[url];
    if (matched === undefined) {
      return new Response('Not Found', { status: 404, statusText: 'Not Found' });
    }
    if (typeof matched === 'number') {
      return new Response('Error', { status: matched, statusText: 'Error' });
    }
    return new Response(matched, { status: 200, statusText: 'OK' });
  };
  return { fetch, calls };
}

afterAll(async () => {
  await fs.rm(TEMP_ROOT, { recursive: true, force: true });
});

describe('releases', () => {
  const baseUrl = 'https://iitc.app/build';
  let cacheDir: string;

  beforeEach(async () => {
    cacheDir = await makeTempDir('cache');
  });

  test('parseUserscriptVersion extracts @version header or returns null', () => {
    expect(parseUserscriptVersion(makeUserscript('0.43.2.20260101.120000'))).toBe(
      '0.43.2.20260101.120000',
    );
    expect(parseUserscriptVersion('// no version header here')).toBeNull();
  });

  test('listReleaseArchives parses directory HTML, sorts newest-first, sets User-Agent, and supports offline cache', async () => {
    const archiveHtml = `
      <html><body>
        <a href="../">../</a>
        <a href="2024-08-10_09-15/">2024-08-10_09-15/</a>
        <a href="2025-11-20_10-30/">2025-11-20_10-30/</a>
        <a href="2025-02-01_18-00/">2025-02-01_18-00/</a>
        <a href="2025-11-20_10-30/">duplicate</a>
        <a href="notes.txt">notes.txt</a>
      </body></html>
    `;
    const mock = createMockFetch({
      [`${baseUrl}/release_archive/`]: archiveHtml,
    });

    const entries = await listReleaseArchives({
      baseUrl,
      cacheDir,
      fetch: mock.fetch,
    });

    expect(entries).toEqual([
      {
        timestamp: '2025-11-20_10-30',
        url: `${baseUrl}/release_archive/2025-11-20_10-30/`,
      },
      {
        timestamp: '2025-02-01_18-00',
        url: `${baseUrl}/release_archive/2025-02-01_18-00/`,
      },
      {
        timestamp: '2024-08-10_09-15',
        url: `${baseUrl}/release_archive/2024-08-10_09-15/`,
      },
    ]);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.userAgent).toBe(DEFAULT_USER_AGENT);

    // Cached index works in offline mode without hitting fetch
    const offlineEntries = await listReleaseArchives({
      baseUrl,
      cacheDir,
      fetch: mock.fetch,
      offline: true,
    });
    expect(offlineEntries).toEqual(entries);
    expect(mock.calls).toHaveLength(1);
  });

  test('resolveIitcBuild("release") fetches, caches on disk, and respects offline mode', async () => {
    const releaseCode = makeUserscript('0.43.2.20260301.100000');
    const mock = createMockFetch({
      [`${baseUrl}/release/total-conversion-build.user.js`]: releaseCode,
    });

    // Offline before caching throws a clear error
    await expect(
      resolveIitcBuild('release', {
        baseUrl,
        cacheDir,
        fetch: mock.fetch,
        offline: true,
      }),
    ).rejects.toThrow(/Offline mode enabled/);

    // First online fetch populates disk cache
    const first = await resolveIitcBuild('release', {
      baseUrl,
      cacheDir,
      fetch: mock.fetch,
    });
    expect(first.source).toBe('release');
    expect(first.version).toBe('0.43.2.20260301.100000');
    expect(first.code).toBe(releaseCode);
    expect(first.fromCache).toBe(false);
    expect(mock.calls).toHaveLength(1);

    // Second call hits cache even in offline mode
    const second = await resolveIitcBuild('release', {
      baseUrl,
      cacheDir,
      fetch: mock.fetch,
      offline: true,
    });
    expect(second.fromCache).toBe(true);
    expect(second.code).toBe(releaseCode);
    expect(mock.calls).toHaveLength(1);
  });

  test('resolveIitcBuild({ archive }) fetches from release_archive and validates timestamp', async () => {
    const archiveCode = makeUserscript('0.42.0.20250201.180000');
    const mock = createMockFetch({
      [`${baseUrl}/release_archive/2025-02-01_18-00/total-conversion-build.user.js`]:
        archiveCode,
    });

    const resolved = await resolveIitcBuild(
      { archive: '2025-02-01_18-00' },
      { baseUrl, cacheDir, fetch: mock.fetch },
    );
    expect(resolved.source).toBe('archive');
    expect(resolved.archiveTimestamp).toBe('2025-02-01_18-00');
    expect(resolved.version).toBe('0.42.0.20250201.180000');
    expect(resolved.fromCache).toBe(false);

    await expect(
      resolveIitcBuild(
        { archive: '../evil' },
        { baseUrl, cacheDir, fetch: mock.fetch },
      ),
    ).rejects.toThrow(/Invalid IITC archive timestamp/);
  });

  test('resolveIitcBuild({ version }) checks current release first, then release_archive zip/meta, and caches version-index.json', async () => {
    const releaseCode = makeUserscript('0.43.2.20260301.100000');
    const v042Code = makeUserscript('0.42.0.20250201.180000');
    const v041Code = makeUserscript('0.41.0.20240810.091500');
    const v041Meta = makeUserscript('0.41.0.20240810.091500', '');

    const mock = createMockFetch({
      [`${baseUrl}/release/total-conversion-build.user.js`]: releaseCode,
      [`${baseUrl}/release_archive/`]: `
        <a href="2025-02-01_18-00/">2025-02-01_18-00/</a>
        <a href="2024-08-10_09-15/">2024-08-10_09-15/</a>
      `,
      [`${baseUrl}/release_archive/2025-02-01_18-00/`]: `
        <a href="release-0.42.0.zip">release-0.42.0.zip</a>
      `,
      [`${baseUrl}/release_archive/2025-02-01_18-00/total-conversion-build.user.js`]:
        v042Code,
      // No zip link in 2024-08-10_09-15 directory listing -> falls back to meta.js
      [`${baseUrl}/release_archive/2024-08-10_09-15/`]: `
        <a href="total-conversion-build.user.js">total-conversion-build.user.js</a>
      `,
      [`${baseUrl}/release_archive/2024-08-10_09-15/total-conversion-build.meta.js`]:
        v041Meta,
      [`${baseUrl}/release_archive/2024-08-10_09-15/total-conversion-build.user.js`]:
        v041Code,
    });

    // 1. Version matching current release resolves directly without scanning archives
    const latestMatch = await resolveIitcBuild(
      { version: '0.43.2' },
      { baseUrl, cacheDir, fetch: mock.fetch },
    );
    expect(latestMatch.source).toBe('version');
    expect(latestMatch.code).toBe(releaseCode);
    expect(
      mock.calls.some((c) => c.url.includes('release_archive')),
    ).toBe(false);

    // 2. Older version resolves via release-<version>.zip link
    const v042 = await resolveIitcBuild(
      { version: '0.42.0' },
      { baseUrl, cacheDir, fetch: mock.fetch },
    );
    expect(v042.source).toBe('version');
    expect(v042.archiveTimestamp).toBe('2025-02-01_18-00');
    expect(v042.code).toBe(v042Code);

    // 3. Even older version resolves via total-conversion-build.meta.js fallback
    const v041 = await resolveIitcBuild(
      { version: '0.41.0' },
      { baseUrl, cacheDir, fetch: mock.fetch },
    );
    expect(v041.archiveTimestamp).toBe('2024-08-10_09-15');
    expect(v041.code).toBe(v041Code);

    // 4. Repeated lookup hits version-index.json + disk cache even offline
    const callCountBefore = mock.calls.length;
    const v042Cached = await resolveIitcBuild(
      { version: '0.42.0' },
      { baseUrl, cacheDir, fetch: mock.fetch, offline: true },
    );
    expect(v042Cached.fromCache).toBe(true);
    expect(v042Cached.code).toBe(v042Code);
    expect(mock.calls.length).toBe(callCountBefore);
  });

  test('resolveIitcBuild({ file }) and resolveIitcBuild({ url }) resolve and cache properly', async () => {
    const localDir = await makeTempDir('local-iitc');
    const localFile = path.join(localDir, 'custom-iitc.user.js');
    const localCode = makeUserscript('0.99.0-local');
    await fs.writeFile(localFile, localCode, 'utf8');

    const fromFile = await resolveIitcBuild({ file: localFile }, { cacheDir });
    expect(fromFile.source).toBe('file');
    expect(fromFile.version).toBe('0.99.0-local');
    expect(fromFile.code).toBe(localCode);
    expect(fromFile.url).toBeNull();

    const customUrl = 'https://example.com/builds/iitc-custom.user.js';
    const urlCode = makeUserscript('0.98.0-url');
    const mock = createMockFetch({ [customUrl]: urlCode });

    const fromUrl = await resolveIitcBuild(
      { url: customUrl },
      { cacheDir, fetch: mock.fetch },
    );
    expect(fromUrl.source).toBe('url');
    expect(fromUrl.version).toBe('0.98.0-url');
    expect(fromUrl.fromCache).toBe(false);
    expect(fromUrl.cachePath).toContain(path.join(cacheDir, 'urls'));

    const fromUrlCached = await resolveIitcBuild(
      { url: customUrl },
      { cacheDir, fetch: mock.fetch, offline: true },
    );
    expect(fromUrlCached.fromCache).toBe(true);
    expect(fromUrlCached.code).toBe(urlCode);
    expect(mock.calls).toHaveLength(1);
  });

  test('resolveOfficialPlugin auto-appends .user.js and matches release or archive directory', async () => {
    const bookmarksCode = makeUserscript('0.2.12', 'window.plugin.bookmarks = {};');
    const drawToolsCode = makeUserscript('0.10.0', 'window.plugin.drawTools = {};');

    const mock = createMockFetch({
      [`${baseUrl}/release/plugins/bookmarks.user.js`]: bookmarksCode,
      [`${baseUrl}/release_archive/2025-02-01_18-00/plugins/draw-tools.user.js`]:
        drawToolsCode,
    });

    const releasePlugin = await resolveOfficialPlugin('bookmarks', 'release', {
      baseUrl,
      cacheDir,
      fetch: mock.fetch,
    });
    expect(releasePlugin.filename).toBe('bookmarks.user.js');
    expect(releasePlugin.url).toBe(`${baseUrl}/release/plugins/bookmarks.user.js`);
    expect(releasePlugin.code).toBe(bookmarksCode);
    expect(releasePlugin.fromCache).toBe(false);

    // Offline cache hit
    const cachedPlugin = await resolveOfficialPlugin(
      'bookmarks.user.js',
      'release',
      {
        baseUrl,
        cacheDir,
        fetch: mock.fetch,
        offline: true,
      },
    );
    expect(cachedPlugin.fromCache).toBe(true);
    expect(cachedPlugin.code).toBe(bookmarksCode);

    // Archive plugin
    const archivePlugin = await resolveOfficialPlugin(
      'draw-tools',
      { archive: '2025-02-01_18-00' },
      { baseUrl, cacheDir, fetch: mock.fetch },
    );
    expect(archivePlugin.filename).toBe('draw-tools.user.js');
    expect(archivePlugin.url).toBe(
      `${baseUrl}/release_archive/2025-02-01_18-00/plugins/draw-tools.user.js`,
    );
    expect(archivePlugin.code).toBe(drawToolsCode);
  });

  test('concurrent resolveIitcBuild calls in the same millisecond do not collide on temp files', async () => {
    const releaseCode = makeUserscript('0.43.2.20260301.100000');
    const mock = createMockFetch({
      [`${baseUrl}/release/total-conversion-build.user.js`]: releaseCode,
    });

    // Pin Date.now() so concurrent writes strictly land in the same millisecond
    const originalNow = Date.now;
    Date.now = () => 1_700_000_000_000;
    try {
      const results = await Promise.all(
        Array.from({ length: 15 }, () =>
          resolveIitcBuild('release', {
            baseUrl,
            cacheDir,
            fetch: mock.fetch,
          }),
        ),
      );
      expect(results).toHaveLength(15);
      for (const result of results) {
        expect(result.code).toBe(releaseCode);
      }
    } finally {
      Date.now = originalNow;
    }

    const entries = await fs.readdir(path.join(cacheDir, 'release'));
    expect(entries).toEqual(['total-conversion-build.user.js']);
  });

  test('concurrent resolveIitcBuild({ version }) calls merge version-index.json without lost updates', async () => {
    const mock = createMockFetch({
      [`${baseUrl}/release/total-conversion-build.user.js`]:
        makeUserscript('0.43.2.20260301.100000'),
      [`${baseUrl}/release_archive/`]: `
        <a href="2025-02-01_18-00/">2025-02-01_18-00/</a>
        <a href="2024-08-10_09-15/">2024-08-10_09-15/</a>
      `,
      [`${baseUrl}/release_archive/2025-02-01_18-00/`]:
        '<a href="release-0.42.0.zip">release-0.42.0.zip</a>',
      [`${baseUrl}/release_archive/2025-02-01_18-00/total-conversion-build.user.js`]:
        makeUserscript('0.42.0'),
      [`${baseUrl}/release_archive/2024-08-10_09-15/`]:
        '<a href="release-0.41.0.zip">release-0.41.0.zip</a>',
      [`${baseUrl}/release_archive/2024-08-10_09-15/total-conversion-build.user.js`]:
        makeUserscript('0.41.0'),
    });

    const [v042, v041] = await Promise.all([
      resolveIitcBuild({ version: '0.42.0' }, { baseUrl, cacheDir, fetch: mock.fetch }),
      resolveIitcBuild({ version: '0.41.0' }, { baseUrl, cacheDir, fetch: mock.fetch }),
    ]);

    expect(v042.version).toBe('0.42.0');
    expect(v041.version).toBe('0.41.0');

    const index = JSON.parse(
      await fs.readFile(path.join(cacheDir, 'version-index.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(index['0.42.0']).toBeDefined();
    expect(index['0.41.0']).toBeDefined();
  });

  test('resolveIitcBuild({ version }) ignores Object.prototype property names', async () => {
    const mock = createMockFetch({
      [`${baseUrl}/release/total-conversion-build.user.js`]:
        makeUserscript('0.43.2'),
      [`${baseUrl}/release_archive/`]: '',
    });

    for (const protoKey of ['toString', 'constructor', 'valueOf', 'hasOwnProperty']) {
      await expect(
        resolveIitcBuild(
          { version: protoKey },
          { baseUrl, cacheDir, fetch: mock.fetch },
        ),
      ).rejects.toThrow(/was not found/);
    }
  });
});
