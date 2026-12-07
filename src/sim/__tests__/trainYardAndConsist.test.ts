import { describe, expect, it } from 'vitest';
import { compareConsists, evaluateConsistPerformance } from '../consistEval';
import {
  buildTrainAtDepot,
  coupleWagonFromYard,
  dispatchTrainFromYard,
  ensurePermanentEngineWorks,
  getLineWagonRecommendation,
  getTrainTelemetry,
  getWagonTelemetry,
  getYardCapacity,
  manufactureLocomotiveToYard,
  manufactureWagonToYard,
  parkTrainInYard,
  placeBuilding,
  removeWagonFromTrain,
  reorderTrainWagon,
  scrapYardWagon,
  sendTrainToYard,
  transferWagonBetweenTrains,
  uncoupleWagonToYard,
  upgradeBuilding,
} from '../economy';
import { deserializeGame, serializeGame } from '../persistence';
import { buildSignalBlocks, computeBlockOccupancy } from '../signaling';
import { SimulationRunner } from '../simulation';
import { diagnoseLineCargoFlow } from '../trains';
import { STARTER_WORKSHOP_HEX } from '../worldGen';
import { createStarterNetworkState } from './testHelpers';

describe('Engine Yard Stalls, Rolling Stock Pool & Consist Comparison', () => {
  it('starts with default Millbrook shed capacity and expands when Engine Yard & Stalls are built and upgraded', () => {
    const state = createStarterNetworkState();
    const baseCap = getYardCapacity(state);
    expect(baseCap.maxLocoStalls).toBe(2);
    expect(baseCap.maxWagonStalls).toBe(6);

    // Place track at (2,0) if not occupied, then place a depot there
    state.cash += 1000;
    const rw = state.buildings[state.railworksId];
    rw.storage.iron += 40;
    rw.storage.timber += 40;
    rw.storage.plates += 40;
    rw.storage.parts += 40;

    const placed = placeBuilding(state, 'depot', '2,0');
    expect(placed.ok).toBe(true);
    expect(placed.building).toBeTruthy();

    const afterPlaceCap = getYardCapacity(state);
    expect(afterPlaceCap.maxLocoStalls).toBe(4);
    expect(afterPlaceCap.maxWagonStalls).toBe(10);

    const up = upgradeBuilding(state, placed.building!.id);
    expect(up.ok).toBe(true);
    const afterUpCap = getYardCapacity(state);
    expect(afterUpCap.maxLocoStalls).toBe(6);
    expect(afterUpCap.maxWagonStalls).toBe(14);
  });

  it('manufactures locomotives & wagons into yard stalls and freely couples/uncouples wagons across trains', () => {
    const state = createStarterNetworkState();
    state.cash = 2000;
    const rw = state.buildings[state.railworksId];
    rw.storage.iron = 100;
    rw.storage.timber = 100;
    rw.storage.ingots = 40;
    rw.storage.plates = 40;
    rw.storage.parts = 40;

    const existingIds = Object.keys(state.trains);
    expect(existingIds.length).toBeGreaterThanOrEqual(1);
    const firstTrainId = existingIds[0];

    const locoRes = manufactureLocomotiveToYard(state, 'penydarren_1804');
    expect(locoRes.ok).toBe(true);
    const secondTrain = locoRes.train!;
    expect(secondTrain.parkedInYard).toBe(true);
    expect(secondTrain.status).toBe('parked');
    expect(secondTrain.wagons).toHaveLength(0);

    const wag1 = manufactureWagonToYard(state, 'hopper');
    const wag2 = manufactureWagonToYard(state, 'flatbed');
    expect(wag1.ok).toBe(true);
    expect(wag2.ok).toBe(true);
    expect(state.yardWagons).toEqual(['hopper', 'flatbed']);

    // Couple both into secondTrain for free
    expect(coupleWagonFromYard(state, secondTrain.id, 0).ok).toBe(true);
    expect(coupleWagonFromYard(state, secondTrain.id, 0).ok).toBe(true);
    expect(secondTrain.wagons.map((w) => w.type)).toEqual(['hopper', 'flatbed']);
    expect(state.yardWagons).toEqual([]);

    // Reorder wagons
    expect(reorderTrainWagon(state, secondTrain.id, 0, 1)).toBe(true);
    expect(secondTrain.wagons.map((w) => w.type)).toEqual(['flatbed', 'hopper']);

    // Simulate cargo inside first train's hopper and uncouple into Wagon Stall — cargo must return safely to Millbrook
    const ironBefore = rw.storage.iron;
    const firstTrain = state.trains[firstTrainId];
    firstTrain.wagons[0].cargo = 'iron';
    firstTrain.wagons[0].amount = 10;
    const unc = uncoupleWagonToYard(state, firstTrainId, 0);
    expect(unc.ok).toBe(true);
    expect(unc.returnedCargo).toBe('iron');
    expect(unc.returnedAmount).toBe(10);
    expect(rw.storage.iron).toBe(ironBefore + 10);
    expect(state.yardWagons).toContain('hopper');

    // Scrap spare wagon from stall gives cash salvage
    const cashBeforeScrap = state.cash;
    const sc = scrapYardWagon(state, 0);
    expect(sc.ok).toBe(true);
    expect(state.cash).toBeGreaterThan(cashBeforeScrap);
    expect(state.yardWagons).toHaveLength(0);
  });

  it('parks trains off mainline blocks (0 fuel burn, no blocking) and dispatches cleanly back to track', () => {
    const state = createStarterNetworkState();
    const trainId = Object.keys(state.trains)[0];
    const train = state.trains[trainId];

    // Before parking, mainline occupancy contains this train
    const idxBefore = buildSignalBlocks(state);
    const occBefore = computeBlockOccupancy(state, idxBefore);
    const occupiedCountBefore = Array.from(occBefore.blockTrains.values()).filter((arr) =>
      arr.some((o) => o.trainId === trainId)
    ).length;
    expect(occupiedCountBefore).toBeGreaterThan(0);

    const parkRes = parkTrainInYard(state, trainId);
    expect(parkRes.ok).toBe(true);
    expect(train.parkedInYard).toBe(true);
    expect(train.status).toBe('parked');
    expect(train.speed).toBe(0);

    // Block occupancy must exclude parked trains
    const occParked = computeBlockOccupancy(state, idxBefore);
    const occupiedCountParked = Array.from(occParked.blockTrains.values()).filter((arr) =>
      arr.some((o) => o.trainId === trainId)
    ).length;
    expect(occupiedCountParked).toBe(0);

    // Simulation step must not move or burn fuel while parked
    const coalAtPark = train.coal;
    const waterAtPark = train.water;
    const sim = new SimulationRunner();
    for (let i = 0; i < 10; i++) {
      sim.step(state, 0.5);
    }
    expect(train.coal).toBe(coalAtPark);
    expect(train.water).toBe(waterAtPark);
    expect(train.status).toBe('parked');

    // Dispatch back onto track
    const lineId = Object.keys(state.lines)[0];
    const dispRes = dispatchTrainFromYard(state, trainId, lineId);
    expect(dispRes.ok).toBe(true);
    expect(train.parkedInYard).toBe(false);
    expect(train.status).toBe('running');

    sim.step(state, 0.25);
    const occAfterDisp = computeBlockOccupancy(state, buildSignalBlocks(state));
    const occupiedCountAfter = Array.from(occAfterDisp.blockTrains.values()).filter((arr) =>
      arr.some((o) => o.trainId === trainId)
    ).length;
    expect(occupiedCountAfter).toBeGreaterThan(0);
  });

  it('evaluates consist performance, warns on mismatched wagons, and compares A-vs-B income & grade speed', () => {
    const state = createStarterNetworkState();
    const lineId = Object.keys(state.lines)[0]; // Coal Mine -> Railworks

    // Make one ramp hex along a test benchmark/hill scenario or compare on existing line
    const basePerf = evaluateConsistPerformance(
      state,
      { locoType: 'penydarren_1804', wagons: ['hopper', 'hopper'] },
      lineId
    );
    expect(basePerf.totalCapacity).toBe(40);
    expect(basePerf.lineMatchOk).toBe(true);
    expect(basePerf.incomePerMin).toBeGreaterThan(0);
    expect(basePerf.roundTripSec).toBeGreaterThan(0);

    // Mismatched tankers on coal line produce $0 and warning
    const mismatchPerf = evaluateConsistPerformance(
      state,
      { locoType: 'penydarren_1804', wagons: ['tanker', 'tanker'] },
      lineId
    );
    expect(mismatchPerf.lineMatchOk).toBe(false);
    expect(mismatchPerf.incomePerMin).toBe(0);
    expect(mismatchPerf.warnings.length).toBeGreaterThan(0);

    // Stronger 1829 Rocket vs 1804 Pen-y-darren with 2 Hoppers on Benchmark graded loop
    const cmp = compareConsists(
      state,
      { locoType: 'penydarren_1804', wagons: ['hopper', 'hopper'] },
      { locoType: 'rocket_1829', wagons: ['hopper', 'hopper'] },
      null
    );
    expect(cmp.a.loadRating).toBe('overloaded');
    expect(cmp.b.loadRating).toBe('heavy');
    expect(cmp.gradeSpeedDelta).toBeGreaterThan(0.2);
    expect(cmp.incomePerMinDelta).toBeGreaterThan(0);
    expect(cmp.verdict.length).toBeGreaterThan(10);
  });

  it('migrates legacy saves cleanly with empty yardWagons and parkedInYard=false', () => {
    const state = createStarterNetworkState();
    const raw = JSON.parse(serializeGame(state)) as Record<string, unknown>;
    delete raw.yardWagons;
    const trains = raw.trains as Record<string, Record<string, unknown>>;
    for (const tr of Object.values(trains)) {
      delete tr.parkedInYard;
    }
    const migrated = deserializeGame(JSON.stringify(raw));
    expect(migrated).not.toBeNull();
    expect(migrated!.yardWagons).toEqual([]);
    for (const tr of Object.values(migrated!.trains)) {
      expect(tr.parkedInYard).toBe(false);
    }
  });

  it('evaluates Passenger Coach capacity and gives faster Express engines higher $/min payout', () => {
    const state = createStarterNetworkState();
    const slow = evaluateConsistPerformance(
      state,
      { locoType: 'penydarren_1804', wagons: ['coach', 'coach'] },
      null
    );
    const rocket = evaluateConsistPerformance(
      state,
      { locoType: 'rocket_1829', wagons: ['coach', 'coach'] },
      null
    );
    expect(slow.cargoCaps.passengers).toBe(40);
    expect(rocket.tripRevenue).toBeGreaterThan(slow.tripRevenue);
    expect(rocket.incomePerMin).toBeGreaterThan(slow.incomePerMin);
  });

  it('supports unlimited spare pool, cross-train wagon transfers keeping cargo, red-X scrap refunds, and live telemetry', () => {
    const state = createStarterNetworkState();
    const sim = new SimulationRunner();
    const rw = state.buildings[state.railworksId]!;
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;
    rw.storage.coal = 200;

    // 1. Build 8 spare wagons into pool (> base 6 stall cap) -> unlimited pool succeeds
    for (let i = 0; i < 8; i++) {
      expect(manufactureWagonToYard(state, 'hopper').ok).toBe(true);
    }
    expect(state.yardWagons?.length).toBe(8);

    // Place a Town + Train Stop at (2,0)/(2,1) and route t1 to unload Coal at the town for real cash & daily telemetry
    state.tiles['2,1'].elevation = 1;
    state.tiles['2,1'].resource = 'none';
    const townId = `bld_${state.nextId++}`;
    state.buildings[townId] = {
      id: townId,
      type: 'town',
      hexKey: '2,1',
      name: 'Riverford',
      level: 1,
      storage: { coal: 0, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 },
      capacity: 400,
      totalDelivered: 0,
    };
    state.tiles['2,1'].buildingId = townId;
    const townStop = placeBuilding(state, 'train_stop', '2,0').building!;

    // 2. Build a second train and transfer a loaded wagon from train 1 -> train 2 preserving cargo
    const t1 = Object.values(state.trains)[0]!;
    const line1 = state.lines[t1.lineId!]!;
    line1.stops[1] = { buildingId: townStop.id, hexKey: townStop.hexKey, action: 'unload', cargoFilter: 'any', waitMode: 'brief' };
    const coalDeliveredBefore = state.stats.deliveredToTowns.coal;
    // Run until t1 picks up coal and completes at least one delivery to verify actual earnings/day
    for (let i = 0; i < 320; i++) {
      sim.step(state, 0.1);
    }
    expect(state.stats.deliveredToTowns.coal).toBeGreaterThan(coalDeliveredBefore);
    const tmAfter = getTrainTelemetry(state, t1);
    expect(tmAfter.lifetimeRevenue).toBeGreaterThan(0);
    expect(tmAfter.actualEarningsPerDay).toBeGreaterThan(0);
    expect(tmAfter.totalBookValue).toBeGreaterThan(100);
    expect(tmAfter.totalWeight).toBeGreaterThan(0);

    // Put loaded coal directly on wagon 0 to test transfer, pool cargo return, and scrap refund
    t1.wagons[0].cargo = 'coal';
    t1.wagons[0].amount = 10;
    const wTelem = getWagonTelemetry(state, t1.wagons[0]);
    expect(wTelem.loadValue).toBeGreaterThan(0);
    expect(wTelem.cargoWeight).toBeCloseTo(5, 1);

    const t2Res = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['flatbed'], t1.lineId);
    expect(t2Res.ok).toBe(true);
    const t2 = t2Res.train!;

    const xfer = transferWagonBetweenTrains(state, t1.id, 0, t2.id, 0);
    expect(xfer.ok).toBe(true);
    expect(t2.wagons[0].type).toBe('hopper');
    expect(t2.wagons[0].cargo).toBe('coal');
    expect(t2.wagons[0].amount).toBe(10);

    // 3. Scrapping attached loaded wagon returns cargo safely to Millbrook Hub + refunds cash
    const cashBeforeScrap = state.cash;
    const coalBeforeScrap = rw.storage.coal;
    const scrapAtt = removeWagonFromTrain(state, t2.id, 0);
    expect(scrapAtt.ok).toBe(true);
    expect(scrapAtt.returnedCargo).toBe('coal');
    expect(scrapAtt.returnedAmount).toBe(10);
    expect(rw.storage.coal).toBeGreaterThanOrEqual(coalBeforeScrap + 10);
    expect(state.cash).toBeGreaterThan(cashBeforeScrap);
  });

  it('recommends Hoppers on Coal/Iron bottlenecks even at Millbrook Hub, and safely routes trains back to Train Yard', () => {
    const state = createStarterNetworkState();
    const sim = new SimulationRunner();
    const works = ensurePermanentEngineWorks(state)!;
    expect(works.hexKey).toBe(STARTER_WORKSHOP_HEX);

    // Create a mine stop at '4,0' (connected coal mine) -> hub stop at '0,0' (has adjacent Lumber Camp too!)
    // and put only flatbeds on the assigned train -> Switch Wagons must recommend Hopper, NOT Flatbed!
    const t1 = Object.values(state.trains)[0]!;
    t1.wagons = [
      { type: 'flatbed', cargo: null, amount: 0, capacity: 12 },
      { type: 'flatbed', cargo: null, amount: 0, capacity: 12 },
    ];
    const line = state.lines[t1.lineId!]!;
    const flowDiag = diagnoseLineCargoFlow(state, line);
    expect(flowDiag.ok).toBe(false);
    expect(flowDiag.issueKind).toBe('missing_wagon_type');
    expect(flowDiag.blockedCargo?.some((c) => c === 'coal' || c === 'iron')).toBe(true);

    const rec = getLineWagonRecommendation(state, line, flowDiag.blockedCargo);
    expect(rec.recommendedWagon).toBe('hopper');

    // Connect Millbrook Engine Works (1,-2) -> (0,-1) -> (0,0) if needed so train drives home to Train Yard
    state.tiles['0,-1'].rails = [
      { portA: 1, portB: 4, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
      { portA: 1, portB: 5, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
    ];
    state.tiles['0,0'].rails.push({ portA: 0, portB: 4, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' });

    const sent = sendTrainToYard(state, t1.id, works.id);
    expect(sent.ok).toBe(true);
    expect(t1.returningToYardId).toBe(works.id);

    for (let i = 0; i < 300; i++) {
      sim.step(state, 0.1);
      if (t1.parkedInYard) break;
    }
    expect(t1.parkedInYard).toBe(true);
    expect(t1.returningToYardId).toBeNull();
    expect(t1.lastHexKey).toBe(STARTER_WORKSHOP_HEX);

    // Dispatching from yard starts the train right on Millbrook Engine Works
    const disp = dispatchTrainFromYard(state, t1.id, line.id);
    expect(disp.ok).toBe(true);
    expect(disp.spawnName).toBe('Millbrook Engine Works');
    expect(t1.lastHexKey).toBe(STARTER_WORKSHOP_HEX);
  });
});
