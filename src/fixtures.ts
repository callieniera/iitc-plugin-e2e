import type {
  Faction,
  FieldFixture,
  LinkFixture,
  PlextChannel,
  PlextFixture,
  PlextMarkupEntry,
  PlextType,
  PortalFixture,
  PortalHistoryFixture,
  PortalModFixture,
  ResonatorFixture,
  TeamCode,
} from './types.js';

/**
 * Matches IITC-CE `core/code/map_tiles.js` (`DEFAULT_ZOOM_TO_LEVEL`, length 17).
 */
export const DEFAULT_ZOOM_TO_LEVEL: readonly number[] = [
  8, 8, 8, 8, 7, 7, 7, 6, 6, 5, 4, 4, 3, 2, 2, 1, 1,
];

/**
 * Matches IITC-CE `core/code/map_tiles.js` (`DEFAULT_ZOOM_TO_TILES_PER_EDGE`, length 16).
 */
export const DEFAULT_TILES_PER_EDGE: readonly number[] = [
  1, 1, 1, 40, 40, 80, 80, 320, 1000, 2000, 2000, 4000, 8000, 16000, 16000,
  32000,
];

const DEFAULT_ENTITY_TIMESTAMP = 1_700_000_000_000;

export interface ParsedTileKey {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
  readonly minPortalLevel: number;
  readonly maxPortalLevel: number;
  readonly maxHealth: number;
}

export interface TileBounds {
  readonly north: number;
  readonly south: number;
  readonly west: number;
  readonly east: number;
}

export interface TileZoomParams {
  readonly zoom: number;
  readonly level: number;
  readonly tilesPerEdge: number;
}

export type EncodedMod = readonly [
  string,
  string,
  string,
  Readonly<Record<string, string>>,
];

export type EncodedResonator = readonly [string, number, number];

export type EncodedArtifactBrief = readonly [
  ReadonlyArray<readonly [string, ...unknown[]]>,
  ReadonlyArray<readonly [string, ...unknown[]]>,
];

export type EncodedArtifactDetail = readonly [
  string,
  string,
  readonly number[],
];

export type EncodedPortalSummary = readonly [
  'p',
  TeamCode,
  number,
  number,
  number,
  number,
  number,
  string,
  string,
  readonly string[],
  boolean,
  boolean,
  EncodedArtifactBrief | null,
  number,
];

export type EncodedPortalDetails = readonly [
  'p',
  TeamCode,
  number,
  number,
  number,
  number,
  number,
  string,
  string,
  readonly string[],
  boolean,
  boolean,
  EncodedArtifactBrief | null,
  number,
  ReadonlyArray<EncodedMod | null>,
  ReadonlyArray<EncodedResonator | null>,
  string,
  EncodedArtifactDetail | null,
  number,
];

export type EncodedPortalEntity = readonly [
  string,
  number,
  EncodedPortalSummary,
];

export type EncodedLinkEntity = readonly [
  string,
  number,
  readonly ['e', TeamCode, string, number, number, string, number, number],
];

export type EncodedFieldEntity = readonly [
  string,
  number,
  readonly [
    'r',
    TeamCode,
    readonly [
      readonly [string, number, number],
      readonly [string, number, number],
      readonly [string, number, number],
    ],
  ],
];

export type EncodedGameEntity =
  | EncodedPortalEntity
  | EncodedLinkEntity
  | EncodedFieldEntity;

export type EncodedPlext = readonly [
  string,
  number,
  {
    readonly plext: {
      readonly text: string;
      readonly team: Faction;
      readonly categories: number;
      readonly plextType: PlextType;
      readonly markup: readonly PlextMarkupEntry[];
    };
  },
];

export function factionToTeamCode(faction: Faction): TeamCode {
  switch (faction) {
    case 'ENLIGHTENED':
      return 'E';
    case 'RESISTANCE':
      return 'R';
    case 'NEUTRAL':
      return 'N';
    case 'MACHINA':
      return 'M';
    default: {
      const _exhaustive: never = faction;
      return _exhaustive;
    }
  }
}

export function getMapZoomTileParams(
  zoom: number,
  zoomToLevel: readonly number[] = DEFAULT_ZOOM_TO_LEVEL,
  tilesPerEdgeArr: readonly number[] = DEFAULT_TILES_PER_EDGE,
): TileZoomParams {
  // Matches IITC `map_tiles.js` line 74: ZOOM_TO_LEVEL is sliced to length 15 so z>=15 defaults to level 0
  const effectiveLevels = zoomToLevel.slice(0, 15);
  const maxTilesPerEdge = tilesPerEdgeArr[tilesPerEdgeArr.length - 1] ?? 32000;
  return {
    zoom,
    level: effectiveLevels[zoom] ?? 0,
    tilesPerEdge: tilesPerEdgeArr[zoom] ?? maxTilesPerEdge,
  };
}

