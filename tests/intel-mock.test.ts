import { describe, expect, test } from 'bun:test';
import * as vm from 'node:vm';
import {
  DEFAULT_TILES_PER_EDGE,
  DEFAULT_ZOOM_TO_LEVEL,
  encodeFieldEntity,
  encodeLinkEntity,
  encodePlext,
  encodePortalDetails,
  encodePortalSummary,
  latLngToTileKey,
  parseTileKey,
} from '../src/fixtures.js';
import {
  createIntelHtmlShell,
  createIntelMock,
  DEFAULT_CURRENT_VERSION,
} from '../src/intel-mock.js';
import type {
  FieldFixture,
  LinkFixture,
  PlextFixture,
  PortalFixture,
} from '../src/types.js';

describe('fixtures', () => {
  test('latLngToTileKey and parseTileKey match IITC map_tiles.js formulas', () => {
    // Hong Kong (22.3193, 114.1694) at zoom 15 -> level 0 (sliced at 15), tilesPerEdge 32000
    const key15 = latLngToTileKey(22.3193, 114.1694, 15);
    const parsed15 = parseTileKey(key15);
    expect(parsed15).not.toBeNull();
    expect(parsed15?.zoom).toBe(15);
    expect(parsed15?.minPortalLevel).toBe(0);
    expect(parsed15?.maxPortalLevel).toBe(8);
    expect(parsed15?.maxHealth).toBe(100);
    expect(parsed15?.x).toBe(
      Math.floor(((114.1694 + 180) / 360) * 32000),
    );

    // Zoom 12 -> DEFAULT_ZOOM_TO_LEVEL[12] = 3, tilesPerEdge = 8000
    const key12 = latLngToTileKey(0, 0, 12);
    expect(key12).toBe('12_4000_4000_3_8_100');
    expect(parseTileKey(key12)).toEqual({
      zoom: 12,
      x: 4000,
      y: 4000,
      minPortalLevel: 3,
      maxPortalLevel: 8,
      maxHealth: 100,
    });

    // Antimeridian wrapping: lng = 181 wraps to same x as -179
    expect(latLngToTileKey(10, 181, 10)).toBe(latLngToTileKey(10, -179, 10));

    // Invalid tile keys return null
    expect(parseTileKey('not-a-tile-key')).toBeNull();
    expect(parseTileKey('15_1_2_0_8_abc')).toBeNull();
  });

  test('encodePortalSummary and encodePortalDetails match IITC portal_decode.js wire lengths and positions', () => {
    const portal: PortalFixture = {
      guid: 'portal-1.16',
      title: 'Clock Tower',
      lat: 22.2936,
      lng: 114.1696,
      team: 'ENLIGHTENED',
      level: 7,
      health: 95,
      resCount: 8,
      image: 'https://lh3.googleusercontent.com/clock-tower',
      ornaments: ['peFRACK'],
      mission: true,
      mission50plus: false,
      owner: 'AgentGreen',
      mods: [
        {
          owner: 'AgentGreen',
          name: 'Portal Shield',
          rarity: 'VERY_RARE',
          stats: { MITIGATION: '60' },
        },
        null,
      ],
      resonators: [
        { owner: 'AgentGreen', level: 8, energy: 6000 },
        { owner: 'AgentTwo', level: 7, energy: 5000 },
      ],
      history: { visited: true, captured: true, scoutControlled: false },
      timestamp: 1_700_000_123_456,
    };

    const summary = encodePortalSummary(portal);
    expect(summary).toHaveLength(14);
    expect(summary[0]).toBe('p');
    expect(summary[1]).toBe('E');
    expect(summary[2]).toBe(22293600);
    expect(summary[3]).toBe(114169600);
    expect(summary[4]).toBe(7);
    expect(summary[5]).toBe(95);
    expect(summary[6]).toBe(8);
    expect(summary[7]).toBe('https://lh3.googleusercontent.com/clock-tower');
    expect(summary[8]).toBe('Clock Tower');
    expect(summary[9]).toEqual(['peFRACK']);
    expect(summary[10]).toBe(true);
    expect(summary[11]).toBe(false);
    expect(summary[12]).toBeNull();
    expect(summary[13]).toBe(1_700_000_123_456);

    const details = encodePortalDetails(portal);
    expect(details).toHaveLength(19);
    expect(details[14]).toEqual([
      ['AgentGreen', 'Portal Shield', 'VERY_RARE', { MITIGATION: '60' }],
      null,
      null,
      null,
    ]);
    expect(details[15]).toEqual([
      ['AgentGreen', 8, 6000],
      ['AgentTwo', 7, 5000],
    ]);
    expect(details[16]).toBe('AgentGreen');
    expect(details[17]).toBeNull();
    expect(details[18]).toBe(3); // visited (1) | captured (2)
  });

  test('encodeLinkEntity, encodeFieldEntity, and encodePlext match upstream IITC wire tuples', () => {
    const link: LinkFixture = {
      guid: 'link-1.9',
      team: 'RESISTANCE',
      timestamp: 1_700_000_000_001,
      origin: { guid: 'p1.16', lat: 22.3, lng: 114.17 },
      destination: { guid: 'p2.16', lat: 22.31, lng: 114.18 },
    };
    expect(encodeLinkEntity(link)).toEqual([
      'link-1.9',
      1_700_000_000_001,
      ['e', 'R', 'p1.16', 22300000, 114170000, 'p2.16', 22310000, 114180000],
    ]);

    const field: FieldFixture = {
      guid: 'field-1.b',
      team: 'MACHINA',
      timestamp: 1_700_000_000_002,
      vertices: [
        { guid: 'p1.16', lat: 22.3, lng: 114.17 },
        { guid: 'p2.16', lat: 22.31, lng: 114.18 },
        { guid: 'p3.16', lat: 22.305, lng: 114.19 },
      ],
    };
    expect(encodeFieldEntity(field)).toEqual([
      'field-1.b',
      1_700_000_000_002,
      [
        'r',
        'M',
        [
          ['p1.16', 22300000, 114170000],
          ['p2.16', 22310000, 114180000],
          ['p3.16', 22305000, 114190000],
        ],
      ],
    ]);

    const plext: PlextFixture = {
      guid: 'plext-1.d',
      timestamp: 1_700_000_000_003,
      text: 'Hello faction!',
      team: 'ENLIGHTENED',
      channel: 'faction',
      sender: 'AgentGreen',
    };
    expect(encodePlext(plext)).toEqual([
      'plext-1.d',
      1_700_000_000_003,
      {
        plext: {
          text: 'Hello faction!',
          team: 'ENLIGHTENED',
          categories: 2,
          plextType: 'PLAYER_GENERATED',
          markup: [
            ['SENDER', { plain: 'AgentGreen: ', team: 'ENLIGHTENED' }],
            ['TEXT', { plain: 'Hello faction!' }],
          ],
        },
      },
    ]);
  });
});

