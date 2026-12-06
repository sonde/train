import { describe, expect, it } from 'vitest';
import { getTrainBuildAdvice } from '../advisor';
import {
  buildFirstStationBeside,
  buildTrainAtDepot,
  createTrainLine,
  getLocoTradeInRate,
  getTrainLocoUpgradeQuote,
  isBuildingStorageFull,
  placeBuilding,
  renameTrain,
  upgradeTrainLocomotive,
} from '../economy';
import {
  EPOCH_UTC_MS,
  ERA_UNVEILING_COOLDOWN_SEC,
  evaluateEraProgress,
  getGameDate,
  getUnlockedLocos,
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

    // Before 20 deliveries -> between Feb 1804 and Sep 1825, not yet ready for Grand Unveiling
    state.stats.totalDeliveredAll = 10;
    const midSnap = evaluateEraProgress(state);
    expect(midSnap.readyForUnveiling).toBe(false);
    const midDate = getGameDate(state);
    expect(midDate.year).toBeGreaterThan(1804);
    expect(midDate.year).toBeLessThan(1825);

    // Complete 20 deliveries -> Grand Unveiling becomes ready
    state.stats.totalDeliveredAll = 20;
    const readySnap = evaluateEraProgress(state);
    expect(readySnap.readyForUnveiling).toBe(true);

    // Locomotion No. 1 still locked until player clicks Grand Unveiling
    expect(isLocoUnlockedByHistory(state, 'locomotion_1825', 1).ok).toBe(false);
    const advice = getTrainBuildAdvice(state, st.id, 'locomotion_1825', ['hopper']);
    expect(advice?.shortcuts.some((s) => s.kind === 'trigger_unveiling')).toBe(true);

    const unveilRes = performEraUnveiling(state);
    expect(unveilRes.ok).toBe(true);
    expect(state.currentEraIndex).toBe(1);
    expect(getGameDate(state).year).toBeGreaterThanOrEqual(1825);
    expect(isLocoUnlockedByHistory(state, 'locomotion_1825', 1).ok).toBe(true);
    expect(isLocoUnlockedByHistory(state, 'rocket_1829', 1).ok).toBe(false);
    // Unveiling grants Coin, Ore, Wood, and Coal
    expect(mill.storage.coal).toBeGreaterThan(60);
  });

  it('allows Pen-y-darren day one at low material cost and gives Locomotion/Rocket tenders', () => {
    const state = createNewGame(4207);
    expect(LOCO_SPECS.penydarren_1804.cost.iron).toBeLessThan(LOCO_SPECS.tank_040.cost.iron);
    expect(LOCO_SPECS.penydarren_1804.cost.coal ?? 0).toBeGreaterThan(0);

    const mill = state.buildings[state.railworksId]!;
    mill.storage.iron = 120;
    mill.storage.timber = 120;
    mill.storage.coal = 120;
    state.cash = 2500;
    state.currentEraIndex = 2; // Unveiled through 1829 Rocket (Era 2)

    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    const tPen = buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], null).train!;
    const tLoc = buildTrainAtDepot(state, st.id, 'locomotion_1825', ['hopper'], null).train!;
    const tRoc = buildTrainAtDepot(state, st.id, 'rocket_1829', ['coach'], null).train!;

    expect(getTrainCarTransforms(state, tPen).some((c) => c.kind === 'tender')).toBe(false);
    expect(getTrainCarTransforms(state, tLoc).some((c) => c.kind === 'tender')).toBe(true);
    expect(getTrainCarTransforms(state, tRoc).some((c) => c.kind === 'tender')).toBe(true);
    // Tank 0-4-0 stays locked until Era 3 (1845)
    expect(isLocoUnlockedByHistory(state, 'tank_040', 3).ok).toBe(false);
    state.currentEraIndex = 6;
    expect(isLocoUnlockedByHistory(state, 'pacific_462', 4).ok).toBe(true);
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

  it('prevents back-to-back Grand Unveilings until Locomotion No. 1 is commissioned and pacing cooldown elapses', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    state.cash = 4000;
    mill.level = 2;
    mill.storage.iron = 150;
    mill.storage.timber = 150;
    mill.storage.coal = 150;

    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    const line = createTrainLine(state, 'Main Line');
    line.stops.push({ buildingId: st.id, hexKey: st.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' });

    // Build two Pen-y-darrens & overshoot cargo BEFORE unveiling Era 1
    buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], line.id);
    buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], line.id);
    placeBuilding(state, 'coal_mine', '4,-2');
    placeBuilding(state, 'iron_mine', '-3,-2');
    state.stats.totalDeliveredAll = 75;
    state.time = 100;

    expect(evaluateEraProgress(state).readyForUnveiling).toBe(true);
    expect(performEraUnveiling(state).ok).toBe(true);
    expect(state.currentEraIndex).toBe(1);
    expect(getUnlockedLocos(state)).toEqual(['penydarren_1804', 'locomotion_1825']);

    // Era 2 (1829 Rocket) MUST NOT be immediately ready back-to-back
    expect(evaluateEraProgress(state).readyForUnveiling).toBe(false);

    // Even after building Locomotion No. 1 immediately, cooldown keeps unveiling paced
    buildTrainAtDepot(state, st.id, 'locomotion_1825', ['hopper'], line.id);
    expect(evaluateEraProgress(state).readyForUnveiling).toBe(false);

    // Once pacing cooldown elapses, Era 2 (1829 Rocket) becomes ready
    state.time += ERA_UNVEILING_COOLDOWN_SEC + 1;
    const ready2 = evaluateEraProgress(state);
    expect(ready2.readyForUnveiling).toBe(true);
    expect(performEraUnveiling(state).ok).toBe(true);
    expect(state.currentEraIndex).toBe(2);
    expect(getUnlockedLocos(state)).toEqual(['penydarren_1804', 'locomotion_1825', 'rocket_1829']);
  });

  it('depreciates old locomotive trade-in value across stages and upgrades by paying only the difference', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    state.cash = 3000;
    mill.storage.iron = 150;
    mill.storage.timber = 150;
    mill.storage.coal = 150;

    expect(getLocoTradeInRate(state, 'penydarren_1804', 100)).toBe(0.72);
    state.currentEraIndex = 1;
    expect(getLocoTradeInRate(state, 'penydarren_1804', 100)).toBe(0.6);
    state.currentEraIndex = 2;
    expect(getLocoTradeInRate(state, 'penydarren_1804', 100)).toBe(0.48);
    state.currentEraIndex = 5;
    expect(getLocoTradeInRate(state, 'penydarren_1804', 100)).toBe(0.2);

    // Set up a running Pen-y-darren in Era 1 and trade it in for Locomotion No. 1
    state.currentEraIndex = 1;
    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    const line = createTrainLine(state, 'Trade-In Line');
    line.stops.push({ buildingId: st.id, hexKey: st.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' });

    const train = buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper', 'flatbed'], line.id).train!;
    train.wagons[0].cargo = 'coal';
    train.wagons[0].amount = 6;
    train.condition = 80;
    const cashBefore = state.cash;
    const ironBefore = mill.storage.iron;

    const quote = getTrainLocoUpgradeQuote(state, train.id, 'locomotion_1825');
    expect(quote.ok).toBe(true);
    expect(quote.netCost.cash).toBeLessThan(LOCO_SPECS.locomotion_1825.cost.cash);

    const upRes = upgradeTrainLocomotive(state, train.id, 'locomotion_1825');
    expect(upRes.ok).toBe(true);
    expect(train.locoType).toBe('locomotion_1825');
    expect(train.maxSpeed).toBe(LOCO_SPECS.locomotion_1825.baseMaxSpeed);
    expect(train.condition).toBe(100);
    expect(train.lineId).toBe(line.id);
    expect(train.wagons.length).toBe(2);
    expect(train.wagons[0].cargo).toBe('coal');
    expect(train.wagons[0].amount).toBe(6);
    expect(train.name).toContain('Locomotion No. 1');
    expect(state.cash).toBe(cashBefore - quote.netCost.cash);
    expect(mill.storage.iron).toBe(ironBefore - quote.netCost.iron);

    // Custom player train names are preserved on upgrade
    state.currentEraIndex = 2;
    renameTrain(state, train.id, 'Old Faithful');
    expect(upgradeTrainLocomotive(state, train.id, 'rocket_1829').ok).toBe(true);
    expect(train.name).toBe('Old Faithful');
    expect(train.locoType).toBe('rocket_1829');
  });
});
