import { evaluateTownIndustrialization, getAdjacentBuildings, getCargoCashValue, getHubStopBuilding } from './economy';
import {
  hexDistance,
  hexNeighbors,
  oppositePort,
  parseHexKey,
  railSegmentLength,
  sampleRailBezier,
} from './hex';
import { BlockOccupancy, SignalIndex, canTrainEnterHex, reserveBlockForTrain } from './signaling';
import {
  Building,
  CargoType,
  GameState,
  LOCO_SPECS,
  LineStop,
  PathStep,
  TrailStep,
  TrainLine,
  TrainState,
  WAGON_SPECS,
} from './types';

interface RouteNode {
  hexKey: string;
  inPort: number;
  elevIn: number;
  g: number;
  f: number;
  parent: RouteNode | null;
  step: PathStep | null;
}

export function findTrainPath(
  state: GameState,
  fromHexKey: string,
  currentOutPort: number,
  currentElevOut: number,
  targetHexKey: string
): PathStep[] | null {
  if (fromHexKey === targetHexKey) return [];
  const targetTile = state.tiles[targetHexKey];
  if (!targetTile || targetTile.rails.length === 0) return null;

  const startTile = state.tiles[fromHexKey];
  if (!startTile || startTile.rails.length === 0) return null;

  const targetCoords = parseHexKey(targetHexKey);
  const open: RouteNode[] = [];
  const bestG = new Map<string, number>();

  const seedPort = (outPort: number, elevOut: number, reverseBefore: boolean, basePenalty: number) => {
    const nb = hexNeighbors(startTile.q, startTile.r)[outPort];
    if (!nb) return;
    const nbTile = state.tiles[nb.key];
    if (!nbTile || nbTile.rails.length === 0) return;
    const entryPort = oppositePort(outPort);

    for (const r of nbTile.rails) {
      const matchA = r.portA === entryPort && Math.abs(r.elevA - elevOut) < 0.01;
      const matchB = r.portB === entryPort && Math.abs(r.elevB - elevOut) < 0.01;
      if (!matchA && !matchB) continue;

      const exitPort = matchA ? r.portB : r.portA;
      const exitElev = matchA ? r.elevB : r.elevA;
      const len = railSegmentLength(entryPort, exitPort, elevOut, exitElev);
      const step: PathStep = {
        hexKey: nbTile.key,
        inPort: entryPort,
        outPort: exitPort,
        elevIn: elevOut,
        elevOut: exitElev,
        length: len,
        reverseBefore,
      };
      const key = `${nbTile.key}:${exitPort}:${exitElev}`;
      const g = basePenalty + len;
      if ((bestG.get(key) ?? Infinity) <= g) continue;
      bestG.set(key, g);
      open.push({
        hexKey: nbTile.key,
        inPort: exitPort,
        elevIn: exitElev,
        g,
        f: g + hexDistance(nbTile.q, nbTile.r, targetCoords.q, targetCoords.r) * 1.6,
        parent: null,
        step,
      });
    }
  };

  // Option A: Continue forward out of currentOutPort
  seedPort(currentOutPort, currentElevOut, false, 0);

  // Option B: Reverse at startHex (terminus auto-reverse)
  const startRail = startTile.rails.find(
    (r) =>
      (r.portA === currentOutPort && Math.abs(r.elevA - currentElevOut) < 0.01) ||
      (r.portB === currentOutPort && Math.abs(r.elevB - currentElevOut) < 0.01)
  );
  if (startRail) {
    const revOutPort = startRail.portA === currentOutPort ? startRail.portB : startRail.portA;
    const revElev = startRail.portA === currentOutPort ? startRail.elevB : startRail.elevA;
    seedPort(revOutPort, revElev, true, 3.5);
  } else {
    // Fallback if rail elev changed
    for (const r of startTile.rails) {
      if (r.portA === currentOutPort) seedPort(r.portB, r.elevB, true, 3.5);
      if (r.portB === currentOutPort) seedPort(r.portA, r.elevA, true, 3.5);
    }
  }

  let goal: RouteNode | null = null;
  let iters = 0;
  while (open.length > 0 && iters < 2500) {
    iters++;
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (cur.hexKey === targetHexKey) {
      goal = cur;
      break;
    }

    const curTile = state.tiles[cur.hexKey];
    if (!curTile) continue;

    // Step forward out of cur.inPort (which actually stores exitPort from curTile!)
    const nb = hexNeighbors(curTile.q, curTile.r)[cur.inPort];
    if (nb) {
      const nbTile = state.tiles[nb.key];
      if (nbTile && nbTile.rails.length > 0) {
        const entryPort = oppositePort(cur.inPort);
        for (const r of nbTile.rails) {
          const matchA = r.portA === entryPort && Math.abs(r.elevA - cur.elevIn) < 0.01;
          const matchB = r.portB === entryPort && Math.abs(r.elevB - cur.elevIn) < 0.01;
          if (!matchA && !matchB) continue;

          const exitPort = matchA ? r.portB : r.portA;
          const exitElev = matchA ? r.elevB : r.elevA;
          const len = railSegmentLength(entryPort, exitPort, cur.elevIn, exitElev);
          const ng = cur.g + len;
          const stateKey = `${nbTile.key}:${exitPort}:${exitElev}`;
          if ((bestG.get(stateKey) ?? Infinity) <= ng) continue;
          bestG.set(stateKey, ng);
          open.push({
            hexKey: nbTile.key,
            inPort: exitPort,
            elevIn: exitElev,
            g: ng,
            f: ng + hexDistance(nbTile.q, nbTile.r, targetCoords.q, targetCoords.r) * 1.6,
            parent: cur,
            step: {
              hexKey: nbTile.key,
              inPort: entryPort,
              outPort: exitPort,
              elevIn: cur.elevIn,
              elevOut: exitElev,
              length: len,
            },
          });
        }
      }
    }
  }

  if (!goal) return null;
  const steps: PathStep[] = [];
  let walk: RouteNode | null = goal;
  while (walk) {
    if (walk.step) steps.push(walk.step);
    walk = walk.parent;
  }
  steps.reverse();
  return steps;
}

