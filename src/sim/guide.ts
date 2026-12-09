import { computeTrainComposeCost, findAdjacentTrackForStop, getAdjacentBuildings, getHighestTownLevel } from './economy';
import { hexDistance, hexNeighbors } from './hex';
import { getRailworksConnectedHexes } from './trackBuilder';
import { diagnoseLineConnectivity } from './trains';
import { BUILDING_SPECS, Building, BuildingType, GameState, RAIL_COSTS, ResourceCost } from './types';
import { STARTER_COAL_HEX, STARTER_FOREST_HEX, STARTER_IRON_HEX } from './worldGen';

export type GuideActionKind =
  | 'focus'
  | 'city_view'
  | 'build_first_station'
  | 'track'
  | 'steel_rail'
  | 'fleet_flatbed'
  | 'fleet'
  | 'lines'
  | 'build_stop'
  | 'build_coal_mine'
  | 'build_iron_mine'
  | 'build_lumber_camp'
  | 'build_signal_box'
  | 'build_cattle_ranch'
  | 'build_ski_resort'
  | 'build_smelter'
  | 'build_rolling_mill'
  | 'build_machine_works'
  | 'build_storage'
  | 'train_select'
  | 'trigger_unveiling';

export interface GuideStep {
  id: string;
  label: string;
  done: boolean;
  focusHexKey?: string;
  frameHexKeys?: string[];
  highlightTool?: 'track' | 'build' | 'lines' | 'fleet' | 'workshop' | 'city' | 'steel';
  highlightBuildType?: BuildingType;
  requiredCost?: ResourceCost;
  actionKind: GuideActionKind;
  actionLabel: string;
}

export interface GuideChapter {
  index: number;
  title: string;
  subtitle: string;
  steps: GuideStep[];
  completed: boolean;
}

export interface GuideSnapshot {
  chapters: GuideChapter[];
  activeChapterIndex: number;
  activeChapter: GuideChapter;
  allComplete: boolean;
}

export const CHAPTER_REWARD_CASH = 120;

export const STEP_REWARDS: Record<string, { cash: number; iron?: number; timber?: number; coal?: number; label: string }> = {
  ch1_millbrook_stop: { cash: 25, label: 'Town Station Grant' },
  ch1_connect_timber_yard: { cash: 40, label: 'Sleepers Yard Connection Grant' },
  ch1_coal_track: { cash: 45, label: 'Coalfield Track Grant' },
  ch1_coal_stop: { cash: 45, label: 'Coal Siding Grant' },
  ch1_coal_mine: { cash: 40, label: 'Mining Permit Grant' },
  ch1_first_train: { cash: 45, label: 'Locomotive Charter Grant' },
  ch2_connect_iron_yard: { cash: 40, label: 'Iron Yard Connection Grant' },
  ch2_iron_track: { cash: 35, label: 'Iron Spur Track Grant' },
  ch2_iron_stop: { cash: 45, timber: 8, label: 'Iron Siding Wood Grant' },
  ch2_iron_mine: { cash: 50, coal: 6, label: 'Ore Charter Grant' },
  ch2_iron_line: { cash: 65, timber: 10, label: 'Ore Freight Contract' },
  ch2_timber_track: { cash: 35, label: 'Forest Spur Track Grant' },
  ch2_timber_stop: { cash: 45, iron: 8, label: 'Forest Siding Grant' },
  ch2_lumber_camp: { cash: 45, label: 'Timber Permit Grant' },
  ch2_lumber_line: { cash: 65, coal: 6, label: 'Wood Supply Contract' },
  ch2_unveil_1825: { cash: 90, iron: 8, timber: 8, label: 'Locomotion Era Bonus' },
  ch3_unveil_1829: { cash: 100, iron: 8, timber: 8, coal: 6, label: 'Rainhill Trials Bonus' },
  ch3_second_train: { cash: 95, label: 'Second Locomotive Grant' },
  ch4_bridge: { cash: 90, timber: 10, label: 'River Bridge Engineering Grant' },
  ch4_village_track: { cash: 60, label: 'Village Track Grant' },
  ch4_village_stop: { cash: 75, iron: 6, label: 'Regional Village Charter' },
  ch4_passenger_line: { cash: 130, coal: 6, label: 'Passenger Coach Franchise' },
  ch4_unveil_1845: { cash: 140, iron: 10, timber: 10, label: 'Branch Steam Grant' },
  ch5_signal_box: { cash: 85, iron: 6, label: 'Semaphore Signal Bonus' },
  ch5_cattle_ranch: { cash: 95, timber: 8, label: 'Pasture Ranch Permit' },
  ch5_cattle_train: { cash: 145, label: 'Livestock Express Charter' },
  ch5_unveil_1855: { cash: 160, iron: 12, timber: 12, label: 'Trunk Line Grant' },
  ch6_ramp: { cash: 120, timber: 12, label: 'Grade Climbing Grant' },
  ch6_tunnel: { cash: 180, iron: 12, coal: 8, label: 'Mountain Tunnel Award' },
  ch6_ski_express: { cash: 220, label: 'Alpine Ski Express Charter' },
  ch6_unveil_1880: { cash: 220, iron: 14, coal: 10, label: 'Bessemer Steel Grant' },
  ch7_steel_rails: { cash: 200, iron: 14, label: 'Steel Trunkline Bonus' },
  ch7_metropolis: { cash: 300, label: 'Metropolitan Civic Grant' },
  ch7_unveil_1901: { cash: 200, label: 'Pacific Unveiling Bonus' },
};

