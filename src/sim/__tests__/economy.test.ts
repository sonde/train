import { describe, expect, it } from 'vitest';
import {
  EMERGENCY_SUPPLY_AMOUNT,
  EMERGENCY_SUPPLY_COST,
  LOCO_COAL_RESERVE,
  addStopToExistingLine,
  addWagonToTrain,
  buildFirstStationBeside,
  buildTrainAtDepot,
  buyEmergencyMaterials,
  canPlaceBuilding,
  computeTrainComposeCost,
  createTrainLine,
  decommissionTrain,
  diagnoseWorkshopProduction,
  evaluateTownIndustrialization,
  findAdjacentTrackForStop,
  findBestNewStationHexBeside,
  getAdjacentBuildings,
  getBuildingUpgradeCost,
  getCargoCashValue,
  getHighestTownLevel,
  getRecommendedStopRoute,
  getTownNextTierRequirements,
  getTrainRepairCost,
  getTrainUpgradeCost,
  isAdjacentToWater,
  moveLineStop,
  optimizeLineStopOrder,
  placeBuilding,
  polishTrain,
  removeWagonFromTrain,
  renameTrain,
  repairTrain,
  replaceTrainWagon,
  setTrainLivery,
  tickBuildingsProduction,
  tickVillageSpawning,
  upgradeBuilding,
  upgradeTrain,
} from '../economy';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, demolishHex, getNetworkStock, getRailworksConnectedHexes, planTrackPath } from '../trackBuilder';
import { emergencyRefuelTrain } from '../trains';
import { createNewGame } from '../worldGen';
import { createStarterNetworkState } from './testHelpers';

