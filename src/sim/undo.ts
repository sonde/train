import {
  Building,
  GameState,
  RailConnection,
  RailTier,
  ResourceCost,
  TrainLine,
} from './types';

export interface UndoTrackSegment {
  hexKey: string;
  portA: number;
  portB: number;
  elevA: number;
  elevB: number;
}

export type UndoAction =
  | {
      kind: 'lay_track';
      label: string;
      segments: UndoTrackSegment[];
      replacedSegments?: Array<{ hexKey: string; rail: RailConnection }>;
      cost: ResourceCost;
    }
  | {
      kind: 'place_building';
      label: string;
      buildingId: string;
      hexKey: string;
      cost: ResourceCost;
    }
  | {
      kind: 'steel_upgrade';
      label: string;
      hexKey: string;
      prevTiers: RailTier[];
      cost: ResourceCost;
    }
  | {
      kind: 'demolish';
      label: string;
      hexKey: string;
      prevRails: RailConnection[];
      prevBuilding: Building | null;
      prevLinesJson: string;
      refundGiven: ResourceCost;
    }
  | {
      kind: 'upgrade_building';
      label: string;
      buildingId: string;
      prevLevel: 1 | 2 | 3 | 4;
      prevCapacity: number;
      cost: ResourceCost;
    }
  | {
      kind: 'build_train';
      label: string;
      trainId: string;
      cost: ResourceCost;
    }
  | {
      kind: 'lines_change';
      label: string;
      prevLinesJson: string;
    }
  | {
      kind: 'reshape_track';
      label: string;
      oldSegments: Array<{ hexKey: string; rail: RailConnection }>;
      newSegments: UndoTrackSegment[];
      deltaCost: ResourceCost;
    };

export interface UndoResult {
  ok: boolean;
  label?: string;
  reason?: string;
  touchedTerrain?: boolean;
  touchedRails?: boolean;
}

function refundCost(state: GameState, cost: ResourceCost): void {
  state.cash += cost.cash;
  const rw = state.buildings[state.railworksId];
  if (rw) {
    rw.storage.iron = Math.min(rw.capacity, rw.storage.iron + cost.iron);
    rw.storage.timber = Math.min(rw.capacity, rw.storage.timber + cost.timber);
    if (cost.coal) rw.storage.coal = Math.min(rw.capacity, (rw.storage.coal ?? 0) + cost.coal);
    if (cost.ingots) rw.storage.ingots = Math.min(rw.capacity, (rw.storage.ingots ?? 0) + cost.ingots);
    if (cost.plates) rw.storage.plates = Math.min(rw.capacity, (rw.storage.plates ?? 0) + cost.plates);
    if (cost.parts) rw.storage.parts = Math.min(rw.capacity, (rw.storage.parts ?? 0) + cost.parts);
  }
}

function isTrainOnHex(state: GameState, hexKeyStr: string): boolean {
  for (const train of Object.values(state.trains)) {
    if (train.lastHexKey === hexKeyStr) return true;
    if (train.trail.some((t) => t.hexKey === hexKeyStr)) return true;
  }
  return false;
}

export class UndoStack {
  private stack: UndoAction[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 40) {
    this.maxSize = maxSize;
  }

  push(action: UndoAction): void {
    this.stack.push(action);
    if (this.stack.length > this.maxSize) {
      this.stack.shift();
    }
  }

  canUndo(): boolean {
    return this.stack.length > 0;
  }

