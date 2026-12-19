import {
  DEFAULT_TILES_PER_EDGE,
  DEFAULT_ZOOM_TO_LEVEL,
  encodeFieldEntity,
  encodeLinkEntity,
  encodePlext,
  encodePortalDetails,
  encodePortalEntity,
  encodePortalSummary,
  getMapZoomTileParams,
  latToTile,
  lngToTile,
  parseTileKey,
  tileKeyToBounds,
} from './fixtures.js';
import type { EncodedGameEntity, ParsedTileKey, TileBounds } from './fixtures.js';
import type {
  FieldFixture,
  GameScore,
  IntelApiRequestLog,
  IntelApiResponse,
  IntelHtmlShellOptions,
  IntelMockController,
  IntelMockOptions,
  IntelRouteOverride,
  LinkFixture,
  PlayerInfo,
  PlextFixture,
  PortalFixture,
  RedeemRewardResponse,
  RegionScoreDetails,
} from './types.js';

export const DEFAULT_CURRENT_VERSION =
  '0123456789abcdef0123456789abcdef01234567';

export const DEFAULT_PLAYER: PlayerInfo = {
  nickname: 'TestAgent',
  team: 'ENLIGHTENED',
  ap: '1200000',
  energy: 10000,
  available_invites: 0,
  verified_level: 8,
  min_ap_for_current_level: 1200000,
  min_ap_for_next_level: 2400000,
};

export const DEFAULT_GAME_SCORE: GameScore = {
  enlightened: 520_000_000,
  resistance: 480_000_000,
};

export const DEFAULT_REGION_SCORE: RegionScoreDetails = {
  regionName: 'AS16-SIERRA-01',
  gameScore: ['125000', '118000'],
  scoreHistory: [
    ['1', '120000', '115000'],
    ['2', '130000', '121000'],
  ],
  topAgents: [
    { nick: 'TestAgent', team: 'ENLIGHTENED' },
    { nick: 'BlueAgent', team: 'RESISTANCE' },
  ],
};

