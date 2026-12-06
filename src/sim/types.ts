export type CargoType = 'coal' | 'iron' | 'timber' | 'water' | 'ingots' | 'plates' | 'parts';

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
  | 'rolling_mill'
  | 'machine_works'
  | 'town';

export type LocoType =
  | 'penydarren_1804'
  | 'locomotion_1825'
  | 'rocket_1829'
  | 'tank_040'
  | 'american_440'
  | 'freight_280'
  | 'pacific_462';

export type WagonType = 'hopper' | 'flatbed' | 'boxcar' | 'tanker';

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
  level: 1 | 2 | 3 | 4;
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
  | 'idle'
  | 'parked';

export interface TrainState {
  id: string;
  name: string;
  locoType: LocoType;
  lineId: string | null;
  wagons: WagonState[];
  boilerLevel: 1 | 2 | 3;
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
  liveryColor?: string;
  condition?: number;
  polished?: boolean;
  brakeLevel?: 1 | 2;
  parkedInYard?: boolean;
  yardBuildingId?: string;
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
  ingots?: number;
  plates?: number;
  parts?: number;
}

export interface SimStats {
  deliveredToRailworks: Record<CargoType, number>;
  deliveredToTowns: Record<CargoType, number>;
  deliveredHighlandWater: number;
  ingotsProduced: number;
  platesProduced: number;
  partsProduced: number;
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
  loanBalance: number;
  loanInterestTimer: number;
  unlockedHistoryMilestones: string[];
  currentEraIndex: number;
  highestDateUtcMs: number;
  platesStorageLevel?: number;
  partsStorageLevel?: number;
  yardWagons?: WagonType[];
  introCompleted: boolean;
  lastSavedAtMs: number;
  nextId: number;
}

export const LOCO_SPECS: Record<
  LocoType,
  {
    label: string;
    eraLabel: string;
    year: number;
    unlockYear: number;
    historicalBlurb: string;
    requiredTownLevel: 1 | 2 | 3 | 4;
    hasTender: boolean;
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
  penydarren_1804: {
    label: '1804 Pen-y-darren',
    eraLabel: '1804 · Trevithick Tramway Pioneer',
    year: 1804,
    unlockYear: 1804,
    historicalBlurb:
      'Feb 21, 1804 — Richard Trevithick’s high-pressure cast-iron engine with side flywheel & spur gears.',
    requiredTownLevel: 1,
    hasTender: false,
    cost: { cash: 115, iron: 6, timber: 6, plates: 2, parts: 2 },
    mass: 11,
    tractivePower: 26,
    baseMaxSpeed: 1.15,
    baseCoal: 32,
    baseWater: 46,
    coalBurnRate: 0.34,
    waterBurnRate: 0.52,
  },
  locomotion_1825: {
    label: '1825 Locomotion No. 1',
    eraLabel: '1825 · Stockton & Darlington',
    year: 1825,
    unlockYear: 1825,
    historicalBlurb:
      'Sep 27, 1825 — George & Robert Stephenson’s twin vertical-cylinder engine with overhead crosshead rods & coupling rods.',
    requiredTownLevel: 1,
    hasTender: true,
    cost: { cash: 165, iron: 8, timber: 6, ingots: 2, plates: 3, parts: 3 },
    mass: 15,
    tractivePower: 38,
    baseMaxSpeed: 1.42,
    baseCoal: 48,
    baseWater: 70,
    coalBurnRate: 0.4,
    waterBurnRate: 0.6,
  },
  rocket_1829: {
    label: '1829 Stephenson’s Rocket',
    eraLabel: '1829 · Rainhill Trials Winner',
    year: 1829,
    unlockYear: 1829,
    historicalBlurb:
      'Oct 1829 — Multi-tube boiler, blast pipe, canary-yellow livery & angled cylinders that defined modern steam.',
    requiredTownLevel: 1,
    hasTender: true,
    cost: { cash: 230, iron: 8, timber: 6, ingots: 4, plates: 4, parts: 3 },
    mass: 14,
    tractivePower: 46,
    baseMaxSpeed: 1.85,
    baseCoal: 54,
    baseWater: 78,
    coalBurnRate: 0.44,
    waterBurnRate: 0.64,
  },
  tank_040: {
    label: '0-4-0 Tank Engine',
    eraLabel: '1850 · Era 1 Starter Steam',
    year: 1850,
    unlockYear: 1804,
    historicalBlurb:
      'Compact side-tank industrial engine with crisp brass trim and enclosed cab.',
    requiredTownLevel: 1,
    hasTender: false,
    cost: { cash: 150, iron: 4, timber: 4, plates: 5, parts: 4 },
    mass: 18,
    tractivePower: 38,
    baseMaxSpeed: 1.55,
    baseCoal: 42,
    baseWater: 60,
    coalBurnRate: 0.42,
    waterBurnRate: 0.65,
  },
  american_440: {
    label: '4-4-0 American Mixed',
    eraLabel: '1855 · Foundry Town (Lv 2)',
    year: 1855,
    unlockYear: 1855,
    historicalBlurb:
      'Classic 19th-century diamond-stack 4-4-0 passenger and fast-freight workhorse.',
    requiredTownLevel: 2,
    hasTender: true,
    cost: { cash: 360, iron: 8, timber: 6, plates: 10, parts: 8 },
    mass: 24,
    tractivePower: 60,
    baseMaxSpeed: 1.95,
    baseCoal: 65,
    baseWater: 90,
    coalBurnRate: 0.56,
    waterBurnRate: 0.84,
  },
  freight_280: {
    label: '2-8-0 Mountain Freight',
    eraLabel: '1880 · Steel City (Lv 3)',
    year: 1880,
    unlockYear: 1880,
    historicalBlurb:
      'Heavy Consolidation 2-8-0 freight hauler built to conquer highland grades.',
    requiredTownLevel: 3,
    hasTender: true,
    cost: { cash: 520, iron: 12, timber: 8, plates: 16, parts: 12 },
    mass: 32,
    tractivePower: 104,
    baseMaxSpeed: 1.42,
    baseCoal: 90,
    baseWater: 130,
    coalBurnRate: 0.72,
    waterBurnRate: 1.05,
  },
  pacific_462: {
    label: '4-6-2 Pacific Express',
    eraLabel: '1901 · Metropolis (Lv 4)',
    year: 1901,
    unlockYear: 1901,
    historicalBlurb:
      'High-speed Victorian-turn express flagship built for continental trunk routes.',
    requiredTownLevel: 4,
    hasTender: true,
    cost: { cash: 760, iron: 16, timber: 8, plates: 24, parts: 18 },
    mass: 30,
    tractivePower: 88,
    baseMaxSpeed: 2.35,
    baseCoal: 100,
    baseWater: 145,
    coalBurnRate: 0.8,
    waterBurnRate: 1.15,
  },
};