  peekLabel(): string | null {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1].label : null;
  }

  clear(): void {
    this.stack = [];
  }

  undo(state: GameState): UndoResult {
    const action = this.stack[this.stack.length - 1];
    if (!action) {
      return { ok: false, reason: 'Nothing to undo' };
    }

    if (action.kind === 'lay_track') {
      // Refuse if a train is currently occupying a hex whose only rail is one we'd remove
      for (const seg of action.segments) {
        const tile = state.tiles[seg.hexKey];
        if (!tile) continue;
        if (tile.rails.length <= 1 && isTrainOnHex(state, seg.hexKey)) {
          return { ok: false, reason: 'Cannot undo track while a train is on it' };
        }
      }

      this.stack.pop();
      for (const seg of action.segments) {
        const tile = state.tiles[seg.hexKey];
        if (!tile) continue;
        const idx = tile.rails.findIndex(
          (r) =>
            r.portA === seg.portA &&
            r.portB === seg.portB &&
            Math.abs(r.elevA - seg.elevA) < 0.01 &&
            Math.abs(r.elevB - seg.elevB) < 0.01
        );
        if (idx !== -1) {
          tile.rails.splice(idx, 1);
        }
      }
      if (action.replacedSegments) {
        for (const old of action.replacedSegments) {
          const tile = state.tiles[old.hexKey];
          if (!tile) continue;
          const exists = tile.rails.some(
            (r) =>
              r.portA === old.rail.portA &&
              r.portB === old.rail.portB &&
              Math.abs(r.elevA - old.rail.elevA) < 0.01 &&
              Math.abs(r.elevB - old.rail.elevB) < 0.01
          );
          if (!exists) tile.rails.push({ ...old.rail });
        }
      }
      refundCost(state, action.cost);
      return { ok: true, label: action.label, touchedRails: true };
    }

    if (action.kind === 'place_building') {
      this.stack.pop();
      const tile = state.tiles[action.hexKey];
      if (tile && tile.buildingId === action.buildingId) {
        tile.buildingId = null;
      }
      delete state.buildings[action.buildingId];
      for (const line of Object.values(state.lines)) {
        line.stops = line.stops.filter((s) => s.buildingId !== action.buildingId);
      }
      refundCost(state, action.cost);
      return { ok: true, label: action.label, touchedTerrain: true, touchedRails: true };
    }

    if (action.kind === 'steel_upgrade') {
      const tile = state.tiles[action.hexKey];
      if (!tile) {
        this.stack.pop();
        return { ok: false, reason: 'Tile not found' };
      }
      this.stack.pop();
      tile.rails.forEach((r, idx) => {
        if (action.prevTiers[idx]) {
          r.tier = action.prevTiers[idx];
        }
      });
      refundCost(state, action.cost);
      return { ok: true, label: action.label, touchedRails: true };
    }

    if (action.kind === 'demolish') {
      const tile = state.tiles[action.hexKey];
      if (!tile) {
        this.stack.pop();
        return { ok: false, reason: 'Tile not found' };
      }
      this.stack.pop();
      if (action.prevBuilding) {
        const restored: Building = JSON.parse(JSON.stringify(action.prevBuilding)) as Building;
        state.buildings[restored.id] = restored;
        tile.buildingId = restored.id;
      } else {
        tile.rails = action.prevRails.map((r) => ({ ...r }));
      }
      state.lines = JSON.parse(action.prevLinesJson) as Record<string, TrainLine>;

      // Reverse the 50% refund given on demolish (clamped at 0)
      state.cash = Math.max(0, state.cash - action.refundGiven.cash);
      const rw = state.buildings[state.railworksId];
      if (rw) {
        rw.storage.iron = Math.max(0, rw.storage.iron - action.refundGiven.iron);
        rw.storage.timber = Math.max(0, rw.storage.timber - action.refundGiven.timber);
      }
      return { ok: true, label: action.label, touchedTerrain: true, touchedRails: true };
    }

    if (action.kind === 'upgrade_building') {
      const bld = state.buildings[action.buildingId];
      if (!bld) {
        this.stack.pop();
        return { ok: false, reason: 'Building no longer exists' };
      }
      this.stack.pop();
      bld.level = action.prevLevel;
      bld.capacity = action.prevCapacity;
      refundCost(state, action.cost);
      return { ok: true, label: action.label };
    }

    if (action.kind === 'build_train') {
      this.stack.pop();
      delete state.trains[action.trainId];
      refundCost(state, action.cost);
      return { ok: true, label: action.label };
    }

    if (action.kind === 'lines_change') {
      this.stack.pop();
      state.lines = JSON.parse(action.prevLinesJson) as Record<string, TrainLine>;
      for (const t of Object.values(state.trains)) {
        if (t.lineId && !state.lines[t.lineId]) {
          t.lineId = null;
          t.path = [];
          t.status = 'idle';
        } else if (t.lineId) {
          t.path = [];
          t.currentStopIndex = 0;
        }
      }
      return { ok: true, label: action.label, touchedRails: true };
    }

    if (action.kind === 'reshape_track') {
      for (const seg of action.newSegments) {
        if (isTrainOnHex(state, seg.hexKey)) {
          return { ok: false, reason: 'Cannot undo reshape while a train is on the track' };
        }
      }
      this.stack.pop();
      for (const seg of action.newSegments) {
        const tile = state.tiles[seg.hexKey];
        if (!tile) continue;
        const idx = tile.rails.findIndex(
          (r) =>
            r.portA === seg.portA &&
            r.portB === seg.portB &&
            Math.abs(r.elevA - seg.elevA) < 0.01 &&
            Math.abs(r.elevB - seg.elevB) < 0.01
        );
        if (idx !== -1) tile.rails.splice(idx, 1);
      }
      for (const old of action.oldSegments) {
        const tile = state.tiles[old.hexKey];
        if (!tile) continue;
        const exists = tile.rails.some(
          (r) =>
            r.portA === old.rail.portA &&
            r.portB === old.rail.portB &&
            Math.abs(r.elevA - old.rail.elevA) < 0.01 &&
            Math.abs(r.elevB - old.rail.elevB) < 0.01
        );
        if (!exists) tile.rails.push({ ...old.rail });
      }
      // Reverse net delta cost (positive deltaCost = spent on reshape -> refund; negative = refunded on reshape -> deduct)
      state.cash = Math.max(0, state.cash + action.deltaCost.cash);
      const rw = state.buildings[state.railworksId];
      if (rw) {
        rw.storage.iron = Math.max(0, Math.min(rw.capacity, rw.storage.iron + action.deltaCost.iron));
        rw.storage.timber = Math.max(0, Math.min(rw.capacity, rw.storage.timber + action.deltaCost.timber));
      }
      return { ok: true, label: action.label, touchedRails: true };
    }

    return { ok: false, reason: 'Unsupported undo action' };
  }
}
