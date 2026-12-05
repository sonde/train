import { describe, expect, it } from 'vitest';
import { getBuildingPlacementAdvice, getTrainBuildAdvice } from '../advisor';
import {
  BANK_INTEREST_INTERVAL,
  buyMarketGoods,
  isBankMarketUnlocked,
  placeBuilding,
  repayBankLoan,
  sellMarketGoods,
  takeBankLoan,
  tickBankLoan,
  tickBuildingsProduction,
} from '../economy';
import { RAIL_COSTS } from '../types';
import { createNewGame } from '../worldGen';

describe('Advisor, Workshop Sharing & Bank/Market', () => {
  it('allows workshops beside a shared Train Stop to pull coal/iron from the town hub', () => {
    const state = createNewGame(1234);
    const town = state.buildings[state.railworksId]!;
    town.storage.iron = 30;
    town.storage.coal = 20;
    state.cash = 1000;

    // Build flat rail + train_stop at 0,-1 (adjacent to Millbrook at 0,0)
    const stopTile = state.tiles['0,-1']!;
    stopTile.elevation = 1;
    stopTile.resource = 'none';
    stopTile.rails.push({
      portA: 0,
      portB: 3,
      elevA: 1,
      elevB: 1,
      kind: 'flat',
      tier: 'iron',
    });
    const stopRes = placeBuilding(state, 'train_stop', '0,-1');
    expect(stopRes.ok).toBe(true);

    // Place Ingot Smelter at 0,-2 (adjacent to stop 0,-1, NOT adjacent to town 0,0)
    const smelterTile = state.tiles['0,-2']!;
    smelterTile.elevation = 1;
    smelterTile.resource = 'none';
    const smelterRes = placeBuilding(state, 'smelter', '0,-2');
    expect(smelterRes.ok).toBe(true);
    const smelter = smelterRes.building!;

    for (let i = 0; i < 6; i++) {
      tickBuildingsProduction(state, 1);
    }

    expect(state.stats.ingotsProduced).toBeGreaterThan(0);
    expect(smelter.storage.ingots + (state.buildings['bld_2']?.storage.ingots ?? 0)).toBeGreaterThanOrEqual(0);
    expect(town.storage.iron).toBeLessThan(30);
    expect(town.storage.coal).toBeLessThan(20);
  });

  it('provides actionable unblock shortcuts for tier-locked buildings and trains', () => {
    const state = createNewGame(1234);
    const advice = getBuildingPlacementAdvice(state, 'rolling_mill', '1,-1');
    expect(advice).not.toBeNull();
    expect(advice!.reason).toContain('Lv 2');
    expect(advice!.shortcuts.length).toBeGreaterThan(0);
    expect(advice!.shortcuts.some((s) => s.kind === 'build_first_station' || s.kind === 'open_lines')).toBe(true);

    const trainAdvice = getTrainBuildAdvice(state, state.railworksId, 'american_440', ['hopper', 'flatbed']);
    expect(trainAdvice).not.toBeNull();
    expect(trainAdvice!.reason).toContain('Lv 2');
    expect(trainAdvice!.shortcuts.length).toBeGreaterThan(0);
  });

  it('suggests bank/market unblock shortcuts only after Chapter 1 intro is completed', () => {
    const state = createNewGame(1234);
    state.cash = 10;
    const lockedAdvice = getBuildingPlacementAdvice(state, 'smelter', '1,-1');
    expect(lockedAdvice).not.toBeNull();
    expect(lockedAdvice!.shortcuts.some((s) => s.kind === 'open_bank')).toBe(false);

    state.guideCompletedChapters.push(0);
    const unlockedAdvice = getBuildingPlacementAdvice(state, 'smelter', '1,-1');
    expect(unlockedAdvice).not.toBeNull();
    expect(unlockedAdvice!.shortcuts.some((s) => s.kind === 'open_bank')).toBe(true);
  });

  it('gates Bank & Commodity Market behind Quick Start completion and handles loans, interest, buy & sell', () => {
    const state = createNewGame(1234);
    expect(isBankMarketUnlocked(state)).toBe(false);
    expect(takeBankLoan(state, 100).ok).toBe(false);
    expect(buyMarketGoods(state, 'iron', 10).ok).toBe(false);

    // Complete Quick Start (Chapter index 0)
    state.guideCompletedChapters.push(0);
    expect(isBankMarketUnlocked(state)).toBe(true);

    const cashBeforeLoan = state.cash;
    const loanRes = takeBankLoan(state, 200);
    expect(loanRes.ok).toBe(true);
    expect(state.loanBalance).toBe(200);
    expect(state.cash).toBe(cashBeforeLoan + 200);

    // Borrowing beyond credit limit fails cleanly
    expect(takeBankLoan(state, 5000).ok).toBe(false);

    // Interest tick charges 4% = $8 after interval
    const beforeInterest = state.cash;
    tickBankLoan(state, BANK_INTEREST_INTERVAL);
    expect(state.cash).toBe(beforeInterest - 8);

    // Buy Iron Ore on Commodity Exchange
    const rw = state.buildings[state.railworksId]!;
    const ironBefore = rw.storage.iron;
    const buyRes = buyMarketGoods(state, 'iron', 10);
    expect(buyRes.ok).toBe(true);
    expect(rw.storage.iron).toBe(ironBefore + 10);

    // Sell Iron Ore on Commodity Exchange
    const cashBeforeSell = state.cash;
    const sellRes = sellMarketGoods(state, 'iron', 5);
    expect(sellRes.ok).toBe(true);
    expect(sellRes.sold).toBe(5);
    expect(state.cash).toBeGreaterThan(cashBeforeSell);

    // Repay loan in full
    const repayRes = repayBankLoan(state, state.loanBalance);
    expect(repayRes.ok).toBe(true);
    expect(state.loanBalance).toBe(0);
    expect(RAIL_COSTS.flat.cash).toBeGreaterThan(0);
  });
});