function findNearestDepositHex(state: GameState, resource: 'iron' | 'forest' | 'coal'): string | undefined {
  let bestKey: string | undefined;
  let bestDist = Infinity;
  for (const tile of Object.values(state.tiles)) {
    if (tile.buildingId || tile.resource !== resource) continue;
    const d = hexDistance(0, 0, tile.q, tile.r);
    if (d < bestDist) {
      bestDist = d;
      bestKey = tile.key;
    }
  }
  return bestKey;
}

function isBuildingConnectedToRailworks(
  state: GameState,
  rwHexes: Set<string>,
  bld: Building
): boolean {
  if (rwHexes.has(bld.hexKey)) return true;
  const tile = state.tiles[bld.hexKey];
  if (!tile) return false;
  return hexNeighbors(tile.q, tile.r).some((nb) => rwHexes.has(nb.key));
}

function findStopHexForExtractor(state: GameState, extractorType: 'coal_mine' | 'iron_mine' | 'lumber_camp'): string | undefined {
  for (const bld of Object.values(state.buildings)) {
    if (bld.type !== extractorType) continue;
    const adjStop = getAdjacentBuildings(state, bld.hexKey).find((b) => b.type === 'train_stop');
    if (adjStop) return adjStop.hexKey;
  }
  return undefined;
}

function isDepositServedByRunningLine(
  state: GameState,
  rwHexes: Set<string>,
  linesWithTrains: Set<string>,
  extractorType: 'coal_mine' | 'iron_mine' | 'lumber_camp' | 'cattle_ranch'
): boolean {
  for (const bld of Object.values(state.buildings)) {
    if (bld.type !== extractorType) continue;
    const adjStops = getAdjacentBuildings(state, bld.hexKey).filter(
      (b) => b.type === 'train_stop' && rwHexes.has(b.hexKey)
    );
    for (const stop of adjStops) {
      for (const line of Object.values(state.lines)) {
        if (!linesWithTrains.has(line.id) || line.stops.length < 2) continue;
        if (line.stops.some((s) => s.buildingId === stop.id) && diagnoseLineConnectivity(state, line).ok) {
          return true;
        }
      }
    }
  }
  return false;
}

function findDepositHexWithConnectedStop(
  state: GameState,
  rwHexes: Set<string>,
  resource: 'coal' | 'iron' | 'forest'
): string | undefined {
  for (const tile of Object.values(state.tiles)) {
    const bld = tile.buildingId ? state.buildings[tile.buildingId] : null;
    const matchesRes =
      tile.resource === resource ||
      (resource === 'coal' && bld?.type === 'coal_mine') ||
      (resource === 'iron' && bld?.type === 'iron_mine') ||
      (resource === 'forest' && bld?.type === 'lumber_camp');
    if (!matchesRes) continue;
    const adjStop = getAdjacentBuildings(state, tile.key).find(
      (b) => b.type === 'train_stop' && rwHexes.has(b.hexKey)
    );
    if (adjStop) return tile.key;
  }
  return undefined;
}

