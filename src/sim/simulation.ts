import { tickBankLoan, tickBuildingsProduction, tickVillageSpawning } from './economy';
import { tickHistoricalMilestones } from './history';
import { SignalIndex, buildSignalBlocks, computeBlockOccupancy } from './signaling';
import { tickTrains } from './trains';
import { GameState } from './types';

export class SimulationRunner {
  private signalIndex: SignalIndex | null = null;
  private lastRailSignature = '';

  private computeRailSignature(state: GameState): string {
    let count = 0;
    let bCount = 0;
    for (const t of Object.values(state.tiles)) {
      count += t.rails.length;
      if (t.buildingId) bCount++;
    }
    return `${count}:${bCount}:${Object.keys(state.buildings).length}`;
  }

  invalidateSignals(): void {
    this.signalIndex = null;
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
    tickHistoricalMilestones(state);
    tickVillageSpawning(state);
    const occ = computeBlockOccupancy(state, this.signalIndex);
    tickTrains(state, dt, this.signalIndex, occ);
  }
}
