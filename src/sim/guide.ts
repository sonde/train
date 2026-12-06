import { computeTrainComposeCost, findAdjacentTrackForStop, getAdjacentBuildings, getHighestTownLevel } from './economy';
import { hexDistance, hexNeighbors } from './hex';
import { getRailworksConnectedHexes } from './trackBuilder';
import { diagnoseLineConnectivity } from './trains';
import { BUILDING_SPECS, Building, BuildingType, GameState, RAIL_COSTS, ResourceCost } from './types';
import { STARTER_COAL_HEX, STARTER_FOREST_HEX, STARTER_IRON_HEX } from './worldGen';

export type GuideActionKind =
  | 'focus'
  | 'city_view'
  | 'track'
  | 'fleet_flatbed'
  | 'fleet'
  | 'lines'
  | 'build_stop'
  | 'build_coal_mine'
  | 'build_iron_mine'
  | 'build_lumber_camp'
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
  highlightTool?: 'track' | 'build' | 'lines' | 'workshop' | 'city';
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
  ch1_first_train: { cash: 45, label: 'Locomotive Charter Grant' },
  ch1_connect_iron_yard: { cash: 40, label: 'Iron Yard Connection Grant' },
  ch1_connect_timber_yard: { cash: 40, label: 'Sleepers Yard Connection Grant' },
  ch1_coal_track: { cash: 45, label: 'Coalfield Track Grant' },
  ch1_coal_stop: { cash: 45, label: 'Coal Siding Grant' },
  ch1_coal_mine: { cash: 40, label: 'Mining Permit Grant' },
  ch2_iron_stop: { cash: 60, timber: 8, label: 'Iron Siding Wood Grant' },
  ch2_iron_mine: { cash: 50, coal: 6, label: 'Ore Charter Grant' },
  ch2_iron_line: { cash: 65, timber: 10, label: 'Ore Freight Contract' },
  ch2_timber_stop: { cash: 60, iron: 8, label: 'Forest Siding Grant' },
  ch2_lumber_line: { cash: 75, coal: 6, label: 'Wood Supply Contract' },
  ch2_unveil_1825: { cash: 90, iron: 8, timber: 8, label: 'Locomotion Era Bonus' },
  ch3_unveil_1829: { cash: 100, iron: 8, timber: 8, coal: 6, label: 'Rainhill Trials Bonus' },
  ch3_second_train: { cash: 95, label: 'Second Locomotive Grant' },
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
      highlightTool: 'city',
      requiredCost: firstStationCost,
      actionKind: 'city_view',
      actionLabel: 'Open Millbrook',
    },
    {
      id: 'ch1_first_train',
      label: 'Buy Starter Train (Hopper + Flatbed)',
      done: hasBoughtFirstTrain,
      highlightTool: 'workshop',
      requiredCost: computeTrainComposeCost('penydarren_1804', ['hopper', 'flatbed']),
      actionKind: 'fleet_flatbed',
      actionLabel: 'Buy Train',
    },
    {
      id: 'ch1_connect_iron_yard',
      label: 'Lay Track past Iron Rail Storage',
      done: ironYardConnected,
      focusHexKey: ironYard?.hexKey ?? '-1,-2',
      frameHexKeys: [hubStopHex, ironYard?.hexKey ?? '-1,-2'],
      highlightTool: 'track',
      requiredCost: RAIL_COSTS.flat,
      actionKind: 'track',
      actionLabel: 'Lay Track',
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

  const eraIdx = state.currentEraIndex ?? 0;
  const ch2Steps: GuideStep[] = [
    {
      id: 'ch2_iron_stop',
      label: 'Lay track past Iron Ore & build Train Station',
      done: ironStopDone,
      focusHexKey: ironTargetHex,
      highlightTool: 'track',
      actionKind: 'focus',
      actionLabel: 'Go Ore',
    },
    {
      id: 'ch2_iron_mine',
      label: 'Build Iron Mine at the Ore deposit',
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
      highlightTool: allTrains.length < 2 && eraIdx >= 1 ? 'workshop' : ironStopHex ? undefined : 'lines',
      actionKind: allTrains.length < 2 && eraIdx >= 1 ? 'fleet' : ironStopHex ? 'focus' : 'lines',
      actionLabel: allTrains.length < 2 && eraIdx >= 1 ? 'Build Locomotion' : ironStopHex ? 'Go Station' : 'Open Lines',
    },
    {
      id: 'ch2_timber_stop',
      label: 'Lay track past Forest Wood & build Train Station',
      done: timberStopDone,
      focusHexKey: forestTargetHex,
      actionKind: 'focus',
      actionLabel: 'Go Forest',
    },
    {
      id: 'ch2_lumber_line',
      label: 'Build Lumber Camp & connect Wood Line',
      done: lumberCamps.length >= 1 && timberServedByLine,
      focusHexKey: lumberCamps.length === 0 ? forestTargetHex : (timberStopHex ?? forestTargetHex),
      actionKind: 'focus',
      actionLabel: lumberCamps.length === 0 ? 'Build Camp' : 'Go Station',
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
      highlightTool: 'workshop',
      actionKind: 'fleet',
      actionLabel: 'Workshop',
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
      highlightTool: 'workshop',
      actionKind: 'fleet',
      actionLabel: 'Build Rocket',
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
      title: 'Ore, Wood & Growing Millbrook',
      subtitle: 'Connect Ore & Wood mines, then grow Millbrook to Lv 2',
      steps: ch2Steps,
    },
    {
      index: 2,
      title: 'Steam Eras & Expanding Fleet',
      subtitle: 'Unveil new locomotives and build your 2nd & 3rd trains',
      steps: ch3Steps,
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
