import { describe, expect, it } from 'vitest';
import {
  buildTrainAtDepot,
  createTrainLine,
  placeBuilding,
  upgradeTrackToDoubleTrack,
} from '../economy';
import { migrateGameState } from '../persistence';
import {
  buildSignalBlocks,
  canTrainEnterHex,
  computeBlockOccupancy,
  getHexParallelTracks,
  getRailParallelLayout,
  pickFreeStationLane,
  reserveBlockForTrain,
} from '../signaling';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, completeJunctionWyeSwitches, planTrackWaypoints } from '../trackBuilder';
import { findTrainPath, getTrainCarTransforms } from '../trains';
import { createStarterNetworkState as createNewGame } from './testHelpers';

describe('All-Direction Intersections, Chain-Signal Prevention, Nose-to-Nose Recovery & Double Track', () => {
  it('auto-completes all 3 Wye legs on 3-way flat intersections and routes trains in all directions (including legacy saves)', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Flatten a clean Y-junction region centered at (2, 0) with arms to NW (2,-2), SW (0,2), and E (4,0)
    const clearKeys = ['2,0', '2,-1', '2,-2', '1,1', '0,2', '3,0', '4,0'];
    for (const k of clearKeys) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
      state.tiles[k].resource = 'none';
    }

    // Lay only TWO branches through (2,0): NW (2,-1) -> (2,0) -> SW (1,1) and NW (2,-1) -> (2,0) -> E (3,0)
    // Without Wye completion, SW <-> E (ports 2 <-> 0) on (2,0) would be missing!
    const leg1 = planTrackWaypoints(state, ['2,-1', '2,0', '1,1']);
    expect(leg1.valid).toBe(true);
    expect(commitTrackPlan(state, leg1).ok).toBe(true);

    const leg2 = planTrackWaypoints(state, ['2,-1', '2,0', '3,0']);
    expect(leg2.valid).toBe(true);
    expect(commitTrackPlan(state, leg2).ok).toBe(true);

    const junctionRails = state.tiles['2,0'].rails;
    const hasPair = (a: number, b: number) =>
      junctionRails.some((r) => (r.portA === a && r.portB === b) || (r.portA === b && r.portB === a));

    expect(hasPair(4, 2)).toBe(true); // NW <-> SW
    expect(hasPair(4, 0)).toBe(true); // NW <-> E
    expect(hasPair(2, 0)).toBe(true); // Auto-completed SW <-> E!

    // Verify trains can path smoothly across ALL 3 direction pairs through (2,0)
    const pNwToSw = findTrainPath(state, '2,-1', 1, 1, '1,1');
    expect(pNwToSw && pNwToSw.length > 0).toBe(true);

    const pNwToE = findTrainPath(state, '2,-1', 1, 1, '3,0');
    expect(pNwToE && pNwToE.length > 0).toBe(true);

    const pSwToE = findTrainPath(state, '1,1', 5, 1, '3,0');
    expect(pSwToE && pSwToE.length > 0).toBe(true);

    const pEToSw = findTrainPath(state, '3,0', 3, 1, '1,1');
    expect(pEToSw && pEToSw.length > 0).toBe(true);

    // Also verify legacy save migration upgrades an incomplete 3-way junction automatically
    state.tiles['2,0'].rails = junctionRails.filter(
      (r) => !((r.portA === 2 && r.portB === 0) || (r.portA === 0 && r.portB === 2))
    );
    expect(state.tiles['2,0'].rails.length).toBe(2);
    migrateGameState(state);
    expect(
      state.tiles['2,0'].rails.some(
        (r) => (r.portA === 2 && r.portB === 0) || (r.portA === 0 && r.portB === 2)
      )
    ).toBe(true);
    expect(completeJunctionWyeSwitches(state, '2,0')).toBe(0); // Idempotent
  });

  it('prevents nose-to-nose lock across a bridge + Y-junction via chain-signal stretch lookahead', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Build exact Screenshot 1 topology:
    // Oakhaven Station (2,-2) -- Bridge (2,-1) -- Y-Junction (2,0) -- South Corridor (1,1) -- South Station (0,2)
    //                                                \-- East Branch (3,0) -- (4,0)
    const keys = ['2,-2', '2,-1', '2,0', '1,1', '0,2', '3,0', '4,0'];
    for (const k of keys) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
      state.tiles[k].resource = 'none';
    }

    // Flat straight/curved rails along the Y
    state.tiles['2,-2'].rails = [{ portA: 4, portB: 1, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['2,-1'].rails = [{ portA: 4, portB: 1, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['2,0'].rails = [
      { portA: 4, portB: 2, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
      { portA: 4, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
      { portA: 2, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
    ];
    state.tiles['1,1'].rails = [{ portA: 5, portB: 2, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['0,2'].rails = [{ portA: 5, portB: 2, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['3,0'].rails = [{ portA: 3, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['4,0'].rails = [{ portA: 3, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];

    const northSt = placeBuilding(state, 'train_stop', '2,-2').building!;
    const southSt = placeBuilding(state, 'train_stop', '0,2').building!;
    expect(northSt).toBeTruthy();
    expect(southSt).toBeTruthy();

    const line = createTrainLine(state, 'Oakhaven Mainline');
    line.stops.push(
      { buildingId: northSt.id, hexKey: northSt.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: southSt.id, hexKey: southSt.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' }
    );

    const tA = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], line.id, 'No. 3 Rocket').train!;
    const tB = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], line.id, 'No. 5 Mogul').train!;

    // Scenario A: Train A is on Bridge (2,-1) heading south toward Y-Junction (2,0).
    // Train B is on South Corridor (1,1) wanting to enter Y-Junction (2,0) -> Bridge (2,-1) -> Oakhaven (2,-2).
    // Even though Y-Junction (2,0) itself is empty, Train B MUST NOT enter (2,0) because Bridge (2,-1) ahead is occupied!
    tA.lastHexKey = '2,-1';
    tA.lastInPort = 4;
    tA.lastOutPort = 1;
    tA.segProgress = 0.4;
    tA.status = 'running';
    tA.trail = [];
    tA.path = findTrainPath(state, '2,-1', 1, 1, '0,2')!;
    tA.pathIndex = 0;

    tB.lastHexKey = '1,1';
    tB.lastInPort = 2;
    tB.lastOutPort = 5;
    tB.segProgress = 0.85;
    tB.status = 'running';
    tB.trail = [];
    tB.path = findTrainPath(state, '1,1', 5, 1, '2,-2')!;
    tB.pathIndex = 0;

    const idx = buildSignalBlocks(state);
    const occ = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ, tB, '2,0')).toBe(false);

    // Scenario B: Train A is still inside Oakhaven Station (2,-2), wanting to depart onto Bridge (2,-1) -> Y-Junction (2,0) -> South Corridor (1,1).
    // Because Train B is already on South Corridor (1,1), Train A holds safely inside Oakhaven Station until Train B arrives!
    tA.lastHexKey = '2,-2';
    tA.segProgress = 0.5;
    tA.path = [
      { hexKey: '2,-2', inPort: 4, outPort: 1, elevIn: 1, elevOut: 1, length: 1.73 },
      ...findTrainPath(state, '2,-2', 1, 1, '0,2')!,
    ];
    tA.pathIndex = 0;
    const occ2 = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occ2, tA, '2,-1')).toBe(false);
  });

  it('automatically backs out one train in an active nose-to-nose standoff so both trains pass and resume service', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    const keys = ['2,-2', '2,-1', '2,0', '1,1', '0,2', '3,0', '4,0'];
    for (const k of keys) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
      state.tiles[k].resource = 'none';
    }

    state.tiles['2,-2'].rails = [{ portA: 4, portB: 1, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['2,-1'].rails = [{ portA: 4, portB: 1, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['2,0'].rails = [
      { portA: 4, portB: 2, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
      { portA: 4, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
      { portA: 2, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
    ];
    state.tiles['1,1'].rails = [{ portA: 5, portB: 2, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['0,2'].rails = [{ portA: 5, portB: 2, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['3,0'].rails = [{ portA: 3, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['4,0'].rails = [{ portA: 3, portB: 0, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];

    const northSt = placeBuilding(state, 'train_stop', '2,-2').building!;
    const southSt = placeBuilding(state, 'train_stop', '0,2').building!;

    const line = createTrainLine(state, 'Standoff Recovery Line');
    line.stops.push(
      { buildingId: northSt.id, hexKey: northSt.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: southSt.id, hexKey: southSt.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' }
    );

    const tA = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], line.id, 'No. 3 Rocket').train!;
    const tB = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], line.id, 'No. 5 Mogul').train!;

    // Directly place tA and tB nose-to-nose (tA on Bridge 2,-1 heading to 0,2; tB on Y-Junction 2,0 heading to 2,-2)
    tA.currentStopIndex = 1; // Heading south to 0,2
    tA.lastHexKey = '2,-1';
    tA.lastInPort = 4;
    tA.lastOutPort = 1;
    tA.segProgress = 0.85;
    tA.status = 'waiting_signal';
    tA.signalWaitSec = 2.5;
    tA.trail = [];
    tA.path = [
      { hexKey: '2,-1', inPort: 4, outPort: 1, elevIn: 1, elevOut: 1, length: 1.73 },
      ...findTrainPath(state, '2,-1', 1, 1, '0,2')!,
    ];
    tA.pathIndex = 0;

    tB.currentStopIndex = 0; // Heading north to 2,-2
    tB.lastHexKey = '2,0';
    tB.lastInPort = 2;
    tB.lastOutPort = 4;
    tB.segProgress = 0.85;
    tB.status = 'waiting_signal';
    tB.signalWaitSec = 2.5;
    tB.trail = [];
    tB.path = [
      { hexKey: '2,0', inPort: 2, outPort: 4, elevIn: 1, elevOut: 1, length: 1.73 },
      ...findTrainPath(state, '2,0', 4, 1, '2,-2')!,
    ];
    tB.pathIndex = 0;

    const runner = new SimulationRunner();
    let sawYieldEvent = false;
    let tAReachedSouth = false;
    let tBReachedNorth = false;

    for (let i = 0; i < 400; i++) {
      runner.step(state, 0.1);
      if (state.events.some((e) => e.text.includes('Traffic Yield'))) {
        sawYieldEvent = true;
      }
      if (tA.lastHexKey === '0,2') tAReachedSouth = true;
      if (tB.lastHexKey === '2,-2') tBReachedNorth = true;
      if (tAReachedSouth && tBReachedNorth) break;
    }

    expect(sawYieldEvent).toBe(true);
    expect(tAReachedSouth).toBe(true);
    expect(tBReachedNorth).toBe(true);
  });

  it('supports early Double-Track upgrades on flat tracks with seamless boundaries and opposing right-hand running', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Build a 3-hex flat mainline across (1,0), (2,0), (3,0) with a gentle curve on (3,0)
    for (const k of ['1,0', '2,0', '3,0']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].doubleTrack = false;
    }
    state.tiles['1,0'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['2,0'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    state.tiles['3,0'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];

    // Upgrade (2,0) and (3,0) to Double Track (available from Day 1!)
    const up2 = upgradeTrackToDoubleTrack(state, '2,0');
    expect(up2.ok).toBe(true);
    const up3 = upgradeTrackToDoubleTrack(state, '3,0');
    expect(up3.ok).toBe(true);
    // Re-upgrading fails cleanly
    expect(upgradeTrackToDoubleTrack(state, '2,0').ok).toBe(false);

    expect(getHexParallelTracks(state, '2,0')).toBe(2);
    expect(getHexParallelTracks(state, '3,0')).toBe(2);

    // Check seamless boundary continuity between (2,0) port 0 <-> (3,0) port 3, and taper at single-track (1,0)
    const lay2 = getRailParallelLayout(state, '2,0', 0, 3);
    const lay3 = getRailParallelLayout(state, '3,0', 0, 3);
    expect(lay2.parallelTracks).toBe(2);
    expect(lay2.fullAtA).toBe(true); // Port 0 (East) connects to double-track (3,0) -> full parallel width
    expect(lay2.fullAtB).toBe(false); // Port 3 (West) connects to single-track (1,0) -> S-curve turnout
    expect(lay3.fullAtB).toBe(true); // Port 3 (West) connects to double-track (2,0) -> full parallel width

    // Put two opposing trains on (2,0) using right-hand running and verify opposite lanes + concurrent entry + 3D separation
    const lineId = Object.keys(state.lines)[0];
    const tEast = Object.values(state.trains)[0];
    const tWest = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], lineId, 'Westbound Express').train!;

    const idx = buildSignalBlocks(state);
    const occ = computeBlockOccupancy(state, idx);

    const eastLane = pickFreeStationLane(state, idx, occ, tEast.id, '2,0', undefined, 3, 0);
    reserveBlockForTrain(idx, occ, tEast.id, '2,0', 1, eastLane);

    tEast.lastHexKey = '2,0';
    tEast.lastInPort = 3;
    tEast.lastOutPort = 0;
    tEast.segProgress = 0.5;
    tEast.platformLane = eastLane;
    tEast.status = 'running';
    tEast.path = [
      { hexKey: '2,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: 1.73, platformLane: eastLane },
    ];
    tEast.pathIndex = 0;

    // Westbound train approaches (2,0) from (3,0): CAN enter concurrently on the opposite lane!
    tWest.lastHexKey = '3,0';
    tWest.lastInPort = 0;
    tWest.lastOutPort = 3;
    tWest.status = 'running';
    const occLive = computeBlockOccupancy(state, idx);
    expect(canTrainEnterHex(state, idx, occLive, tWest, '2,0')).toBe(true);

    const westLane = pickFreeStationLane(state, idx, occLive, tWest.id, '2,0', undefined, 0, 3);
    expect(westLane).not.toBe(eastLane);

    tWest.lastHexKey = '2,0';
    tWest.segProgress = 0.5;
    tWest.platformLane = westLane;
    tWest.path = [
      { hexKey: '2,0', inPort: 0, outPort: 3, elevIn: 1, elevOut: 1, length: 1.73, platformLane: westLane },
    ];
    tWest.pathIndex = 0;

    // Verify 3D world positions of the two opposing locomotives on (2,0) are physically separated side-by-side
    const posEast = getTrainCarTransforms(state, tEast)[0];
    const posWest = getTrainCarTransforms(state, tWest)[0];
    const dist3D = Math.hypot(posEast.x - posWest.x, posEast.z - posWest.z);
    expect(dist3D).toBeGreaterThan(0.28);
  });

  it('recovers a stranded/derailed train whose track ports were reshaped or demolished beneath it', () => {
    const state = createNewGame(4207);
    const train = Object.values(state.trains)[0];
    const coalStopHex = '4,0';

    // Simulate track at Coal Siding (4,0) having been reshaped from a curve (2 <-> 4) to straight (0 <-> 3),
    // leaving the parked train stuck with stale ports (2, 4), stale curved trail, and no_route status!
    train.lastHexKey = coalStopHex;
    train.lastInPort = 2;
    train.lastOutPort = 4;
    train.segProgress = 0.5;
    train.status = 'no_route';
    train.path = [];
    train.pathIndex = 0;
    train.trail = [{ hexKey: '4,0', inPort: 2, outPort: 4, elevIn: 1, elevOut: 1, length: 1.5 }];
    train.wagons[0].cargo = 'coal';
    train.wagons[0].amount = train.wagons[0].capacity;

    // Even before stepping, migration immediately snaps the train back onto the real (0, 3) rail
    migrateGameState(state);
    const validPorts =
      (train.lastInPort === 0 && train.lastOutPort === 3) ||
      (train.lastInPort === 3 && train.lastOutPort === 0);
    expect(validPorts).toBe(true);
    expect(train.trail.length).toBe(0);
    expect(train.status).not.toBe('no_route');

    // Step simulation and verify the previously stranded train actively departs and reaches Millbrook (0,0)
    const runner = new SimulationRunner();
    let reachedHub = false;
    for (let i = 0; i < 300; i++) {
      runner.step(state, 0.1);
      if (train.lastHexKey === '0,0') {
        reachedHub = true;
        break;
      }
    }
    expect(reachedHub).toBe(true);
  });

  it('auto-resupplies stalled locomotives from the shared coal stockpile and stokes from own coal cargo', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId];
    const train = Object.values(state.trains)[0];
    rw.storage.coal = 200;
    rw.storage.water = 200;

    // Stalled mid-line with plenty of coal in storage -> resupplied within a few seconds
    train.coal = 0;
    train.status = 'stalled_coal';
    train.wagons.forEach((w) => {
      w.cargo = null;
      w.amount = 0;
    });
    const runner = new SimulationRunner();
    for (let i = 0; i < 60; i++) runner.step(state, 0.1);
    expect(train.status).not.toBe('stalled_coal');
    expect(train.coal).toBeGreaterThan(1);
    expect(rw.storage.coal).toBeLessThan(200);

    // Stalled with empty storage but coal in own hopper -> shovels from cargo immediately
    rw.storage.coal = 0;
    for (const b of Object.values(state.buildings)) b.storage.coal = 0;
    train.coal = 0;
    train.status = 'stalled_coal';
    train.wagons[0].cargo = 'coal';
    train.wagons[0].amount = 10;
    runner.step(state, 0.1);
    expect(train.status).not.toBe('stalled_coal');
    expect(train.coal).toBeGreaterThan(0);
  });
});