export function diagnoseLineConnectivity(
  state: GameState,
  line: TrainLine
): { ok: boolean; brokenLegIndex?: number; reason?: string } {
  if (line.stops.length < 2) {
    return { ok: false, reason: 'Add at least 2 stops' };
  }
  for (let i = 0; i < line.stops.length; i++) {
    const a = line.stops[i];
    const b = line.stops[(i + 1) % line.stops.length];
    const tileA = state.tiles[a.hexKey];
    if (!tileA || tileA.rails.length === 0) {
      return { ok: false, brokenLegIndex: i, reason: `Stop ${i + 1} has no track` };
    }
    const rA = tileA.rails[0];
    const p1 = findTrainPath(state, a.hexKey, rA.portA, rA.elevA, b.hexKey);
    const p2 = p1 ?? findTrainPath(state, a.hexKey, rA.portB, rA.elevB, b.hexKey);
    if (!p2) {
      return {
        ok: false,
        brokenLegIndex: i,
        reason: `Disconnected between Stop ${i + 1} & Stop ${((i + 1) % line.stops.length) + 1}`,
      };
    }
  }
  return { ok: true };
}

export function emitEvent(
  state: GameState,
  type: 'cash' | 'stall' | 'milestone' | 'refuel' | 'delivery',
  text: string,
  extra?: { hexKey?: string; trainId?: string; amount?: number }
): void {
  state.events.push({
    id: state.nextId++,
    type,
    text,
    hexKey: extra?.hexKey,
    trainId: extra?.trainId,
    amount: extra?.amount,
    time: state.time,
  });
  if (state.events.length > 40) {
    state.events.splice(0, state.events.length - 40);
  }
}

export function updateMilestoneProgress(state: GameState): void {
  const active = state.milestones[state.activeMilestoneIndex];
  if (!active || active.completed) return;

  if (active.targetType === 'deliver_railworks_iron_timber') {
    active.currentAmount = Math.floor(
      state.stats.deliveredToRailworks.iron + state.stats.deliveredToRailworks.timber
    );
  } else if (active.targetType === 'deliver_town_cargo') {
    active.currentAmount = Math.floor(
      state.stats.deliveredToTowns.coal +
        state.stats.deliveredToTowns.iron +
        state.stats.deliveredToTowns.timber +
        state.stats.deliveredToTowns.ingots +
        (state.stats.deliveredToTowns.plates ?? 0) +
        (state.stats.deliveredToTowns.parts ?? 0)
    );
  } else if (active.targetType === 'deliver_highland_water') {
    active.currentAmount = Math.floor(state.stats.deliveredHighlandWater);
  } else if (active.targetType === 'deliver_total_cargo') {
    active.currentAmount = Math.floor(state.stats.totalDeliveredAll);
  } else if (active.targetType === 'earn_cash') {
    active.currentAmount = Math.floor(state.stats.totalCashEarned);
  }

  if (active.currentAmount >= active.targetAmount) {
    active.completed = true;
    state.cash += active.rewardCash;
    const rw = state.buildings[state.railworksId];
    if (rw) {
      rw.storage.iron = Math.min(rw.capacity, rw.storage.iron + active.rewardIron);
      rw.storage.timber = Math.min(rw.capacity, rw.storage.timber + active.rewardTimber);
    }
    if (active.id === 'm1') state.unlocked.steelRails = true;
    if (active.id === 'm2') state.unlocked.freight280 = true;

    emitEvent(state, 'milestone', `Milestone Complete: ${active.title}! (+$${active.rewardCash})`, {
      hexKey: rw?.hexKey,
      amount: active.rewardCash,
    });

    if (state.activeMilestoneIndex + 1 < state.milestones.length) {
      state.activeMilestoneIndex++;
    } else {
      // Spawn endless procedural regional contract
      const contractNum = state.milestones.length - 3;
      const target = Math.round(state.stats.totalDeliveredAll + 120 + contractNum * 60);
      state.milestones.push({
        id: `contract_${contractNum}`,
        title: `Regional Contract #${contractNum}`,
        description: `Reach ${target} total regional cargo deliveries.`,
        targetType: 'deliver_total_cargo',
        targetAmount: target,
        currentAmount: Math.floor(state.stats.totalDeliveredAll),
        rewardCash: 800 + contractNum * 250,
        rewardIron: 35 + contractNum * 10,
        rewardTimber: 30 + contractNum * 10,
        completed: false,
      });
      state.activeMilestoneIndex++;
    }
  }
}

