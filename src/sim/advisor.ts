import {
  DirectSupplyCargo,
  EMERGENCY_SUPPLY_COST,
  MARKET_CATALOG,
  canBuildTrain,
  canPlaceBuilding,
  computeTrainComposeCost,
  getAdjacentBuildings,
  getCashImportQuote,
  getHighestTownLevel,
  getTownNextTierRequirements,
  getTownTierInfo,
  isAdjacentToWater,
  isBankMarketUnlocked,
} from './economy';
import { hexDistance, hexNeighbors } from './hex';
import { evaluateEraProgress, isLocoUnlockedByHistory } from './history';
import { canAffordCost, getNetworkStock } from './trackBuilder';
import {
  BUILDING_SPECS,
  BuildingType,
  GameState,
  LOCO_SPECS,
  LocoType,
  ResourceCost,
  WagonType,
} from './types';

export type ShortcutActionKind =
  | 'city_view'
  | 'focus_hex'
  | 'build_at_plot'
  | 'order_supply'
  | 'buy_missing_with_cash'
  | 'buy_direct_cargo'
  | 'open_lines'
  | 'open_fleet'
  | 'lay_track'
  | 'speed_boost'
  | 'build_first_station'
  | 'open_bank'
  | 'trigger_unveiling';

export interface UnblockShortcut {
  id: string;
  label: string;
  hint: string;
  kind: ShortcutActionKind;
  hexKey?: string;
  townId?: string;
  buildingType?: BuildingType;
  cost?: ResourceCost;
  cargo?: DirectSupplyCargo;
  qty?: number;
}

export interface UnblockAdvice {
  reason: string;
  shortcuts: UnblockShortcut[];
}

export function findBestWorkshopPlot(state: GameState): string | undefined {
  const rw = state.buildings[state.railworksId];
  const rwTile = rw ? state.tiles[rw.hexKey] : null;
  const distToRw = (key: string): number => {
    if (!rwTile) return 0;
    const t = state.tiles[key];
    return t ? hexDistance(rwTile.q, rwTile.r, t.q, t.r) : 99;
  };

  // Prefer plots right in the Millbrook hub & industrial district (near Millbrook, its stations, yards, and existing workshops)
  const anchorKeys: string[] = [];
  if (rw) {
    anchorKeys.push(rw.hexKey);
    for (const adj of getAdjacentBuildings(state, rw.hexKey)) {
      if (adj.type === 'train_stop' || adj.type === 'storage_yard' || adj.type === 'smelter' || adj.type === 'rolling_mill') {
        if (!anchorKeys.includes(adj.hexKey)) anchorKeys.push(adj.hexKey);
      }
    }
    if (rwTile) {
      for (const t of Object.values(state.tiles)) {
        if (hexDistance(rwTile.q, rwTile.r, t.q, t.r) <= 2 && t.rails.length > 0 && !anchorKeys.includes(t.key)) {
          anchorKeys.push(t.key);
        }
      }
    }
  }
  const extraStops = Object.values(state.buildings)
    .filter((b) => b.type === 'train_stop' && !anchorKeys.includes(b.hexKey))
    .sort((a, b) => distToRw(a.hexKey) - distToRw(b.hexKey));
  for (const b of extraStops) anchorKeys.push(b.hexKey);

  const candidates: Array<{ key: string; dist: number; noRes: number }> = [];
  for (const aKey of anchorKeys) {
    const aTile = state.tiles[aKey];
    if (!aTile) continue;
    for (const nb of hexNeighbors(aTile.q, aTile.r)) {
      const t = state.tiles[nb.key];
      if (!t || t.elevation < 1 || t.buildingId || t.rails.length > 0) continue;
      if (candidates.some((c) => c.key === t.key)) continue;
      candidates.push({
        key: t.key,
        dist: distToRw(t.key),
        noRes: t.resource === 'none' ? 0 : 1,
      });
    }
    // If we found an open non-resource hex right inside Millbrook district (dist <= 2), return closest immediately
    const local = candidates.filter((c) => c.dist <= 2 && c.noRes === 0).sort((a, b) => a.dist - b.dist);
    if (local.length > 0) return local[0].key;
  }

  candidates.sort((a, b) => a.dist - b.dist || a.noRes - b.noRes);
  return candidates[0]?.key;
}

