import { canonicalPorts, hexDistance, hexNeighbors, isValidRailPair, oppositePort } from './hex';
import { HISTORICAL_ERAS, getLocoEraIndex, isLocoUnlockedByHistory } from './history';
import {
  canAffordCost,
  getIndustrialPoolBuildings,
  getNetworkStock,
  getRailworksConnectedHexes,
  spendCost,
} from './trackBuilder';
import { findTrainPath } from './trains';
import {
  BUILDING_SPECS,
  Building,
  BuildingType,
  CargoType,
  GameState,
  LINE_COLORS,
  LOCO_SPECS,
  LocoType,
  RAIL_COSTS,
  ResourceCost,
  TrainLine,
  TrainState,
  WAGON_SPECS,
  WagonState,
  WagonType,
} from './types';
import { STARTER_COAL_HEX, STARTER_WORKSHOP_HEX, emptyStorage } from './worldGen';

export const SIM_SECONDS_PER_DAY = 60;

export function countConnectedRailHexes(
  state: GameState,
  startHexKey: string,
  limit = 6,
  ignoreHexKeys?: Set<string>
): number {
  const startTile = state.tiles[startHexKey];
  if (!startTile || startTile.rails.length === 0) return 0;

  const visited = new Set<string>([startHexKey]);
  const queue = [startHexKey];
  while (queue.length > 0 && visited.size < limit) {
    const key = queue.shift()!;
    const tile = state.tiles[key];
    if (!tile) continue;
    for (const rail of tile.rails) {
      for (const port of [rail.portA, rail.portB]) {
        const nb = hexNeighbors(tile.q, tile.r)[port];
        if (!nb || visited.has(nb.key) || ignoreHexKeys?.has(nb.key)) continue;
        const nbTile = state.tiles[nb.key];
        if (!nbTile || nbTile.rails.length === 0) continue;
        const opp = oppositePort(port);
        const myElev = port === rail.portA ? rail.elevA : rail.elevB;
        const connected = nbTile.rails.some(
          (nr) =>
            (nr.portA === opp && Math.abs(nr.elevA - myElev) < 0.01) ||
            (nr.portB === opp && Math.abs(nr.elevB - myElev) < 0.01)
        );
        if (connected) {
          visited.add(nb.key);
          queue.push(nb.key);
          if (visited.size >= limit) return visited.size;
        }
      }
    }
  }
  return visited.size;
}

function addCostTo(target: ResourceCost, add: ResourceCost, mult = 1): void {
  target.cash += Math.round(add.cash * mult);
  target.iron += Math.round(add.iron * mult);
  target.timber += Math.round(add.timber * mult);
  target.coal = (target.coal ?? 0) + Math.round((add.coal ?? 0) * mult);
}

/**
 * Reserves the exact minimum Coin, Ore, Wood, and Coal needed to complete remaining
 * Chapter 1 Quick-Start charter essentials so optional extras cannot soft-lock a new player.
 */
export function getChapter1ProtectedReserve(state: GameState): ResourceCost {
  const zero: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  if (state.guideCompletedChapters.includes(0)) return zero;

  const lines = Object.values(state.lines);
  const trains = Object.values(state.trains);
  const hasRunningLine = lines.some((l) => l.stops.length >= 2 && trains.some((t) => t.lineId === l.id));
  if (hasRunningLine) return zero;

  const reserve: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  const rw = state.buildings[state.railworksId];
  const rwHexes = getRailworksConnectedHexes(state);

  const hasMillbrookStop = Boolean(
    rw && getAdjacentBuildings(state, rw.hexKey).some((b) => b.type === 'train_stop')
  );
  if (!hasMillbrookStop) {
    addCostTo(reserve, RAIL_COSTS.flat);
    addCostTo(reserve, BUILDING_SPECS.train_stop.cost);
  }

  if (trains.length === 0) {
    addCostTo(reserve, computeTrainComposeCost('penydarren_1804', ['hopper', 'flatbed']));
  }

  const allBlds = Object.values(state.buildings);
  const isConnected = (bld: Building): boolean => {
    if (rwHexes.has(bld.hexKey)) return true;
    const tile = state.tiles[bld.hexKey];
    if (!tile) return false;
    return hexNeighbors(tile.q, tile.r).some((nb) => rwHexes.has(nb.key));
  };

  const sleepersYard = allBlds.find((b) => b.type === 'storage_yard' && b.name === 'Railway Sleepers Yard');
  if (sleepersYard && !isConnected(sleepersYard)) {
    addCostTo(reserve, RAIL_COSTS.flat);
  }

  const hasExtractor = allBlds.some(
    (b) => b.type === 'coal_mine' || b.type === 'iron_mine' || b.type === 'lumber_camp'
  );
  const hasConnectedDepositStop = Object.values(state.tiles).some((tile) => {
    if (tile.resource === 'none') return false;
    return getAdjacentBuildings(state, tile.key).some((b) => b.type === 'train_stop' && rwHexes.has(b.hexKey));
  });
  const hasConnectedTrackBesideCoal = (() => {
    const t = state.tiles[STARTER_COAL_HEX];
    if (!t) return false;
    return hexNeighbors(t.q, t.r).some((nb) => rwHexes.has(nb.key));
  })();

  if (!hasConnectedDepositStop) {
    if (!hasConnectedTrackBesideCoal) {
      addCostTo(reserve, RAIL_COSTS.flat, 2);
    }
    addCostTo(reserve, BUILDING_SPECS.train_stop.cost);
  }
  if (!hasExtractor) {
    addCostTo(reserve, BUILDING_SPECS.coal_mine.cost);
  }

  return reserve;
}

export function checkChapter1ReserveForOptionalSpend(
  state: GameState,
  spend: ResourceCost,
  subtractEssential?: ResourceCost
): { ok: boolean; reason?: string } {
  const reserve = getChapter1ProtectedReserve(state);
  if (subtractEssential) {
    reserve.cash = Math.max(0, reserve.cash - subtractEssential.cash);
    reserve.iron = Math.max(0, reserve.iron - subtractEssential.iron);
    reserve.timber = Math.max(0, reserve.timber - subtractEssential.timber);
    reserve.coal = Math.max(0, (reserve.coal ?? 0) - (subtractEssential.coal ?? 0));
  }
  if (reserve.cash <= 0 && reserve.iron <= 0 && reserve.timber <= 0 && (reserve.coal ?? 0) <= 0) {
    return { ok: true };
  }

  const stock = getNetworkStock(state);
  if (
    state.cash - spend.cash < reserve.cash ||
    stock.iron - spend.iron < reserve.iron ||
    stock.timber - spend.timber < reserve.timber ||
    stock.coal - (spend.coal ?? 0) < (reserve.coal ?? 0)
  ) {
    return {
      ok: false,
      reason: 'Reserved for Chapter 1 Charter — finish connecting your Coal Mine & first Line before buying extras!',
    };
  }
  return { ok: true };
}

export function grantChapter1CharterRescue(
  state: GameState,
  targetCost: ResourceCost
): { ok: boolean; granted: string } {
  const stock = getNetworkStock(state);
  const rw = state.buildings[state.railworksId];
  const parts: string[] = [];

  const needCash = Math.max(0, Math.ceil(targetCost.cash - state.cash));
  if (needCash > 0) {
    state.cash += needCash;
    parts.push(`+$${needCash}`);
  }
  if (rw) {
    const needIron = Math.max(0, Math.ceil(targetCost.iron - stock.iron));
    const needTimber = Math.max(0, Math.ceil(targetCost.timber - stock.timber));
    const needCoal = Math.max(0, Math.ceil((targetCost.coal ?? 0) - stock.coal));
    if (needIron > 0) {
      rw.storage.iron += needIron;
      parts.push(`+${needIron} Ore`);
    }
    if (needTimber > 0) {
      rw.storage.timber += needTimber;
      parts.push(`+${needTimber} Wood`);
    }
    if (needCoal > 0) {
      rw.storage.coal += needCoal;
      parts.push(`+${needCoal} Coal`);
    }
  }
  return { ok: true, granted: parts.join(', ') || 'Charter Grant Ready' };
}

export function getHighestTownLevel(state: GameState): 1 | 2 | 3 | 4 {
  let maxLv: 1 | 2 | 3 | 4 = 1;
  for (const b of Object.values(state.buildings)) {
    if (b.type === 'town' && b.level > maxLv) {
      maxLv = b.level as 1 | 2 | 3 | 4;
    }
  }
  return maxLv;
}

export function getTownTierInfo(level: 1 | 2 | 3 | 4): { title: string; nextGoal: number; unlockSummary: string } {
  if (level === 1) {
    return {
      title: 'Rural Settlement',
      nextGoal: 50,
      unlockSummary: 'Lv 2 grows town population & unlocks General Boxcars',
    };
  }
  if (level === 2) {
    return {
      title: 'Foundry Town',
      nextGoal: 150,
      unlockSummary: 'Lv 3 advances trunk demand & unlocks 1855 American Era',
    };
  }
  if (level === 3) {
    return {
      title: 'Rail Hub City',
      nextGoal: 320,
      unlockSummary: 'Lv 4 unlocks 1901 Express Metropolis & Grand Contracts',
    };
  }
  return {
    title: 'Railway Metropolis',
    nextGoal: 600,
    unlockSummary: 'Maximum Civic & Rail Tier Reached',
  };
}

export function getTownNextTierRequirements(
  state: GameState,
  town: Building
): { nextLevel: 2 | 3 | 4 | null; checks: Array<{ label: string; met: boolean }>; allMet: boolean } {
  if (town.type !== 'town' || town.level >= 4) {
    return { nextLevel: null, checks: [], allMet: false };
  }
  const adjStop = getAdjacentBuildings(state, town.hexKey).some((b) => b.type === 'train_stop');

  if (town.level === 1) {
    const checks = [
      { label: `Deliver ${Math.min(50, Math.floor(town.totalDelivered))}/50 town freight`, met: town.totalDelivered >= 50 },
      { label: 'Train Station adjacent to Town', met: adjStop },
    ];
    return { nextLevel: 2, checks, allMet: checks.every((c) => c.met) };
  }
  if (town.level === 2) {
    const trainCount = Object.keys(state.trains).length;
    const checks = [
      { label: `Deliver ${Math.min(150, Math.floor(town.totalDelivered))}/150 regional freight`, met: town.totalDelivered >= 150 },
      { label: `Operate 2+ locomotives (${Math.min(2, trainCount)}/2)`, met: trainCount >= 2 },
    ];
    return { nextLevel: 3, checks, allMet: checks.every((c) => c.met) };
  }

  const townsServed = Object.values(state.buildings).filter((b) => b.type === 'town' && b.totalDelivered > 0).length;
  const checks = [
    { label: `Deliver ${Math.min(320, Math.floor(town.totalDelivered))}/320 metropolitan freight`, met: town.totalDelivered >= 320 },
    { label: `Serve 2+ Towns by rail (${Math.min(2, townsServed)}/2)`, met: townsServed >= 2 },
  ];
  return { nextLevel: 4, checks, allMet: checks.every((c) => c.met) };
}

export function expandTownStationOnGrowth(
  state: GameState,
  town: Building
): { expanded: boolean; upgradedStop?: Building; newPlatform?: Building } {
  if (town.type !== 'town') return { expanded: false };
  const townTile = state.tiles[town.hexKey];
  if (!townTile) return { expanded: false };

  const adjStops = getAdjacentBuildings(state, town.hexKey).filter((b) => b.type === 'train_stop');
  if (adjStops.length === 0) return { expanded: false };

  const primaryStop = adjStops.find((s) => s.hexKey === '0,-1') ?? adjStops[0];
  let expanded = false;
  let upgradedStop: Building | undefined;
  const targetParallel: 1 | 2 | 3 = town.level >= 3 ? 3 : town.level >= 2 ? 2 : 1;
  for (const st of adjStops) {
    if (st.level < town.level) {
      st.level = town.level;
      st.capacity = BUILDING_SPECS.train_stop.baseCapacity + (st.level - 1) * 55;
      upgradedStop = st;
      expanded = true;
    }
    if ((st.parallelTracks ?? 1) < targetParallel) {
      st.parallelTracks = targetParallel;
      upgradedStop = st;
      expanded = true;
    }
  }

  const stTile = state.tiles[primaryStop.hexKey];
  if (!stTile) return { expanded, upgradedStop };

  const addTurnout = (
    pA: number,
    pB: number,
    stubKey?: string,
    stubPorts?: [number, number]
  ): boolean => {
    if (stTile.rails.length >= Math.min(4, Math.max(2, primaryStop.level + 1))) return false;
    const [ca, cb] = canonicalPorts(pA, pB);
    let added = false;
    if (!stTile.rails.some((r) => r.portA === ca && r.portB === cb)) {
      stTile.rails.push({
        portA: ca,
        portB: cb,
        elevA: stTile.elevation,
        elevB: stTile.elevation,
        kind: 'flat',
        tier: 'iron',
      });
      added = true;
    }
    if (stubKey && stubPorts) {
      const nb = state.tiles[stubKey];
      if (nb && nb.elevation >= 1 && !nb.buildingId && nb.rails.length === 0) {
        const [sa, sb] = canonicalPorts(stubPorts[0], stubPorts[1]);
        nb.rails.push({
          portA: sa,
          portB: sb,
          elevA: nb.elevation,
          elevB: nb.elevation,
          kind: 'flat',
          tier: 'iron',
        });
      }
    }
    return added;
  };

  let turnoutAdded = false;
  if (primaryStop.hexKey === '0,-1') {
    // Lv 2: SW turnout (0,2) onto (-1,0) aiming over the southern river toward Oakhaven
    if (town.level >= 2) {
      turnoutAdded = addTurnout(0, 2, '-1,0', [2, 5]) || turnoutAdded;
    }
    // Lv 3: NW turnout (0,4) onto (0,-2) aiming into NW highland & villages
    if (town.level >= 3) {
      turnoutAdded = addTurnout(0, 4, '0,-2', [1, 4]) || turnoutAdded;
    }
  } else if (stTile.rails.length > 0 && stTile.rails.length < Math.min(4, town.level + 1)) {
    const nbs = hexNeighbors(stTile.q, stTile.r);
    const existingPorts = new Set<number>();
    for (const r of stTile.rails) {
      existingPorts.add(r.portA);
      existingPorts.add(r.portB);
    }
    for (const nb of nbs) {
      const nbTile = state.tiles[nb.key];
      if (!nbTile || nbTile.elevation < 1 || nbTile.buildingId || nbTile.rails.length > 0) continue;
      const partner = Array.from(existingPorts).find((ep) => isValidRailPair(ep, nb.port));
      if (partner === undefined) continue;
      if (addTurnout(partner, nb.port, nb.key, [oppositePort(nb.port), nb.port])) {
        turnoutAdded = true;
        break;
      }
    }
  }

  if (turnoutAdded) {
    expanded = true;
    state.events.push({
      id: state.nextId++,
      type: 'milestone',
      hexKey: primaryStop.hexKey,
      text: `${primaryStop.name} expanded to ${stTile.rails.length} tracks with turnout points for new lines!`,
      time: state.time,
    });
    if (state.events.length > 40) {
      state.events.splice(0, state.events.length - 40);
    }
  }

  return { expanded, upgradedStop };
}

export function evaluateTownIndustrialization(state: GameState, town: Building): boolean {
  let promoted = false;
  while (town.type === 'town' && town.level < 4) {
    const req = getTownNextTierRequirements(state, town);
    if (!req.allMet || !req.nextLevel) break;
    town.level = req.nextLevel;
    promoted = true;
    const info = getTownTierInfo(town.level);
    state.events.push({
      id: state.nextId++,
      type: 'milestone',
      hexKey: town.hexKey,
      text: `${town.name} industrialized to Lv ${town.level}: ${info.title}!`,
      time: state.time,
    });
    if (state.events.length > 40) {
      state.events.splice(0, state.events.length - 40);
    }
    expandTownStationOnGrowth(state, town);
  }
  return promoted;
}

export function getAdjacentBuildings(state: GameState, hexKeyStr: string): Building[] {
  const tile = state.tiles[hexKeyStr];
  if (!tile) return [];
  const res: Building[] = [];
  for (const nb of hexNeighbors(tile.q, tile.r)) {
    const nbTile = state.tiles[nb.key];
    if (nbTile?.buildingId) {
      const b = state.buildings[nbTile.buildingId];
      if (b) res.push(b);
    }
  }
  return res;
}

/**
 * Returns direct neighbor buildings plus buildings sharing any adjacent Train Stop
 * (e.g. a Smelter at (0,-2) sharing Millbrook Station at (0,-1) with Millbrook (0,0)).
 */
export function getWorkshopSupplySources(state: GameState, hexKeyStr: string): Building[] {
  const seen = new Set<string>();
  const out: Building[] = [];
  const direct = getAdjacentBuildings(state, hexKeyStr);
  for (const b of direct) {
    if (!seen.has(b.id)) {
      seen.add(b.id);
      out.push(b);
    }
  }
  let connectedToRailworksHub = false;
  const rw = state.buildings[state.railworksId];
  const selfTile = state.tiles[hexKeyStr];
  const rwTile = rw ? state.tiles[rw.hexKey] : null;
  if (selfTile && rwTile && hexDistance(selfTile.q, selfTile.r, rwTile.q, rwTile.r) <= 2) {
    const pool = getIndustrialPoolBuildings(state);
    if (direct.some((b) => pool.some((p) => p.id === b.id)) || selfTile.buildingId && pool.some((p) => p.id === selfTile.buildingId)) {
      connectedToRailworksHub = true;
    }
  }
  for (const b of direct) {
    if (b.id === state.railworksId || b.type === 'railworks') {
      connectedToRailworksHub = true;
    }
    if (
      b.type === 'train_stop' ||
      b.type === 'town' ||
      b.type === 'railworks' ||
      b.type === 'storage_yard' ||
      b.type === 'smelter' ||
      b.type === 'rolling_mill' ||
      b.type === 'machine_works'
    ) {
      for (const sb of getAdjacentBuildings(state, b.hexKey)) {
        if (sb.id === state.railworksId || sb.type === 'railworks') {
          connectedToRailworksHub = true;
        }
        if (sb.hexKey !== hexKeyStr && !seen.has(sb.id)) {
          seen.add(sb.id);
          out.push(sb);
        }
      }
    }
  }
  if (connectedToRailworksHub) {
    for (const pb of getIndustrialPoolBuildings(state)) {
      if (pb.hexKey !== hexKeyStr && !seen.has(pb.id)) {
        seen.add(pb.id);
        out.push(pb);
      }
    }
  }
  return out;
}

export function isAdjacentToWater(state: GameState, hexKeyStr: string): boolean {
  const tile = state.tiles[hexKeyStr];
  if (!tile) return false;
  return hexNeighbors(tile.q, tile.r).some((nb) => state.tiles[nb.key]?.elevation === 0);
}