describe('economy', () => {
  it('builds first station beside clean Millbrook and allows spawning first train there', () => {
    const clean = createNewGame(4207);
    const spot = findBestNewStationHexBeside(clean, '0,0');
    expect(spot).not.toBeNull();
    expect(spot!.hexKey).toBe('0,-1');

    const res = buildFirstStationBeside(clean, '0,0');
    expect(res.ok).toBe(true);
    expect(res.building?.type).toBe('train_stop');
    expect(res.building?.name).toBe('Millbrook Station');
    expect(clean.tiles['0,-1'].rails).toHaveLength(1);

    const trainRes = buildTrainAtDepot(clean, res.building!.id, 'tank_040', ['flatbed', 'flatbed'], null);
    expect(trainRes.ok).toBe(true);
    expect(trainRes.train?.lastHexKey).toBe('0,-1');
  });

  it('validates and places all building types and rejects invalid sites', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 300;
    rw.storage.timber = 300;

    // Water adjacency & Railworks/Town rejection
    expect(isAdjacentToWater(state, '0,0')).toBe(true);
    expect(canPlaceBuilding(state, 'railworks', '-1,0').ok).toBe(false);
    expect(canPlaceBuilding(state, 'town', '-1,0').ok).toBe(false);
    expect(canPlaceBuilding(state, 'iron_mine', '0,1').ok).toBe(false); // Water hex

    // Iron Mine & Lumber Camp on matching deposits
    expect(canPlaceBuilding(state, 'iron_mine', '2,-4').ok).toBe(false); // Forest, not iron
    expect(placeBuilding(state, 'iron_mine', '-3,-2').ok).toBe(true);
    expect(placeBuilding(state, 'lumber_camp', '2,-4').ok).toBe(true);

    // Water Pump must be adjacent to water
    expect(canPlaceBuilding(state, 'water_pump', '4,-2').ok).toBe(false); // Dry land
    expect(placeBuilding(state, 'water_pump', '-1,0').ok).toBe(true); // Adjacent to (-1,1) river

    // Build flat track west on (-2,0), (-3,0), (-4,0) via (-1,-1) so (-1,0) keeps Water Pump
    for (const k of ['-1,-1', '-2,0', '-3,0', '-4,0']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    state.tiles['-1,0'].rails = [];
    state.tiles['-1,0'].buildingId = null;
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-4,0')).ok).toBe(true);

    expect(placeBuilding(state, 'train_stop', '-2,0').ok).toBe(true);
    expect(placeBuilding(state, 'coaling_tower', '-3,0').ok).toBe(true);
    expect(placeBuilding(state, 'water_tower', '-4,0').ok).toBe(true);

    // Depot on (-1,0)
    expect(placeBuilding(state, 'depot', '-1,0').ok).toBe(true);

    // Adjacent buildings lookup
    const adjToRw = getAdjacentBuildings(state, '0,0');
    expect(adjToRw.some((b) => b.type === 'depot')).toBe(true);
  });

  it('upgrades buildings Lv1 -> Lv2 -> Lv3 -> max and ticks passive production', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 300;
    rw.storage.timber = 300;

    const mine = placeBuilding(state, 'iron_mine', '-3,-2').building!;
    expect(mine.level).toBe(1);
    const c1 = getBuildingUpgradeCost(mine)!;
    expect(c1.cash).toBeGreaterThan(0);
    expect(upgradeBuilding(state, mine.id).ok).toBe(true);
    expect(mine.level).toBe(2);
    expect(upgradeBuilding(state, mine.id).ok).toBe(true);
    expect(mine.level).toBe(3);
    expect(getBuildingUpgradeCost(mine)).toBeNull();
    expect(upgradeBuilding(state, mine.id).ok).toBe(false);

    // Production tick fills mine & water pump feeds adjacent water tower
    for (const k of ['-1,0', '-2,0', '-2,1']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
    }
    state.tiles['-1,1'].elevation = 0;
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-2,0')).ok).toBe(true);
    const tower = placeBuilding(state, 'water_tower', '-2,0').building!;
    tower.storage.water = 0;
    // Place Water Pump on (-2,1) which has no rails, is adjacent to (-1,1) river AND adjacent to (-2,0) tower!
    const pump = placeBuilding(state, 'water_pump', '-2,1').building!;
    const ironBefore = mine.storage.iron;

    tickBuildingsProduction(state, 5);
    expect(mine.storage.iron).toBeGreaterThan(ironBefore);
    expect(pump.storage.water + tower.storage.water).toBeGreaterThan(0);
  });

  it('builds trains, enforces freight_280 unlock, upgrades boilers/tenders, and scales town cargo values', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 300;
    rw.storage.timber = 300;

    const line = createTrainLine(state, 'Ore Run');
    expect(line.stops).toEqual([]);

    const cost = computeTrainComposeCost('tank_040', ['hopper', 'flatbed', 'tanker']);
    expect(cost.cash).toBe(150 + 35 + 35 + 50);

    // 2-8-0 locked until Milestone 2
    expect(buildTrainAtDepot(state, rw.id, 'freight_280', ['hopper'], line.id).ok).toBe(false);
    state.unlocked.freight280 = true;
    const heavyRes = buildTrainAtDepot(state, rw.id, 'freight_280', ['hopper', 'hopper'], line.id);
    expect(heavyRes.ok).toBe(true);
    const train = heavyRes.train!;

    // Boiler & Tender upgrades (Lv1 -> Lv2 -> Lv3 Superheater)
    expect(getTrainUpgradeCost('boiler', 1)).not.toBeNull();
    expect(getTrainUpgradeCost('boiler', 2)).not.toBeNull();
    expect(getTrainUpgradeCost('boiler', 3)).toBeNull();
    const spdBefore = train.maxSpeed;
    const coalBefore = train.maxCoal;
    expect(upgradeTrain(state, train.id, 'boiler').ok).toBe(true);
    expect(train.maxSpeed).toBeGreaterThan(spdBefore);
    // Superheater Lv 3 requires Town Lv 3
    expect(upgradeTrain(state, train.id, 'boiler').ok).toBe(false);
    expect(upgradeTrain(state, train.id, 'tender').ok).toBe(true);
    expect(train.maxCoal).toBeGreaterThan(coalBefore);
    expect(upgradeTrain(state, train.id, 'tender').ok).toBe(false);

    // Highland town cargo payout bonus
    expect(getCargoCashValue('iron', 3)).toBeGreaterThan(getCargoCashValue('iron', 2));
    expect(getCargoCashValue('iron', 2)).toBeGreaterThan(getCargoCashValue('iron', 1));
  });

  it('allows train_stop on curved flat tracks and supports emergency supply purchase', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.tiles['-1,0'].elevation = 1;
    state.tiles['-1,0'].buildingId = null;
    state.tiles['-1,0'].rails = [{ portA: 0, portB: 4, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];

    const stopRes = placeBuilding(state, 'train_stop', '-1,0');
    expect(stopRes.ok).toBe(true);

    const cash0 = state.cash;
    const iron0 = rw.storage.iron;
    const timber0 = rw.storage.timber;
    expect(buyEmergencyMaterials(state).ok).toBe(true);
    expect(state.cash).toBe(cash0 - EMERGENCY_SUPPLY_COST);
    expect(rw.storage.iron).toBe(iron0 + EMERGENCY_SUPPLY_AMOUNT);
    expect(rw.storage.timber).toBe(timber0 + EMERGENCY_SUPPLY_AMOUNT);

    state.cash = 10;
    expect(buyEmergencyMaterials(state).ok).toBe(false);
  });

  it('finds adjacent flat track for train stops, recommends cargo routes, and adds resolved stops', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 300;
    rw.storage.timber = 300;

    for (let q = -4; q <= 0; q++) {
      for (let r = -2; r <= 2; r++) {
        const k = `${q},${r}`;
        if (k === '0,0' || !state.tiles[k]) continue;
        state.tiles[k].elevation = 1;
        state.tiles[k].buildingId = null;
        state.tiles[k].rails = [];
        state.tiles[k].resource = 'none';
      }
    }

    // Place Coal Mine at (-2,-1)
    state.tiles['-2,-1'].resource = 'coal';
    const mine = placeBuilding(state, 'coal_mine', '-2,-1').building!;

    // Isolated bridge on (-1,-1) should be ignored; flat connected track on (-2,0) should be selected!
    state.tiles['-1,-1'].elevation = 0;
    state.tiles['-1,-1'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'bridge', tier: 'iron' }];
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-3,0')).ok).toBe(true);

    const rwHexes = getRailworksConnectedHexes(state);
    const stopHex = findAdjacentTrackForStop(state, mine.hexKey, rwHexes);
    expect(stopHex).toBe('-2,0');

    const stop = placeBuilding(state, 'train_stop', stopHex!).building!;
    const rec = getRecommendedStopRoute(state, stop);
    expect(rec.cargoFilter).toBe('coal');
    expect(rec.stopAction).toBe('load');
    expect(rec.wagons).toEqual(['hopper', 'hopper']);

    // addStopToExistingLine resolves clicking the Mine itself to its adjacent Train Stop!
    const line = createTrainLine(state, 'Coal Line');
    const added = addStopToExistingLine(state, line.id, mine.id);
    expect(added.ok).toBe(true);
    expect(added.stopBuilding?.id).toBe(stop.id);
    expect(added.cargoFilter).toBe('coal');
    expect(line.stops).toHaveLength(1);
    expect(line.stops[0].buildingId).toBe(stop.id);
  });

  it('expands Railworks capacity with storage yards, smelts ingots, and spawns dynamic villages', () => {
    const state = createStarterNetworkState(4207);
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 300;
    rw.storage.timber = 300;
    rw.storage.coal = 200;

    for (const k of ['0,-1', '-1,-1', '1,-1']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].rails = [];
      state.tiles[k].resource = 'none';
    }

    const baseCap = rw.capacity;
    const yard = placeBuilding(state, 'storage_yard', '0,-1').building!;
    expect(rw.capacity).toBe(baseCap + 120);
    expect(demolishHex(state, yard.hexKey).ok).toBe(true);
    expect(rw.capacity).toBe(baseCap);

    // Place Ingot Smelter beside Central Railworks (0,0) & Railway Sleepers Yard (1,-2):
    // it pulls iron & coal, smelts ingots, and transfers finished ingots into adjacent Storage Yard
    expect(placeBuilding(state, 'smelter', '1,-1').ok).toBe(true);
    const ingotsBefore = state.stats.ingotsProduced;
    tickBuildingsProduction(state, 5);
    const totalStoredIngots = Object.values(state.buildings).reduce((sum, b) => sum + b.storage.ingots, 0);
    expect(totalStoredIngots).toBeGreaterThan(0);
    expect(state.stats.ingotsProduced).toBeGreaterThan(ingotsBefore);

    // Route recommendation beside smelter picks ingots on Flatbeds
    state.tiles['2,-1'].elevation = 1;
    state.tiles['2,-1'].buildingId = null;
    state.tiles['2,-1'].rails = [{ portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' }];
    const smStop = placeBuilding(state, 'train_stop', '2,-1').building!;
    const smRec = getRecommendedStopRoute(state, smStop);
    expect(smRec.cargoFilter).toBe('ingots');
    expect(smRec.wagons).toEqual(['flatbed', 'flatbed']);

    // Dynamic village spawning when timer expires
    const pendingBefore = state.pendingVillages.length;
    state.time = state.nextVillageSpawnTime + 1;
    const newVillage = tickVillageSpawning(state);
    expect(newVillage).not.toBeNull();
    expect(newVillage!.type).toBe('town');
    expect(state.pendingVillages.length).toBe(pendingBefore - 1);
    expect(state.events.some((e) => e.type === 'village')).toBe(true);
  });

  it('gates 2nd trains behind Steel Plates, Machined Parts & Town Industrialization Tiers Lv 1..4', () => {
    const state = createNewGame(4207);
    const millbrook = state.buildings[state.railworksId];

    // 1. Starter station & Train #1 consume starter kit (8 Plates -> 1, 6 Parts -> 0)
    const st = buildFirstStationBeside(state, millbrook.hexKey).building!;
    const t1 = buildTrainAtDepot(state, st.id, 'tank_040', ['hopper', 'flatbed'], null, 'Starter');
    expect(t1.ok).toBe(true);
    expect(millbrook.storage.parts).toBe(0);

    // Even with plenty of cash & iron, cannot pop out a 2nd train without Steel Plates & Machined Parts
    state.cash = 5000;
    millbrook.storage.iron = 200;
    millbrook.storage.timber = 200;
    millbrook.storage.coal = 200;
    const t2NoPlates = buildTrainAtDepot(state, st.id, 'tank_040', ['hopper'], null, 'TooEarly');
    expect(t2NoPlates.ok).toBe(false);
    expect(t2NoPlates.reason).toContain('Steel Plates');

    millbrook.storage.plates = 10;
    const t2NoParts = buildTrainAtDepot(state, st.id, 'tank_040', ['hopper'], null, 'TooEarly');
    expect(t2NoParts.ok).toBe(false);
    expect(t2NoParts.reason).toContain('Machined Parts');
    millbrook.storage.plates = 1;

    // Rolling Mill & Machine Works locked at Town Lv 1
    expect(canPlaceBuilding(state, 'rolling_mill', '1,-2').ok).toBe(false);
    expect(canPlaceBuilding(state, 'machine_works', '0,-2').ok).toBe(false);

    // 2. Grow Millbrook Lv 1 -> Lv 2 Foundry Town
    millbrook.totalDelivered = 65;
    expect(getTownNextTierRequirements(state, millbrook).allMet).toBe(true);
    expect(evaluateTownIndustrialization(state, millbrook)).toBe(true);
    expect(millbrook.level).toBe(2);
    expect(getHighestTownLevel(state)).toBe(2);

    // Now Rolling Mill & Smelter unlock!
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '-1,-1')).ok).toBe(true);
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '1,-1')).ok).toBe(true);
    const smelter = placeBuilding(state, 'smelter', '-1,0').building!;
    smelter.storage.iron = 80;
    smelter.storage.coal = 80;
    tickBuildingsProduction(state, 15);
    expect(smelter.storage.ingots).toBeGreaterThanOrEqual(4);

    // Transfer ingots into Railworks/connected storage and build Rolling Mill + Machine Works beside Millbrook
    millbrook.storage.ingots += 30;
    const mill = placeBuilding(state, 'rolling_mill', '0,-2').building!;
    expect(mill.type).toBe('rolling_mill');
    mill.storage.ingots = 40;
    mill.storage.coal = 40;
    tickBuildingsProduction(state, 15);
    expect(state.stats.platesProduced).toBeGreaterThanOrEqual(8);
    expect(getNetworkStock(state).plates).toBeGreaterThanOrEqual(8);

    // Rail-connect Machine Works beside (-1,-1) at (-1,0) — use (-2,0) & Machine Works at (-1,0) already taken by smelter, put at (1,-2) beside (1,-1)!
    const works = placeBuilding(state, 'machine_works', '1,-2').building!;
    works.storage.plates = 30;
    works.storage.ingots = 30;
    tickBuildingsProduction(state, 15);
    expect(works.storage.parts).toBeGreaterThanOrEqual(10);

    // Networked stock pools Parts & Plates from connected Machine Works / Rolling Mill, enabling 4-4-0 Mixed + Boxcar!
    const netStock = getNetworkStock(state);
    expect(netStock.plates).toBeGreaterThanOrEqual(12);
    expect(netStock.parts).toBeGreaterThanOrEqual(10);
    const t2American = buildTrainAtDepot(state, st.id, 'american_440', ['boxcar', 'flatbed'], null, 'No. 2 American');
    expect(t2American.ok).toBe(true);

    // 3. Advance to Lv 3 Steel City (unlocks 2-8-0 Freight) & Lv 4 Railway Metropolis (unlocks 4-6-2 Pacific)
    millbrook.totalDelivered = 360;
    expect(evaluateTownIndustrialization(state, millbrook)).toBe(true);
    expect(millbrook.level).toBe(4);

    millbrook.storage.plates += 40;
    millbrook.storage.parts += 40;
    const t3Pacific = buildTrainAtDepot(state, st.id, 'pacific_462', ['boxcar'], null, 'No. 3 Pacific');
    expect(t3Pacific.ok).toBe(true);
  });

  it('shares Millbrook workshop inputs while preserving Coal reserve, diagnoses shortages, and runs remote Rolling Mill Auto In/Out loops', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const millbrook = state.buildings[state.railworksId]!;
    state.cash = 5000;
    millbrook.level = 2;
    millbrook.storage.iron = 80;
    millbrook.storage.timber = 80;
    millbrook.storage.coal = 18;
    millbrook.storage.ingots = 24;

    const hubStop = buildFirstStationBeside(state, millbrook.hexKey).building!;

    // Smelter placed adjacent to Millbrook shares Millbrook stock AND leaves LOCO_COAL_RESERVE untouched
    const smelter = placeBuilding(state, 'smelter', '-1,0').building!;
    expect(diagnoseWorkshopProduction(state, smelter).status).toBe('producing');
    tickBuildingsProduction(state, 15);
    expect(millbrook.storage.coal).toBeGreaterThanOrEqual(LOCO_COAL_RESERVE);

    // Remote Rolling Mill 3 hexes east (-2,-1? no, east at 3,-1 beside station 2,-1)
    expect(commitTrackPlan(state, planTrackPath(state, hubStop.hexKey, '2,-1')).ok).toBe(true);
    for (const k of ['3,-1', '2,-1']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].resource = 'none';
    }
    const remStop = placeBuilding(state, 'train_stop', '2,-1').building!;
    expect(remStop.type).toBe('train_stop');
    const remMill = placeBuilding(state, 'rolling_mill', '3,-1').building!;

    // Before train delivery, diagnoseWorkshopProduction flags missing inputs at remote mill
    const remDiagBefore = diagnoseWorkshopProduction(state, remMill);
    expect(remDiagBefore.status).toBe('missing_inputs');
    expect(remDiagBefore.missing.some((m) => m.cargo === 'ingots')).toBe(true);

    // Adding Millbrook Station + Remote Rolling Mill defaults Mill to Auto (both/any) & promotes Millbrook to Auto (both/any)
    const line = createTrainLine(state, 'Mill Loop');
    expect(addStopToExistingLine(state, line.id, hubStop.id).action).toBe('unload');
    const addMill = addStopToExistingLine(state, line.id, remMill.id);
    expect(addMill.ok).toBe(true);
    expect(addMill.action).toBe('both');
    expect(addMill.cargoFilter).toBe('any');
    expect(line.stops[0].action).toBe('both');

    // Run a shuttle train with Flatbed + Hopper: should haul Ingots & Coal to remote Rolling Mill, roll Plates, and deliver Plates back!
    millbrook.storage.coal = 40;
    millbrook.storage.ingots = 20;
    millbrook.storage.plates = 10;
    millbrook.storage.parts = 10;
    const train = buildTrainAtDepot(state, hubStop.id, 'penydarren_1804', ['flatbed', 'hopper'], line.id).train!;

    const platesDeliveredBefore = state.stats.deliveredToRailworks.plates ?? 0;
    for (let i = 0; i < 400; i++) {
      runner.step(state, 0.1);
    }
    expect(state.stats.platesProduced).toBeGreaterThan(0);
    expect(state.stats.deliveredToRailworks.plates).toBeGreaterThan(platesDeliveredBefore);

    // Test station shifting & auto-ordering
    for (const k of ['-1,-1', '-2,-1']) {
      state.tiles[k].elevation = 1;
      state.tiles[k].buildingId = null;
      state.tiles[k].resource = 'none';
    }
    expect(commitTrackPlan(state, planTrackPath(state, '0,-1', '-2,-1')).ok).toBe(true);
    const farStop = placeBuilding(state, 'train_stop', '-2,-1').building!;
    addStopToExistingLine(state, line.id, farStop.id);
    expect(line.stops).toHaveLength(3);
    const targetBldId = line.stops[2].buildingId;
    train.currentStopIndex = 2;
    expect(moveLineStop(state, line.id, 2, 1)).toBe(true);
    expect(line.stops[1].buildingId).toBe(targetBldId);
    expect(train.currentStopIndex).toBe(1);
    expect(optimizeLineStopOrder(state, line.id)).toBe(true);
    expect(line.stops[0].buildingId).toBe(hubStop.id);
  });

  it('supports on-spot emergency Coal refuel and complete per-trainset workshop customization, repair, wagons & decommission', () => {
    const state = createStarterNetworkState(4207);
    const runner = new SimulationRunner();
    const rw = state.buildings[state.railworksId]!;
    state.cash = 5000;
    rw.level = 2;
    const starterTown = Object.values(state.buildings).find((b) => b.type === 'town');
    if (starterTown) starterTown.level = 2;
    rw.storage.iron = 100;
    rw.storage.timber = 100;
    rw.storage.plates = 40;
    rw.storage.parts = 40;

    const train = Object.values(state.trains)[0]!;
    train.coal = 0.02;
    for (let i = 0; i < 10; i++) runner.step(state, 0.1);
    expect(train.status).toBe('stalled_coal');

    const refuel = emergencyRefuelTrain(state, train.id);
    expect(refuel.ok).toBe(true);
    expect(train.status).toBe('running');
    expect(train.coal).toBe(train.maxCoal);

    // Rename, Livery paint, Polish, Condition wear & Repair
    expect(renameTrain(state, train.id, 'Midland Express').ok).toBe(true);
    expect(train.name).toBe('Midland Express');
    expect(setTrainLivery(state, train.id, '#8f2222').ok).toBe(true);
    expect(train.liveryColor).toBe('#8f2222');
    expect(polishTrain(state, train.id).ok).toBe(true);
    expect(train.polished).toBe(true);
    train.condition = 50;
    expect(getTrainRepairCost(train)).toBeGreaterThan(0);
    expect(repairTrain(state, train.id).ok).toBe(true);
    expect(train.condition).toBe(100);

    // Add, Swap, Remove wagons + Steam Brakes upgrade
    const origCount = train.wagons.length;
    expect(addWagonToTrain(state, train.id, 'boxcar').ok).toBe(true);
    expect(train.wagons).toHaveLength(origCount + 1);
    expect(replaceTrainWagon(state, train.id, train.wagons.length - 1, 'tanker').ok).toBe(true);
    expect(train.wagons[train.wagons.length - 1].type).toBe('tanker');
    expect(removeWagonFromTrain(state, train.id, train.wagons.length - 1).ok).toBe(true);
    expect(train.wagons).toHaveLength(origCount);
    expect(upgradeTrain(state, train.id, 'brakes').ok).toBe(true);
    expect(train.brakeLevel).toBe(2);

    // Decommission trainset refunds salvage cash + deletes train
    const cashBeforeScrap = state.cash;
    const scrap = decommissionTrain(state, train.id);
    expect(scrap.ok).toBe(true);
    expect(state.cash).toBeGreaterThan(cashBeforeScrap);
    expect(state.trains[train.id]).toBeUndefined();
  });
});
