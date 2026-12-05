export type CargoType = 'coal' | 'iron' | 'timber' | 'water' | 'ingots';

export type Elevation = 0 | 1 | 2 | 3;

export type ResourceNodeType = 'none' | 'coal' | 'iron' | 'forest';

export type BuildingType =
  | 'railworks'
  | 'coal_mine'
  | 'iron_mine'
  | 'lumber_camp'
  | 'water_pump'
  | 'train_stop'
  | 'coaling_tower'
  | 'water_tower'
  | 'depot'
  | 'storage_yard'
  | 'smelter'
  | 'town';

export type LocoType = 'tank_040' | 'freight_280';

export type WagonType = 'hopper' | 'flatbed' | 'tanker';

export type RailTier = 'iron' | 'steel';

export type RailKind = 'flat' | 'ramp' | 'bridge' | 'tunnel';

export interface RailConnection {
  portA: number;
  portB: number;
  elevA: number;
  elevB: number;
  kind: RailKind;
  tier: RailTier;
}

export interface HexTile {
  q: number;
  r: number;
  key: string;
  elevation: Elevation;
  resource: ResourceNodeType;
  resourceRichness: number;
  rails: RailConnection[];
  buildingId: string | null;
}

export interface Building {
  id: string;
  type: BuildingType;
  hexKey: string;
  name: string;
  level: 1 | 2 | 3;
  trackAxis?: number;
  storage: Record<CargoType, number>;
  capacity: number;
  totalDelivered: number;
}

export interface LineStop {
  buildingId: string;
  hexKey: string;
  action: 'load' | 'unload' | 'both' | 'refuel';
  cargoFilter: CargoType | 'any';
  waitMode: 'brief' | 'full' | 'empty';
}

export interface TrainLine {
  id: string;
  name: string;
  color: string;
  stops: LineStop[];
}

export interface WagonState {
  type: WagonType;
  cargo: CargoType | null;
  amount: number;
  capacity: number;
}

export interface PathStep {
  hexKey: string;
  inPort: number;
  outPort: number;
  elevIn: number;
  elevOut: number;
  length: number;
  reverseBefore?: boolean;
}

export interface TrailStep {
  hexKey: string;
  inPort: number;
  outPort: number;
  elevIn: number;
  elevOut: number;
  length: number;
}

export type TrainStatus =
  | 'running'
  | 'loading'
  | 'reversing'
  | 'waiting_signal'
  | 'stalled_coal'
  | 'stalled_water'
  | 'no_route'
  | 'idle';

export interface TrainState {
  id: string;
  name: string;
  locoType: LocoType;
  lineId: string | null;
  wagons: WagonState[];
  boilerLevel: 1 | 2;
  tenderLevel: 1 | 2;
  coal: number;
  maxCoal: number;
  water: number;
  maxWater: number;
  speed: number;
  maxSpeed: number;
  status: TrainStatus;
  waitTimer: number;
  currentStopIndex: number;
  path: PathStep[];
  pathIndex: number;
  segProgress: number;
  trail: TrailStep[];
  lastHexKey: string;
  lastInPort: number;
  lastOutPort: number;
  effort: number;
  wheelAngle: number;
}

export interface Milestone {
  id: string;
  title: string;
  description: string;
  targetType:
    | 'deliver_railworks_iron_timber'
    | 'deliver_town_cargo'
    | 'deliver_highland_water'
    | 'deliver_total_cargo'
    | 'earn_cash';
  targetAmount: number;
  currentAmount: number;
  rewardCash: number;
  rewardIron: number;
  rewardTimber: number;
  unlocks?: string;
  completed: boolean;
}

export interface SimEvent {
  id: number;
  type: 'cash' | 'stall' | 'milestone' | 'refuel' | 'delivery' | 'village';
  hexKey?: string;
  trainId?: string;
  text: string;
  amount?: number;
  time: number;
}

export interface PendingVillage {
  name: string;
  targetQ: number;
  targetR: number;
  preferredElev: Elevation;
}

export interface ResourceCost {
  cash: number;
  iron: number;
  timber: number;
}

export interface SimStats {
  deliveredToRailworks: Record<CargoType, number>;
  deliveredToTowns: Record<CargoType, number>;
  deliveredHighlandWater: number;
  ingotsProduced: number;
  totalCashEarned: number;
  totalDeliveredAll: number;
}

export interface GameState {
  version: number;
  seed: number;
  mapRadius: number;
  time: number;
  speedMultiplier: 0 | 1 | 2 | 4;
  cash: number;
  railworksId: string;
  tiles: Record<string, HexTile>;
  buildings: Record<string, Building>;
  lines: Record<string, TrainLine>;
  trains: Record<string, TrainState>;
  milestones: Milestone[];
  activeMilestoneIndex: number;
  unlocked: {
    steelRails: boolean;
    freight280: boolean;
  };
  stats: SimStats;
  events: SimEvent[];
  pendingVillages: PendingVillage[];
  nextVillageSpawnTime: number;
  guideCompletedChapters: number[];
  guideCompletedSteps: string[];
  nextId: number;
}

export const LOCO_SPECS: Record<
  LocoType,
  {
    label: string;
    cost: ResourceCost;
    mass: number;
    tractivePower: number;
    baseMaxSpeed: number;
    baseCoal: number;
    baseWater: number;
    coalBurnRate: number;
    waterBurnRate: number;
  }