export function canPlaceBuilding(
  state: GameState,
  type: BuildingType,
  hexKeyStr: string
): { ok: boolean; reason?: string } {
  const tile = state.tiles[hexKeyStr];
  if (!tile) return { ok: false, reason: 'Out of map bounds' };
  if (tile.buildingId) return { ok: false, reason: 'Hex already has a building' };
  if (type === 'railworks' || type === 'town') {
    return { ok: false, reason: 'Cannot manually construct this building' };
  }

  const spec = BUILDING_SPECS[type];
  if (spec.requiredEraIndex !== undefined && (state.currentEraIndex ?? 0) < spec.requiredEraIndex) {
    const reqEra = HISTORICAL_ERAS[spec.requiredEraIndex];
    return {
      ok: false,
      reason: `Unlocks in ${reqEra?.year ?? 1845} (${reqEra?.title ?? 'Future Era'})`,
    };
  }
  if (spec.requiredTownLevel && getHighestTownLevel(state) < spec.requiredTownLevel) {
    return {
      ok: false,
      reason: `Requires a Level ${spec.requiredTownLevel} Town (${getTownTierInfo(spec.requiredTownLevel).title})`,
    };
  }
  if (spec.trackMounted) {
    if (tile.rails.length !== 1) {
      return { ok: false, reason: 'Must place on a single flat track' };
    }
    const rail = tile.rails[0];
    if (rail.kind !== 'flat') {
      return { ok: false, reason: 'Requires flat track (no bridges, ramps, or tunnels)' };
    }
  } else {
    if (tile.rails.length > 0) {
      return { ok: false, reason: 'Cannot place extractor on tracks' };
    }
    if (tile.elevation === 0) {
      return { ok: false, reason: 'Cannot build on water' };
    }
    if (type === 'coal_mine' && tile.resource !== 'coal') {
      return { ok: false, reason: 'Must place on a Coal deposit' };
    }
    if (type === 'iron_mine' && tile.resource !== 'iron') {
      return { ok: false, reason: 'Must place on an Iron deposit' };
    }
    if (type === 'lumber_camp' && tile.resource !== 'forest') {
      return { ok: false, reason: 'Must place on a Forest hex' };
    }
    if (type === 'cattle_ranch' && (tile.elevation !== 1 || tile.resource !== 'none')) {
      return { ok: false, reason: 'Cattle Ranch must be placed on open green pasture (Elevation 1)' };
    }
    if (type === 'ski_resort' && tile.elevation !== 3) {
      return { ok: false, reason: 'Alpine Ski Resort must be built on a snowy mountain peak (Elevation 3)' };
    }
    if (type === 'water_pump' && !isAdjacentToWater(state, hexKeyStr)) {
      return { ok: false, reason: 'Water Pump must be adjacent to a river/water hex' };
    }
  }

  return canAffordCost(state, spec.cost);
}

function defaultBuildingName(state: GameState, type: BuildingType, hexKeyStr: string): string {
  const tile = state.tiles[hexKeyStr];
  const adjBlds = getAdjacentBuildings(state, hexKeyStr);
  const nearTown = adjBlds.find((b) => b.type === 'town');
  const idx = Object.values(state.buildings).filter((b) => b.type === type).length + 1;

  if (type === 'train_stop') {
    if (nearTown) return `${nearTown.name} Station`;
    const anchor =
      adjBlds.find(
        (b) =>
          b.type === 'iron_mine' ||
          b.type === 'coal_mine' ||
          b.type === 'lumber_camp' ||
          b.type === 'water_pump' ||
          b.type === 'cattle_ranch' ||
          b.type === 'ski_resort'
      ) ??
      adjBlds.find((b) => b.type === 'smelter' || b.type === 'rolling_mill' || b.type === 'machine_works') ??
      adjBlds.find((b) => b.type === 'storage_yard');
    if (anchor) return `${anchor.name} Station`;
    if (tile) {
      const adjRes = hexNeighbors(tile.q, tile.r)
        .map((n) => state.tiles[n.key]?.resource)
        .find((r) => r === 'iron' || r === 'coal' || r === 'forest');
      if (adjRes === 'iron') return `Iron Ore Siding #${idx}`;
      if (adjRes === 'coal') return `Coal Siding #${idx}`;
      if (adjRes === 'forest') return `Timber Siding #${idx}`;
    }
  }
  const label = BUILDING_SPECS[type].label;
  return `${label} #${idx}`;
}

export function placeBuilding(
  state: GameState,
  type: BuildingType,
  hexKeyStr: string
): { ok: boolean; building?: Building; reason?: string } {
  const check = canPlaceBuilding(state, type, hexKeyStr);
  if (!check.ok) return check;

  const spec = BUILDING_SPECS[type];
  const isCh1Exempt =
    type === 'train_stop' ||
    type === 'coal_mine' ||
    type === 'iron_mine' ||
    type === 'lumber_camp' ||
    type === 'smelter' ||
    type === 'rolling_mill' ||
    type === 'machine_works';
  if (!isCh1Exempt) {
    const resGuard = checkChapter1ReserveForOptionalSpend(state, spec.cost);
    if (!resGuard.ok) return resGuard;
  }
  if (!spendCost(state, spec.cost)) {
    return { ok: false, reason: 'Insufficient resources' };
  }

  const tile = state.tiles[hexKeyStr];
  const id = `bld_${state.nextId++}`;
  const trackAxis = spec.trackMounted ? Math.min(tile.rails[0].portA, tile.rails[0].portB) : undefined;
  const storage = emptyStorage();
  if (type === 'water_tower' && isAdjacentToWater(state, hexKeyStr)) {
    storage.water = 60;
  } else if (type === 'depot') {
    storage.coal = 20;
    storage.water = 40;
  }

  const adjTownMaxLv =
    type === 'train_stop'
      ? Math.max(
          1,
          ...getAdjacentBuildings(state, hexKeyStr)
            .filter((b) => b.type === 'town')
            .map((b) => b.level)
        )
      : 1;
  const initialParallel: 1 | 2 | 3 | undefined =
    type === 'train_stop' ? (adjTownMaxLv >= 3 ? 3 : adjTownMaxLv >= 2 ? 2 : 1) : undefined;

  const building: Building = {
    id,
    type,
    hexKey: hexKeyStr,
    name: defaultBuildingName(state, type, hexKeyStr),
    level: 1,
    trackAxis,
    parallelTracks: initialParallel,
    storage,
    capacity: spec.baseCapacity,
    totalDelivered: 0,
  };

  state.buildings[id] = building;
  tile.buildingId = id;
  if (type === 'storage_yard') {
    const rw = state.buildings[state.railworksId];
    if (rw) rw.capacity += 120;
  }
  return { ok: true, building };
}

export function getBuildingUpgradeCost(bld: Building): ResourceCost | null {
  if (bld.level >= 3) return null;
  if (bld.type === 'town') return null;
  const mult = bld.level === 1 ? 1.5 : 2.5;
  const base = BUILDING_SPECS[bld.type].cost;
  return {
    cash: Math.max(60, Math.round((base.cash || 80) * mult)),
    iron: Math.max(4, Math.round((base.iron || 4) * mult)),
    timber: Math.max(4, Math.round((base.timber || 4) * mult)),
    coal: bld.level === 2 ? 6 : 2,
  };
}

export function upgradeBuilding(state: GameState, buildingId: string): { ok: boolean; reason?: string } {
  const bld = state.buildings[buildingId];
  if (!bld) return { ok: false, reason: 'Building not found' };
  const cost = getBuildingUpgradeCost(bld);
  if (!cost) return { ok: false, reason: 'Max level reached' };
  const resGuard = checkChapter1ReserveForOptionalSpend(state, cost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;

  spendCost(state, cost);
  bld.level = (bld.level + 1) as 2 | 3 | 4;
  bld.capacity = Math.round(BUILDING_SPECS[bld.type].baseCapacity * (1 + 0.5 * (bld.level - 1)));
  if (bld.type === 'train_stop') {
    const autoPar: 1 | 2 | 3 = bld.level >= 3 ? 3 : bld.level >= 2 ? 2 : 1;
    if ((bld.parallelTracks ?? 1) < autoPar) {
      bld.parallelTracks = autoPar;
    }
  }
  return { ok: true };
}

export function getStationParallelTracks(state: GameState, hexKeyOrBuilding: string | Building): 1 | 2 | 3 {
  const bld =
    typeof hexKeyOrBuilding === 'string'
      ? state.tiles[hexKeyOrBuilding]?.buildingId
        ? state.buildings[state.tiles[hexKeyOrBuilding].buildingId!]
        : null
      : hexKeyOrBuilding;
  if (!bld || bld.type !== 'train_stop') return 1;
  const raw = bld.parallelTracks ?? (bld.level >= 3 ? 3 : bld.level >= 2 ? 2 : 1);
  return raw >= 3 ? 3 : raw >= 2 ? 2 : 1;
}

export const DOUBLE_TRACK_UPGRADE_COST: ResourceCost = {
  cash: 25,
  iron: 2,
  timber: 2,
};

export function upgradeTrackToDoubleTrack(
  state: GameState,
  hexKey: string
): { ok: boolean; reason?: string } {
  const tile = state.tiles[hexKey];
  if (!tile || tile.rails.length === 0) {
    return { ok: false, reason: 'No track on this hex' };
  }
  if (tile.buildingId) {
    const bld = state.buildings[tile.buildingId];
    if (bld?.type === 'train_stop') {
      return upgradeStationParallelTracks(state, bld.id);
    }
    if (bld && bld.type !== 'signal_box') {
      return { ok: false, reason: 'Only open flat track or Train Stations can be upgraded to Double Track' };
    }
  }
  if (tile.rails.length !== 1 || tile.rails[0].kind !== 'flat') {
    return { ok: false, reason: 'Double Track is supported on flat single-corridor track (no junctions, ramps, bridges, or tunnels)' };
  }
  if (tile.doubleTrack) {
    return { ok: false, reason: 'Already Double Track' };
  }
  const resGuard = checkChapter1ReserveForOptionalSpend(state, DOUBLE_TRACK_UPGRADE_COST);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, DOUBLE_TRACK_UPGRADE_COST);
  if (!afford.ok) return afford;

  spendCost(state, DOUBLE_TRACK_UPGRADE_COST);
  tile.doubleTrack = true;
  return { ok: true };
}

export function getStationParallelUpgradeCost(currentTracks: 1 | 2 | 3): ResourceCost | null {
  if (currentTracks >= 3) return null;
  if (currentTracks === 1) {
    return { cash: 50, iron: 4, timber: 5 };
  }
  return { cash: 130, iron: 10, timber: 12, coal: 3 };
}

export function upgradeStationParallelTracks(
  state: GameState,
  buildingId: string
): { ok: boolean; parallelTracks?: 1 | 2 | 3; reason?: string } {
  const bld = state.buildings[buildingId];
  if (!bld || bld.type !== 'train_stop') {
    return { ok: false, reason: 'Only Train Stations support parallel passing tracks' };
  }
  const cur = getStationParallelTracks(state, bld);
  const cost = getStationParallelUpgradeCost(cur);
  if (!cost) {
    return { ok: false, reason: 'Station already has maximum 3 parallel tracks' };
  }
  const resGuard = checkChapter1ReserveForOptionalSpend(state, cost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;

  spendCost(state, cost);
  const next = (cur + 1) as 2 | 3;
  bld.parallelTracks = next;
  if (bld.level < next) {
    bld.level = next;
    bld.capacity = Math.round(BUILDING_SPECS.train_stop.baseCapacity * (1 + 0.5 * (bld.level - 1)));
  }
  return { ok: true, parallelTracks: next };
}

export function createTrainLine(state: GameState, name?: string): TrainLine {
  const existingNames = new Set(Object.values(state.lines).map((l) => l.name));
  let num = Object.keys(state.lines).length + 1;
  while (existingNames.has(`Line ${num}`)) num++;
  const id = `line_${state.nextId++}`;
  const line: TrainLine = {
    id,
    name: name ?? `Line ${num}`,
    color: LINE_COLORS[(num - 1) % LINE_COLORS.length],
    stops: [],
  };
  state.lines[id] = line;
  return line;
}

export function deleteTrainLine(
  state: GameState,
  lineId: string
): { ok: boolean; unassignedCount: number; lineName?: string } {
  const line = state.lines[lineId];
  if (!line) return { ok: false, unassignedCount: 0 };
  const lineName = line.name;
  let unassignedCount = 0;
  for (const t of Object.values(state.trains)) {
    if (t.lineId === lineId) {
      t.lineId = null;
      t.currentStopIndex = 0;
      t.path = [];
      t.pathIndex = 0;
      if (!t.parkedInYard) {
        t.status = 'idle';
      }
      unassignedCount++;
    }
  }
  delete state.lines[lineId];
  return { ok: true, unassignedCount, lineName };
}

export function computeTrainComposeCost(locoType: LocoType, wagonTypes: WagonType[]): ResourceCost {
  const l = LOCO_SPECS[locoType].cost;
  const cost: ResourceCost = {
    cash: l.cash,
    iron: l.iron,
    timber: l.timber,
    coal: l.coal ?? 0,
  };
  for (const w of wagonTypes) {
    const wc = WAGON_SPECS[w].cost;
    cost.cash += wc.cash;
    cost.iron += wc.iron;
    cost.timber += wc.timber;
    cost.coal = (cost.coal ?? 0) + (wc.coal ?? 0);
  }
  return cost;
}

export function isWagonUnlocked(state: GameState, wagonType: WagonType): { ok: boolean; reason?: string } {
  const spec = WAGON_SPECS[wagonType];
  const maxTownLv = getHighestTownLevel(state);
  if (maxTownLv < spec.requiredTownLevel) {
    return {
      ok: false,
      reason: `${spec.label} requires Town Lv ${spec.requiredTownLevel} (${getTownTierInfo(spec.requiredTownLevel).title})`,
    };
  }
  if (spec.requiredEraIndex !== undefined && (state.currentEraIndex ?? 0) < spec.requiredEraIndex) {
    return {
      ok: false,
      reason: `${spec.label} unlocks with the 1829 Rainhill Trials (Rocket Era)`,
    };
  }
  return { ok: true };
}

export function canBuildTrain(
  state: GameState,
  depotId: string,
  locoType: LocoType,
  wagonTypes: WagonType[]
): { ok: boolean; reason?: string } {
  const maxTownLv = getHighestTownLevel(state);
  const histUnlock = isLocoUnlockedByHistory(state, locoType, maxTownLv);
  if (!histUnlock.ok) {
    return { ok: false, reason: histUnlock.reason };
  }

  for (const wt of wagonTypes) {
    const wUnlock = isWagonUnlocked(state, wt);
    if (!wUnlock.ok) return wUnlock;
  }

  const depot = state.buildings[depotId];
  if (!depot || (depot.type !== 'railworks' && depot.type !== 'depot' && depot.type !== 'train_stop')) {
    return { ok: false, reason: 'Must build train at a Station, Depot, or Railworks' };
  }
  const tile = state.tiles[depot.hexKey];
  if (!tile || tile.rails.length === 0) {
    return { ok: false, reason: 'Station has no track' };
  }
  if (wagonTypes.length > 2 && countConnectedRailHexes(state, depot.hexKey, 6, new Set([STARTER_WORKSHOP_HEX])) < 2) {
    return {
      ok: false,
      reason: 'Extend track beyond the station before building 3+ wagons (1-hex station fits up to 2 wagons).',
    };
  }

  const cost = computeTrainComposeCost(locoType, wagonTypes);
  const isStarterTrain =
    Object.keys(state.trains).length === 0 && wagonTypes.length <= 2;
  if (!isStarterTrain) {
    const resGuard = checkChapter1ReserveForOptionalSpend(state, cost);
    if (!resGuard.ok) return resGuard;
  }
  return canAffordCost(state, cost);
}

function createTrainRecord(
  state: GameState,
  hexKey: string,
  portA: number,
  portB: number,
  locoType: LocoType,
  wagonTypes: WagonType[],
  lineId: string | null,
  customName?: string,
  parked?: { yardBuildingId?: string }
): TrainState {
  const spec = LOCO_SPECS[locoType];
  const num = Object.keys(state.trains).length + 1;
  const id = `trn_${state.nextId++}`;
  const defaultTitle =
    locoType === 'penydarren_1804'
      ? `No. ${num} Pen-y-darren`
      : locoType === 'locomotion_1825'
        ? `No. ${num} Locomotion`
        : locoType === 'rocket_1829'
          ? `No. ${num} Rocket`
          : locoType === 'tank_040'
            ? `No. ${num} Tank`
            : locoType === 'american_440'
              ? `No. ${num} American`
              : locoType === 'pacific_462'
                ? `No. ${num} Pacific`
                : `No. ${num} Mogul`;
  const isParked = Boolean(parked);
  return {
    id,
    name: customName ?? defaultTitle,
    locoType,
    lineId,
    wagons: wagonTypes.map((wt) => ({
      type: wt,
      cargo: null,
      amount: 0,
      capacity: WAGON_SPECS[wt].capacity,
    })),
    boilerLevel: 1,
    tenderLevel: 1,
    coal: spec.baseCoal,
    maxCoal: spec.baseCoal,
    water: spec.baseWater,
    maxWater: spec.baseWater,
    speed: 0,
    maxSpeed: spec.baseMaxSpeed,
    status: isParked ? 'parked' : lineId ? 'running' : 'idle',
    waitTimer: 0,
    currentStopIndex: 0,
    path: [],
    pathIndex: 0,
    segProgress: 0.5,
    trail: [],
    lastHexKey: hexKey,
    lastInPort: portA,
    lastOutPort: portB,
    effort: 0,
    wheelAngle: 0,
    condition: 100,
    polished: false,
    brakeLevel: 1,
    parkedInYard: isParked,
    yardBuildingId: parked?.yardBuildingId,
  };
}

export function ensurePermanentEngineWorks(state: GameState): Building | null {
  const existing = Object.values(state.buildings).find(
    (b) => b.type === 'depot' && (b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works')
  );

  const wsTile = state.tiles[STARTER_WORKSHOP_HEX];
  if (!wsTile) return existing ?? null;
  if (!existing && wsTile.buildingId && state.buildings[wsTile.buildingId]?.type !== 'depot') {
    return null;
  }

  if (wsTile.elevation < 1) wsTile.elevation = 1;
  wsTile.resource = 'none';

  // Straight SW-NE side track through Engine Works (SW port 2 -> Millbrook Station 0,-1, NE port 5 -> 2,-3)
  if (!wsTile.rails.some((r) => (r.portA === 2 && r.portB === 5) || (r.portA === 5 && r.portB === 2))) {
    wsTile.rails.push({
      portA: 2,
      portB: 5,
      elevA: wsTile.elevation,
      elevB: wsTile.elevation,
      kind: 'flat',
      tier: 'iron',
    });
  }

  // Add turnout switch (W port 3 -> NE port 5) on Millbrook Station (0,-1) connecting into the workshop siding
  const stTile = state.tiles['0,-1'];
  if (stTile && stTile.rails.length > 0) {
    if (!stTile.rails.some((r) => (r.portA === 3 && r.portB === 5) || (r.portA === 5 && r.portB === 3))) {
      stTile.rails.push({
        portA: 3,
        portB: 5,
        elevA: stTile.elevation,
        elevB: stTile.elevation,
        kind: 'flat',
        tier: 'iron',
      });
    }
  }

  if (existing) {
    if (existing.trackAxis === undefined) existing.trackAxis = 2;
    return existing;
  }

  const bldId = `bld_${state.nextId++}`;
  const works: Building = {
    id: bldId,
    type: 'depot',
    hexKey: STARTER_WORKSHOP_HEX,
    name: 'Millbrook Engine Works',
    level: 1,
    trackAxis: 2,
    storage: emptyStorage(),
    capacity: BUILDING_SPECS.depot.baseCapacity,
    totalDelivered: 0,
  };
  state.buildings[bldId] = works;
  wsTile.buildingId = bldId;
  state.events.push({
    id: state.nextId++,
    type: 'milestone',
    hexKey: STARTER_WORKSHOP_HEX,
    text: 'Millbrook Engine Works opened on the NE side track!',
    time: state.time,
  });
  if (state.events.length > 40) {
    state.events.splice(0, state.events.length - 40);
  }
  return works;
}

export function buildTrainAtDepot(
  state: GameState,
  depotId: string,
  locoType: LocoType,
  wagonTypes: WagonType[],
  lineId: string | null,
  customName?: string
): { ok: boolean; train?: TrainState; reason?: string } {
  const check = canBuildTrain(state, depotId, locoType, wagonTypes);
  if (!check.ok) return check;

  const depot = state.buildings[depotId]!;
  if (depot.type === 'depot') {
    ensurePermanentEngineWorks(state);
  }
  const tile = state.tiles[depot.hexKey]!;
  const cost = computeTrainComposeCost(locoType, wagonTypes);
  if (!spendCost(state, cost)) {
    return { ok: false, reason: 'Insufficient manufacturing materials' };
  }

  const rail = tile.rails[0];
  let inPort = rail.portA;
  let outPort = rail.portB;
  const firstStopHex = lineId ? state.lines[lineId]?.stops[0]?.hexKey : undefined;
  if (firstStopHex && depot.hexKey !== firstStopHex) {
    const pFwd = findTrainPath(state, depot.hexKey, rail.portB, rail.elevB, firstStopHex);
    const pRev = findTrainPath(state, depot.hexKey, rail.portA, rail.elevA, firstStopHex);
    if (!pFwd && pRev) {
      inPort = rail.portB;
      outPort = rail.portA;
    }
  }
  const train = createTrainRecord(state, depot.hexKey, inPort, outPort, locoType, wagonTypes, lineId, customName);
  state.trains[train.id] = train;
  ensurePermanentEngineWorks(state);
  return { ok: true, train };
}

export const TRAIN_LIVERIES = [
  { id: 'default', label: 'Factory Iron', color: '' },
  { id: 'brunswick', label: 'Brunswick Green', color: '#1f5c3a' },
  { id: 'crimson', label: 'Midland Crimson', color: '#8f2222' },
  { id: 'blue', label: 'Caledonian Blue', color: '#214e78' },
  { id: 'gold', label: 'Rainhill Gold', color: '#c9971c' },
  { id: 'copper', label: 'Burnished Copper', color: '#a85a2a' },
] as const;

export const TRAIN_LIVERY_COST = 15;
export const TRAIN_POLISH_COST = 20;

export function renameTrain(state: GameState, trainId: string, newName: string): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const clean = newName.trim().slice(0, 28);
  if (!clean) return { ok: false, reason: 'Name cannot be empty' };
  train.name = clean;
  return { ok: true };
}

export function setTrainLivery(state: GameState, trainId: string, colorHex: string): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const prev = train.liveryColor ?? '';
  if (prev === colorHex) return { ok: true };
  if (colorHex !== '' && state.cash < TRAIN_LIVERY_COST) {
    return { ok: false, reason: `Need $${TRAIN_LIVERY_COST} for livery paint` };
  }
  if (colorHex !== '') {
    const resGuard = checkChapter1ReserveForOptionalSpend(state, { cash: TRAIN_LIVERY_COST, iron: 0, timber: 0 });
    if (!resGuard.ok) return resGuard;
  }
  if (colorHex !== '') state.cash -= TRAIN_LIVERY_COST;
  train.liveryColor = colorHex || undefined;
  return { ok: true };
}

