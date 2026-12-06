import { describe, expect, it } from 'vitest';
import { buildTrainAtDepot, placeBuilding } from '../economy';
import { buildSignalBlocks, canTrainEnterHex, computeBlockOccupancy } from '../signaling';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, planTrackPath } from '../trackBuilder';
import { createStarterNetworkState as createNewGame } from './testHelpers';

describe('signaling', () => {
  it('partitions network into station, junction, and corridor blocks', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Add a Y-branch from (2,0) -> (2,-2) to create a junction at (2,0)
    for (const k of ['2,-1', '2,-2']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    expect(commitTrackPlan(state, planTrackPath(state, '2,0', '2,-2')).ok).toBe(true);

    const idx = buildSignalBlocks(state);
    expect(idx.blocks.get(idx.hexToBlock.get('0,0')!)?.kind).toBe('station');
    expect(idx.blocks.get(idx.hexToBlock.get('4,0')!)?.kind).toBe('station');
    expect(idx.blocks.get(idx.hexToBlock.get('2,0')!)?.kind).toBe('junction');
    expect(idx.blocks.get(idx.hexToBlock.get('1,0')!)?.kind).toBe('corridor');
  });

  it('enforces single-train junctions, headway in corridors, and station passing/swapping', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    for (const k of ['2,-1', '2,-2']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    expect(commitTrackPlan(state, planTrackPath(state, '2,0', '2,-2')).ok).toBe(true);

    const lineId = Object.keys(state.lines)[0];
    const t1 = Object.values(state.trains)[0];
    const t2 = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], lineId, 'Train 2').train!;

    // 1. Junction exclusivity: t1 occupies (2,0), t2 cannot enter (2,0)
    t1.lastHexKey = '2,0';
    t1.trail = [];
    t2.lastHexKey = '1,0';
    let idx = buildSignalBlocks(state);
    let occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, t2, '2,0')).toBe(false);

    // 2. Same-direction headway in corridor (extend flat East to (7,0))
    for (const k of ['5,0', '6,0', '7,0']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    }
    t1.lastHexKey = '5,0';
    t1.segProgress = 0.2;
    t1.path = [{ hexKey: '5,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: 1.73 }, { hexKey: '6,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: 1.73 }];
    t1.pathIndex = 0;

    t2.lastHexKey = '4,0';
    idx = buildSignalBlocks(state);
    occ = computeBlockOccupancy(state, idx);
    // Strict single-track token: t1 is still inside corridor (5,0..7,0), so t2 MUST wait in station 4,0
    expect(canTrainEnterHex(state, idx, occ, t2, '5,0')).toBe(false);

    // Add destination station at (8,0) and move t1 into station (8,0) -> corridor clears and t2 can leave!
    state.tiles['8,0'].elevation = 1;
    state.tiles['8,0'].buildingId = null;
    state.tiles['8,0'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    placeBuilding(state, 'train_stop', '8,0');
    idx = buildSignalBlocks(state);
    t1.lastHexKey = '8,0';
    t1.status = 'loading';
    t1.path = [];
    occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, t2, '5,0')).toBe(true);

    // 3. Station block allows entry if occupant is waiting_signal, blocks if running
    t1.lastHexKey = '0,0';
    t1.status = 'running';
    t2.lastHexKey = '1,0';
    occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, t2, '0,0')).toBe(false);

    t1.status = 'waiting_signal';
    occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, t2, '0,0')).toBe(true);
  });

  it('runs two trains on the same single-track station-to-station line without deadlocking', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    const lineId = Object.keys(state.lines)[0];
    const t2Res = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper', 'hopper'], lineId, 'No. 2 Follower');
    expect(t2Res.ok).toBe(true);
    const t1 = Object.values(state.trains)[0];
    const t2 = t2Res.train!;

    const coalBefore = state.stats.deliveredToRailworks.coal;
    const corridorHexes = new Set(['1,0', '2,0', '3,0']);
    let sawExclusiveWait = false;

    for (let i = 0; i < 450; i++) {
      runner.step(state, 0.1);
      if (t2.status === 'waiting_signal' || t1.status === 'waiting_signal') {
        sawExclusiveWait = true;
      }
      // At no instant may both running trains occupy the middle single-track corridor simultaneously
      const runningInCorridor = [t1, t2].filter(
        (t) => t.status === 'running' && corridorHexes.has(t.lastHexKey)
      );
      expect(runningInCorridor.length).toBeLessThanOrEqual(1);
    }

    expect(sawExclusiveWait).toBe(true);
    expect(state.stats.deliveredToRailworks.coal).toBeGreaterThan(coalBefore + 40);
  });
});