export const WAGON_SPECS: Record<
  WagonType,
  {
    label: string;
    requiredTownLevel: 1 | 2;
    cost: ResourceCost;
    emptyMass: number;
    capacity: number;
    allowedCargo: CargoType[];
  }
> = {
  hopper: {
    label: 'Open Hopper',
    requiredTownLevel: 1,
    cost: { cash: 35, iron: 2, timber: 2, plates: 1, parts: 1 },
    emptyMass: 5,
    capacity: 20,
    allowedCargo: ['coal', 'iron'],
  },
  flatbed: {
    label: 'Flatbed (Timber/Ingots/Plates)',
    requiredTownLevel: 1,
    cost: { cash: 35, iron: 1, timber: 3, plates: 1, parts: 1 },
    emptyMass: 4,
    capacity: 20,
    allowedCargo: ['timber', 'ingots', 'plates'],
  },
  boxcar: {
    label: 'Industrial Boxcar (Ingots/Plates/Parts)',
    requiredTownLevel: 2,
    cost: { cash: 70, iron: 2, timber: 4, plates: 2, parts: 2 },
    emptyMass: 5,
    capacity: 25,
    allowedCargo: ['ingots', 'plates', 'parts'],
  },
  tanker: {
    label: 'Water Tanker',
    requiredTownLevel: 1,
    cost: { cash: 50, iron: 2, timber: 2, plates: 2, parts: 1 },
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
    requiredTownLevel?: 1 | 2 | 3 | 4;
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
    label: 'Engine Yard & Stalls',
    cost: { cash: 140, iron: 8, timber: 8 },
    trackMounted: true,
    baseCapacity: 100,
    description: 'Parks idle locomotives & spare wagons off the mainline, expands Stall capacity (upgradeable to Roundhouse), and launches Workshop builds.',
  },
  storage_yard: {
    label: 'Storage Yard',
    cost: { cash: 70, iron: 4, timber: 6 },
    trackMounted: false,
    baseCapacity: 240,
    description: 'Stores Coal, Iron, Timber, Ingots, Plates & Parts beside Stops, Workshops, or Towns.',
  },
  smelter: {
    label: 'Ingot Smelter',
    cost: { cash: 160, iron: 10, timber: 8 },
    trackMounted: false,
    baseCapacity: 120,
    description: 'Smelts 2 Iron + 1 Coal into high-value Steel Ingots to industrialize Towns via Flatbed wagons.',
  },
  rolling_mill: {
    label: 'Steel Rolling Mill',
    cost: { cash: 220, iron: 8, timber: 8, ingots: 4 },
    trackMounted: false,
    baseCapacity: 140,
    requiredTownLevel: 2,
    description: 'Rolls 2 Steel Ingots + 1 Coal into 2 Steel Plates for boilers, hulls, Steel Rails & City growth.',
  },
  machine_works: {
    label: 'Machine Works',
    cost: { cash: 280, iron: 10, timber: 10, plates: 4 },
    trackMounted: false,
    baseCapacity: 140,
    requiredTownLevel: 2,
    description: 'Machines 2 Steel Plates + 1 Ingot into 2 Machined Parts (wheels, axles & boilers) needed to build trains.',
  },
  town: {
    label: 'Town',
    cost: { cash: 0, iron: 0, timber: 0 },
    trackMounted: false,
    baseCapacity: 500,
    description: 'Pays Cash and industrializes from Lv 1 to Lv 4 when supplied with Freight, Ingots, Plates & Parts.',
  },
};

export const RAIL_COSTS: Record<RailKind, ResourceCost> = {
  flat: { cash: 10, iron: 1, timber: 1 },
  ramp: { cash: 18, iron: 1, timber: 2 },
  bridge: { cash: 45, iron: 3, timber: 4 },
  tunnel: { cash: 75, iron: 5, timber: 2 },
};

export const STEEL_UPGRADE_COST: ResourceCost = { cash: 25, iron: 1, timber: 0, plates: 1 };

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