export function polishTrain(state: GameState, trainId: string): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (state.cash < TRAIN_POLISH_COST) {
    return { ok: false, reason: `Need $${TRAIN_POLISH_COST} to polish locomotive` };
  }
  const resGuard = checkChapter1ReserveForOptionalSpend(state, { cash: TRAIN_POLISH_COST, iron: 0, timber: 0 });
  if (!resGuard.ok) return resGuard;
  state.cash -= TRAIN_POLISH_COST;
  train.polished = true;
  train.condition = Math.min(100, Math.round((train.condition ?? 100) + 15));
  return { ok: true };
}

export function getTrainRepairCost(train: TrainState): number {
  const cond = train.condition ?? 100;
  if (cond >= 99) return 0;
  return Math.max(15, Math.round((100 - cond) * 0.6));
}

export function repairTrain(state: GameState, trainId: string): { ok: boolean; cost?: number; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const cost = getTrainRepairCost(train);
  if (cost <= 0) {
    train.condition = 100;
    return { ok: true, cost: 0 };
  }
  if (state.cash < cost) {
    return { ok: false, reason: `Need $${cost} to overhaul & repair` };
  }
  state.cash -= cost;
  train.condition = 100;
  return { ok: true, cost };
}

export function getTrainUpgradeCost(
  kind: 'boiler' | 'tender' | 'brakes',
  currentLevel: 1 | 2 | 3
): ResourceCost | null {
  if (kind === 'brakes') {
    if (currentLevel >= 2) return null;
    return { cash: 95, iron: 6, timber: 4, coal: 4 };
  }
  if (kind === 'tender') {
    if (currentLevel >= 2) return null;
    return { cash: 110, iron: 8, timber: 6, coal: 4 };
  }
  if (currentLevel === 1) {
    return { cash: 140, iron: 10, timber: 4, coal: 6 };
  }
  if (currentLevel === 2) {
    return { cash: 260, iron: 16, timber: 6, coal: 10 };
  }
  return null;
}

export function getLocoTradeInRate(state: GameState, locoType: LocoType, condition = 100): number {
  const eraLag = Math.max(0, (state.currentEraIndex ?? 0) - getLocoEraIndex(locoType));
  const eraRate = Math.max(0.2, 0.72 - eraLag * 0.12);
  const condFactor = 0.85 + 0.15 * (Math.max(0, Math.min(100, condition)) / 100);
  return Math.max(0.18, Math.round(eraRate * condFactor * 100) / 100);
}

export function getLocoTradeInValue(
  state: GameState,
  train: TrainState
): { value: ResourceCost; rate: number; eraLag: number } {
  const eraLag = Math.max(0, (state.currentEraIndex ?? 0) - getLocoEraIndex(train.locoType));
  const rate = getLocoTradeInRate(state, train.locoType, train.condition ?? 100);
  const base = LOCO_SPECS[train.locoType].cost;
  const upgradeCash =
    (train.boilerLevel - 1) * 18 + (train.tenderLevel - 1) * 14 + ((train.brakeLevel ?? 1) - 1) * 12;
  const value: ResourceCost = {
    cash: Math.floor((base.cash + upgradeCash) * rate),
    iron: Math.floor(base.iron * rate),
    timber: Math.floor(base.timber * rate),
    coal: Math.floor((base.coal ?? 0) * rate),
  };
  return { value, rate, eraLag };
}

export interface TrainLocoUpgradeQuote {
  ok: boolean;
  reason?: string;
  currentLoco: LocoType;
  targetLoco: LocoType;
  tradeInValue: ResourceCost;
  tradeInRate: number;
  eraLag: number;
  newLocoCost: ResourceCost;
  netCost: ResourceCost;
  netRefund: ResourceCost;
}

export function getTrainLocoUpgradeQuote(
  state: GameState,
  trainId: string,
  targetLoco: LocoType
): TrainLocoUpgradeQuote {
  const train = state.trains[trainId];
  const zeroCost: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  if (!train) {
    return {
      ok: false,
      reason: 'Train not found',
      currentLoco: targetLoco,
      targetLoco,
      tradeInValue: zeroCost,
      tradeInRate: 0,
      eraLag: 0,
      newLocoCost: zeroCost,
      netCost: zeroCost,
      netRefund: zeroCost,
    };
  }
  const tradeIn = getLocoTradeInValue(state, train);
  const newLocoCost: ResourceCost = {
    cash: LOCO_SPECS[targetLoco].cost.cash,
    iron: LOCO_SPECS[targetLoco].cost.iron,
    timber: LOCO_SPECS[targetLoco].cost.timber,
    coal: LOCO_SPECS[targetLoco].cost.coal ?? 0,
  };
  const netCost: ResourceCost = {
    cash: Math.max(0, newLocoCost.cash - tradeIn.value.cash),
    iron: Math.max(0, newLocoCost.iron - tradeIn.value.iron),
    timber: Math.max(0, newLocoCost.timber - tradeIn.value.timber),
    coal: Math.max(0, (newLocoCost.coal ?? 0) - (tradeIn.value.coal ?? 0)),
  };
  const netRefund: ResourceCost = {
    cash: Math.max(0, tradeIn.value.cash - newLocoCost.cash),
    iron: Math.max(0, tradeIn.value.iron - newLocoCost.iron),
    timber: Math.max(0, tradeIn.value.timber - newLocoCost.timber),
    coal: Math.max(0, (tradeIn.value.coal ?? 0) - (newLocoCost.coal ?? 0)),
  };

  if (train.locoType === targetLoco) {
    return {
      ok: false,
      reason: 'Train already uses this locomotive',
      currentLoco: train.locoType,
      targetLoco,
      tradeInValue: tradeIn.value,
      tradeInRate: tradeIn.rate,
      eraLag: tradeIn.eraLag,
      newLocoCost,
      netCost,
      netRefund,
    };
  }
  const unlock = isLocoUnlockedByHistory(state, targetLoco, getHighestTownLevel(state));
  if (!unlock.ok) {
    return {
      ok: false,
      reason: unlock.reason ?? 'Locomotive locked',
      currentLoco: train.locoType,
      targetLoco,
      tradeInValue: tradeIn.value,
      tradeInRate: tradeIn.rate,
      eraLag: tradeIn.eraLag,
      newLocoCost,
      netCost,
      netRefund,
    };
  }
  return {
    ok: true,
    currentLoco: train.locoType,
    targetLoco,
    tradeInValue: tradeIn.value,
    tradeInRate: tradeIn.rate,
    eraLag: tradeIn.eraLag,
    newLocoCost,
    netCost,
    netRefund,
  };
}

export function upgradeTrainLocomotive(
  state: GameState,
  trainId: string,
  targetLoco: LocoType
): {
  ok: boolean;
  reason?: string;
  netCost?: ResourceCost;
  tradeInValue?: ResourceCost;
  tradeInRate?: number;
} {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const quote = getTrainLocoUpgradeQuote(state, trainId, targetLoco);
  if (!quote.ok) return { ok: false, reason: quote.reason };

  const resGuard = checkChapter1ReserveForOptionalSpend(state, quote.netCost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, quote.netCost);
  if (!afford.ok) return afford;

  spendCost(state, quote.netCost);
  if (
    quote.netRefund.cash > 0 ||
    quote.netRefund.iron > 0 ||
    quote.netRefund.timber > 0 ||
    (quote.netRefund.coal ?? 0) > 0
  ) {
    refundMaterialsToRailworks(state, quote.netRefund);
  }

  const oldName = train.name;
  const newSpec = LOCO_SPECS[targetLoco];
  const defaultPrefixMatch = train.name.match(/^(No\.\s*\d+\s+)/);
  if (defaultPrefixMatch) {
    train.name = `${defaultPrefixMatch[1]}${newSpec.label}`;
  }
  train.locoType = targetLoco;
  train.boilerLevel = 1;
  train.tenderLevel = 1;
  train.brakeLevel = 1;
  train.maxSpeed = newSpec.baseMaxSpeed;
  train.maxCoal = newSpec.baseCoal;
  train.coal = newSpec.baseCoal;
  train.maxWater = newSpec.baseWater;
  train.water = newSpec.baseWater;
  train.condition = 100;
  train.trail = [];
  if (train.status === 'stalled_coal' || train.status === 'stalled_water') {
    train.status = train.lineId ? 'running' : 'idle';
  }

  state.events.push({
    id: state.nextId++,
    type: 'cash',
    trainId: train.id,
    text: `Upgraded ${oldName} → ${newSpec.label} (Trade-in ${Math.round(quote.tradeInRate * 100)}%)`,
    amount: quote.netCost.cash > 0 ? -quote.netCost.cash : undefined,
    time: state.time,
  });
  if (state.events.length > 40) {
    state.events.splice(0, state.events.length - 40);
  }
  return {
    ok: true,
    netCost: quote.netCost,
    tradeInValue: quote.tradeInValue,
    tradeInRate: quote.tradeInRate,
  };
}

export function upgradeTrain(
  state: GameState,
  trainId: string,
  kind: 'boiler' | 'tender' | 'brakes'
): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const level =
    kind === 'boiler'
      ? train.boilerLevel
      : kind === 'tender'
        ? train.tenderLevel
        : (train.brakeLevel ?? 1);
  if (kind === 'boiler' && level === 2 && getHighestTownLevel(state) < 3) {
    return { ok: false, reason: 'Superheater Boiler Lv 3 requires Town Lv 3 (Steel City)' };
  }
  const cost = getTrainUpgradeCost(kind, level);
  if (!cost) return { ok: false, reason: 'Already upgraded' };
  const resGuard = checkChapter1ReserveForOptionalSpend(state, cost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;

  spendCost(state, cost);
  const spec = LOCO_SPECS[train.locoType];
  if (kind === 'boiler') {
    if (train.boilerLevel === 1) {
      train.boilerLevel = 2;
      train.maxSpeed = spec.baseMaxSpeed * 1.22;
    } else {
      train.boilerLevel = 3;
      train.maxSpeed = spec.baseMaxSpeed * 1.38;
    }
  } else if (kind === 'tender') {
    train.tenderLevel = 2;
    train.maxCoal = Math.round(spec.baseCoal * 1.5);
    train.maxWater = Math.round(spec.baseWater * 1.5);
    train.coal = Math.min(train.maxCoal, train.coal + 15);
    train.water = Math.min(train.maxWater, train.water + 25);
  } else {
    train.brakeLevel = 2;
  }
  return { ok: true };
}

function refundMaterialsToRailworks(state: GameState, refund: ResourceCost): void {
  state.cash += refund.cash;
  const rw = state.buildings[state.railworksId];
  if (!rw) return;
  rw.storage.iron = Math.min(rw.capacity * 2, (rw.storage.iron ?? 0) + refund.iron);
  rw.storage.timber = Math.min(rw.capacity * 2, (rw.storage.timber ?? 0) + refund.timber);
  if (refund.coal) rw.storage.coal = Math.min(rw.capacity * 2, (rw.storage.coal ?? 0) + refund.coal);
  if (refund.ingots) rw.storage.ingots = Math.min(rw.capacity * 2, (rw.storage.ingots ?? 0) + refund.ingots);
  if (refund.plates) rw.storage.plates = Math.min(rw.capacity * 2, (rw.storage.plates ?? 0) + refund.plates);
  if (refund.parts) rw.storage.parts = Math.min(rw.capacity * 2, (rw.storage.parts ?? 0) + refund.parts);
}

export function addWagonToTrain(
  state: GameState,
  trainId: string,
  wagonType: WagonType
): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (train.wagons.length >= 5) {
    return { ok: false, reason: 'Maximum 5 wagons per trainset' };
  }
  if (!train.parkedInYard && train.wagons.length >= 2 && countConnectedRailHexes(state, train.lastHexKey, 6, new Set([STARTER_WORKSHOP_HEX])) < 2) {
    return {
      ok: false,
      reason: 'Extend track beyond the station before coupling 3+ wagons (1-hex siding fits up to 2 wagons).',
    };
  }
  const wUnlock = isWagonUnlocked(state, wagonType);
  if (!wUnlock.ok) return wUnlock;
  const spec = WAGON_SPECS[wagonType];
  const resGuard = checkChapter1ReserveForOptionalSpend(state, spec.cost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, spec.cost);
  if (!afford.ok) return afford;

  spendCost(state, spec.cost);
  train.wagons.push({
    type: wagonType,
    cargo: null,
    amount: 0,
    capacity: spec.capacity,
  });
  return { ok: true };
}

export function removeWagonFromTrain(
  state: GameState,
  trainId: string,
  wagonIndex: number
): { ok: boolean; refund?: ResourceCost; returnedCargo?: CargoType | null; returnedAmount?: number; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (wagonIndex < 0 || wagonIndex >= train.wagons.length) {
    return { ok: false, reason: 'Wagon not found' };
  }
  const [removed] = train.wagons.splice(wagonIndex, 1);
  let returnedCargo: CargoType | null = null;
  let returnedAmount = 0;
  if (removed.cargo && removed.amount > 0.01) {
    const rw = state.buildings[state.railworksId];
    if (rw) {
      rw.storage[removed.cargo] = Math.min(rw.capacity * 2, (rw.storage[removed.cargo] ?? 0) + removed.amount);
    }
    returnedCargo = removed.cargo;
    returnedAmount = Math.round(removed.amount);
  }
  const wc = WAGON_SPECS[removed.type].cost;
  const refund: ResourceCost = {
    cash: Math.floor(wc.cash * 0.5),
    iron: Math.floor(wc.iron * 0.5),
    timber: Math.floor(wc.timber * 0.5),
    coal: Math.floor((wc.coal ?? 0) * 0.5),
  };
  refundMaterialsToRailworks(state, refund);
  return { ok: true, refund, returnedCargo, returnedAmount };
}

export function replaceTrainWagon(
  state: GameState,
  trainId: string,
  wagonIndex: number,
  newType: WagonType
): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (wagonIndex < 0 || wagonIndex >= train.wagons.length) {
    return { ok: false, reason: 'Wagon not found' };
  }
  const oldWagon = train.wagons[wagonIndex];
  if (oldWagon.type === newType) return { ok: true };

  const wUnlock = isWagonUnlocked(state, newType);
  if (!wUnlock.ok) return wUnlock;
  const newSpec = WAGON_SPECS[newType];

  const oldCost = WAGON_SPECS[oldWagon.type].cost;
  const nc = newSpec.cost;
  const isUnlaunched = Boolean(
    train.parkedInYard ||
      !train.lineId ||
      (state.lines[train.lineId]?.stops.length ?? 0) < 2 ||
      train.wagons.every((w) => w.amount < 0.5)
  );
  const tradeRate = isUnlaunched ? 1.0 : 0.5;
  const creditCash = Math.floor(oldCost.cash * tradeRate);
  const creditIron = Math.floor(oldCost.iron * tradeRate);
  const creditTimber = Math.floor(oldCost.timber * tradeRate);
  const creditCoal = Math.floor((oldCost.coal ?? 0) * tradeRate);
  const netCost: ResourceCost = {
    cash: Math.max(0, nc.cash - creditCash),
    iron: Math.max(0, nc.iron - creditIron),
    timber: Math.max(0, nc.timber - creditTimber),
    coal: Math.max(0, (nc.coal ?? 0) - creditCoal),
  };

  const afford = canAffordCost(state, netCost);
  if (!afford.ok) return afford;
  spendCost(state, netCost);

  if (isUnlaunched) {
    const surplus: ResourceCost = {
      cash: Math.max(0, creditCash - nc.cash),
      iron: Math.max(0, creditIron - nc.iron),
      timber: Math.max(0, creditTimber - nc.timber),
      coal: Math.max(0, creditCoal - (nc.coal ?? 0)),
    };
    if (surplus.cash > 0) state.cash += surplus.cash;
    if (surplus.iron > 0 || surplus.timber > 0 || (surplus.coal ?? 0) > 0) {
      refundMaterialsToRailworks(state, { ...surplus, cash: 0 });
    }
  }

  train.wagons[wagonIndex] = {
    type: newType,
    cargo: null,
    amount: 0,
    capacity: newSpec.capacity,
  };
  return { ok: true };
}

export function getTrainDecommissionRefund(train: TrainState, state?: GameState): ResourceCost {
  if (state) {
    const tradeIn = getLocoTradeInValue(state, train).value;
    let wCash = 0;
    let wIron = 0;
    let wTimber = 0;
    let wCoal = 0;
    for (const w of train.wagons) {
      const wc = WAGON_SPECS[w.type].cost;
      wCash += Math.floor(wc.cash * 0.6);
      wIron += Math.floor(wc.iron * 0.6);
      wTimber += Math.floor(wc.timber * 0.6);
      wCoal += Math.floor((wc.coal ?? 0) * 0.6);
    }
    return {
      cash: tradeIn.cash + wCash,
      iron: tradeIn.iron + wIron,
      timber: tradeIn.timber + wTimber,
      coal: (tradeIn.coal ?? 0) + wCoal,
    };
  }
  const total = computeTrainComposeCost(
    train.locoType,
    train.wagons.map((w) => w.type)
  );
  return {
    cash: Math.floor(total.cash * 0.6),
    iron: Math.floor(total.iron * 0.6),
    timber: Math.floor(total.timber * 0.6),
    coal: Math.floor((total.coal ?? 0) * 0.6),
  };
}

export function decommissionTrain(
  state: GameState,
  trainId: string
): { ok: boolean; refund?: ResourceCost; name?: string; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const name = train.name;
  const refund = getTrainDecommissionRefund(train, state);
  refundMaterialsToRailworks(state, refund);
  delete state.trains[trainId];
  state.events.push({
    id: state.nextId++,
    type: 'cash',
    text: `Decommissioned ${name} (+$${refund.cash} salvage)`,
    amount: refund.cash,
    time: state.time,
  });
  if (state.events.length > 40) {
    state.events.splice(0, state.events.length - 40);
  }
  return { ok: true, refund, name };
}

export const LOCO_COAL_RESERVE = 12;