function findNearestUnbuiltResource(state: GameState, resource: 'coal' | 'iron' | 'forest'): string | undefined {
  let bestKey: string | undefined;
  let bestDist = Infinity;
  for (const t of Object.values(state.tiles)) {
    if (t.elevation < 1 || t.buildingId || t.rails.length > 0 || t.resource !== resource) continue;
    const d = hexDistance(0, 0, t.q, t.r);
    if (d < bestDist) {
      bestDist = d;
      bestKey = t.key;
    }
  }
  return bestKey;
}

function findNearestShoreHex(state: GameState): string | undefined {
  let bestKey: string | undefined;
  let bestDist = Infinity;
  for (const t of Object.values(state.tiles)) {
    if (t.elevation < 1 || t.buildingId || t.rails.length > 0) continue;
    if (!isAdjacentToWater(state, t.key)) continue;
    const d = hexDistance(0, 0, t.q, t.r);
    if (d < bestDist) {
      bestDist = d;
      bestKey = t.key;
    }
  }
  return bestKey;
}

function pushUniqueShortcut(list: UnblockShortcut[], sc: UnblockShortcut): void {
  if (list.length >= 4) return;
  if (list.some((x) => x.id === sc.id)) return;
  list.push(sc);
}

export function getTownTierUnblockAdvice(
  state: GameState,
  requiredLevel: 1 | 2 | 3 | 4,
  featureLabel?: string
): UnblockAdvice | null {
  const maxLv = getHighestTownLevel(state);
  if (maxLv >= requiredLevel) return null;

  const towns = Object.values(state.buildings).filter((b) => b.type === 'town');
  const mainTown =
    state.buildings[state.railworksId]?.type === 'town'
      ? state.buildings[state.railworksId]
      : towns.sort((a, b) => b.level - a.level || b.totalDelivered - a.totalDelivered)[0];

  const reqInfo = getTownTierInfo(requiredLevel);
  const reason = featureLabel
    ? `${featureLabel} requires Town Lv ${requiredLevel} (${reqInfo.title})`
    : `Requires Town Lv ${requiredLevel} (${reqInfo.title})`;

  const shortcuts: UnblockShortcut[] = [];
  if (mainTown) {
    const req = getTownNextTierRequirements(state, mainTown);
    const nextTitle = req.nextLevel ? getTownTierInfo(req.nextLevel).title : reqInfo.title;
    pushUniqueShortcut(shortcuts, {
      id: `city_${mainTown.id}`,
      label: `Open ${mainTown.name} City View (Lv ${mainTown.level} → Lv ${req.nextLevel ?? requiredLevel})`,
      hint: `Track requirements for ${nextTitle} and quick-build upgrades.`,
      kind: 'city_view',
      townId: mainTown.id,
      hexKey: mainTown.hexKey,
    });

    const hasStop = getAdjacentBuildings(state, mainTown.hexKey).some((b) => b.type === 'train_stop');
    if (!hasStop) {
      pushUniqueShortcut(shortcuts, {
        id: `first_station_${mainTown.hexKey}`,
        label: `Build Train Station beside ${mainTown.name}`,
        hint: 'Needed before trains can deliver freight to grow the town.',
        kind: 'build_first_station',
        hexKey: mainTown.hexKey,
      });
    } else {
      const hasSmelter = Object.values(state.buildings).some((b) => b.type === 'smelter' || b.type === 'rolling_mill');
      if (requiredLevel >= 3 && !hasSmelter) {
        const plot = findBestWorkshopPlot(state);
        pushUniqueShortcut(shortcuts, {
          id: 'build_smelter_tier',
          label: 'Build Ingot Smelter',
          hint: 'Required for Lv 3 Steel City & melts Iron + Coal into Ingots.',
          kind: 'build_at_plot',
          hexKey: plot ?? mainTown.hexKey,
          buildingType: 'smelter',
        });
      }
      const hasWorks = Object.values(state.buildings).some((b) => b.type === 'machine_works');
      if (requiredLevel >= 4 && !hasWorks && maxLv >= 2) {
        const plot = findBestWorkshopPlot(state);
        pushUniqueShortcut(shortcuts, {
          id: 'build_machine_tier',
          label: 'Build Machine Works',
          hint: 'Required for Lv 4 Railway Metropolis.',
          kind: 'build_at_plot',
          hexKey: plot ?? mainTown.hexKey,
          buildingType: 'machine_works',
        });
      }

      const hasRunningLine = Object.values(state.trains).some((t) => Boolean(t.lineId));
      if (hasRunningLine && state.speedMultiplier < 2) {
        pushUniqueShortcut(shortcuts, {
          id: 'speed_2x_town',
          label: 'Boost Sim Speed to 2x',
          hint: 'Trains are running — speed up deliveries to reach the next town tier.',
          kind: 'speed_boost',
        });
      }
      pushUniqueShortcut(shortcuts, {
        id: 'open_lines_town',
        label: 'Open Freight Lines (L)',
        hint: 'Deliver Coal, Iron, Timber, or Ingots to a Town stop to earn growth & cash.',
        kind: 'open_lines',
      });
    }
  }

  return { reason, shortcuts };
}

