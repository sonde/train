import { GameState } from './types';

export const SAVE_STORAGE_KEY = 'iron_and_steam_save_v3';

export function serializeGame(state: GameState): string {
  return JSON.stringify(state);
}

export function migrateGameState(state: GameState): GameState {
  for (const bld of Object.values(state.buildings)) {
    if (bld.storage.ingots === undefined) bld.storage.ingots = 0;
  }
  if (state.stats) {
    if (state.stats.deliveredToRailworks && state.stats.deliveredToRailworks.ingots === undefined) {
      state.stats.deliveredToRailworks.ingots = 0;
    }
    if (state.stats.deliveredToTowns && state.stats.deliveredToTowns.ingots === undefined) {
      state.stats.deliveredToTowns.ingots = 0;
    }
    if (state.stats.ingotsProduced === undefined) {
      state.stats.ingotsProduced = 0;
    }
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
