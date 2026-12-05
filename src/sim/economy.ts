import { hexDistance, hexNeighbors, oppositePort } from './hex';
import { canAffordCost, spendCost } from './trackBuilder';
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
  WagonType,
} from './types';
import { emptyStorage } from './worldGen';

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
    if (type === 'water_pump' && !isAdjacentToWater(state, hexKeyStr)) {
      return { ok: false, reason: 'Water Pump must be adjacent to a river/water hex' };
    }
  }

  return canAffordCost(state, spec.cost);
}

function defaultBuildingName(state: GameState, type: BuildingType, hexKeyStr: string): string {
  const tile = state.tiles[hexKeyStr];
  const nearTown = tile
    ? hexNeighbors(tile.q, tile.r)
        .map((n) => state.tiles[n.key]?.buildingId)
        .map((id) => (id ? state.buildings[id] : undefined))
        .find((b) => b?.type === 'town')
    : undefined;
  const idx = Object.values(state.buildings).filter((b) => b.type === type).length + 1;

  if (type === 'train_stop' && nearTown) {
    return `${nearTown.name} Station`;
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

  const building: Building = {
    id,
    type,
    hexKey: hexKeyStr,
    name: defaultBuildingName(state, type, hexKeyStr),
    level: 1,
    trackAxis,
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
  };
}

export function upgradeBuilding(state: GameState, buildingId: string): { ok: boolean; reason?: string } {
  const bld = state.buildings[buildingId];
  if (!bld) return { ok: false, reason: 'Building not found' };
  const cost = getBuildingUpgradeCost(bld);
  if (!cost) return { ok: false, reason: 'Max level reached' };
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;

  spendCost(state, cost);
  bld.level = (bld.level + 1) as 2 | 3;
  bld.capacity = Math.round(BUILDING_SPECS[bld.type].baseCapacity * (1 + 0.5 * (bld.level - 1)));
  return { ok: true };
}

export function createTrainLine(state: GameState, name?: string): TrainLine {
  const count = Object.keys(state.lines).length;
  const id = `line_${state.nextId++}`;
  const line: TrainLine = {
    id,
    name: name ?? `Line ${count + 1}`,
    color: LINE_COLORS[count % LINE_COLORS.length],
    stops: [],
  };
  state.lines[id] = line;
  return line;
}

export function computeTrainComposeCost(locoType: LocoType, wagonTypes: WagonType[]): ResourceCost {
  const l = LOCO_SPECS[locoType].cost;
  const cost: ResourceCost = { cash: l.cash, iron: l.iron, timber: l.timber };
  for (const w of wagonTypes) {
    const wc = WAGON_SPECS[w].cost;
    cost.cash += wc.cash;
    cost.iron += wc.iron;
    cost.timber += wc.timber;
  }
  return cost;
}

export function buildTrainAtDepot(
  state: GameState,
  depotId: string,
  locoType: LocoType,
  wagonTypes: WagonType[],
  lineId: string | null,
  customName?: string
): { ok: boolean; train?: TrainState; reason?: string } {
  if (locoType === 'freight_280' && !state.unlocked.freight280) {
    return { ok: false, reason: 'Complete Milestone 2 to unlock 2-8-0 Mountain Freight' };
  }
  const depot = state.buildings[depotId];
  if (!depot || (depot.type !== 'railworks' && depot.type !== 'depot' && depot.type !== 'train_stop')) {
    return { ok: false, reason: 'Must build train at a Station, Depot, or Railworks' };
  }
  const tile = state.tiles[depot.hexKey];
  if (!tile || tile.rails.length === 0) {
    return { ok: false, reason: 'Station has no track' };
  }
  const cost = computeTrainComposeCost(locoType, wagonTypes);
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;

  spendCost(state, cost);

  const spec = LOCO_SPECS[locoType];
  const rail = tile.rails[0];
  const num = Object.keys(state.trains).length + 1;
  const id = `trn_${state.nextId++}`;
  const train: TrainState = {
    id,
    name: customName ?? (locoType === 'tank_040' ? `No. ${num} Tank` : `No. ${num} Mogul`),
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
    status: lineId ? 'running' : 'idle',
    waitTimer: 0,
    currentStopIndex: 0,
    path: [],
    pathIndex: 0,
    segProgress: 0.5,
    trail: [],
    lastHexKey: depot.hexKey,
    lastInPort: rail.portA,
    lastOutPort: rail.portB,
    effort: 0,
    wheelAngle: 0,
  };

  state.trains[id] = train;
  return { ok: true, train };
}

export function getTrainUpgradeCost(kind: 'boiler' | 'tender', currentLevel: 1 | 2): ResourceCost | null {
  if (currentLevel >= 2) return null;
  return kind === 'boiler' ? { cash: 140, iron: 10, timber: 2 } : { cash: 110, iron: 8, timber: 4 };
}

export function upgradeTrain(state: GameState, trainId: string, kind: 'boiler' | 'tender'): { ok: boolean; reason?: string } {
  const train = state.trains[trainId];
  if (!train) return { ok: false, reason: 'Train not found' };
  const level = kind === 'boiler' ? train.boilerLevel : train.tenderLevel;
  const cost = getTrainUpgradeCost(kind, level);
  if (!cost) return { ok: false, reason: 'Already upgraded' };
  const afford = canAffordCost(state, cost);
  if (!afford.ok) return afford;

  spendCost(state, cost);
  const spec = LOCO_SPECS[train.locoType];
  if (kind === 'boiler') {
    train.boilerLevel = 2;
    train.maxSpeed = spec.baseMaxSpeed * 1.22;
  } else {
    train.tenderLevel = 2;
    train.maxCoal = Math.round(spec.baseCoal * 1.5);
    train.maxWater = Math.round(spec.baseWater * 1.5);
    train.coal = Math.min(train.maxCoal, train.coal + 15);
    train.water = Math.min(train.maxWater, train.water + 25);
  }
  return { ok: true };
}

export function tickBuildingsProduction(state: GameState, dt: number): void {
  for (const bld of Object.values(state.buildings)) {
    const tile = state.tiles[bld.hexKey];
    if (!tile) continue;
    const rateMult = 1 + 0.65 * (bld.level - 1);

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
      // Riverfront starter hub naturally refills its water reservoir
      bld.storage.water = Math.min(bld.capacity, bld.storage.water + 4.0 * dt);
    } else if (bld.type === 'water_tower') {
      // Water towers built right next to river slowly refill naturally
      if (isAdjacentToWater(state, bld.hexKey)) {
        bld.storage.water = Math.min(bld.capacity, bld.storage.water + 1.8 * dt);
      }
    } else if (bld.type === 'smelter') {
      const adj = getAdjacentBuildings(state, bld.hexKey);
      // Pull iron & coal from adjacent Railworks, Towns (hub), Storage Yards, Stops, or Mines up to local buffer
      for (const adjBld of adj) {
        if (
          adjBld.type === 'railworks' ||
          adjBld.id === state.railworksId ||
          adjBld.type === 'storage_yard' ||
          adjBld.type === 'train_stop' ||
          adjBld.type === 'iron_mine'
        ) {
          if (bld.storage.iron < 40 && adjBld.storage.iron > 0.5) {
            const xfer = Math.min(6 * rateMult * dt, 40 - bld.storage.iron, adjBld.storage.iron);
            adjBld.storage.iron -= xfer;
            bld.storage.iron += xfer;
          }
        }
        if (
          adjBld.type === 'railworks' ||
          adjBld.id === state.railworksId ||
          adjBld.type === 'storage_yard' ||
          adjBld.type === 'train_stop' ||
          adjBld.type === 'coal_mine'
        ) {
          if (bld.storage.coal < 40 && adjBld.storage.coal > 0.5) {
            const xfer = Math.min(6 * rateMult * dt, 40 - bld.storage.coal, adjBld.storage.coal);
            adjBld.storage.coal -= xfer;
            bld.storage.coal += xfer;
          }
        }
      }

      // Smelt 2 Iron + 1 Coal -> 1 Steel Ingot
      const maxBatch = 0.85 * rateMult * dt;
      const smeltQty = Math.min(
        maxBatch,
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

      // Push finished ingots into adjacent Storage Yards if available
      if (bld.storage.ingots > 0.5) {
        for (const adjBld of adj) {
          if (adjBld.type === 'storage_yard' && adjBld.storage.ingots < adjBld.capacity) {
            const xfer = Math.min(4 * rateMult * dt, bld.storage.ingots, adjBld.capacity - adjBld.storage.ingots);
            bld.storage.ingots -= xfer;
            adjBld.storage.ingots += xfer;
          }
        }
      }
    } else if (bld.type === 'storage_yard') {
      const rw = state.buildings[state.railworksId];
      if (rw && getAdjacentBuildings(state, bld.hexKey).some((a) => a.id === rw.id)) {
        for (const cargo of ['iron', 'timber', 'coal'] as const) {
          if (bld.storage[cargo] > 1 && rw.storage[cargo] < rw.capacity) {
            const space = Math.max(0, rw.capacity - (rw.storage.coal + rw.storage.iron + rw.storage.timber));
            const xfer = Math.min(4 * rateMult * dt, bld.storage[cargo], space, rw.capacity - rw.storage[cargo]);
            if (xfer > 0.01) {
              bld.storage[cargo] -= xfer;
              rw.storage[cargo] += xfer;
            }
          }
        }
      }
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

export function getCargoCashValue(cargo: CargoType, townElevation: number): number {
  const base: Record<CargoType, number> = {
    coal: 5,
    timber: 6,
    iron: 8,
    water: 4,
    ingots: 20,
  };
  const elevBonus = townElevation >= 3 ? 1.65 : townElevation === 2 ? 1.3 : 1.0;
  return base[cargo] * elevBonus;
}

export const EMERGENCY_SUPPLY_COST = 60;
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

export function getRecommendedStopRoute(state: GameState, stopBld: Building): RecommendedStopRoute {
  const adj = getAdjacentBuildings(state, stopBld.hexKey);
  const rw = state.buildings[state.railworksId];
  const hubName = rw?.name ?? 'Millbrook';
  const mine = adj.find(
    (b) => b.type === 'coal_mine' || b.type === 'iron_mine' || b.type === 'lumber_camp' || b.type === 'water_pump'
  );
  const smelter = adj.find((b) => b.type === 'smelter');
  const yard = adj.find((b) => b.type === 'storage_yard');
  const town = adj.find((b) => b.type === 'town');

  let lineName = `${stopBld.name} Route`;
  let stopAction: 'load' | 'unload' | 'both' | 'refuel' = 'load';
  let cargoFilter: CargoType | 'any' = 'any';
  let rwAction: 'load' | 'unload' | 'both' | 'refuel' = 'unload';

  if (mine) {
    cargoFilter =
      mine.type === 'coal_mine'
        ? 'coal'
        : mine.type === 'iron_mine'
          ? 'iron'
          : mine.type === 'lumber_camp'
            ? 'timber'
            : 'water';
    lineName = `${mine.name} → ${hubName}`;
    stopAction = 'load';
    rwAction = 'unload';
  } else if (smelter) {
    cargoFilter = 'ingots';
    lineName = `${smelter.name} → Town`;
    stopAction = 'load';
    rwAction = 'unload';
  } else if (town) {
    lineName = `Supply ${town.name}`;
    stopAction = 'unload';
    cargoFilter = 'any';
    rwAction = 'load';
  } else if (yard) {
    const candidates: CargoType[] = ['ingots', 'timber', 'iron', 'coal'];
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
    cargoFilter === 'timber' || cargoFilter === 'ingots'
      ? ['flatbed', 'flatbed']
      : cargoFilter === 'water'
        ? ['tanker', 'tanker']
        : ['hopper', 'hopper'];

  return { lineName, stopAction, rwAction, cargoFilter, wagons };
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
  const adjYard = adj.find((a) => a.type === 'storage_yard');
  const adjTown = adj.find((a) => a.type === 'town');

  let defaultAction: 'load' | 'unload' | 'both' | 'refuel' = 'load';
  let cargoFilter: CargoType | 'any' = 'any';

  if (bld.type === 'railworks') {
    defaultAction = 'unload';
    cargoFilter = 'any';
  } else if (bld.type === 'coaling_tower') {
    defaultAction = 'unload';
    cargoFilter = 'coal';
  } else if (bld.type === 'water_tower') {
    defaultAction = 'unload';
    cargoFilter = 'water';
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
  } else if (adjSmelter) {
    defaultAction = 'load';
    cargoFilter = 'ingots';
  } else if (adjTown) {
    defaultAction = 'unload';
    cargoFilter = 'any';
  } else if (adjYard) {
    const candidates: CargoType[] = ['ingots', 'timber', 'iron', 'coal'];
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

  return { ok: true, stopBuilding: bld, action: defaultAction, cargoFilter };
}

/**
 * Returns the primary rail-connected station/hub for routes and spawning:
 * Central Railworks if it has tracks, otherwise an adjacent Train Stop / Depot (e.g. Millbrook Station),
 * falling back to any track-mounted Depot or Train Stop on the map.
 */
export function getHubStopBuilding(state: GameState): Building | null {
  const rw = state.buildings[state.railworksId];
  if (rw) {
    const rwTile = state.tiles[rw.hexKey];
    if (BUILDING_SPECS[rw.type].trackMounted && rwTile && rwTile.rails.length > 0) {
      return rw;
    }
    const adjHub = getAdjacentBuildings(state, rw.hexKey).find(
      (b) =>
        (b.type === 'train_stop' || b.type === 'depot' || b.type === 'railworks') &&
        (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
    );
    if (adjHub) return adjHub;
  }
  const anyDepot = Object.values(state.buildings).find(
    (b) => b.type === 'depot' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
  );
  if (anyDepot) return anyDepot;
  const anyStop = Object.values(state.buildings).find(
    (b) => b.type === 'train_stop' && (state.tiles[b.hexKey]?.rails.length ?? 0) > 0
  );
  return anyStop ?? null;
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