export function getCostUnblockAdvice(state: GameState, cost: ResourceCost): UnblockAdvice | null {
  const afford = canAffordCost(state, cost);
  if (afford.ok) return null;

  const stock = getNetworkStock(state);
  const maxTownLv = getHighestTownLevel(state);
  const shortcuts: UnblockShortcut[] = [];

  const cashQuote = getCashImportQuote(state, cost);
  if (cashQuote.totalUnits > 0 && state.cash >= cashQuote.totalCash + cost.cash) {
    pushUniqueShortcut(shortcuts, {
      id: 'buy_missing_cash',
      label: `💰 Buy Missing with Cash ($${cashQuote.totalCash})`,
      hint: `Instant delivery to Millbrook: ${cashQuote.label}`,
      kind: 'buy_missing_with_cash',
      cost,
    });
  } else if (cashQuote.totalUnits > 0 && state.cash >= cashQuote.totalCash) {
    pushUniqueShortcut(shortcuts, {
      id: 'buy_missing_cash',
      label: `💰 Import Missing Supplies ($${cashQuote.totalCash})`,
      hint: `Deliver ${cashQuote.label} directly to Millbrook using Cash`,
      kind: 'buy_missing_with_cash',
      cost,
    });
  }

  const addIngotsShortcut = () => {
    const smelter = Object.values(state.buildings).find((b) => b.type === 'smelter');
    if (smelter) {
      const canSmelt = smelter.storage.iron >= 2 && smelter.storage.coal >= 1;
      pushUniqueShortcut(shortcuts, {
        id: `inspect_smelter_${smelter.id}`,
        label: `Inspect ${smelter.name}`,
        hint: canSmelt
          ? smelter.level < 3
            ? 'Smelting Steel Ingots — upgrade Lv +75% speed or speed up sim.'
            : 'Actively smelting Steel Ingots — connect or wait a few seconds.'
          : 'Needs Iron Ore & Coal at an adjacent town/station/mine to smelt Ingots.',
        kind: 'focus_hex',
        hexKey: smelter.hexKey,
      });
      if (canSmelt && state.speedMultiplier < 2) {
        pushUniqueShortcut(shortcuts, {
          id: 'speed_2x_smelt',
          label: 'Speed Up Smelting (2x)',
          hint: 'Ingot Smelter is running — speed up production.',
          kind: 'speed_boost',
        });
      }
    } else {
      const plot = findBestWorkshopPlot(state);
      pushUniqueShortcut(shortcuts, {
        id: 'build_smelter_plot',
        label: 'Build Ingot Smelter ($160 · 10Fe · 8T)',
        hint: 'Smelts 2 Iron + 1 Coal into Steel Ingots.',
        kind: 'build_at_plot',
        hexKey: plot ?? state.buildings[state.railworksId]?.hexKey ?? '0,0',
        buildingType: 'smelter',
      });
    }
  };

  const addPlatesShortcut = () => {
    if (maxTownLv < 2) {
      const tv = getTownTierUnblockAdvice(state, 2, 'Steel Rolling Mill');
      if (tv) for (const s of tv.shortcuts) pushUniqueShortcut(shortcuts, s);
      return;
    }
    const mill = Object.values(state.buildings).find((b) => b.type === 'rolling_mill');
    if (mill) {
      const hasStock = mill.storage.ingots >= 2 && mill.storage.coal >= 1;
      pushUniqueShortcut(shortcuts, {
        id: `inspect_mill_${mill.id}`,
        label: `Inspect ${mill.name}`,
        hint: hasStock
          ? mill.level < 3
            ? 'Rolling Steel Plates — upgrade Lv for +75% output speed.'
            : 'Rolling Steel Plates — check storage or speed up sim.'
          : 'Needs Steel Ingots + Coal to roll Steel Plates.',
        kind: 'focus_hex',
        hexKey: mill.hexKey,
      });
      if (!hasStock && stock.ingots < 4) addIngotsShortcut();
      else if (hasStock && state.speedMultiplier < 2) {
        pushUniqueShortcut(shortcuts, {
          id: 'speed_2x_mill',
          label: 'Speed Up Rolling (2x)',
          hint: 'Rolling Mill is producing Steel Plates.',
          kind: 'speed_boost',
        });
      }
    } else {
      const plot = findBestWorkshopPlot(state);
      pushUniqueShortcut(shortcuts, {
        id: 'build_rolling_mill_plot',
        label: 'Build Steel Rolling Mill',
        hint: 'Rolls 2 Steel Ingots + 1 Coal into Steel Plates.',
        kind: 'build_at_plot',
        hexKey: plot ?? state.buildings[state.railworksId]?.hexKey ?? '0,0',
        buildingType: 'rolling_mill',
      });
      if (stock.ingots < (BUILDING_SPECS.rolling_mill.cost.ingots ?? 4)) {
        addIngotsShortcut();
      }
    }
  };

  const addPartsShortcut = () => {
    if (maxTownLv < 2) {
      const tv = getTownTierUnblockAdvice(state, 2, 'Machine Works');
      if (tv) for (const s of tv.shortcuts) pushUniqueShortcut(shortcuts, s);
      return;
    }
    const works = Object.values(state.buildings).find((b) => b.type === 'machine_works');
    if (works) {
      const hasStock = works.storage.plates >= 2 && works.storage.ingots >= 1;
      pushUniqueShortcut(shortcuts, {
        id: `inspect_works_${works.id}`,
        label: `Inspect ${works.name}`,
        hint: hasStock
          ? works.level < 3
            ? 'Machining Parts — upgrade Lv for +75% output speed.'
            : 'Machining Parts — speed up sim to fill storage.'
          : 'Needs Steel Plates + Steel Ingots to machine Parts.',
        kind: 'focus_hex',
        hexKey: works.hexKey,
      });
      if (!hasStock && stock.plates < 4) addPlatesShortcut();
      else if (hasStock && state.speedMultiplier < 2) {
        pushUniqueShortcut(shortcuts, {
          id: 'speed_2x_works',
          label: 'Speed Up Machining (2x)',
          hint: 'Machine Works is producing Machined Parts.',
          kind: 'speed_boost',
        });
      }
    } else {
      const plot = findBestWorkshopPlot(state);
      pushUniqueShortcut(shortcuts, {
        id: 'build_machine_works_plot',
        label: 'Build Machine Works',
        hint: 'Machines 2 Steel Plates + 1 Ingot into Machined Parts.',
        kind: 'build_at_plot',
        hexKey: plot ?? state.buildings[state.railworksId]?.hexKey ?? '0,0',
        buildingType: 'machine_works',
      });
      if (stock.plates < (BUILDING_SPECS.machine_works.cost.plates ?? 4)) {
        addPlatesShortcut();
      }
    }
  };

  if ((cost.parts ?? 0) > stock.parts) addPartsShortcut();
  if ((cost.plates ?? 0) > stock.plates) addPlatesShortcut();
  if ((cost.ingots ?? 0) > stock.ingots) addIngotsShortcut();

  if (cost.iron > stock.iron || cost.timber > stock.timber) {
    if (state.cash >= EMERGENCY_SUPPLY_COST) {
      pushUniqueShortcut(shortcuts, {
        id: 'order_supply',
        label: `Order Supply Wagon ($${EMERGENCY_SUPPLY_COST} → +10 Fe, +10 T)`,
        hint: 'Immediate delivery to Central Railworks.',
        kind: 'order_supply',
      });
    }
    if (cost.iron > stock.iron) {
      const existingIron = Object.values(state.buildings).find((b) => b.type === 'iron_mine');
      const ironHex = existingIron?.hexKey ?? findNearestUnbuiltResource(state, 'iron');
      if (ironHex) {
        pushUniqueShortcut(shortcuts, {
          id: `goto_iron_${ironHex}`,
          label: existingIron ? 'Inspect Iron Mine & Connect Line' : 'Go to Iron Ore Deposit',
          hint: existingIron
            ? 'Ensure a connected Train Station sits beside Iron Mine on a Freight Line.'
            : 'Build an Iron Mine & Station to supply ore to Millbrook.',
          kind: 'focus_hex',
          hexKey: ironHex,
        });
      }
    }
    if (cost.timber > stock.timber) {
      const existingForest = Object.values(state.buildings).find((b) => b.type === 'lumber_camp');
      const forestHex = existingForest?.hexKey ?? findNearestUnbuiltResource(state, 'forest');
      if (forestHex) {
        pushUniqueShortcut(shortcuts, {
          id: `goto_forest_${forestHex}`,
          label: existingForest ? 'Inspect Lumber Camp & Connect Line' : 'Go to Forest Timber Deposit',
          hint: existingForest
            ? 'Ensure a connected Train Station sits beside Lumber Camp on a Freight Line (or wait a few seconds for local village woodlot trickle).'
            : 'Build a Lumber Camp & Station to harvest Timber.',
          kind: 'focus_hex',
          hexKey: forestHex,
        });
      }
    }
  }

  if (isBankMarketUnlocked(state)) {
    const missingMarketGoods = (['iron', 'timber', 'ingots', 'plates', 'parts'] as const).some((c) => {
      const need = c === 'iron' || c === 'timber' ? cost[c] : (cost[c] ?? 0);
      if (need <= stock[c]) return false;
      const entry = MARKET_CATALOG.find((m) => m.cargo === c);
      return Boolean(entry && maxTownLv >= entry.requiredTownLevel);
    });
    if (missingMarketGoods) {
      pushUniqueShortcut(shortcuts, {
        id: 'market_buy_goods',
        label: '📦 Buy on Market (B)',
        hint: 'Purchase missing goods directly at the Commodity Exchange.',
        kind: 'open_bank',
      });
    }
  }

  if (state.cash < cost.cash) {
    if (isBankMarketUnlocked(state)) {
      pushUniqueShortcut(shortcuts, {
        id: 'bank_loan_cash',
        label: '🏦 Bank Loan / Sell Goods (B)',
        hint: 'Take a low-interest railway loan or sell stockpiled cargo for instant cash.',
        kind: 'open_bank',
      });
    }
    const hasRunningLine = Object.values(state.trains).some((t) => Boolean(t.lineId));
    if (hasRunningLine && state.speedMultiplier < 2) {
      pushUniqueShortcut(shortcuts, {
        id: 'speed_2x_cash',
        label: 'Boost Speed to 2x (Earn Cash Faster)',
        hint: 'Active freight deliveries generate cash on arrival.',
        kind: 'speed_boost',
      });
    }
    pushUniqueShortcut(shortcuts, {
      id: 'open_lines_cash',
      label: hasRunningLine ? 'Manage Freight Lines (L)' : 'Start Freight Line to Earn Cash (L)',
      hint: 'Deliver Coal, Iron, Timber, or Ingots to towns for cash.',
      kind: 'open_lines',
    });
  }

  return {
    reason: afford.reason ?? 'Insufficient resources',
    shortcuts,
  };
}

