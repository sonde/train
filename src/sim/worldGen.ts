import { hexDistance, hexKey, hexNeighbors } from './hex';
import {
  BUILDING_SPECS,
  Building,
  CargoType,
  Elevation,
  GameState,
  HexTile,
  Milestone,
  PendingVillage,
  TrainLine,
  TrainState,
} from './types';

export const STARTER_VALLEY_RADIUS = 6;
export const STARTER_COAL_HEX = '4,-2';
export const STARTER_IRON_HEX = '-3,-2';
export const STARTER_FOREST_HEX = '2,-4';
export const STARTER_WORKSHOP_HEX = '1,-2';
export const STARTER_WORKSHOP_EXIT_HEX = '2,-3';

export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, seed: number): number {
  return (
    0.55 * smoothNoise(x, y, seed) +
    0.3 * smoothNoise(x * 2.1 + 17.3, y * 2.1 - 9.7, seed + 101) +
    0.15 * smoothNoise(x * 4.3 - 5.2, y * 4.3 + 21.1, seed + 203)
  );
}

export function emptyStorage(): Record<CargoType, number> {
  return { coal: 0, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 };
}

export function createInitialMilestones(): Milestone[] {
  return [
    {
      id: 'm1',
      title: 'Iron & Timber Supply',
      description: 'Haul 40 Iron Ore and Timber into Central Railworks to expand your network.',
      targetType: 'deliver_railworks_iron_timber',
      targetAmount: 40,
      currentAmount: 0,
      rewardCash: 320,
      rewardIron: 20,
      rewardTimber: 20,
      unlocks: 'Steel Rails',
      completed: false,
    },
    {
      id: 'm2',
      title: 'Supplying Millbrook',
      description: 'Deliver 60 cargo (Coal, Iron, or Timber) to Town stops for growing cash contracts.',
      targetType: 'deliver_town_cargo',
      targetAmount: 60,
      currentAmount: 0,
      rewardCash: 500,
      rewardIron: 25,
      rewardTimber: 25,
      unlocks: '2-8-0 Mountain Freight',
      completed: false,
    },
    {
      id: 'm3',
      title: 'Highland Steam',
      description: 'Use a Water Tanker to supply 80 Water to Foothill or Highland Water Towers.',
      targetType: 'deliver_highland_water',
      targetAmount: 80,
      currentAmount: 0,
      rewardCash: 650,
      rewardIron: 35,
      rewardTimber: 30,
      completed: false,
    },
    {
      id: 'm4',
      title: 'Mountain Freightage',
      description: 'Deliver 200 total cargo across the entire region.',
      targetType: 'deliver_total_cargo',
      targetAmount: 200,
      currentAmount: 0,
      rewardCash: 1000,
      rewardIron: 50,
      rewardTimber: 40,
      completed: false,
    },
  ];
}

