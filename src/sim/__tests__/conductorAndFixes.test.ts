import { describe, expect, it } from 'vitest';
import { samplePedestrianSurfaceY } from '../../render/peopleMesh';
import { findBestWorkshopPlot } from '../advisor';
import { evaluateConductorCue } from '../conductor';
import {
  addWagonToTrain,
  buildFirstStationBeside,
  buildTrainAtDepot,
  buyAndBuildTrainWithCash,
  buyDirectSupplyCargo,
  createTrainLine,
  grantChapter1CharterRescue,
  placeBuilding,
  sellDirectSupplyCargo,
  tickBuildingsProduction,
} from '../economy';
import { evaluateGuide } from '../guide';
import { elevationToY, hexToWorld, isStraightRailPair } from '../hex';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, getNetworkStock, planTrackPath } from '../trackBuilder';
import { diagnoseLineCargoFlow, fixLineCargoFlow, getTrainCarTransforms } from '../trains';
import { STARTER_COAL_HEX, STARTER_FOREST_HEX, STARTER_IRON_HEX, createNewGame } from '../worldGen';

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

  it('handles 4-resource Market exchange (Coal/Wood/Ore) & 1-click buy-and-build trains', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId]!;
    state.cash = 2500;
    rw.level = 2;
    const town = Object.values(state.buildings).find((b) => b.type === 'town')!;
    town.level = 2;
    rw.storage.iron = 40;
    rw.storage.timber = 40;
    rw.storage.coal = 40;

    buildFirstStationBeside(state, rw.hexKey);

    // Buy Ore & Wood directly on Market
    expect(buyDirectSupplyCargo(state, 'iron', 15).ok).toBe(true);
    expect(buyDirectSupplyCargo(state, 'timber', 10).ok).toBe(true);
    const netAfterBuy = getNetworkStock(state);
    expect(netAfterBuy.iron).toBeGreaterThanOrEqual(50);
    expect(netAfterBuy.timber).toBeGreaterThanOrEqual(45);

    // Direct sell converts raw commodity stock into Coin
    const preCash = state.cash;
    expect(sellDirectSupplyCargo(state, 'iron', 25).ok).toBe(true);
    expect(state.cash).toBeGreaterThan(preCash);

    // Atomic 1-click buy-missing-and-build train works cleanly when Ore/Wood/Coal are 0
    rw.storage.iron = 0;
    rw.storage.timber = 0;
    rw.storage.coal = 0;
    state.cash = 1000;
    const hub = Object.values(state.buildings).find((b) => b.type === 'train_stop')!;
    const atomicBuild = buyAndBuildTrainWithCash(state, hub.id, 'penydarren_1804', ['hopper', 'flatbed'], null);
    expect(atomicBuild.ok).toBe(true);
    expect(atomicBuild.train).toBeDefined();
    expect(atomicBuild.importedSummary).toBeDefined();
  });

  it('gives descriptive names to newly built stations beside mines and deposits', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId]!;
    state.cash = 3000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Pre-existing coal mine next to tracked hex -> station named "<Mine Name> Station"
    const coalHex = '4,-2';
    const mine = placeBuilding(state, 'coal_mine', coalHex).building!;
    const adjTrackHex = '3,-1';
    state.tiles[adjTrackHex].elevation = state.tiles[coalHex].elevation;
    state.tiles[adjTrackHex].rails.push({
      portA: 0,
      portB: 3,
      elevA: state.tiles[adjTrackHex].elevation,
      elevB: state.tiles[adjTrackHex].elevation,
      kind: 'flat',
      tier: 'iron',
    });
    const st = placeBuilding(state, 'train_stop', adjTrackHex).building!;
    expect(st.name).toBe(`${mine.name} Station`);

    // Station built BEFORE mine beside isolated iron deposit (-4,-2) -> "Iron Ore Siding #..."
    const ironHex = '-4,-2';
    const adjIronTrack = '-4,-1';
    state.tiles[adjIronTrack].elevation = state.tiles[ironHex].elevation;
    state.tiles[adjIronTrack].buildingId = null;
    state.tiles[adjIronTrack].resource = 'none';
    state.tiles[adjIronTrack].rails = [
      {
        portA: 0,
        portB: 3,
        elevA: state.tiles[adjIronTrack].elevation,
        elevB: state.tiles[adjIronTrack].elevation,
        kind: 'flat',
        tier: 'iron',
      },
    ];
    const ironSt = placeBuilding(state, 'train_stop', adjIronTrack).building!;
    expect(ironSt.name).toContain('Iron Ore Siding');
  });

  it('diagnoses and auto-fixes clogged multi-mine loop (Ingots filter on hub & shared-hopper starvation) so Iron and Ingots flow cleanly', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId]!;
    state.cash = 5000;
    rw.level = 2;
    rw.storage.iron = 120;
    rw.storage.timber = 120;
    rw.storage.coal = 80;

    const hub = buildFirstStationBeside(state, rw.hexKey).building!;

    // Connect Coal deposit (STARTER_COAL_HEX), Iron deposit (STARTER_IRON_HEX), Forest (STARTER_FOREST_HEX)
    const coalAdj = '3,-1';
    const ironAdj = '-2,-2';
    const forestAdj = '2,-3';
    for (const k of [coalAdj, ironAdj, forestAdj, '-1,-1', '1,-1', '2,-1', '-2,-1', '3,-3']) {
      if (state.tiles[k] && state.tiles[k].elevation === 0) state.tiles[k].elevation = 1;
    }
    expect(commitTrackPlan(state, planTrackPath(state, hub.hexKey, coalAdj, false)).ok).toBe(true);
    expect(commitTrackPlan(state, planTrackPath(state, hub.hexKey, ironAdj, false)).ok).toBe(true);
    expect(commitTrackPlan(state, planTrackPath(state, coalAdj, forestAdj, false)).ok).toBe(true);

    const coalStop = placeBuilding(state, 'train_stop', coalAdj).building!;
    const coalMine = placeBuilding(state, 'coal_mine', STARTER_COAL_HEX).building!;
    coalMine.storage.coal = 60;
    const ironStop = placeBuilding(state, 'train_stop', ironAdj).building!;
    const ironMine = placeBuilding(state, 'iron_mine', STARTER_IRON_HEX).building!;
    ironMine.storage.iron = 60;
    const timberStop = placeBuilding(state, 'train_stop', forestAdj).building!;
    const camp = placeBuilding(state, 'lumber_camp', STARTER_FOREST_HEX).building!;
    camp.storage.timber = 60;

    const plotSm = findBestWorkshopPlot(state)!;
    const smelter = placeBuilding(state, 'smelter', plotSm).building!;
    expect(smelter).toBeDefined();

    const ironStorage = Object.values(state.buildings).find((b) => b.name === 'Iron Rail Storage')!;
    const ironStorageStop = ironStop; // at '-2,-2', adjacent to '-1,-2' Iron Rail Storage & '-3,-2' Iron Mine

    const line = createTrainLine(state, 'Coal Mine #1 -> Millbrook');
    line.stops.push(
      { buildingId: ironStop.id, hexKey: ironStop.hexKey, action: 'load', cargoFilter: 'iron', waitMode: 'brief' },
      { buildingId: ironStorageStop.id, hexKey: ironStorageStop.hexKey, action: 'unload', cargoFilter: 'iron', waitMode: 'brief' },
      { buildingId: hub.id, hexKey: hub.hexKey, action: 'both', cargoFilter: 'ingots', waitMode: 'brief' },
      { buildingId: coalStop.id, hexKey: coalStop.hexKey, action: 'load', cargoFilter: 'coal', waitMode: 'brief' },
      { buildingId: timberStop.id, hexKey: timberStop.hexKey, action: 'load', cargoFilter: 'timber', waitMode: 'brief' }
    );
    void ironStorage;
    const train = buildTrainAtDepot(state, hub.id, 'penydarren_1804', ['hopper', 'hopper', 'flatbed'], line.id).train!;
    expect(train).toBeDefined();

    // Recreate player's exact stuck stockpile state: 6 Iron, 1 Ingot, 475 Plates, 226 Parts
    for (const b of Object.values(state.buildings)) b.storage.iron = b.type === 'iron_mine' ? 60 : 0;
    rw.storage.iron = 6;
    rw.storage.ingots = 1;
    rw.storage.plates = 475;
    rw.storage.parts = 226;

    // 1. Diagnose flags clogged cargo AND Chief Conductor urgently points to auto-fix!
    const diagBefore = diagnoseLineCargoFlow(state, line);
    expect(diagBefore.ok).toBe(false);
    expect(diagBefore.fixable).toBe(true);
    const cue = evaluateConductorCue(state);
    expect(cue.mood).toBe('urgent');
    expect(cue.actionKind).toBe('fix_line_flow');
    expect(cue.lineId).toBe(line.id);

    // 2. Apply 1-click Auto-Fix -> fixes Millbrook filter & separates Coal Mine -> Iron Mine with Hub return!
    const fixed = fixLineCargoFlow(state, line.id);
    expect(fixed.ok).toBe(true);
    expect(diagnoseLineCargoFlow(state, line).ok).toBe(true);
    expect(line.stops.some((s) => s.hexKey === hub.hexKey && s.action === 'both' && s.cargoFilter === 'any')).toBe(true);

    // 3. Run simulation: 3-wagon train now unloads Coal at Millbrook, fetches real Iron, and Smelter produces > 4 Ingots!
    const runner = new SimulationRunner();
    for (let i = 0; i < 650; i++) {
      runner.step(state, 0.1);
    }
    const netAfter = getNetworkStock(state);
    expect(train.coal).toBeGreaterThan(0);
    expect(netAfter.iron).toBeGreaterThanOrEqual(16);
    expect(netAfter.ingots).toBeGreaterThanOrEqual(4);
  });

  it('keeps coach passengers excluded from legacy warehouse limits while supporting Yard & Coach metrics', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId]!;
    state.cash = 3000;
    rw.storage.iron = 100;
    rw.storage.timber = 100;
    rw.storage.coal = 100;
    state.currentEraIndex = 2;

    buildFirstStationBeside(state, rw.hexKey);
    for (let i = 0; i < 10; i++) {
      tickBuildingsProduction(state, 1);
    }
    expect(rw.storage.passengers).toBeGreaterThan(12);
    expect(getNetworkStock(state).coal).toBe(100);
  });

  it('keeps 1-hex starter trains physically on station rails and requires track extension for 3+ wagons', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId]!;
    const station = buildFirstStationBeside(state, rw.hexKey).building!;

    // 1. Starter 2-wagon train fits cleanly within the single-hex station rail segment
    const res2 = buildTrainAtDepot(state, station.id, 'penydarren_1804', ['hopper', 'flatbed'], null);
    expect(res2.ok).toBe(true);
    const train = res2.train!;

    const stTile = state.tiles[station.hexKey]!;
    const center = hexToWorld(stTile.q, stTile.r);
    const cars = getTrainCarTransforms(state, train);
    expect(cars).toHaveLength(3);
    for (const c of cars) {
      // Every locomotive/wagon must stay within the 1-hex station rail span (radius <= 0.92 around center)
      expect(Math.hypot(c.x - center.x, c.z - center.z)).toBeLessThanOrEqual(0.92);
    }

    // 2. Adding a 3rd wagon on an isolated 1-hex station is disallowed
    state.cash = 3000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;
    rw.storage.coal = 200;
    const blockedAdd = addWagonToTrain(state, train.id, 'hopper');
    expect(blockedAdd.ok).toBe(false);
    expect(blockedAdd.reason).toContain('Extend track');

    // 3. Extend track behind & beyond station -> trailing cars follow track & 3+ wagons are allowed
    expect(commitTrackPlan(state, planTrackPath(state, station.hexKey, '2,-1')).ok).toBe(true);
    expect(addWagonToTrain(state, train.id, 'hopper').ok).toBe(true);
    expect(train.wagons).toHaveLength(3);
  });

  it('protects Chapter 1 budget from extra wagon purchases and rescues stuck Chapter 1 saves', () => {
    const state = createNewGame(4207);
    const rw = state.buildings[state.railworksId]!;
    const station = buildFirstStationBeside(state, rw.hexKey).building!;
    expect(commitTrackPlan(state, planTrackPath(state, station.hexKey, '2,-1')).ok).toBe(true);
    const t1 = buildTrainAtDepot(state, station.id, 'penydarren_1804', ['hopper', 'flatbed'], null).train!;

    // Trying to buy extra wagons before Coal Mine + Line #1 is running is blocked to protect Ch 1 funds
    const extraWagon = addWagonToTrain(state, t1.id, 'hopper');
    expect(extraWagon.ok).toBe(false);
    expect(extraWagon.reason).toContain('Reserved for Chapter 1');

    // Simulate an already-stuck player (0 cash/iron before building Coal Mine): Conductor surfaces Charter Rescue & fixes it
    state.cash = 0;
    const stuckCue = evaluateConductorCue(state);
    expect(stuckCue.mood).toBe('urgent');
    expect(stuckCue.actionKind).toBe('grant_ch1_rescue');
    expect(stuckCue.rescueCost).toBeDefined();

    grantChapter1CharterRescue(state, stuckCue.rescueCost!);
    expect(evaluateConductorCue(state).actionKind).not.toBe('grant_ch1_rescue');
  });

  it('separates Chapter 1 guide into atomic 1-task steps with exact tool highlights', () => {
    const state = createNewGame(4207);
    const g = evaluateGuide(state);
    const ch1Ids = g.chapters[0].steps.map((s) => s.id);
    expect(ch1Ids).toEqual([
      'ch1_millbrook_stop',
      'ch1_connect_timber_yard',
      'ch1_coal_track',
      'ch1_coal_stop',
      'ch1_coal_mine',
      'ch1_first_train',
      'ch1_first_line',
    ]);
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_millbrook_stop')?.actionKind).toBe('build_first_station');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_connect_timber_yard')?.highlightTool).toBe('track');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_connect_timber_yard')?.frameHexKeys).toContain('1,0');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_coal_track')?.actionKind).toBe('track');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_coal_stop')?.actionKind).toBe('build_stop');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_coal_stop')?.highlightBuildType).toBe('train_stop');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_coal_mine')?.actionKind).toBe('build_coal_mine');
    expect(g.chapters[0].steps.find((s) => s.id === 'ch1_coal_mine')?.highlightBuildType).toBe('coal_mine');
    expect(g.chapters[1].steps[0].id).toBe('ch2_connect_iron_yard');
  });
});