function refuelTrainAtHex(state: GameState, train: TrainState, hexKeyStr: string): void {
  const tile = state.tiles[hexKeyStr];
  if (!tile) return;

  const sources: Building[] = [];
  if (tile.buildingId && state.buildings[tile.buildingId]) {
    sources.push(state.buildings[tile.buildingId]);
  }
  for (const adj of getAdjacentBuildings(state, hexKeyStr)) {
    sources.push(adj);
  }

  for (const src of sources) {
    const isHub = src.id === state.railworksId;
    const canGiveCoal =
      src.type === 'railworks' || isHub || src.type === 'coaling_tower' || src.type === 'depot' || src.type === 'coal_mine';
    const canGiveWater =
      src.type === 'railworks' || isHub || src.type === 'water_tower' || src.type === 'depot' || src.type === 'water_pump';

    if (canGiveCoal && train.coal < train.maxCoal && src.storage.coal > 0.1) {
      const need = train.maxCoal - train.coal;
      const take = Math.min(need, src.storage.coal);
      src.storage.coal -= take;
      train.coal += take;
    }

    if (canGiveWater && train.water < train.maxWater && src.storage.water > 0.1) {
      const need = train.maxWater - train.water;
      const take = Math.min(need, src.storage.water);
      src.storage.water -= take;
      train.water += take;
    }
  }
}