export function createNewGame(seed = 4207): GameState {
  const mapRadius = 20;
  const rng = mulberry32(seed);
  const tiles: Record<string, HexTile> = {};

  for (let q = -mapRadius; q <= mapRadius; q++) {
    const rMin = Math.max(-mapRadius, -q - mapRadius);
    const rMax = Math.min(mapRadius, -q + mapRadius);
    for (let r = rMin; r <= rMax; r++) {
      const dist = hexDistance(0, 0, q, r);
      const wx = Math.sqrt(3) * (q + r * 0.5);
      const wz = 1.5 * r;
      const n = fbm(wx * 0.12 + 12.4, wz * 0.12 - 7.1, seed);

      let elevation: Elevation = 1;
      if (dist > 5) {
        const radialBias = Math.min(0.28, (dist - 5) * 0.022);
        const h = n + radialBias;
        if (h > 0.72) elevation = 3;
        else if (h > 0.54) elevation = 2;
        else elevation = 1;
      }

      tiles[hexKey(q, r)] = {
        q,
        r,
        key: hexKey(q, r),
        elevation,
        resource: 'none',
        resourceRichness: 1,
        rails: [],
        buildingId: null,
      };
    }
  }

  // Carve deterministic southern river through the starter valley (dist <= 5)
  // and procedural river extensions beyond the valley
  const starterRiver: Array<[number, number]> = [
    [-5, 2],
    [-4, 2],
    [-3, 1],
    [-2, 1],
    [-1, 1],
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 1],
    [4, 1],
    [5, 1],
  ];
  const outerRiverWaypoints: Array<Array<[number, number]>> = [
    [
      [-16, 6],
      [-10, 4],
      [-5, 2],
    ],
    [
      [4, 1],
      [9, 2],
      [13, 1],
      [18, 0],
    ],
  ];
  const outerRiverCoords: Array<[number, number]> = [];
  for (const chain of outerRiverWaypoints) {
    for (let i = 0; i < chain.length - 1; i++) {
      let [cq, cr] = chain[i];
      const [tq, tr] = chain[i + 1];
      let guard = 0;
      while ((cq !== tq || cr !== tr) && guard < 40) {
        guard++;
        outerRiverCoords.push([cq, cr]);
        let bestQ = cq;
        let bestR = cr;
        let bestScore = Infinity;
        for (const nb of hexNeighbors(cq, cr)) {
          const d = hexDistance(nb.q, nb.r, tq, tr) + (rng() - 0.5) * 0.35;
          if (d < bestScore) {
            bestScore = d;
            bestQ = nb.q;
            bestR = nb.r;
          }
        }
        cq = bestQ;
        cr = bestR;
      }
      outerRiverCoords.push([tq, tr]);
    }
  }

  for (const [q, r] of outerRiverCoords) {
    if (hexDistance(0, 0, q, r) <= STARTER_VALLEY_RADIUS) continue;
    const key = hexKey(q, r);
    const tile = tiles[key];
    if (tile && tile.elevation <= 2) {
      tile.elevation = 0;
      tile.resource = 'none';
    }
  }
  for (const [q, r] of starterRiver) {
    const tile = tiles[hexKey(q, r)];
    if (tile) {
      tile.elevation = 0;
      tile.resource = 'none';
    }
  }

  // Place procedural resources ONLY outside the deterministic starter valley (dist > 5)
  for (const tile of Object.values(tiles)) {
    if (tile.elevation === 0) continue;
    const dist = hexDistance(0, 0, tile.q, tile.r);
    if (dist <= STARTER_VALLEY_RADIUS) continue;
    const wx = Math.sqrt(3) * (tile.q + tile.r * 0.5);
    const wz = 1.5 * tile.r;
    const rNoise = fbm(wx * 0.25 + 41.2, wz * 0.25 + 19.8, seed + 555);
    const roll = rng();

    if (tile.elevation === 1) {
      if (rNoise > 0.61 && roll < 0.48) {
        tile.resource = 'forest';
        tile.resourceRichness = 1;
      } else if (roll < 0.045) {
        tile.resource = 'coal';
        tile.resourceRichness = 1;
      } else if (roll < 0.08) {
        tile.resource = 'iron';
        tile.resourceRichness = 1;
      }
    } else if (tile.elevation === 2) {
      if (roll < 0.09) {
        tile.resource = 'iron';
        tile.resourceRichness = 1.35;
      } else if (roll < 0.16) {
        tile.resource = 'coal';
        tile.resourceRichness = 1.25;
      } else if (rNoise > 0.64 && roll < 0.35) {
        tile.resource = 'forest';
        tile.resourceRichness = 1.1;
      }
    } else if (tile.elevation === 3) {
      if (roll < 0.14) {
        tile.resource = 'iron';
        tile.resourceRichness = 1.7;
      } else if (roll < 0.23) {
        tile.resource = 'coal';
        tile.resourceRichness = 1.5;
      }
    }
  }

  // Guarantee deterministic starter Coal, Iron, and Forest flanking the clean E-W r=-1 mainline
  if (tiles[STARTER_COAL_HEX]) {
    tiles[STARTER_COAL_HEX].elevation = 1;
    tiles[STARTER_COAL_HEX].resource = 'coal';
    tiles[STARTER_COAL_HEX].resourceRichness = 1.2;
  }

  if (tiles[STARTER_IRON_HEX]) {
    tiles[STARTER_IRON_HEX].elevation = 1;
    tiles[STARTER_IRON_HEX].resource = 'iron';
    tiles[STARTER_IRON_HEX].resourceRichness = 1.2;
  }
  const starterIronKey2 = '-4,-2';
  if (tiles[starterIronKey2]) {
    tiles[starterIronKey2].elevation = 1;
    tiles[starterIronKey2].resource = 'iron';
  }

  for (const fk of [STARTER_FOREST_HEX, '3,-4', '2,-5']) {
    if (tiles[fk]) {
      tiles[fk].elevation = 1;
      tiles[fk].resource = 'forest';
    }
  }

  // Guarantee flat clear ground for Millbrook Engine Works (side track NE of Millbrook Station),
  // station turnout stubs, and South Meadow across the southern river
  for (const clearKey of [
    STARTER_WORKSHOP_HEX,
    STARTER_WORKSHOP_EXIT_HEX,
    '-1,0',
    '0,-2',
    '-1,2',
    '0,2',
    '1,2',
    '2,2',
    '3,2',
  ]) {
    if (tiles[clearKey]) {
      tiles[clearKey].elevation = 1;
      tiles[clearKey].resource = 'none';
    }
  }

  // Gentle foothill shelf leading from starter valley toward northern peaks
  for (const hillKey of ['4,-5', '5,-5']) {
    if (tiles[hillKey] && !tiles[hillKey].buildingId) {
      tiles[hillKey].elevation = 2;
      tiles[hillKey].resource = 'none';
    }
  }

  let nextId = 1;
  const genId = (prefix: string) => `${prefix}_${nextId++}`;

  const buildings: Record<string, Building> = {};

  // Starter Town & Logistics Hub: Millbrook at (0,0) stocked with Coin, Ore, Wood & Coal
  const railworksId = genId('bld');
  buildings[railworksId] = {
    id: railworksId,
    type: 'town',
    hexKey: '0,0',
    name: 'Millbrook',
    level: 1,
    storage: { coal: 60, iron: 60, timber: 60, water: 120, ingots: 0, plates: 0, parts: 0, passengers: 12, livestock: 0 },
    capacity: 400,
    totalDelivered: 0,
  };
  tiles['0,0'].buildingId = railworksId;
  tiles['0,0'].resource = 'none';

  // Permanent Train Yard Slab: Millbrook Engine Works on NE side track (1,-2)
  const worksTile = tiles[STARTER_WORKSHOP_HEX];
  if (worksTile) {
    worksTile.elevation = Math.max(1, worksTile.elevation) as Elevation;
    worksTile.resource = 'none';
    if (!worksTile.rails.some((r) => r.portA === 2 && r.portB === 5)) {
      worksTile.rails.push({
        portA: 2,
        portB: 5,
        elevA: worksTile.elevation,
        elevB: worksTile.elevation,
        kind: 'flat',
        tier: 'iron',
      });
    }
    const worksId = genId('bld');
    buildings[worksId] = {
      id: worksId,
      type: 'depot',
      hexKey: STARTER_WORKSHOP_HEX,
      name: 'Millbrook Engine Works',
      level: 1,
      trackAxis: 2,
      storage: emptyStorage(),
      capacity: BUILDING_SPECS.depot.baseCapacity,
      totalDelivered: 0,
    };
    worksTile.buildingId = worksId;
  }

  // Starter Material Storage Yards flanking BOTH sides (North & South) of the E-W corridor beside Millbrook
  const ironYardId = genId('bld');
  buildings[ironYardId] = {
    id: ironYardId,
    type: 'storage_yard',
    hexKey: '-1,-2',
    name: 'Iron Rail Storage',
    level: 1,
    storage: { ...emptyStorage(), iron: 40 },
    capacity: 240,
    totalDelivered: 0,
  };
  tiles['-1,-2'].buildingId = ironYardId;

  const timberYardId = genId('bld');
  buildings[timberYardId] = {
    id: timberYardId,
    type: 'storage_yard',
    hexKey: '1,0',
    name: 'Railway Sleepers Yard',
    level: 1,
    storage: { ...emptyStorage(), timber: 40 },
    capacity: 240,
    totalDelivered: 0,
  };
  tiles['1,0'].buildingId = timberYardId;

  // Regional Towns & dynamically sprouting villages
  const placeTownExactOrNear = (name: string, targetQ: number, targetR: number, preferredElev?: Elevation) => {
    const exact = tiles[hexKey(targetQ, targetR)];
    let bestTile: HexTile | null =
      exact && exact.elevation >= 1 && !exact.buildingId && exact.rails.length === 0 ? exact : null;
    if (!bestTile) {
      let bestDist = Infinity;
      for (const tile of Object.values(tiles)) {
        if (tile.elevation === 0 || tile.buildingId || tile.rails.length > 0) continue;
        if (hexDistance(0, 0, tile.q, tile.r) < 5) continue;
        if (preferredElev !== undefined && tile.elevation !== preferredElev) continue;
        const d = hexDistance(targetQ, targetR, tile.q, tile.r);
        if (d < bestDist) {
          bestDist = d;
          bestTile = tile;
        }
      }
    }
    if (!bestTile) {
      let bestDist = Infinity;
      for (const tile of Object.values(tiles)) {
        if (tile.elevation === 0 || tile.buildingId || tile.rails.length > 0) continue;
        if (hexDistance(0, 0, tile.q, tile.r) < 5) continue;
        const d = hexDistance(targetQ, targetR, tile.q, tile.r);
        if (d < bestDist) {
          bestDist = d;
          bestTile = tile;
        }
      }
    }
    if (!bestTile) return;
    bestTile.resource = 'none';
    const id = genId('bld');
    buildings[id] = {
      id,
      type: 'town',
      hexKey: bestTile.key,
      name,
      level: 1,
      storage: emptyStorage(),
      capacity: 500,
      totalDelivered: 0,
    };
    bestTile.buildingId = id;
  };

  placeTownExactOrNear('Oakhaven', 2, 3, 1);

  // Place iconic Alpine Ski Resort on nearest snowy peak (Elevation 3)
  let skiPeak: HexTile | null = null;
  let skiDist = Infinity;
  for (const tile of Object.values(tiles)) {
    if (tile.elevation !== 3 || tile.buildingId || tile.rails.length > 0) continue;
    const d = hexDistance(0, 0, tile.q, tile.r);
    if (d >= 6 && d < skiDist) {
      skiDist = d;
      skiPeak = tile;
    }
  }
  if (!skiPeak) {
    // Guarantee at least one crisp alpine peak near (8, -2) if procedural elevation rolled flat
    const fallbackPeak = tiles[hexKey(8, -2)];
    if (fallbackPeak && !fallbackPeak.buildingId && fallbackPeak.rails.length === 0) {
      fallbackPeak.elevation = 3;
      skiPeak = fallbackPeak;
    }
  }
  if (skiPeak) {
    skiPeak.resource = 'none';
    const skiId = genId('bld');
    buildings[skiId] = {
      id: skiId,
      type: 'ski_resort',
      hexKey: skiPeak.key,
      name: 'Frostpeak Ski Slopes',
      level: 1,
      storage: { ...emptyStorage(), passengers: 14 },
      capacity: 120,
      totalDelivered: 0,
    };
    skiPeak.buildingId = skiId;
  }

  const pendingVillages: PendingVillage[] = [
    { name: 'Cinderford', targetQ: -9, targetR: -5, preferredElev: 2 },
    { name: 'Highcrest', targetQ: 9, targetR: 7, preferredElev: 3 },
    { name: 'Ironridge', targetQ: -10, targetR: 9, preferredElev: 2 },
    { name: 'Pinehollow', targetQ: 10, targetR: -2, preferredElev: 1 },
  ];

  // Clean slate: player builds the first station, trains, tracks & mines via Quick-Start Guide
  const lines: Record<string, TrainLine> = {};
  const trains: Record<string, TrainState> = {};

  return {
    version: 1,
    seed,
    mapRadius,
    time: 0,
    speedMultiplier: 1,
    cash: 420,
    railworksId,
    tiles,
    buildings,
    lines,
    trains,
    milestones: createInitialMilestones(),
    activeMilestoneIndex: 0,
    unlocked: {
      steelRails: false,
      freight280: false,
    },
    stats: {
      deliveredToRailworks: emptyStorage(),
      deliveredToTowns: emptyStorage(),
      deliveredHighlandWater: 0,
      ingotsProduced: 0,
      platesProduced: 0,
      partsProduced: 0,
      totalCashEarned: 0,
      totalDeliveredAll: 0,
    },
    events: [],
    pendingVillages,
    nextVillageSpawnTime: 90,
    guideCompletedChapters: [],
    guideCompletedSteps: [],
    loanBalance: 0,
    loanInterestTimer: 0,
    unlockedHistoryMilestones: ['era_1804'],
    currentEraIndex: 0,
    highestDateUtcMs: Date.UTC(1804, 1, 21),
    yardWagons: [],
    worldEconomy: {
      priceMultiplier: 1,
      freightDemandMultiplier: 1,
      constructionCostMultiplier: 1,
      activeEvents: [],
    },
    introCompleted: false,
    lastSavedAtMs: 0,
    nextId,
  };
}