> = {
  tank_040: {
    label: '0-4-0 Tank Engine',
    cost: { cash: 150, iron: 8, timber: 5 },
    mass: 18,
    tractivePower: 38,
    baseMaxSpeed: 1.55,
    baseCoal: 42,
    baseWater: 60,
    coalBurnRate: 0.42,
    waterBurnRate: 0.65,
  },
  freight_280: {
    label: '2-8-0 Mountain Freight',
    cost: { cash: 360, iron: 22, timber: 10 },
    mass: 32,
    tractivePower: 96,
    baseMaxSpeed: 1.38,
    baseCoal: 85,
    baseWater: 120,
    coalBurnRate: 0.72,
    waterBurnRate: 1.05,
  },
};

export const WAGON_SPECS: Record<
  WagonType,
  {
    label: string;
    cost: ResourceCost;
    emptyMass: number;
    capacity: number;
    allowedCargo: CargoType[];
  }
> = {
  hopper: {
    label: 'Open Hopper',
    cost: { cash: 35, iron: 3, timber: 2 },
    emptyMass: 5,
    capacity: 20,
    allowedCargo: ['coal', 'iron'],
  },
  flatbed: {
    label: 'Flatbed (Timber/Ingots)',
    cost: { cash: 35, iron: 2, timber: 3 },
    emptyMass: 4,
    capacity: 20,
    allowedCargo: ['timber', 'ingots'],
  },
  tanker: {
    label: 'Water Tanker',
    cost: { cash: 50, iron: 4, timber: 2 },
    emptyMass: 6,
    capacity: 30,
    allowedCargo: ['water'],
  },
};

export const BUILDING_SPECS: Record<
  BuildingType,
  {
    label: string;
    cost: ResourceCost;
    trackMounted: boolean;
    baseCapacity: number;
    description: string;
  }
> = {
  railworks: {
    label: 'Central Railworks',
    cost: { cash: 0, iron: 0, timber: 0 },
    trackMounted: true,
    baseCapacity: 400,
    description: 'Central hub storing Iron, Timber, Coal & Water for construction and refueling.',
  },
  coal_mine: {
    label: 'Coal Mine',
    cost: { cash: 90, iron: 4, timber: 6 },
    trackMounted: false,
    baseCapacity: 80,
    description: 'Extracts Coal from coal seams. Place adjacent to a Train Stop.',
  },
  iron_mine: {
    label: 'Iron Mine',
    cost: { cash: 110, iron: 4, timber: 8 },
    trackMounted: false,
    baseCapacity: 80,
    description: 'Extracts Iron Ore from ore veins. Place adjacent to a Train Stop.',
  },
  lumber_camp: {
    label: 'Lumber Camp',
    cost: { cash: 75, iron: 2, timber: 4 },
    trackMounted: false,
    baseCapacity: 80,
    description: 'Harvests Timber from forest hexes. Place adjacent to a Train Stop.',
  },
  water_pump: {
    label: 'Water Pump',
    cost: { cash: 85, iron: 5, timber: 4 },
    trackMounted: false,
    baseCapacity: 120,
    description: 'Pumps river water on shore hexes. Feeds adjacent Stops & Water Towers.',
  },
  train_stop: {
    label: 'Train Stop',
    cost: { cash: 55, iron: 2, timber: 5 },
    trackMounted: true,
    baseCapacity: 90,
    description: 'Loads & unloads cargo from adjacent Mines, Camps, Pumps, and Towns.',
  },
  coaling_tower: {
    label: 'Coaling Tower',
    cost: { cash: 75, iron: 4, timber: 5 },
    trackMounted: true,
    baseCapacity: 100,
    description: 'Refuels passing steam engines with Coal (and accepts Coal deliveries).',
  },
  water_tower: {
    label: 'Water Tower',
    cost: { cash: 70, iron: 4, timber: 5 },
    trackMounted: true,
    baseCapacity: 120,
    description: 'Refuels passing engines with Water. Refill highland towers with Water Tankers!',
  },
  depot: {
    label: 'Engine Depot',
    cost: { cash: 140, iron: 8, timber: 8 },
    trackMounted: true,
    baseCapacity: 100,
    description: 'Builds & spawns new trains, performs upgrades, and receives towed engines.',
  },
  storage_yard: {
    label: 'Storage Yard',
    cost: { cash: 70, iron: 4, timber: 6 },
    trackMounted: false,
    baseCapacity: 240,
    description: 'Stores Coal, Iron, Timber & Ingots beside Stops, Smelters, or Towns, and expands Railworks storage capacity.',
  },
  smelter: {
    label: 'Ingot Smelter',
    cost: { cash: 160, iron: 10, timber: 8 },
    trackMounted: false,
    baseCapacity: 120,
    description: 'Smelts 2 Iron + 1 Coal into high-value Steel Ingots to industrialize Towns via Flatbed wagons.',
  },
  town: {
    label: 'Town',
    cost: { cash: 0, iron: 0, timber: 0 },
    trackMounted: false,
    baseCapacity: 500,
    description: 'Pays Cash for Coal, Iron, Timber & Steel Ingots delivered to adjacent Train Stops.',
  },
};

export const RAIL_COSTS: Record<RailKind, ResourceCost> = {
  flat: { cash: 10, iron: 1, timber: 1 },
  ramp: { cash: 18, iron: 1, timber: 2 },
  bridge: { cash: 45, iron: 3, timber: 4 },
  tunnel: { cash: 75, iron: 5, timber: 2 },
};

export const STEEL_UPGRADE_COST: ResourceCost = { cash: 25, iron: 2, timber: 0 };

export const LINE_COLORS = [
  '#d9534f',
  '#2b7bba',
  '#e09f26',
  '#419b60',
  '#8c56b8',
  '#c96236',
  '#2d9c9c',
  '#b8477d',
];
