import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  FetchLike,
  IitcBuildSpec,
  IitcReleaseArchiveEntry,
  ReleaseResolverOptions,
  ResolvedIitcBuild,
  ResolvedOfficialPlugin,
} from './types.js';

export const DEFAULT_IITC_BASE_URL = 'https://iitc.app/build';
export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)';

const ARCHIVE_DIR_HREF_RE =
  /href=["'](?:\.\/)?(\d{4}-\d{2}-\d{2}_\d{2}-\d{2})\/?["']/gi;
const RELEASE_ZIP_VERSION_RE =
  /href=["'](?:\.\/)?release-([0-9A-Za-z._-]+)\.zip["']/i;
const USERSCRIPT_VERSION_RE = /^\/\/\s*@version\s+([^\s]+)\s*$/m;
const ARCHIVE_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$/;

interface VersionIndexRecord {
  readonly archiveTimestamp: string;
  readonly version: string;
}

type VersionIndexMap = Record<string, VersionIndexRecord>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVersionIndexRecord(value: unknown): value is VersionIndexRecord {
  return (
    isRecord(value) &&
    typeof value.archiveTimestamp === 'string' &&
    typeof value.version === 'string'
  );
}

function isArchiveEntry(value: unknown): value is IitcReleaseArchiveEntry {
  return (
    isRecord(value) &&
    typeof value.timestamp === 'string' &&
    typeof value.url === 'string'
  );
}

export function getDefaultCacheDir(options?: ReleaseResolverOptions): string {
  if (options?.cacheDir) {
    return options.cacheDir;
  }
  const envDir = process.env.IITC_E2E_CACHE_DIR;
  if (envDir && envDir.trim().length > 0) {
    return envDir;
  }
  return path.join(os.homedir(), '.cache', 'iitc-plugin-e2e');
}

export function parseUserscriptVersion(code: string): string | null {
  const match = USERSCRIPT_VERSION_RE.exec(code);
  return match?.[1] ?? null;
}

function normalizeBaseUrl(options?: ReleaseResolverOptions): string {
  return (options?.baseUrl ?? DEFAULT_IITC_BASE_URL).replace(/\/+$/, '');
}

function getFetchImpl(options?: ReleaseResolverOptions): FetchLike {
  return options?.fetch ?? globalThis.fetch;
}

async function fetchText(
  url: string,
  options?: ReleaseResolverOptions,
): Promise<string> {
  if (options?.offline) {
    throw new Error(`Offline mode enabled; cannot fetch ${url}`);
  }
  const fetchFn = getFetchImpl(options);
  const response = await fetchFn(url, {
    headers: {
      'User-Agent': options?.userAgent ?? DEFAULT_USER_AGENT,
    },
  });
  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${url}: HTTP ${response.status} ${response.statusText}`.trim(),
    );
  }
  return response.text();
}

async function readFileIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch (error: unknown) {
    if (
      isRecord(error) &&
      typeof error.code === 'string' &&
      error.code === 'ENOENT'
    ) {
      return null;
    }
    throw error;
  }
}

async function writeFileAtomic(
  filePath: string,
  content: string,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempPath, content, 'utf8');
    await fs.rename(tempPath, filePath);
  } catch (error: unknown) {
    await fs.unlink(tempPath).catch(() => {});
    throw error;
  }
}

async function fetchWithDiskCache(
  url: string,
  cachePath: string,
  options?: ReleaseResolverOptions,
): Promise<{ readonly code: string; readonly fromCache: boolean }> {
  const cached = await readFileIfExists(cachePath);
  if (cached !== null) {
    return { code: cached, fromCache: true };
  }
  if (options?.offline) {
    throw new Error(
      `Offline mode enabled and resource is not cached at ${cachePath} (URL: ${url})`,
    );
  }
  const code = await fetchText(url, options);
  await writeFileAtomic(cachePath, code);
  return { code, fromCache: false };
}

function matchesRequestedVersion(
  candidate: string | null,
  requested: string,
): boolean {
  if (!candidate) {
    return false;
  }
  return candidate === requested || candidate.startsWith(`${requested}.`);
}

function parseArchiveHtmlListing(
  html: string,
  archiveRootUrl: string,
): IitcReleaseArchiveEntry[] {
  const seen = new Set<string>();
  const timestamps: string[] = [];
  for (const match of html.matchAll(ARCHIVE_DIR_HREF_RE)) {
    const ts = match[1];
    if (ts && !seen.has(ts)) {
      seen.add(ts);
      timestamps.push(ts);
    }
  }
  timestamps.sort((a, b) => b.localeCompare(a));
  return timestamps.map((timestamp) => ({
    timestamp,
    url: `${archiveRootUrl}${timestamp}/`,
  }));
}

const versionIndexLocks = new Map<string, Promise<void>>();

async function readVersionIndex(cacheDir: string): Promise<VersionIndexMap> {
  const indexPath = path.join(cacheDir, 'version-index.json');
  const raw = await readFileIfExists(indexPath);
  const result = Object.create(null) as VersionIndexMap;
  if (!raw) {
    return result;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return result;
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (isVersionIndexRecord(value)) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return result;
  }
}

async function writeVersionIndex(
  cacheDir: string,
  updates: VersionIndexMap,
): Promise<void> {
  const resolvedDir = path.resolve(cacheDir);
  const previous = versionIndexLocks.get(resolvedDir) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const current = await readVersionIndex(cacheDir);
      const merged = Object.create(null) as VersionIndexMap;
      Object.assign(merged, current, updates);
      const indexPath = path.join(cacheDir, 'version-index.json');
      await writeFileAtomic(indexPath, JSON.stringify(merged, null, 2));
    });
  versionIndexLocks.set(resolvedDir, next);
  try {
    await next;
  } finally {
    if (versionIndexLocks.get(resolvedDir) === next) {
      versionIndexLocks.delete(resolvedDir);
    }
  }
}

function findMatchingIndexEntry(
  index: VersionIndexMap,
  requestedVersion: string,
): VersionIndexRecord | null {
  if (Object.hasOwn(index, requestedVersion)) {
    const exact = index[requestedVersion];
    if (exact) {
      return exact;
    }
  }
  for (const record of Object.values(index)) {
    if (matchesRequestedVersion(record.version, requestedVersion)) {
      return record;
    }
  }
  return null;
}

async function detectArchiveVersion(
  entry: IitcReleaseArchiveEntry,
  options?: ReleaseResolverOptions,
): Promise<string | null> {
  // 1. Check archive directory listing for `release-<version>.zip`
  try {
    const html = await fetchText(entry.url, options);
    const zipMatch = RELEASE_ZIP_VERSION_RE.exec(html);
    if (zipMatch?.[1]) {
      return zipMatch[1];
    }
  } catch {
    // Fall through to meta.js check
  }

  // 2. Fallback to `total-conversion-build.meta.js`
  try {
    const metaUrl = `${entry.url}total-conversion-build.meta.js`;
    const metaText = await fetchText(metaUrl, options);
    return parseUserscriptVersion(metaText);
  } catch {
    return null;
  }
}

/**
 * Fetches and parses the IITC-CE `release_archive` directory listing,
 * returning timestamp directories sorted newest-first.
 */
export async function listReleaseArchives(
  options?: ReleaseResolverOptions,
): Promise<IitcReleaseArchiveEntry[]> {
  const baseUrl = normalizeBaseUrl(options);
  const archiveRootUrl = `${baseUrl}/release_archive/`;
  const cacheDir = getDefaultCacheDir(options);
  const cachePath = path.join(cacheDir, 'release-archive-index.json');

  if (options?.offline) {
    const raw = await readFileIfExists(cachePath);
    if (!raw) {
      throw new Error(
        `Offline mode enabled and release archive listing is not cached at ${cachePath}`,
      );
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error(`Invalid cached release archive index at ${cachePath}`);
    }
    return parsed.filter(isArchiveEntry);
  }

  const html = await fetchText(archiveRootUrl, options);
  const entries = parseArchiveHtmlListing(html, archiveRootUrl);
  await writeFileAtomic(cachePath, JSON.stringify(entries, null, 2));
  return entries;
}

/**
 * Resolves an IITC-CE total-conversion build from official release, archive timestamp,
 * semantic version, local file, or arbitrary URL, caching remote scripts on disk.
 */
export async function resolveIitcBuild(
  spec: IitcBuildSpec = 'release',
  options?: ReleaseResolverOptions,
): Promise<ResolvedIitcBuild> {
  const baseUrl = normalizeBaseUrl(options);
  const cacheDir = getDefaultCacheDir(options);

  if (spec === 'release') {
    const baseDirUrl = `${baseUrl}/release`;
    const url = `${baseDirUrl}/total-conversion-build.user.js`;
    const cachePath = path.join(
      cacheDir,
      'release',
      'total-conversion-build.user.js',
    );
    const { code, fromCache } = await fetchWithDiskCache(
      url,
      cachePath,
      options,
    );
    return {
      spec,
      source: 'release',
      code,
      version: parseUserscriptVersion(code),
      url,
      cachePath,
      fromCache,
      baseDirUrl,
    };
  }

  if ('archive' in spec) {
    if (!ARCHIVE_TIMESTAMP_RE.test(spec.archive)) {
      throw new Error(
        `Invalid IITC archive timestamp "${spec.archive}". Expected YYYY-MM-DD_HH-MM.`,
      );
    }
    const baseDirUrl = `${baseUrl}/release_archive/${spec.archive}`;
    const url = `${baseDirUrl}/total-conversion-build.user.js`;
    const cachePath = path.join(
      cacheDir,
      'archives',
      spec.archive,
      'total-conversion-build.user.js',
    );
    const { code, fromCache } = await fetchWithDiskCache(
      url,
      cachePath,
      options,
    );
    return {
      spec,
      source: 'archive',
      code,
      version: parseUserscriptVersion(code),
      url,
      cachePath,
      fromCache,
      archiveTimestamp: spec.archive,
      baseDirUrl,
    };
  }

  if ('file' in spec) {
    const resolvedPath = path.resolve(spec.file);
    const code = await fs.readFile(resolvedPath, 'utf8');
    return {
      spec,
      source: 'file',
      code,
      version: parseUserscriptVersion(code),
      url: null,
      cachePath: resolvedPath,
      fromCache: true,
    };
  }

  if ('url' in spec) {
    const hash = createHash('sha256').update(spec.url).digest('hex');
    const cachePath = path.join(cacheDir, 'urls', `${hash}.user.js`);
    const { code, fromCache } = await fetchWithDiskCache(
      spec.url,
      cachePath,
      options,
    );
    return {
      spec,
      source: 'url',
      code,
      version: parseUserscriptVersion(code),
      url: spec.url,
      cachePath,
      fromCache,
    };
  }

  if ('version' in spec) {
    const requestedVersion = spec.version.trim();
    if (!requestedVersion) {
      throw new Error('IITC version spec must be a non-empty string.');
    }

    // 1. Check current `release` first (from cache or network if online)
    try {
      const latest = await resolveIitcBuild('release', options);
      if (matchesRequestedVersion(latest.version, requestedVersion)) {
        return {
          ...latest,
          spec,
          source: 'version',
        };
      }
    } catch (error: unknown) {
      // In offline mode, `release` might not be cached while an archived version is
      if (!options?.offline) {
        throw error;
      }
    }

    // 2. Check disk `version-index.json`
    const versionIndex = await readVersionIndex(cacheDir);
    const indexed = findMatchingIndexEntry(versionIndex, requestedVersion);
    if (indexed) {
      const archived = await resolveIitcBuild(
        { archive: indexed.archiveTimestamp },
        options,
      );
      return {
        ...archived,
        spec,
        source: 'version',
      };
    }

    if (options?.offline) {
      throw new Error(
        `Offline mode enabled and IITC version "${requestedVersion}" is not in cache (${path.join(cacheDir, 'version-index.json')})`,
      );
    }

    // 3. Scan release_archive entries newest-first and update `version-index.json`
    const archives = await listReleaseArchives(options);
    let indexDirty = false;

    for (const entry of archives) {
      const detected = await detectArchiveVersion(entry, options);
      if (detected) {
        versionIndex[detected] = {
          archiveTimestamp: entry.timestamp,
          version: detected,
        };
        indexDirty = true;

        if (matchesRequestedVersion(detected, requestedVersion)) {
          versionIndex[requestedVersion] = {
            archiveTimestamp: entry.timestamp,
            version: detected,
          };
          await writeVersionIndex(cacheDir, versionIndex);
          const archived = await resolveIitcBuild(
            { archive: entry.timestamp },
            options,
          );
          return {
            ...archived,
            spec,
            source: 'version',
          };
        }
      }
    }

    if (indexDirty) {
      await writeVersionIndex(cacheDir, versionIndex);
    }

    throw new Error(
      `IITC-CE version "${requestedVersion}" was not found in release or release_archive.`,
    );
  }

  const _exhaustive: never = spec;
  throw new Error(`Unsupported IITC build spec: ${String(_exhaustive)}`);
}

/**
 * Resolves and caches an official IITC-CE plugin script matching the specified build.
 * Automatically appends `.user.js` if omitted.
 */
export async function resolveOfficialPlugin(
  pluginFilename: string,
  buildSpec: IitcBuildSpec = 'release',
  options?: ReleaseResolverOptions,
): Promise<ResolvedOfficialPlugin> {
  const trimmed = pluginFilename.trim();
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(
      `Invalid official plugin filename "${pluginFilename}". Provide a basename such as "bookmarks" or "bookmarks.user.js".`,
    );
  }
  const filename = trimmed.endsWith('.user.js')
    ? trimmed
    : `${trimmed}.user.js`;
  const baseUrl = normalizeBaseUrl(options);
  const cacheDir = getDefaultCacheDir(options);

  if (buildSpec === 'release') {
    const url = `${baseUrl}/release/plugins/${filename}`;
    const cachePath = path.join(cacheDir, 'release', 'plugins', filename);
    const { code, fromCache } = await fetchWithDiskCache(
      url,
      cachePath,
      options,
    );
    return {
      filename,
      code,
      version: parseUserscriptVersion(code),
      url,
      cachePath,
      fromCache,
    };
  }

  if ('archive' in buildSpec) {
    if (!ARCHIVE_TIMESTAMP_RE.test(buildSpec.archive)) {
      throw new Error(
        `Invalid IITC archive timestamp "${buildSpec.archive}". Expected YYYY-MM-DD_HH-MM.`,
      );
    }
    const url = `${baseUrl}/release_archive/${buildSpec.archive}/plugins/${filename}`;
    const cachePath = path.join(
      cacheDir,
      'archives',
      buildSpec.archive,
      'plugins',
      filename,
    );
    const { code, fromCache } = await fetchWithDiskCache(
      url,
      cachePath,
      options,
    );
    return {
      filename,
      code,
      version: parseUserscriptVersion(code),
      url,
      cachePath,
      fromCache,
    };
  }

  if ('version' in buildSpec) {
    const resolved = await resolveIitcBuild(buildSpec, options);
    if (resolved.archiveTimestamp) {
      return resolveOfficialPlugin(
        filename,
        { archive: resolved.archiveTimestamp },
        options,
      );
    }
    return resolveOfficialPlugin(filename, 'release', options);
  }

  if ('url' in buildSpec) {
    const dirUrl = new URL('./', buildSpec.url).toString().replace(/\/+$/, '');
    const url = `${dirUrl}/plugins/${filename}`;
    const hash = createHash('sha256').update(url).digest('hex');
    const cachePath = path.join(cacheDir, 'urls', 'plugins', `${hash}.user.js`);
    const { code, fromCache } = await fetchWithDiskCache(
      url,
      cachePath,
      options,
    );
    return {
      filename,
      code,
      version: parseUserscriptVersion(code),
      url,
      cachePath,
      fromCache,
    };
  }

  if ('file' in buildSpec) {
    const pluginPath = path.join(
      path.dirname(path.resolve(buildSpec.file)),
      'plugins',
      filename,
    );
    const code = await fs.readFile(pluginPath, 'utf8');
    return {
      filename,
      code,
      version: parseUserscriptVersion(code),
      url: `file://${pluginPath}`,
      cachePath: pluginPath,
      fromCache: true,
    };
  }

  const _exhaustive: never = buildSpec;
  throw new Error(`Unsupported IITC build spec: ${String(_exhaustive)}`);
}
