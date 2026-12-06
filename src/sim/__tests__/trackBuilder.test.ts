import { describe, expect, it } from 'vitest';
import { buildFirstStationBeside, placeBuilding } from '../economy';
import { hexDistance, hexKey, hexNeighbors } from '../hex';
import {
  buildExactHexChainPlan,
  canAffordCost,
  commitTrackPlan,
  commitTrackReshape,
  demolishHex,
  findNearbyTrackSnap,
  getRailworksConnectedHexes,
  isTrackHexInUse,
  planAutoConnectToHex,
  planTrackPath,
  planTrackReshape,
  planTrackWaypoints,
  spendCost,
  stepFollowMouseTrack,
  upgradeTrackToSteel,
} from '../trackBuilder';
import { findTrainPath } from '../trains';
import { createNewGame as createFreshGame } from '../worldGen';
import { createStarterNetworkState as createNewGame } from './testHelpers';

describe('trackBuilder', () => {
  it('plans and commits a flat corridor on plains', () => {
    const state = createNewGame(4207);
    const plan = planTrackPath(state, '0,0', '-3,0');
    expect(plan.valid).toBe(true);
    expect(plan.totalCost.cash).toBeGreaterThan(0);
    expect(plan.counts.flat).toBeGreaterThanOrEqual(2);

    const cashBefore = state.cash;
    const res = commitTrackPlan(state, plan);
    expect(res.ok).toBe(true);
    expect(state.cash).toBe(cashBefore - plan.totalCost.cash);
    expect(state.tiles['-1,0'].rails.length).toBeGreaterThan(0);
    expect(state.tiles['-2,0'].rails.length).toBeGreaterThan(0);
  });

  it('extends from a track tip straight or curving without backtracking onto previous hexes', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Clear a clean plains pad East of (0,0) up to (8,-3)..(8,3) with an open track tip at (4,0) (no building on 4,0)
    for (let q = 1; q <= 8; q++) {
      for (let r = -3; r <= 3; r++) {
        const t = state.tiles[hexKey(q, r)];
        if (t) {
          t.elevation = 1;
          t.buildingId = null;
          t.rails = [];
        }
      }
    }
    for (let q = 0; q <= 4; q++) {
      state.tiles[hexKey(q, 0)].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    }

    // 1. Straight extension (4,0) -> (7,0) must not include (3,0)
    const straightExt = planTrackPath(state, '4,0', '7,0');
    expect(straightExt.valid).toBe(true);
    expect(straightExt.segmentsToAdd.some((s) => s.hexKey === '3,0')).toBe(false);

    // 2. Diagonal 60° extension (4,0) -> (6,-2) must curve forward smoothly without touching (3,0)
    const curveExt = planTrackPath(state, '4,0', '6,-2');
    expect(curveExt.valid).toBe(true);
    expect(curveExt.segmentsToAdd.some((s) => s.hexKey === '3,0')).toBe(false);
    expect(commitTrackPlan(state, curveExt).ok).toBe(true);

    // And trains from (0,0) must be able to drive continuously all the way to (6,-2)!
    const trainRoute = findTrainPath(state, '0,0', 0, 1, '6,-2');
    expect(trainRoute).not.toBeNull();
    expect(trainRoute!.length).toBeGreaterThanOrEqual(5);

    // 3. Branching mid-track from (2,0) -> (2,-3) must not backtrack onto (1,0) or (3,0)
    const branch = planTrackPath(state, '2,0', '2,-3');
    expect(branch.valid).toBe(true);
    expect(branch.segmentsToAdd.some((s) => s.hexKey === '1,0' || s.hexKey === '3,0')).toBe(false);
  });

  it('automatically builds a bridge across a river hex', () => {
    const state = createNewGame(4207);
    state.tiles['0,2'].elevation = 1;
    state.tiles['0,2'].buildingId = null;
    const plan = planTrackPath(state, '0,0', '0,2');
    expect(plan.valid).toBe(true);
    expect(plan.counts.bridge).toBeGreaterThanOrEqual(1);
  });

  it('automatically builds a tunnel through a mountain ridge', () => {
    const state = createNewGame(4207);
    // Build a continuous mountain ridge across q=-2 so curving around isn't cheaper than tunneling
    for (const k of ['-1,0', '-3,0']) {
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
      state.tiles[k].elevation = 1;
    }
    for (const k of ['-2,-2', '-2,-1', '-2,0', '-2,1', '-2,2', '-1,1', '-1,-1']) {
      if (state.tiles[k]) {
        state.tiles[k].buildingId = null;
        state.tiles[k].rails = [];
        state.tiles[k].elevation = 3;
      }
    }
    const plan = planTrackPath(state, '0,0', '-3,0');
    expect(plan.valid).toBe(true);
    expect(plan.counts.tunnel).toBeGreaterThanOrEqual(1);
  });

  it('automatically builds ramps above ground when climbing elevation', () => {
    const state = createNewGame(4207);
    state.tiles[hexKey(-1, 0)].elevation = 1;
    state.tiles[hexKey(-2, 0)].elevation = 1;
    state.tiles[hexKey(-3, 0)].elevation = 2;
    state.tiles[hexKey(-4, 0)].elevation = 2;
    for (const k of ['-1,0', '-2,0', '-3,0', '-4,0']) {
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }

    const gentle = planTrackPath(state, '0,0', '-4,0', true);
    expect(gentle.valid).toBe(true);
    expect(gentle.counts.ramp).toBeGreaterThanOrEqual(2);
    expect(gentle.maxGradePercent).toBeLessThanOrEqual(25);
    for (const seg of gentle.segmentsToAdd) {
      if (seg.kind === 'ramp') {
        const tile = state.tiles[seg.hexKey];
        expect(seg.elevA).toBeGreaterThanOrEqual(tile.elevation - 0.01);
        expect(seg.elevB).toBeGreaterThanOrEqual(tile.elevation - 0.01);
      }
    }
  });

  it('supports direct 1-hex uphill and downhill drags across cliff edges', () => {
    const state = createNewGame(4207);
    state.tiles[hexKey(-1, 0)].elevation = 1;
    state.tiles[hexKey(-2, 0)].elevation = 2;
    for (const k of ['-1,0', '-2,0']) {
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }

    const uphill = planTrackPath(state, '-1,0', '-2,0', false);
    expect(uphill.valid).toBe(true);
    expect(uphill.counts.ramp).toBe(1);
    expect(uphill.segmentsToAdd.find((s) => s.kind === 'ramp')!.hexKey).toBe('-1,0');

    const downhill = planTrackPath(state, '-2,0', '-1,0', false);
    expect(downhill.valid).toBe(true);
    expect(downhill.counts.ramp).toBe(1);
    expect(downhill.segmentsToAdd.find((s) => s.kind === 'ramp')!.hexKey).toBe('-1,0');
  });

  it('refuses track through non-track buildings like Coal Mine', () => {
    const state = createNewGame(4207);
    const plan = planTrackPath(state, '4,0', '4,-1');
    expect(plan.valid).toBe(false);
  });

  it('checks resource affordability, spends costs, upgrades to steel rails, and demolishes safely', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    expect(canAffordCost(state, { cash: 99999, iron: 0, timber: 0 }).ok).toBe(false);
    expect(canAffordCost(state, { cash: 0, iron: 9999, timber: 0 }).ok).toBe(false);
    expect(canAffordCost(state, { cash: 0, iron: 0, timber: 9999 }).ok).toBe(false);
    expect(spendCost(state, { cash: 99999, iron: 0, timber: 0 })).toBe(false);

    // Steel upgrade locked initially
    expect(upgradeTrackToSteel(state, '2,0').ok).toBe(false);
    state.unlocked.steelRails = true;
    expect(upgradeTrackToSteel(state, '2,0').ok).toBe(true);
    expect(state.tiles['2,0'].rails[0].tier).toBe('steel');
    expect(upgradeTrackToSteel(state, '2,0').ok).toBe(false); // Already steel

    // Demolish refuses Railworks, Towns, and train-occupied hexes
    expect(demolishHex(state, '0,0').ok).toBe(false);
    const town = Object.values(state.buildings).find((b) => b.type === 'town')!;
    expect(demolishHex(state, town.hexKey).ok).toBe(false);
    expect(demolishHex(state, '1,0').ok).toBe(false); // Starter train occupies 1,0

    // Demolishing a building removes it from line stops and refunds 50%
    const stopTile = state.tiles['4,0'];
    expect(stopTile.buildingId).not.toBeNull();
    const cashBefore = state.cash;
    const ironBefore = rw.storage.iron;
    const res = demolishHex(state, '4,0');
    expect(res.ok).toBe(true);
    expect(stopTile.buildingId).toBeNull();
    expect(state.cash).toBeGreaterThan(cashBefore);
    expect(rw.storage.iron).toBeGreaterThan(ironBefore);
    expect(Object.values(state.lines)[0].stops).toHaveLength(1);
  });

  it('plans freehand curved waypoints and collapses cursor backtracking', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    for (let q = -4; q <= 0; q++) {
      for (let r = -3; r <= 0; r++) {
        const k = hexKey(q, r);
        if (k === '0,0') continue;
        if (state.tiles[k]) {
          state.tiles[k].elevation = 1;
          state.tiles[k].buildingId = null;
          state.tiles[k].rails = [];
          state.tiles[k].resource = 'none';
        }
      }
    }

    // Dragging (0,0) -> (-2,0) -> (-2,-2) -> (-4,-1) with a cursor backtrack (-3,0 -> -2,0)
    const plan = planTrackWaypoints(state, ['0,0', '-1,0', '-2,0', '-3,0', '-2,0', '-2,-2', '-4,-1']);
    expect(plan.valid).toBe(true);
    expect(commitTrackPlan(state, plan).ok).toBe(true);
    // Must pass through intermediate waypoint (-2,-2) and reach (-4,-1) continuously!
    expect(state.tiles['-2,-2'].rails.length).toBeGreaterThan(0);
    expect(findTrainPath(state, '0,0', 3, 1, '-4,-1')).not.toBeNull();
  });

  it('detects unused track vs active track and reshapes unused rail with net delta cost', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Active starter rail 2,0 is in use by No. 1 Pioneer & Starter Coal
    expect(isTrackHexInUse(state, '2,0')).toBe(true);
    expect(planTrackReshape(state, '2,0', '2,-1').valid).toBe(false);

    // Lay a fresh unused straight spur West from (0,0) to (-5,0)
    for (let q = -5; q <= -1; q++) {
      for (let r = -2; r <= 1; r++) {
        const k = hexKey(q, r);
        if (state.tiles[k]) {
          state.tiles[k].elevation = 1;
          state.tiles[k].buildingId = null;
          state.tiles[k].rails = [];
          state.tiles[k].resource = 'none';
        }
      }
    }
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-5,0')).ok).toBe(true);
    expect(isTrackHexInUse(state, '-2,0')).toBe(false);

    // Grab unused (-2,0) and bend it North onto (-2,-1)
    const reshape = planTrackReshape(state, '-2,0', '-2,-1');
    expect(reshape.valid).toBe(true);
    expect(reshape.oldSegments.length).toBeGreaterThan(0);

    const cashBefore = state.cash;
    expect(commitTrackReshape(state, reshape).ok).toBe(true);
    expect(state.cash).toBe(cashBefore - reshape.deltaCost.cash);
    // Bent track passes through (-2,-1) and still connects continuously from (0,0) to (-5,0)!
    expect(state.tiles['-2,-1'].rails.length).toBeGreaterThan(0);
    expect(findTrainPath(state, '0,0', 3, 1, '-5,0')).not.toBeNull();
  });

  it('connects adjacent mismatched track ends in both drag directions and via 1-click snap (screenshot regression)', () => {
    const setupGap = () => {
      const state = createNewGame(4207);
      const rw = state.buildings[state.railworksId];
      state.cash = 5000;
      rw.storage.iron = 200;
      rw.storage.timber = 200;
      for (const k of ['-3,2', '-2,1', '-2,0', '-1,0', '-1,1', '0,-1']) {
        if (state.tiles[k]) {
          state.tiles[k].elevation = 1;
          state.tiles[k].buildingId = null;
          state.tiles[k].rails = [];
          state.tiles[k].resource = 'none';
        }
      }
      // Left track: (-3,2) -> (-2,1) with (2,5) open at NE (port 5)
      state.tiles['-3,2'].rails = [{ portA: 2, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
      state.tiles['-2,1'].rails = [{ portA: 2, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
      // Right track: (-1,1) -> (0,0)? Use (-1,1) with (3,5) pointing W at (-2,1) and NE to (0,0)
      // Wait: neighbor east of (-2,1) is (-1,1)! Neighbor NE of (-1,1) is (0,0)!
      state.tiles['-1,1'].rails = [{ portA: 3, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
      state.tiles['0,0'].rails.push({ portA: 2, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' });
      return state;
    };

    // 1. Forward 1-hex drag (-2,1) -> (-1,1)
    const s1 = setupGap();
    const p1 = planTrackPath(s1, '-2,1', '-1,1');
    expect(p1.valid).toBe(true);
    expect(commitTrackPlan(s1, p1).ok).toBe(true);
    expect(s1.tiles['-2,1'].rails).toHaveLength(1); // Dead NE stub replaced cleanly with (0,2)!
    expect(findTrainPath(s1, '-3,2', 5, 1, '-1,1')).not.toBeNull();

    // 2. Reverse 1-hex drag (-1,1) -> (-2,1)
    const s2 = setupGap();
    const p2 = planTrackPath(s2, '-1,1', '-2,1');
    expect(p2.valid).toBe(true);
    expect(commitTrackPlan(s2, p2).ok).toBe(true);
    expect(s2.tiles['-2,1'].rails).toHaveLength(1);
    expect(findTrainPath(s2, '-3,2', 5, 1, '-1,1')).not.toBeNull();

    // 3. 1-click findNearbyTrackSnap on either side
    const s3 = setupGap();
    const snap = findNearbyTrackSnap(s3, '-2,1');
    expect(snap).not.toBeNull();
    expect(snap!.valid).toBe(true);
    expect(commitTrackPlan(s3, snap!).ok).toBe(true);
    expect(findTrainPath(s3, '-3,2', 5, 1, '-1,1')).not.toBeNull();
  });

  it('merges a new branch onto an existing track as a drivable switch and auto-snaps stubs', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    for (let q = -4; q <= 0; q++) {
      for (let r = -3; r <= 2; r++) {
        const k = hexKey(q, r);
        if (k === '0,0') continue;
        if (state.tiles[k]) {
          state.tiles[k].elevation = 1;
          state.tiles[k].buildingId = null;
          state.tiles[k].rails = [];
          state.tiles[k].resource = 'none';
        }
      }
    }
    // Existing E-W line (-4,0) .. (0,0)
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-4,0')).ok).toBe(true);

    // Drag a new track from (-2,-2) down onto existing (-2,0) -> must merge cleanly as a drivable switch!
    const mergePlan = planTrackPath(state, '-2,-2', '-2,0');
    expect(mergePlan.valid).toBe(true);
    expect(commitTrackPlan(state, mergePlan).ok).toBe(true);
    expect(findTrainPath(state, '-2,-2', 1, 1, '0,0')).not.toBeNull();

    // Auto-snap endTile stub when ending beside an open rail pointing at endTile:
    // Put open rail at (-3,2) with (2,5) (port 5 NE points at (-2,1)) and drag from (-1,1) to (-2,1) (arriving via E/port 0 -> snaps to SW/port 2!)
    state.tiles['-3,2'].rails = [{ portA: 2, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    const snapEndPlan = planTrackPath(state, '-1,1', '-2,1');
    expect(snapEndPlan.valid).toBe(true);
    expect(commitTrackPlan(state, snapEndPlan).ok).toBe(true);
    expect(findTrainPath(state, '-1,1', 3, 1, '-3,2')).not.toBeNull();
  });

  it('auto mode routes around intermediate forests and ore deposits without self-intersecting', () => {
    const state = createNewGame(4207);
    for (let q = -7; q <= 0; q++) {
      for (let r = -3; r <= 3; r++) {
        const k = hexKey(q, r);
        if (k === '0,0' || !state.tiles[k]) continue;
        state.tiles[k].elevation = 1;
        state.tiles[k].buildingId = null;
        state.tiles[k].rails = [];
        state.tiles[k].resource = 'none';
      }
    }
    // Place forest & iron right along the straight centerline (-2,0) and (-3,0)
    state.tiles['-2,0'].resource = 'forest';
    state.tiles['-3,0'].resource = 'iron';

    const plan = planTrackPath(state, '0,0', '-5,0');
    expect(plan.valid).toBe(true);
    const hexKeys = plan.segmentsToAdd.map((s) => s.hexKey);
    expect(hexKeys).not.toContain('-2,0');
    expect(hexKeys).not.toContain('-3,0');
    // Must never visit the same hex twice (no pretzel loops)
    expect(new Set(hexKeys).size).toBe(hexKeys.length);

    // Multi-waypoint drags also avoid self-intersection across legs
    const multi = planTrackWaypoints(state, ['0,0', '-2,2', '-5,1', '-2,-1']);
    expect(multi.valid).toBe(true);
    const multiHexes = multi.segmentsToAdd.map((s) => s.hexKey);
    expect(new Set(multiHexes).size).toBe(multiHexes.length);
  });

  it('follow-mouse mode paints exact hexes, retracts to erase mistakes, and warns on obstacles/hairpins', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    for (let q = -6; q <= 0; q++) {
      for (let r = -3; r <= 3; r++) {
        const k = hexKey(q, r);
        if (k === '0,0' || !state.tiles[k]) continue;
        state.tiles[k].elevation = 1;
        state.tiles[k].buildingId = null;
        state.tiles[k].rails = [];
        state.tiles[k].resource = 'none';
      }
    }

    // Trace hex-by-hex: (0,0) -> (-1,0) -> (-2,0) -> wrong turn (-2,-1) -> retract (-2,0) -> (-3,0) -> (-4,1)
    let hexes = ['0,0'];
    let step = stepFollowMouseTrack(state, hexes, '-1,0');
    expect(step.plan?.valid).toBe(true);
    hexes = step.hexes;

    step = stepFollowMouseTrack(state, hexes, '-2,0');
    expect(step.plan?.valid).toBe(true);
    hexes = step.hexes;

    // Wrong turn
    step = stepFollowMouseTrack(state, hexes, '-2,-1');
    expect(step.hexes).toEqual(['0,0', '-1,0', '-2,0', '-2,-1']);
    expect(step.plan?.valid).toBe(true);

    // Pull mouse back onto '-2,0' -> retracts & erases '-2,-1'
    step = stepFollowMouseTrack(state, step.hexes, '-2,0');
    expect(step.hexes).toEqual(['0,0', '-1,0', '-2,0']);
    expect(step.plan?.valid).toBe(true);
    hexes = step.hexes;

    // 120-degree hairpin turn (-1,1 is neighbor of (-2,0) via SE/port 1 after entering from E/port 0 -> sharp 120°!)
    const hairpin = stepFollowMouseTrack(state, hexes, '-1,1');
    expect(hairpin.warning).toBeTruthy();
    expect(hairpin.hexes).toEqual(hexes); // Valid tail preserved!
    expect(hairpin.plan?.valid).toBe(true);

    // Put a blocking town building on (-2,1) (SW/port 2 of (-1,0) or SE of (-3,0)); test blocking '-2,1' next to (-2,0)
    // SW of (-2,0) is (-3,1) -> make it a town! Entering (-2,0) from E(0), (-3,1) is port 2 (valid curve), so town blocks it
    state.buildings['block_town'] = {
      id: 'block_town',
      type: 'town',
      hexKey: '-3,1',
      name: 'Blockville',
      storage: { coal: 0, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 },
      capacity: 100,
      level: 1,
      totalDelivered: 0,
    };
    state.tiles['-3,1'].buildingId = 'block_town';
    const blocked = stepFollowMouseTrack(state, hexes, '-3,1');
    expect(blocked.warning).toBeTruthy();
    expect(blocked.hexes).toEqual(hexes);

    // Continue smoothly with a 2-hex fast mouse skip (-2,0) -> (-4,0)
    const fastSkip = stepFollowMouseTrack(state, hexes, '-4,0');
    expect(fastSkip.warning).toBeUndefined();
    expect(fastSkip.hexes).toEqual(['0,0', '-1,0', '-2,0', '-3,0', '-4,0']);
    expect(fastSkip.plan?.valid).toBe(true);

    const exact = buildExactHexChainPlan(state, fastSkip.hexes, true);
    expect(exact.valid).toBe(true);
    expect(exact.segmentsToAdd.every((s) => fastSkip.hexes.includes(s.hexKey))).toBe(true);
    expect(exact.segmentsToAdd.map((s) => s.hexKey)).toEqual(['-1,0', '-2,0', '-3,0', '-4,0']);

    expect(commitTrackPlan(state, exact).ok).toBe(true);
    expect(findTrainPath(state, '0,0', 3, 1, '-4,0')).not.toBeNull();
  });

  it('tracks Railworks connectivity and auto-connects unserved mines and isolated stops', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 300;
    rw.storage.timber = 300;

    for (let q = -6; q <= 0; q++) {
      for (let r = -3; r <= 3; r++) {
        const k = hexKey(q, r);
        if (k === '0,0' || !state.tiles[k]) continue;
        state.tiles[k].elevation = 1;
        state.tiles[k].buildingId = null;
        state.tiles[k].rails = [];
        state.tiles[k].resource = 'none';
      }
    }

    // Build an isolated flat rail segment at (-5,0) and an Iron Mine at (-4,-1)
    state.tiles['-5,0'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.buildings['test_mine'] = {
      id: 'test_mine',
      type: 'iron_mine',
      hexKey: '-4,-1',
      name: 'Test Iron Mine',
      level: 1,
      storage: { coal: 0, iron: 20, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 },
      capacity: 80,
      totalDelivered: 0,
    };
    state.tiles['-4,-1'].buildingId = 'test_mine';

    const connBefore = getRailworksConnectedHexes(state);
    expect(connBefore.has('0,0')).toBe(true);
    expect(connBefore.has('-5,0')).toBe(false);

    // 1. Auto-connect isolated track at (-5,0) back to Central Railworks
    const snapIsolated = planAutoConnectToHex(state, '-5,0', true);
    expect(snapIsolated).not.toBeNull();
    expect(commitTrackPlan(state, snapIsolated!.plan).ok).toBe(true);
    const connAfterSnap = getRailworksConnectedHexes(state);
    expect(connAfterSnap.has('-5,0')).toBe(true);

    // Clear track back out and auto-connect unserved Mine at (-4,-1) -> leaves valid stop hex beside mine!
    for (let q = -6; q <= -1; q++) {
      state.tiles[hexKey(q, 0)].rails = [];
      state.tiles[hexKey(q, -1)].rails = [];
    }
    const autoMine = planAutoConnectToHex(state, '-4,-1', true);
    expect(autoMine).not.toBeNull();
    expect(commitTrackPlan(state, autoMine!.plan).ok).toBe(true);

    const stopTile = state.tiles[autoMine!.targetHexKey];
    expect(stopTile.rails).toHaveLength(1);
    expect(stopTile.rails[0].kind).toBe('flat');
    expect(getRailworksConnectedHexes(state).has(autoMine!.targetHexKey)).toBe(true);
  });

  it('routes passing tracks past mines and avoids stubs pointing into obstacles', () => {
    const state = createFreshGame(4207);
    const millbrook = state.buildings[state.railworksId];
    expect(buildFirstStationBeside(state, millbrook.hexKey).ok).toBe(true);
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '1,-1')).ok).toBe(true);

    // Auto-connect to starter Coal Seam at (4,-2) should run along straight E-W mainline to (3,-1) without pointing into (4,-2)
    const autoCoal = planAutoConnectToHex(state, '4,-2', true);
    expect(autoCoal).not.toBeNull();
    expect(autoCoal!.targetHexKey).toBe('3,-1');
    const coalAdjTile = state.tiles['3,-1'];
    const coalInwardPort = hexNeighbors(coalAdjTile.q, coalAdjTile.r).find((n) => n.key === '4,-2')!.port;
    const endSeg = autoCoal!.plan.segmentsToAdd.find((s) => s.hexKey === '3,-1')!;
    expect(endSeg.portA !== coalInwardPort && endSeg.portB !== coalInwardPort).toBe(true);
    expect(Math.abs(endSeg.portA - endSeg.portB)).toBe(3);

    // Same when Coal Mine is already built
    expect(placeBuilding(state, 'coal_mine', '4,-2').ok).toBe(true);
    const autoBuiltMine = planAutoConnectToHex(state, '4,-2', true);
    expect(autoBuiltMine).not.toBeNull();
    const builtSeg = autoBuiltMine!.plan.segmentsToAdd.find((s) => s.hexKey === autoBuiltMine!.targetHexKey)!;
    const builtTile = state.tiles[autoBuiltMine!.targetHexKey];
    const inwardBuilt = hexNeighbors(builtTile.q, builtTile.r).find((n) => n.key === '4,-2')!.port;
    expect(builtSeg.portA !== inwardBuilt && builtSeg.portB !== inwardBuilt).toBe(true);

    // Manual straight drag entering (3,-1) from (2,0) (where opposite port 5 points straight into Coal Mine 4,-2) must deflect around it
    expect(commitTrackPlan(state, planTrackPath(state, '1,-1', '2,0')).ok).toBe(true);
    const manualPastMine = planTrackPath(state, '2,0', '3,-1', true);
    expect(manualPastMine.valid).toBe(true);
    const manualSeg = manualPastMine.segmentsToAdd.find((s) => s.hexKey === '3,-1')!;
    expect(manualSeg.portA !== coalInwardPort && manualSeg.portB !== coalInwardPort).toBe(true);
    void hexDistance;
  });
});