export function getBuildingPlacementAdvice(
  state: GameState,
  type: BuildingType,
  hexKey: string
): UnblockAdvice | null {
  const check = canPlaceBuilding(state, type, hexKey);
  if (check.ok) return null;

  const spec = BUILDING_SPECS[type];
  if (spec.requiredTownLevel && getHighestTownLevel(state) < spec.requiredTownLevel) {
    return getTownTierUnblockAdvice(state, spec.requiredTownLevel, spec.label);
  }

  const tile = state.tiles[hexKey];
  if (!tile) return { reason: check.reason ?? 'Out of bounds', shortcuts: [] };

  if (spec.trackMounted && (tile.rails.length !== 1 || tile.rails[0].kind !== 'flat')) {
    return {
      reason: check.reason ?? 'Must place on a single flat track',
      shortcuts: [
        {
          id: 'lay_track_for_stop',
          label: 'Switch to Lay Track Tool (2)',
          hint: 'Lay flat track across this hex first, then build here.',
          kind: 'lay_track',
          hexKey,
        },
      ],
    };
  }

  if (!spec.trackMounted && tile.rails.length > 0) {
    const plot = findBestWorkshopPlot(state);
    return {
      reason: check.reason ?? 'Cannot place building on tracks',
      shortcuts: plot
        ? [
            {
              id: `open_plot_${type}`,
              label: `Jump to Open Plot for ${spec.label}`,
              hint: `Select clear flat land at (${plot}) beside Millbrook.`,
              kind: 'build_at_plot',
              hexKey: plot,
              buildingType: type,
            },
          ]
        : [],
    };
  }

  if (type === 'coal_mine' && tile.resource !== 'coal') {
    const cHex = findNearestUnbuiltResource(state, 'coal');
    return {
      reason: check.reason ?? 'Must place on a Coal deposit',
      shortcuts: cHex
        ? [
            {
              id: 'goto_coal_mine',
              label: 'Go to Nearest Coal Deposit',
              hint: 'Focus on the coal vein to build a Coal Mine.',
              kind: 'focus_hex',
              hexKey: cHex,
            },
          ]
        : [],
    };
  }
  if (type === 'iron_mine' && tile.resource !== 'iron') {
    const iHex = findNearestUnbuiltResource(state, 'iron');
    return {
      reason: check.reason ?? 'Must place on an Iron deposit',
      shortcuts: iHex
        ? [
            {
              id: 'goto_iron_mine',
              label: 'Go to Nearest Iron Deposit',
              hint: 'Focus on the iron ore vein to build an Iron Mine.',
              kind: 'focus_hex',
              hexKey: iHex,
            },
          ]
        : [],
    };
  }
  if (type === 'lumber_camp' && tile.resource !== 'forest') {
    const fHex = findNearestUnbuiltResource(state, 'forest');
    return {
      reason: check.reason ?? 'Must place on a Forest hex',
      shortcuts: fHex
        ? [
            {
              id: 'goto_forest_camp',
              label: 'Go to Nearest Forest',
              hint: 'Focus on timberland to build a Lumber Camp.',
              kind: 'focus_hex',
              hexKey: fHex,
            },
          ]
        : [],
    };
  }
  if (type === 'water_pump' && !isAdjacentToWater(state, hexKey)) {
    const sHex = findNearestShoreHex(state);
    return {
      reason: check.reason ?? 'Must place adjacent to river/water',
      shortcuts: sHex
        ? [
            {
              id: 'goto_river_shore',
              label: 'Go to Open River Shore',
              hint: 'Focus on a flat shore hex beside the river.',
              kind: 'focus_hex',
              hexKey: sHex,
            },
          ]
        : [],
    };
  }

  return getCostUnblockAdvice(state, spec.cost) ?? { reason: check.reason ?? 'Cannot build here', shortcuts: [] };
}

