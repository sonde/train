import { describe, expect, it } from 'vitest';
import { compareConsists, evaluateConsistPerformance } from '../consistEval';
import {
  coupleWagonFromYard,
  dispatchTrainFromYard,
  getYardCapacity,
  manufactureLocomotiveToYard,
  manufactureWagonToYard,
  parkTrainInYard,
  placeBuilding,
  reorderTrainWagon,
  scrapYardWagon,
  uncoupleWagonToYard,
  upgradeBuilding,
} from '../economy';
import { deserializeGame, serializeGame } from '../persistence';
import { buildSignalBlocks, computeBlockOccupancy } from '../signaling';
import { SimulationRunner } from '../simulation';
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
});
