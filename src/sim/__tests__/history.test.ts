import { describe, expect, it } from 'vitest';
import { getTrainBuildAdvice } from '../advisor';
import { buildFirstStationBeside, buildTrainAtDepot } from '../economy';
import {
  DAYS_PER_SIM_SECOND,
  getGameDate,
  isLocoUnlockedByHistory,
  tickHistoricalMilestones,
} from '../history';
import { SimulationRunner } from '../simulation';
import { getTrainCarTransforms } from '../trains';
import { LOCO_SPECS } from '../types';
import { createNewGame } from '../worldGen';

describe('Railway History Timeline & Pioneer Locomotives', () => {
  it('starts on February 21, 1804 and advances through 1825 and 1829 milestones', () => {
    const state = createNewGame(4207);
    const d0 = getGameDate(state.time);
    expect(d0.year).toBe(1804);
    expect(d0.month).toBe(2);
    expect(d0.day).toBe(21);
    expect(d0.formatted).toBe('21 Feb 1804');

    // Advance simulation past 1829 (> 25.7 years)
    const daysTo1830 = 26 * 365;
    state.time = daysTo1830 / DAYS_PER_SIM_SECOND;
    const dLater = getGameDate(state.time);
    expect(dLater.year).toBeGreaterThanOrEqual(1829);

    const unlocked = tickHistoricalMilestones(state);
    expect(unlocked.some((m) => m.id === 'm_1825')).toBe(true);
    expect(unlocked.some((m) => m.id === 'm_1829')).toBe(true);
    expect(state.events.some((e) => e.type === 'milestone' && e.text.includes('Rainhill'))).toBe(true);
  });

  it('allows 1804 Pen-y-darren from day one at lower material cost and unlocks 1825/1829 by year or town tier', () => {
    const state = createNewGame(4207);
    expect(LOCO_SPECS.penydarren_1804.cost.plates!).toBeLessThan(LOCO_SPECS.tank_040.cost.plates!);
    expect(LOCO_SPECS.penydarren_1804.cost.parts!).toBeLessThan(LOCO_SPECS.tank_040.cost.parts!);

    const st = buildFirstStationBeside(state, state.buildings[state.railworksId].hexKey).building!;
    const pRes = buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper', 'flatbed'], null);
    expect(pRes.ok).toBe(true);
    expect(pRes.train!.name).toContain('Pen-y-darren');

    // 1825 Locomotion & 1829 Rocket locked initially in Feb 1804 at Town Lv 1
    expect(isLocoUnlockedByHistory(state, 'locomotion_1825', 1).ok).toBe(false);
    expect(isLocoUnlockedByHistory(state, 'rocket_1829', 1).ok).toBe(false);

    const advice = getTrainBuildAdvice(state, st.id, 'locomotion_1825', ['hopper']);
    expect(advice).not.toBeNull();
    expect(advice!.shortcuts.some((s) => s.kind === 'speed_boost')).toBe(true);

    // Advance calendar to 1829 -> both Locomotion No. 1 and Rocket unlock
    state.time = (26 * 365) / DAYS_PER_SIM_SECOND;
    expect(isLocoUnlockedByHistory(state, 'locomotion_1825', 1).ok).toBe(true);
    expect(isLocoUnlockedByHistory(state, 'rocket_1829', 1).ok).toBe(true);
  });

  it('gives Locomotion No. 1 and Rocket tenders while Pen-y-darren is tenderless', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const mill = state.buildings[state.railworksId];
    mill.storage.plates = 80;
    mill.storage.parts = 80;
    mill.storage.ingots = 80;
    mill.storage.iron = 80;
    mill.storage.timber = 80;
    state.cash = 2000;
    state.time = (26 * 365) / DAYS_PER_SIM_SECOND;
    runner.step(state, 0.05);

    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    const tPen = buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], null).train!;
    const tLoc = buildTrainAtDepot(state, st.id, 'locomotion_1825', ['hopper'], null).train!;
    const tRoc = buildTrainAtDepot(state, st.id, 'rocket_1829', ['hopper'], null).train!;

    expect(getTrainCarTransforms(state, tPen).some((c) => c.kind === 'tender')).toBe(false);
    expect(getTrainCarTransforms(state, tLoc).some((c) => c.kind === 'tender')).toBe(true);
    expect(getTrainCarTransforms(state, tRoc).some((c) => c.kind === 'tender')).toBe(true);
  });
});
