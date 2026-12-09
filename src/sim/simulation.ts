import {
  isBuildingStorageFull,
  isTrainIdleFull,
  tickBankLoan,
  tickBuildingsProduction,
  tickVillageSpawning,
} from './economy';
import { syncHistoricalProgress } from './history';
import { BlockOccupancy, SignalIndex, buildSignalBlocks, computeBlockOccupancy } from './signaling';
import { getNetworkStock } from './trackBuilder';
import { tickTrains } from './trains';
import { CargoType, GameState } from './types';

export const MAX_OFFLINE_SECONDS = 8 * 3600;

export interface OfflineCatchUpSummary {
  elapsedSeconds: number;
  cappedAtMax: boolean;
  cashEarned: number;
  cargoDelivered: number;
  fullBuildings: string[];
  waitingTrains: string[];
  stockChanges: Partial<Record<CargoType, number>>;
}

export class SimulationRunner {
  private signalIndex: SignalIndex | null = null;
  private lastRailSignature = '';
  private lastOccupancy: BlockOccupancy = { blockTrains: new Map() };

  private computeRailSignature(state: GameState): string {
    let count = 0;
    let bCount = 0;
    let parallelSum = 0;
    for (const t of Object.values(state.tiles)) {
      count += t.rails.length;
      if (t.buildingId) bCount++;
      if (t.doubleTrack) parallelSum += 2;
    }
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'train_stop') {
        parallelSum += b.parallelTracks ?? (b.level >= 3 ? 3 : b.level >= 2 ? 2 : 1);
      }
    }
    return `${count}:${bCount}:${Object.keys(state.buildings).length}:${parallelSum}`;
  }

  invalidateSignals(): void {
    this.signalIndex = null;
  }

  getSignalState(state: GameState): { index: SignalIndex | null; occupancy: BlockOccupancy } {
    const sig = this.computeRailSignature(state);
    if (!this.signalIndex || sig !== this.lastRailSignature) {
      this.signalIndex = buildSignalBlocks(state);
      this.lastRailSignature = sig;
      this.lastOccupancy = computeBlockOccupancy(state, this.signalIndex);
    }
    return { index: this.signalIndex, occupancy: this.lastOccupancy };
  }

  step(state: GameState, rawDt: number): void {
    if (state.speedMultiplier === 0) return;
    const dt = Math.min(0.1, rawDt) * state.speedMultiplier;
    if (dt <= 0) return;

    state.time += dt;

    const sig = this.computeRailSignature(state);
    if (!this.signalIndex || sig !== this.lastRailSignature) {
      this.signalIndex = buildSignalBlocks(state);
      this.lastRailSignature = sig;
    }

    tickBuildingsProduction(state, dt);
    tickBankLoan(state, dt);
    syncHistoricalProgress(state);
    tickVillageSpawning(state);
    const occ = computeBlockOccupancy(state, this.signalIndex);
    this.lastOccupancy = occ;
    tickTrains(state, dt, this.signalIndex, occ);
  }
}

/**
 * Simulates offline progress while player was away, capped at 8 hours.
 * Producers stop cleanly when storage fills and loaded trains wait without penalty.
 */
export function runOfflineCatchUp(state: GameState, rawElapsedSeconds: number): OfflineCatchUpSummary {
  const cappedAtMax = rawElapsedSeconds > MAX_OFFLINE_SECONDS;
  const elapsedSeconds = Math.max(0, Math.min(MAX_OFFLINE_SECONDS, rawElapsedSeconds));

  if (elapsedSeconds < 1) {
    return {
      elapsedSeconds: 0,
      cappedAtMax: false,
      cashEarned: 0,
      cargoDelivered: 0,
      fullBuildings: [],
      waitingTrains: [],
      stockChanges: {},
    };
  }

  const startCashEarned = state.stats.totalCashEarned ?? 0;
  const startDelivered = state.stats.totalDeliveredAll ?? 0;
  const startStock = getNetworkStock(state);

  const sigIdx = buildSignalBlocks(state);
  let remaining = elapsedSeconds;

  // Simulate live trains & production for up to 300s (0.5s steps) so freight deliveries run to saturation
  const liveStep = 0.5;
  const maxLiveSeconds = Math.min(remaining, 300);
  const steps = Math.floor(maxLiveSeconds / liveStep);
  for (let i = 0; i < steps; i++) {
    state.time += liveStep;
    tickBuildingsProduction(state, liveStep);
    tickBankLoan(state, liveStep);
    tickVillageSpawning(state);
    const occ = computeBlockOccupancy(state, sigIdx);
    tickTrains(state, liveStep, sigIdx, occ);
    remaining -= liveStep;
  }

  // Fast-forward remaining elapsed offline production in coarse steps until cap or full saturation
  const chunk = 15;
  while (remaining > 0.01) {
    const step = Math.min(chunk, remaining);
    state.time += step;
    tickBuildingsProduction(state, step);
    tickBankLoan(state, step);
    tickVillageSpawning(state);
    remaining -= step;
  }

  syncHistoricalProgress(state);

  const endStock = getNetworkStock(state);
  const stockChanges: Partial<Record<CargoType, number>> = {};
  for (const k of ['coal', 'iron', 'timber', 'water', 'ingots', 'plates', 'parts'] as CargoType[]) {
    const diff = Math.round((endStock[k] ?? 0) - (startStock[k] ?? 0));
    if (diff !== 0) stockChanges[k] = diff;
  }

  const fullBuildings: string[] = [];
  for (const b of Object.values(state.buildings)) {
    if (isBuildingStorageFull(b)) {
      fullBuildings.push(b.name);
    }
  }

  const waitingTrains: string[] = [];
  for (const t of Object.values(state.trains)) {
    if (isTrainIdleFull(t)) {
      waitingTrains.push(t.name);
    }
  }

  return {
    elapsedSeconds,
    cappedAtMax,
    cashEarned: Math.max(0, Math.round((state.stats.totalCashEarned ?? 0) - startCashEarned)),
    cargoDelivered: Math.max(0, Math.round((state.stats.totalDeliveredAll ?? 0) - startDelivered)),
    fullBuildings,
    waitingTrains,
    stockChanges,
  };
}