export const PLATES_STORAGE_CAPS = [30, 60, 120, 240] as const;
export const PARTS_STORAGE_CAPS = [24, 50, 100, 200] as const;

export function getPlatesStorageCap(state: GameState): number {
  const idx = Math.max(0, Math.min(PLATES_STORAGE_CAPS.length - 1, (state.platesStorageLevel ?? 1) - 1));
  return PLATES_STORAGE_CAPS[idx];
}

export function getPartsStorageCap(state: GameState): number {
  const idx = Math.max(0, Math.min(PARTS_STORAGE_CAPS.length - 1, (state.partsStorageLevel ?? 1) - 1));
  return PARTS_STORAGE_CAPS[idx];
}

export function getStockStorageUpgradeCost(_kind: 'plates' | 'parts', currentLevel: number): ResourceCost | null {
  if (currentLevel >= 4) return null;
  if (currentLevel <= 1) return { cash: 120, iron: 2, timber: 4 };
  if (currentLevel === 2) return { cash: 260, iron: 4, timber: 8, plates: 4 };
  return { cash: 520, iron: 6, timber: 12, plates: 8, parts: 4 };
}

export function upgradeStockStorage(
  state: GameState,
  kind: 'plates' | 'parts'
): { ok: boolean; newLevel?: number; newCap?: number; reason?: string } {
  const curLv = kind === 'plates' ? (state.platesStorageLevel ?? 1) : (state.partsStorageLevel ?? 1);
  const cost = getStockStorageUpgradeCost(kind, curLv);
  if (!cost) return { ok: false, reason: 'Maximum storage capacity reached (Lv 4)' };
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;
  spendCost(state, cost);
  const nextLv = curLv + 1;
  if (kind === 'plates') {
    state.platesStorageLevel = nextLv;
  } else {
    state.partsStorageLevel = nextLv;
  }
  const newCap = kind === 'plates' ? getPlatesStorageCap(state) : getPartsStorageCap(state);
  return { ok: true, newLevel: nextLv, newCap };
}

export interface WorkshopDiagnosis {
  recipeText: string;
  status: 'producing' | 'output_full' | 'missing_inputs' | 'disconnected';
  summary: string;
  missing: Array<{ cargo: 'coal' | 'iron' | 'ingots' | 'plates'; need: number; have: number }>;
  inIndustrialPool: boolean;
  hasStationOrHub: boolean;
}

export function diagnoseWorkshopProduction(state: GameState, bld: Building): WorkshopDiagnosis {
  const inIndustrialPool = getIndustrialPoolBuildings(state).some((b) => b.id === bld.id);
  const direct = getAdjacentBuildings(state, bld.hexKey);
  const sources = [bld, ...getWorkshopSupplySources(state, bld.hexKey)];
  const hasStationOrHub =
    inIndustrialPool ||
    direct.some((b) => b.type === 'train_stop' || b.type === 'railworks' || b.id === state.railworksId);

  const countAvailable = (cargo: 'coal' | 'iron' | 'ingots' | 'plates'): number => {
    let total = 0;
    for (const src of sources) {
      let amt = src.storage[cargo] ?? 0;
      if (cargo === 'coal' && src.id === state.railworksId) {
        amt = Math.max(0, amt - LOCO_COAL_RESERVE);
      }
      total += amt;
    }
    return total;
  };

  let recipeText = '';
  let outCargo: 'ingots' | 'plates' | 'parts' = 'ingots';
  let reqs: Array<{ cargo: 'coal' | 'iron' | 'ingots' | 'plates'; need: number; label: string }> = [];

  if (bld.type === 'smelter') {
    recipeText = '2 Iron + 1 Coal → 1 Steel Ingot';
    outCargo = 'ingots';
    reqs = [
      { cargo: 'iron', need: 2, label: 'Iron' },
      { cargo: 'coal', need: 1, label: 'Coal' },
    ];
  } else if (bld.type === 'rolling_mill') {
    recipeText = '2 Steel Ingots + 1 Coal → 2 Steel Plates';
    outCargo = 'plates';
    reqs = [
      { cargo: 'ingots', need: 2, label: 'Ingots' },
      { cargo: 'coal', need: 1, label: 'Coal' },
    ];
  } else {
    recipeText = '2 Steel Plates + 1 Steel Ingot → 2 Machined Parts';
    outCargo = 'parts';
    reqs = [
      { cargo: 'plates', need: 2, label: 'Plates' },
      { cargo: 'ingots', need: 1, label: 'Ingots' },
    ];
  }

  const missing: WorkshopDiagnosis['missing'] = [];
  for (const r of reqs) {
    const have = countAvailable(r.cargo);
    if (have < r.need) {
      missing.push({ cargo: r.cargo, need: r.need, have });
    }
  }

  const outputFull = (bld.storage[outCargo] ?? 0) >= Math.max(1, bld.capacity - 0.5);

  if (outputFull) {
    return {
      recipeText,
      status: 'output_full',
      summary: inIndustrialPool
        ? `Output buffer full (${Math.floor(bld.storage[outCargo])}/${bld.capacity}).`
        : 'Output full — haul finished goods to Millbrook by Train.',
      missing,
      inIndustrialPool,
      hasStationOrHub,
    };
  }

  const net = getNetworkStock(state);
  const platesCap = getPlatesStorageCap(state);
  const partsCap = getPartsStorageCap(state);

  if (bld.type === 'rolling_mill' && net.plates >= platesCap) {
    return {
      recipeText,
      status: 'output_full',
      summary: `Plates storage full (${Math.floor(net.plates)}/${platesCap}) — expand storage or sell surplus.`,
      missing: [],
      inIndustrialPool,
      hasStationOrHub,
    };
  }
  if (bld.type === 'machine_works' && net.parts >= partsCap) {
    return {
      recipeText,
      status: 'output_full',
      summary: `Parts storage full (${Math.floor(net.parts)}/${partsCap}) — expand storage or sell surplus.`,
      missing: [],
      inIndustrialPool,
      hasStationOrHub,
    };
  }

  if (inIndustrialPool) {
    if (bld.type === 'smelter') {
      if (net.ingots >= 80 && net.plates >= Math.max(140, platesCap)) {
        return {
          recipeText,
          status: 'output_full',
          summary: 'Surplus Ingots & Plates stocked.',
          missing: [],
          inIndustrialPool,
          hasStationOrHub,
        };
      }
      const ironReserve = net.ingots >= 6 ? 24 : net.plates >= 10 ? 16 : 0;
      if (ironReserve > 0 && net.iron <= ironReserve + 0.25) {
        return {
          recipeText,
          status: 'output_full',
          summary: `Balanced (preserving ${Math.floor(net.iron)}/${ironReserve} Iron reserve).`,
          missing: [],
          inIndustrialPool,
          hasStationOrHub,
        };
      }
    } else if (bld.type === 'rolling_mill') {
      const ingotReserve = net.plates >= 10 ? (net.plates >= 20 ? 24 : 16) : 0;
      if (ingotReserve > 0 && net.ingots <= ingotReserve) {
        return {
          recipeText,
          status: 'output_full',
          summary: `Balanced (preserving ${Math.floor(net.ingots)}/${ingotReserve} Ingot reserve).`,
          missing: [],
          inIndustrialPool,
          hasStationOrHub,
        };
      }
    } else if (bld.type === 'machine_works') {
      const worksIngotReserve = net.parts >= 8 ? 20 : 0;
      const worksPlateReserve = net.parts >= 8 ? 16 : 0;
      if (
        (worksIngotReserve > 0 && net.ingots <= worksIngotReserve) ||
        (worksPlateReserve > 0 && net.plates <= worksPlateReserve)
      ) {
        return {
          recipeText,
          status: 'output_full',
          summary: 'Balanced (preserving Ingots/Plates reserve).',
          missing: [],
          inIndustrialPool,
          hasStationOrHub,
        };
      }
    }
  }

  if (missing.length > 0) {
    const missText = missing.map((m) => `need ${m.need} ${m.cargo} (have ${Math.floor(m.have)})`).join(', ');
    if (!hasStationOrHub) {
      return {
        recipeText,
        status: 'disconnected',
        summary: `Not beside a connected Station or Millbrook (${missText}).`,
        missing,
        inIndustrialPool,
        hasStationOrHub,
      };
    }
    return {
      recipeText,
      status: 'missing_inputs',
      summary: `Waiting for inputs: ${missText}.`,
      missing,
      inIndustrialPool,
      hasStationOrHub,
    };
  }

  return {
    recipeText,
    status: 'producing',
    summary: inIndustrialPool
      ? 'Producing continuously & shared with Millbrook stockpile.'
      : 'Producing! Connect a Train Line to haul output to Millbrook.',
    missing,
    inIndustrialPool,
    hasStationOrHub,
  };
}

export function tickBuildingsProduction(state: GameState, dt: number): void {
  for (const bld of Object.values(state.buildings)) {
    const tile = state.tiles[bld.hexKey];
    if (!tile) continue;
    const rateMult = 1 + 0.65 * (bld.level - 1);
    const workshopRateMult = 1 + 0.75 * (bld.level - 1);

    if (bld.type === 'coal_mine') {
      const rate = 2.4 * tile.resourceRichness * rateMult;
      bld.storage.coal = Math.min(bld.capacity, bld.storage.coal + rate * dt);
    } else if (bld.type === 'iron_mine') {
      const rate = 1.9 * tile.resourceRichness * rateMult;
      bld.storage.iron = Math.min(bld.capacity, bld.storage.iron + rate * dt);
    } else if (bld.type === 'lumber_camp') {
      const rate = 2.2 * tile.resourceRichness * rateMult;
      bld.storage.timber = Math.min(bld.capacity, bld.storage.timber + rate * dt);
    } else if (bld.type === 'water_pump') {
      const rate = 4.5 * rateMult;
      bld.storage.water = Math.min(bld.capacity, bld.storage.water + rate * dt);
      // Automatically pump water into any adjacent Water Tower
      for (const adj of getAdjacentBuildings(state, bld.hexKey)) {
        if (adj.type === 'water_tower' && adj.storage.water < adj.capacity && bld.storage.water > 1) {
          const xfer = Math.min(rate * dt, bld.storage.water, adj.capacity - adj.storage.water);
          bld.storage.water -= xfer;
          adj.storage.water += xfer;
        }
      }
    } else if (bld.type === 'railworks' || bld.id === state.railworksId) {
      // Riverfront starter hub naturally refills its water reservoir, passengers, and avoids permanent resource soft-locks
      bld.storage.water = Math.min(bld.capacity, bld.storage.water + 4.0 * dt);
      if (bld.storage.timber < 6) {
        bld.storage.timber = Math.min(6, bld.storage.timber + 0.35 * dt);
      }
      if (bld.storage.iron < 6) {
        bld.storage.iron = Math.min(6, bld.storage.iron + 0.25 * dt);
      }
      if (bld.type === 'town') {
        const paxCap = 30 * bld.level;
        bld.storage.passengers = Math.min(paxCap, (bld.storage.passengers ?? 0) + 1.1 * bld.level * dt);
        evaluateTownIndustrialization(state, bld);
      }
    } else if (bld.type === 'water_tower') {
      // Water towers built right next to river slowly refill naturally
      if (isAdjacentToWater(state, bld.hexKey)) {
        bld.storage.water = Math.min(bld.capacity, bld.storage.water + 1.8 * dt);
      }
    } else if (bld.type === 'smelter') {
      const adj = getWorkshopSupplySources(state, bld.hexKey);
      const netStockSmelter = getNetworkStock(state);
      const inHubPoolSmelter = getIndustrialPoolBuildings(state).some((b) => b.id === bld.id);
      const smelterSurplusFull =
        inHubPoolSmelter && netStockSmelter.ingots >= 80 && netStockSmelter.plates >= Math.max(140, getPlatesStorageCap(state));
      const ironReserve = !inHubPoolSmelter ? 0 : netStockSmelter.ingots >= 6 ? 24 : netStockSmelter.plates >= 10 ? 16 : 0;
      const holdIron = ironReserve > 0 && netStockSmelter.iron <= ironReserve + 0.25;
      // Pull iron & coal from adjacent or station-shared Railworks, Towns, Storage Yards, Stops, or Mines
      for (const adjBld of adj) {
        if (
          !smelterSurplusFull &&
          !holdIron &&
          (adjBld.type === 'railworks' ||
            adjBld.id === state.railworksId ||
            adjBld.type === 'town' ||
            adjBld.type === 'storage_yard' ||
            adjBld.type === 'train_stop' ||
            adjBld.type === 'iron_mine')
        ) {
          if (bld.storage.iron < 24 && adjBld.storage.iron > 0.5) {
            const xfer = Math.min(7.5 * workshopRateMult * dt, 24 - bld.storage.iron, adjBld.storage.iron);
            adjBld.storage.iron -= xfer;
            bld.storage.iron += xfer;
          }
        }
        if (
          !smelterSurplusFull &&
          (adjBld.type === 'railworks' ||
            adjBld.id === state.railworksId ||
            adjBld.type === 'town' ||
            adjBld.type === 'storage_yard' ||
            adjBld.type === 'train_stop' ||
            adjBld.type === 'coal_mine' ||
            adjBld.type === 'rolling_mill')
        ) {
          const reserve =
            adjBld.id === state.railworksId
              ? LOCO_COAL_RESERVE
              : adjBld.type === 'rolling_mill'
                ? 6
                : 0;
          const coalAvail = Math.max(0, adjBld.storage.coal - reserve);
          if (bld.storage.coal < 20 && coalAvail > 0.5) {
            const xfer = Math.min(7.5 * workshopRateMult * dt, 20 - bld.storage.coal, coalAvail);
            adjBld.storage.coal -= xfer;
            bld.storage.coal += xfer;
          }
        }
      }

      // Smelt 2 Iron + 1 Coal -> 1 Steel Ingot (preserving Iron reserve for builds/tracks once industrial chain is primed)
      const maxBatch = 2.0 * workshopRateMult * dt;
      const maxSmeltFromReserve =
        ironReserve > 0 ? Math.max(0, (netStockSmelter.iron - (ironReserve + 0.25)) / 2) : Infinity;
      const smeltQty = smelterSurplusFull
        ? 0
        : Math.min(
            maxBatch,
            maxSmeltFromReserve,
            bld.storage.iron / 2,
            bld.storage.coal,
            Math.max(0, bld.capacity - bld.storage.ingots)
          );
      if (smeltQty > 0.001) {
        bld.storage.iron -= smeltQty * 2;
        bld.storage.coal -= smeltQty;
        bld.storage.ingots += smeltQty;
        state.stats.ingotsProduced += smeltQty;
      }

      // Push finished ingots into adjacent Storage Yards or Rolling Mills (keep reserve for hub if Rolling Mill is well-stocked)
      if (bld.storage.ingots > 0.5) {
        const directAdj = getAdjacentBuildings(state, bld.hexKey);
        const holdIngotsFromMill = inHubPoolSmelter && netStockSmelter.plates >= 10 && netStockSmelter.ingots <= 24;
        for (const adjBld of directAdj) {
          const isTarget =
            adjBld.type === 'storage_yard' ||
            (adjBld.type === 'rolling_mill' && !holdIngotsFromMill);
          if (isTarget && adjBld.storage.ingots < adjBld.capacity) {
            const xfer = Math.min(6 * workshopRateMult * dt, bld.storage.ingots, adjBld.capacity - adjBld.storage.ingots);
            bld.storage.ingots -= xfer;
            adjBld.storage.ingots += xfer;
          }
        }
      }
    } else if (bld.type === 'rolling_mill') {
      const adj = getWorkshopSupplySources(state, bld.hexKey);
      const netStockMill = getNetworkStock(state);
      const inHubPoolMill = getIndustrialPoolBuildings(state).some((b) => b.id === bld.id);
      const platesCap = getPlatesStorageCap(state);
      const millSurplusFull = netStockMill.plates >= platesCap;
      const ingotReserve = inHubPoolMill && netStockMill.plates >= 10 ? (netStockMill.plates >= 20 ? 24 : 16) : 0;
      const keepIngotsReserve = ingotReserve > 0 && netStockMill.ingots <= ingotReserve;
      for (const adjBld of adj) {
        if (
          !millSurplusFull &&
          !keepIngotsReserve &&
          (adjBld.type === 'smelter' ||
            adjBld.type === 'railworks' ||
            adjBld.id === state.railworksId ||
            adjBld.type === 'town' ||
            adjBld.type === 'storage_yard' ||
            adjBld.type === 'train_stop')
        ) {
          if (bld.storage.ingots < 10 && adjBld.storage.ingots > 0.2) {
            const xfer = Math.min(7.5 * workshopRateMult * dt, 10 - bld.storage.ingots, adjBld.storage.ingots);
            adjBld.storage.ingots -= xfer;
            bld.storage.ingots += xfer;
          }
        }
        if (
          !millSurplusFull &&
          (adjBld.type === 'railworks' ||
            adjBld.id === state.railworksId ||
            adjBld.type === 'town' ||
            adjBld.type === 'storage_yard' ||
            adjBld.type === 'train_stop' ||
            adjBld.type === 'coal_mine')
        ) {
          const coalAvail =
            adjBld.id === state.railworksId
              ? Math.max(0, adjBld.storage.coal - LOCO_COAL_RESERVE)
              : adjBld.storage.coal;
          if (bld.storage.coal < 10 && coalAvail > 0.2) {
            const xfer = Math.min(7.5 * workshopRateMult * dt, 10 - bld.storage.coal, coalAvail);
            adjBld.storage.coal -= xfer;
            bld.storage.coal += xfer;
          }
        }
      }

      // Roll 2 Steel Ingots + 1 Coal -> 2 Steel Plates (up to upgradable Plates storage cap, preserving Ingots reserve)
      const maxBatch = 1.3 * workshopRateMult * dt;
      const maxRollFromReserve = ingotReserve > 0 ? Math.max(0, (netStockMill.ingots - ingotReserve) / 2) : Infinity;
      const maxRollFromCap = Math.max(0, (platesCap - netStockMill.plates) / 2);
      const rollQty = millSurplusFull
        ? 0
        : Math.min(
            maxBatch,
            maxRollFromReserve,
            maxRollFromCap,
            bld.storage.ingots / 2,
            bld.storage.coal,
            Math.max(0, (bld.capacity - bld.storage.plates) / 2)
          );
      if (rollQty > 0.001) {
        bld.storage.ingots -= rollQty * 2;
        bld.storage.coal -= rollQty;
        bld.storage.plates += rollQty * 2;
        state.stats.platesProduced = (state.stats.platesProduced ?? 0) + rollQty * 2;
      }

      // Forward plates into directly adjacent Machine Works (if below Parts cap), Storage Yards, or Railworks
      if (bld.storage.plates > 0.5) {
        const directAdj = getAdjacentBuildings(state, bld.hexKey);
        const holdPlatesFromWorks = netStockMill.parts >= getPartsStorageCap(state);
        for (const adjBld of directAdj) {
          const isTarget =
            adjBld.type === 'storage_yard' ||
            adjBld.id === state.railworksId ||
            (adjBld.type === 'machine_works' && !holdPlatesFromWorks);
          if (isTarget && adjBld.storage.plates < adjBld.capacity) {
            const xfer = Math.min(6 * workshopRateMult * dt, bld.storage.plates, adjBld.capacity - adjBld.storage.plates);
            bld.storage.plates -= xfer;
            adjBld.storage.plates += xfer;
          }
        }
      }
    } else if (bld.type === 'machine_works') {
      const adj = getWorkshopSupplySources(state, bld.hexKey);
      const netStockWorks = getNetworkStock(state);
      const inHubPoolWorks = getIndustrialPoolBuildings(state).some((b) => b.id === bld.id);
      const partsCap = getPartsStorageCap(state);
      const worksSurplusFull = netStockWorks.parts >= partsCap;
      const worksPlateReserve = inHubPoolWorks && netStockWorks.parts >= 8 ? 16 : 0;
      const worksIngotReserve = inHubPoolWorks && netStockWorks.parts >= 8 ? 20 : 0;
      const keepPlatesReserve = worksPlateReserve > 0 && netStockWorks.plates <= worksPlateReserve;
      const keepWorksIngotsReserve = worksIngotReserve > 0 && netStockWorks.ingots <= worksIngotReserve;
      for (const adjBld of adj) {
        if (
          !worksSurplusFull &&
          !keepPlatesReserve &&
          (adjBld.type === 'rolling_mill' ||
            adjBld.type === 'railworks' ||
            adjBld.id === state.railworksId ||
            adjBld.type === 'town' ||
            adjBld.type === 'storage_yard' ||
            adjBld.type === 'train_stop')
        ) {
          if (bld.storage.plates < 10 && adjBld.storage.plates > 0.2) {
            const xfer = Math.min(7.5 * workshopRateMult * dt, 10 - bld.storage.plates, adjBld.storage.plates);
            adjBld.storage.plates -= xfer;
            bld.storage.plates += xfer;
          }
        }
        if (
          !worksSurplusFull &&
          !keepWorksIngotsReserve &&
          (adjBld.type === 'smelter' ||
            adjBld.type === 'railworks' ||
            adjBld.id === state.railworksId ||
            adjBld.type === 'town' ||
            adjBld.type === 'storage_yard' ||
            adjBld.type === 'train_stop')
        ) {
          if (bld.storage.ingots < 8 && adjBld.storage.ingots > 0.2) {
            const xfer = Math.min(7.5 * workshopRateMult * dt, 8 - bld.storage.ingots, adjBld.storage.ingots);
            adjBld.storage.ingots -= xfer;
            bld.storage.ingots += xfer;
          }
        }
      }

      // Machine 2 Steel Plates + 1 Steel Ingot -> 2 Machined Parts (up to upgradable Parts cap, preserving Ingots & Plates reserves)
      const maxBatch = 1.2 * workshopRateMult * dt;
      const maxMachIngots = worksIngotReserve > 0 ? Math.max(0, netStockWorks.ingots - worksIngotReserve) : Infinity;
      const maxMachPlates = worksPlateReserve > 0 ? Math.max(0, (netStockWorks.plates - worksPlateReserve) / 2) : Infinity;
      const maxMachFromCap = Math.max(0, (partsCap - netStockWorks.parts) / 2);
      const machQty = worksSurplusFull
        ? 0
        : Math.min(
            maxBatch,
            maxMachIngots,
            maxMachPlates,
            maxMachFromCap,
            bld.storage.plates / 2,
            bld.storage.ingots,
            Math.max(0, (bld.capacity - bld.storage.parts) / 2)
          );
      if (machQty > 0.001) {
        bld.storage.plates -= machQty * 2;
        bld.storage.ingots -= machQty;
        bld.storage.parts += machQty * 2;
        state.stats.partsProduced = (state.stats.partsProduced ?? 0) + machQty * 2;
      }

      if (bld.storage.parts > 0.5) {
        const directAdj = getAdjacentBuildings(state, bld.hexKey);
        for (const adjBld of directAdj) {
          if (
            (adjBld.type === 'storage_yard' || adjBld.id === state.railworksId) &&
            adjBld.storage.parts < adjBld.capacity
          ) {
            const xfer = Math.min(6 * workshopRateMult * dt, bld.storage.parts, adjBld.capacity - adjBld.storage.parts);
            bld.storage.parts -= xfer;
            adjBld.storage.parts += xfer;
          }
        }
      }
    } else if (bld.type === 'storage_yard') {
      const rw = state.buildings[state.railworksId];
      if (rw && getAdjacentBuildings(state, bld.hexKey).some((a) => a.id === rw.id)) {
        for (const cargo of ['iron', 'timber', 'coal', 'ingots', 'plates', 'parts'] as const) {
          if (bld.storage[cargo] > 1 && rw.storage[cargo] < rw.capacity) {
            const space = Math.max(
              0,
              rw.capacity -
                (rw.storage.coal +
                  rw.storage.iron +
                  rw.storage.timber +
                  rw.storage.ingots +
                  rw.storage.plates +
                  rw.storage.parts)
            );
            const xfer = Math.min(4 * rateMult * dt, bld.storage[cargo], space, rw.capacity - rw.storage[cargo]);
            if (xfer > 0.01) {
              bld.storage[cargo] -= xfer;
              rw.storage[cargo] += xfer;
            }
          }
        }
      }
    } else if (bld.type === 'cattle_ranch') {
      const rate = 1.1 * (1 + (bld.level - 1) * 0.45) * rateMult;
      bld.storage.livestock = Math.min(bld.capacity, (bld.storage.livestock ?? 0) + rate * dt);
    } else if (bld.type === 'ski_resort') {
      const paxCap = bld.capacity;
      bld.storage.passengers = Math.min(paxCap, (bld.storage.passengers ?? 0) + 1.2 * bld.level * dt);
    } else if (bld.type === 'town') {
      const paxCap = 30 * bld.level;
      bld.storage.passengers = Math.min(paxCap, (bld.storage.passengers ?? 0) + 1.1 * bld.level * dt);
      evaluateTownIndustrialization(state, bld);
    }
  }
}

