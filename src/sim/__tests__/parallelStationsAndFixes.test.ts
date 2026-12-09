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
