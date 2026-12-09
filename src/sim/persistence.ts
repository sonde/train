import { completeJunctionWyeSwitches } from './trackBuilder';
import { ensureTrainOnValidRail } from './trains';
import { GameState } from './types';

export const SAVE_STORAGE_KEY = 'iron_and_steam_save_v5';

export function serializeGame(state: GameState): string {
  return JSON.stringify(state);
}

export function migrateGameState(state: GameState): GameState {
  for (const bld of Object.values(state.buildings)) {
    if (bld.storage.ingots === undefined) bld.storage.ingots = 0;
    if (bld.storage.plates === undefined) bld.storage.plates = 0;
    if (bld.storage.parts === undefined) bld.storage.parts = 0;
    if (bld.storage.passengers === undefined) bld.storage.passengers = 0;
  }
  if (state.stats) {
    if (state.stats.deliveredToRailworks) {
      if (state.stats.deliveredToRailworks.ingots === undefined) state.stats.deliveredToRailworks.ingots = 0;
      if (state.stats.deliveredToRailworks.plates === undefined) state.stats.deliveredToRailworks.plates = 0;
      if (state.stats.deliveredToRailworks.parts === undefined) state.stats.deliveredToRailworks.parts = 0;
      if (state.stats.deliveredToRailworks.passengers === undefined) state.stats.deliveredToRailworks.passengers = 0;
    }
    if (state.stats.deliveredToTowns) {
      if (state.stats.deliveredToTowns.ingots === undefined) state.stats.deliveredToTowns.ingots = 0;
      if (state.stats.deliveredToTowns.plates === undefined) state.stats.deliveredToTowns.plates = 0;
      if (state.stats.deliveredToTowns.parts === undefined) state.stats.deliveredToTowns.parts = 0;
      if (state.stats.deliveredToTowns.passengers === undefined) state.stats.deliveredToTowns.passengers = 0;
    }
    if (state.stats.ingotsProduced === undefined) state.stats.ingotsProduced = 0;
    if (state.stats.platesProduced === undefined) state.stats.platesProduced = 0;
    if (state.stats.partsProduced === undefined) state.stats.partsProduced = 0;
  }
  if (!Array.isArray(state.pendingVillages)) {
    state.pendingVillages = [];
  }
  if (typeof state.nextVillageSpawnTime !== 'number') {
    state.nextVillageSpawnTime = (state.time ?? 0) + 90;
  }
  if (!Array.isArray(state.guideCompletedChapters)) {
    state.guideCompletedChapters = [];
  }
  if (!Array.isArray(state.guideCompletedSteps)) {
    state.guideCompletedSteps = [];
  }
  if (typeof state.loanBalance !== 'number') {
    state.loanBalance = 0;
  }
  if (typeof state.loanInterestTimer !== 'number') {
    state.loanInterestTimer = 0;
  }
  if (!Array.isArray(state.unlockedHistoryMilestones)) {
    state.unlockedHistoryMilestones = ['era_1804'];
  }
  if (typeof state.currentEraIndex !== 'number') {
    state.currentEraIndex = 0;
  }
  if (typeof state.eraUnlockedAtTime !== 'number') {
    state.eraUnlockedAtTime = undefined;
  }
  if (typeof state.highestDateUtcMs !== 'number') {
    state.highestDateUtcMs = Date.UTC(1804, 1, 21);
  }
  if (typeof state.introCompleted !== 'boolean') {
    // Existing saved games skip the first-time newspaper intro
    state.introCompleted = true;
  }
  if (typeof state.lastSavedAtMs !== 'number') {
    state.lastSavedAtMs = 0;
  }
  if (!Array.isArray(state.yardWagons)) {
    state.yardWagons = [];
  }
  if (!state.worldEconomy) {
    state.worldEconomy = {
      priceMultiplier: 1,
      freightDemandMultiplier: 1,
      constructionCostMultiplier: 1,
      activeEvents: [],
    };
  }
  if (state.buildings) {
    for (const b of Object.values(state.buildings)) {
      if (b.storage && typeof b.storage.livestock !== 'number') {
        b.storage.livestock = 0;
      }
    }
  }
  if (state.stats) {
    if (state.stats.deliveredToRailworks && typeof state.stats.deliveredToRailworks.livestock !== 'number') {
      state.stats.deliveredToRailworks.livestock = 0;
    }
    if (state.stats.deliveredToTowns && typeof state.stats.deliveredToTowns.livestock !== 'number') {
      state.stats.deliveredToTowns.livestock = 0;
    }
  }
  if (state.trains) {
    for (const train of Object.values(state.trains)) {
      if (typeof train.parkedInYard !== 'boolean') {
        train.parkedInYard = false;
      }
    }
  }
  if (state.tiles) {
    completeJunctionWyeSwitches(state);
  }
  if (state.trains && state.tiles) {
    for (const train of Object.values(state.trains)) {
      ensureTrainOnValidRail(state, train);
    }
  }
  return state;
}

export function deserializeGame(json: string): GameState | null {
  try {
    const parsed = JSON.parse(json) as GameState;
    if (!parsed || parsed.version !== 1 || !parsed.tiles || !parsed.buildings) {
      return null;
    }
    return migrateGameState(parsed);
  } catch {
    return null;
  }
}

export function saveGame(state: GameState): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    state.lastSavedAtMs = Date.now();
    localStorage.setItem(SAVE_STORAGE_KEY, serializeGame(state));
    return true;
  } catch {
    return false;
  }
}

export function loadGame(): GameState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    return deserializeGame(raw);
  } catch {
    return null;
  }
}

export function hasSavedGame(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SAVE_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearSavedGame(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(SAVE_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}