export function tickVillageSpawning(state: GameState): Building | null {
  if (!state.pendingVillages || state.pendingVillages.length === 0) return null;
  const hasSmelter = Object.values(state.buildings).some((b) => b.type === 'smelter');
  const ready =
    state.time >= state.nextVillageSpawnTime ||
    (state.time >= 35 && (hasSmelter || state.stats.totalDeliveredAll >= 80));
  if (!ready) return null;

  const pv = state.pendingVillages.shift()!;
  let bestTile = null as (typeof state.tiles)[string] | null;
  let bestDist = Infinity;

  const findCandidate = (matchPreferred: boolean) => {
    for (const tile of Object.values(state.tiles)) {
      if (tile.elevation === 0 || tile.buildingId || tile.rails.length > 0) continue;
      if (hexDistance(0, 0, tile.q, tile.r) < 5) continue;
      if (matchPreferred && tile.elevation !== pv.preferredElev) continue;
      if (getAdjacentBuildings(state, tile.key).some((b) => b.type === 'town')) continue;
      const d = hexDistance(pv.targetQ, pv.targetR, tile.q, tile.r);
      if (d < bestDist) {
        bestDist = d;
        bestTile = tile;
      }
    }
  };

  findCandidate(true);
  if (!bestTile) {
    bestDist = Infinity;
    findCandidate(false);
  }
  if (!bestTile) return null;

  bestTile.resource = 'none';
  const id = `bld_${state.nextId++}`;
  const village: Building = {
    id,
    type: 'town',
    hexKey: bestTile.key,
    name: pv.name,
    level: 1,
    storage: emptyStorage(),
    capacity: 500,
    totalDelivered: 0,
  };
  state.buildings[id] = village;
  bestTile.buildingId = id;
  state.nextVillageSpawnTime = state.time + 120;
  state.events.push({
    id: state.nextId++,
    type: 'village',
    hexKey: bestTile.key,
    text: `New village founded: ${pv.name}`,
    time: state.time,
  });
  if (state.events.length > 40) {
    state.events.splice(0, state.events.length - 40);
  }
  return village;
}

export function getCargoCashValue(cargo: CargoType, townElevation: number, demandMultiplier = 1): number {
  const base: Record<CargoType, number> = {
    coal: 5,
    timber: 6,
    iron: 8,
    water: 4,
    ingots: 24,
    plates: 38,
    parts: 56,
    passengers: 14,
    livestock: 16,
  };
  const elevBonus = townElevation >= 3 ? 1.65 : townElevation === 2 ? 1.3 : 1.0;
  return base[cargo] * elevBonus * demandMultiplier;
}

export const EMERGENCY_SUPPLY_COST = 40;
export const EMERGENCY_SUPPLY_AMOUNT = 10;

export function buyEmergencyMaterials(state: GameState): { ok: boolean; reason?: string } {
  if (state.cash < EMERGENCY_SUPPLY_COST) {
    return { ok: false, reason: `Need $${EMERGENCY_SUPPLY_COST} to order supply wagon` };
  }
  const rw = state.buildings[state.railworksId];
  if (!rw) return { ok: false, reason: 'Missing Central Railworks' };
  state.cash -= EMERGENCY_SUPPLY_COST;
  rw.storage.iron = Math.min(rw.capacity, rw.storage.iron + EMERGENCY_SUPPLY_AMOUNT);
  rw.storage.timber = Math.min(rw.capacity, rw.storage.timber + EMERGENCY_SUPPLY_AMOUNT);
  return { ok: true };
}

/**
 * Finds an empty flat track hex adjacent to `targetHexKey` suitable for a Train Stop.
 * Prefers a hex already connected to `connectedHexes` when provided.
 */
export function findAdjacentTrackForStop(
  state: GameState,
  targetHexKey: string,
  connectedHexes?: Set<string>
): string | null {
  const tile = state.tiles[targetHexKey];
  if (!tile) return null;

  let fallbackKey: string | null = null;
  for (const nb of hexNeighbors(tile.q, tile.r)) {
    const nbTile = state.tiles[nb.key];
    if (!nbTile || nbTile.buildingId) continue;
    if (nbTile.rails.length !== 1 || nbTile.rails[0].kind !== 'flat') continue;
    if (connectedHexes?.has(nb.key)) return nb.key;
    if (!fallbackKey) fallbackKey = nb.key;
  }
  return fallbackKey;
}

export interface RecommendedStopRoute {
  lineName: string;
  stopAction: 'load' | 'unload' | 'both' | 'refuel';
  rwAction: 'load' | 'unload' | 'both' | 'refuel';
  cargoFilter: CargoType | 'any';
  wagons: WagonType[];
}

export interface StationCargoProfile {
  inputs: CargoType[];
  outputs: CargoType[];
  role: 'hub' | 'mine' | 'workshop' | 'town' | 'tower' | 'yard' | 'stop';
  label: string;
}

export function getStationCargoProfile(state: GameState, stopHexKey: string): StationCargoProfile {
  const tile = state.tiles[stopHexKey];
  const bld = tile?.buildingId ? state.buildings[tile.buildingId] : null;
  const adj = getAdjacentBuildings(state, stopHexKey);

  const isHub = Boolean(
    bld &&
      (bld.type === 'railworks' ||
        bld.id === state.railworksId ||
        adj.some((a) => a.id === state.railworksId || a.type === 'railworks'))
  );
  if (isHub) {
    return {
      inputs: ['coal', 'iron', 'timber', 'ingots', 'plates', 'parts', 'passengers', 'livestock'],
      outputs: ['coal', 'iron', 'timber', 'ingots', 'plates', 'parts', 'water', 'passengers'],
      role: 'hub',
      label: state.buildings[state.railworksId]?.name ?? 'Millbrook Hub',
    };
  }

  const adjMine = adj.find(
    (a) =>
      a.type === 'coal_mine' ||
      a.type === 'iron_mine' ||
      a.type === 'lumber_camp' ||
      a.type === 'water_pump' ||
      a.type === 'cattle_ranch'
  );
  if (adjMine) {
    const outCargo: CargoType =
      adjMine.type === 'coal_mine'
        ? 'coal'
        : adjMine.type === 'iron_mine'
          ? 'iron'
          : adjMine.type === 'lumber_camp'
            ? 'timber'
            : adjMine.type === 'cattle_ranch'
              ? 'livestock'
              : 'water';
    return {
      inputs: [],
      outputs: [outCargo],
      role: 'mine',
      label: adjMine.name,
    };
  }

  const adjSki = adj.find((a) => a.type === 'ski_resort');
  if (adjSki) {
    return {
      inputs: ['passengers'],
      outputs: ['passengers'],
      role: 'town',
      label: adjSki.name,
    };
  }

  const adjMachineWorks = adj.find((a) => a.type === 'machine_works');
  if (adjMachineWorks) {
    return {
      inputs: ['plates', 'ingots'],
      outputs: ['parts'],
      role: 'workshop',
      label: adjMachineWorks.name,
    };
  }

  const adjRollingMill = adj.find((a) => a.type === 'rolling_mill');
  if (adjRollingMill) {
    return {
      inputs: ['ingots', 'coal'],
      outputs: ['plates'],
      role: 'workshop',
      label: adjRollingMill.name,
    };
  }

  const adjSmelter = adj.find((a) => a.type === 'smelter');
  if (adjSmelter) {
    return {
      inputs: ['iron', 'coal'],
      outputs: ['ingots'],
      role: 'workshop',
      label: adjSmelter.name,
    };
  }

  if (bld?.type === 'coaling_tower') {
    return { inputs: ['coal'], outputs: [], role: 'tower', label: bld.name };
  }
  if (bld?.type === 'water_tower') {
    return { inputs: ['water'], outputs: [], role: 'tower', label: bld.name };
  }

  const adjTown = adj.find((a) => a.type === 'town' && a.id !== state.railworksId);
  if (adjTown) {
    return {
      inputs: ['coal', 'iron', 'timber', 'ingots', 'plates', 'parts', 'passengers', 'livestock'],
      outputs: ['passengers'],
      role: 'town',
      label: adjTown.name,
    };
  }

  const adjYard = adj.find((a) => a.type === 'storage_yard');
  if (adjYard) {
    return {
      inputs: ['iron', 'timber', 'coal', 'ingots', 'plates', 'parts'],
      outputs: ['iron', 'timber', 'coal', 'ingots', 'plates', 'parts'],
      role: 'yard',
      label: adjYard.name,
    };
  }

  return {
    inputs: [],
    outputs: [],
    role: 'stop',
    label: bld?.name ?? stopHexKey,
  };
}

export function getRecommendedStopRoute(state: GameState, stopBld: Building): RecommendedStopRoute {
  const adj = getAdjacentBuildings(state, stopBld.hexKey);
  const rw = state.buildings[state.railworksId];
  const hubName = rw?.name ?? 'Millbrook';
  const mine = adj.find(
    (b) =>
      b.type === 'coal_mine' ||
      b.type === 'iron_mine' ||
      b.type === 'lumber_camp' ||
      b.type === 'water_pump' ||
      b.type === 'cattle_ranch'
  );
  const ski = adj.find((b) => b.type === 'ski_resort');
  const smelter = adj.find((b) => b.type === 'smelter');
  const rollingMill = adj.find((b) => b.type === 'rolling_mill');
  const machineWorks = adj.find((b) => b.type === 'machine_works');
  const yard = adj.find((b) => b.type === 'storage_yard');
  const town = adj.find((b) => b.type === 'town');

  let lineName = `${stopBld.name} Route`;
  let stopAction: 'load' | 'unload' | 'both' | 'refuel' = 'load';
  let cargoFilter: CargoType | 'any' = 'any';
  let rwAction: 'load' | 'unload' | 'both' | 'refuel' = 'unload';
  let customWagons: WagonType[] | null = null;

  if (mine) {
    cargoFilter =
      mine.type === 'coal_mine'
        ? 'coal'
        : mine.type === 'iron_mine'
          ? 'iron'
          : mine.type === 'lumber_camp'
            ? 'timber'
            : mine.type === 'cattle_ranch'
              ? 'livestock'
              : 'water';
    lineName = `${mine.name} → ${hubName}`;
    stopAction = 'load';
    rwAction = 'unload';
  } else if (ski) {
    lineName = `${hubName} ↔ ${ski.name} Ski Express`;
    stopAction = 'both';
    cargoFilter = 'passengers';
    rwAction = 'both';
    customWagons = (state.currentEraIndex ?? 0) >= 2 ? ['coach', 'coach'] : ['hopper', 'hopper'];
  } else if (machineWorks) {
    const localToHub = getWorkshopSupplySources(state, machineWorks.hexKey).some((b) => b.id === state.railworksId);
    lineName = `${machineWorks.name} ↔ ${hubName}`;
    if (localToHub) {
      cargoFilter = 'parts';
      stopAction = 'load';
      rwAction = 'unload';
    } else {
      cargoFilter = 'any';
      stopAction = 'both';
      rwAction = 'both';
      customWagons = [getHighestTownLevel(state) >= 2 ? 'boxcar' : 'flatbed', 'flatbed'];
    }
  } else if (rollingMill) {
    const localToHub = getWorkshopSupplySources(state, rollingMill.hexKey).some((b) => b.id === state.railworksId);
    lineName = `${rollingMill.name} ↔ ${hubName}`;
    if (localToHub) {
      cargoFilter = 'plates';
      stopAction = 'load';
      rwAction = 'unload';
    } else {
      cargoFilter = 'any';
      stopAction = 'both';
      rwAction = 'both';
      customWagons = ['hopper', 'flatbed'];
    }
  } else if (smelter) {
    const localToHub = getWorkshopSupplySources(state, smelter.hexKey).some((b) => b.id === state.railworksId);
    lineName = `${smelter.name} ↔ ${hubName}`;
    if (localToHub) {
      cargoFilter = 'ingots';
      stopAction = 'load';
      rwAction = 'unload';
    } else {
      cargoFilter = 'any';
      stopAction = 'both';
      rwAction = 'both';
      customWagons = ['hopper', 'flatbed'];
    }
  } else if (town) {
    if (town.id !== state.railworksId && (state.currentEraIndex ?? 0) >= 2) {
      lineName = `${hubName} ↔ ${town.name} Express`;
      stopAction = 'both';
      cargoFilter = 'passengers';
      rwAction = 'both';
      customWagons = ['coach', 'coach'];
    } else {
      lineName = `Supply ${town.name}`;
      stopAction = 'unload';
      cargoFilter = 'any';
      rwAction = 'load';
    }
  } else if (yard) {
    const candidates: CargoType[] = ['parts', 'plates', 'ingots', 'timber', 'iron', 'coal'];
    let bestCargo: CargoType = 'iron';
    let bestAmt = -1;
    for (const c of candidates) {
      if (yard.storage[c] > bestAmt) {
        bestAmt = yard.storage[c];
        bestCargo = c;
      }
    }
    cargoFilter = bestCargo;
    lineName = `${yard.name} → ${hubName}`;
    stopAction = 'load';
    rwAction = 'unload';
  } else if (stopBld.type === 'water_tower') {
    lineName = `Water → ${stopBld.name}`;
    stopAction = 'unload';
    cargoFilter = 'water';
    rwAction = 'load';
  } else if (stopBld.type === 'coaling_tower') {
    lineName = `Coal → ${stopBld.name}`;
    stopAction = 'unload';
    cargoFilter = 'coal';
    rwAction = 'load';
  }

  const wagons: WagonType[] =
    customWagons ??
    (cargoFilter === 'parts'
      ? [getHighestTownLevel(state) >= 2 ? 'boxcar' : 'flatbed']
      : cargoFilter === 'livestock'
        ? [(state.currentEraIndex ?? 0) >= 3 ? 'livestock' : 'boxcar', (state.currentEraIndex ?? 0) >= 3 ? 'livestock' : 'boxcar']
        : cargoFilter === 'timber' || cargoFilter === 'ingots' || cargoFilter === 'plates'
          ? ['flatbed', 'flatbed']
          : cargoFilter === 'water'
            ? ['tanker', 'tanker']
            : cargoFilter === 'passengers'
              ? ['coach', 'coach']
              : ['hopper', 'hopper']);

  return { lineName, stopAction, rwAction, cargoFilter, wagons };
}

function isHubStopBuilding(state: GameState, bld: Building): boolean {
  if (bld.type === 'railworks' || bld.id === state.railworksId) return true;
  return getAdjacentBuildings(state, bld.hexKey).some(
    (a) => a.id === state.railworksId || a.type === 'railworks'
  );
}

function lineHasConsumerStop(state: GameState, stops: TrainLine['stops']): boolean {
  return stops.some((st) => {
    const profile = getStationCargoProfile(state, st.hexKey);
    return profile.role === 'workshop' || profile.role === 'tower' || profile.role === 'town';
  });
}