export function evaluateGuide(state: GameState): GuideSnapshot {
  const rwHexes = getRailworksConnectedHexes(state);
  const allBuildings = Object.values(state.buildings);
  const allLines = Object.values(state.lines);
  const allTrains = Object.values(state.trains);

  const millbrook =
    allBuildings.find((b) => b.type === 'town' && b.name === 'Millbrook') ??
    allBuildings.find((b) => b.type === 'town');

  const linesWithTrains = new Set(
    allTrains.map((t) => t.lineId).filter((id): id is string => Boolean(id))
  );

  // --- Chapter 1: From-Scratch Quick Start ---
  const millbrookStop = millbrook
    ? getAdjacentBuildings(state, millbrook.hexKey).find((b) => b.type === 'train_stop')
    : undefined;
  const millbrookHasStop = Boolean(millbrookStop);
  const hubStopHex = millbrookStop?.hexKey ?? '0,-1';
  const hasBoughtFirstTrain = allTrains.length >= 1;

  const ironYard = allBuildings.find((b) => b.type === 'storage_yard' && b.name === 'Iron Rail Storage');
  const sleepersYard = allBuildings.find((b) => b.type === 'storage_yard' && b.name === 'Railway Sleepers Yard');
  const ironYardConnected = !ironYard || isBuildingConnectedToRailworks(state, rwHexes, ironYard);
  const sleepersYardConnected = !sleepersYard || isBuildingConnectedToRailworks(state, rwHexes, sleepersYard);

  const nearestCoal = findNearestDepositHex(state, 'coal');
  const nearestIron = findNearestDepositHex(state, 'iron');
  const nearestForest = findNearestDepositHex(state, 'forest');
  const firstBuiltExtractor = allBuildings.find(
    (b) => b.type === 'coal_mine' || b.type === 'iron_mine' || b.type === 'lumber_camp'
  );
  const connectedCoalDeposit = findDepositHexWithConnectedStop(state, rwHexes, 'coal');
  const connectedIronDeposit = findDepositHexWithConnectedStop(state, rwHexes, 'iron');
  const connectedForestDeposit = findDepositHexWithConnectedStop(state, rwHexes, 'forest');
  const firstDepositStopDone = Boolean(
    connectedCoalDeposit || connectedIronDeposit || connectedForestDeposit
  );

  const pickClosestDeposit = (): string | undefined => {
    const candidates = [nearestIron, nearestCoal, nearestForest].filter((k): k is string => Boolean(k));
    if (candidates.length === 0) return undefined;
    candidates.sort((a, b) => {
      const ta = state.tiles[a]!;
      const tb = state.tiles[b]!;
      return hexDistance(0, 0, ta.q, ta.r) - hexDistance(0, 0, tb.q, tb.r);
    });
    return candidates[0];
  };

  const firstDepositTarget =
    firstBuiltExtractor?.hexKey ??
    connectedCoalDeposit ??
    connectedIronDeposit ??
    connectedForestDeposit ??
    (state.tiles[STARTER_COAL_HEX] && !state.tiles[STARTER_COAL_HEX].buildingId && state.tiles[STARTER_COAL_HEX].resource === 'coal'
      ? STARTER_COAL_HEX
      : pickClosestDeposit());

  const connectedDepositTrackHex = firstDepositTarget
    ? findAdjacentTrackForStop(state, firstDepositTarget, rwHexes) ?? undefined
    : undefined;
  const firstDepositTrackDone = Boolean(connectedDepositTrackHex || firstDepositStopDone);

  const hasFirstRunningLine = allLines.some(
    (l) => l.stops.length >= 2 && linesWithTrains.has(l.id) && diagnoseLineConnectivity(state, l).ok
  );

  const firstStationCost: ResourceCost = {
    cash: RAIL_COSTS.flat.cash + BUILDING_SPECS.train_stop.cost.cash,
    iron: RAIL_COSTS.flat.iron + BUILDING_SPECS.train_stop.cost.iron,
    timber: RAIL_COSTS.flat.timber + BUILDING_SPECS.train_stop.cost.timber,
    coal: (RAIL_COSTS.flat.coal ?? 0) + (BUILDING_SPECS.train_stop.cost.coal ?? 0),
  };

  const ch1Steps: GuideStep[] = [
    {
      id: 'ch1_millbrook_stop',
      label: 'Build Train Station in Millbrook',
      done: millbrookHasStop,
      focusHexKey: millbrook?.hexKey ?? '0,0',
      highlightTool: 'build',
      highlightBuildType: 'train_stop',
      requiredCost: firstStationCost,
      actionKind: 'build_first_station',
      actionLabel: 'Build Millbrook Station',
    },
    {
      id: 'ch1_connect_timber_yard',
      label: 'Lay Track past Sleepers Yard',
      done: sleepersYardConnected,
      focusHexKey: sleepersYard?.hexKey ?? '1,0',
      frameHexKeys: [hubStopHex, sleepersYard?.hexKey ?? '1,0'],
      highlightTool: 'track',
      requiredCost: RAIL_COSTS.flat,
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
    {
      id: 'ch1_coal_track',
      label: 'Lay Track beside Coal Deposit',
      done: firstDepositTrackDone,
      focusHexKey: firstDepositTarget,
      frameHexKeys: firstDepositTarget ? [hubStopHex, firstDepositTarget] : undefined,
      highlightTool: 'track',
      requiredCost: {
        cash: RAIL_COSTS.flat.cash * 2,
        iron: RAIL_COSTS.flat.iron * 2,
        timber: RAIL_COSTS.flat.timber * 2,
        coal: (RAIL_COSTS.flat.coal ?? 0) * 2,
      },
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
    {
      id: 'ch1_coal_stop',
      label: 'Build Station beside Coal Deposit',
      done: firstDepositStopDone,
      focusHexKey: connectedDepositTrackHex ?? firstDepositTarget,
      highlightTool: 'build',
      highlightBuildType: 'train_stop',
      requiredCost: BUILDING_SPECS.train_stop.cost,
      actionKind: 'build_stop',
      actionLabel: 'Build Station',
    },
    {
      id: 'ch1_coal_mine',
      label: 'Build Coal Mine on the Deposit',
      done: Boolean(firstBuiltExtractor),
      focusHexKey: firstDepositTarget,
      highlightTool: 'build',
      highlightBuildType: 'coal_mine',
      requiredCost: BUILDING_SPECS.coal_mine.cost,
      actionKind: 'build_coal_mine',
      actionLabel: 'Build Mine',
    },
    {
      id: 'ch1_first_train',
      label: 'Buy Starter Train (Hopper + Flatbed)',
      done: hasBoughtFirstTrain,
      highlightTool: 'fleet',
      requiredCost: computeTrainComposeCost('penydarren_1804', ['hopper', 'flatbed']),
      actionKind: 'fleet_flatbed',
      actionLabel: 'Buy Train',
    },
    {
      id: 'ch1_first_line',
      label: 'Start your first Coal Line',
      done: hasFirstRunningLine,
      focusHexKey: firstDepositTarget ?? millbrook?.hexKey,
      highlightTool: 'lines',
      actionKind: 'lines',
      actionLabel: 'Start Line',
    },
  ];

  // --- Chapter 2: Iron Ore, Timber & Foundry Town (Lv 2) ---
  const ironMines = allBuildings.filter((b) => b.type === 'iron_mine');
  const lumberCamps = allBuildings.filter((b) => b.type === 'lumber_camp');

  const ironTargetHex =
    connectedIronDeposit ??
    ironMines[0]?.hexKey ??
    (state.tiles[STARTER_IRON_HEX] && !state.tiles[STARTER_IRON_HEX].buildingId && state.tiles[STARTER_IRON_HEX].resource === 'iron'
      ? STARTER_IRON_HEX
      : nearestIron);
  const ironStopHex = findStopHexForExtractor(state, 'iron_mine') ?? (connectedIronDeposit ? findAdjacentTrackForStop(state, connectedIronDeposit, rwHexes) ?? undefined : undefined);
  const ironTrackHex = ironTargetHex ? findAdjacentTrackForStop(state, ironTargetHex, rwHexes) ?? undefined : undefined;
  const ironStopDone = Boolean(connectedIronDeposit);
  const ironTrackDone = Boolean(ironTrackHex || ironStopDone);
  const ironMineDone = ironMines.length >= 1;
  const ironServedByLine = isDepositServedByRunningLine(state, rwHexes, linesWithTrains, 'iron_mine');

  const forestTargetHex =
    connectedForestDeposit ??
    lumberCamps[0]?.hexKey ??
    (state.tiles[STARTER_FOREST_HEX] && !state.tiles[STARTER_FOREST_HEX].buildingId && state.tiles[STARTER_FOREST_HEX].resource === 'forest'
      ? STARTER_FOREST_HEX
      : nearestForest);
  const timberStopHex = findStopHexForExtractor(state, 'lumber_camp');
  const timberTrackHex = forestTargetHex ? findAdjacentTrackForStop(state, forestTargetHex, rwHexes) ?? undefined : undefined;
  const timberStopDone = Boolean(connectedForestDeposit);
  const timberTrackDone = Boolean(timberTrackHex || timberStopDone);
  const timberServedByLine = isDepositServedByRunningLine(state, rwHexes, linesWithTrains, 'lumber_camp');
  const maxTownLv = getHighestTownLevel(state);

  const eraIdx = state.currentEraIndex ?? 0;
  const ch2Steps: GuideStep[] = [
    {
      id: 'ch2_connect_iron_yard',
      label: 'Lay Track past Iron Rail Storage (-1,-2)',
      done: ironYardConnected,
      focusHexKey: ironYard?.hexKey ?? '-1,-2',
      frameHexKeys: [hubStopHex, ironYard?.hexKey ?? '-1,-2'],
      highlightTool: 'track',
      requiredCost: RAIL_COSTS.flat,
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
    {
      id: 'ch2_iron_track',
      label: 'Lay Track beside Iron Ore Deposit',
      done: ironTrackDone,
      focusHexKey: ironTargetHex,
      frameHexKeys: ironTargetHex ? [hubStopHex, ironTargetHex] : undefined,
      highlightTool: 'track',
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
    {
      id: 'ch2_iron_stop',
      label: 'Build Train Station beside Iron Ore',
      done: ironStopDone,
      focusHexKey: ironTrackHex ?? ironTargetHex,
      highlightTool: 'build',
      highlightBuildType: 'train_stop',
      actionKind: 'build_stop',
      actionLabel: 'Build Station',
    },
    {
      id: 'ch2_iron_mine',
      label: 'Build Iron Mine on the Ore deposit',
      done: ironMineDone,
      focusHexKey: ironTargetHex,
      highlightTool: 'build',
      highlightBuildType: 'iron_mine',
      actionKind: 'build_iron_mine',
      actionLabel: 'Build Mine',
    },
    {
      id: 'ch2_unveil_1825',
      label: 'Hold 1825 Grand Unveiling (unlocks Locomotion No. 1)',
      done: eraIdx >= 1,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'trigger_unveiling',
      actionLabel: 'Grand Unveiling',
    },
    {
      id: 'ch2_iron_line',
      label:
        allTrains.length < 2 && eraIdx >= 1
          ? 'Commission Locomotion No. 1 onto your Iron Ore Line'
          : 'Add Ore Station to a Freight Line',
      done: ironServedByLine,
      focusHexKey: ironStopHex ?? ironTargetHex,
      highlightTool: allTrains.length < 2 && eraIdx >= 1 ? 'fleet' : 'lines',
      actionKind: allTrains.length < 2 && eraIdx >= 1 ? 'fleet' : 'lines',
      actionLabel: allTrains.length < 2 && eraIdx >= 1 ? 'Open Trains' : 'Open Lines',
    },
    {
      id: 'ch2_timber_track',
      label: 'Lay Track beside Forest Wood',
      done: timberTrackDone,
      focusHexKey: forestTargetHex,
      frameHexKeys: forestTargetHex ? [hubStopHex, forestTargetHex] : undefined,
      highlightTool: 'track',
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
    {
      id: 'ch2_timber_stop',
      label: 'Build Train Station beside Forest',
      done: timberStopDone,
      focusHexKey: timberTrackHex ?? forestTargetHex,
      highlightTool: 'build',
      highlightBuildType: 'train_stop',
      actionKind: 'build_stop',
      actionLabel: 'Build Station',
    },
    {
      id: 'ch2_lumber_camp',
      label: 'Build Lumber Camp in the Forest',
      done: lumberCamps.length >= 1,
      focusHexKey: forestTargetHex,
      highlightTool: 'build',
      highlightBuildType: 'lumber_camp',
      actionKind: 'build_lumber_camp',
      actionLabel: 'Build Camp',
    },
    {
      id: 'ch2_lumber_line',
      label: 'Start a Wood Freight Line',
      done: timberServedByLine,
      focusHexKey: timberStopHex ?? forestTargetHex,
      highlightTool: 'lines',
      actionKind: 'lines',
      actionLabel: 'Open Lines',
    },
    {
      id: 'ch2_town_lv2',
      label: `Grow Millbrook to Lv 2 Foundry Town (${Math.min(50, Math.floor(millbrook?.totalDelivered ?? 0))}/50)`,
      done: maxTownLv >= 2,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
  ];

  // --- Chapter 3: Rainhill Express & 3-Loco Fleet ---
  const ch3Steps: GuideStep[] = [
    {
      id: 'ch3_second_train',
      label: 'Operate 2 Distinct Steam Trains (Pen-y-darren + Locomotion No. 1)',
      done: allTrains.length >= 2,
      highlightTool: 'fleet',
      actionKind: 'fleet',
      actionLabel: 'Open Trains',
    },
    {
      id: 'ch3_unveil_1829',
      label: 'Hold 1829 Rainhill Trials Unveiling (unlocks Rocket & Coaches)',
      done: eraIdx >= 2,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'trigger_unveiling',
      actionLabel: 'Grand Unveiling',
    },
    {
      id: 'ch3_third_train',
      label: 'Commission 1829 Rocket as your 3rd Train',
      done: allTrains.length >= 3,
      highlightTool: 'fleet',
      actionKind: 'fleet',
      actionLabel: 'Open Trains',
    },
  ];

  // --- Chapter 4: River Bridges, Nearest Village & Passenger Express ---
  const allTiles = Object.values(state.tiles);
  const hasBridge = allTiles.some((t) => t.rails.some((r) => r.kind === 'bridge'));
  const nearestRiver = allTiles
    .filter((t) => t.elevation === 0 && !t.buildingId)
    .sort((a, b) => hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r))[0];

  const otherTowns = allBuildings
    .filter((b) => b.type === 'town' && b.id !== state.railworksId)
    .sort((a, b) => {
      const ta = state.tiles[a.hexKey];
      const tb = state.tiles[b.hexKey];
      return (ta ? hexDistance(0, 0, ta.q, ta.r) : 99) - (tb ? hexDistance(0, 0, tb.q, tb.r) : 99);
    });
  const closestVillage = otherTowns[0];
  const villageStopDone = otherTowns.some((town) =>
    getAdjacentBuildings(state, town.hexKey).some((b) => b.type === 'train_stop' && rwHexes.has(b.hexKey))
  );
  const villageTrackHex = closestVillage ? findAdjacentTrackForStop(state, closestVillage.hexKey, rwHexes) ?? undefined : undefined;
  const villageTrackDone = Boolean(
    villageStopDone ||
      otherTowns.some((town) => Boolean(findAdjacentTrackForStop(state, town.hexKey, rwHexes)))
  );
  const hasPassengerExpress = allTrains.some((t) => {
    if (!t.lineId || !t.wagons.some((w) => w.type === 'coach')) return false;
    const line = state.lines[t.lineId];
    if (!line || line.stops.length < 2 || !diagnoseLineConnectivity(state, line).ok) return false;
    const townStopCount = line.stops.filter((s) =>
      getAdjacentBuildings(state, s.hexKey).some((b) => b.type === 'town' || b.type === 'ski_resort')
    ).length;
    return townStopCount >= 2;
  });

  const ch4Steps: GuideStep[] = [
    {
      id: 'ch4_bridge',
      label: 'Build a Timber/Iron Bridge across a River hex',
      done: hasBridge,
      focusHexKey: nearestRiver?.key ?? hubStopHex,
      frameHexKeys: nearestRiver ? [hubStopHex, nearestRiver.key] : undefined,
      highlightTool: 'track',
      requiredCost: RAIL_COSTS.bridge,
      actionKind: 'track',
      actionLabel: 'Lay Bridge',
    },
    {
      id: 'ch4_village_track',
      label: `Lay Track beside ${closestVillage?.name ?? 'nearest Village'}`,
      done: villageTrackDone,
      focusHexKey: closestVillage?.hexKey,
      frameHexKeys: closestVillage ? [hubStopHex, closestVillage.hexKey] : undefined,
      highlightTool: 'track',
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
    {
      id: 'ch4_village_stop',
      label: `Build Train Station at ${closestVillage?.name ?? 'nearest Village'}`,
      done: villageStopDone,
      focusHexKey: villageTrackHex ?? closestVillage?.hexKey,
      highlightTool: 'build',
      highlightBuildType: 'train_stop',
      actionKind: 'build_stop',
      actionLabel: 'Build Station',
    },
    {
      id: 'ch4_passenger_line',
      label: 'Run a Passenger Coach Express linking 2 Towns',
      done: hasPassengerExpress,
      focusHexKey: closestVillage?.hexKey ?? hubStopHex,
      highlightTool: 'fleet',
      actionKind: 'fleet',
      actionLabel: 'Open Trains',
    },
    {
      id: 'ch4_unveil_1845',
      label: 'Hold 1845 Branch Steam Unveiling (unlocks Signals & Cattle Cars)',
      done: eraIdx >= 3,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'trigger_unveiling',
      actionLabel: 'Grand Unveiling',
    },
  ];

  // --- Chapter 5: Semaphore Signals & Cattle Transport ---
  const signalBoxes = allBuildings.filter((b) => b.type === 'signal_box');
  const cattleRanches = allBuildings.filter((b) => b.type === 'cattle_ranch');
  const openPastureHex = allTiles
    .filter((t) => t.elevation === 1 && t.resource === 'none' && !t.buildingId && t.rails.length === 0 && hexDistance(0, 0, t.q, t.r) >= 2)
    .sort((a, b) => {
      const aAdjTrack = hexNeighbors(a.q, a.r).some((nb) => rwHexes.has(nb.key)) ? 0 : 1;
      const bAdjTrack = hexNeighbors(b.q, b.r).some((nb) => rwHexes.has(nb.key)) ? 0 : 1;
      if (aAdjTrack !== bAdjTrack) return aAdjTrack - bAdjTrack;
      return hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r);
    })[0];
  const openTrackHex = allTiles.find(
    (t) => t.rails.length === 1 && t.rails[0].kind === 'flat' && !t.buildingId && rwHexes.has(t.key)
  );
  const cattleServed =
    isDepositServedByRunningLine(state, rwHexes, linesWithTrains, 'cattle_ranch') ||
    allTrains.some((t) => t.lineId && t.wagons.some((w) => w.type === 'livestock'));

  const ch5Steps: GuideStep[] = [
    {
      id: 'ch5_signal_box',
      label: 'Place a Semaphore Signal Box on a flat mainline track',
      done: signalBoxes.length >= 1,
      focusHexKey: openTrackHex?.key ?? hubStopHex,
      highlightTool: 'build',
      highlightBuildType: 'signal_box',
      requiredCost: BUILDING_SPECS.signal_box.cost,
      actionKind: 'build_signal_box',
      actionLabel: 'Build Signal Box',
    },
    {
      id: 'ch5_cattle_ranch',
      label: 'Build a Cattle Ranch on green pasture beside a Station',
      done: cattleRanches.length >= 1,
      focusHexKey: cattleRanches[0]?.hexKey ?? openPastureHex?.key,
      highlightTool: 'build',
      highlightBuildType: 'cattle_ranch',
      requiredCost: BUILDING_SPECS.cattle_ranch.cost,
      actionKind: 'build_cattle_ranch',
      actionLabel: 'Build Ranch',
    },
    {
      id: 'ch5_cattle_train',
      label: 'Haul Livestock to Town using Cattle Cars',
      done: cattleServed,
      focusHexKey: cattleRanches[0]?.hexKey ?? openPastureHex?.key,
      highlightTool: 'fleet',
      actionKind: 'fleet',
      actionLabel: 'Open Trains',
    },
    {
      id: 'ch5_unveil_1855',
      label: 'Hold 1855 Trunk Lines Unveiling (unlocks Tunnels & Ski Express)',
      done: eraIdx >= 4,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'trigger_unveiling',
      actionLabel: 'Grand Unveiling',
    },
  ];

  // --- Chapter 6: Mountain Ramps, Rock Tunnels & Alpine Ski Express ---
  const hasRamp = allTiles.some((t) => t.rails.some((r) => r.kind === 'ramp'));
  const hasTunnel = allTiles.some((t) => t.rails.some((r) => r.kind === 'tunnel'));
  const skiResort = allBuildings.find((b) => b.type === 'ski_resort');
  const nearestHill = allTiles
    .filter((t) => t.elevation === 2 && !t.buildingId)
    .sort((a, b) => hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r))[0];
  const nearestPeak = allTiles
    .filter((t) => t.elevation === 3 && !t.buildingId)
    .sort((a, b) => hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r))[0];
  const skiConnectedAndServed = Boolean(
    skiResort &&
      (skiResort.totalDelivered > 0 ||
        getAdjacentBuildings(state, skiResort.hexKey).some(
          (stop) =>
            stop.type === 'train_stop' &&
            rwHexes.has(stop.hexKey) &&
            allLines.some(
              (l) =>
                linesWithTrains.has(l.id) &&
                l.stops.some((s) => s.buildingId === stop.id) &&
                diagnoseLineConnectivity(state, l).ok
            )
        ))
  );

  const ch6Steps: GuideStep[] = [
    {
      id: 'ch6_ramp',
      label: 'Construct a Mountain Ramp climbing to higher elevation',
      done: hasRamp,
      focusHexKey: nearestHill?.key ?? skiResort?.hexKey,
      frameHexKeys: nearestHill ? [hubStopHex, nearestHill.key] : undefined,
      highlightTool: 'track',
      requiredCost: RAIL_COSTS.ramp,
      actionKind: 'track',
      actionLabel: 'Lay Ramp',
    },
    {
      id: 'ch6_tunnel',
      label: 'Bore a Mountain Tunnel through Elevation 3 high ground',
      done: hasTunnel,
      focusHexKey: nearestPeak?.key ?? skiResort?.hexKey,
      highlightTool: 'track',
      requiredCost: RAIL_COSTS.tunnel,
      actionKind: 'track',
      actionLabel: 'Bore Tunnel',
    },
    {
      id: 'ch6_ski_express',
      label: `Run a Passenger Express to ${skiResort?.name ?? 'Frostpeak Ski Slopes'}`,
      done: skiConnectedAndServed,
      focusHexKey: skiResort?.hexKey ?? nearestPeak?.key,
      frameHexKeys: skiResort ? [hubStopHex, skiResort.hexKey] : undefined,
      highlightTool: 'track',
      actionKind: 'focus',
      actionLabel: 'Ski Slopes',
    },
    {
      id: 'ch6_unveil_1880',
      label: 'Hold 1880 Bessemer Steel Unveiling (unlocks Steel Rails & 2-8-0)',
      done: eraIdx >= 5,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'trigger_unveiling',
      actionLabel: 'Grand Unveiling',
    },
  ];

  // --- Chapter 7: Bessemer Steel Rails & 1901 Metropolis Express ---
  const steelCount = allTiles.filter((t) => t.rails.some((r) => r.tier === 'steel')).length;
  const ch7Steps: GuideStep[] = [
    {
      id: 'ch7_steel_rails',
      label: `Upgrade 5+ main tracks to Steel Rails (${Math.min(5, steelCount)}/5)`,
      done: steelCount >= 5,
      focusHexKey: hubStopHex,
      highlightTool: 'steel',
      actionKind: 'steel_rail',
      actionLabel: 'Steel Rails (3)',
    },
    {
      id: 'ch7_metropolis',
      label: `Grow Millbrook into a Lv 4 Railway Metropolis (Lv ${maxTownLv}/4)`,
      done: maxTownLv >= 4,
      focusHexKey: millbrook?.hexKey,
      highlightTool: 'city',
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
    {
      id: 'ch7_unveil_1901',
      label: 'Hold 1901 Pacific Express Grand Unveiling',
      done: eraIdx >= 6,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'trigger_unveiling',
      actionLabel: 'Grand Unveiling',
    },
    {
      id: 'ch7_pacific_train',
      label: 'Commission a 4-6-2 Pacific Express in Trains HQ',
      done: allTrains.some((t) => t.locoType === 'pacific_462'),
      highlightTool: 'fleet',
      actionKind: 'fleet',
      actionLabel: 'Open Trains',
    },
  ];

  const rawChapters: Array<Omit<GuideChapter, 'completed'>> = [
    {
      index: 0,
      title: 'Quick Start: First Railway',
      subtitle: 'Millbrook Station, Coal track & mine, starter Train & first Line',
      steps: ch1Steps,
    },
    {
      index: 1,
      title: 'Ore, Wood & Growing Millbrook',
      subtitle: 'Connect Ore & Wood mines, then grow Millbrook to Lv 2 (auto-expands Station!)',
      steps: ch2Steps,
    },
    {
      index: 2,
      title: 'Steam Eras & Expanding Fleet',
      subtitle: 'Unveil new locomotives and build your 2nd & 3rd trains',
      steps: ch3Steps,
    },
    {
      index: 3,
      title: 'Bridges, Villages & Coaches',
      subtitle: 'Cross the river, reach the closest village & run Passenger Express',
      steps: ch4Steps,
    },
    {
      index: 4,
      title: 'Signals & Cattle Transport',
      subtitle: 'Install Semaphore Signals & haul Livestock into hungry Towns',
      steps: ch5Steps,
    },
    {
      index: 5,
      title: 'Ramps, Tunnels & Ski Express',
      subtitle: 'Climb foothills, bore rock tunnels & connect Frostpeak Ski Slopes',
      steps: ch6Steps,
    },
    {
      index: 6,
      title: 'Bessemer Steel & Metropolis',
      subtitle: 'Lay Steel Rails and crown the network with a 1901 Pacific Express',
      steps: ch7Steps,
    },
  ];

  const chapters: GuideChapter[] = rawChapters.map((c) => ({
    ...c,
    completed: c.steps.every((s) => s.done),
  }));

  const firstIncompleteIdx = chapters.findIndex((c) => !c.completed);
  const allComplete = firstIncompleteIdx === -1;
  const activeChapterIndex = allComplete ? chapters.length - 1 : firstIncompleteIdx;

  return {
    chapters,
    activeChapterIndex,
    activeChapter: chapters[activeChapterIndex],
    allComplete,
  };
}

export function claimCompletedStepRewards(
  state: GameState
): Array<{ stepId: string; label: string; rewardCash: number }> {
  if (!Array.isArray(state.guideCompletedSteps)) {
    state.guideCompletedSteps = [];
  }
  const snap = evaluateGuide(state);
  const claimed: Array<{ stepId: string; label: string; rewardCash: number }> = [];

  for (const ch of snap.chapters) {
    for (const step of ch.steps) {
      if (!step.done || state.guideCompletedSteps.includes(step.id)) continue;
      state.guideCompletedSteps.push(step.id);
      const reward = STEP_REWARDS[step.id];
      if (reward) {
        state.cash += reward.cash;
        const rw = state.buildings[state.railworksId];
        if (rw) {
          if (reward.iron) rw.storage.iron = Math.min(rw.capacity, rw.storage.iron + reward.iron);
          if (reward.timber) rw.storage.timber = Math.min(rw.capacity, rw.storage.timber + reward.timber);
          if (reward.coal) rw.storage.coal = Math.min(rw.capacity, rw.storage.coal + reward.coal);
        }
        claimed.push({
          stepId: step.id,
          label: reward.label,
          rewardCash: reward.cash,
        });
      }
    }
  }
  return claimed;
}

export function claimCompletedChapterRewards(
  state: GameState
): Array<{ chapterIndex: number; title: string; rewardCash: number }> {
  if (!Array.isArray(state.guideCompletedChapters)) {
    state.guideCompletedChapters = [];
  }
  const snap = evaluateGuide(state);
  const newlyCompleted: Array<{ chapterIndex: number; title: string; rewardCash: number }> = [];

  for (const ch of snap.chapters) {
    if (ch.completed && !state.guideCompletedChapters.includes(ch.index)) {
      state.guideCompletedChapters.push(ch.index);
      state.cash += CHAPTER_REWARD_CASH;
      newlyCompleted.push({
        chapterIndex: ch.index,
        title: ch.title,
        rewardCash: CHAPTER_REWARD_CASH,
      });
    }
  }
  return newlyCompleted;
}
