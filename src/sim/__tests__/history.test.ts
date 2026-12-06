import { describe, expect, it } from 'vitest';
import { getTrainBuildAdvice } from '../advisor';
import {
  buildFirstStationBeside,
  buildTrainAtDepot,
  createTrainLine,
  isBuildingStorageFull,
  placeBuilding,
} from '../economy';
import {
  EPOCH_UTC_MS,
  evaluateEraProgress,
  getGameDate,
  isLocoUnlockedByHistory,
  performEraUnveiling,
} from '../history';
import { MAX_OFFLINE_SECONDS, SimulationRunner, runOfflineCatchUp } from '../simulation';
import { commitTrackPlan, planTrackPath } from '../trackBuilder';
import { getTrainCarTransforms } from '../trains';
import { LOCO_SPECS } from '../types';
import { createNewGame } from '../worldGen';

describe('Progress Calendar, Grand Unveiling & Offline Catch-Up', () => {
  it('starts on 21 Feb 1804 and does not advance linearly with idle elapsed time alone', () => {
    const state = createNewGame(4207);
    expect(state.introCompleted).toBe(false);
    expect(state.highestDateUtcMs).toBe(EPOCH_UTC_MS);

    const d0 = getGameDate(state);
    expect(d0.formatted).toBe('21 Feb 1804');

    // Simulate 10,000 seconds passing with zero deliveries/buildings completed
    const runner = new SimulationRunner();
    for (let i = 0; i < 50; i++) {
      state.time += 200;
      runner.step(state, 0.05);
    }

    const dAfterIdle = getGameDate(state);
    expect(dAfterIdle.formatted).toBe('21 Feb 1804');
    expect(state.currentEraIndex).toBe(0);
  });

  it('advances date proportionally with era progress and requires manual Grand Unveiling', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    state.cash = 2000;
    mill.storage.iron = 100;
    mill.storage.timber = 100;

    // Build first station, train + line, and two mines -> partial progress moves date past 1804
    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    const line = createTrainLine(state, 'Starter Line');
    line.stops.push({ buildingId: st.id, hexKey: st.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' });
    buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], line.id);

    placeBuilding(state, 'coal_mine', '4,-2');
    placeBuilding(state, 'iron_mine', '-3,-2');

    // Before 25 deliveries -> between Feb 1804 and Sep 1825, not yet ready for Grand Unveiling
    state.stats.totalDeliveredAll = 12;
    const midSnap = evaluateEraProgress(state);
    expect(midSnap.readyForUnveiling).toBe(false);
    const midDate = getGameDate(state);
    expect(midDate.year).toBeGreaterThan(1804);
    expect(midDate.year).toBeLessThan(1825);

    // Complete 25 deliveries -> Grand Unveiling becomes ready
    state.stats.totalDeliveredAll = 25;
    const readySnap = evaluateEraProgress(state);
    expect(readySnap.readyForUnveiling).toBe(true);

    // Locomotion No. 1 still locked until player clicks Grand Unveiling
    expect(isLocoUnlockedByHistory(state, 'locomotion_1825', 1).ok).toBe(false);
    const advice = getTrainBuildAdvice(state, st.id, 'locomotion_1825', ['hopper']);
    expect(advice?.shortcuts.some((s) => s.kind === 'trigger_unveiling')).toBe(true);

    const unveilRes = performEraUnveiling(state);
    expect(unveilRes.ok).toBe(true);
    expect(state.currentEraIndex).toBe(1);
    expect(getGameDate(state).formatted).toBe('27 Sep 1825');
    expect(isLocoUnlockedByHistory(state, 'locomotion_1825', 1).ok).toBe(true);
  });

  it('allows Pen-y-darren day one at low material cost and gives Locomotion/Rocket tenders', () => {
    const state = createNewGame(4207);
    expect(LOCO_SPECS.penydarren_1804.cost.plates!).toBeLessThan(LOCO_SPECS.tank_040.cost.plates!);

    const mill = state.buildings[state.railworksId]!;
    mill.storage.plates = 80;
    mill.storage.parts = 80;
    mill.storage.ingots = 80;
    mill.storage.iron = 80;
    mill.storage.timber = 80;
    state.cash = 2000;
    state.currentEraIndex = 2; // Unveiled through 1829

    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    const tPen = buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], null).train!;
    const tLoc = buildTrainAtDepot(state, st.id, 'locomotion_1825', ['hopper'], null).train!;
    const tRoc = buildTrainAtDepot(state, st.id, 'rocket_1829', ['hopper'], null).train!;

    expect(getTrainCarTransforms(state, tPen).some((c) => c.kind === 'tender')).toBe(false);
    expect(getTrainCarTransforms(state, tLoc).some((c) => c.kind === 'tender')).toBe(true);
    expect(getTrainCarTransforms(state, tRoc).some((c) => c.kind === 'tender')).toBe(true);
  });

  it('simulates offline catch-up capped at 8 hours and flags full storage without penalty', () => {
    const state = createNewGame(4207);
    state.cash = 500;
    const mill = state.buildings[state.railworksId]!;
    mill.storage.iron = 100;
    mill.storage.timber = 100;

    buildFirstStationBeside(state, mill.hexKey);
    commitTrackPlan(state, planTrackPath(state, '0,-1', '1,-1'));
    const coalMine = placeBuilding(state, 'coal_mine', '4,-2').building!;
    expect(isBuildingStorageFull(coalMine)).toBe(false);

    const summary = runOfflineCatchUp(state, 12 * 3600);
    expect(summary.cappedAtMax).toBe(true);
    expect(summary.elapsedSeconds).toBe(MAX_OFFLINE_SECONDS);
    expect(coalMine.storage.coal).toBe(coalMine.capacity);
    expect(isBuildingStorageFull(coalMine)).toBe(true);
    expect(summary.fullBuildings).toContain(coalMine.name);
    // Zero upkeep penalty charged while storage was full
    expect(state.cash).toBeGreaterThanOrEqual(500 - 200);
  });

  it('clears trail when reversing on dead-end turntables so wagons never overlap locomotive', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const mill = state.buildings[state.railworksId]!;
    state.cash = 3000;
    mill.storage.iron = 200;
    mill.storage.timber = 200;
    mill.storage.plates = 40;
    mill.storage.parts = 40;

    const millStop = buildFirstStationBeside(state, mill.hexKey).building!;
    commitTrackPlan(state, planTrackPath(state, '0,-1', '2,-1'));
    const coalStop = placeBuilding(state, 'train_stop', '2,-1').building!;
    placeBuilding(state, 'coal_mine', '3,-1');

    const line = createTrainLine(state, 'Shuttle Line');
    line.stops.push(
      { buildingId: millStop.id, hexKey: millStop.hexKey, action: 'unload', cargoFilter: 'coal', waitMode: 'brief' },
      { buildingId: coalStop.id, hexKey: coalStop.hexKey, action: 'load', cargoFilter: 'coal', waitMode: 'brief' }
    );

    const train = buildTrainAtDepot(state, millStop.id, 'penydarren_1804', ['hopper', 'flatbed'], line.id).train!;
    let sawReverse = false;
    for (let i = 0; i < 160; i++) {
      runner.step(state, 0.1);
      if (train.status === 'reversing') {
        sawReverse = true;
        expect(train.trail.length).toBe(0);
      }
      const cars = getTrainCarTransforms(state, train);
      for (let a = 0; a < cars.length; a++) {
        for (let b = a + 1; b < cars.length; b++) {
          const dist = Math.hypot(cars[a].x - cars[b].x, cars[a].z - cars[b].z);
          expect(dist).toBeGreaterThanOrEqual(0.3);
        }
      }
    }
    expect(sawReverse).toBe(true);
  });
});