export function addStopToExistingLine(
  state: GameState,
  lineId: string,
  bldId: string
): {
  ok: boolean;
  reason?: string;
  stopBuilding?: Building;
  action?: 'load' | 'unload' | 'both' | 'refuel';
  cargoFilter?: CargoType | 'any';
} {
  const line = state.lines[lineId];
  let bld = state.buildings[bldId];
  if (!line || !bld) return { ok: false, reason: 'Line or building not found' };

  if (bld.type === 'depot') {
    const hasAnyStation = Object.values(state.buildings).some((b) => b.type === 'train_stop');
    if (hasAnyStation) {
      return {
        ok: false,
        reason: `${bld.name} is your Train Yard — click a Train Station (e.g. Millbrook Station) for line stops!`,
      };
    }
  }

  if (!BUILDING_SPECS[bld.type].trackMounted) {
    const adjStop = getAdjacentBuildings(state, bld.hexKey).find((a) => a.type === 'train_stop');
    if (!adjStop) {
      return { ok: false, reason: `Build a Train Stop on flat track right beside ${bld.name} first!` };
    }
    bld = adjStop;
  }

  const adj = getAdjacentBuildings(state, bld.hexKey);
  const adjMine = adj.find(
    (a) => a.type === 'coal_mine' || a.type === 'iron_mine' || a.type === 'lumber_camp' || a.type === 'water_pump'
  );
  const adjSmelter = adj.find((a) => a.type === 'smelter');
  const adjRollingMill = adj.find((a) => a.type === 'rolling_mill');
  const adjMachineWorks = adj.find((a) => a.type === 'machine_works');
  const adjYard = adj.find((a) => a.type === 'storage_yard');
  const adjTown = adj.find((a) => a.type === 'town');

  let defaultAction: 'load' | 'unload' | 'both' | 'refuel' = 'load';
  let cargoFilter: CargoType | 'any' = 'any';
  let isConsumerStop = false;

  if (isHubStopBuilding(state, bld)) {
    defaultAction = lineHasConsumerStop(state, line.stops) ? 'both' : 'unload';
    cargoFilter = 'any';
  } else if (bld.type === 'coaling_tower') {
    defaultAction = 'unload';
    cargoFilter = 'coal';
    isConsumerStop = true;
  } else if (bld.type === 'water_tower') {
    defaultAction = 'unload';
    cargoFilter = 'water';
    isConsumerStop = true;
  } else if (adjMine) {
    defaultAction = 'load';
    cargoFilter =
      adjMine.type === 'coal_mine'
        ? 'coal'
        : adjMine.type === 'iron_mine'
          ? 'iron'
          : adjMine.type === 'lumber_camp'
            ? 'timber'
            : 'water';
  } else if (adjMachineWorks || adjRollingMill || adjSmelter) {
    defaultAction = 'both';
    cargoFilter = 'any';
    isConsumerStop = true;
  } else if (adjTown) {
    defaultAction = 'both';
    cargoFilter = 'any';
    isConsumerStop = true;
  } else if (adjYard) {
    const candidates: CargoType[] = ['parts', 'plates', 'ingots', 'timber', 'iron', 'coal'];
    let bestCargo: CargoType = 'iron';
    let bestAmt = -1;
    for (const c of candidates) {
      if (adjYard.storage[c] > bestAmt) {
        bestAmt = adjYard.storage[c];
        bestCargo = c;
      }
    }
    defaultAction = 'load';
    cargoFilter = bestCargo;
  }

  line.stops.push({
    buildingId: bld.id,
    hexKey: bld.hexKey,
    action: defaultAction,
    cargoFilter,
    waitMode: 'brief',
  });

  if (isConsumerStop) {
    for (const st of line.stops) {
      if (st.buildingId === bld.id) continue;
      const stBld = state.buildings[st.buildingId];
      if (stBld && isHubStopBuilding(state, stBld) && st.action === 'unload') {
        st.action = 'both';
        st.cargoFilter = 'any';
      }
    }
  }

  return { ok: true, stopBuilding: bld, action: defaultAction, cargoFilter };
}

function syncTrainsAfterStopReorder(
  state: GameState,
  line: TrainLine,
  prevTargets: Map<string, { buildingId: string; hexKey: string }>
): void {
  for (const train of Object.values(state.trains)) {
    if (train.lineId !== line.id) continue;
    const prevTarget = prevTargets.get(train.id);
    if (!prevTarget) continue;
    const newIdx = line.stops.findIndex(
      (s) => s.buildingId === prevTarget.buildingId && s.hexKey === prevTarget.hexKey
    );
    if (newIdx !== -1) {
      train.currentStopIndex = newIdx;
    } else if (line.stops.length > 0) {
      train.currentStopIndex = Math.min(train.currentStopIndex, line.stops.length - 1);
      train.path = [];
    } else {
      train.currentStopIndex = 0;
      train.path = [];
    }
  }
}

export function moveLineStop(
  state: GameState,
  lineId: string,
  fromIndex: number,
  toIndex: number
): boolean {
  const line = state.lines[lineId];
  if (!line) return false;
  if (fromIndex < 0 || fromIndex >= line.stops.length) return false;
  if (toIndex < 0 || toIndex >= line.stops.length) return false;
  if (fromIndex === toIndex) return false;

  const prevTargets = new Map<string, { buildingId: string; hexKey: string }>();
  for (const train of Object.values(state.trains)) {
    if (train.lineId !== lineId) continue;
    const target = line.stops[train.currentStopIndex];
    if (target) prevTargets.set(train.id, { buildingId: target.buildingId, hexKey: target.hexKey });
  }

  const [moved] = line.stops.splice(fromIndex, 1);
  line.stops.splice(toIndex, 0, moved);
  syncTrainsAfterStopReorder(state, line, prevTargets);
  return true;
}

export function optimizeLineStopOrder(state: GameState, lineId: string): boolean {
  const line = state.lines[lineId];
  if (!line || line.stops.length < 3) return false;

  const prevTargets = new Map<string, { buildingId: string; hexKey: string }>();
  for (const train of Object.values(state.trains)) {
    if (train.lineId !== lineId) continue;
    const target = line.stops[train.currentStopIndex];
    if (target) prevTargets.set(train.id, { buildingId: target.buildingId, hexKey: target.hexKey });
  }

  const distBetween = (a: TrainLine['stops'][number], b: TrainLine['stops'][number]): number => {
    const ta = state.tiles[a.hexKey];
    const tb = state.tiles[b.hexKey];
    if (!ta || !tb) return 0;
    return hexDistance(ta.q, ta.r, tb.q, tb.r);
  };

  // Keep stops[0] as anchor, nearest-neighbor over remaining stops, then 2-opt refinement on open sequence
  const ordered = [line.stops[0]];
  const remaining = line.stops.slice(1);
  while (remaining.length > 0) {
    const cur = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = distBetween(cur, remaining[i]);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  let improved = true;
  let guard = 0;
  while (improved && guard < 24) {
    improved = false;
    guard++;
    for (let i = 1; i < ordered.length - 1; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        const nextCost =
          distBetween(ordered[i - 1], ordered[j]) +
          (j + 1 < ordered.length ? distBetween(ordered[i], ordered[j + 1]) : distBetween(ordered[i], ordered[0]));
        const curCost =
          distBetween(ordered[i - 1], ordered[i]) +
          (j + 1 < ordered.length ? distBetween(ordered[j], ordered[j + 1]) : distBetween(ordered[j], ordered[0]));
        if (nextCost + 0.001 < curCost) {
          const rev = ordered.slice(i, j + 1).reverse();
          ordered.splice(i, j - i + 1, ...rev);
          improved = true;
        }
      }
    }
  }

  line.stops = ordered;
  syncTrainsAfterStopReorder(state, line, prevTargets);
  return true;
}

function computeRailHopDistances(state: GameState, startHexKey: string): Map<string, number> {
  const dist = new Map<string, number>();
  const startTile = state.tiles[startHexKey];
  if (!startTile || startTile.rails.length === 0) return dist;
  dist.set(startHexKey, 0);
  const queue = [startHexKey];
  while (queue.length > 0) {
    const curKey = queue.shift()!;
    const curTile = state.tiles[curKey];
    if (!curTile) continue;
    const d = dist.get(curKey) ?? 0;
    const nbs = hexNeighbors(curTile.q, curTile.r);
    for (const r of curTile.rails) {
      for (const [port, elev] of [
        [r.portA, r.elevA],
        [r.portB, r.elevB],
      ] as const) {
        const nb = nbs[port];
        if (!nb || dist.has(nb.key)) continue;
        const nbTile = state.tiles[nb.key];
        if (!nbTile || nbTile.rails.length === 0) continue;
        const inPort = oppositePort(port);
        const connected = nbTile.rails.some(
          (nr) => (nr.portA === inPort && nr.elevA === elev) || (nr.portB === inPort && nr.elevB === elev)
        );
        if (connected) {
          dist.set(nb.key, d + 1);
          queue.push(nb.key);
        }
      }
    }
  }
  return dist;
}

/**
 * Returns the primary rail-connected station/hub for routes and spawning:
 * Central Railworks if it has tracks, otherwise an adjacent Train Stop / Depot (e.g. Millbrook Station).
 * When `forStopHexKey` is supplied and Millbrook has multiple platforms, prefers the closest rail-connected
 * hub platform along that corridor so new branch platforms host independent lines instead of forcing transfers.
 */
export function getHubStopBuilding(state: GameState, forStopHexKey?: string): Building | null {
  const rw = state.buildings[state.railworksId];
  if (rw) {
    const rwTile = state.tiles[rw.hexKey];
    if (BUILDING_SPECS[rw.type].trackMounted && rwTile && rwTile.rails.length > 0) {
      return rw;
    }
    const orderNum = (b: Building) => {
      const m = b.id.match(/(\d+)$/);
      return m ? Number(m[1]) : 999999;
    };
    const adjHubs = getAdjacentBuildings(state, rw.hexKey)
      .filter(
        (b) =>
          (b.type === 'train_stop' || b.type === 'railworks') &&
          (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
      )
      .sort((a, b) => orderNum(a) - orderNum(b));

    if (adjHubs.length > 0) {
      if (forStopHexKey && adjHubs.length > 1) {
        const hops = computeRailHopDistances(state, forStopHexKey);
        const reachable = adjHubs
          .filter((h) => hops.has(h.hexKey))
          .sort((a, b) => {
            const diff = (hops.get(a.hexKey) ?? Infinity) - (hops.get(b.hexKey) ?? Infinity);
            return diff !== 0 ? diff : orderNum(a) - orderNum(b);
          });
        if (reachable.length > 0) {
          return reachable[0];
        }
      }
      return adjHubs[0];
    }
  }
  const anyStop = Object.values(state.buildings).find(
    (b) => b.type === 'train_stop' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
  );
  if (anyStop) return anyStop;
  const anyDepot = Object.values(state.buildings).find(
    (b) => b.type === 'depot' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
  );
  return anyDepot ?? null;
}

export function findBestNewStationHexBeside(
  state: GameState,
  targetHexKey: string
): { hexKey: string; portA: number; portB: number } | null {
  const tile = state.tiles[targetHexKey];
  if (!tile) return null;

  const candidates = hexNeighbors(tile.q, tile.r)
    .map((nb) => ({ nb, nbTile: state.tiles[nb.key] }))
    .filter(
      (item): item is { nb: (typeof hexNeighbors extends (...args: never[]) => infer R ? R : never)[number]; nbTile: NonNullable<(typeof state.tiles)[string]> } =>
        Boolean(item.nbTile && item.nbTile.elevation >= 1 && !item.nbTile.buildingId && item.nbTile.rails.length === 0)
    )
    .sort((a, b) => {
      if (targetHexKey === '0,0') {
        if (a.nb.key === '0,-1') return -1;
        if (b.nb.key === '0,-1') return 1;
      }
      const resA = a.nbTile.resource === 'none' ? 0 : 1;
      const resB = b.nbTile.resource === 'none' ? 0 : 1;
      if (resA !== resB) return resA - resB;
      return hexDistance(0, 0, a.nbTile.q, a.nbTile.r) - hexDistance(0, 0, b.nbTile.q, b.nbTile.r);
    });

  if (candidates.length === 0) return null;
  const { nb, nbTile } = candidates[0];
  const inwardPort = oppositePort(nb.port);

  // Pick a straight rail axis (a, a+3) running past the town without pointing straight into the town or water
  let bestAxis = 0;
  let bestScore = -Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const pA = axis;
    const pB = axis + 3;
    if (pA === inwardPort || pB === inwardPort) continue;
    const nbA = hexNeighbors(nbTile.q, nbTile.r)[pA];
    const nbB = hexNeighbors(nbTile.q, nbTile.r)[pB];
    let score = axis === 0 ? 1 : 0;
    if (nbA && (state.tiles[nbA.key]?.elevation ?? 0) >= 1) score += 2;
    if (nbB && (state.tiles[nbB.key]?.elevation ?? 0) >= 1) score += 2;
    if (score > bestScore) {
      bestScore = score;
      bestAxis = axis;
    }
  }

  return { hexKey: nbTile.key, portA: bestAxis, portB: bestAxis + 3 };
}

export function buildFirstStationBeside(
  state: GameState,
  targetHexKey: string
): {
  ok: boolean;
  building?: Building;
  hexKey?: string;
  portA?: number;
  portB?: number;
  cost?: ResourceCost;
  reason?: string;
} {
  const targetTile = state.tiles[targetHexKey];
  if (!targetTile) return { ok: false, reason: 'Invalid hex' };

  const totalCost: ResourceCost = {
    cash: RAIL_COSTS.flat.cash + BUILDING_SPECS.train_stop.cost.cash,
    iron: RAIL_COSTS.flat.iron + BUILDING_SPECS.train_stop.cost.iron,
    timber: RAIL_COSTS.flat.timber + BUILDING_SPECS.train_stop.cost.timber,
  };
  const afford = canAffordCost(state, totalCost);
  if (!afford.ok) return { ok: false, reason: afford.reason };

  const spot = findBestNewStationHexBeside(state, targetHexKey);
  if (!spot) return { ok: false, reason: 'No open flat land beside town for a station' };

  const tile = state.tiles[spot.hexKey];
  if (!tile) return { ok: false, reason: 'Invalid hex' };

  if (!spendCost(state, RAIL_COSTS.flat)) {
    return { ok: false, reason: 'Insufficient resources' };
  }
  tile.rails.push({
    portA: spot.portA,
    portB: spot.portB,
    elevA: tile.elevation,
    elevB: tile.elevation,
    kind: 'flat',
    tier: 'iron',
  });

  const placed = placeBuilding(state, 'train_stop', spot.hexKey);
  if (!placed.ok || !placed.building) {
    return { ok: false, reason: placed.reason ?? 'Could not place Train Station' };
  }

  return {
    ok: true,
    building: placed.building,
    hexKey: spot.hexKey,
    portA: spot.portA,
    portB: spot.portB,
    cost: totalCost,
  };
}

export const DIRECT_SUPPLY_PRICES = {
  coal: 9,
  timber: 10,
  iron: 12,
  ingots: 36,
  plates: 56,
  parts: 80,
} as const;

export type DirectSupplyCargo = keyof typeof DIRECT_SUPPLY_PRICES;

const DIRECT_SUPPLY_LABELS: Record<DirectSupplyCargo, string> = {
  coal: 'Coal',
  timber: 'Timber',
  iron: 'Iron Ore',
  ingots: 'Steel Ingots',
  plates: 'Steel Plates',
  parts: 'Machined Parts',
};

export function buyDirectSupplyCargo(
  state: GameState,
  cargo: DirectSupplyCargo,
  qty: number
): { ok: boolean; totalCost?: number; reason?: string } {
  const unitPrice = DIRECT_SUPPLY_PRICES[cargo];
  const cleanQty = Math.max(1, Math.round(qty));
  const totalCost = unitPrice * cleanQty;
  if (state.cash < totalCost) {
    return { ok: false, reason: `Need $${totalCost} (have $${Math.floor(state.cash)})` };
  }
  const rw = state.buildings[state.railworksId];
  if (!rw) return { ok: false, reason: 'Missing Central Railworks' };

  state.cash -= totalCost;
  rw.storage[cargo] = (rw.storage[cargo] ?? 0) + cleanQty;
  return { ok: true, totalCost };
}

export function sellDirectSupplyCargo(
  state: GameState,
  cargo: CargoType,
  qty: number
): { ok: boolean; revenue?: number; sold?: number; reason?: string } {
  const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
  if (!entry) return { ok: false, reason: 'Goods not traded on exchange' };
  const pool = getIndustrialPoolBuildings(state);
  let avail = 0;
  for (const b of pool) avail += Math.floor(b.storage[cargo] ?? 0);
  const toSell = Math.min(avail, Math.max(1, Math.round(qty)));
  if (toSell <= 0) {
    return { ok: false, reason: `No ${entry.label} in Millbrook industrial storage to sell` };
  }
  let rem = toSell;
  for (const b of pool) {
    if (rem <= 0) break;
    const whole = Math.floor(b.storage[cargo] ?? 0);
    if (whole <= 0) continue;
    const take = Math.min(whole, rem);
    b.storage[cargo] -= take;
    rem -= take;
  }
  const revenue = toSell * entry.sellPrice;
  state.cash += revenue;
  state.stats.totalCashEarned += revenue;
  return { ok: true, revenue, sold: toSell };
}

export function getSurplusStockSalePreview(
  state: GameState,
  minKeep = 15
): { revenue: number; summary: string } {
  const stock = getNetworkStock(state);
  let revenue = 0;
  const partsDesc: string[] = [];
  for (const cargo of ['plates', 'parts', 'ingots'] as const) {
    const excess = Math.floor(stock[cargo] ?? 0) - minKeep;
    if (excess <= 0) continue;
    const batch = Math.min(excess, 25);
    const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
    if (entry && batch > 0) {
      revenue += batch * entry.sellPrice;
      partsDesc.push(`${batch} ${entry.label}`);
    }
  }
  return { revenue, summary: partsDesc.join(', ') };
}

export function sellSurplusStockForCash(
  state: GameState,
  minKeep = 15
): { ok: boolean; revenue: number; summary: string } {
  const stock = getNetworkStock(state);
  let revenue = 0;
  const soldDesc: string[] = [];
  for (const cargo of ['plates', 'parts', 'ingots'] as const) {
    const excess = Math.floor(stock[cargo] ?? 0) - minKeep;
    if (excess <= 0) continue;
    const batch = Math.min(excess, 25);
    const res = sellDirectSupplyCargo(state, cargo, batch);
    if (res.ok && res.revenue) {
      revenue += res.revenue;
      const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
      soldDesc.push(`${res.sold} ${entry?.label ?? cargo}`);
    }
  }
  return { ok: revenue > 0, revenue, summary: soldDesc.join(', ') };
}

export interface CashImportShortage {
  cargo: 'coal' | 'iron' | 'timber' | 'ingots' | 'plates' | 'parts';
  amount: number;
  unitPrice: number;
  cashCost: number;
}

export function getCashImportQuote(
  state: GameState,
  cost: ResourceCost
): {
  shortages: CashImportShortage[];
  totalCash: number;
  totalUnits: number;
  label: string;
} {
  const pool = getIndustrialPoolBuildings(state);
  const stock: Record<'coal' | 'iron' | 'timber' | 'ingots' | 'plates' | 'parts', number> = {
    coal: 0,
    iron: 0,
    timber: 0,
    ingots: 0,
    plates: 0,
    parts: 0,
  };
  for (const b of pool) {
    for (const c of ['coal', 'iron', 'timber', 'ingots', 'plates', 'parts'] as const) {
      stock[c] += b.storage[c] ?? 0;
    }
  }

  const shortages: CashImportShortage[] = [];
  for (const c of ['coal', 'iron', 'timber', 'ingots', 'plates', 'parts'] as const) {
    const need = c === 'iron' || c === 'timber' ? cost[c] : (cost[c] ?? 0);
    if (need > stock[c]) {
      const amount = Math.max(1, Math.ceil(need - stock[c]));
      const unitPrice = DIRECT_SUPPLY_PRICES[c];
      shortages.push({ cargo: c, amount, unitPrice, cashCost: amount * unitPrice });
    }
  }

  const totalCash = shortages.reduce((sum, s) => sum + s.cashCost, 0);
  const totalUnits = shortages.reduce((sum, s) => sum + s.amount, 0);
  const label = shortages.map((s) => `${s.amount} ${DIRECT_SUPPLY_LABELS[s.cargo]}`).join(', ');
  return { shortages, totalCash, totalUnits, label };
}

