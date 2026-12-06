import { describe, expect, it } from 'vitest';
import { buildFirstStationBeside, buildTrainAtDepot, createTrainLine, placeBuilding } from '../economy';
import { claimCompletedChapterRewards, claimCompletedStepRewards, evaluateGuide } from '../guide';
import { deserializeGame, hasSavedGame, loadGame, saveGame, serializeGame } from '../persistence';
import { buildSignalBlocks, canTrainEnterHex, computeBlockOccupancy } from '../signaling';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, planAutoConnectToHex, planTrackPath, upgradeTrackToSteel } from '../trackBuilder';
import {
  diagnoseLineConnectivity,
  emergencyTowTrain,
  emitEvent,
  getEmergencyTowFee,
  getTrainCarTransforms,
  updateMilestoneProgress,
} from '../trains';
import { createNewGame } from '../worldGen';
import { createStarterNetworkState } from './testHelpers';

describe('simulation', () => {
  it('runs the live starter coal shuttle and delivers coal to Central Railworks', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    const rw = state.buildings[state.railworksId];
    const startCoal = rw.storage.coal;

    // Step 25 seconds of simulation
    for (let i = 0; i < 250; i++) {
      runner.step(state, 0.1);
    }

    expect(state.stats.deliveredToRailworks.coal).toBeGreaterThan(0);
    expect(rw.storage.coal).toBeGreaterThan(startCoal - 15);
  });

  it('stalls a train when coal or water hits 0 and recovers via Emergency Tow', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    const train = Object.values(state.trains)[0];

    train.coal = 0.05;
    for (let i = 0; i < 20; i++) {
      runner.step(state, 0.1);
    }
    expect(train.status).toBe('stalled_coal');
    expect(train.speed).toBe(0);

    const tow = emergencyTowTrain(state, train.id);
    expect(tow.ok).toBe(true);
    expect(train.status).toBe('running');
    expect(train.coal).toBeGreaterThan(10);
    expect(train.lastHexKey).toBe('0,0');
  });

  it('supplies highland water tower via Water Tanker and refuels trains', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    // Give plenty of resources for test setup
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Build flat track west (-1,0)..(-3,0) and make (-3,0) a dry Foothill hex
    for (const k of ['-1,0', '-2,0', '-3,0']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    // Ensure (-3,0) neighbors are dry land so the water tower starts dry
    for (const k of ['-2,-1', '-3,-1', '-4,0', '-4,1', '-3,1']) {
      if (state.tiles[k] && state.tiles[k].elevation === 0) state.tiles[k].elevation = 1;
    }
    const plan = planTrackPath(state, '0,0', '-3,0');
    expect(commitTrackPlan(state, plan).ok).toBe(true);

    // Elevate (-3,0) rail to foothill height for highland water test
    state.tiles['-3,0'].elevation = 2;
    const towerRes = placeBuilding(state, 'water_tower', '-3,0');
    expect(towerRes.ok).toBe(true);
    const tower = towerRes.building!;
    expect(tower.storage.water).toBe(0);

    // Create Water Tanker line Railworks -> Water Tower
    const wLine = createTrainLine(state, 'Water Line');
    wLine.stops.push(
      { buildingId: rw.id, hexKey: rw.hexKey, action: 'load', cargoFilter: 'water', waitMode: 'brief' },
      { buildingId: tower.id, hexKey: tower.hexKey, action: 'unload', cargoFilter: 'water', waitMode: 'brief' }
    );
    const spawned = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['tanker'], wLine.id, 'Water Carrier');
    expect(spawned.ok).toBe(true);

    for (let i = 0; i < 180; i++) {
      runner.step(state, 0.1);
    }

    expect(tower.storage.water).toBeGreaterThan(0);
    expect(state.stats.deliveredHighlandWater).toBeGreaterThan(0);
  });

  it('prevents opposing trains from entering the same single-track corridor', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 2000;
    rw.storage.iron = 100;
    rw.storage.timber = 100;

    // Starter train is at 1,0 moving east along corridor 1,0 -> 2,0 -> 3,0
    const lineId = Object.keys(state.lines)[0];
    const train2Res = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], lineId, 'Train 2');
    expect(train2Res.ok).toBe(true);
    const train2 = train2Res.train!;
    // Place train2 at 4,0 heading west into 3,0 (opposite direction to train1 at 1,0)
    train2.lastHexKey = '4,0';

    const sigIdx = buildSignalBlocks(state);
    const occ = computeBlockOccupancy(state, sigIdx);
    const allowed = canTrainEnterHex(state, sigIdx, occ, train2, '3,0');
    expect(allowed).toBe(false);
  });

  it('round-trips game state through JSON serialization', () => {
    const state = createStarterNetworkState(4207);
    const json = serializeGame(state);
    const restored = deserializeGame(json);
    expect(restored).not.toBeNull();
    expect(restored!.seed).toBe(4207);
    expect(restored!.cash).toBe(state.cash);
    expect(Object.keys(restored!.trains).length).toBe(1);
    expect(Object.keys(restored!.buildings).length).toBe(Object.keys(state.buildings).length);
  });

  it('diagnoses line connectivity and recovers from no_route when track is connected', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    // Create isolated track & stop at (-3,0) without connecting (-1,0)
    for (const k of ['-1,0', '-2,0', '-3,0']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    state.tiles['-3,0'].rails.push({ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' });
    const stopRes = placeBuilding(state, 'train_stop', '-3,0');
    expect(stopRes.ok).toBe(true);
    const stop = stopRes.building!;

    const line = createTrainLine(state, 'West Test');
    line.stops.push(
      { buildingId: stop.id, hexKey: stop.hexKey, action: 'load', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: rw.id, hexKey: rw.hexKey, action: 'unload', cargoFilter: 'any', waitMode: 'brief' }
    );
    expect(diagnoseLineConnectivity(state, line).ok).toBe(false);

    const trainRes = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], line.id, 'West Runner');
    expect(trainRes.ok).toBe(true);
    const train = trainRes.train!;

    runner.step(state, 0.1);
    expect(train.status).toBe('no_route');

    // Now connect track from (0,0) to (-3,0)
    const plan = planTrackPath(state, '0,0', '-3,0');
    expect(commitTrackPlan(state, plan).ok).toBe(true);
    expect(diagnoseLineConnectivity(state, line).ok).toBe(true);

    // Advance past 1s retry timer and confirm train resumes running
    for (let i = 0; i < 15; i++) {
      runner.step(state, 0.1);
    }
    expect(train.status).toBe('running');
  });

  it('completes Milestones 1 & 2, unlocks Steel Rails & 2-8-0 Freight, and earns Town Cash', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 250;
    rw.storage.timber = 250;

    // 1. Milestone 1 via Iron/Timber stats
    expect(state.unlocked.steelRails).toBe(false);
    state.stats.deliveredToRailworks.iron = 25;
    state.stats.deliveredToRailworks.timber = 20;
    updateMilestoneProgress(state);
    expect(state.unlocked.steelRails).toBe(true);
    expect(state.activeMilestoneIndex).toBe(1);

    // 2. Deliver coal directly to a Town stop to earn cash & unlock Milestone 2
    const town = Object.values(state.buildings).find((b) => b.type === 'town')!;
    const townHex = state.tiles[town.hexKey];
    // Place a straight flat track + stop right beside the town (using neighbor 0)
    const nbStopKey = `${townHex.q + 1},${townHex.r}`;
    for (const k of ['-1,0', '-2,0', '-3,0', nbStopKey]) {
      if (state.tiles[k]) {
        state.tiles[k].elevation = 1;
        state.tiles[k].buildingId = null;
        state.tiles[k].rails = [];
      }
    }
    const plan = planTrackPath(state, '0,0', nbStopKey);
    expect(commitTrackPlan(state, plan).ok).toBe(true);
    const townStop = placeBuilding(state, 'train_stop', nbStopKey).building!;

    const townLine = createTrainLine(state, 'Town Coal');
    townLine.stops.push(
      { buildingId: rw.id, hexKey: rw.hexKey, action: 'load', cargoFilter: 'coal', waitMode: 'brief' },
      { buildingId: townStop.id, hexKey: townStop.hexKey, action: 'unload', cargoFilter: 'coal', waitMode: 'brief' }
    );
    const tTown = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper', 'hopper', 'hopper'], townLine.id)!.train!;
    rw.storage.coal = 120;
    const cashBefore = state.cash;

    for (let i = 0; i < 320; i++) {
      runner.step(state, 0.1);
    }

    expect(state.cash).toBeGreaterThan(cashBefore);
    expect(state.stats.deliveredToTowns.coal).toBeGreaterThanOrEqual(40);

    // Finish Milestone 2 threshold
    state.stats.deliveredToTowns.coal = 65;
    updateMilestoneProgress(state);
    expect(state.unlocked.freight280).toBe(true);
    expect(tTown.id).toBeTruthy();
  });

  it('models grade physics, steel rail speed boost, car transforms, water stall tow, and runner speed controls', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 250;
    rw.storage.timber = 250;
    rw.storage.coal = 250;
    state.unlocked.steelRails = true;
    state.unlocked.freight280 = true;
    state.currentEraIndex = 6; // Unlock Tank 0-4-0, 4-4-0, 2-8-0, and 4-6-2 for multi-era benchmark

    // Test pause (0x) and 2x speed
    const t0 = state.time;
    state.speedMultiplier = 0;
    runner.step(state, 0.1);
    expect(state.time).toBe(t0);
    state.speedMultiplier = 2;
    runner.step(state, 0.1);
    expect(state.time).toBeCloseTo(t0 + 0.2, 5);
    state.speedMultiplier = 1;

    // Build a steep ramp on (-1,0) up to elev 2 at (-2,0)
    for (const k of ['-1,0', '-2,0']) {
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    state.tiles['-1,0'].elevation = 1;
    state.tiles['-2,0'].elevation = 2;
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-2,0', false)).ok).toBe(true);

    // Compare tank_040 vs freight_280 with 3 loaded hoppers on steep ramp (-1,0)
    const line = createTrainLine(state, 'Hill Climb');
    line.stops.push({ buildingId: rw.id, hexKey: rw.hexKey, action: 'load', cargoFilter: 'coal', waitMode: 'brief' });

    const light = buildTrainAtDepot(state, rw.id, 'tank_040', ['hopper', 'hopper', 'hopper'], line.id)!.train!;
    const heavy = buildTrainAtDepot(state, rw.id, 'freight_280', ['hopper', 'hopper', 'hopper'], line.id)!.train!;
    for (const tr of [light, heavy]) {
      tr.wagons.forEach((w) => {
        w.cargo = 'coal';
        w.amount = 20;
      });
      tr.status = 'running';
      tr.path = [
        { hexKey: '-1,0', inPort: 0, outPort: 3, elevIn: 1, elevOut: 2, length: 1.8 },
        { hexKey: '-2,0', inPort: 0, outPort: 3, elevIn: 2, elevOut: 2, length: 1.73 },
      ];
      tr.pathIndex = 0;
      tr.segProgress = 0.05;
    }

    // Check car transforms include Tender for road engines (freight_280, american_440, pacific_462) vs no tender for tank_040
    expect(getTrainCarTransforms(state, light)).toHaveLength(4);
    expect(getTrainCarTransforms(state, heavy)).toHaveLength(5);
    const millTown = Object.values(state.buildings).find((b) => b.type === 'town')!;
    millTown.level = 2;
    const amer = buildTrainAtDepot(state, rw.id, 'american_440', ['boxcar'], line.id)!;
    expect(amer.ok).toBe(true);
    expect(getTrainCarTransforms(state, amer.train!)).toHaveLength(3); // Loco + Tender + Boxcar
    millTown.level = 4;
    const pacific = buildTrainAtDepot(state, rw.id, 'pacific_462', ['boxcar'], line.id)!;
    expect(pacific.ok).toBe(true);
    expect(getTrainCarTransforms(state, pacific.train!)).toHaveLength(3); // Loco + Tender + Boxcar

    for (let i = 0; i < 6; i++) {
      runner.step(state, 0.05);
    }
    expect(heavy.speed).toBeGreaterThan(light.speed);

    // Steel rail boost while heavy is still climbing (-1,0)
    const speedOnIron = heavy.speed;
    expect(upgradeTrackToSteel(state, '-1,0').ok).toBe(true);
    for (let i = 0; i < 8; i++) {
      runner.step(state, 0.05);
    }
    expect(heavy.speed).toBeGreaterThan(speedOnIron);

    // Water stall + Emergency Tow to nearer Branch Depot
    for (const k of ['-3,0', '-4,0']) {
      state.tiles[k].elevation = 2;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    expect(commitTrackPlan(state, planTrackPath(state, '-2,0', '-4,0')).ok).toBe(true);
    const branchDepot = placeBuilding(state, 'depot', '-4,0').building!;
    light.lastHexKey = '-3,0'; // Closer to Branch Depot (-4,0) than Central Railworks (0,0)
    light.path = [{ hexKey: '-3,0', inPort: 0, outPort: 3, elevIn: 2, elevOut: 2, length: 1.73 }];
    light.pathIndex = 0;
    light.water = 0.02;
    light.coal = 40;
    for (let i = 0; i < 10; i++) {
      runner.step(state, 0.1);
    }
    expect(light.status).toBe('stalled_water');
    expect(getEmergencyTowFee(state, light)).toBeGreaterThanOrEqual(40);
    const tow = emergencyTowTrain(state, light.id);
    expect(tow.depotName).toBe(branchDepot.name); // Closer than Central Railworks

    // Persistence helpers & event buffer cap
    for (let i = 0; i < 45; i++) emitEvent(state, 'delivery', `msg ${i}`);
    expect(state.events.length).toBeLessThanOrEqual(40);
    expect(deserializeGame('not json')).toBeNull();
    expect(deserializeGame(JSON.stringify({ version: 999 }))).toBeNull();
    expect(hasSavedGame()).toBe(false);
    expect(saveGame(state)).toBe(false); // Node environment has no localStorage
    expect(loadGame()).toBeNull();
  });

  it('supports full from-scratch quick-start progression, ingot delivery, and legacy save migration', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const millbrook = state.buildings[state.railworksId];

    // Guide starts completely fresh on Ch1 with all steps unfinished
    const g0 = evaluateGuide(state);
    expect(g0.activeChapterIndex).toBe(0);
    expect(g0.chapters[0].steps.every((s) => !s.done)).toBe(true);

    // 1. Build first Train Station in Millbrook at (0,-1)
    const firstSt = buildFirstStationBeside(state, millbrook.hexKey);
    expect(firstSt.ok).toBe(true);
    const millStop = firstSt.building!;
    expect(evaluateGuide(state).chapters[0].steps[0].done).toBe(true);
    expect(claimCompletedStepRewards(state).some((r) => r.stepId === 'ch1_millbrook_stop')).toBe(true);

    // 2. Buy first Train (Pen-y-darren + Hopper + Flatbed) at Millbrook Station; Era 2 Rocket & Coaches stay locked until unveiled
    const firstTrainRes = buildTrainAtDepot(state, millStop.id, 'penydarren_1804', ['hopper', 'flatbed'], null, 'Pioneer Mix');
    expect(firstTrainRes.ok).toBe(true);
    expect(evaluateGuide(state).chapters[0].steps[1].done).toBe(true);
    claimCompletedStepRewards(state);
    const futureEraEarly = buildTrainAtDepot(state, millStop.id, 'rocket_1829', ['coach'], null, 'Too Soon');
    expect(futureEraEarly.ok).toBe(false);

    // 3. Connect tracks passing alongside Iron Rail Storage (-1,-2) and Railway Sleepers Yard (1,0)
    expect(evaluateGuide(state).chapters[0].steps[2].id).toBe('ch1_connect_iron_yard');
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '-1,-1')).ok).toBe(true);
    expect(evaluateGuide(state).chapters[0].steps[2].done).toBe(true);
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '1,-1')).ok).toBe(true);
    expect(evaluateGuide(state).chapters[0].steps[3].done).toBe(true);
    claimCompletedStepRewards(state);

    // 4. Guide targets deterministic Coal deposit (4,-2) separately for Track -> Station -> Mine
    expect(evaluateGuide(state).chapters[0].steps[4].focusHexKey).toBe('4,-2');
    const autoCoal = planAutoConnectToHex(state, '4,-2', true);
    expect(autoCoal).not.toBeNull();
    expect(autoCoal!.targetHexKey).toBe('3,-1');
    expect(commitTrackPlan(state, autoCoal!.plan).ok).toBe(true);
    expect(evaluateGuide(state).chapters[0].steps[4].done).toBe(true);
    expect(evaluateGuide(state).chapters[0].steps[5].done).toBe(false);
    const coalStopRes = placeBuilding(state, 'train_stop', autoCoal!.targetHexKey);
    expect(coalStopRes.ok).toBe(true);
    const coalStop = coalStopRes.building!;
    expect(evaluateGuide(state).chapters[0].steps[5].done).toBe(true);
    claimCompletedStepRewards(state);

    const coalMineRes = placeBuilding(state, 'coal_mine', '4,-2');
    expect(coalMineRes.ok).toBe(true);
    const coalMine = coalMineRes.building!;
    expect(coalMine.type).toBe('coal_mine');
    expect(evaluateGuide(state).chapters[0].steps[6].done).toBe(true);
    claimCompletedStepRewards(state);
    expect(state.cash).toBeGreaterThan(0);

    // 5. Start first Freight Line and assign the train -> Chapter 1 complete and hauls Coal for profit!
    const line1 = createTrainLine(state, 'Millbrook Coal');
    line1.stops.push(
      { buildingId: coalStop.id, hexKey: coalStop.hexKey, action: 'load', cargoFilter: 'coal', waitMode: 'brief' },
      { buildingId: millStop.id, hexKey: millStop.hexKey, action: 'unload', cargoFilter: 'coal', waitMode: 'brief' }
    );
    firstTrainRes.train!.lineId = line1.id;
    firstTrainRes.train!.status = 'running';

    expect(evaluateGuide(state).chapters[0].completed).toBe(true);
    const cashPreClaim = state.cash;
    const rewards = claimCompletedChapterRewards(state);
    expect(rewards.some((r) => r.chapterIndex === 0)).toBe(true);
    expect(state.cash).toBeGreaterThan(cashPreClaim);

    const cashBeforeFirstHaul = state.cash;
    for (let i = 0; i < 240; i++) {
      runner.step(state, 0.1);
    }
    expect(state.stats.deliveredToTowns.coal + state.stats.deliveredToRailworks.coal).toBeGreaterThan(0);
    expect(state.cash).toBeGreaterThan(cashBeforeFirstHaul);

    // 6. Test Town-to-Town Passenger Coach Express with Speed Bonus (1829 Rocket vs slow baseline)
    state.cash = 2000;
    millbrook.storage.iron = 200;
    millbrook.storage.timber = 200;
    millbrook.storage.coal = 200;
    millbrook.storage.passengers = 20;
    state.currentEraIndex = 2;
    state.tiles['-1,0'].elevation = 1;
    state.tiles['-1,0'].buildingId = null;
    state.tiles['-1,0'].rails = [];
    state.tiles['-2,0'].elevation = 1;
    state.tiles['-2,0'].buildingId = null;
    state.tiles['-2,0'].rails = [];
    const westTownId = `bld_${state.nextId++}`;
    state.buildings[westTownId] = {
      id: westTownId,
      type: 'town',
      hexKey: '-2,0',
      name: 'Westbrook',
      level: 1,
      storage: { coal: 0, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 20, livestock: 0 },
      capacity: 150,
      totalDelivered: 0,
    };
    state.tiles['-2,0'].buildingId = westTownId;
    expect(commitTrackPlan(state, planTrackPath(state, '-1,-1', '-1,0')).ok).toBe(true);
    const westStop = placeBuilding(state, 'train_stop', '-1,0').building!;
    const exprLine = createTrainLine(state, 'Passenger Express');
    exprLine.stops.push(
      { buildingId: millStop.id, hexKey: millStop.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: westStop.id, hexKey: westStop.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' }
    );
    const expressTrain = buildTrainAtDepot(state, millStop.id, 'rocket_1829', ['coach'], exprLine.id, 'Rocket Express').train!;
    const cashBeforeExpress = state.cash;
    for (let i = 0; i < 200; i++) {
      runner.step(state, 0.1);
    }
    expect(state.stats.deliveredToTowns.passengers).toBeGreaterThan(0);
    expect(state.cash).toBeGreaterThan(cashBeforeExpress);
    expect(expressTrain.id).toBeTruthy();

    // Legacy v1 save migration backfills ingots, plates, parts, pendingVillages, guideCompletedChapters, guideCompletedSteps
    const legacyRaw = JSON.parse(serializeGame(state)) as Record<string, unknown>;
    delete legacyRaw.pendingVillages;
    delete legacyRaw.guideCompletedChapters;
    delete legacyRaw.guideCompletedSteps;
    const legacyStats = legacyRaw.stats as Record<string, unknown>;
    delete legacyStats.platesProduced;
    delete legacyStats.partsProduced;
    const legacyBlds = legacyRaw.buildings as Record<string, { storage: Record<string, unknown> }>;
    for (const b of Object.values(legacyBlds)) {
      delete b.storage.ingots;
      delete b.storage.plates;
      delete b.storage.parts;
    }
    const migrated = deserializeGame(JSON.stringify(legacyRaw));
    expect(migrated).not.toBeNull();
    expect(Array.isArray(migrated!.pendingVillages)).toBe(true);
    expect(Array.isArray(migrated!.guideCompletedChapters)).toBe(true);
    expect(Array.isArray(migrated!.guideCompletedSteps)).toBe(true);
    expect(migrated!.buildings[migrated!.railworksId].storage.ingots).toBe(0);
    expect(migrated!.buildings[migrated!.railworksId].storage.plates).toBe(0);
    expect(migrated!.buildings[migrated!.railworksId].storage.parts).toBe(0);
    expect(migrated!.stats.platesProduced).toBe(0);
    expect(migrated!.stats.partsProduced).toBe(0);
  });

  it('keeps Chapter 1 affordable and completable even when building the Mine before the Deposit Station', () => {
    const state = createNewGame(4207);
    const millbrook = state.buildings[state.railworksId];

    const firstSt = buildFirstStationBeside(state, millbrook.hexKey);
    expect(firstSt.ok).toBe(true);
    const millStop = firstSt.building!;
    claimCompletedStepRewards(state);

    const tr = buildTrainAtDepot(state, millStop.id, 'penydarren_1804', ['hopper', 'flatbed'], null, 'Starter');
    expect(tr.ok).toBe(true);
    claimCompletedStepRewards(state);

    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '-1,-1')).ok).toBe(true);
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '1,-1')).ok).toBe(true);
    claimCompletedStepRewards(state);

    // Build Iron Mine BEFORE track & station at the deposit
    const mineRes = placeBuilding(state, 'iron_mine', '-3,-2');
    expect(mineRes.ok).toBe(true);
    claimCompletedStepRewards(state);

    const autoConn = planAutoConnectToHex(state, '-3,-2', true);
    expect(autoConn).not.toBeNull();
    expect(commitTrackPlan(state, autoConn!.plan).ok).toBe(true);
    const stopRes = placeBuilding(state, 'train_stop', autoConn!.targetHexKey);
    expect(stopRes.ok).toBe(true);
    claimCompletedStepRewards(state);

    const line = createTrainLine(state, 'Mine First Line');
    line.stops.push(
      { buildingId: stopRes.building!.id, hexKey: stopRes.building!.hexKey, action: 'load', cargoFilter: 'iron', waitMode: 'brief' },
      { buildingId: millStop.id, hexKey: millStop.hexKey, action: 'unload', cargoFilter: 'iron', waitMode: 'brief' }
    );
    tr.train!.lineId = line.id;
    tr.train!.status = 'running';

    expect(evaluateGuide(state).chapters[0].completed).toBe(true);
    expect(state.cash).toBeGreaterThanOrEqual(0);
  });
});
