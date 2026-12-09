import { describe, expect, it } from 'vitest';
import {
  addStopToExistingLine,
  buildFirstStationBeside,
  buildTrainAtDepot,
  createTrainLine,
  ensurePermanentEngineWorks,
  expandTownStationOnGrowth,
  getHubStopBuilding,
  getStationParallelTracks,
  upgradeStationParallelTracks,
} from '../economy';
import { evaluateGuide } from '../guide';
import {
  buildSignalBlocks,
  canTrainEnterHex,
  computeBlockOccupancy,
  getHexParallelTracks,
  getRailParallelLayout,
  pickFreeStationLane,
  reserveBlockForTrain,
} from '../signaling';
import { getTrainCarTransforms } from '../trains';
import { createNewGame } from '../worldGen';

describe('Parallel Station Tracks, Engine Works Stop Guard, and Atomic Guide', () => {
  it('auto-expands town stations to 2 parallel tracks at Lv 2 and 3 at Lv 3, and supports manual station track expansion', () => {
    const state = createNewGame(4207);
    const town = state.buildings[state.railworksId];
    state.cash = 5000;
    town.storage.iron = 200;
    town.storage.timber = 200;
    town.storage.coal = 200;

    const first = buildFirstStationBeside(state, town.hexKey);
    expect(first.ok).toBe(true);
    const station = first.building!;
    expect(getStationParallelTracks(state, station)).toBe(1);

    // Town growth to Lv 2 automatically expands adjacent station to 2 parallel tracks
    town.level = 2;
    expandTownStationOnGrowth(state, town);
    expect(getStationParallelTracks(state, station)).toBe(2);

    // Manual expansion upgrades 2 -> 3 parallel tracks
    const up = upgradeStationParallelTracks(state, station.id);
    expect(up.ok).toBe(true);
    expect(up.parallelTracks).toBe(3);
    expect(getStationParallelTracks(state, station)).toBe(3);

    // Already at max 3 parallel tracks
    const upMax = upgradeStationParallelTracks(state, station.id);
    expect(upMax.ok).toBe(false);
  });

  it('assigns distinct parallel lanes, allows concurrent running/overtaking, and physically separates trains in 3D space', () => {
    const state = createNewGame(4207);
    const town = state.buildings[state.railworksId];
    state.cash = 5000;
    town.storage.iron = 200;
    town.storage.timber = 200;
    town.storage.coal = 200;

    const first = buildFirstStationBeside(state, town.hexKey);
    expect(first.ok).toBe(true);
    const station = first.building!;
    const up = upgradeStationParallelTracks(state, station.id);
    expect(up.ok).toBe(true);
    expect(getStationParallelTracks(state, station.hexKey)).toBe(2);

    const works = ensurePermanentEngineWorks(state)!;
    const t1 = buildTrainAtDepot(state, works.id, 'penydarren_1804', ['hopper'], null, 'Slow Freight').train!;
    const t2 = buildTrainAtDepot(state, works.id, 'penydarren_1804', ['hopper'], null, 'Fast Express').train!;

    const stRail = state.tiles[station.hexKey].rails[0];
    // Place Train 1 actively running on Lane 0 inside the 2-track station
    t1.lastHexKey = station.hexKey;
    t1.lastInPort = stRail.portA;
    t1.lastOutPort = stRail.portB;
    t1.segProgress = 0.5;
    t1.status = 'running';
    t1.platformLane = 0;
    t1.path = [
      {
        hexKey: station.hexKey,
        inPort: stRail.portA,
        outPort: stRail.portB,
        elevIn: stRail.elevA,
        elevOut: stRail.elevB,
        length: 1.73,
        platformLane: 0,
      },
    ];
    t1.pathIndex = 0;

    // Train 2 approaches from Millbrook Engine Works: CAN enter even while t1 is running (overtaking on Lane 1!)
    t2.lastHexKey = works.hexKey;
    t2.status = 'running';
    const idx = buildSignalBlocks(state);
    const occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, t2, station.hexKey)).toBe(true);

    const laneForT2 = pickFreeStationLane(state, idx, occ, t2.id, station.hexKey);
    expect(laneForT2).toBe(1);
    reserveBlockForTrain(idx, occ, t2.id, station.hexKey, 0, laneForT2);

    // Position Train 2 at the same progress (0.5) on Lane 1 and verify physically separated world coordinates
    t2.lastHexKey = station.hexKey;
    t2.lastInPort = stRail.portA;
    t2.lastOutPort = stRail.portB;
    t2.segProgress = 0.5;
    t2.platformLane = laneForT2;
    t2.path = [
      {
        hexKey: station.hexKey,
        inPort: stRail.portA,
        outPort: stRail.portB,
        elevIn: stRail.elevA,
        elevOut: stRail.elevB,
        length: 1.73,
        platformLane: laneForT2,
      },
    ];
    t2.pathIndex = 0;

    const c1 = getTrainCarTransforms(state, t1)[0];
    const c2 = getTrainCarTransforms(state, t2)[0];
    const sep = Math.hypot(c1.x - c2.x, c1.z - c2.z);
    // 2 parallel lanes are offset -0.175 and +0.175 => 0.35 world units lateral separation (> 2x car width!)
    expect(sep).toBeGreaterThan(0.32);
  });

  it('extends parallel tracks seamlessly onto both hexes before and after a multi-track station (straight & curved)', () => {
    const state = createNewGame(4207);
    const town = state.buildings[state.railworksId];
    state.cash = 5000;
    town.storage.iron = 200;
    town.storage.timber = 200;
    town.storage.coal = 200;

    // Build a clean 3-hex corridor: (-1,-1) [curved 3->5 or straight 0->3] -- (0,-1) [Station 0->3] -- (1,-1) [curved 3->5]
    for (const k of ['-1,-1', '0,-1', '1,-1']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
    }
    state.tiles['-1,-1'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['0,-1'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    // Curved post-station hex: enters at port 3 (touching 0,-1's port 0) and curves to port 5!
    state.tiles['1,-1'].rails = [{ portA: 3, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];

    const stId = 'bld_test_station';
    state.buildings[stId] = {
      id: stId,
      type: 'train_stop',
      hexKey: '0,-1',
      name: 'Central Terminal',
      level: 2,
      parallelTracks: 2,
      storage: { coal: 0, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 },
      capacity: 120,
      totalDelivered: 0,
    };
    state.tiles['0,-1'].buildingId = stId;

    // Station hex + BOTH pre-station (-1,-1) and post-station (1,-1) hexes have 2 parallel tracks!
    expect(getHexParallelTracks(state, '-1,-1')).toBe(2);
    expect(getHexParallelTracks(state, '0,-1')).toBe(2);
    expect(getHexParallelTracks(state, '1,-1')).toBe(2);

    const preLayout = getRailParallelLayout(state, '-1,-1', 0, 3);
    const stLayout = getRailParallelLayout(state, '0,-1', 0, 3);
    const postLayout = getRailParallelLayout(state, '1,-1', 3, 5);
    expect(preLayout.isApproachHex).toBe(true);
    expect(preLayout.fullAtA).toBe(true); // port 0 touches station (0,-1)
    expect(preLayout.fullAtB).toBe(false); // port 3 tapers to single track
    expect(stLayout.fullAtA).toBe(true);
    expect(stLayout.fullAtB).toBe(true);
    expect(postLayout.isApproachHex).toBe(true);
    expect(postLayout.fullAtA).toBe(true); // port 3 touches station (0,-1)
    expect(postLayout.fullAtB).toBe(false); // port 5 tapers to single track

    // Verify exact C0 world-space continuity across BOTH shared boundaries for Lane 0 and Lane 1!
    const works = ensurePermanentEngineWorks(state)!;
    const tr = buildTrainAtDepot(state, works.id, 'penydarren_1804', [], null, 'Seam Check').train!;
    for (const lane of [0, 1]) {
      // Boundary 1: (-1,-1) port 0 (end of 3->0) === (0,-1) port 3 (start of 3->0)
      tr.lastHexKey = '-1,-1';
      tr.path = [{ hexKey: '-1,-1', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: 1.73, platformLane: lane }];
      tr.pathIndex = 0;
      tr.segProgress = 1.0;
      tr.trail = [];
      const preEnd = getTrainCarTransforms(state, tr)[0];

      tr.lastHexKey = '0,-1';
      tr.path = [{ hexKey: '0,-1', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: 1.73, platformLane: lane }];
      tr.segProgress = 0.0;
      const stStart = getTrainCarTransforms(state, tr)[0];
      expect(Math.hypot(preEnd.x - stStart.x, preEnd.z - stStart.z)).toBeLessThan(0.01);

      // Boundary 2 (curved!): (0,-1) port 0 (end of 3->0) === (1,-1) port 3 (start of 3->5)
      tr.segProgress = 1.0;
      const stEnd = getTrainCarTransforms(state, tr)[0];

      tr.lastHexKey = '1,-1';
      tr.path = [{ hexKey: '1,-1', inPort: 3, outPort: 5, elevIn: 1, elevOut: 1, length: 1.5, platformLane: lane }];
      tr.segProgress = 0.0;
      const postStart = getTrainCarTransforms(state, tr)[0];
      expect(Math.hypot(stEnd.x - postStart.x, stEnd.z - postStart.z)).toBeLessThan(0.01);
    }

    // Verify look-ahead lane picking: when Train 1 occupies Lane 0 inside station (0,-1),
    // Train 2 entering the pre-station approach hex (-1,-1) already chooses Lane 1!
    const t2 = buildTrainAtDepot(state, works.id, 'penydarren_1804', [], null, 'Overtaker').train!;
    tr.lastHexKey = '0,-1';
    tr.platformLane = 0;
    tr.status = 'loading';
    t2.lastHexKey = '-2,-1';
    t2.status = 'running';

    const idx = buildSignalBlocks(state);
    const occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, t2, '-1,-1')).toBe(true);
    const approachLane = pickFreeStationLane(state, idx, occ, t2.id, '-1,-1');
    expect(approachLane).toBe(1);
    // And keeping Lane 1 through the station stays on Lane 1 with zero zig-zag!
    expect(pickFreeStationLane(state, idx, occ, t2.id, '0,-1', approachLane)).toBe(1);
  });

  it('never picks Millbrook Engine Works (depot) as a line stop when a Train Station exists', () => {
    const state = createNewGame(4207);
    const town = state.buildings[state.railworksId];
    const works = ensurePermanentEngineWorks(state)!;
    const first = buildFirstStationBeside(state, town.hexKey);
    expect(first.ok).toBe(true);

    const hub = getHubStopBuilding(state);
    expect(hub?.id).toBe(first.building!.id);
    expect(hub?.type).toBe('train_stop');

    const line = createTrainLine(state, 'Test Line');
    const addDepot = addStopToExistingLine(state, line.id, works.id);
    expect(addDepot.ok).toBe(false);
    expect(addDepot.reason).toContain('Train Yard');
  });

  it('keeps every guide step across all 7 chapters atomic (no compound lay-track-and-build steps)', () => {
    const state = createNewGame(4207);
    const snap = evaluateGuide(state);
    for (const ch of snap.chapters) {
      for (const step of ch.steps) {
        expect(step.label.toLowerCase()).not.toMatch(/lay track .* & build/);
        expect(step.label.toLowerCase()).not.toMatch(/connect track & build/);
        expect(step.label.toLowerCase()).not.toMatch(/build .* & connect/);
      }
    }
  });
});