export function buyMissingResourcesWithCash(
  state: GameState,
  cost: ResourceCost
): { ok: boolean; spent?: number; summary?: string; reason?: string } {
  const quote = getCashImportQuote(state, cost);
  if (quote.totalUnits === 0) return { ok: true, spent: 0, summary: 'Already stocked' };
  const totalNeededCash = quote.totalCash;
  if (state.cash < totalNeededCash) {
    return { ok: false, reason: `Need $${totalNeededCash} to import missing materials` };
  }
  const rw = state.buildings[state.railworksId];
  if (!rw) return { ok: false, reason: 'Missing Central Railworks' };

  state.cash -= totalNeededCash;
  for (const s of quote.shortages) {
    rw.storage[s.cargo] = (rw.storage[s.cargo] ?? 0) + s.amount;
  }
  return { ok: true, spent: totalNeededCash, summary: quote.label };
}

export function buyAndBuildTrainWithCash(
  state: GameState,
  depotId: string,
  locoType: LocoType,
  wagonTypes: WagonType[],
  lineId: string | null
): { ok: boolean; train?: TrainState; totalCashSpent?: number; importedSummary?: string; reason?: string } {
  const maxTownLv = getHighestTownLevel(state);
  const histUnlock = isLocoUnlockedByHistory(state, locoType, maxTownLv);
  if (!histUnlock.ok) return { ok: false, reason: histUnlock.reason };
  for (const wt of wagonTypes) {
    const wUnlock = isWagonUnlocked(state, wt);
    if (!wUnlock.ok) return { ok: false, reason: wUnlock.reason };
  }
  const depot = state.buildings[depotId];
  const tile = depot ? state.tiles[depot.hexKey] : null;
  if (!depot || !tile || tile.rails.length === 0) {
    return { ok: false, reason: 'Must build train at a tracked Station, Depot, or Railworks' };
  }

  const cost = computeTrainComposeCost(locoType, wagonTypes);
  const quote = getCashImportQuote(state, cost);
  const totalNeededCash = cost.cash + quote.totalCash;
  if (state.cash < totalNeededCash) {
    return {
      ok: false,
      reason: `Need $${totalNeededCash} ($${cost.cash} build + $${quote.totalCash} supplies); have $${Math.floor(state.cash)}`,
    };
  }

  if (quote.totalUnits > 0) {
    const bought = buyMissingResourcesWithCash(state, cost);
    if (!bought.ok) return { ok: false, reason: bought.reason };
  }

  const built = buildTrainAtDepot(state, depotId, locoType, wagonTypes, lineId);
  if (!built.ok || !built.train) {
    return { ok: false, reason: built.reason };
  }
  return {
    ok: true,
    train: built.train,
    totalCashSpent: totalNeededCash,
    importedSummary: quote.label || undefined,
  };
}

export function isBankMarketUnlocked(state: GameState): boolean {
  return (state.guideCompletedChapters ?? []).includes(0) || getHighestTownLevel(state) >= 2;
}

export function getLoanCreditLimit(state: GameState): number {
  const maxLv = getHighestTownLevel(state);
  const lineCount = Object.keys(state.lines).length;
  return 400 + (maxLv - 1) * 350 + Math.min(4, lineCount) * 75;
}

export function takeBankLoan(state: GameState, amount: number): { ok: boolean; reason?: string } {
  if (!isBankMarketUnlocked(state)) {
    return { ok: false, reason: 'Finish the Quick Start guide to unlock the Railway Bank' };
  }
  const clean = Math.round(amount);
  if (clean <= 0) return { ok: false, reason: 'Invalid loan amount' };
  const limit = getLoanCreditLimit(state);
  const current = state.loanBalance ?? 0;
  if (current + clean > limit) {
    return { ok: false, reason: `Credit limit $${limit} reached (owed $${Math.round(current)})` };
  }
  state.loanBalance = current + clean;
  state.cash += clean;
  return { ok: true };
}

export function repayBankLoan(
  state: GameState,
  amount: number
): { ok: boolean; repaid?: number; reason?: string } {
  const owed = state.loanBalance ?? 0;
  if (owed <= 0) return { ok: false, reason: 'No active loan balance' };
  const toPay = Math.min(owed, Math.floor(state.cash), Math.max(0, Math.round(amount)));
  if (toPay <= 0) return { ok: false, reason: 'Not enough cash to repay loan' };
  state.cash -= toPay;
  state.loanBalance = Math.max(0, owed - toPay);
  return { ok: true, repaid: toPay };
}

export const BANK_INTEREST_INTERVAL = 20;
export const BANK_INTEREST_RATE = 0.04;

export function tickBankLoan(state: GameState, dt: number): void {
  const owed = state.loanBalance ?? 0;
  if (owed <= 0) {
    state.loanInterestTimer = 0;
    return;
  }
  state.loanInterestTimer = (state.loanInterestTimer ?? 0) + dt;
  while (state.loanInterestTimer >= BANK_INTEREST_INTERVAL && state.loanBalance > 0) {
    state.loanInterestTimer -= BANK_INTEREST_INTERVAL;
    const interest = Math.max(1, Math.round(state.loanBalance * BANK_INTEREST_RATE));
    if (state.cash >= interest) {
      state.cash -= interest;
    } else {
      // Unpaid interest capitalizes into loan balance so player never soft-locks
      const unpaid = interest - Math.max(0, Math.floor(state.cash));
      state.cash = 0;
      state.loanBalance += unpaid;
    }
  }
}

export const MARKET_CATALOG: Array<{
  cargo: CargoType;
  label: string;
  batchSize: number;
  sellPrice: number;
  buyPrice: number;
  requiredTownLevel: 1 | 2;
}> = [
  { cargo: 'coal', label: 'Coal', batchSize: 10, sellPrice: 5, buyPrice: 9, requiredTownLevel: 1 },
  { cargo: 'timber', label: 'Wood / Timber', batchSize: 10, sellPrice: 6, buyPrice: 10, requiredTownLevel: 1 },
  { cargo: 'iron', label: 'Iron Ore', batchSize: 10, sellPrice: 8, buyPrice: 12, requiredTownLevel: 1 },
];

export function buyMarketGoods(
  state: GameState,
  cargo: CargoType,
  qty: number
): { ok: boolean; totalCost?: number; reason?: string } {
  if (!isBankMarketUnlocked(state)) {
    return { ok: false, reason: 'Finish Quick Start to unlock the Commodity Exchange' };
  }
  const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
  if (!entry) return { ok: false, reason: 'Goods not traded on exchange' };
  if (getHighestTownLevel(state) < entry.requiredTownLevel) {
    return { ok: false, reason: `Requires Lv ${entry.requiredTownLevel} Foundry Town to trade ${entry.label}` };
  }
  const cleanQty = Math.max(1, Math.round(qty));
  const totalCost = entry.buyPrice * cleanQty;
  if (state.cash < totalCost) {
    return { ok: false, reason: `Need $${totalCost} (have $${Math.floor(state.cash)})` };
  }
  const rw = state.buildings[state.railworksId];
  if (!rw) return { ok: false, reason: 'Missing Central Railworks' };

  state.cash -= totalCost;
  rw.storage[cargo] = (rw.storage[cargo] ?? 0) + cleanQty;
  return { ok: true, totalCost };
}

export function sellMarketGoods(
  state: GameState,
  cargo: CargoType,
  qty: number
): { ok: boolean; revenue?: number; sold?: number; reason?: string } {
  if (!isBankMarketUnlocked(state)) {
    return { ok: false, reason: 'Finish Quick Start to unlock the Commodity Exchange' };
  }
  return sellDirectSupplyCargo(state, cargo, qty);
}

export function isBuildingStorageFull(bld: Building): boolean {
  const thresh = Math.max(1, bld.capacity - 0.5);
  if (bld.type === 'coal_mine') return (bld.storage.coal ?? 0) >= thresh;
  if (bld.type === 'iron_mine') return (bld.storage.iron ?? 0) >= thresh;
  if (bld.type === 'lumber_camp') return (bld.storage.timber ?? 0) >= thresh;
  if (bld.type === 'water_pump') return (bld.storage.water ?? 0) >= thresh;
  if (bld.type === 'smelter') return (bld.storage.ingots ?? 0) >= thresh;
  if (bld.type === 'rolling_mill') return (bld.storage.plates ?? 0) >= thresh;
  if (bld.type === 'machine_works') return (bld.storage.parts ?? 0) >= thresh;
  return false;
}

export function isTrainIdleFull(train: TrainState): boolean {
  if (train.parkedInYard) return false;
  if (train.speed >= 0.05) return false;
  const hasCargo = train.wagons.some((w) => w.amount > 0.5);
  if (!hasCargo) return false;
  return (
    train.status === 'loading' ||
    train.status === 'waiting_signal' ||
    train.status === 'no_route' ||
    train.status === 'idle'
  );
}

export interface YardCapacityInfo {
  usedLocoStalls: number;
  maxLocoStalls: number;
  usedWagonStalls: number;
  maxWagonStalls: number;
  yards: Building[];
}

export function getYardCapacity(state: GameState): YardCapacityInfo {
  const yards = Object.values(state.buildings).filter((b) => b.type === 'depot');
  let maxLocoStalls = 2;
  let maxWagonStalls = 6;
  for (const y of yards) {
    // Starter Millbrook Engine Works houses the base 2 loco / 6 wagon stalls; upgrades & extra yards expand capacity
    if (y.hexKey === STARTER_WORKSHOP_HEX && y.name === 'Millbrook Engine Works') {
      maxLocoStalls += 2 * Math.max(0, y.level - 1);
      maxWagonStalls += 4 * Math.max(0, y.level - 1);
    } else {
      maxLocoStalls += 2 * y.level;
      maxWagonStalls += 4 * y.level;
    }
  }
  const usedLocoStalls = Object.values(state.trains).filter((t) => Boolean(t.parkedInYard)).length;
  const usedWagonStalls = (state.yardWagons ?? []).length;
  return { usedLocoStalls, maxLocoStalls, usedWagonStalls, maxWagonStalls, yards };
}

