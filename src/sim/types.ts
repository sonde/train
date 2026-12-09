export type CargoType = 'coal' | 'iron' | 'timber' | 'water' | 'ingots' | 'plates' | 'parts' | 'passengers' | 'livestock';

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
  | 'signal_box'
  | 'cattle_ranch'
  | 'ski_resort'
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

export type WagonType = 'hopper' | 'flatbed' | 'coach' | 'livestock' | 'boxcar' | 'tanker';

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
  doubleTrack?: boolean;
}

export interface Building {
  id: string;
  type: BuildingType;
  hexKey: string;
  name: string;
  level: 1 | 2 | 3 | 4;
  trackAxis?: number;
  parallelTracks?: 1 | 2 | 3;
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
  platformLane?: number;
}

export interface TrailStep {
  hexKey: string;
  inPort: number;
  outPort: number;
  elevIn: number;
  elevOut: number;
  length: number;
  platformLane?: number;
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
  returningToYardId?: string | null;
  signalWaitSec?: number;
  /** Seconds spent stalled (out of coal/water) before automatic resupply from storage. */
  stallSec?: number;
  platformLane?: number;
  yieldingToHexKey?: string | null;
  lifetimeRevenue?: number;
  revenueLog?: Array<{ time: number; amount: number }>;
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
  coal?: number;
  ingots?: number;
  plates?: number;
  parts?: number;
}

export interface WorldEconomyState {
  priceMultiplier: number;
  freightDemandMultiplier: number;
  constructionCostMultiplier: number;
  activeEvents: Array<{ id: string; label: string; expiresAt?: number }>;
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
  eraUnlockedAtTime?: number;
  highestDateUtcMs: number;
  platesStorageLevel?: number;
  partsStorageLevel?: number;
  yardWagons?: WagonType[];
  worldEconomy?: WorldEconomyState;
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
    cost: { cash: 120, iron: 8, timber: 6, coal: 4 },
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
    cost: { cash: 190, iron: 12, timber: 8, coal: 8 },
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
    cost: { cash: 270, iron: 14, timber: 10, coal: 10 },
    mass: 14,
    tractivePower: 46,
    baseMaxSpeed: 1.85,
    baseCoal: 54,
    baseWater: 78,
    coalBurnRate: 0.44,
    waterBurnRate: 0.64,
  },
  tank_040: {
    label: '1845 0-4-0 Tank Engine',
    eraLabel: '1845 · Branch & Shunter Steam',
    year: 1845,
    unlockYear: 1845,
    historicalBlurb:
      'Compact side-tank industrial engine with crisp brass trim and enclosed cab, ideal for nimble branch traffic.',
    requiredTownLevel: 1,
    hasTender: false,
    cost: { cash: 240, iron: 16, timber: 8, coal: 12 },
    mass: 18,
    tractivePower: 42,
    baseMaxSpeed: 1.62,
    baseCoal: 48,
    baseWater: 66,
    coalBurnRate: 0.42,
    waterBurnRate: 0.65,
  },
  american_440: {
    label: '1855 4-4-0 American Mixed',
    eraLabel: '1855 · Victorian Trunk Lines',
    year: 1855,
    unlockYear: 1855,
    historicalBlurb:
      'Classic 19th-century diamond-stack 4-4-0 passenger and fast-freight workhorse.',
    requiredTownLevel: 2,
    hasTender: true,
    cost: { cash: 390, iron: 22, timber: 14, coal: 16 },
    mass: 24,
    tractivePower: 64,
    baseMaxSpeed: 2.0,
    baseCoal: 65,
    baseWater: 90,
    coalBurnRate: 0.56,
    waterBurnRate: 0.84,
  },
  freight_280: {
    label: '1880 2-8-0 Mountain Freight',
    eraLabel: '1880 · Bessemer Steel & Grades',
    year: 1880,
    unlockYear: 1880,
    historicalBlurb:
      'Heavy Consolidation 2-8-0 freight hauler built to conquer highland grades.',
    requiredTownLevel: 3,
    hasTender: true,
    cost: { cash: 560, iron: 32, timber: 16, coal: 24 },
    mass: 32,
    tractivePower: 108,
    baseMaxSpeed: 1.48,
    baseCoal: 90,
    baseWater: 130,
    coalBurnRate: 0.72,
    waterBurnRate: 1.05,
  },
  pacific_462: {
    label: '1901 4-6-2 Pacific Express',
    eraLabel: '1901 · Express Metropolis',
    year: 1901,
    unlockYear: 1901,
    historicalBlurb:
      'High-speed Victorian-turn express flagship built for continental passenger & trunk routes.',
    requiredTownLevel: 4,
    hasTender: true,
    cost: { cash: 820, iron: 42, timber: 20, coal: 32 },
    mass: 30,
    tractivePower: 92,
    baseMaxSpeed: 2.4,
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
    requiredEraIndex?: number;
    cost: ResourceCost;
    emptyMass: number;
    capacity: number;
    allowedCargo: CargoType[];
  }
