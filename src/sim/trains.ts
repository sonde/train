import {
  LOCO_COAL_RESERVE,
  evaluateTownIndustrialization,
  getAdjacentBuildings,
  getCargoCashValue,
  getHubStopBuilding,
  getPlatesStorageCap,
  getStationCargoProfile,
} from './economy';
import {
  hexDistance,
  hexNeighbors,
  oppositePort,
  parseHexKey,
  railSegmentLength,
  sampleRailBezier,
} from './hex';
import {
  BlockOccupancy,
  SignalIndex,
  canTrainEnterHex,
  getRailParallelLayout,
  getSameDirectionCorridorLeader,
  getStationLaneOffsets,
  isSafePassingHex,
  pickFreeStationLane,
  reserveBlockForTrain,
  stationRailLaneWeight,
} from './signaling';
import { getIndustrialPoolBuildings, getNetworkStock } from './trackBuilder';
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
  entryPort: number;
  exitPort: number;
  elevEntry: number;
  elevExit: number;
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

  const expandOutPort = (
    parent: RouteNode | null,
    fromTile: typeof startTile,
    outPort: number,
    elevOut: number,
    reverseBefore: boolean,
    baseG: number
  ) => {
    const nb = hexNeighbors(fromTile.q, fromTile.r)[outPort];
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
      const ng = baseG + len;
      const stateKey = `${nbTile.key}:${exitPort}:${exitElev}`;
      if ((bestG.get(stateKey) ?? Infinity) <= ng) continue;
      bestG.set(stateKey, ng);
      open.push({
        hexKey: nbTile.key,
        entryPort,
        exitPort,
        elevEntry: elevOut,
        elevExit: exitElev,
        g: ng,
        f: ng + hexDistance(nbTile.q, nbTile.r, targetCoords.q, targetCoords.r) * 1.6,
        parent,
        step: {
          hexKey: nbTile.key,
          inPort: entryPort,
          outPort: exitPort,
          elevIn: elevOut,
          elevOut: exitElev,
          length: len,
          reverseBefore: reverseBefore || undefined,
        },
      });
    }
  };

  // Option A: Continue forward out of currentOutPort
  expandOutPort(null, startTile, currentOutPort, currentElevOut, false, 0);

  // Option B: Reverse at startHex (terminus / station auto-reverse & multi-track station switching)
  const startBld = startTile.buildingId ? state.buildings[startTile.buildingId] : null;
  const isStartStationOrDepot = Boolean(
    startBld && (startBld.type === 'train_stop' || startBld.type === 'depot' || startBld.type === 'railworks')
  );
  const startRail = startTile.rails.find(
    (r) =>
      (r.portA === currentOutPort && Math.abs(r.elevA - currentElevOut) < 0.01) ||
      (r.portB === currentOutPort && Math.abs(r.elevB - currentElevOut) < 0.01)
  );
  if (startRail) {
    const revOutPort = startRail.portA === currentOutPort ? startRail.portB : startRail.portA;
    const revElev = startRail.portA === currentOutPort ? startRail.elevB : startRail.elevA;
    expandOutPort(null, startTile, revOutPort, revElev, true, 3.5);
  } else {
    for (const r of startTile.rails) {
      if (r.portA === currentOutPort) expandOutPort(null, startTile, r.portB, r.elevB, true, 3.5);
      if (r.portB === currentOutPort) expandOutPort(null, startTile, r.portA, r.elevA, true, 3.5);
    }
  }
  if (isStartStationOrDepot && startTile.rails.length > 1) {
    for (const r of startTile.rails) {
      for (const [p, e] of [
        [r.portA, r.elevA],
        [r.portB, r.elevB],
      ] as const) {
        if (p === currentOutPort && Math.abs(e - currentElevOut) < 0.01) continue;
        expandOutPort(null, startTile, p, e, true, r === startRail ? 3.5 : 3.8);
      }
    }
  }

  let goal: RouteNode | null = null;
  let iters = 0;
  while (open.length > 0 && iters < 3000) {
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

    // 1. Continue forward out of cur.exitPort
    expandOutPort(cur, curTile, cur.exitPort, cur.elevExit, false, cur.g);

    // 2. Allow mid-route reversing at any Dead-End Turntable or Station/Depot/Railworks
    if (cur.step && !cur.step.reverseBefore) {
      const curBld = curTile.buildingId ? state.buildings[curTile.buildingId] : null;
      const isStation = Boolean(
        curBld && (curBld.type === 'train_stop' || curBld.type === 'depot' || curBld.type === 'railworks')
      );
      const fwdNb = hexNeighbors(curTile.q, curTile.r)[cur.exitPort];
      const fwdTile = fwdNb ? state.tiles[fwdNb.key] : null;
      const opp = oppositePort(cur.exitPort);
      const hasForwardTrack = Boolean(
        fwdTile?.rails.some(
          (nr) =>
            (nr.portA === opp && Math.abs(nr.elevA - cur.elevExit) < 0.01) ||
            (nr.portB === opp && Math.abs(nr.elevB - cur.elevExit) < 0.01)
        )
      );
      if (isStation || !hasForwardTrack) {
        expandOutPort(cur, curTile, cur.entryPort, cur.elevEntry, true, cur.g + 3.5);
      }
      if (isStation && curTile.rails.length > 1) {
        for (const r of curTile.rails) {
          for (const [p, e] of [
            [r.portA, r.elevA],
            [r.portB, r.elevB],
          ] as const) {
            if (p === cur.exitPort && Math.abs(e - cur.elevExit) < 0.01) continue;
            if (p === cur.entryPort && Math.abs(e - cur.elevEntry) < 0.01) continue;
            expandOutPort(cur, curTile, p, e, true, cur.g + 3.8);
          }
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
    let foundLegPath: PathStep[] | null = null;
    for (const rA of tileA.rails) {
      foundLegPath =
        findTrainPath(state, a.hexKey, rA.portA, rA.elevA, b.hexKey) ??
        findTrainPath(state, a.hexKey, rA.portB, rA.elevB, b.hexKey);
      if (foundLegPath) break;
    }
    if (!foundLegPath) {
      return {
        ok: false,
        brokenLegIndex: i,
        reason: `Disconnected between Stop ${i + 1} & Stop ${((i + 1) % line.stops.length) + 1}`,
      };
    }
  }
  return { ok: true };
}

export interface LineCargoDiagnosis {
  ok: boolean;
  issueKind?: 'ununloadable_cargo' | 'hub_filter_narrow' | 'shared_wagon_starvation' | 'missing_wagon_type';
  summary?: string;
  blockedCargo?: CargoType[];
  fixable: boolean;
}

export function diagnoseLineCargoFlow(state: GameState, line: TrainLine): LineCargoDiagnosis {
  const lineTrains = Object.values(state.trains).filter((t) => t.lineId === line.id);
  if (line.stops.length < 2 || lineTrains.length === 0) {
    return { ok: true, fixable: false };
  }

  const profiles = line.stops.map((s) => getStationCargoProfile(state, s.hexKey));
  const n = line.stops.length;

  const canStopUnloadCargo = (idx: number, cargo: CargoType): boolean => {
    const st = line.stops[idx];
    if (st.action !== 'unload' && st.action !== 'both') return false;
    if (st.cargoFilter !== 'any' && st.cargoFilter !== cargo) return false;
    const prof = profiles[idx];
    return prof.role === 'hub' || prof.role === 'town' || prof.role === 'yard' || prof.inputs.includes(cargo);
  };

  const loadedCargos = new Set<CargoType>();
  const coalLoadIdxs: number[] = [];
  const ironLoadIdxs: number[] = [];

  for (let i = 0; i < n; i++) {
    const st = line.stops[i];
    const prof = profiles[i];
    if (st.action === 'load' || st.action === 'both') {
      if (st.cargoFilter !== 'any' && prof.role !== 'hub') {
        loadedCargos.add(st.cargoFilter);
        if (st.cargoFilter === 'coal') coalLoadIdxs.push(i);
        if (st.cargoFilter === 'iron') ironLoadIdxs.push(i);
      } else if (prof.role === 'mine' || prof.role === 'workshop') {
        for (const c of prof.outputs) {
          loadedCargos.add(c);
          if (c === 'coal') coalLoadIdxs.push(i);
          if (c === 'iron') ironLoadIdxs.push(i);
        }
      }
    }
  }

  for (const tr of lineTrains) {
    for (const w of tr.wagons) {
      if (w.cargo && w.amount > 0.5) loadedCargos.add(w.cargo);
    }
  }

  // 1. Check whether any loaded/carried cargo has NO stop that can unload it
  const blockedCargo: CargoType[] = [];
  for (const c of loadedCargos) {
    let hasUnload = false;
    for (let i = 0; i < n; i++) {
      if (canStopUnloadCargo(i, c)) {
        hasUnload = true;
        break;
      }
    }
    if (!hasUnload) blockedCargo.push(c);
  }
  if (blockedCargo.length > 0) {
    const hasHubOnLine = profiles.some((p) => p.role === 'hub');
    const hubBld = getHubStopBuilding(state);
    const fixable = hasHubOnLine || Boolean(hubBld);
    return {
      ok: false,
      issueKind: 'ununloadable_cargo',
      blockedCargo,
      fixable,
      summary: `Wagons carrying ${blockedCargo.join(', ')} have nowhere to unload (check Millbrook's cargo filter — set it to Auto) so full wagons block other pickups!`,
    };
  }

  // 2. Check narrow single-cargo filter on Hub stop on a multi-cargo line
  if (loadedCargos.size >= 2) {
    for (let i = 0; i < n; i++) {
      if (profiles[i].role === 'hub' && (line.stops[i].cargoFilter !== 'any' || line.stops[i].action === 'load')) {
        return {
          ok: false,
          issueKind: 'hub_filter_narrow',
          fixable: true,
          summary: `${profiles[i].label} is filtered to "${line.stops[i].cargoFilter}" on a multi-cargo line — change it to Auto (In/Out) · Auto.`,
        };
      }
    }
  }

  // 3. Check single-hopper starvation: Coal Mine & Iron Mine with no unload stop between them
  const maxHoppers = Math.max(...lineTrains.map((t) => t.wagons.filter((w) => w.type === 'hopper').length));
  const hasUnloadBetween = (fromIdx: number, toIdx: number, cargo: CargoType): boolean => {
    let k = (fromIdx + 1) % n;
    let guard = 0;
    while (k !== toIdx && guard < n) {
      if (canStopUnloadCargo(k, cargo)) return true;
      k = (k + 1) % n;
      guard++;
    }
    return false;
  };
  if (maxHoppers >= 1 && coalLoadIdxs.length > 0 && ironLoadIdxs.length > 0) {
    for (const ci of coalLoadIdxs) {
      for (const ii of ironLoadIdxs) {
        if (!hasUnloadBetween(ci, ii, 'coal') || !hasUnloadBetween(ii, ci, 'iron')) {
          const hubAvail = Boolean(getHubStopBuilding(state));
          return {
            ok: false,
            issueKind: 'shared_wagon_starvation',
            blockedCargo: ['iron'],
            fixable: hubAvail,
            summary:
              'Train visits both Coal & Iron Mines without unloading at Millbrook between them — Hoppers fill with Coal and never load Iron!',
          };
        }
      }
    }
  }

  // 4. Check missing wagon types on assigned trains
  const hasAnyHopper = lineTrains.some((t) => t.wagons.some((w) => w.type === 'hopper'));
  const hasAnyFlatOrBox = lineTrains.some((t) =>
    t.wagons.some((w) => w.type === 'flatbed' || w.type === 'boxcar')
  );
  const hasAnyTanker = lineTrains.some((t) => t.wagons.some((w) => w.type === 'tanker'));
  const hasAnyCoach = lineTrains.some((t) => t.wagons.some((w) => w.type === 'coach'));
  const hasAnyLivestock = lineTrains.some((t) => t.wagons.some((w) => w.type === 'livestock'));

  if ((loadedCargos.has('coal') || loadedCargos.has('iron')) && !hasAnyHopper) {
    const blocked: CargoType[] = [];
    if (loadedCargos.has('coal')) blocked.push('coal');
    if (loadedCargos.has('iron')) blocked.push('iron');
    return {
      ok: false,
      issueKind: 'missing_wagon_type',
      blockedCargo: blocked,
      fixable: false,
      summary: 'Line hauls Coal/Iron Ore but assigned train has no Open Hopper wagon — add or switch to Hoppers.',
    };
  }
  if (
    (loadedCargos.has('timber') ||
      loadedCargos.has('ingots') ||
      loadedCargos.has('plates') ||
      loadedCargos.has('parts')) &&
    !hasAnyFlatOrBox
  ) {
    const blocked: CargoType[] = [];
    if (loadedCargos.has('timber')) blocked.push('timber');
    if (loadedCargos.has('ingots')) blocked.push('ingots');
    if (loadedCargos.has('plates')) blocked.push('plates');
    if (loadedCargos.has('parts')) blocked.push('parts');
    return {
      ok: false,
      issueKind: 'missing_wagon_type',
      blockedCargo: blocked,
      fixable: false,
      summary: 'Line hauls Timber/Ingots/Plates/Parts but assigned train has no Flatbed or Boxcar wagon.',
    };
  }
  if (loadedCargos.has('water') && !hasAnyTanker) {
    return {
      ok: false,
      issueKind: 'missing_wagon_type',
      blockedCargo: ['water'],
      fixable: false,
      summary: 'Line hauls Water but assigned train has no Water Tanker wagon.',
    };
  }
  if (loadedCargos.has('passengers') && !hasAnyCoach) {
    return {
      ok: false,
      issueKind: 'missing_wagon_type',
      blockedCargo: ['passengers'],
      fixable: false,
      summary: 'Line carries Passengers but assigned train has no Passenger Coach.',
    };
  }
  if (loadedCargos.has('livestock') && !hasAnyLivestock) {
    return {
      ok: false,
      issueKind: 'missing_wagon_type',
      blockedCargo: ['livestock'],
      fixable: false,
      summary: 'Line hauls Livestock but assigned train has no Cattle Car.',
    };
  }

  return { ok: true, fixable: false };
}

export function fixLineCargoFlow(state: GameState, lineId: string): { ok: boolean; changes: string[] } {
  const line = state.lines[lineId];
  if (!line) return { ok: false, changes: [] };

  const changes: string[] = [];

  // 1. Open all Hub stops on the line to Auto (In/Out) · Auto
  let hasHubStop = false;
  for (const st of line.stops) {
    const prof = getStationCargoProfile(state, st.hexKey);
    if (prof.role === 'hub') {
      hasHubStop = true;
      if (st.action !== 'both' || st.cargoFilter !== 'any') {
        st.action = 'both';
        st.cargoFilter = 'any';
        changes.push(`Set ${prof.label} to Auto (In/Out) · Auto`);
      }
    }
  }

  // 2. If there is no Hub stop at all, add Millbrook hub stop
  const hubBld = getHubStopBuilding(state);
  if (!hasHubStop && hubBld) {
    line.stops.push({
      buildingId: hubBld.id,
      hexKey: hubBld.hexKey,
      action: 'both',
      cargoFilter: 'any',
      waitMode: 'brief',
    });
    changes.push(`Added ${hubBld.name} unload stop`);
  }

  // 3. Separate Coal & Iron mine stops with a Millbrook hub unload if hoppers visit both consecutively
  if (hubBld) {
    const lineTrains = Object.values(state.trains).filter((t) => t.lineId === line.id);
    const maxHoppers =
      lineTrains.length > 0
        ? Math.max(...lineTrains.map((t) => t.wagons.filter((w) => w.type === 'hopper').length))
        : 0;
    if (maxHoppers >= 1) {
      const findMineStopIdxs = (cargo: 'coal' | 'iron'): number[] => {
        const out: number[] = [];
        for (let i = 0; i < line.stops.length; i++) {
          const st = line.stops[i];
          const prof = getStationCargoProfile(state, st.hexKey);
          if ((st.action === 'load' || st.action === 'both') && (st.cargoFilter === cargo || prof.outputs.includes(cargo))) {
            out.push(i);
          }
        }
        return out;
      };
      const hasHubOrUnloadBetween = (fromIdx: number, toIdx: number, cargo: CargoType): boolean => {
        const n = line.stops.length;
        let k = (fromIdx + 1) % n;
        let guard = 0;
        while (k !== toIdx && guard < n) {
          const st = line.stops[k];
          const prof = getStationCargoProfile(state, st.hexKey);
          if (
            (st.action === 'unload' || st.action === 'both') &&
            (st.cargoFilter === 'any' || st.cargoFilter === cargo) &&
            (prof.role === 'hub' || prof.role === 'town' || prof.role === 'yard')
          ) {
            return true;
          }
          k = (k + 1) % n;
          guard++;
        }
        return false;
      };

      const coalIdxs = findMineStopIdxs('coal');
      const ironIdxs = findMineStopIdxs('iron');
      if (coalIdxs.length > 0 && ironIdxs.length > 0) {
        const ci = coalIdxs[0];
        const ii = ironIdxs[0];
        if (!hasHubOrUnloadBetween(ci, ii, 'coal')) {
          const insertIdx = ii === 0 ? line.stops.length : ii;
          line.stops.splice(insertIdx, 0, {
            buildingId: hubBld.id,
            hexKey: hubBld.hexKey,
            action: 'both',
            cargoFilter: 'any',
            waitMode: 'brief',
          });
          changes.push(`Inserted ${hubBld.name} return leg between Coal & Iron Mines so Hopper arrives empty`);
        }
        const coalIdxs2 = findMineStopIdxs('coal');
        const ironIdxs2 = findMineStopIdxs('iron');
        if (coalIdxs2.length > 0 && ironIdxs2.length > 0 && !hasHubOrUnloadBetween(ironIdxs2[0], coalIdxs2[0], 'iron')) {
          const insertIdx = coalIdxs2[0] === 0 ? line.stops.length : coalIdxs2[0];
          line.stops.splice(insertIdx, 0, {
            buildingId: hubBld.id,
            hexKey: hubBld.hexKey,
            action: 'both',
            cargoFilter: 'any',
            waitMode: 'brief',
          });
          changes.push(`Inserted ${hubBld.name} return leg after Iron Mine`);
        }
      }
    }
  }

  for (const tr of Object.values(state.trains)) {
    if (tr.lineId === line.id) {
      tr.path = [];
      tr.signalWaitSec = 0;
      if (tr.status === 'no_route' || tr.status === 'waiting_signal') {
        tr.status = 'running';
      }
      if (tr.currentStopIndex >= line.stops.length) tr.currentStopIndex = 0;
    }
  }

  return { ok: changes.length > 0, changes };
}

function recordTrainRevenue(state: GameState, train: TrainState, cashEarned: number): void {
  if (cashEarned <= 0) return;
  train.lifetimeRevenue = (train.lifetimeRevenue ?? 0) + cashEarned;
  if (!train.revenueLog) train.revenueLog = [];
  train.revenueLog.push({ time: state.time, amount: cashEarned });
  const cutoff = state.time - 300;
  if (train.revenueLog.length > 8 && train.revenueLog[0].time < cutoff) {
    train.revenueLog = train.revenueLog.filter((e) => e.time >= cutoff);
  }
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

export const EMERGENCY_REFUEL_COST = 25;

export function emergencyRefuelTrain(
  state: GameState,
  trainId: string
): { ok: boolean; fee?: number; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (state.cash < EMERGENCY_REFUEL_COST) {
    return { ok: false, reason: `Need $${EMERGENCY_REFUEL_COST} for emergency coal tender` };
  }
  state.cash -= EMERGENCY_REFUEL_COST;
  train.coal = train.maxCoal;
  train.water = train.maxWater;
  train.speed = 0;
  train.status = train.lineId ? 'running' : 'idle';
  emitEvent(state, 'refuel', `${train.name} refueled on site (-$${EMERGENCY_REFUEL_COST})`, {
    hexKey: train.lastHexKey,
    trainId: train.id,
  });
  return { ok: true, fee: EMERGENCY_REFUEL_COST };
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
      src.type === 'railworks' ||
      isHub ||
      src.type === 'coaling_tower' ||
      src.type === 'depot' ||
      src.type === 'coal_mine' ||
      src.type === 'storage_yard';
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

  // Any station / yard on the network is supplied from the shared Millbrook stockpile,
  // so locomotives top up wherever they stop instead of only beside a mine or the hub.
  const isServicePoint = sources.some(
    (b) => b.type === 'train_stop' || b.type === 'depot' || b.type === 'railworks' || b.type === 'town'
  );
  if (isServicePoint) {
    if (train.coal < train.maxCoal * 0.95) {
      train.coal += drawNetworkFuel(state, 'coal', train.maxCoal - train.coal);
    }
    if (train.water < train.maxWater * 0.95) {
      train.water += drawNetworkFuel(state, 'water', train.maxWater - train.water);
    }
  }

  stokeFromOwnCargo(train);
}

/** Removes up to `amount` of coal/water from the shared industrial pool; returns what was taken. */
function drawNetworkFuel(state: GameState, cargo: 'coal' | 'water', amount: number): number {
  if (amount <= 0.05) return 0;
  let remaining = amount;
  for (const b of getIndustrialPoolBuildings(state)) {
    const have = b.storage[cargo] ?? 0;
    if (have <= 0.05) continue;
    const take = Math.min(have, remaining);
    b.storage[cargo] = have - take;
    remaining -= take;
    if (remaining <= 0.05) break;
  }
  return amount - remaining;
}

/** A train hauling coal in its own hoppers shovels some into the firebox when running low. */
function stokeFromOwnCargo(train: TrainState): void {
  if (train.coal >= train.maxCoal * 0.25) return;
  for (const w of train.wagons) {
    if (w.cargo !== 'coal' || w.amount <= 0.05) continue;
    const take = Math.min(w.amount, train.maxCoal * 0.6 - train.coal);
    if (take <= 0) break;
    w.amount -= take;
    train.coal += take;
    if (w.amount <= 0.05) {
      w.amount = 0;
      w.cargo = null;
    }
    if (train.coal >= train.maxCoal * 0.6) break;
  }
}

/**
 * Stalled trains are resupplied automatically from the shared stockpile (a coal cart / water
 * bowser is sent out) after a short delay, or by shovelling coal from their own hoppers.
 */
function tryAutoResupplyStalledTrain(state: GameState, train: TrainState, dt: number): boolean {
  train.stallSec = (train.stallSec ?? 0) + dt;
  if (train.status === 'stalled_coal') stokeFromOwnCargo(train);
  if (train.status === 'stalled_coal' && train.coal > 0.5) {
    train.stallSec = 0;
    train.status = 'running';
    return true;
  }
  if (train.stallSec < 4) return false;

  const needCoal = train.status === 'stalled_coal';
  const cargo: 'coal' | 'water' = needCoal ? 'coal' : 'water';
  const max = needCoal ? train.maxCoal : train.maxWater;
  const got = drawNetworkFuel(state, cargo, max * 0.6);
  if (got < max * 0.1) {
    // Nothing in storage: put back what we took and wait for the player (Fix button / deliveries)
    if (got > 0) {
      const rw = state.buildings[state.railworksId];
      if (rw) rw.storage[cargo] = (rw.storage[cargo] ?? 0) + got;
    }
    train.stallSec = 0;
    return false;
  }
  if (needCoal) train.coal += got;
  else train.water += got;
  train.stallSec = 0;
  train.status = 'running';
  emitEvent(state, 'refuel', `${train.name} resupplied with ${Math.round(got)} ${needCoal ? 'Coal' : 'Water'} from storage`, {
    hexKey: train.lastHexKey,
    trainId: train.id,
  });
  return true;
}

function processStopCargo(state: GameState, train: TrainState, stop: LineStop, line?: TrainLine | null): boolean {
  const bld = state.buildings[stop.buildingId];
  if (!bld) return false;

  const adj = getAdjacentBuildings(state, stop.hexKey);
  const stopTile = state.tiles[stop.hexKey];
  let transferred = false;
  const unloadedHere = new Set<CargoType>();
  const isAtMillbrookHub = bld.id === state.railworksId || bld.type === 'railworks' || adj.some((a) => a.id === state.railworksId);

  // Refuel first
  refuelTrainAtHex(state, train, stop.hexKey);

  // 1. UNLOAD
  if (stop.action === 'unload' || stop.action === 'both') {
    for (const w of train.wagons) {
      if (!w.cargo || w.amount <= 0.01) continue;
      if (stop.cargoFilter !== 'any' && w.cargo !== stop.cargoFilter) continue;

      // Deliver to Railworks directly
      if (bld.type === 'railworks' && w.cargo !== 'water') {
        const cargoKey = w.cargo;
        const space = Math.max(0, bld.capacity - bld.storage[cargoKey]);
        const drop = Math.min(w.amount, space);
        if (drop > 0.01) {
          bld.storage[cargoKey] += drop;
          w.amount -= drop;
          unloadedHere.add(cargoKey);
          if (w.amount < 0.01) {
            w.amount = 0;
            w.cargo = null;
          }
          state.stats.deliveredToRailworks[cargoKey] += drop;
          state.stats.totalDeliveredAll += drop;
          transferred = true;
        }
        continue;
      }

      // At Millbrook Hub, deliver non-water cargo to Millbrook town FIRST
      if (isAtMillbrookHub && w.cargo && w.cargo !== 'water' && w.amount > 0.01) {
        const hubTown = adj.find((a) => a.id === state.railworksId && a.type === 'town');
        if (hubTown) {
          const cargoKey = w.cargo;
          const townTile = state.tiles[hubTown.hexKey];
          const drop = w.amount;
          const demandMult = state.worldEconomy?.freightDemandMultiplier ?? 1;
          const speedBonus =
            cargoKey === 'passengers' ? 1 + Math.max(0, train.maxSpeed - 1.2) * 0.65 : 1.0;
          const cashEarned = Math.round(
            drop * getCargoCashValue(cargoKey, townTile?.elevation ?? 1, demandMult) * speedBonus
          );
          w.amount = 0;
          w.cargo = null;
          unloadedHere.add(cargoKey);
          const growthWeight =
            cargoKey === 'parts'
              ? 4.5
              : cargoKey === 'plates'
                ? 3.5
                : cargoKey === 'ingots'
                  ? 2.5
                  : cargoKey === 'livestock'
                    ? 1.6
                    : cargoKey === 'passengers'
                      ? 1.5
                      : 1.0;
          hubTown.totalDelivered += drop * growthWeight;
          if (cargoKey !== 'passengers' && cargoKey !== 'livestock') {
            hubTown.storage[cargoKey] = Math.min(hubTown.capacity, hubTown.storage[cargoKey] + drop);
          }
          state.cash += cashEarned;
          state.stats.deliveredToTowns[cargoKey] += drop;
          state.stats.deliveredToRailworks[cargoKey] += drop;
          state.stats.totalCashEarned += cashEarned;
          recordTrainRevenue(state, train, cashEarned);
          state.stats.totalDeliveredAll += drop;
          transferred = true;
          emitEvent(state, 'cash', `+$${cashEarned} (${Math.round(drop)} ${cargoKey} to ${hubTown.name})`, {
            hexKey: hubTown.hexKey,
            trainId: train.id,
            amount: cashEarned,
          });
          evaluateTownIndustrialization(state, hubTown);
          continue;
        }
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
            unloadedHere.add('coal');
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
            unloadedHere.add('water');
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
            unloadedHere.add(cargoKey);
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
            unloadedHere.add(cargoKey);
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
            unloadedHere.add(cargoKey);
            if (w.amount < 0.01) {
              w.amount = 0;
              w.cargo = null;
            }
            state.stats.totalDeliveredAll += drop;
            transferred = true;
          }
        }
      }

      // Deliver Coal / Ore / Wood / Passengers / Legacy Goods to adjacent Towns for Coin & Growth!
      if (w.cargo && w.cargo !== 'water' && w.amount > 0.01) {
        const towns = adj.filter((b) => b.type === 'town');
        for (const town of towns) {
          if (w.amount <= 0.01) break;
          const cargoKey = w.cargo;
          if (!cargoKey) break;
          const townTile = state.tiles[town.hexKey];
          const drop = w.amount;
          const demandMult = state.worldEconomy?.freightDemandMultiplier ?? 1;
          const speedBonus =
            cargoKey === 'passengers' ? 1 + Math.max(0, train.maxSpeed - 1.2) * 0.65 : 1.0;
          const cashEarned = Math.round(
            drop * getCargoCashValue(cargoKey, townTile?.elevation ?? 1, demandMult) * speedBonus
          );
          w.amount = 0;
          w.cargo = null;
          unloadedHere.add(cargoKey);
          const growthWeight =
            cargoKey === 'parts'
              ? 4.5
              : cargoKey === 'plates'
                ? 3.5
                : cargoKey === 'ingots'
                  ? 2.5
                  : cargoKey === 'livestock'
                    ? 1.6
                    : cargoKey === 'passengers'
                      ? 1.5
                      : 1.0;
          town.totalDelivered += drop * growthWeight;
          if (cargoKey !== 'passengers' && cargoKey !== 'livestock') {
            town.storage[cargoKey] = Math.min(town.capacity, town.storage[cargoKey] + drop);
          }
          state.cash += cashEarned;
          state.stats.deliveredToTowns[cargoKey] += drop;
          if (town.id === state.railworksId) {
            state.stats.deliveredToRailworks[cargoKey] += drop;
          }
          state.stats.totalCashEarned += cashEarned;
          recordTrainRevenue(state, train, cashEarned);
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

      // Deliver Passengers to adjacent Alpine Ski Resorts (1.9x winter resort fare!)
      if (w.cargo === 'passengers' && w.amount > 0.01) {
        const resorts = adj.filter((b) => b.type === 'ski_resort');
        for (const ski of resorts) {
          if (w.amount <= 0.01) break;
          const skiTile = state.tiles[ski.hexKey];
          const drop = w.amount;
          const demandMult = state.worldEconomy?.freightDemandMultiplier ?? 1;
          const speedBonus = 1 + Math.max(0, train.maxSpeed - 1.2) * 0.65;
          const cashEarned = Math.round(
            drop * getCargoCashValue('passengers', skiTile?.elevation ?? 3, demandMult) * 1.9 * speedBonus
          );
          w.amount = 0;
          w.cargo = null;
          unloadedHere.add('passengers');
          ski.totalDelivered += drop;
          state.cash += cashEarned;
          state.stats.deliveredToTowns.passengers += drop;
          state.stats.totalCashEarned += cashEarned;
          recordTrainRevenue(state, train, cashEarned);
          state.stats.totalDeliveredAll += drop;
          transferred = true;
          emitEvent(state, 'cash', `+$${cashEarned} (${Math.round(drop)} skiers to ${ski.name})`, {
            hexKey: ski.hexKey,
            trainId: train.id,
            amount: cashEarned,
          });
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
            unloadedHere.add(cargoKey);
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
        a.type === 'cattle_ranch' ||
        a.type === 'ski_resort' ||
        a.type === 'smelter' ||
        a.type === 'rolling_mill' ||
        a.type === 'machine_works' ||
        a.type === 'storage_yard' ||
        a.type === 'railworks' ||
        a.type === 'town' ||
        a.id === state.railworksId
      ) {
        loadSources.push(a);
      }
    }
    if ((bld.type === 'railworks' || bld.id === state.railworksId) && !loadSources.some((s) => s.id === bld.id)) {
      loadSources.push(bld);
    } else if (bld.type === 'train_stop' && !loadSources.some((s) => s.id === bld.id)) {
      loadSources.push(bld);
    }

    // Determine downstream input needs when loading with 'any' from a Hub/Yard so we haul workshop inputs cleanly
    let otherDemands: Set<CargoType> | null = null;
    const priorityOrder: CargoType[] = ['ingots', 'plates', 'coal', 'iron', 'timber', 'parts', 'water'];
    if (stop.cargoFilter === 'any' && line && line.stops.length >= 2) {
      const demandSet = new Set<CargoType>();
      for (const otherStop of line.stops) {
        if (otherStop.buildingId === stop.buildingId && otherStop.hexKey === stop.hexKey) continue;
        const prof = getStationCargoProfile(state, otherStop.hexKey);
        if (prof.role === 'hub') continue;
        if (otherStop.action === 'unload' || otherStop.action === 'both') {
          if (otherStop.cargoFilter !== 'any') {
            demandSet.add(otherStop.cargoFilter);
          } else {
            for (const inp of prof.inputs) demandSet.add(inp);
          }
        }
      }
      if (demandSet.size > 0) {
        otherDemands = demandSet;
      }
    }

    for (const w of train.wagons) {
      const space = w.capacity - w.amount;
      if (space <= 0.01) continue;
      const allowed = WAGON_SPECS[w.type].allowedCargo;

      for (const src of loadSources) {
        if (w.capacity - w.amount <= 0.01) break;
        const isHubOrYardSource = src.type === 'railworks' || src.id === state.railworksId || src.type === 'storage_yard';

        let rawCandidates: CargoType[];
        if (w.cargo) {
          rawCandidates = [w.cargo];
        } else {
          rawCandidates = allowed.filter((c) => stop.cargoFilter === 'any' || stop.cargoFilter === c);
          if (stop.cargoFilter === 'any' && isHubOrYardSource && otherDemands) {
            rawCandidates = rawCandidates
              .filter((c) => otherDemands!.has(c))
              .sort((a, b) => priorityOrder.indexOf(a) - priorityOrder.indexOf(b));
          }
        }

        for (const cargo of rawCandidates) {
          if (stop.cargoFilter !== 'any' && stop.cargoFilter !== cargo) continue;
          if (!allowed.includes(cargo)) continue;
          if (unloadedHere.has(cargo)) continue;
          if (stop.cargoFilter === 'any' && isHubOrYardSource && otherDemands && !otherDemands.has(cargo)) continue;
          if (src.type === 'smelter' && cargo !== 'ingots') continue;
          if (src.type === 'rolling_mill' && cargo !== 'plates') continue;
          if (src.type === 'machine_works' && cargo !== 'parts') continue;
          if (src.type === 'town' && src.id !== state.railworksId && cargo !== 'passengers') continue;
          if (src.type === 'ski_resort' && cargo !== 'passengers') continue;
          if (src.type === 'cattle_ranch' && cargo !== 'livestock') continue;
          if (cargo === 'passengers') {
            const townStops = line
              ? line.stops.filter((st) => {
                  const pr = getStationCargoProfile(state, st.hexKey);
                  return pr.role === 'town' || pr.role === 'hub';
                }).length
              : 0;
            if (townStops < 2) continue;
          }

          // Keep Coal reserve on Millbrook Railworks, and preserve Ingots when Plates/Parts are already stocked
          let reserve = 0;
          if (src.id === state.railworksId && cargo === 'coal') {
            reserve = stop.cargoFilter === 'coal' ? 6 : LOCO_COAL_RESERVE;
          } else if (cargo === 'ingots' && (src.id === state.railworksId || src.type === 'storage_yard')) {
            const net = getNetworkStock(state);
            if (net.plates >= getPlatesStorageCap(state) || (net.plates >= 20 && net.parts >= 20)) {
              reserve = 12;
            }
          }
          const available = Math.max(0, (src.storage[cargo] ?? 0) - reserve);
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

function tileHasRailPorts(tile: { rails: Array<{ portA: number; portB: number }> } | undefined, p1: number, p2: number): boolean {
  if (!tile || tile.rails.length === 0) return false;
  return tile.rails.some((r) => (r.portA === p1 && r.portB === p2) || (r.portA === p2 && r.portB === p1));
}

/**
 * Ensures an active train's anchor hex, port orientation, active path, and wagon trail
 * always reference rails that still exist on the map. Recovers trains left stranded or
 * "derailed" when track beneath them was reshaped, demolished, or rebuilt.
 */
export function ensureTrainOnValidRail(state: GameState, train: TrainState): boolean {
  if (train.parkedInYard) return false;
  let repaired = false;
  let tile = state.tiles[train.lastHexKey];

  // 1. If the train's tile has no rails at all, relocate it to an adjacent rail hex or Engine Works
  if (!tile || tile.rails.length === 0) {
    let rescueHex: string | null = null;
    if (tile) {
      for (const nb of hexNeighbors(tile.q, tile.r)) {
        if ((state.tiles[nb.key]?.rails.length ?? 0) > 0) {
          rescueHex = nb.key;
          break;
        }
      }
    }
    if (!rescueHex) {
      const works = Object.values(state.buildings).find(
        (b) => (b.type === 'depot' || b.type === 'train_stop' || b.type === 'railworks') && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
      );
      rescueHex = works?.hexKey ?? Object.values(state.tiles).find((t) => t.rails.length > 0)?.key ?? null;
    }
    if (rescueHex) {
      tile = state.tiles[rescueHex];
      train.lastHexKey = rescueHex;
      const r0 = tile.rails[0];
      train.lastInPort = r0.portA;
      train.lastOutPort = r0.portB;
      train.segProgress = 0.5;
      train.path = [];
      train.pathIndex = 0;
      train.trail = [];
      train.speed = 0;
      if (train.status === 'no_route') train.status = 'running';
      return true;
    }
    return false;
  }

  // 2. If (lastInPort, lastOutPort) no longer matches any rail on this tile (e.g., track reshaped under train), snap onto valid rail
  if (!tileHasRailPorts(tile, train.lastInPort, train.lastOutPort)) {
    const bestRail =
      tile.rails.find((r) => r.portA === train.lastOutPort || r.portB === train.lastOutPort) ??
      tile.rails.find((r) => r.portA === train.lastInPort || r.portB === train.lastInPort) ??
      tile.rails[0];
    if (bestRail.portB === train.lastOutPort || bestRail.portA === train.lastInPort) {
      train.lastInPort = bestRail.portA;
      train.lastOutPort = bestRail.portB;
    } else {
      train.lastInPort = bestRail.portB;
      train.lastOutPort = bestRail.portA;
    }
    train.segProgress = 0.5;
    train.path = [];
    train.pathIndex = 0;
    train.trail = [];
    train.speed = 0;
    if (train.status === 'no_route' || train.status === 'waiting_signal') {
      train.status = 'running';
      train.signalWaitSec = 0;
    }
    repaired = true;
  }

  // 3. Validate current/upcoming path steps against live rails so trains never glide across deleted/reshaped curves
  if (train.path.length > 0 && train.pathIndex < train.path.length) {
    const curStep = train.path[train.pathIndex];
    const nextStep = train.path[train.pathIndex + 1];
    const curOk = tileHasRailPorts(state.tiles[curStep.hexKey], curStep.inPort, curStep.outPort);
    const nextOk = !nextStep || tileHasRailPorts(state.tiles[nextStep.hexKey], nextStep.inPort, nextStep.outPort);
    if (!curOk || !nextOk) {
      train.path = [];
      train.pathIndex = 0;
      train.segProgress = 0.5;
      if (train.status === 'no_route') train.status = 'running';
      repaired = true;
    }
  }

  // 4. Discard stale wagon trail if any trail segment no longer exists on its tile
  if (train.trail.length > 0) {
    const trailValid = train.trail.every((tr) => tileHasRailPorts(state.tiles[tr.hexKey], tr.inPort, tr.outPort));
    if (!trailValid) {
      train.trail = [];
      repaired = true;
    }
  }

  return repaired;
}

function getParkedStep(state: GameState, train: TrainState): PathStep {
  const tile = state.tiles[train.lastHexKey];
  const matched = tile?.rails.find(
    (r) =>
      (r.portA === train.lastInPort && r.portB === train.lastOutPort) ||
      (r.portA === train.lastOutPort && r.portB === train.lastInPort)
  );
  const r = matched ?? tile?.rails[0];
  let inP: number;
  let outP: number;
  if (matched) {
    inP = train.lastInPort;
    outP = train.lastOutPort;
  } else if (r) {
    inP = r.portA;
    outP = r.portB;
  } else {
    inP = train.lastInPort >= 0 ? train.lastInPort : 3;
    outP = train.lastOutPort >= 0 ? train.lastOutPort : 0;
  }
  const eIn = r ? (r.portA === inP ? r.elevA : r.elevB) : tile?.elevation ?? 1;
  const eOut = r ? (r.portB === outP ? r.elevB : r.elevA) : tile?.elevation ?? 1;
  return {
    hexKey: train.lastHexKey,
    inPort: inP,
    outPort: outP,
    elevIn: eIn,
    elevOut: eOut,
    length: railSegmentLength(inP, outP, eIn, eOut),
    platformLane: train.platformLane,
  };
}

function getCurrentStep(state: GameState, train: TrainState): PathStep {
  if (train.path.length > 0 && train.pathIndex < train.path.length) {
    return train.path[train.pathIndex];
  }
  return getParkedStep(state, train);
}

export function computeTrainMass(train: TrainState): number {
  let mass = LOCO_SPECS[train.locoType].mass;
  for (const w of train.wagons) {
    mass += WAGON_SPECS[w.type].emptyMass + w.amount * 0.55;
  }
  return mass;
}

const REVERSE_DURATION = 1.1;

function triggerTrainReverse(state: GameState, train: TrainState, nextStep?: PathStep): void {
  train.status = 'reversing';
  train.waitTimer = REVERSE_DURATION;
  train.path = [];
  train.pathIndex = 0;
  train.segProgress = 0.5;
  const tile = state.tiles[train.lastHexKey];
  const targetOutPort = nextStep ? oppositePort(nextStep.inPort) : train.lastInPort;
  const targetRail = tile?.rails.find(
    (r) =>
      (r.portA === targetOutPort && (!nextStep || Math.abs(r.elevA - nextStep.elevIn) < 0.01)) ||
      (r.portB === targetOutPort && (!nextStep || Math.abs(r.elevB - nextStep.elevIn) < 0.01))
  );
  if (targetRail) {
    train.lastOutPort = targetOutPort;
    train.lastInPort = targetRail.portA === targetOutPort ? targetRail.portB : targetRail.portA;
  } else {
    const tmpIn = train.lastInPort;
    train.lastInPort = train.lastOutPort;
    train.lastOutPort = tmpIn;
  }
  // Discard prior forward trail so tail cars align behind the flipped locomotive rather than overlapping
  train.trail = [];
}

function assignDeparturePath(state: GameState, train: TrainState, path: PathStep[]): boolean {
  if (path[0].reverseBefore) {
    path[0].reverseBefore = false;
    triggerTrainReverse(state, train, path[0]);
    return true;
  }
  // Include current station hex so forward departure glides smoothly 0.5 -> 1.0 instead of snapping
  train.path = path[0].hexKey !== train.lastHexKey ? [getParkedStep(state, train), ...path] : path;
  train.pathIndex = 0;
  train.segProgress = 0.5;
  train.status = 'running';
  return false;
}

function completeStopArrival(
  state: GameState,
  train: TrainState,
  step: PathStep,
  line: TrainLine | null,
  returnYard?: Building | null
): void {
  if (returnYard) {
    completeYardReturnArrival(state, train, returnYard);
    return;
  }
  if (train.yieldingToHexKey && step.hexKey === train.yieldingToHexKey) {
    // Yielding train finished backing out to a safe passing point — pause briefly so oncoming train clears!
    train.yieldingToHexKey = null;
    train.lastHexKey = step.hexKey;
    train.lastInPort = step.inPort;
    train.lastOutPort = step.outPort;
    train.platformLane = step.platformLane ?? 0;
    train.segProgress = 0.5;
    train.speed = 0;
    train.effort = 0.08;
    train.path = [];
    train.pathIndex = 0;
    train.signalWaitSec = 0;
    train.status = 'reversing';
    train.waitTimer = 1.6;
    return;
  }
  train.lastHexKey = step.hexKey;
  train.lastInPort = step.inPort;
  train.lastOutPort = step.outPort;
  train.platformLane = step.platformLane ?? 0;
  train.segProgress = 0.5;
  train.speed = 0;
  train.effort = 0.08;
  train.path = [];
  train.pathIndex = 0;
  train.signalWaitSec = 0;
  train.status = 'loading';
  train.waitTimer = (train.brakeLevel ?? 1) >= 2 ? 0.85 : 1.4;
  refuelTrainAtHex(state, train, step.hexKey);
  const stop = line ? line.stops[train.currentStopIndex] : undefined;
  if (stop && line) {
    processStopCargo(state, train, stop, line);
  }
}

function completeYardReturnArrival(state: GameState, train: TrainState, yard: Building): void {
  train.parkedInYard = true;
  train.yardBuildingId = yard.id;
  train.returningToYardId = null;
  train.signalWaitSec = 0;
  train.status = 'parked';
  train.speed = 0;
  train.effort = 0;
  train.path = [];
  train.pathIndex = 0;
  train.trail = [];
  train.segProgress = 0.5;
  train.lastHexKey = yard.hexKey;
  const yardRail = state.tiles[yard.hexKey]?.rails[0];
  if (yardRail) {
    train.lastInPort = yardRail.portA;
    train.lastOutPort = yardRail.portB;
  }
  refuelTrainAtHex(state, train, yard.hexKey);
  const rw = state.buildings[state.railworksId];
  if (rw && train.coal < train.maxCoal * 0.5) {
    const availCoal = Math.max(0, (rw.storage.coal ?? 0) - LOCO_COAL_RESERVE);
    const needCoal = Math.min(availCoal, train.maxCoal - train.coal);
    if (needCoal > 0.1) {
      rw.storage.coal -= needCoal;
      train.coal += needCoal;
    }
  }
  if (rw && train.water < train.maxWater * 0.5) {
    const availWater = Math.max(0, rw.storage.water ?? 0);
    const needWater = Math.min(availWater, train.maxWater - train.water);
    if (needWater > 0.1) {
      rw.storage.water -= needWater;
      train.water += needWater;
    }
  }
  emitEvent(state, 'milestone', `${train.name} returned safely to ${yard.name}`, {
    hexKey: yard.hexKey,
    trainId: train.id,
  });
}

function canAdvanceOrBreakDeadlock(
  state: GameState,
  signalIndex: SignalIndex,
  occ: BlockOccupancy,
  train: TrainState,
  targetHexKey: string,
  isReturningToYard: boolean
): boolean {
  if (canTrainEnterHex(state, signalIndex, occ, train, targetHexKey)) {
    return true;
  }
  const waitSec = train.signalWaitSec ?? 0;
  const threshold = isReturningToYard ? 5.0 : 8.5;
  if (waitSec < threshold) return false;

  const blkId = signalIndex.hexToBlock.get(targetHexKey);
  if (!blkId) return true;
  const blockers = (occ.blockTrains.get(blkId) ?? []).filter((o) => o.trainId !== train.id);
  if (blockers.length === 0) return true;

  // Never force past a train that is actively running & making headway through the block
  const allStopped = blockers.every((o) => {
    const bt = state.trains[o.trainId];
    if (!bt || bt.parkedInYard) return true;
    return bt.status !== 'running' || bt.speed < 0.05;
  });
  if (!allStopped) return false;

  // Break symmetry deterministically so only one waiting train advances through a knotted corridor first
  for (const o of blockers) {
    const bt = state.trains[o.trainId];
    if (!bt || bt.status !== 'waiting_signal') continue;
    const btReturning = Boolean(bt.returningToYardId);
    if (btReturning && !isReturningToYard) return false;
    if (btReturning === isReturningToYard) {
      const btWait = bt.signalWaitSec ?? 0;
      if (btWait > waitSec + 0.25) return false;
      if (Math.abs(btWait - waitSec) <= 0.25 && bt.id < train.id) return false;
    }
  }
  return true;
}

/**
 * Walks backward along track behind `train` (exiting `train.lastInPort`) to find the nearest safe
 * passing point (station, depot, or double-track hex) so a train in a nose-to-nose standoff can
 * visibly back out and let the oncoming train pass cleanly.
 */
function findSafeRetreatHex(state: GameState, train: TrainState, avoidHexKey: string): string | null {
  const startTile = state.tiles[train.lastHexKey];
  if (!startTile) return null;
  const startElev = getCurrentStep(state, train).elevIn;
  const visited = new Set<string>([train.lastHexKey, avoidHexKey]);
  const queue: Array<{ hexKey: string; outPort: number; elev: number; dist: number }> = [
    { hexKey: train.lastHexKey, outPort: train.lastInPort, elev: startElev, dist: 0 },
  ];

  let fallbackHex: string | null = null;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.dist >= 8) continue;
    const curTile = state.tiles[cur.hexKey];
    if (!curTile) continue;
    const nb = hexNeighbors(curTile.q, curTile.r)[cur.outPort];
    if (!nb || visited.has(nb.key)) continue;
    const nbTile = state.tiles[nb.key];
    if (!nbTile || nbTile.rails.length === 0) continue;
    const entryPort = oppositePort(cur.outPort);
    const matchingRails = nbTile.rails.filter(
      (r) =>
        (r.portA === entryPort && Math.abs(r.elevA - cur.elev) < 0.01) ||
        (r.portB === entryPort && Math.abs(r.elevB - cur.elev) < 0.01)
    );
    if (matchingRails.length === 0) continue;

    visited.add(nb.key);
    if (isSafePassingHex(state, nb.key)) {
      return nb.key;
    }
    if (!fallbackHex && cur.dist >= 1 && nbTile.rails.length === 1) {
      fallbackHex = nb.key;
    }
    for (const mr of matchingRails) {
      const nextOut = mr.portA === entryPort ? mr.portB : mr.portA;
      const nextElev = mr.portA === entryPort ? mr.elevB : mr.elevA;
      queue.push({ hexKey: nb.key, outPort: nextOut, elev: nextElev, dist: cur.dist + 1 });
    }
  }
  return fallbackHex;
}

/**
 * Detects genuine nose-to-nose standoffs (two waiting trains mutually blocking each other's next hex/block)
 * and smoothly backs the yielding train out to the nearest passing point so traffic clears without ghosting.
 */
function resolveNoseToNoseStandoffs(state: GameState, signalIndex: SignalIndex, occ: BlockOccupancy): void {
  const waiters = Object.values(state.trains).filter(
    (t) =>
      !t.parkedInYard &&
      !t.yieldingToHexKey &&
      t.status === 'waiting_signal' &&
      (t.signalWaitSec ?? 0) >= 2.2
  );
  if (waiters.length < 2) return;

  const getWantedBlockIds = (t: TrainState): Set<string> => {
    const wanted = new Set<string>();
    const curBlk = signalIndex.hexToBlock.get(t.lastHexKey);
    const step = t.path[t.pathIndex];
    const startIdx = step && step.hexKey !== t.lastHexKey ? t.pathIndex : t.pathIndex + 1;
    for (let k = startIdx; k < Math.min(t.path.length, startIdx + 16); k++) {
      const st = t.path[k];
      const bId = signalIndex.hexToBlock.get(st.hexKey);
      if (bId && bId !== curBlk) {
        wanted.add(bId);
      }
      if (isSafePassingHex(state, st.hexKey)) break;
    }
    return wanted;
  };

  const resolvedIds = new Set<string>();
  for (let i = 0; i < waiters.length; i++) {
    const a = waiters[i];
    if (resolvedIds.has(a.id)) continue;
    const aCurBlk = signalIndex.hexToBlock.get(a.lastHexKey);
    const aWantBlks = getWantedBlockIds(a);
    if (!aCurBlk || aWantBlks.size === 0) continue;

    for (let j = i + 1; j < waiters.length; j++) {
      const b = waiters[j];
      if (resolvedIds.has(b.id)) continue;
      const bCurBlk = signalIndex.hexToBlock.get(b.lastHexKey);
      const bWantBlks = getWantedBlockIds(b);
      if (!bCurBlk || bWantBlks.size === 0) continue;

      let aBlockedByB = false;
      for (const blkId of aWantBlks) {
        if ((occ.blockTrains.get(blkId) ?? []).some((o) => o.trainId === b.id)) {
          aBlockedByB = true;
          break;
        }
      }
      let bBlockedByA = false;
      for (const blkId of bWantBlks) {
        if ((occ.blockTrains.get(blkId) ?? []).some((o) => o.trainId === a.id)) {
          bBlockedByA = true;
          break;
        }
      }
      if (!aBlockedByB || !bBlockedByA) continue;

      // Pick which train backs out: prefer one with a safe passing point behind it (and not already in a station)
      const aRetreat = !isSafePassingHex(state, a.lastHexKey) ? findSafeRetreatHex(state, a, b.lastHexKey) : null;
      const bRetreat = !isSafePassingHex(state, b.lastHexKey) ? findSafeRetreatHex(state, b, a.lastHexKey) : null;

      let yielder: TrainState | null = null;
      let other: TrainState | null = null;
      let retreatHex: string | null = null;
      if (aRetreat && !bRetreat) {
        yielder = a;
        other = b;
        retreatHex = aRetreat;
      } else if (bRetreat && !aRetreat) {
        yielder = b;
        other = a;
        retreatHex = bRetreat;
      } else if (aRetreat && bRetreat) {
        const aLoad = a.wagons.reduce((s, w) => s + w.amount, 0);
        const bLoad = b.wagons.reduce((s, w) => s + w.amount, 0);
        if (bLoad < aLoad || (bLoad === aLoad && b.id > a.id)) {
          yielder = b;
          other = a;
          retreatHex = bRetreat;
        } else {
          yielder = a;
          other = b;
          retreatHex = aRetreat;
        }
      }

      if (yielder && other && retreatHex) {
        yielder.yieldingToHexKey = retreatHex;
        yielder.signalWaitSec = 0;
        triggerTrainReverse(state, yielder);
        yielder.waitTimer = 0.65;
        resolvedIds.add(a.id);
        resolvedIds.add(b.id);
        emitEvent(state, 'milestone', `Traffic Yield: ${yielder.name} backing out to let ${other.name} pass`, {
          hexKey: yielder.lastHexKey,
          trainId: yielder.id,
        });
        break;
      }
    }
  }
}

export function tickTrains(state: GameState, dt: number, signalIndex: SignalIndex, occ: BlockOccupancy): void {
  for (const train of Object.values(state.trains)) {
    if (!train.parkedInYard) {
      ensureTrainOnValidRail(state, train);
    }
  }
  resolveNoseToNoseStandoffs(state, signalIndex, occ);

  for (const train of Object.values(state.trains)) {
    if (train.parkedInYard) {
      train.status = 'parked';
      train.returningToYardId = null;
      train.yieldingToHexKey = null;
      train.signalWaitSec = 0;
      train.speed = 0;
      train.effort = 0;
      continue;
    }
    const spec = LOCO_SPECS[train.locoType];

    // Resolve safe return-to-yard assignment before checking line assignment so even idle trains can drive home
    let returnYard = train.returningToYardId ? state.buildings[train.returningToYardId] ?? null : null;
    if (train.returningToYardId && (!returnYard || (state.tiles[returnYard.hexKey]?.rails.length ?? 0) === 0)) {
      train.returningToYardId = null;
      returnYard = null;
    }

    if (returnYard && train.lastHexKey === returnYard.hexKey && (train.segProgress >= 0.45 || train.path.length === 0)) {
      completeYardReturnArrival(state, train, returnYard);
      continue;
    }

    // Check stall recovery if player manually refueled or towed (returning trains run on limp-home reserve)
    if (!returnYard && (train.status === 'stalled_coal' || train.status === 'stalled_water')) {
      train.speed = 0;
      train.effort = 0;
      if (!tryAutoResupplyStalledTrain(state, train, dt)) continue;
    }

    const line = train.lineId ? state.lines[train.lineId] : null;
    if (!returnYard && (!line || line.stops.length === 0)) {
      train.status = 'idle';
      train.signalWaitSec = 0;
      train.speed = 0;
      train.effort = 0;
      continue;
    }

    if (line && line.stops.length > 0 && train.currentStopIndex >= line.stops.length) {
      train.currentStopIndex = 0;
    }

    if (train.yieldingToHexKey && train.lastHexKey === train.yieldingToHexKey && train.path.length === 0) {
      train.yieldingToHexKey = null;
    }
    const destinationHexKey = returnYard
      ? returnYard.hexKey
      : train.yieldingToHexKey
        ? train.yieldingToHexKey
        : line!.stops[train.currentStopIndex].hexKey;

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
      if (returnYard && train.status === 'loading') {
        train.waitTimer = 0;
      }
      const currentStop = !returnYard && line ? line.stops[train.currentStopIndex] : undefined;
      if (train.status === 'loading' && currentStop && line) {
        processStopCargo(state, train, currentStop, line);
      }
      if (train.waitTimer <= 0) {
        if (!returnYard && !train.yieldingToHexKey && train.status === 'loading' && line) {
          train.currentStopIndex = (train.currentStopIndex + 1) % line.stops.length;
        }
        const nextHexKey = returnYard
          ? returnYard.hexKey
          : train.yieldingToHexKey
            ? train.yieldingToHexKey
            : line!.stops[train.currentStopIndex].hexKey;
        const curStepElev =
          train.status === 'reversing'
            ? getParkedStep(state, train).elevOut
            : getCurrentStep(state, train).elevOut;
        const path = findTrainPath(
          state,
          train.lastHexKey,
          train.lastOutPort,
          curStepElev,
          nextHexKey
        );
        if (path === null) {
          train.status = 'no_route';
          train.waitTimer = 1.0;
          train.path = [];
        } else if (path.length === 0) {
          if (returnYard) {
            completeYardReturnArrival(state, train, returnYard);
          } else if (train.yieldingToHexKey) {
            train.yieldingToHexKey = null;
            train.status = 'reversing';
            train.waitTimer = 1.2;
          } else {
            train.status = 'loading';
            train.waitTimer = (train.brakeLevel ?? 1) >= 2 ? 0.85 : 1.4;
          }
        } else {
          assignDeparturePath(state, train, path);
        }
      }
      continue;
    }

    // Ensure train has a path to destination (current line stop or Train Yard)
    if (train.path.length === 0 || train.pathIndex >= train.path.length) {
      const curStep = getCurrentStep(state, train);
      const path = findTrainPath(state, train.lastHexKey, train.lastOutPort, curStep.elevOut, destinationHexKey);
      if (path === null) {
        train.status = 'no_route';
        train.waitTimer = 1.0;
        train.speed = 0;
        train.effort = 0;
        continue;
      }
      if (path.length === 0) {
        if (returnYard) {
          completeYardReturnArrival(state, train, returnYard);
        } else if (line) {
          const targetStop = line.stops[train.currentStopIndex];
          train.status = 'loading';
          train.waitTimer = (train.brakeLevel ?? 1) >= 2 ? 0.85 : 1.4;
          processStopCargo(state, train, targetStop, line);
        }
        continue;
      }
      if (assignDeparturePath(state, train, path)) {
        continue;
      }
    }

    // Active running tick
    const step = train.path[train.pathIndex];
    const tile = state.tiles[step.hexKey];
    if (!tile) continue;

    const recordSignalWait = (): void => {
      const prevWait = train.signalWaitSec ?? 0;
      const nextWait = prevWait + dt;
      train.signalWaitSec = nextWait;
      train.status = 'waiting_signal';
      train.speed = 0;
      train.effort = 0.05;
      // One-shot path refresh after waiting ~6.5s so alternate turnouts/sidings can be chosen
      if (prevWait < 6.5 && nextWait >= 6.5 && train.segProgress <= 0.55) {
        train.path = [];
        train.pathIndex = 0;
      }
    };

    // Station / block departure gate: wait at platform until corridor ahead is free
    const departNext = train.pathIndex === 0 && step.hexKey === train.lastHexKey ? train.path[1] : undefined;
    if (departNext && train.segProgress <= 0.52 && train.speed < 0.05) {
      if (!canAdvanceOrBreakDeadlock(state, signalIndex, occ, train, departNext.hexKey, Boolean(returnYard))) {
        recordSignalWait();
        continue;
      }
    }
    if (train.segProgress === 0 && step.hexKey !== train.lastHexKey) {
      if (!canAdvanceOrBreakDeadlock(state, signalIndex, occ, train, step.hexKey, Boolean(returnYard))) {
        recordSignalWait();
        continue;
      }
      if (train.trail.length === 0) {
        train.trail.unshift(getParkedStep(state, train));
      }
      const assignedLane = pickFreeStationLane(
        state,
        signalIndex,
        occ,
        train.id,
        step.hexKey,
        train.platformLane,
        step.inPort,
        step.outPort
      );
      step.platformLane = assignedLane;
      train.platformLane = assignedLane;
      reserveBlockForTrain(signalIndex, occ, train.id, step.hexKey, 0, assignedLane);
      train.lastHexKey = step.hexKey;
      train.lastInPort = step.inPort;
      train.lastOutPort = step.outPort;
    }

    // Auto-signaling check when approaching end of current hex (>= 0.82)
    const nextStep = train.path[train.pathIndex + 1];
    if (nextStep && train.segProgress >= 0.82) {
      if (!canAdvanceOrBreakDeadlock(state, signalIndex, occ, train, nextStep.hexKey, Boolean(returnYard))) {
        recordSignalWait();
        continue;
      }
    }
    if (train.status === 'waiting_signal') {
      if (nextStep && !canAdvanceOrBreakDeadlock(state, signalIndex, occ, train, nextStep.hexKey, Boolean(returnYard))) {
        recordSignalWait();
        continue;
      }
      train.status = 'running';
    }
    train.signalWaitSec = 0;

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
    const condMult = 0.78 + 0.22 * ((train.condition ?? 100) / 100);
    const polishMult = train.polished ? 1.06 : 1.0;
    const accelRate = (train.brakeLevel ?? 1) >= 2 ? 5.2 : 3.5;
    let targetSpeed = ((train.maxSpeed * railSpeedMult) / (1 + gradeLoad + overloadPenalty)) * condMult * polishMult;

    // Smooth speed-matching behind a slower same-direction train on a shared corridor
    // (until reaching a multi-track parallel station where the faster train overtakes!)
    const corridorLeader = getSameDirectionCorridorLeader(state, signalIndex, occ, train, nextStep?.hexKey);
    if (corridorLeader && corridorLeader.distHexes < 2.6) {
      const gapFactor = Math.max(0.15, Math.min(1, (corridorLeader.distHexes - 1.2) / 1.4));
      const matchCap = Math.max(0.18, corridorLeader.leader.speed * (0.94 + 0.06 * gapFactor));
      if (targetSpeed > matchCap) {
        targetSpeed = matchCap;
      }
    }

    const isFinalStopStep = train.pathIndex === train.path.length - 1;
    const isMidRouteReverseStep = Boolean(train.path[train.pathIndex + 1]?.reverseBefore);
    if ((isFinalStopStep || isMidRouteReverseStep) && train.segProgress < 0.5) {
      // Gently decelerate into station/turntable center (0.5) instead of overshooting
      const approachDist = Math.max(0, 0.5 - train.segProgress) * step.length;
      const brakeCap = Math.max(0.32, Math.min(targetSpeed, approachDist * 2.4 + 0.22));
      if (targetSpeed > brakeCap) targetSpeed = brakeCap;
    }

    train.speed += (targetSpeed - train.speed) * Math.min(1, dt * accelRate);
    train.effort = Math.min(1.6, Math.max(0.2, 0.28 + upSlope * 2.0 + (totalMass / tractivePower) * 0.35));
    train.condition = Math.max(20, (train.condition ?? 100) - 0.14 * train.effort * dt);
    if (train.condition < 55) train.polished = false;

    stokeFromOwnCargo(train);
    // Burn Coal & Water (trains returning to yard maintain limp-home reserve so they never stall before docking)
    if (returnYard) {
      train.coal = Math.max(0.5, train.coal - spec.coalBurnRate * train.effort * dt);
      train.water = Math.max(0.5, train.water - spec.waterBurnRate * train.effort * dt);
    } else {
      train.coal = Math.max(0, train.coal - spec.coalBurnRate * train.effort * dt);
      train.water = Math.max(0, train.water - spec.waterBurnRate * train.effort * dt);
    }

    if (!returnYard && train.coal <= 0) {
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
    if (!returnYard && train.water <= 0) {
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

    if (isFinalStopStep && train.segProgress >= 0.5) {
      completeStopArrival(state, train, step, line, returnYard);
      continue;
    }
    if (isMidRouteReverseStep && train.segProgress >= 0.5) {
      const nextReverseStep = train.path[train.pathIndex + 1];
      train.lastHexKey = step.hexKey;
      train.lastInPort = step.inPort;
      train.lastOutPort = step.outPort;
      train.speed = 0;
      train.effort = 0.08;
      triggerTrainReverse(state, train, nextReverseStep);
      continue;
    }

    while (train.segProgress >= 1) {
      const peekNext = train.path[train.pathIndex + 1];
      if (peekNext && !canAdvanceOrBreakDeadlock(state, signalIndex, occ, train, peekNext.hexKey, Boolean(returnYard))) {
        train.segProgress = 0.94;
        recordSignalWait();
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
        platformLane: step.platformLane,
      });
      if (train.trail.length > 14) train.trail.length = 14;

      train.lastHexKey = step.hexKey;
      train.lastInPort = step.inPort;
      train.lastOutPort = step.outPort;

      // Refuel while passing through service buildings
      refuelTrainAtHex(state, train, step.hexKey);

      train.pathIndex++;
      if (train.pathIndex >= train.path.length) {
        completeStopArrival(state, train, step, line, returnYard);
        break;
      } else {
        const nextS = train.path[train.pathIndex];
        if (nextS.reverseBefore) {
          nextS.reverseBefore = false;
          triggerTrainReverse(state, train, nextS);
          break;
        }
        const assignedLane = pickFreeStationLane(
          state,
          signalIndex,
          occ,
          train.id,
          nextS.hexKey,
          train.platformLane,
          nextS.inPort,
          nextS.outPort
        );
        nextS.platformLane = assignedLane;
        train.platformLane = assignedLane;
        reserveBlockForTrain(signalIndex, occ, train.id, nextS.hexKey, 0, assignedLane);
        train.lastHexKey = nextS.hexKey;
        train.lastInPort = nextS.inPort;
        train.lastOutPort = nextS.outPort;
        train.segProgress = overflow / Math.max(0.5, nextS.length);
        if (train.pathIndex === train.path.length - 1 && train.segProgress >= 0.5) {
          completeStopArrival(state, train, nextS, line, returnYard);
          break;
        }
        if (Boolean(train.path[train.pathIndex + 1]?.reverseBefore) && train.segProgress >= 0.5) {
          const nextReverseStep = train.path[train.pathIndex + 1];
          train.speed = 0;
          train.effort = 0.08;
          triggerTrainReverse(state, train, nextReverseStep);
          break;
        }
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

function sampleStepWithLane(
  state: GameState,
  step: {
    hexKey: string;
    inPort: number;
    outPort: number;
    elevIn: number;
    elevOut: number;
    platformLane?: number;
  },
  t: number
): { x: number; y: number; z: number; tx: number; ty: number; tz: number } {
  const tile = state.tiles[step.hexKey];
  if (!tile) return { x: 0, y: 0.45, z: 0, tx: 1, ty: 0, tz: 0 };
  const base = sampleRailBezier(tile.q, tile.r, step.inPort, step.outPort, step.elevIn, step.elevOut, t);
  const layout = getRailParallelLayout(state, step.hexKey, step.inPort, step.outPort);
  if (layout.parallelTracks <= 1) return base;

  const offsets = getStationLaneOffsets(layout.parallelTracks);
  const laneIdx = Math.max(0, Math.min(offsets.length - 1, step.platformLane ?? 0));
  const laneOff = offsets[laneIdx] ?? 0;
  if (Math.abs(laneOff) < 1e-4) return base;

  // Match canonical rail orientation & station-boundary sign so lanes align seamlessly across station + approach hexes
  const isCanonDir = step.inPort < step.outPort;
  const canonSign = (isCanonDir ? 1 : -1) * layout.laneSign;
  const evalAt = (u: number) => {
    const s = sampleRailBezier(tile.q, tile.r, step.inPort, step.outPort, step.elevIn, step.elevOut, u);
    const rx = -s.tz * canonSign;
    const rz = s.tx * canonSign;
    const uCanon = isCanonDir ? u : 1 - u;
    const off = laneOff * stationRailLaneWeight(uCanon, layout.fullAtA, layout.fullAtB);
    return { x: s.x + rx * off, y: s.y, z: s.z + rz * off };
  };

  const p = evalAt(t);
  const eps = 0.02;
  const p0 = evalAt(Math.max(0, t - eps));
  const p1 = evalAt(Math.min(1, t + eps));
  const dtx = p1.x - p0.x;
  const dty = p1.y - p0.y;
  const dtz = p1.z - p0.z;
  const dLen = Math.hypot(dtx, dty, dtz) || 1;
  return {
    x: p.x,
    y: p.y,
    z: p.z,
    tx: dtx / dLen,
    ty: dty / dLen,
    tz: dtz / dLen,
  };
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
    return sampleStepWithLane(state, curStep, t);
  }
  rem -= distOnCur;

  for (const tr of trail) {
    if (rem <= tr.length) {
      const t = Math.max(0, 1 - rem / Math.max(0.1, tr.length));
      return sampleStepWithLane(state, tr, t);
    }
    rem -= tr.length;
  }

  // Fallback extrapolate behind curStep/trail tail
  const tail = trail[trail.length - 1] ?? curStep;
  const s = sampleStepWithLane(state, tail, 0);
  return {
    x: s.x - s.tx * rem,
    y: s.y - s.ty * rem,
    z: s.z - s.tz * rem,
    tx: s.tx,
    ty: s.ty,
    tz: s.tz,
  };
}

function buildVirtualBackTrail(state: GameState, curStep: PathStep, maxLen = 5.5): TrailStep[] {
  const out: TrailStep[] = [];
  const visited = new Set<string>([`${curStep.hexKey}:${curStep.inPort}`]);
  let tile = state.tiles[curStep.hexKey];
  let exitPort = curStep.inPort;
  let elev = curStep.elevIn;
  let totalLen = 0;

  while (tile && totalLen < maxLen && out.length < 4) {
    const nb = hexNeighbors(tile.q, tile.r)[exitPort];
    if (!nb) break;
    const prevTile = state.tiles[nb.key];
    if (!prevTile || prevTile.rails.length === 0) break;

    const entryOutPort = oppositePort(exitPort);
    const matchingRail = prevTile.rails.find(
      (r) =>
        (r.portB === entryOutPort && Math.abs(r.elevB - elev) < 0.01) ||
        (r.portA === entryOutPort && Math.abs(r.elevA - elev) < 0.01)
    );
    if (!matchingRail) break;

    const matchB = matchingRail.portB === entryOutPort && Math.abs(matchingRail.elevB - elev) < 0.01;
    const prevInPort = matchB ? matchingRail.portA : matchingRail.portB;
    const prevElevIn = matchB ? matchingRail.elevA : matchingRail.elevB;
    const visitKey = `${prevTile.key}:${prevInPort}:${entryOutPort}`;
    if (visited.has(visitKey)) break;
    visited.add(visitKey);

    const segLen = railSegmentLength(prevInPort, entryOutPort, prevElevIn, elev);
    out.push({
      hexKey: prevTile.key,
      inPort: prevInPort,
      outPort: entryOutPort,
      elevIn: prevElevIn,
      elevOut: elev,
      length: segLen,
    });
    totalLen += segLen;
    tile = prevTile;
    exitPort = prevInPort;
    elev = prevElevIn;
  }

  return out;
}

export function getTrainCarTransforms(state: GameState, train: TrainState): CarTransform[] {
  const pendingDepart =
    train.segProgress === 0 &&
    Boolean(train.path[train.pathIndex] && train.path[train.pathIndex].hexKey !== train.lastHexKey);
  const curStep = pendingDepart ? getParkedStep(state, train) : getCurrentStep(state, train);
  let curProgress = pendingDepart ? 0.5 : train.segProgress;
  const cars: CarTransform[] = [];

  const trailStillValid =
    train.trail.length > 0 &&
    train.trail.every((tr) => tileHasRailPorts(state.tiles[tr.hexKey], tr.inPort, tr.outPort));
  const effectiveTrail = trailStillValid ? train.trail : buildVirtualBackTrail(state, curStep);
  const hasTender = LOCO_SPECS[train.locoType].hasTender;
  const carCountAfterLoco = (hasTender ? 1 : 0) + train.wagons.length;

  // On an isolated 1-hex station stub with no connected rail behind curStep.inPort,
  // shift visual consist placement forward within the 1-hex rail so wagons stay on the ties.
  if (effectiveTrail.length === 0 && carCountAfterLoco > 0) {
    const trailingDist = (hasTender ? 0.54 : train.wagons.length > 0 ? 0.46 : 0) +
      (hasTender && train.wagons.length > 0 ? 0.48 : 0) +
      Math.max(0, train.wagons.length - (hasTender ? 0 : 1)) * 0.46 -
      (hasTender && train.wagons.length > 0 ? 0.46 : 0);
    const totalNeeded = (hasTender ? 0.54 : 0) + (train.wagons.length > 0 ? (hasTender ? 0.48 : 0.46) + Math.max(0, train.wagons.length - 1) * 0.46 : 0);
    void trailingDist;
    const minProgress = Math.min(0.92, (totalNeeded + 0.16) / Math.max(0.1, curStep.length));
    if (curProgress < minProgress) {
      curProgress = minProgress;
    }
  }

  const locoSample = sampleDistanceBack(state, curStep, curProgress, effectiveTrail, 0);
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

  let offset = hasTender ? 0.54 : 0.46;
  if (hasTender) {
    const tenderSample = sampleDistanceBack(state, curStep, curProgress, effectiveTrail, offset);
    cars.push({ kind: 'tender', ...tenderSample });
    offset += 0.48;
  }

  for (let i = 0; i < train.wagons.length; i++) {
    const wSample = sampleDistanceBack(state, curStep, curProgress, effectiveTrail, offset);
    cars.push({ kind: 'wagon', wagonIndex: i, ...wSample });
    offset += 0.46;
  }

  return cars;
}