function processStopCargo(state: GameState, train: TrainState, stop: LineStop): boolean {
  const bld = state.buildings[stop.buildingId];
  if (!bld) return false;

  const adj = getAdjacentBuildings(state, stop.hexKey);
  const stopTile = state.tiles[stop.hexKey];
  let transferred = false;

  // Refuel first
  refuelTrainAtHex(state, train, stop.hexKey);

  // 1. UNLOAD
  if (stop.action === 'unload' || stop.action === 'both') {
    for (const w of train.wagons) {
      if (!w.cargo || w.amount <= 0.01) continue;
      if (stop.cargoFilter !== 'any' && w.cargo !== stop.cargoFilter) continue;

      // Deliver to Railworks
      if (bld.type === 'railworks' && w.cargo !== 'water') {
        const space = Math.max(0, bld.capacity - bld.storage[w.cargo]);
        const drop = Math.min(w.amount, space);
        if (drop > 0.01) {
          bld.storage[w.cargo] += drop;
          w.amount -= drop;
          if (w.amount < 0.01) {
            w.amount = 0;
            w.cargo = null;
          }
          state.stats.deliveredToRailworks[w.cargo ?? 'coal'] += drop;
          state.stats.totalDeliveredAll += drop;
          transferred = true;
        }
        continue;
      }

      // Deliver Coal directly to Coaling Tower (or adjacent Coaling Tower)
      if (w.cargo === 'coal') {
        const coalTargets = [bld, ...adj].filter((b) => b.type === 'coaling_tower');
        for (const ct of coalTargets) {
          if (w.amount <= 0.01) break;
          const space = Math.max(0, ct.capacity - ct.storage.coal);
          const drop = Math.min(w.amount, space);
          if (drop > 0.01) {
            ct.storage.coal += drop;
            w.amount -= drop;
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Deliver Water to Water Tower (directly or adjacent)
      if (w.cargo === 'water') {
        const waterTargets = [bld, ...adj].filter((b) => b.type === 'water_tower' || b.type === 'depot');
        for (const wt of waterTargets) {
          if (w.amount <= 0.01) break;
          const space = Math.max(0, wt.capacity - wt.storage.water);
          const drop = Math.min(w.amount, space);
          if (drop > 0.01) {
            wt.storage.water += drop;
            w.amount -= drop;
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            const wtTile = state.tiles[wt.hexKey];
            if (wtTile && wtTile.elevation >= 2) {
              state.stats.deliveredHighlandWater += drop;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Deliver Iron / Coal to adjacent Ingot Smelter
      if ((w.cargo === 'iron' || w.cargo === 'coal') && w.amount > 0.01) {
        const cargoKey = w.cargo;
        const smelters = adj.filter((b) => b.type === 'smelter');
        for (const sm of smelters) {
          if (w.amount <= 0.01) break;
          const space = Math.max(0, sm.capacity - sm.storage[cargoKey]);
          const drop = Math.min(w.amount, space);
          if (drop > 0.01) {
            sm.storage[cargoKey] += drop;
            w.amount -= drop;
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Deliver Ingots / Coal to adjacent Steel Rolling Mill
      if ((w.cargo === 'ingots' || w.cargo === 'coal') && w.amount > 0.01) {
        const cargoKey = w.cargo;
        const mills = adj.filter((b) => b.type === 'rolling_mill');
        for (const rm of mills) {
          if (w.amount <= 0.01) break;
          const space = Math.max(0, rm.capacity - rm.storage[cargoKey]);
          const drop = Math.min(w.amount, space);
          if (drop > 0.01) {
            rm.storage[cargoKey] += drop;
            w.amount -= drop;
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Deliver Plates / Ingots to adjacent Machine Works
      if ((w.cargo === 'plates' || w.cargo === 'ingots') && w.amount > 0.01) {
        const cargoKey = w.cargo;
        const works = adj.filter((b) => b.type === 'machine_works');
        for (const mw of works) {
          if (w.amount <= 0.01) break;
          const space = Math.max(0, mw.capacity - mw.storage[cargoKey]);
          const drop = Math.min(w.amount, space);
          if (drop > 0.01) {
            mw.storage[cargoKey] += drop;
            w.amount -= drop;
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Deliver Coal / Iron / Timber / Steel Ingots / Plates / Parts to adjacent Towns for Cash & Growth!
      if (w.cargo && w.cargo !== 'water' && w.amount > 0.01) {
        const towns = adj.filter((b) => b.type === 'town');
        for (const town of towns) {
          if (w.amount <= 0.01) break;
          const cargoKey = w.cargo;
          if (!cargoKey) break;
          const townTile = state.tiles[town.hexKey];
          const drop = w.amount;
          const cashEarned = Math.round(drop * getCargoCashValue(cargoKey, townTile?.elevation ?? 1));
          w.amount = 0;
          w.cargo = null;
          const growthWeight =
            cargoKey === 'parts' ? 4.5 : cargoKey === 'plates' ? 3.5 : cargoKey === 'ingots' ? 2.5 : 1.0;
          town.totalDelivered += drop * growthWeight;
          town.storage[cargoKey] = Math.min(town.capacity, town.storage[cargoKey] + drop);
          state.cash += cashEarned;
          state.stats.deliveredToTowns[cargoKey] += drop;
          if (town.id === state.railworksId) {
            state.stats.deliveredToRailworks[cargoKey] += drop;
          }
          state.stats.totalCashEarned += cashEarned;
          state.stats.totalDeliveredAll += drop;
          transferred = true;
          emitEvent(state, 'cash', `+$${cashEarned} (${Math.round(drop)} ${cargoKey} to ${town.name})`, {
            hexKey: town.hexKey,
            trainId: train.id,
            amount: cashEarned,
          });
          evaluateTownIndustrialization(state, town);
        }
      }

      // Deliver leftover non-water cargo to adjacent Storage Yards
      if (w.cargo && w.cargo !== 'water' && w.amount > 0.01) {
        const cargoKey = w.cargo;
        const yards = adj.filter((b) => b.type === 'storage_yard');
        for (const sy of yards) {
          if (w.amount <= 0.01) break;
          const space = Math.max(0, sy.capacity - sy.storage[cargoKey]);
          const drop = Math.min(w.amount, space);
          if (drop > 0.01) {
            sy.storage[cargoKey] += drop;
            w.amount -= drop;
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Unload into Train Stop buffer if anything left and stop accepts it
      if (w.cargo && w.amount > 0.01 && bld.type === 'train_stop' && !adj.some((b) => b.type === 'town')) {
        // Only dump into stop buffer if there's an adjacent consumer/tower, otherwise keep on train
      }
    }
  }

  // 2. LOAD
  if (stop.action === 'load' || stop.action === 'both') {
    const loadSources: Building[] = [];
    for (const a of adj) {
      if (
        a.type === 'coal_mine' ||
        a.type === 'iron_mine' ||
        a.type === 'lumber_camp' ||
        a.type === 'water_pump' ||
        a.type === 'smelter' ||
        a.type === 'rolling_mill' ||
        a.type === 'machine_works' ||
        a.type === 'storage_yard'
      ) {
        loadSources.push(a);
      }
    }
    if (bld.type === 'railworks') {
      loadSources.push(bld);
    } else if (bld.type === 'train_stop') {
      loadSources.push(bld);
    }

    for (const w of train.wagons) {
      const space = w.capacity - w.amount;
      if (space <= 0.01) continue;
      const allowed = WAGON_SPECS[w.type].allowedCargo;

      for (const src of loadSources) {
        if (w.capacity - w.amount <= 0.01) break;
        const candidates: CargoType[] = w.cargo
          ? [w.cargo]
          : allowed.filter((c) => stop.cargoFilter === 'any' || stop.cargoFilter === c);

        for (const cargo of candidates) {
          if (stop.cargoFilter !== 'any' && stop.cargoFilter !== cargo) continue;
          if (!allowed.includes(cargo)) continue;
          if (src.type === 'smelter' && cargo !== 'ingots') continue;
          if (src.type === 'rolling_mill' && cargo !== 'plates') continue;
          if (src.type === 'machine_works' && cargo !== 'parts') continue;
          // Don't drain Railworks below a tiny reserve unless explicitly requested
          const available = src.storage[cargo];
          if (available <= 0.2) continue;
          const take = Math.min(w.capacity - w.amount, available);
          if (take > 0.05) {
            src.storage[cargo] -= take;
            w.cargo = cargo;
            w.amount += take;
            transferred = true;
            break;
          }
        }
      }
    }
  }

  if (transferred) {
    updateMilestoneProgress(state);
  }
  void stopTile;
  return transferred;
}

function getParkedStep(state: GameState, train: TrainState): PathStep {
  const tile = state.tiles[train.lastHexKey];
  const r = tile?.rails[0];
  const inP = train.lastInPort >= 0 ? train.lastInPort : r?.portA ?? 3;
  const outP = train.lastOutPort >= 0 ? train.lastOutPort : r?.portB ?? 0;
  const eIn = r ? (r.portA === inP ? r.elevA : r.elevB) : tile?.elevation ?? 1;
  const eOut = r ? (r.portB === outP ? r.elevB : r.elevA) : tile?.elevation ?? 1;
  return {
    hexKey: train.lastHexKey,
    inPort: inP,
    outPort: outP,
    elevIn: eIn,
    elevOut: eOut,
    length: railSegmentLength(inP, outP, eIn, eOut),
  };
}

function getCurrentStep(state: GameState, train: TrainState): PathStep {
  if (train.path.length > 0 && train.pathIndex < train.path.length) {
    return train.path[train.pathIndex];
  }
  return getParkedStep(state, train);
}

function computeTrainMass(train: TrainState): number {
  let mass = LOCO_SPECS[train.locoType].mass;
  for (const w of train.wagons) {
    mass += WAGON_SPECS[w.type].emptyMass + w.amount * 0.55;
  }
  return mass;
}

const REVERSE_DURATION = 1.1;

function triggerTrainReverse(train: TrainState): void {
  train.status = 'reversing';
  train.waitTimer = REVERSE_DURATION;
  const tmpIn = train.lastInPort;
  train.lastInPort = train.lastOutPort;
  train.lastOutPort = tmpIn;
  // Discard prior forward trail so tail cars align behind the flipped locomotive rather than overlapping
  train.trail = [];
}

export function tickTrains(state: GameState, dt: number, signalIndex: SignalIndex, occ: BlockOccupancy): void {
  for (const train of Object.values(state.trains)) {
    const spec = LOCO_SPECS[train.locoType];

    // Check stall recovery if player manually refueled or towed
    if (train.status === 'stalled_coal' || train.status === 'stalled_water') {
      train.speed = 0;
      train.effort = 0;
      continue;
    }

    const line = train.lineId ? state.lines[train.lineId] : null;
    if (!line || line.stops.length === 0) {
      train.status = 'idle';
      train.speed = 0;
      train.effort = 0;
      continue;
    }

    if (train.currentStopIndex >= line.stops.length) {
      train.currentStopIndex = 0;
    }

    // Retry disconnected route once per second
    if (train.status === 'no_route') {
      train.speed = 0;
      train.effort = 0;
      train.waitTimer -= dt;
      if (train.waitTimer > 0) continue;
      train.status = 'running';
      train.path = [];
    }

    // Handle loading / reversing pause
    if (train.status === 'loading' || train.status === 'reversing') {
      train.speed = 0;
      train.effort = 0.08;
      train.waitTimer -= dt;
      const currentStop = line.stops[train.currentStopIndex];
      if (train.status === 'loading' && currentStop) {
        processStopCargo(state, train, currentStop);
      }
      if (train.waitTimer <= 0) {
        if (train.status === 'loading') {
          train.currentStopIndex = (train.currentStopIndex + 1) % line.stops.length;
        }
        const nextStop = line.stops[train.currentStopIndex];
        const path = findTrainPath(
          state,
          train.lastHexKey,
          train.lastOutPort,
          getCurrentStep(state, train).elevOut,
          nextStop.hexKey
        );
        if (path === null) {
          train.status = 'no_route';
          train.waitTimer = 1.0;
          train.path = [];
        } else if (path.length === 0) {
          train.status = 'loading';
          train.waitTimer = 1.4;
        } else {
          train.path = path;
          train.pathIndex = 0;
          train.segProgress = 0;
          if (path[0].reverseBefore) {
            path[0].reverseBefore = false;
            triggerTrainReverse(train);
          } else {
            train.status = 'running';
          }
        }
      }
      continue;
    }

    // Ensure train has a path to currentStopIndex
    if (train.path.length === 0 || train.pathIndex >= train.path.length) {
      const targetStop = line.stops[train.currentStopIndex];
      const curStep = getCurrentStep(state, train);
      const path = findTrainPath(state, train.lastHexKey, train.lastOutPort, curStep.elevOut, targetStop.hexKey);
      if (path === null) {
        train.status = 'no_route';
        train.waitTimer = 1.0;
        train.speed = 0;
        train.effort = 0;
        continue;
      }
      if (path.length === 0) {
        train.status = 'loading';
        train.waitTimer = 1.4;
        processStopCargo(state, train, targetStop);
        continue;
      }
      train.path = path;
      train.pathIndex = 0;
      train.segProgress = 0;
      if (path[0].reverseBefore) {
        path[0].reverseBefore = false;
        triggerTrainReverse(train);
        continue;
      }
    }

    // Active running tick
    const step = train.path[train.pathIndex];
    const tile = state.tiles[step.hexKey];
    if (!tile) continue;

    // Station / block departure gate: wait in station until corridor ahead is free
    if (train.segProgress === 0 && step.hexKey !== train.lastHexKey) {
      if (!canTrainEnterHex(state, signalIndex, occ, train, step.hexKey)) {
        train.status = 'waiting_signal';
        train.speed = 0;
        train.effort = 0.05;
        continue;
      }
      if (train.trail.length === 0) {
        train.trail.unshift(getParkedStep(state, train));
      }
      reserveBlockForTrain(signalIndex, occ, train.id, step.hexKey);
      train.lastHexKey = step.hexKey;
      train.lastInPort = step.inPort;
      train.lastOutPort = step.outPort;
    }

    // Auto-signaling check when approaching end of current hex (>= 0.82)
    const nextStep = train.path[train.pathIndex + 1];
    if (nextStep && train.segProgress >= 0.82) {
      if (!canTrainEnterHex(state, signalIndex, occ, train, nextStep.hexKey)) {
        train.status = 'waiting_signal';
        train.speed = 0;
        train.effort = 0.05;
        continue;
      }
    }
    if (train.status === 'waiting_signal') {
      if (nextStep && !canTrainEnterHex(state, signalIndex, occ, train, nextStep.hexKey)) {
        train.speed = 0;
        continue;
      }
      train.status = 'running';
    }

    const sample = sampleRailBezier(
      tile.q,
      tile.r,
      step.inPort,
      step.outPort,
      step.elevIn,
      step.elevOut,
      train.segProgress
    );

    const rail = tile.rails.find(
      (r) =>
        (r.portA === step.inPort && r.portB === step.outPort) ||
        (r.portB === step.inPort && r.portA === step.outPort)
    );
    const railSpeedMult = rail?.tier === 'steel' ? 1.35 : 1.0;

    const totalMass = computeTrainMass(train);
    const tractivePower =
      spec.tractivePower * (train.boilerLevel === 3 ? 1.5 : train.boilerLevel === 2 ? 1.25 : 1.0);
    const upSlope = Math.max(0, sample.slope);
    const gradeLoad = (totalMass * upSlope * 2.4) / tractivePower;
    const overloadPenalty = Math.max(0, totalMass - tractivePower) * 0.012;
    const targetSpeed = (train.maxSpeed * railSpeedMult) / (1 + gradeLoad + overloadPenalty);

    train.speed += (targetSpeed - train.speed) * Math.min(1, dt * 3.5);
    train.effort = Math.min(1.6, Math.max(0.2, 0.28 + upSlope * 2.0 + (totalMass / tractivePower) * 0.35));

    // Burn Coal & Water
    train.coal = Math.max(0, train.coal - spec.coalBurnRate * train.effort * dt);
    train.water = Math.max(0, train.water - spec.waterBurnRate * train.effort * dt);

    if (train.coal <= 0) {
      train.coal = 0;
      train.status = 'stalled_coal';
      train.speed = 0;
      train.effort = 0;
      emitEvent(state, 'stall', `${train.name} stalled: Out of Coal!`, {
        hexKey: step.hexKey,
        trainId: train.id,
      });
      continue;
    }
    if (train.water <= 0) {
      train.water = 0;
      train.status = 'stalled_water';
      train.speed = 0;
      train.effort = 0;
      emitEvent(state, 'stall', `${train.name} stalled: Out of Water!`, {
        hexKey: step.hexKey,
        trainId: train.id,
      });
      continue;
    }

    // Advance along Bézier arc length
    const ds = train.speed * dt;
    train.wheelAngle += ds * 5.2;
    train.segProgress += ds / Math.max(0.5, step.length);

    while (train.segProgress >= 1) {
      const peekNext = train.path[train.pathIndex + 1];
      if (peekNext && !canTrainEnterHex(state, signalIndex, occ, train, peekNext.hexKey)) {
        train.segProgress = 0.94;
        train.status = 'waiting_signal';
        train.speed = 0;
        train.effort = 0.05;
        break;
      }

      const overflow = (train.segProgress - 1) * step.length;
      // Record completed hex into trail
      train.trail.unshift({
        hexKey: step.hexKey,
        inPort: step.inPort,
        outPort: step.outPort,
        elevIn: step.elevIn,
        elevOut: step.elevOut,
        length: step.length,
      });
      if (train.trail.length > 14) train.trail.length = 14;

      train.lastHexKey = step.hexKey;
      train.lastInPort = step.inPort;
      train.lastOutPort = step.outPort;

      // Refuel while passing through service buildings
      refuelTrainAtHex(state, train, step.hexKey);

      train.pathIndex++;
      if (train.pathIndex >= train.path.length) {
        // Arrived at target stop!
        train.segProgress = 0.5;
        train.status = 'loading';
        train.waitTimer = 1.4;
        const stop = line.stops[train.currentStopIndex];
        if (stop) {
          processStopCargo(state, train, stop);
        }
        break;
      } else {
        const nextS = train.path[train.pathIndex];
        if (nextS.reverseBefore) {
          nextS.reverseBefore = false;
          train.segProgress = 0;
          triggerTrainReverse(train);
          break;
        }
        reserveBlockForTrain(signalIndex, occ, train.id, nextS.hexKey);
        train.lastHexKey = nextS.hexKey;
        train.lastInPort = nextS.inPort;
        train.lastOutPort = nextS.outPort;
        train.segProgress = overflow / Math.max(0.5, nextS.length);
      }
    }
  }
}

export function getEmergencyTowFee(state: GameState, train: TrainState): number {
  const trainTile = state.tiles[train.lastHexKey];
  if (!trainTile) return 40;
  let bestDist = 999;
  for (const bld of Object.values(state.buildings)) {
    if (bld.type !== 'railworks' && bld.type !== 'depot') continue;
    const bt = state.tiles[bld.hexKey];
    if (!bt || bt.rails.length === 0) continue;
    const d = hexDistance(trainTile.q, trainTile.r, bt.q, bt.r);
    if (d < bestDist) bestDist = d;
  }
  if (bestDist === 999) {
    const hub = getHubStopBuilding(state);
    if (hub && state.tiles[hub.hexKey]) {
      bestDist = hexDistance(trainTile.q, trainTile.r, state.tiles[hub.hexKey].q, state.tiles[hub.hexKey].r);
    }
  }
  return Math.max(40, Math.round(bestDist * 10));
}

export function emergencyTowTrain(state: GameState, trainId: string): { ok: boolean; fee: number; depotName: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, fee: 0, depotName: '' };
  const trainTile = state.tiles[train.lastHexKey];

  let bestDepot: Building | null = null;
  let bestDist = Infinity;
  for (const bld of Object.values(state.buildings)) {
    if (bld.type !== 'railworks' && bld.type !== 'depot') continue;
    const bt = state.tiles[bld.hexKey];
    if (!bt || bt.rails.length === 0) continue;
    const d = trainTile ? hexDistance(trainTile.q, trainTile.r, bt.q, bt.r) : 0;
    if (d < bestDist) {
      bestDist = d;
      bestDepot = bld;
    }
  }
  if (!bestDepot) bestDepot = getHubStopBuilding(state) ?? state.buildings[state.railworksId];

  const fee = getEmergencyTowFee(state, train);
  // Deduct up to fee (never soft-locks even if cash < fee)
  state.cash = Math.max(0, state.cash - fee);

  const depotTile = state.tiles[bestDepot.hexKey];
  const r = depotTile?.rails[0];
  train.lastHexKey = bestDepot.hexKey;
  train.lastInPort = r?.portA ?? 3;
  train.lastOutPort = r?.portB ?? 0;
  train.path = [];
  train.pathIndex = 0;
  train.segProgress = 0.5;
  train.trail = [];
  train.coal = Math.max(train.coal, Math.round(train.maxCoal * 0.45));
  train.water = Math.max(train.water, Math.round(train.maxWater * 0.45));
  train.speed = 0;
  train.status = train.lineId ? 'running' : 'idle';

  return { ok: true, fee, depotName: bestDepot.name };
}

export interface CarTransform {
  kind: 'loco' | 'tender' | 'wagon';
  wagonIndex?: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
}

function sampleDistanceBack(
  state: GameState,
  curStep: PathStep,
  curProgress: number,
  trail: TrailStep[],
  backDist: number
): { x: number; y: number; z: number; tx: number; ty: number; tz: number } {
  let rem = backDist;
  const distOnCur = curProgress * curStep.length;
  if (rem <= distOnCur) {
    const t = Math.max(0, curProgress - rem / Math.max(0.1, curStep.length));
    const tile = state.tiles[curStep.hexKey];
    if (tile) {
      return sampleRailBezier(tile.q, tile.r, curStep.inPort, curStep.outPort, curStep.elevIn, curStep.elevOut, t);
    }
  }
  rem -= distOnCur;

  for (const tr of trail) {
    if (rem <= tr.length) {
      const t = Math.max(0, 1 - rem / Math.max(0.1, tr.length));
      const tile = state.tiles[tr.hexKey];
      if (tile) {
        return sampleRailBezier(tile.q, tile.r, tr.inPort, tr.outPort, tr.elevIn, tr.elevOut, t);
      }
    }
    rem -= tr.length;
  }

  // Fallback extrapolate behind curStep/trail tail
  const tail = trail[trail.length - 1] ?? curStep;
  const tile = state.tiles[tail.hexKey];
  const s = tile
    ? sampleRailBezier(tile.q, tile.r, tail.inPort, tail.outPort, tail.elevIn, tail.elevOut, 0)
    : { x: 0, y: 0.45, z: 0, tx: 1, ty: 0, tz: 0 };
  return {
    x: s.x - s.tx * rem,
    y: s.y - s.ty * rem,
    z: s.z - s.tz * rem,
    tx: s.tx,
    ty: s.ty,
    tz: s.tz,
  };
}

export function getTrainCarTransforms(state: GameState, train: TrainState): CarTransform[] {
  const pendingDepart =
    train.segProgress === 0 &&
    Boolean(train.path[train.pathIndex] && train.path[train.pathIndex].hexKey !== train.lastHexKey);
  const curStep = pendingDepart ? getParkedStep(state, train) : getCurrentStep(state, train);
  const curProgress = pendingDepart ? 0.5 : train.segProgress;
  const cars: CarTransform[] = [];

  const locoSample = sampleDistanceBack(state, curStep, curProgress, train.trail, 0);
  if (train.status === 'reversing') {
    const turnFrac = 1 - Math.max(0, Math.min(1, train.waitTimer / REVERSE_DURATION));
    const angle = (1 - turnFrac) * Math.PI;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const rx = locoSample.tx * c - locoSample.tz * s;
    const rz = locoSample.tx * s + locoSample.tz * c;
    cars.push({ ...locoSample, kind: 'loco', tx: rx, tz: rz });
  } else {
    cars.push({ kind: 'loco', ...locoSample });
  }

  const hasTender = LOCO_SPECS[train.locoType].hasTender;
  let offset = hasTender ? 0.54 : 0.46;
  if (hasTender) {
    const tenderSample = sampleDistanceBack(state, curStep, curProgress, train.trail, offset);
    cars.push({ kind: 'tender', ...tenderSample });
    offset += 0.48;
  }

  for (let i = 0; i < train.wagons.length; i++) {
    const wSample = sampleDistanceBack(state, curStep, curProgress, train.trail, offset);
    cars.push({ kind: 'wagon', wagonIndex: i, ...wSample });
    offset += 0.46;
  }

  return cars;
}