describe('intel-mock', () => {
  test('createIntelHtmlShell satisfies IITC extractFromStock() regex and array heuristics verbatim', () => {
    const html = createIntelHtmlShell({
      player: { nickname: 'MockAgent', team: 'RESISTANCE' },
    });

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<div id="map_canvas"></div>');

    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
    expect(scriptMatch?.[1]).toBeDefined();

    // Execute the inline script inside a fresh sandbox `window` and run IITC's exact extraction logic
    const sandboxWindow: Record<string, unknown> = {};
    sandboxWindow.window = sandboxWindow;
    vm.runInNewContext(scriptMatch?.[1] ?? '', sandboxWindow);

    const player = sandboxWindow.PLAYER as Record<string, unknown>;
    expect(player.nickname).toBe('MockAgent');
    expect(player.team).toBe('RESISTANCE');

    // Exact heuristics from `/tmp/iitc-ref/core/code/extract_niantic_parameters.js`
    const reVersion = /"X-CSRFToken".*[a-z].v="([a-f0-9]{40})";/;
    const minified = /^[a-zA-Z$][a-zA-Z$0-9]?$/;

    let extractedVersion: string | undefined;
    let extractedZoomToLevel: number[] | undefined;
    let extractedTilesPerEdge: number[] | undefined;

    for (const topLevel of Object.keys(sandboxWindow)) {
      if (!minified.test(topLevel)) continue;
      const topObject = sandboxWindow[topLevel];

      if (
        typeof topObject === 'function' &&
        typeof topObject.prototype === 'object' &&
        topObject.prototype !== null
      ) {
        const proto = topObject.prototype as Record<string, unknown>;
        for (const secLevel of Object.keys(proto)) {
          if (!minified.test(secLevel)) continue;
          const item = proto[secLevel];
          if (typeof item === 'function') {
            const match = reVersion.exec(item.toString());
            if (match?.[1]) {
              extractedVersion = match[1];
            }
          }
        }
      }

      if (Array.isArray(topObject) && topObject.length >= 12 && topObject.length <= 18) {
        const allInts = topObject.every(
          (v): v is number => typeof v === 'number' && Number.isInteger(v),
        );
        if (allInts) {
          const first = topObject[0];
          const last = topObject[topObject.length - 1];
          if (first === 8) {
            const decreasing = topObject.every(
              (v, i) => i === 0 || (topObject[i - 1] ?? v) >= v,
            );
            if (decreasing) {
              extractedZoomToLevel = topObject;
            }
          }
          if (last !== undefined && last >= 9000 && last <= 64000) {
            const increasing = topObject.every(
              (v, i) => i === 0 || (topObject[i - 1] ?? v) <= v,
            );
            if (increasing) {
              extractedTilesPerEdge = topObject;
            }
          }
        }
      }
    }

    expect(extractedVersion).toBe(DEFAULT_CURRENT_VERSION);
    expect(extractedZoomToLevel).toEqual([...DEFAULT_ZOOM_TO_LEVEL]);
    expect(extractedTilesPerEdge).toEqual([...DEFAULT_TILES_PER_EDGE]);
  });

  test('createIntelMock handles all /r/* endpoints, tile matching, filtering, overrides, and request logs', async () => {
    const portalA: PortalFixture = {
      guid: 'portal-a.16',
      title: 'Star Ferry Pier',
      lat: 22.2938,
      lng: 114.1688,
      team: 'ENLIGHTENED',
      level: 8,
      owner: 'TestAgent',
    };
    const portalB: PortalFixture = {
      guid: 'portal-b.16',
      title: 'Low Level Portal',
      lat: 22.2938,
      lng: 114.1688,
      team: 'NEUTRAL',
      level: 0,
    };
    const linkAB: LinkFixture = {
      guid: 'link-ab.9',
      team: 'ENLIGHTENED',
      origin: { guid: 'portal-a.16', lat: 22.2938, lng: 114.1688 },
      destination: { guid: 'portal-c.16', lat: 22.3, lng: 114.175 },
    };
    const fieldABC: FieldFixture = {
      guid: 'field-abc.b',
      team: 'ENLIGHTENED',
      vertices: [
        { guid: 'portal-a.16', lat: 22.2938, lng: 114.1688 },
        { guid: 'portal-c.16', lat: 22.3, lng: 114.175 },
        { guid: 'portal-d.16', lat: 22.295, lng: 114.18 },
      ],
    };

    const mock = createIntelMock({
      portals: [portalA],
      gameScore: { enlightened: 100, resistance: 200 },
    });
    mock.addPortal(portalB);
    mock.addLink(linkAB);
    mock.addField(fieldABC);
    mock.addPlext({
      guid: 'p-all',
      timestamp: 1000,
      text: 'Public msg',
      channel: 'all',
    });
    mock.addPlext({
      guid: 'p-fac',
      timestamp: 2000,
      text: 'Faction msg',
      channel: 'faction',
      sender: 'TestAgent',
    });
    mock.addPlext({
      guid: 'p-alert',
      timestamp: 3000,
      text: 'Portal under attack',
      channel: 'alerts',
    });

    // 1. /r/getEntities at zoom 15 (level 0+): includes both portals, link, and field in matching tile; empty in far tile
    const matchingTile = latLngToTileKey(22.2938, 114.1688, 15);
    const farTile = latLngToTileKey(51.5074, -0.1278, 15);
    const entitiesRes = await mock.handleApiRequest('/r/getEntities', {
      tileKeys: [matchingTile, farTile],
    });
    expect(entitiesRes.status).toBe(200);
    const entitiesMap = (
      entitiesRes.body as {
        result: { map: Record<string, { gameEntities: unknown[] }> };
      }
    ).result.map;
    expect(entitiesMap[matchingTile]?.gameEntities).toHaveLength(4);
    expect(entitiesMap[farTile]?.gameEntities).toHaveLength(0);

    // At zoom 12 (minPortalLevel = 3): portalB (level 0) is excluded, portalA (level 8) is included
    const zoom12Tile = latLngToTileKey(22.2938, 114.1688, 12);
    const entitiesZ12 = await mock.handleApiRequest('/r/getEntities', {
      tileKeys: [zoom12Tile],
    });
    const z12Entities = (
      entitiesZ12.body as {
        result: { map: Record<string, { gameEntities: Array<[string, number, unknown[]]> }> };
      }
    ).result.map[zoom12Tile]?.gameEntities ?? [];
    const portalGuidsZ12 = z12Entities
      .filter((e) => e[2][0] === 'p')
      .map((e) => e[0]);
    expect(portalGuidsZ12).toEqual(['portal-a.16']);

    // 2. /r/getPortalDetails
    const detailsRes = await mock.handleApiRequest('/r/getPortalDetails', {
      guid: 'portal-a.16',
    });
    expect(detailsRes.status).toBe(200);
    const detailsArr = (detailsRes.body as { result: unknown[] }).result;
    expect(detailsArr).toHaveLength(19);
    expect(detailsArr[8]).toBe('Star Ferry Pier');

    const missingDetails = await mock.handleApiRequest('/r/getPortalDetails', {
      guid: 'missing.16',
    });
    expect((missingDetails.body as { error: string }).error).toContain(
      'missing.16',
    );

    // 3. /r/getPlexts filtered by tab
    const factionPlexts = await mock.handleApiRequest('/r/getPlexts', {
      tab: 'faction',
      minTimestampMs: -1,
      maxTimestampMs: -1,
    });
    const factionList = (factionPlexts.body as { result: Array<[string, number, unknown]> })
      .result;
    expect(factionList.map((p) => p[0])).toEqual(['p-fac']);

    const alertPlexts = await mock.handleApiRequest('/r/getPlexts', {
      tab: 'alerts',
    });
    const alertList = (alertPlexts.body as { result: Array<[string, number, unknown]> })
      .result;
    expect(alertList.map((p) => p[0])).toEqual(['p-alert']);

    // 4. /r/getGameScore + setGameScore
    const score1 = await mock.handleApiRequest('/r/getGameScore', {});
    expect(score1.body).toEqual({ result: ['100', '200'] });
    mock.setGameScore({ enlightened: 999, resistance: 111 });
    const score2 = await mock.handleApiRequest('/r/getGameScore', {});
    expect(score2.body).toEqual({ result: ['999', '111'] });

    // 5. /r/getRegionScoreDetails
    const regionRes = await mock.handleApiRequest('/r/getRegionScoreDetails', {
      latE6: 22293800,
      lngE6: 114168800,
    });
    expect(regionRes.status).toBe(200);
    const regionResult = (
      regionRes.body as {
        result: { regionName: string; gameScore: string[]; scoreHistory: unknown[] };
      }
    ).result;
    expect(regionResult.regionName).toBeTruthy();
    expect(regionResult.gameScore).toHaveLength(2);
    expect(regionResult.scoreHistory.length).toBeGreaterThan(0);

    // 6. /r/redeemReward
    const redeemRes = await mock.handleApiRequest('/r/redeemReward', {
      passcode: 'TESTCODE',
    });
    expect(redeemRes.status).toBe(200);
    expect((redeemRes.body as { rewards: { xm: number } }).rewards.xm).toBe(500);

    // 7. Route override & clearOverrides
    mock.overrideRoute('/r/getGameScore', () => ({ error: 'RETRY' }));
    const overridden = await mock.handleApiRequest('/r/getGameScore', {});
    expect(overridden.body).toEqual({ error: 'RETRY' });

    mock.clearOverrides();
    const restored = await mock.handleApiRequest('/r/getGameScore', {});
    expect(restored.body).toEqual({ result: ['999', '111'] });

    // 8. Unknown endpoint returns 404
    const unknownRes = await mock.handleApiRequest('/r/doesNotExist', {});
    expect(unknownRes.status).toBe(404);

    // 9. setPlayer updates shell & getRequests/clearRequests work
    mock.setPlayer({ nickname: 'UpdatedAgent' });
    expect(mock.getPlayer().nickname).toBe('UpdatedAgent');
    expect(mock.getHtmlShell()).toContain('"nickname":"UpdatedAgent"');

    expect(mock.getRequests().length).toBeGreaterThanOrEqual(11);
    mock.clearRequests();
    expect(mock.getRequests()).toHaveLength(0);
  });

  test('createIntelMock provides default /r/getArtifactPortals handler populated from seeded portals and allows override', async () => {
    const mock = createIntelMock({
      portals: [
        {
          guid: 'regular.16',
          title: 'Regular Portal',
          lat: 22.3,
          lng: 114.17,
          team: 'ENLIGHTENED',
          level: 8,
        },
        {
          guid: 'shard.16',
          title: 'Shard Portal',
          lat: 22.31,
          lng: 114.18,
          team: 'RESISTANCE',
          level: 7,
          artifactBrief: { fragment: [['jarvis']] },
        },
      ],
    });

    const defaultRes = await mock.handleApiRequest('/r/getArtifactPortals', {});
    expect(defaultRes.status).toBe(200);
    const resultMap = (defaultRes.body as { result: Record<string, unknown[]> })
      .result;
    expect(Object.keys(resultMap)).toEqual(['shard.16']);
    expect(resultMap['shard.16']).toHaveLength(14);
    expect(resultMap['shard.16']?.[8]).toBe('Shard Portal');

    mock.overrideRoute('getArtifactPortals', () => ({
      result: { 'artifact-1.16': ['p', 'N'] },
    }));
    const overriddenRes = await mock.handleApiRequest(
      '/r/getArtifactPortals',
      {},
    );
    expect(overriddenRes.status).toBe(200);
    expect(overriddenRes.body).toEqual({
      result: { 'artifact-1.16': ['p', 'N'] },
    });
  });

  test('antimeridian-crossing links and fields do not match unrelated tiles like London', async () => {
    const mock = createIntelMock({
      links: [
        {
          guid: 'dateline-link.9',
          team: 'ENLIGHTENED',
          origin: { guid: 'fiji-west.16', lat: 10, lng: 179.9 },
          destination: { guid: 'fiji-east.16', lat: 10, lng: -179.9 },
        },
      ],
      fields: [
        {
          guid: 'dateline-field.b',
          team: 'RESISTANCE',
          vertices: [
            { guid: 'v1.16', lat: 10, lng: 179.9 },
            { guid: 'v2.16', lat: 10, lng: -179.9 },
            { guid: 'v3.16', lat: 10.1, lng: 179.95 },
          ],
        },
      ],
    });

    const londonTile = latLngToTileKey(10, 0, 12);
    const londonRes = await mock.handleApiRequest('/r/getEntities', {
      tileKeys: [londonTile],
    });
    const londonEntities =
      (
        londonRes.body as {
          result: { map: Record<string, { gameEntities: unknown[] }> };
        }
      ).result.map[londonTile]?.gameEntities ?? [];
    expect(londonEntities).toHaveLength(0);

    const datelineTile = latLngToTileKey(10, 179.95, 12);
    const datelineRes = await mock.handleApiRequest('/r/getEntities', {
      tileKeys: [datelineTile],
    });
    const datelineEntities =
      (
        datelineRes.body as {
          result: { map: Record<string, { gameEntities: Array<[string, ...unknown[]]> }> };
        }
      ).result.map[datelineTile]?.gameEntities ?? [];
    expect(datelineEntities.map((e) => e[0]).sort()).toEqual([
      'dateline-field.b',
      'dateline-link.9',
    ]);
  });

  test('overrideRoute honors explicit { status, body } responses while staying backwards compatible', async () => {
    const mock = createIntelMock();

    mock.overrideRoute('getGameScore', () => ({
      status: 503,
      body: { error: 'UNAVAILABLE' },
    }));
    const customStatusRes = await mock.handleApiRequest('/r/getGameScore', {});
    expect(customStatusRes).toEqual({
      status: 503,
      body: { error: 'UNAVAILABLE' },
    });

    mock.overrideRoute('getGameScore', () => ({ error: 'RETRY' }));
    const plainBodyRes = await mock.handleApiRequest('/r/getGameScore', {});
    expect(plainBodyRes).toEqual({
      status: 200,
      body: { error: 'RETRY' },
    });
  });

  test('createIntelMock provides default /r/getHasActiveSubscription handler, config option, setter, and override', async () => {
    const defaultMock = createIntelMock();

    const defaultRes = await defaultMock.handleApiRequest(
      '/r/getHasActiveSubscription',
      {},
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.body).toEqual({ result: false });

    const subscribedMock = createIntelMock({ hasActiveSubscription: true });
    const subscribedRes = await subscribedMock.handleApiRequest(
      '/r/getHasActiveSubscription',
      {},
    );
    expect(subscribedRes.status).toBe(200);
    expect(subscribedRes.body).toEqual({ result: true });

    subscribedMock.setHasActiveSubscription(false);
    const updatedRes = await subscribedMock.handleApiRequest(
      '/r/getHasActiveSubscription',
      {},
    );
    expect(updatedRes.status).toBe(200);
    expect(updatedRes.body).toEqual({ result: false });

    subscribedMock.overrideRoute('getHasActiveSubscription', () => ({
      result: true,
    }));
    const overriddenRes = await subscribedMock.handleApiRequest(
      '/r/getHasActiveSubscription',
      {},
    );
    expect(overriddenRes.status).toBe(200);
    expect(overriddenRes.body).toEqual({ result: true });
  });
});
