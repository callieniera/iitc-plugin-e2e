import type { Browser, BrowserContext, Page } from 'playwright';

// ---------------------------------------------------------------------------
// IITC-CE Release Resolution & Caching
// ---------------------------------------------------------------------------

export type IitcBuildSpec =
  | 'release'
  | { readonly archive: string }
  | { readonly version: string }
  | { readonly file: string }
  | { readonly url: string };

export interface IitcReleaseArchiveEntry {
  readonly timestamp: string;
  readonly url: string;
}

export interface ResolvedIitcBuild {
  readonly spec: IitcBuildSpec;
  readonly source: 'release' | 'archive' | 'version' | 'file' | 'url';
  readonly code: string;
  readonly version: string | null;
  readonly url: string | null;
  readonly cachePath: string | null;
  readonly fromCache: boolean;
  readonly archiveTimestamp?: string;
  readonly baseDirUrl?: string;
}

export interface ResolvedOfficialPlugin {
  readonly filename: string;
  readonly code: string;
  readonly version: string | null;
  readonly url: string;
  readonly cachePath: string;
  readonly fromCache: boolean;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface ReleaseResolverOptions {
  readonly cacheDir?: string;
  readonly baseUrl?: string;
  readonly fetch?: FetchLike;
  readonly userAgent?: string;
  readonly offline?: boolean;
}

// ---------------------------------------------------------------------------
// Intel Entities, Fixtures & Mock Backend
// ---------------------------------------------------------------------------

export type Faction = 'ENLIGHTENED' | 'RESISTANCE' | 'NEUTRAL' | 'MACHINA';

export type TeamCode = 'E' | 'R' | 'N' | 'M';

export interface PlayerInfo {
  readonly nickname: string;
  readonly team: Faction;
  readonly ap: string;
  readonly energy: number;
  readonly available_invites: number;
  readonly verified_level: number;
  readonly min_ap_for_current_level?: number;
  readonly min_ap_for_next_level?: number;
}

export interface ResonatorFixture {
  readonly owner: string;
  readonly level: number;
  readonly energy: number;
}

export interface PortalModFixture {
  readonly owner: string;
  readonly name: string;
  readonly rarity: string;
  readonly stats: Readonly<Record<string, string>>;
}

export interface PortalHistoryFixture {
  readonly visited?: boolean;
  readonly captured?: boolean;
  readonly scoutControlled?: boolean;
}

export interface PortalArtifactBriefFixture {
  readonly fragment?: ReadonlyArray<readonly [string, ...unknown[]]>;
  readonly target?: ReadonlyArray<readonly [string, ...unknown[]]>;
}

export interface PortalArtifactDetailFixture {
  readonly type: string;
  readonly displayName: string;
  readonly fragments: readonly number[];
}

export interface PortalFixture {
  readonly guid: string;
  readonly title: string;
  readonly lat: number;
  readonly lng: number;
  readonly team?: Faction;
  readonly level?: number;
  readonly health?: number;
  readonly resCount?: number;
  readonly image?: string;
  readonly ornaments?: readonly string[];
  readonly mission?: boolean;
  readonly mission50plus?: boolean;
  readonly artifactBrief?: PortalArtifactBriefFixture | null;
  readonly timestamp?: number;
  readonly owner?: string;
  readonly mods?: ReadonlyArray<PortalModFixture | null>;
  readonly resonators?: ReadonlyArray<ResonatorFixture | null>;
  readonly artifactDetail?: PortalArtifactDetailFixture | null;
  readonly history?: PortalHistoryFixture | number;
}

export interface LinkEndpointFixture {
  readonly guid: string;
  readonly lat: number;
  readonly lng: number;
}

export interface LinkFixture {
  readonly guid: string;
  readonly team?: Faction;
  readonly timestamp?: number;
  readonly origin: LinkEndpointFixture;
  readonly destination: LinkEndpointFixture;
}

export interface FieldVertexFixture {
  readonly guid: string;
  readonly lat: number;
  readonly lng: number;
}

export interface FieldFixture {
  readonly guid: string;
  readonly team?: Faction;
  readonly timestamp?: number;
  readonly vertices: readonly [
    FieldVertexFixture,
    FieldVertexFixture,
    FieldVertexFixture,
  ];
}

export type PlextChannel = 'all' | 'faction' | 'alerts';

export type PlextType =
  | 'PLAYER_GENERATED'
  | 'SYSTEM_BROADCAST'
  | 'SYSTEM_NARROWCAST';

export type PlextMarkupEntry =
  | readonly ['TEXT', { readonly plain: string; readonly team?: Faction }]
  | readonly ['SENDER', { readonly plain: string; readonly team?: Faction }]
  | readonly ['PLAYER', { readonly plain: string; readonly team: Faction }]
  | readonly ['AT_PLAYER', { readonly plain: string; readonly team?: Faction }]
  | readonly ['FACTION', { readonly plain?: string; readonly team: Faction }]
  | readonly [
      'PORTAL',
      {
        readonly plain: string;
        readonly name: string;
        readonly address: string;
        readonly latE6: number;
        readonly lngE6: number;
        readonly team?: Faction;
      },
    ]
  | readonly ['SECURE', { readonly plain: string }];

export interface PlextFixture {
  readonly guid: string;
  readonly timestamp?: number;
  readonly text: string;
  readonly team?: Faction;
  readonly categories?: number;
  readonly channel?: PlextChannel;
  readonly plextType?: PlextType;
  readonly sender?: string;
  readonly markup?: readonly PlextMarkupEntry[];
}

export interface GameScore {
  readonly enlightened: number;
  readonly resistance: number;
}

export interface RegionScoreTopAgent {
  readonly nick: string;
  readonly team: Faction;
}

export interface RegionScoreDetails {
  readonly regionName: string;
  readonly gameScore: readonly [string, string];
  readonly scoreHistory: ReadonlyArray<readonly [string, string, string]>;
  readonly topAgents: readonly RegionScoreTopAgent[];
}

export interface RedeemRewardItemAward {
  readonly count: number;
  readonly level?: number;
}

export interface RedeemRewardInventoryGroup {
  readonly name: string;
  readonly awards: readonly RedeemRewardItemAward[];
}

export interface RedeemRewardResponse {
  readonly error?: string;
  readonly rewards?: {
    readonly xm?: number;
    readonly ap?: number;
    readonly other?: readonly string[];
    readonly inventory?: readonly RedeemRewardInventoryGroup[];
  };
  readonly playerData?: PlayerInfo;
}

export interface IntelHtmlShellOptions {
  readonly player?: Partial<PlayerInfo>;
  readonly currentVersion?: string;
  readonly zoomToLevel?: readonly number[];
  readonly tilesPerEdge?: readonly number[];
  readonly title?: string;
}

export interface IntelMockOptions {
  readonly player?: Partial<PlayerInfo>;
  readonly portals?: readonly PortalFixture[];
  readonly links?: readonly LinkFixture[];
  readonly fields?: readonly FieldFixture[];
  readonly plexts?: readonly PlextFixture[];
  readonly gameScore?: GameScore;
  readonly regionScore?: Partial<RegionScoreDetails>;
  readonly redeemResponse?: RedeemRewardResponse;
  readonly hasActiveSubscription?: boolean;
  readonly currentVersion?: string;
  readonly zoomToLevel?: readonly number[];
  readonly tilesPerEdge?: readonly number[];
}

export interface IntelApiRequestLog {
  readonly pathname: string;
  readonly endpoint: string;
  readonly body: unknown;
  readonly timestamp: number;
}

export interface IntelApiResponse {
  readonly status: number;
  readonly body: unknown;
}

export type IntelRouteOverride = (
  body: unknown,
  request: IntelApiRequestLog,
) => IntelApiResponse | unknown | Promise<IntelApiResponse | unknown>;

export interface IntelMockController {
  addPortal(portal: PortalFixture): void;
  addLink(link: LinkFixture): void;
  addField(field: FieldFixture): void;
  addPlext(plext: PlextFixture): void;
  setGameScore(score: GameScore): void;
  setHasActiveSubscription(active: boolean): void;
  setPlayer(player: Partial<PlayerInfo>): void;
  getPlayer(): PlayerInfo;
  getHtmlShell(options?: IntelHtmlShellOptions): string;
  overrideRoute(endpoint: string, handler: IntelRouteOverride): void;
  clearOverrides(): void;
  getRequests(): readonly IntelApiRequestLog[];
  clearRequests(): void;
  handleApiRequest(pathname: string, body: unknown): Promise<IntelApiResponse>;
}

// ---------------------------------------------------------------------------
// Playwright Harness Contract
// ---------------------------------------------------------------------------

export type ViewportMode = 'desktop' | 'smartphone';

export type PluginTiming = 'before-boot' | 'after-boot';

export type PluginInput =
  | {
      readonly file: string;
      readonly name?: string;
      readonly timing?: PluginTiming;
    }
  | {
      readonly code: string;
      readonly name?: string;
      readonly timing?: PluginTiming;
    }
  | {
      readonly setup: () => void;
      readonly name?: string;
      readonly timing?: PluginTiming;
    };

export interface BrowserDevicePreset {
  readonly mode: ViewportMode;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly userAgent: string;
  readonly deviceScaleFactor: number;
  readonly hasTouch: boolean;
  readonly isMobile: boolean;
}

export interface ConsoleMessageEntry {
  readonly type: string;
  readonly text: string;
  readonly timestamp: number;
}

export type DeprecationSource = 'plugin' | 'iitc' | 'unknown';

export interface DeprecationWarning {
  readonly message: string;
  readonly stack: string;
  readonly source: DeprecationSource;
  readonly pluginName?: string;
  readonly timestamp: number;
}

export interface DeprecationWarningFilter {
  readonly source?: DeprecationSource | 'all';
}

export type ConsoleSource = DeprecationSource;

export interface ConsoleErrorEntry {
  readonly message: string;
  readonly stack?: string;
  readonly source: ConsoleSource;
  readonly pluginName?: string;
  readonly location?: string;
  readonly timestamp: number;
}

export interface ConsoleErrorFilter {
  readonly source?: ConsoleSource | 'all';
}

export interface IitcLaunchOptions {
  readonly iitc?: IitcBuildSpec;
  readonly officialPlugins?: readonly string[];
  readonly plugins?: readonly PluginInput[];
  readonly mode?: ViewportMode;
  readonly viewport?: ViewportMode;
  readonly customViewport?: { readonly width: number; readonly height: number };
  readonly vpParam?: 'm' | 'f';
  readonly androidStub?: boolean | Readonly<Record<string, unknown>>;
  readonly initialLocation?: {
    readonly lat: number;
    readonly lng: number;
    readonly zoom: number;
  };
  readonly intelMock?: IntelMockOptions | IntelMockController;
  readonly releaseOptions?: ReleaseResolverOptions;
  readonly gmInitialValues?: Readonly<Record<string, unknown>>;
  readonly headless?: boolean;
  readonly executablePath?: string;
  readonly browser?: Browser;
  readonly blockExternalTiles?: boolean;
  readonly blockExternalRequests?: boolean;
  readonly autoWait?: boolean;
  readonly bootTimeoutMs?: number;
}

export interface IitcHarness {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly intel: IntelMockController;
  readonly intelMock: IntelMockController;
  readonly mode: ViewportMode;
  readonly viewport: ViewportMode;
  readonly iitcBuild: ResolvedIitcBuild;
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly Error[];
  waitForIitcReady(timeoutMs?: number): Promise<void>;
  waitForBoot(timeoutMs?: number): Promise<void>;
  waitForHook<T = unknown>(hookName: string, timeoutMs?: number): Promise<T>;
  waitForMapRefresh(timeoutMs?: number): Promise<void>;
  isSmartphone(): Promise<boolean>;
  selectPortal(guid: string, timeoutMs?: number): Promise<void>;
  setMapView(lat: number, lng: number, zoom?: number): Promise<void>;
  setView(lat: number, lng: number, zoom?: number): Promise<void>;
  loadPlugin(plugin: PluginInput): Promise<void>;
  injectPlugin(plugin: PluginInput): Promise<void>;
  getConsoleMessages(): readonly ConsoleMessageEntry[];
  getConsoleErrors(filter?: ConsoleErrorFilter): readonly ConsoleErrorEntry[];
  getPageErrors(): readonly Error[];
  getDeprecationWarnings(
    filter?: DeprecationWarningFilter,
  ): readonly DeprecationWarning[];
  close(): Promise<void>;
}
