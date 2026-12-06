import { describe, expect, it } from 'vitest';
import { samplePedestrianSurfaceY } from '../../render/peopleMesh';
import { evaluateConductorCue } from '../conductor';
import { buildFirstStationBeside, buildTrainAtDepot, createTrainLine, placeBuilding } from '../economy';
import { elevationToY, hexToWorld, isStraightRailPair } from '../hex';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, planTrackPath } from '../trackBuilder';
import { createNewGame } from '../worldGen';

describe('Station Arrival Smoothness, Pedestrian Platform Surface & Chief Conductor', () => {
  it('stops cleanly at station center (segProgress = 0.5) without overshooting past it and snapping back', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    state.cash = 3000;
    mill.storage.iron = 200;
    mill.storage.timber = 200;

    const hub = buildFirstStationBeside(state, mill.hexKey).building!;
    const farHex = '3,0';
    const plan = planTrackPath(state, hub.hexKey, farHex, false);
    expect(plan.valid).toBe(true);
    commitTrackPlan(state, plan);
    const farStop = placeBuilding(state, 'train_stop', farHex).building!;

    const line = createTrainLine(state, 'Smooth Line');
    line.stops.push(
      { buildingId: hub.id, hexKey: hub.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: farStop.id, hexKey: farStop.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' }
    );
    const train = buildTrainAtDepot(state, hub.id, 'penydarren_1804', ['hopper'], line.id).train!;

    const runner = new SimulationRunner();
    let sawArrivalAtFarStop = false;
    let maxSegOnTargetHexWhileRunning = 0;
    let sawDepartureStartOnFarStop = false;

    for (let i = 0; i < 600; i++) {
      runner.step(state, 0.05);

      const activeStep = train.path[train.pathIndex];
      if (train.status === 'running' && activeStep?.hexKey === farStop.hexKey && train.currentStopIndex === 1) {
        if (train.segProgress > maxSegOnTargetHexWhileRunning) {
          maxSegOnTargetHexWhileRunning = train.segProgress;
        }
        // Train must NEVER cross past 0.50 on its arrival hex before stopping
        expect(train.segProgress).toBeLessThanOrEqual(0.501);
      }

      if (train.status === 'loading' && train.lastHexKey === farStop.hexKey) {
        sawArrivalAtFarStop = true;
        expect(train.segProgress).toBe(0.5);
        expect(train.speed).toBe(0);
      }

      if (sawArrivalAtFarStop && train.status === 'running' && train.currentStopIndex === 0 && activeStep?.hexKey === farStop.hexKey) {
        if (!sawDepartureStartOnFarStop) {
          sawDepartureStartOnFarStop = true;
          expect(train.segProgress).toBeGreaterThanOrEqual(0.5);
        }
      }
    }

    expect(sawArrivalAtFarStop).toBe(true);
    expect(maxSegOnTargetHexWhileRunning).toBeGreaterThan(0);
    expect(sawDepartureStartOnFarStop).toBe(true);
  });

  it('samples raised Y elevation when pedestrians step onto station platforms and building plinths', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    state.cash = 3000;
    mill.storage.iron = 200;
    mill.storage.timber = 200;

    // 1. Town Plaza (+0.032)
    const town = Object.values(state.buildings).find((b) => b.type === 'town')!;
    const townTile = state.tiles[town.hexKey]!;
    const townW = hexToWorld(townTile.q, townTile.r);
    const townBaseY = elevationToY(townTile.elevation);
    expect(samplePedestrianSurfaceY(state, townW.x + 0.15, townW.z + 0.15)).toBeCloseTo(townBaseY + 0.032, 4);

    // 2. Rotated Train Station Wooden Platform (+0.066) vs Ground Outside (+0)
    const hub = buildFirstStationBeside(state, mill.hexKey).building!;
    const stHex = '3,0';
    const stPlan = planTrackPath(state, hub.hexKey, stHex, false);
    expect(stPlan.valid).toBe(true);
    commitTrackPlan(state, stPlan);
    const station = placeBuilding(state, 'train_stop', stHex).building!;
    const stTile = state.tiles[stHex]!;
    const stW = hexToWorld(stTile.q, stTile.r);
    const stBaseY = elevationToY(stTile.elevation);
    let rotY = station.trackAxis !== undefined ? -(station.trackAxis * Math.PI) / 3 : 0;
    if (stTile.rails.length > 0 && !isStraightRailPair(stTile.rails[0].portA, stTile.rails[0].portB)) {
      const r = stTile.rails[0];
      const vx = Math.cos((r.portB * Math.PI) / 3) - Math.cos((r.portA * Math.PI) / 3);
      const vz = Math.sin((r.portB * Math.PI) / 3) - Math.sin((r.portA * Math.PI) / 3);
      rotY = -Math.atan2(vz, vx);
    }
    const platWx = stW.x + 0.365 * Math.sin(rotY);
    const platWz = stW.z + 0.365 * Math.cos(rotY);
    expect(samplePedestrianSurfaceY(state, platWx, platWz)).toBeCloseTo(stBaseY + 0.066, 4);
    expect(samplePedestrianSurfaceY(state, stW.x - 0.365 * Math.sin(rotY), stW.z - 0.365 * Math.cos(rotY))).toBeCloseTo(
      stBaseY,
      4
    );

    // 3. Smelter stone base (+0.082) & Coal Mine masonry foundation (+0.122)
    const flatHex = Object.values(state.tiles).find(
      (t) => t.elevation >= 1 && !t.buildingId && t.rails.length === 0 && t.resource === 'none'
    )!;
    placeBuilding(state, 'smelter', flatHex.key);
    const smW = hexToWorld(flatHex.q, flatHex.r);
    expect(samplePedestrianSurfaceY(state, smW.x + 0.25, smW.z)).toBeCloseTo(
      elevationToY(flatHex.elevation) + 0.082,
      4
    );

    const coalHex = Object.values(state.tiles).find((t) => !t.buildingId && t.resource === 'coal')!;
    placeBuilding(state, 'coal_mine', coalHex.key);
    const cmW = hexToWorld(coalHex.q, coalHex.r);
    expect(samplePedestrianSurfaceY(state, cmW.x, cmW.z + 0.22)).toBeCloseTo(
      elevationToY(coalHex.elevation) + 0.122,
      4
    );
  });

  it('prioritizes urgent stalls, broken lines, grand unveilings, and guide steps cleanly in Chief Conductor', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    state.cash = 3000;
    mill.storage.iron = 200;
    mill.storage.timber = 200;

    // Initial state -> Guide Step 1 in Ch 1
    const cueInit = evaluateConductorCue(state);
    expect(cueInit.mood).toBe('guide');
    expect(cueInit.isAlert).toBe(false);
    expect(cueInit.guideStep?.id).toBe('ch1_millbrook_stop');

    // Add a disconnected far stop on isolated track segment at '3,0'
    const hub = buildFirstStationBeside(state, mill.hexKey).building!;
    const farTile = state.tiles['3,0']!;
    farTile.rails.push({
      portA: 0,
      portB: 3,
      elevA: farTile.elevation,
      elevB: farTile.elevation,
      kind: 'flat',
      tier: 'iron',
    });
    const farStop = placeBuilding(state, 'train_stop', '3,0').building!;
    const line = createTrainLine(state, 'Broken Line');
    line.stops.push(
      { buildingId: hub.id, hexKey: hub.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: farStop.id, hexKey: farStop.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' }
    );
    const train = buildTrainAtDepot(state, hub.id, 'penydarren_1804', ['hopper'], line.id).train!;

    // Disconnected line triggers urgent track alert
    const cueBroken = evaluateConductorCue(state);
    expect(cueBroken.mood).toBe('urgent');
    expect(cueBroken.actionKind).toBe('open_lines');
    expect(cueBroken.isAlert).toBe(true);

    // Coal stall takes highest priority (#1 above broken line)
    train.status = 'stalled_coal';
    train.coal = 0;
    const cueStall = evaluateConductorCue(state);
    expect(cueStall.mood).toBe('urgent');
    expect(cueStall.actionKind).toBe('inspect_train');
    expect(cueStall.trainId).toBe(train.id);
    expect(cueStall.isAlert).toBe(true);

    // Fix train + connect line -> Grand Unveiling ready beats tip/guide when requirements met
    const track = planTrackPath(state, hub.hexKey, farStop.hexKey, false);
    expect(track.valid).toBe(true);
    commitTrackPlan(state, track);
    train.coal = train.maxCoal;
    train.status = 'running';
    placeBuilding(state, 'coal_mine', '4,-2');
    placeBuilding(state, 'iron_mine', '-3,-2');
    state.stats.totalDeliveredAll = 30;
    const cueUnveil = evaluateConductorCue(state);
    expect(cueUnveil.mood).toBe('celebrate');
    expect(cueUnveil.actionKind).toBe('trigger_unveiling');
    expect(cueUnveil.isAlert).toBe(true);
  });
});
