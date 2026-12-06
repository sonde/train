import { diagnoseWorkshopProduction, findAdjacentTrackForStop, getAdjacentBuildings, getHighestTownLevel } from './economy';
import { hexDistance, hexNeighbors } from './hex';
import { getNetworkStock, getRailworksConnectedHexes } from './trackBuilder';
import { diagnoseLineConnectivity } from './trains';
import { Building, GameState } from './types';
import { STARTER_COAL_HEX, STARTER_FOREST_HEX, STARTER_IRON_HEX } from './worldGen';

export type GuideActionKind =
  | 'focus'
  | 'city_view'
  | 'track'
  | 'fleet_flatbed'
  | 'fleet'
  | 'lines'
  | 'build_smelter'
  | 'build_rolling_mill'
  | 'build_machine_works'
  | 'build_storage'
  | 'train_select';

export interface GuideStep {
  id: string;
  label: string;
  done: boolean;
  focusHexKey?: string;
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

export const STEP_REWARDS: Record<string, { cash: number; iron?: number; timber?: number; label: string }> = {
  ch1_millbrook_stop: { cash: 25, label: 'Town Station Grant' },
  ch1_first_train: { cash: 40, label: 'Locomotive Charter Grant' },
  ch1_connect_yards: { cash: 80, label: 'Supply Yard Connection Grant' },
  ch1_deposit_stop: { cash: 90, label: 'Deposit Siding Grant' },
  ch1_first_extractor: { cash: 40, label: 'Mining Permit Grant' },
  ch2_iron_stop: { cash: 55, timber: 8, label: 'Iron Siding Timber Grant' },
  ch2_iron_mine: { cash: 45, label: 'Iron Charter Grant' },
  ch2_iron_line: { cash: 60, timber: 10, label: 'Iron Freight Contract' },
  ch2_timber_stop: { cash: 55, iron: 6, label: 'Forest Siding Grant' },
  ch2_lumber_line: { cash: 65, label: 'Timber Supply Contract' },
  ch3_found_smelter: { cash: 60, label: 'Foundry Charter Grant' },
  ch3_rolling_mill: { cash: 75, label: 'Rolling Mill Charter' },
  ch3_machine_works: { cash: 90, label: 'Machine Works Charter' },
  ch3_second_train: { cash: 85, label: 'Second Locomotive Grant' },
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

function findOpenLandBeside(state: GameState, anchorKey: string): string | undefined {
  const anchor = state.tiles[anchorKey];
  if (!anchor) return undefined;
  for (const nb of hexNeighbors(anchor.q, anchor.r)) {
    const t = state.tiles[nb.key];
    if (t && t.elevation >= 1 && !t.buildingId && t.rails.length === 0 && t.resource === 'none') {
      return t.key;
    }
  }
  for (const nb of hexNeighbors(anchor.q, anchor.r)) {
    const t = state.tiles[nb.key];
    if (t && t.elevation >= 1 && !t.buildingId && t.rails.length === 0) {
      return t.key;
    }
  }
  return undefined;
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
  extractorType: 'coal_mine' | 'iron_mine' | 'lumber_camp'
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
  const rw = state.buildings[state.railworksId];

  const millbrook =
    allBuildings.find((b) => b.type === 'town' && b.name === 'Millbrook') ??
    allBuildings.find((b) => b.type === 'town');

  const linesWithTrains = new Set(
    allTrains.map((t) => t.lineId).filter((id): id is string => Boolean(id))
  );

  // --- Chapter 1: From-Scratch Quick Start ---
  const millbrookHasStop = Boolean(
    millbrook && getAdjacentBuildings(state, millbrook.hexKey).some((b) => b.type === 'train_stop')
  );
  const hasBoughtFirstTrain = allTrains.length >= 1;

  const starterYards = allBuildings.filter(
    (b) =>
      b.type === 'storage_yard' &&
      (b.name === 'Iron Rail Storage' || b.name === 'Railway Sleepers Yard')
  );
  const unconnectedYard = starterYards.find((y) => !isBuildingConnectedToRailworks(state, rwHexes, y));
  const yardsConnected = starterYards.length === 0 || !unconnectedYard;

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

  const hasFirstRunningLine = allLines.some(
    (l) => l.stops.length >= 2 && linesWithTrains.has(l.id) && diagnoseLineConnectivity(state, l).ok
  );

  const ch1Steps: GuideStep[] = [
    {
      id: 'ch1_millbrook_stop',
      label: 'Build first Train Station in Millbrook',
      done: millbrookHasStop,
      focusHexKey: millbrook?.hexKey ?? '0,0',
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
    {
      id: 'ch1_first_train',
      label: 'Buy first Train (Hopper + Flatbed)',
      done: hasBoughtFirstTrain,
      actionKind: 'fleet_flatbed',
      actionLabel: 'Buy Train',
    },
    {
      id: 'ch1_connect_yards',
      label: 'Lay tracks past Iron Rail & Sleepers Yards',
      done: yardsConnected,
      focusHexKey: unconnectedYard?.hexKey ?? '-1,-2',
      actionKind: 'focus',
      actionLabel: 'Show Yard',
    },
    {
      id: 'ch1_deposit_stop',
      label: 'Lay track past Coal Deposit & build Station',
      done: firstDepositStopDone,
      focusHexKey: firstDepositTarget,
      actionKind: 'focus',
      actionLabel: 'Go Deposit',
    },
    {
      id: 'ch1_first_extractor',
      label: 'Build Coal Mine at the deposit',
      done: Boolean(firstBuiltExtractor),
      focusHexKey: firstDepositTarget,
      actionKind: 'focus',
      actionLabel: 'Build Mine',
    },
    {
      id: 'ch1_first_line',
      label: 'Start your first Freight Line',
      done: hasFirstRunningLine,
      focusHexKey: firstDepositTarget ?? millbrook?.hexKey,
      actionKind: 'lines',
      actionLabel: 'Start Line',
    },
  ];

  // --- Chapter 2: Iron Ore, Timber & Foundry Town (Lv 2) ---
  const coalMines = allBuildings.filter((b) => b.type === 'coal_mine');
  const ironMines = allBuildings.filter((b) => b.type === 'iron_mine');
  const lumberCamps = allBuildings.filter((b) => b.type === 'lumber_camp');

  const ironTargetHex =
    connectedIronDeposit ??
    ironMines[0]?.hexKey ??
    (state.tiles[STARTER_IRON_HEX] && !state.tiles[STARTER_IRON_HEX].buildingId && state.tiles[STARTER_IRON_HEX].resource === 'iron'
      ? STARTER_IRON_HEX
      : nearestIron);
  const ironStopHex = findStopHexForExtractor(state, 'iron_mine') ?? (connectedIronDeposit ? findAdjacentTrackForStop(state, connectedIronDeposit, rwHexes) ?? undefined : undefined);
  const ironStopDone = Boolean(connectedIronDeposit);
  const ironMineDone = ironMines.length >= 1;
  const ironServedByLine = isDepositServedByRunningLine(state, rwHexes, linesWithTrains, 'iron_mine');

  const forestTargetHex =
    connectedForestDeposit ??
    lumberCamps[0]?.hexKey ??
    (state.tiles[STARTER_FOREST_HEX] && !state.tiles[STARTER_FOREST_HEX].buildingId && state.tiles[STARTER_FOREST_HEX].resource === 'forest'
      ? STARTER_FOREST_HEX
      : nearestForest);
  const timberStopHex = findStopHexForExtractor(state, 'lumber_camp');
  const timberStopDone = Boolean(connectedForestDeposit);
  const timberServedByLine = isDepositServedByRunningLine(state, rwHexes, linesWithTrains, 'lumber_camp');
  const maxTownLv = getHighestTownLevel(state);

  const ch2Steps: GuideStep[] = [
    {
      id: 'ch2_iron_stop',
      label: 'Lay track past Iron Ore & build Train Station',
      done: ironStopDone,
      focusHexKey: ironTargetHex,
      actionKind: 'focus',
      actionLabel: 'Go Iron',
    },
    {
      id: 'ch2_iron_mine',
      label: 'Build Iron Mine at the Iron deposit',
      done: ironMineDone,
      focusHexKey: ironTargetHex,
      actionKind: 'focus',
      actionLabel: 'Build Mine',
    },
    {
      id: 'ch2_iron_line',
      label: 'Add Iron Station to a Freight Line',
      done: ironServedByLine,
      focusHexKey: ironStopHex ?? ironTargetHex,
      actionKind: ironStopHex ? 'focus' : 'lines',
      actionLabel: ironStopHex ? 'Go Station' : 'Open Lines',
    },
    {
      id: 'ch2_timber_stop',
      label: 'Lay track past Forest Timber & build Train Station',
      done: timberStopDone,
      focusHexKey: forestTargetHex,
      actionKind: 'focus',
      actionLabel: 'Go Forest',
    },
    {
      id: 'ch2_lumber_line',
      label: 'Build Lumber Camp & connect Timber Line',
      done: lumberCamps.length >= 1 && timberServedByLine,
      focusHexKey: lumberCamps.length === 0 ? forestTargetHex : (timberStopHex ?? forestTargetHex),
      actionKind: 'focus',
      actionLabel: lumberCamps.length === 0 ? 'Build Camp' : 'Go Station',
    },
    {
      id: 'ch2_town_lv2',
      label: `Grow Millbrook to Lv 2 Foundry Town (${Math.min(60, Math.floor(millbrook?.totalDelivered ?? 0))}/60)`,
      done: maxTownLv >= 2,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
  ];

  // --- Chapter 3: Steel Ingots, Plates & Machine Works ---
  const smelters = allBuildings.filter((b) => b.type === 'smelter');
  const rollingMills = allBuildings.filter((b) => b.type === 'rolling_mill');
  const machineWorks = allBuildings.filter((b) => b.type === 'machine_works');
  const smelterSiteHint =
    (millbrook ? findOpenLandBeside(state, millbrook.hexKey) : undefined) ??
    (rw ? findOpenLandBeside(state, rw.hexKey) : undefined);
  const netStock = getNetworkStock(state);

  const ingotsMade = Math.max(state.stats.ingotsProduced ?? 0, netStock.ingots);
  const platesMade = Math.max(state.stats.platesProduced ?? 0, netStock.plates);
  const partsMade = Math.max(state.stats.partsProduced ?? 0, netStock.parts);

  const smelterDone = smelters.length >= 1 && ingotsMade >= 4;
  const rollingMillDone = rollingMills.length >= 1 && platesMade >= 4;
  const machineWorksDone = machineWorks.length >= 1 && partsMade >= 4;

  const smelterDiag = smelters[0] && !smelterDone ? diagnoseWorkshopProduction(state, smelters[0]) : null;
  const rollingDiag = rollingMills[0] && !rollingMillDone ? diagnoseWorkshopProduction(state, rollingMills[0]) : null;
  const worksDiag = machineWorks[0] && !machineWorksDone ? diagnoseWorkshopProduction(state, machineWorks[0]) : null;

  const ch3Steps: GuideStep[] = [
    {
      id: 'ch3_found_smelter',
      label: smelterDiag
        ? `Smelt 4 Steel Ingots (${Math.floor(ingotsMade)}/4 · ${smelterDiag.status === 'producing' ? 'Smelting…' : smelterDiag.summary})`
        : 'Build Ingot Smelter & smelt 4 Steel Ingots',
      done: smelterDone,
      focusHexKey: smelters[0]?.hexKey ?? smelterSiteHint ?? millbrook?.hexKey,
      actionKind: smelters.length === 0 ? 'build_smelter' : 'focus',
      actionLabel: smelters.length === 0 ? 'Build Smelter' : 'Check Smelter',
    },
    {
      id: 'ch3_rolling_mill',
      label: rollingDiag
        ? `Roll 4 Steel Plates (${Math.floor(platesMade)}/4 · ${rollingDiag.status === 'producing' ? 'Rolling…' : rollingDiag.summary})`
        : 'Build Steel Rolling Mill & roll 4 Steel Plates',
      done: rollingMillDone,
      focusHexKey: rollingMills[0]?.hexKey ?? smelterSiteHint ?? millbrook?.hexKey,
      actionKind: rollingMills.length === 0 ? 'build_rolling_mill' : 'focus',
      actionLabel: rollingMills.length === 0 ? 'Rolling Mill' : 'Check Mill',
    },
    {
      id: 'ch3_machine_works',
      label: worksDiag
        ? `Machine 4 Parts (${Math.floor(partsMade)}/4 · ${worksDiag.status === 'producing' ? 'Machining…' : worksDiag.summary})`
        : 'Build Machine Works & machine 4 Parts',
      done: machineWorksDone,
      focusHexKey: machineWorks[0]?.hexKey ?? smelterSiteHint ?? millbrook?.hexKey,
      actionKind: machineWorks.length === 0 ? 'build_machine_works' : 'focus',
      actionLabel: machineWorks.length === 0 ? 'Machine Works' : 'Check Works',
    },
    {
      id: 'ch3_second_train',
      label: 'Commission a 2nd Train from Plates & Machined Parts',
      done: allTrains.length >= 2,
      actionKind: 'fleet',
      actionLabel: 'Fleet Works',
    },
    {
      id: 'ch3_third_train',
      label: 'Commission a 3rd Train (e.g. 1829 Rocket) for full Coal, Iron & Timber fleet',
      done: allTrains.length >= 3,
      actionKind: 'fleet',
      actionLabel: 'Fleet Works',
    },
  ];

  // --- Chapter 4: Connect Growing Villages & Timber Trade ---
  const otherTowns = allBuildings.filter((b) => b.type === 'town' && b.id !== millbrook?.id);
  const targetVillage = otherTowns.find((t) => t.totalDelivered < 15) ?? otherTowns[0];
  const villageAdj = targetVillage ? getAdjacentBuildings(state, targetVillage.hexKey) : [];
  const villageStop = villageAdj.find((b) => b.type === 'train_stop');
  const villageRailConnected = Boolean(
    targetVillage &&
      ((villageStop && rwHexes.has(villageStop.hexKey)) ||
        hexNeighbors(state.tiles[targetVillage.hexKey]?.q ?? 0, state.tiles[targetVillage.hexKey]?.r ?? 0).some(
          (nb) => rwHexes.has(nb.key)
        ))
  );
  const villageHasSupportBld = Boolean(
    targetVillage &&
      (villageAdj.some(
        (b) => b.type === 'storage_yard' || b.type === 'smelter' || b.type === 'rolling_mill'
      ) ||
        (villageStop &&
          getAdjacentBuildings(state, villageStop.hexKey).some(
            (b) => b.type === 'storage_yard' || b.type === 'smelter' || b.type === 'rolling_mill'
          )))
  );

  const ch4Steps: GuideStep[] = [
    {
      id: 'ch4_village_rail',
      label: `Lay rail to ${targetVillage ? targetVillage.name : 'an emerging village'}`,
      done: villageRailConnected,
      focusHexKey: targetVillage?.hexKey,
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
    {
      id: 'ch4_village_facility',
      label: `Build Station & Storage Yard beside ${targetVillage?.name ?? 'Village'}`,
      done: Boolean(villageStop && villageHasSupportBld),
      focusHexKey: targetVillage?.hexKey,
      actionKind: 'focus',
      actionLabel: 'Inspect',
    },
    {
      id: 'ch4_village_supply',
      label: `Deliver 15+ cargo to grow ${targetVillage?.name ?? 'Village'}`,
      done: Boolean(targetVillage && targetVillage.totalDelivered >= 15),
      focusHexKey: targetVillage?.hexKey,
      actionKind: 'lines',
      actionLabel: 'Send Line',
    },
  ];

  // --- Chapter 5: Steel City (Lv 3) & Heavy Freight ---
  const hasSteelOrHeavy =
    Object.values(state.tiles).some((t) => t.rails.some((r) => r.tier === 'steel')) ||
    allTrains.some((t) => t.locoType === 'freight_280');
  const hasServiceTower = allBuildings.some(
    (b) => b.type === 'coaling_tower' || b.type === 'water_tower'
  );

  const ch5Steps: GuideStep[] = [
    {
      id: 'ch5_town_lv3',
      label: 'Industrialize a Town to Lv 3 Steel City (Smelt Ingots + 160 freight)',
      done: maxTownLv >= 3,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
    {
      id: 'ch5_steel_heavy',
      label: 'Upgrade rails with Steel Plates or build a 2-8-0 Freight',
      done: hasSteelOrHeavy,
      actionKind: 'fleet',
      actionLabel: 'Fleet Works',
    },
    {
      id: 'ch5_tower',
      label: 'Build a Coaling Tower or Water Tower on track',
      done: hasServiceTower,
      actionKind: 'track',
      actionLabel: 'Lay Track',
    },
  ];

  // --- Chapter 6: Railway Metropolis (Lv 4) & Pacific Express ---
  const upgradedFacility = allBuildings.some((b) => b.level >= 2 && b.type !== 'town');
  const upgradeCandidate =
    machineWorks[0] ??
    rollingMills[0] ??
    smelters[0] ??
    ironMines[0] ??
    coalMines[0] ??
    allBuildings.find((b) => b.type === 'train_stop');
  const upgradedLoco = allTrains.some((t) => t.boilerLevel >= 2 || t.tenderLevel >= 2);
  const hasPacific = allTrains.some((t) => t.locoType === 'pacific_462');
  const townsServed = allBuildings.filter((b) => b.type === 'town' && b.totalDelivered > 0).length;

  const ch6Steps: GuideStep[] = [
    {
      id: 'ch6_town_lv4',
      label: 'Grow a Town to Lv 4 Railway Metropolis (Plates/Parts + 340 freight)',
      done: maxTownLv >= 4,
      focusHexKey: millbrook?.hexKey,
      actionKind: 'city_view',
      actionLabel: 'City View',
    },
    {
      id: 'ch6_pacific',
      label: 'Commission a 4-6-2 Pacific Express Locomotive',
      done: hasPacific,
      actionKind: 'fleet',
      actionLabel: 'Build Pacific',
    },
    {
      id: 'ch6_upgrade_bld',
      label: 'Upgrade a Workshop, Mine, or Station to Lv 2',
      done: upgradedFacility,
      focusHexKey: upgradeCandidate?.hexKey,
      actionKind: 'focus',
      actionLabel: 'Upgrade',
    },
    {
      id: 'ch6_upgrade_train',
      label: 'Upgrade a Locomotive Boiler or Tender',
      done: upgradedLoco,
      actionKind: 'train_select',
      actionLabel: 'Inspect Train',
    },
    {
      id: 'ch6_three_towns',
      label: `Supply 3 Towns/Villages (${townsServed}/3 served)`,
      done: townsServed >= 3,
      focusHexKey: otherTowns[1]?.hexKey ?? targetVillage?.hexKey,
      actionKind: 'lines',
      actionLabel: 'Open Lines',
    },
  ];

  const rawChapters: Array<Omit<GuideChapter, 'completed'>> = [
    {
      index: 0,
      title: 'Quick Start: First Railway',
      subtitle: 'Station in Millbrook, first Train, Yards & Coal deposit',
      steps: ch1Steps,
    },
    {
      index: 1,
      title: 'Iron Ore, Timber & Foundry Town',
      subtitle: 'Connect Iron Ore & Forest Timber lines, then grow Millbrook to Lv 2',
      steps: ch2Steps,
    },
    {
      index: 2,
      title: 'Steel Plates & Machine Works',
      subtitle: 'Smelt Ingots → Roll Plates → Machine Parts for new Trains',
      steps: ch3Steps,
    },
    {
      index: 3,
      title: 'Emerging Villages & Timber Trade',
      subtitle: 'Connect growing villages with rail, storage & freight',
      steps: ch4Steps,
    },
    {
      index: 4,
      title: 'Steel City & Mountain Freight',
      subtitle: 'Reach Lv 3 Steel City, Steel Rails & 2-8-0 Freight',
      steps: ch5Steps,
    },
    {
      index: 5,
      title: 'Railway Metropolis & Express',
      subtitle: 'Reach Lv 4 Metropolis, Pacific Express & regional trade',
      steps: ch6Steps,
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