> = {
  hopper: {
    label: 'Ore & Coal Hopper',
    requiredTownLevel: 1,
    cost: { cash: 35, iron: 3, timber: 2, coal: 1 },
    emptyMass: 5,
    capacity: 20,
    allowedCargo: ['coal', 'iron'],
  },
  flatbed: {
    label: 'Wood Flatbed',
    requiredTownLevel: 1,
    cost: { cash: 35, iron: 2, timber: 4, coal: 1 },
    emptyMass: 4,
    capacity: 20,
    allowedCargo: ['timber', 'ingots', 'plates'],
  },
  coach: {
    label: 'Passenger Coach',
    requiredTownLevel: 1,
    requiredEraIndex: 2,
    cost: { cash: 65, iron: 3, timber: 6, coal: 2 },
    emptyMass: 5,
    capacity: 20,
    allowedCargo: ['passengers'],
  },
  boxcar: {
    label: 'General Freight Boxcar',
    requiredTownLevel: 2,
    cost: { cash: 60, iron: 4, timber: 5, coal: 2 },
    emptyMass: 5,
    capacity: 25,
    allowedCargo: ['coal', 'iron', 'timber', 'ingots', 'plates', 'parts'],
  },
  tanker: {
    label: 'Water Tanker',
    requiredTownLevel: 1,
    cost: { cash: 45, iron: 3, timber: 2, coal: 1 },
    emptyMass: 6,
    capacity: 30,
    allowedCargo: ['water'],
  },
  livestock: {
    label: 'Cattle Car (Livestock)',
    requiredTownLevel: 1,
    requiredEraIndex: 3,
    cost: { cash: 55, iron: 2, timber: 6, coal: 1 },
    emptyMass: 5,
    capacity: 18,
    allowedCargo: ['livestock'],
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
    requiredEraIndex?: number;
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
  signal_box: {
    label: 'Signal Box',
    cost: { cash: 45, iron: 3, timber: 4 },
    trackMounted: true,
    baseCapacity: 0,
    requiredEraIndex: 3,
    description: 'Mechanical Semaphore Signal Box. Splits long single-track corridors into shorter blocks so multiple trains flow smoothly.',
  },
  cattle_ranch: {
    label: 'Cattle Ranch',
    cost: { cash: 95, iron: 2, timber: 8 },
    trackMounted: false,
    baseCapacity: 80,
    requiredEraIndex: 3,
    description: 'Raises Cattle on open green pasture (Elevation 1). Haul Livestock to Towns in Cattle Cars for rich cash & fast city growth.',
  },
  ski_resort: {
    label: 'Alpine Ski Resort',
    cost: { cash: 180, iron: 6, timber: 14, coal: 4 },
    trackMounted: false,
    baseCapacity: 120,
    requiredEraIndex: 4,
    description: 'Highland snow-peak resort (Elevation 3). Delivers lucrative round-trip Alpine Passenger Express fares!',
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
  ramp: { cash: 18, iron: 1, timber: 2, coal: 1 },
  bridge: { cash: 45, iron: 3, timber: 4, coal: 1 },
  tunnel: { cash: 75, iron: 5, timber: 2, coal: 3 },
};

export const STEEL_UPGRADE_COST: ResourceCost = { cash: 25, iron: 2, timber: 0, coal: 2 };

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