export function getTrainBuildAdvice(
  state: GameState,
  depotId: string,
  locoType: LocoType,
  wagonTypes: WagonType[]
): UnblockAdvice | null {
  const check = canBuildTrain(state, depotId, locoType, wagonTypes);
  if (check.ok) return null;

  const maxTownLv = getHighestTownLevel(state);
  const locoSpec = LOCO_SPECS[locoType];
  const histUnlock = isLocoUnlockedByHistory(state, locoType, maxTownLv);
  if (!histUnlock.ok) {
    if (histUnlock.waitingForEraIndex !== undefined) {
      const eraSnap = evaluateEraProgress(state);
      const shortcuts: UnblockShortcut[] = [];
      if (eraSnap.readyForUnveiling) {
        shortcuts.push({
          id: `unveil_era_${locoType}`,
          label: `🎺 Hold ${eraSnap.nextEra?.dateLabel ?? 'Grand'} Unveiling`,
          hint: `All era goals complete — unveil ${eraSnap.nextEra?.title ?? 'next locomotive'} now!`,
          kind: 'trigger_unveiling',
        });
      }
      shortcuts.push({
        id: `lines_tier_history_${locoType}`,
        label: 'Open Freight Lines (L)',
        hint: `Complete Era goals (${eraSnap.checks.filter((c) => !c.met).map((c) => c.label).join(', ') || 'check Top Bar'}) or grow Millbrook to Lv 2.`,
        kind: 'open_lines',
      });
      if (locoType === 'rocket_1829' && !Object.values(state.buildings).some((b) => b.type === 'smelter')) {
        const plot = findBestWorkshopPlot(state);
        shortcuts.push({
          id: 'build_smelter_rocket',
          label: 'Build Ingot Smelter ($160 · 10Fe · 8T)',
          hint: 'Required for the 1829 Rainhill era & smelting Ingots.',
          kind: 'build_at_plot',
          hexKey: plot ?? state.buildings[state.railworksId]?.hexKey ?? '0,0',
          buildingType: 'smelter',
        });
      }
      return {
        reason: histUnlock.reason ?? 'Complete era goals to unlock',
        shortcuts,
      };
    }
    return getTownTierUnblockAdvice(state, locoSpec.requiredTownLevel, locoSpec.label);
  }

  if (wagonTypes.includes('boxcar') && maxTownLv < 2) {
    return getTownTierUnblockAdvice(state, 2, 'Industrial Boxcar');
  }

  const depot = state.buildings[depotId];
  const tile = depot ? state.tiles[depot.hexKey] : null;
  if (!depot || !tile || tile.rails.length === 0) {
    const rwHex = state.buildings[state.railworksId]?.hexKey ?? '0,0';
    return {
      reason: check.reason ?? 'Build a tracked Station first',
      shortcuts: [
        {
          id: 'build_first_station_fleet',
          label: 'Build First Station at Millbrook',
          hint: 'Creates your initial track & station so trains can spawn.',
          kind: 'build_first_station',
          hexKey: rwHex,
        },
      ],
    };
  }

  const cost = computeTrainComposeCost(locoType, wagonTypes);
  return getCostUnblockAdvice(state, cost) ?? { reason: check.reason ?? 'Cannot manufacture train', shortcuts: [] };
}

export function getUpgradeUnblockAdvice(
  state: GameState,
  cost: ResourceCost | null,
  requiredTownLevel?: 1 | 2 | 3 | 4,
  featureLabel?: string
): UnblockAdvice | null {
  if (requiredTownLevel && getHighestTownLevel(state) < requiredTownLevel) {
    return getTownTierUnblockAdvice(state, requiredTownLevel, featureLabel);
  }
  if (!cost) return null;
  return getCostUnblockAdvice(state, cost);
}