export function lngToTile(lng: number, tilesPerEdge: number): number {
  return Math.floor(((lng + 180) / 360) * tilesPerEdge);
}

export function latToTile(lat: number, tilesPerEdge: number): number {
  const latRad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
      tilesPerEdge,
  );
}

export function tileToLng(x: number, tilesPerEdge: number): number {
  return (x / tilesPerEdge) * 360 - 180;
}

export function tileToLat(y: number, tilesPerEdge: number): number {
  const n = Math.PI - (2 * Math.PI * y) / tilesPerEdge;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/**
 * Computes IITC's tile key `<zoom>_<x>_<y>_<minPortalLevel>_<maxPortalLevel>_<maxHealth>`
 * matching `IITC.map.tiles.pointToTileId` in `core/code/map_tiles.js`.
 */
export function latLngToTileKey(
  lat: number,
  lng: number,
  zoom: number,
  options?: {
    readonly zoomToLevel?: readonly number[];
    readonly tilesPerEdge?: readonly number[];
  },
): string {
  const params = getMapZoomTileParams(
    zoom,
    options?.zoomToLevel,
    options?.tilesPerEdge,
  );
  const rawX = lngToTile(lng, params.tilesPerEdge);
  const wrappedX =
    ((rawX % params.tilesPerEdge) + params.tilesPerEdge) % params.tilesPerEdge;
  const clampedY = Math.max(
    0,
    Math.min(params.tilesPerEdge - 1, latToTile(lat, params.tilesPerEdge)),
  );
  return `${params.zoom}_${wrappedX}_${clampedY}_${params.level}_8_100`;
}

export function parseTileKey(tileKey: string): ParsedTileKey | null {
  const parts = tileKey.split('_');
  if (parts.length !== 6) {
    return null;
  }
  const nums = parts.map((part) => {
    if (!/^-?\d+$/.test(part)) {
      return Number.NaN;
    }
    return Number.parseInt(part, 10);
  });
  const [zoom, x, y, minPortalLevel, maxPortalLevel, maxHealth] = nums;
  if (
    zoom === undefined ||
    x === undefined ||
    y === undefined ||
    minPortalLevel === undefined ||
    maxPortalLevel === undefined ||
    maxHealth === undefined ||
    nums.some((n) => Number.isNaN(n))
  ) {
    return null;
  }
  return { zoom, x, y, minPortalLevel, maxPortalLevel, maxHealth };
}

export function tileKeyToBounds(
  parsed: ParsedTileKey,
  tilesPerEdgeArr: readonly number[] = DEFAULT_TILES_PER_EDGE,
): TileBounds {
  const maxTilesPerEdge = tilesPerEdgeArr[tilesPerEdgeArr.length - 1] ?? 32000;
  const tilesPerEdge = tilesPerEdgeArr[parsed.zoom] ?? maxTilesPerEdge;
  return {
    north: tileToLat(parsed.y, tilesPerEdge),
    south: tileToLat(parsed.y + 1, tilesPerEdge),
    west: tileToLng(parsed.x, tilesPerEdge),
    east: tileToLng(parsed.x + 1, tilesPerEdge),
  };
}

function encodeMod(mod: PortalModFixture | null): EncodedMod | null {
  if (!mod) {
    return null;
  }
  return [mod.owner, mod.name, mod.rarity, { ...mod.stats }];
}

function encodeResonator(res: ResonatorFixture | null): EncodedResonator | null {
  if (!res) {
    return null;
  }
  return [res.owner, res.level, res.energy];
}

function encodeHistoryBitmask(
  history: PortalHistoryFixture | number | undefined,
): number {
  if (typeof history === 'number') {
    return history;
  }
  if (!history) {
    return 0;
  }
  let bits = 0;
  if (history.visited) bits |= 1;
  if (history.captured) bits |= 2;
  if (history.scoutControlled) bits |= 4;
  return bits;
}

/**
 * Encodes a `PortalFixture` into the 14-element summary array expected by
 * `IITC.portal.decode(arr, 'summary')` in `core/code/portal_decode.js`.
 */
export function encodePortalSummary(
  portal: PortalFixture,
): EncodedPortalSummary {
  const team: Faction = portal.team ?? 'NEUTRAL';
  const isNeutral = team === 'NEUTRAL';
  const defaultLevel = isNeutral ? 0 : 1;
  const defaultHealth = isNeutral ? 0 : 100;
  const defaultResCount = isNeutral
    ? 0
    : portal.resonators
      ? portal.resonators.filter((r) => r !== null).length
      : 8;

  const artifactBrief: EncodedArtifactBrief | null = portal.artifactBrief
    ? [
        [...(portal.artifactBrief.fragment ?? [])],
        [...(portal.artifactBrief.target ?? [])],
      ]
    : null;

  return [
    'p',
    factionToTeamCode(team),
    Math.round(portal.lat * 1e6),
    Math.round(portal.lng * 1e6),
    portal.level ?? defaultLevel,
    portal.health ?? defaultHealth,
    portal.resCount ?? defaultResCount,
    portal.image ?? '',
    portal.title,
    [...(portal.ornaments ?? [])],
    portal.mission ?? false,
    portal.mission50plus ?? false,
    artifactBrief,
    portal.timestamp ?? DEFAULT_ENTITY_TIMESTAMP,
  ];
}

/**
 * Encodes a `PortalFixture` into the 19-element extended details array expected by
 * `IITC.portal.decode(arr, 'detailed')` in `core/code/portal_decode.js`.
 */
export function encodePortalDetails(
  portal: PortalFixture,
): EncodedPortalDetails {
  const summary = encodePortalSummary(portal);
  const rawMods = portal.mods ?? [];
  const mods: Array<EncodedMod | null> = [0, 1, 2, 3].map((i) =>
    encodeMod(rawMods[i] ?? null),
  );

  const resonators: Array<EncodedResonator | null> = portal.resonators
    ? portal.resonators.map((r) => encodeResonator(r))
    : [];

  const artifactDetail: EncodedArtifactDetail | null = portal.artifactDetail
    ? [
        portal.artifactDetail.type,
        portal.artifactDetail.displayName,
        [...portal.artifactDetail.fragments],
      ]
    : null;

  const historyBits = encodeHistoryBitmask(portal.history);

  return [
    ...summary,
    mods,
    resonators,
    portal.owner ?? '',
    artifactDetail,
    historyBits,
  ];
}

/**
 * Encodes a portal into the 3-tuple `[guid, timestamp, summaryArray]` returned inside `getEntities`.
 */
export function encodePortalEntity(portal: PortalFixture): EncodedPortalEntity {
  const summary = encodePortalSummary(portal);
  return [portal.guid, summary[13], summary];
}

/**
 * Encodes a `LinkFixture` into the 3-tuple expected by `IITC.map.Renderer.prototype.createLinkEntity`.
 */
export function encodeLinkEntity(link: LinkFixture): EncodedLinkEntity {
  const team = factionToTeamCode(link.team ?? 'ENLIGHTENED');
  return [
    link.guid,
    link.timestamp ?? DEFAULT_ENTITY_TIMESTAMP,
    [
      'e',
      team,
      link.origin.guid,
      Math.round(link.origin.lat * 1e6),
      Math.round(link.origin.lng * 1e6),
      link.destination.guid,
      Math.round(link.destination.lat * 1e6),
      Math.round(link.destination.lng * 1e6),
    ],
  ];
}

/**
 * Encodes a `FieldFixture` into the 3-tuple expected by `IITC.map.Renderer.prototype.createFieldEntity`.
 */
export function encodeFieldEntity(field: FieldFixture): EncodedFieldEntity {
  const team = factionToTeamCode(field.team ?? 'ENLIGHTENED');
  const [v0, v1, v2] = field.vertices;
  return [
    field.guid,
    field.timestamp ?? DEFAULT_ENTITY_TIMESTAMP,
    [
      'r',
      team,
      [
        [v0.guid, Math.round(v0.lat * 1e6), Math.round(v0.lng * 1e6)],
        [v1.guid, Math.round(v1.lat * 1e6), Math.round(v1.lng * 1e6)],
        [v2.guid, Math.round(v2.lat * 1e6), Math.round(v2.lng * 1e6)],
      ],
    ],
  ];
}

function channelToCategories(channel: PlextChannel): number {
  switch (channel) {
    case 'all':
      return 1;
    case 'faction':
      return 2;
    case 'alerts':
      return 4;
    default: {
      const _exhaustive: never = channel;
      return _exhaustive;
    }
  }
}

/**
 * Encodes a `PlextFixture` into the 3-tuple expected by `IITC.comm.parseMsgData` in `core/code/comm.js`.
 */
export function encodePlext(plext: PlextFixture): EncodedPlext {
  const team: Faction = plext.team ?? 'ENLIGHTENED';
  const categories =
    plext.categories ?? channelToCategories(plext.channel ?? 'all');
  const plextType: PlextType =
    plext.plextType ??
    (plext.sender ? 'PLAYER_GENERATED' : 'SYSTEM_BROADCAST');

  const markup: readonly PlextMarkupEntry[] = plext.markup
    ? [...plext.markup]
    : plext.sender
      ? [
          ['SENDER', { plain: `${plext.sender}: `, team }],
          ['TEXT', { plain: plext.text }],
        ]
      : [['TEXT', { plain: plext.text }]];

  return [
    plext.guid,
    plext.timestamp ?? DEFAULT_ENTITY_TIMESTAMP,
    {
      plext: {
        text: plext.text,
        team,
        categories,
        plextType,
        markup,
      },
    },
  ];
}