export const DEFAULT_REDEEM_RESPONSE: RedeemRewardResponse = {
  rewards: {
    xm: 500,
    ap: 1000,
    other: [],
    inventory: [
      {
        name: 'Resonator',
        awards: [{ count: 8, level: 8 }],
      },
    ],
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeInlineScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeEndpoint(pathname: string): string {
  return pathname.replace(/^\/+/, '').replace(/^r\//, '');
}

/**
 * Generates minimal valid Ingress Intel HTML that satisfies IITC-CE's
 * `total-conversion-build.js` and `extractFromStock()` checks.
 */
export function createIntelHtmlShell(options?: IntelHtmlShellOptions): string {
  const player: PlayerInfo = {
    ...DEFAULT_PLAYER,
    ...options?.player,
  };
  const currentVersion = options?.currentVersion ?? DEFAULT_CURRENT_VERSION;
  if (!/^[a-f0-9]{40}$/.test(currentVersion)) {
    throw new Error(
      `Invalid currentVersion "${currentVersion}": expected 40 lowercase hex characters.`,
    );
  }
  const zoomToLevel = options?.zoomToLevel ?? DEFAULT_ZOOM_TO_LEVEL;
  const tilesPerEdge = options?.tilesPerEdge ?? DEFAULT_TILES_PER_EDGE;
  const title = options?.title ?? 'Ingress Intel Map';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <div id="map_canvas"></div>
  <script>
    window.PLAYER = ${escapeInlineScriptJson(player)};
    window.aa = function() {};
    window.aa.prototype.bb = function(a) { var h = "X-CSRFToken"; a.v="${currentVersion}"; return h; };
    window.zl = ${escapeInlineScriptJson(zoomToLevel)};
    window.te = ${escapeInlineScriptJson(tilesPerEdge)};
  </script>
</body>
</html>
`;
}

function pointMatchesTile(
  lat: number,
  lng: number,
  tile: ParsedTileKey,
  tilesPerEdgeArr: readonly number[],
): boolean {
  const params = getMapZoomTileParams(
    tile.zoom,
    DEFAULT_ZOOM_TO_LEVEL,
    tilesPerEdgeArr,
  );
  const rawX = lngToTile(lng, params.tilesPerEdge);
  const wrappedX =
    ((rawX % params.tilesPerEdge) + params.tilesPerEdge) % params.tilesPerEdge;
  const clampedY = Math.max(
    0,
    Math.min(params.tilesPerEdge - 1, latToTile(lat, params.tilesPerEdge)),
  );
  return wrappedX === tile.x && clampedY === tile.y;
}

function lngSpanIntersectsBounds(
  lngs: readonly number[],
  west: number,
  east: number,
): boolean {
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  if (maxLng - minLng <= 180) {
    return maxLng >= west && minLng <= east;
  }
  const positiveLngs = lngs.filter((lng) => lng >= 0);
  const negativeLngs = lngs.filter((lng) => lng < 0);
  const eastHalfMatches =
    positiveLngs.length > 0 &&
    east >= Math.min(...positiveLngs) &&
    west <= 180;
  const westHalfMatches =
    negativeLngs.length > 0 &&
    west <= Math.max(...negativeLngs) &&
    east >= -180;
  return eastHalfMatches || westHalfMatches;
}

function bboxIntersectsTile(
  minLat: number,
  maxLat: number,
  lngs: readonly number[],
  bounds: TileBounds,
): boolean {
  return (
    maxLat >= bounds.south &&
    minLat <= bounds.north &&
    lngSpanIntersectsBounds(lngs, bounds.west, bounds.east)
  );
}

function linkMatchesTile(
  link: LinkFixture,
  tile: ParsedTileKey,
  bounds: TileBounds,
  tilesPerEdgeArr: readonly number[],
): boolean {
  if (
    pointMatchesTile(link.origin.lat, link.origin.lng, tile, tilesPerEdgeArr) ||
    pointMatchesTile(
      link.destination.lat,
      link.destination.lng,
      tile,
      tilesPerEdgeArr,
    )
  ) {
    return true;
  }
  const minLat = Math.min(link.origin.lat, link.destination.lat);
  const maxLat = Math.max(link.origin.lat, link.destination.lat);
  return bboxIntersectsTile(
    minLat,
    maxLat,
    [link.origin.lng, link.destination.lng],
    bounds,
  );
}

function fieldMatchesTile(
  field: FieldFixture,
  tile: ParsedTileKey,
  bounds: TileBounds,
  tilesPerEdgeArr: readonly number[],
): boolean {
  for (const vertex of field.vertices) {
    if (pointMatchesTile(vertex.lat, vertex.lng, tile, tilesPerEdgeArr)) {
      return true;
    }
  }
  const lats = field.vertices.map((v) => v.lat);
  const lngs = field.vertices.map((v) => v.lng);
  return bboxIntersectsTile(
    Math.min(...lats),
    Math.max(...lats),
    lngs,
    bounds,
  );
}

function plextMatchesTab(categories: number, tab: string | undefined): boolean {
  if (!tab) {
    return true;
  }
  if (tab === 'all') {
    return (categories & 1) === 1;
  }
  if (tab === 'faction') {
    return (categories & 2) === 2;
  }
  if (tab === 'alerts') {
    return (categories & 4) === 4;
  }
  return true;
}

/**
 * Creates a stateful mocked Ingress Intel backend supporting `/r/*` RPC endpoints,
 * fixture mutations, route overrides, and request recording.
 */
export function createIntelMock(
  options?: IntelMockOptions,
): IntelMockController {
  const portals = new Map<string, PortalFixture>();
  const links = new Map<string, LinkFixture>();
  const fields = new Map<string, FieldFixture>();
  const plexts = new Map<string, PlextFixture>();
  const overrides = new Map<string, IntelRouteOverride>();
  const requests: IntelApiRequestLog[] = [];

  let player: PlayerInfo = {
    ...DEFAULT_PLAYER,
    ...options?.player,
  };
  let gameScore: GameScore = options?.gameScore ?? { ...DEFAULT_GAME_SCORE };
  let hasActiveSubscription = options?.hasActiveSubscription ?? false;
  const regionScore: RegionScoreDetails = {
    ...DEFAULT_REGION_SCORE,
    ...options?.regionScore,
  };
  const redeemResponse: RedeemRewardResponse =
    options?.redeemResponse ?? DEFAULT_REDEEM_RESPONSE;
  const currentVersion = options?.currentVersion ?? DEFAULT_CURRENT_VERSION;
  const zoomToLevel = options?.zoomToLevel ?? DEFAULT_ZOOM_TO_LEVEL;
  const tilesPerEdge = options?.tilesPerEdge ?? DEFAULT_TILES_PER_EDGE;

  for (const portal of options?.portals ?? []) {
    portals.set(portal.guid, portal);
  }
  for (const link of options?.links ?? []) {
    links.set(link.guid, link);
  }
  for (const field of options?.fields ?? []) {
    fields.set(field.guid, field);
  }
  for (const plext of options?.plexts ?? []) {
    plexts.set(plext.guid, plext);
  }

  function handleGetEntities(body: unknown): IntelApiResponse {
    const tileKeys: string[] = [];
    if (isRecord(body) && Array.isArray(body.tileKeys)) {
      for (const item of body.tileKeys) {
        if (typeof item === 'string') {
          tileKeys.push(item);
        }
      }
    }

    const map: Record<
      string,
      {
        readonly gameEntities: readonly EncodedGameEntity[];
        readonly deletedGameEntityGuids: readonly string[];
      }
    > = {};

    for (const tileKey of tileKeys) {
      const parsed = parseTileKey(tileKey);
      const gameEntities: EncodedGameEntity[] = [];

      if (parsed) {
        const bounds = tileKeyToBounds(parsed, tilesPerEdge);

        for (const field of fields.values()) {
          if (fieldMatchesTile(field, parsed, bounds, tilesPerEdge)) {
            gameEntities.push(encodeFieldEntity(field));
          }
        }

        for (const link of links.values()) {
          if (linkMatchesTile(link, parsed, bounds, tilesPerEdge)) {
            gameEntities.push(encodeLinkEntity(link));
          }
        }

        for (const portal of portals.values()) {
          const portalLevel =
            portal.level ?? ((portal.team ?? 'NEUTRAL') === 'NEUTRAL' ? 0 : 1);
          if (
            portalLevel >= parsed.minPortalLevel &&
            portalLevel <= parsed.maxPortalLevel &&
            pointMatchesTile(portal.lat, portal.lng, parsed, tilesPerEdge)
          ) {
            gameEntities.push(encodePortalEntity(portal));
          }
        }
      }

      map[tileKey] = {
        gameEntities,
        deletedGameEntityGuids: [],
      };
    }

    return {
      status: 200,
      body: { result: { map } },
    };
  }

  function handleGetPortalDetails(body: unknown): IntelApiResponse {
    const guid = isRecord(body) && typeof body.guid === 'string' ? body.guid : '';
    const portal = portals.get(guid);
    if (!portal) {
      return {
        status: 200,
        body: { error: `Portal not found: ${guid}` },
      };
    }
    return {
      status: 200,
      body: { result: encodePortalDetails(portal) },
    };
  }

  function handleGetPlexts(body: unknown): IntelApiResponse {
    const tab =
      isRecord(body) && typeof body.tab === 'string' ? body.tab : undefined;
    const minTimestampMs =
      isRecord(body) && typeof body.minTimestampMs === 'number'
        ? body.minTimestampMs
        : -1;
    const maxTimestampMs =
      isRecord(body) && typeof body.maxTimestampMs === 'number'
        ? body.maxTimestampMs
        : -1;
    const ascending =
      isRecord(body) && body.ascendingTimestampOrder === true;

    const encoded = Array.from(plexts.values())
      .map(encodePlext)
      .filter((entry) => {
        const ts = entry[1];
        const categories = entry[2].plext.categories;
        if (!plextMatchesTab(categories, tab)) {
          return false;
        }
        if (minTimestampMs > -1 && ts < minTimestampMs) {
          return false;
        }
        if (maxTimestampMs > -1 && ts > maxTimestampMs) {
          return false;
        }
        return true;
      });

    encoded.sort((a, b) => (ascending ? a[1] - b[1] : b[1] - a[1]));

    return {
      status: 200,
      body: { result: encoded },
    };
  }

  function handleGetGameScore(): IntelApiResponse {
    return {
      status: 200,
      body: {
        result: [String(gameScore.enlightened), String(gameScore.resistance)],
      },
    };
  }

  function handleGetRegionScoreDetails(): IntelApiResponse {
    return {
      status: 200,
      body: { result: regionScore },
    };
  }

  function handleRedeemReward(): IntelApiResponse {
    return {
      status: 200,
      body: redeemResponse,
    };
  }

  function handleGetArtifactPortals(): IntelApiResponse {
    // IITC's `window.artifact.processResult` iterates `for (var guid in portals)`
    const result: Record<string, ReturnType<typeof encodePortalSummary>> = {};
    for (const portal of portals.values()) {
      if (portal.artifactBrief != null) {
        result[portal.guid] = encodePortalSummary(portal);
      }
    }
    return {
      status: 200,
      body: { result },
    };
  }

  function handleGetHasActiveSubscription(): IntelApiResponse {
    return {
      status: 200,
      body: { result: hasActiveSubscription },
    };
  }

  return {
    addPortal(portal: PortalFixture): void {
      portals.set(portal.guid, portal);
    },

    addLink(link: LinkFixture): void {
      links.set(link.guid, link);
    },

    addField(field: FieldFixture): void {
      fields.set(field.guid, field);
    },

    addPlext(plext: PlextFixture): void {
      plexts.set(plext.guid, plext);
    },

    setGameScore(score: GameScore): void {
      gameScore = { ...score };
    },

    setHasActiveSubscription(active: boolean): void {
      hasActiveSubscription = active;
    },

    setPlayer(update: Partial<PlayerInfo>): void {
      player = { ...player, ...update };
    },

    getPlayer(): PlayerInfo {
      return { ...player };
    },

    getHtmlShell(shellOptions?: IntelHtmlShellOptions): string {
      return createIntelHtmlShell({
        currentVersion,
        zoomToLevel,
        tilesPerEdge,
        ...shellOptions,
        player: {
          ...player,
          ...shellOptions?.player,
        },
      });
    },

    overrideRoute(endpoint: string, handler: IntelRouteOverride): void {
      overrides.set(normalizeEndpoint(endpoint), handler);
    },

    clearOverrides(): void {
      overrides.clear();
    },

    getRequests(): readonly IntelApiRequestLog[] {
      return [...requests];
    },

    clearRequests(): void {
      requests.length = 0;
    },

    async handleApiRequest(
      pathname: string,
      body: unknown,
    ): Promise<IntelApiResponse> {
      const endpoint = normalizeEndpoint(pathname);
      const logEntry: IntelApiRequestLog = {
        pathname,
        endpoint,
        body,
        timestamp: Date.now(),
      };
      requests.push(logEntry);

      const override = overrides.get(endpoint);
      if (override) {
        const result = await override(body, logEntry);
        if (
          isRecord(result) &&
          typeof result.status === 'number' &&
          Number.isInteger(result.status) &&
          result.status >= 100 &&
          result.status <= 599 &&
          'body' in result &&
          Object.keys(result).length === 2
        ) {
          return { status: result.status, body: result.body };
        }
        return { status: 200, body: result };
      }

      switch (endpoint) {
        case 'getEntities':
          return handleGetEntities(body);
        case 'getPortalDetails':
          return handleGetPortalDetails(body);
        case 'getPlexts':
          return handleGetPlexts(body);
        case 'getGameScore':
          return handleGetGameScore();
        case 'getRegionScoreDetails':
          return handleGetRegionScoreDetails();
        case 'redeemReward':
          return handleRedeemReward();
        case 'getArtifactPortals':
          return handleGetArtifactPortals();
        case 'getHasActiveSubscription':
          return handleGetHasActiveSubscription();
        default:
          return {
            status: 404,
            body: { error: `Unknown Intel API endpoint: ${endpoint}` },
          };
      }
    },
  };
}