export function getPreferredYardBuilding(state: GameState, preferredId?: string): Building | null {
  if (preferredId) {
    const pref = state.buildings[preferredId];
    if (pref && (pref.type === 'depot' || pref.type === 'railworks' || pref.type === 'train_stop')) {
      return pref;
    }
  }
  const works = Object.values(state.buildings).find(
    (b) =>
      b.type === 'depot' &&
      (b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works') &&
      (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
  );
  if (works) return works;
  const trackedDepot = Object.values(state.buildings).find(
    (b) => b.type === 'depot' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
  );
  if (trackedDepot) return trackedDepot;
  const anyDepot = Object.values(state.buildings).find((b) => b.type === 'depot');
  if (anyDepot) return anyDepot;
  return getHubStopBuilding(state) ?? state.buildings[state.railworksId] ?? null;
}

export function manufactureLocomotiveToYard(
  state: GameState,
  locoType: LocoType,
  yardId?: string,
  customName?: string
): { ok: boolean; train?: TrainState; reason?: string } {
  const maxTownLv = getHighestTownLevel(state);
  const histUnlock = isLocoUnlockedByHistory(state, locoType, maxTownLv);
  if (!histUnlock.ok) return { ok: false, reason: histUnlock.reason };

  const cap = getYardCapacity(state);
  if (cap.usedLocoStalls >= cap.maxLocoStalls) {
    return {
      ok: false,
      reason: 'Engine Stalls full — build or upgrade an Engine Yard & Stalls, or dispatch a parked train',
    };
  }

  const cost = LOCO_SPECS[locoType].cost;
  const resGuard = checkChapter1ReserveForOptionalSpend(state, cost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return { ok: false, reason: afford.reason };

  const yard = getPreferredYardBuilding(state, yardId);
  if (!yard) return { ok: false, reason: 'No Engine Yard or Central Railworks available' };
  const tile = state.tiles[yard.hexKey];
  const rail = tile?.rails[0];

  if (!spendCost(state, cost)) {
    return { ok: false, reason: 'Insufficient manufacturing materials' };
  }

  const train = createTrainRecord(
    state,
    yard.hexKey,
    rail?.portA ?? 3,
    rail?.portB ?? 0,
    locoType,
    [],
    null,
    customName,
    { yardBuildingId: yard.id }
  );
  state.trains[train.id] = train;
  ensurePermanentEngineWorks(state);
  return { ok: true, train };
}

export function buyAndManufactureLocomotiveToYardWithCash(
  state: GameState,
  locoType: LocoType,
  yardId?: string
): { ok: boolean; train?: TrainState; totalCashSpent?: number; importedSummary?: string; reason?: string } {
  const maxTownLv = getHighestTownLevel(state);
  const histUnlock = isLocoUnlockedByHistory(state, locoType, maxTownLv);
  if (!histUnlock.ok) return { ok: false, reason: histUnlock.reason };

  const cap = getYardCapacity(state);
  if (cap.usedLocoStalls >= cap.maxLocoStalls) {
    return {
      ok: false,
      reason: 'Engine Stalls full — build or upgrade an Engine Yard & Stalls, or dispatch a parked train',
    };
  }

  const cost = LOCO_SPECS[locoType].cost;
  const quote = getCashImportQuote(state, cost);
  const totalNeededCash = cost.cash + quote.totalCash;
  if (state.cash < totalNeededCash) {
    return {
      ok: false,
      reason: `Need $${totalNeededCash} ($${cost.cash} build + $${quote.totalCash} supplies); have $${Math.floor(state.cash)}`,
    };
  }

  if (quote.totalUnits > 0) {
    const bought = buyMissingResourcesWithCash(state, cost);
    if (!bought.ok) return { ok: false, reason: bought.reason };
  }

  const built = manufactureLocomotiveToYard(state, locoType, yardId);
  if (!built.ok || !built.train) return { ok: false, reason: built.reason };
  return {
    ok: true,
    train: built.train,
    totalCashSpent: totalNeededCash,
    importedSummary: quote.label || undefined,
  };
}

export function manufactureWagonToYard(
  state: GameState,
  wagonType: WagonType
): { ok: boolean; reason?: string } {
  const wUnlock = isWagonUnlocked(state, wagonType);
  if (!wUnlock.ok) return { ok: false, reason: wUnlock.reason };
  const spec = WAGON_SPECS[wagonType];
  const resGuard = checkChapter1ReserveForOptionalSpend(state, spec.cost);
  if (!resGuard.ok) return resGuard;
  const afford = canAffordCost(state, spec.cost);
  if (!afford.ok) return afford;
  if (!spendCost(state, spec.cost)) {
    return { ok: false, reason: 'Insufficient manufacturing materials' };
  }
  if (!Array.isArray(state.yardWagons)) state.yardWagons = [];
  state.yardWagons.push(wagonType);
  return { ok: true };
}

export function buyAndManufactureWagonToYardWithCash(
  state: GameState,
  wagonType: WagonType
): { ok: boolean; totalCashSpent?: number; importedSummary?: string; reason?: string } {
  const wUnlock = isWagonUnlocked(state, wagonType);
  if (!wUnlock.ok) return { ok: false, reason: wUnlock.reason };
  const spec = WAGON_SPECS[wagonType];
  const quote = getCashImportQuote(state, spec.cost);
  const totalNeededCash = spec.cost.cash + quote.totalCash;
  if (state.cash < totalNeededCash) {
    return {
      ok: false,
      reason: `Need $${totalNeededCash} ($${spec.cost.cash} build + $${quote.totalCash} supplies); have $${Math.floor(state.cash)}`,
    };
  }
  if (quote.totalUnits > 0) {
    const bought = buyMissingResourcesWithCash(state, spec.cost);
    if (!bought.ok) return { ok: false, reason: bought.reason };
  }
  const res = manufactureWagonToYard(state, wagonType);
  if (!res.ok) return res;
  return {
    ok: true,
    totalCashSpent: totalNeededCash,
    importedSummary: quote.label || undefined,
  };
}

export function coupleWagonFromYard(
  state: GameState,
  trainId: string,
  yardWagonIndex: number,
  insertIndex?: number
): { ok: boolean; wagonType?: WagonType; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (train.wagons.length >= 5) {
    return { ok: false, reason: 'Maximum 5 wagons per trainset' };
  }
  if (!train.parkedInYard && train.wagons.length >= 2 && countConnectedRailHexes(state, train.lastHexKey, 6, new Set([STARTER_WORKSHOP_HEX])) < 2) {
    return {
      ok: false,
      reason: 'Extend track beyond the station before coupling 3+ wagons (1-hex siding fits up to 2 wagons).',
    };
  }
  const pool = state.yardWagons ?? [];
  if (yardWagonIndex < 0 || yardWagonIndex >= pool.length) {
    return { ok: false, reason: 'Spare wagon not found in Wagon Pool' };
  }
  const [wt] = pool.splice(yardWagonIndex, 1);
  const targetIdx =
    insertIndex !== undefined
      ? Math.max(0, Math.min(train.wagons.length, insertIndex))
      : train.wagons.length;
  train.wagons.splice(targetIdx, 0, {
    type: wt,
    cargo: null,
    amount: 0,
    capacity: WAGON_SPECS[wt].capacity,
  });
  return { ok: true, wagonType: wt };
}

export function transferWagonBetweenTrains(
  state: GameState,
  fromTrainId: string,
  fromWagonIndex: number,
  toTrainId: string,
  toIndex?: number
): { ok: boolean; wagonType?: WagonType; reason?: string } {
  const fromTrain = state.trains[fromTrainId];
  const toTrain = state.trains[toTrainId];
  if (!fromTrain || !toTrain) return { ok: false, reason: 'Train not found' };
  if (fromWagonIndex < 0 || fromWagonIndex >= fromTrain.wagons.length) {
    return { ok: false, reason: 'Wagon not found' };
  }
  if (fromTrainId === toTrainId) {
    const dest =
      toIndex !== undefined
        ? Math.max(0, Math.min(fromTrain.wagons.length - 1, toIndex))
        : fromTrain.wagons.length - 1;
    if (dest === fromWagonIndex) return { ok: true, wagonType: fromTrain.wagons[fromWagonIndex].type };
    reorderTrainWagon(state, fromTrainId, fromWagonIndex, dest);
    return { ok: true, wagonType: fromTrain.wagons[dest].type };
  }
  if (toTrain.wagons.length >= 5) {
    return { ok: false, reason: `${toTrain.name} already has max 5 wagons` };
  }
  if (
    !toTrain.parkedInYard &&
    toTrain.wagons.length >= 2 &&
    countConnectedRailHexes(state, toTrain.lastHexKey, 6, new Set([STARTER_WORKSHOP_HEX])) < 2
  ) {
    return {
      ok: false,
      reason: 'Extend track beyond the station before coupling 3+ wagons (1-hex siding fits up to 2 wagons).',
    };
  }
  const [moved] = fromTrain.wagons.splice(fromWagonIndex, 1);
  const insertAt =
    toIndex !== undefined ? Math.max(0, Math.min(toTrain.wagons.length, toIndex)) : toTrain.wagons.length;
  toTrain.wagons.splice(insertAt, 0, moved);
  return { ok: true, wagonType: moved.type };
}

export function uncoupleWagonToYard(
  state: GameState,
  trainId: string,
  trainWagonIndex: number
): { ok: boolean; wagonType?: WagonType; returnedCargo?: CargoType | null; returnedAmount?: number; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  if (trainWagonIndex < 0 || trainWagonIndex >= train.wagons.length) {
    return { ok: false, reason: 'Wagon not found on train' };
  }
  const [removed] = train.wagons.splice(trainWagonIndex, 1);
  let returnedCargo: CargoType | null = null;
  let returnedAmount = 0;
  if (removed.cargo && removed.amount > 0.01) {
    const rw = state.buildings[state.railworksId];
    if (rw) {
      rw.storage[removed.cargo] = Math.min(rw.capacity * 2, (rw.storage[removed.cargo] ?? 0) + removed.amount);
    }
    returnedCargo = removed.cargo;
    returnedAmount = Math.round(removed.amount);
  }
  if (!Array.isArray(state.yardWagons)) state.yardWagons = [];
  state.yardWagons.push(removed.type);
  return { ok: true, wagonType: removed.type, returnedCargo, returnedAmount };
}

export function reorderTrainWagon(
  state: GameState,
  trainId: string,
  fromIndex: number,
  toIndex: number
): boolean {
  const train = state.trains[trainId];
  if (!train) return false;
  if (fromIndex < 0 || fromIndex >= train.wagons.length) return false;
  if (toIndex < 0 || toIndex >= train.wagons.length) return false;
  if (fromIndex === toIndex) return false;
  const [moved] = train.wagons.splice(fromIndex, 1);
  train.wagons.splice(toIndex, 0, moved);
  return true;
}

export function scrapYardWagon(
  state: GameState,
  yardWagonIndex: number
): { ok: boolean; refund?: ResourceCost; wagonType?: WagonType; reason?: string } {
  const pool = state.yardWagons ?? [];
  if (yardWagonIndex < 0 || yardWagonIndex >= pool.length) {
    return { ok: false, reason: 'Wagon not found in stall' };
  }
  const [removed] = pool.splice(yardWagonIndex, 1);
  const wc = WAGON_SPECS[removed].cost;
  const refund: ResourceCost = {
    cash: Math.floor(wc.cash * 0.5),
    iron: Math.floor(wc.iron * 0.5),
    timber: Math.floor(wc.timber * 0.5),
    coal: Math.floor((wc.coal ?? 0) * 0.5),
  };
  refundMaterialsToRailworks(state, refund);
  return { ok: true, refund, wagonType: removed };
}

export function parkTrainInYard(
  state: GameState,
  trainId: string,
  yardId?: string,
  allowOverflow = true
): { ok: boolean; yardName?: string; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  ensurePermanentEngineWorks(state);
  if (train.parkedInYard) {
    const existingYard = train.yardBuildingId ? state.buildings[train.yardBuildingId] : undefined;
    train.returningToYardId = null;
    train.signalWaitSec = 0;
    return { ok: true, yardName: existingYard?.name ?? 'Millbrook Engine Works' };
  }
  if (!allowOverflow) {
    const cap = getYardCapacity(state);
    if (cap.usedLocoStalls >= cap.maxLocoStalls) {
      return {
        ok: false,
        reason: 'Engine Stalls full — build or upgrade an Engine Yard & Stalls to park another locomotive',
      };
    }
  }
  const yard = getPreferredYardBuilding(state, yardId ?? train.yardBuildingId);
  train.parkedInYard = true;
  train.yardBuildingId = yard?.id;
  train.returningToYardId = null;
  train.signalWaitSec = 0;
  train.status = 'parked';
  train.speed = 0;
  train.effort = 0;
  train.path = [];
  train.pathIndex = 0;
  train.trail = [];
  train.segProgress = 0.5;
  if (yard) {
    train.lastHexKey = yard.hexKey;
    const yardRail = state.tiles[yard.hexKey]?.rails[0];
    if (yardRail) {
      train.lastInPort = yardRail.portA;
      train.lastOutPort = yardRail.portB;
    }
  }

  // Top up coal/water from Millbrook/yard reserves if below 50%, keeping LOCO_COAL_RESERVE safe
  const rw = state.buildings[state.railworksId];
  if (train.coal < train.maxCoal * 0.5 && rw) {
    const availCoal = Math.max(0, (rw.storage.coal ?? 0) - LOCO_COAL_RESERVE);
    const needCoal = Math.min(availCoal, train.maxCoal - train.coal);
    if (needCoal > 0.1) {
      rw.storage.coal -= needCoal;
      train.coal += needCoal;
    }
  }
  if (train.water < train.maxWater * 0.5 && rw) {
    const availWater = Math.max(0, rw.storage.water ?? 0);
    const needWater = Math.min(availWater, train.maxWater - train.water);
    if (needWater > 0.1) {
      rw.storage.water -= needWater;
      train.water += needWater;
    }
  }

  return { ok: true, yardName: yard?.name ?? 'Millbrook Engine Works' };
}

export function sendTrainToYard(
  state: GameState,
  trainId: string,
  yardId?: string
): {
  ok: boolean;
  parkedImmediately?: boolean;
  canRecall?: boolean;
  yardId?: string;
  yardName?: string;
  reason?: string;
} {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  ensurePermanentEngineWorks(state);

  if (train.parkedInYard) {
    const existingYard = train.yardBuildingId ? state.buildings[train.yardBuildingId] : getPreferredYardBuilding(state, yardId);
    train.returningToYardId = null;
    train.signalWaitSec = 0;
    return {
      ok: true,
      parkedImmediately: true,
      yardId: existingYard?.id,
      yardName: existingYard?.name ?? 'Millbrook Engine Works',
    };
  }

  // Pick nearest reachable tracked depot (preferring yardId or Millbrook Engine Works)
  const depots = Object.values(state.buildings)
    .filter((b) => b.type === 'depot' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0)
    .sort((a, b) => {
      if (yardId && a.id === yardId) return -1;
      if (yardId && b.id === yardId) return 1;
      const aIsWorks = a.hexKey === STARTER_WORKSHOP_HEX || a.name === 'Millbrook Engine Works' ? 0 : 1;
      const bIsWorks = b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works' ? 0 : 1;
      if (aIsWorks !== bIsWorks) return aIsWorks - bIsWorks;
      const ta = state.tiles[a.hexKey];
      const tb = state.tiles[b.hexKey];
      const tc = state.tiles[train.lastHexKey];
      if (!ta || !tb || !tc) return 0;
      return hexDistance(tc.q, tc.r, ta.q, ta.r) - hexDistance(tc.q, tc.r, tb.q, tb.r);
    });

  const curTile = state.tiles[train.lastHexKey];
  const curElev = curTile?.elevation ?? 1;
  let chosenYard: Building | null = null;
  let foundPath: ReturnType<typeof findTrainPath> = null;

  for (const dep of depots) {
    if (dep.hexKey === train.lastHexKey) {
      chosenYard = dep;
      foundPath = [];
      break;
    }
    const p = findTrainPath(state, train.lastHexKey, train.lastOutPort, curElev, dep.hexKey);
    if (p !== null) {
      chosenYard = dep;
      foundPath = p;
      break;
    }
  }

  if (!chosenYard) {
    const fallbackYard = depots[0] ?? getPreferredYardBuilding(state, yardId);
    return {
      ok: false,
      canRecall: true,
      yardId: fallbackYard?.id,
      yardName: fallbackYard?.name ?? 'Millbrook Engine Works',
      reason: `No connected track back to ${fallbackYard?.name ?? 'Millbrook Engine Works'} — use Instant Recall to Yard.`,
    };
  }

  if (train.lastHexKey === chosenYard.hexKey || (foundPath && foundPath.length === 0)) {
    const parkRes = parkTrainInYard(state, train.id, chosenYard.id, true);
    return {
      ok: parkRes.ok,
      parkedImmediately: true,
      yardId: chosenYard.id,
      yardName: chosenYard.name,
      reason: parkRes.reason,
    };
  }

  // Provide limp-home fuel if stalled so returning train safely completes the journey back to the yard
  if (train.status === 'stalled_coal' || train.coal < 4) {
    train.coal = Math.max(train.coal, Math.min(train.maxCoal, 6));
  }
  if (train.status === 'stalled_water' || train.water < 4) {
    train.water = Math.max(train.water, Math.min(train.maxWater, 8));
  }

  train.returningToYardId = chosenYard.id;
  train.path = [];
  train.pathIndex = 0;
  train.waitTimer = 0;
  train.signalWaitSec = 0;
  train.status = 'running';

  return {
    ok: true,
    parkedImmediately: false,
    yardId: chosenYard.id,
    yardName: chosenYard.name,
  };
}

export function dispatchTrainFromYard(
  state: GameState,
  trainId: string,
  lineId?: string | null
): { ok: boolean; train?: TrainState; spawnName?: string; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  ensurePermanentEngineWorks(state);

  const effectiveLineId = lineId !== undefined ? lineId : train.lineId;
  const targetLine = effectiveLineId ? state.lines[effectiveLineId] : null;
  const firstStopHex = targetLine?.stops[0]?.hexKey;

  const canReachFromBuilding = (bld: Building): boolean => {
    if (!firstStopHex || bld.hexKey === firstStopHex) return true;
    const t = state.tiles[bld.hexKey];
    const r = t?.rails[0];
    if (!t || !r) return false;
    return (
      findTrainPath(state, bld.hexKey, r.portB, r.elevB, firstStopHex) !== null ||
      findTrainPath(state, bld.hexKey, r.portA, r.elevA, firstStopHex) !== null
    );
  };

  let spawn: Building | null = null;
  const candidateDepots = Object.values(state.buildings)
    .filter((b) => b.type === 'depot' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0)
    .sort((a, b) => {
      if (train.yardBuildingId && a.id === train.yardBuildingId) return -1;
      if (train.yardBuildingId && b.id === train.yardBuildingId) return 1;
      const aW = a.hexKey === STARTER_WORKSHOP_HEX || a.name === 'Millbrook Engine Works' ? 0 : 1;
      const bW = b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works' ? 0 : 1;
      return aW - bW;
    });

  spawn = candidateDepots.find((d) => canReachFromBuilding(d)) ?? null;
  if (!spawn) {
    // Only fall back to line's own hub station if no Train Yard has a track connection to that island
    const hub = getHubStopBuilding(state, firstStopHex);
    if (hub && (state.tiles[hub.hexKey]?.rails.length ?? 0) > 0) {
      spawn = hub;
    } else {
      spawn = candidateDepots[0] ?? null;
    }
  }
  if (!spawn) {
    return { ok: false, reason: 'Build a tracked Station or Engine Yard first' };
  }
  const tile = state.tiles[spawn.hexKey];
  const rail = tile?.rails[0];
  if (!tile || !rail) {
    return { ok: false, reason: 'Selected dispatch station has no track' };
  }

  // Pick departure port facing the line's first stop when leaving Millbrook Engine Works
  let inPort = rail.portA;
  let outPort = rail.portB;
  if (firstStopHex && spawn.hexKey !== firstStopHex) {
    const pFwd = findTrainPath(state, spawn.hexKey, rail.portB, rail.elevB, firstStopHex);
    const pRev = findTrainPath(state, spawn.hexKey, rail.portA, rail.elevA, firstStopHex);
    if (!pFwd && pRev) {
      inPort = rail.portB;
      outPort = rail.portA;
    }
  }

  train.parkedInYard = false;
  train.returningToYardId = null;
  train.signalWaitSec = 0;
  train.lastHexKey = spawn.hexKey;
  train.lastInPort = inPort;
  train.lastOutPort = outPort;
  train.segProgress = 0.5;
  train.path = [];
  train.pathIndex = 0;
  train.trail = [];
  train.speed = 0;
  if (lineId !== undefined) {
    train.lineId = lineId;
  }
  train.currentStopIndex = 0;
  train.status = train.lineId ? 'running' : 'idle';
  return { ok: true, train, spawnName: spawn.name };
}

export function unclogTrafficNetwork(state: GameState): {
  rerouted: number;
  returnedToYard: number;
  recalledToYard: number;
} {
  ensurePermanentEngineWorks(state);
  let rerouted = 0;
  let returnedToYard = 0;
  let recalledToYard = 0;

  const stalledOrBlocked = Object.values(state.trains).filter(
    (t) =>
      !t.parkedInYard &&
      (t.status === 'no_route' ||
        (t.status === 'waiting_signal' && (t.signalWaitSec ?? 0) >= 3) ||
        t.status === 'stalled_coal' ||
        t.status === 'stalled_water')
  );

  for (let i = 0; i < stalledOrBlocked.length; i++) {
    const tr = stalledOrBlocked[i];
    if (tr.status === 'waiting_signal' && (tr.signalWaitSec ?? 0) >= 7) {
      const sent = sendTrainToYard(state, tr.id);
      if (sent.ok) {
        if (sent.parkedImmediately) recalledToYard++;
        else returnedToYard++;
      } else if (sent.canRecall) {
        parkTrainInYard(state, tr.id, sent.yardId, true);
        recalledToYard++;
      }
      continue;
    }
    tr.path = [];
    tr.pathIndex = 0;
    tr.signalWaitSec = 0;
    tr.waitTimer = 0;
    if (tr.status === 'stalled_coal') tr.coal = Math.max(tr.coal, Math.min(tr.maxCoal, 6));
    if (tr.status === 'stalled_water') tr.water = Math.max(tr.water, Math.min(tr.maxWater, 8));
    if (tr.lineId || tr.returningToYardId) {
      tr.status = 'running';
      rerouted++;
    }
  }

  return { rerouted, returnedToYard, recalledToYard };
}

export function getLineWagonRecommendation(
  state: GameState,
  line: TrainLine,
  preferredCargos?: CargoType[]
): { recommendedWagon: WagonType; cargoLabel: string; requiredCargos: CargoType[] } {
  const cargos = new Set<CargoType>(preferredCargos && preferredCargos.length > 0 ? preferredCargos : []);
  if (cargos.size === 0) {
    const isHubStop = (hexKey: string) =>
      getAdjacentBuildings(state, hexKey).some((b) => b.id === state.railworksId || b.type === 'railworks');
    const sourceStops = line.stops.filter((st) => !isHubStop(st.hexKey));
    const scanStops = sourceStops.length > 0 ? sourceStops : line.stops;

    let townStopCount = 0;
    for (const st of scanStops) {
      if (st.cargoFilter && st.cargoFilter !== 'any') {
        cargos.add(st.cargoFilter);
      }
      const adj = getAdjacentBuildings(state, st.hexKey);
      for (const b of adj) {
        if (b.type === 'coal_mine') cargos.add('coal');
        else if (b.type === 'iron_mine') cargos.add('iron');
        else if (b.type === 'lumber_camp') cargos.add('timber');
        else if (b.type === 'water_pump') cargos.add('water');
        else if (b.type === 'cattle_ranch') cargos.add('livestock');
        else if (b.type === 'smelter') cargos.add('ingots');
        else if (b.type === 'rolling_mill') cargos.add('plates');
        else if (b.type === 'machine_works') cargos.add('parts');
        else if (b.type === 'ski_resort') cargos.add('passengers');
      }
      if (adj.some((b) => b.type === 'town')) {
        townStopCount++;
      }
    }
    if (townStopCount >= 2 && cargos.size === 0) {
      cargos.add('passengers');
    }
  }

  const requiredCargos = Array.from(cargos);
  let recommendedWagon: WagonType = 'hopper';
  let cargoLabel = 'Coal / Iron Ore';
  if (requiredCargos.includes('coal') || requiredCargos.includes('iron')) {
    recommendedWagon = 'hopper';
    cargoLabel = 'Coal / Iron Ore';
  } else if (requiredCargos.includes('passengers') && (state.currentEraIndex ?? 0) >= 2) {
    recommendedWagon = 'coach';
    cargoLabel = 'Passengers';
  } else if (requiredCargos.includes('livestock') && (state.currentEraIndex ?? 0) >= 3) {
    recommendedWagon = 'livestock';
    cargoLabel = 'Livestock';
  } else if (requiredCargos.includes('parts')) {
    recommendedWagon = 'boxcar';
    cargoLabel = 'Machine Parts';
  } else if (requiredCargos.includes('timber') || requiredCargos.includes('ingots') || requiredCargos.includes('plates')) {
    recommendedWagon = 'flatbed';
    cargoLabel = requiredCargos.includes('timber') ? 'Timber' : 'Metalwork';
  } else if (requiredCargos.includes('water')) {
    recommendedWagon = 'tanker';
    cargoLabel = 'Water';
  }
  return { recommendedWagon, cargoLabel, requiredCargos };
}

export interface WagonTelemetry {
  type: WagonType;
  label: string;
  bookValue: number;
  scrapCash: number;
  scrapRefund: ResourceCost;
  emptyWeight: number;
  cargoWeight: number;
  totalWeight: number;
  capacity: number;
  cargo: CargoType | null;
  amount: number;
  loadValue: number;
  allowedCargo: CargoType[];
}

export function getWagonTelemetry(state: GameState, wagon: WagonState | WagonType): WagonTelemetry {
  const isObj = typeof wagon !== 'string';
  const type: WagonType = isObj ? wagon.type : wagon;
  const spec = WAGON_SPECS[type];
  const cargo = isObj ? wagon.cargo : null;
  const amount = isObj ? wagon.amount : 0;
  const capacity = isObj ? wagon.capacity : spec.capacity;
  const demandMult = state.worldEconomy?.freightDemandMultiplier ?? 1;
  const loadValue =
    cargo && amount > 0.01 ? Math.round(amount * getCargoCashValue(cargo, 1, demandMult)) : 0;
  const wc = spec.cost;
  const scrapCash = Math.floor(wc.cash * 0.5);
  const scrapRefund: ResourceCost = {
    cash: scrapCash,
    iron: Math.floor(wc.iron * 0.5),
    timber: Math.floor(wc.timber * 0.5),
    coal: Math.floor((wc.coal ?? 0) * 0.5),
  };
  const cargoWeight = Math.round(amount * 0.5 * 10) / 10;
  return {
    type,
    label: spec.label,
    bookValue: wc.cash,
    scrapCash,
    scrapRefund,
    emptyWeight: spec.emptyMass,
    cargoWeight,
    totalWeight: Math.round((spec.emptyMass + cargoWeight) * 10) / 10,
    capacity,
    cargo,
    amount,
    loadValue,
    allowedCargo: spec.allowedCargo,
  };
}

export interface TrainTelemetry {
  locoBookValue: number;
  locoTradeInCash: number;
  wagonsBookValue: number;
  wagonsScrapCash: number;
  totalBookValue: number;
  totalResaleCash: number;
  emptyWeight: number;
  cargoWeight: number;
  totalWeight: number;
  totalCapacity: number;
  currentLoad: number;
  currentLoadValue: number;
  actualEarningsPerDay: number;
  lifetimeRevenue: number;
}

export function getTrainTelemetry(state: GameState, train: TrainState): TrainTelemetry {
  const locoSpec = LOCO_SPECS[train.locoType];
  const tradeIn = getLocoTradeInValue(state, train).value;
  let wagonsBookValue = 0;
  let wagonsScrapCash = 0;
  let emptyWeight = locoSpec.mass;
  let cargoWeight = 0;
  let totalCapacity = 0;
  let currentLoad = 0;
  let currentLoadValue = 0;
  for (const w of train.wagons) {
    const wt = getWagonTelemetry(state, w);
    wagonsBookValue += wt.bookValue;
    wagonsScrapCash += wt.scrapCash;
    emptyWeight += wt.emptyWeight;
    cargoWeight += wt.cargoWeight;
    totalCapacity += wt.capacity;
    currentLoad += wt.amount;
    currentLoadValue += wt.loadValue;
  }
  const cutoff = state.time - 180;
  const log = (train.revenueLog ?? []).filter((e) => e.time >= cutoff);
  const windowSec = Math.max(SIM_SECONDS_PER_DAY, Math.min(180, state.time > 1 ? state.time : SIM_SECONDS_PER_DAY));
  const windowRevenue = log.reduce((sum, e) => sum + e.amount, 0);
  const actualEarningsPerDay = Math.round((windowRevenue / windowSec) * SIM_SECONDS_PER_DAY);
  return {
    locoBookValue: locoSpec.cost.cash,
    locoTradeInCash: tradeIn.cash,
    wagonsBookValue,
    wagonsScrapCash,
    totalBookValue: locoSpec.cost.cash + wagonsBookValue,
    totalResaleCash: tradeIn.cash + wagonsScrapCash,
    emptyWeight: Math.round(emptyWeight * 10) / 10,
    cargoWeight: Math.round(cargoWeight * 10) / 10,
    totalWeight: Math.round((emptyWeight + cargoWeight) * 10) / 10,
    totalCapacity,
    currentLoad: Math.round(currentLoad),
    currentLoadValue,
    actualEarningsPerDay,
    lifetimeRevenue: Math.round(train.lifetimeRevenue ?? 0),
  };
}
