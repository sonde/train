import { describe, expect, it } from 'vitest';
import {
  addWagonToTrain,
  buildTrainAtDepot,
  computeTrainComposeCost,
  createTrainLine,
  decommissionTrain,
  getBuildingUpgradeCost,
  manufactureWagonToYard,
  placeBuilding,
  removeWagonFromTrain,
  scrapYardWagon,
  upgradeBuilding,
} from '../economy';
import { commitTrackPlan, commitTrackReshape, demolishHex, planTrackPath, planTrackReshape, upgradeTrackToSteel } from '../trackBuilder';
import { BUILDING_SPECS, Building, STEEL_UPGRADE_COST } from '../types';
import { UndoStack } from '../undo';
import { createStarterNetworkState as createNewGame } from './testHelpers';

describe('UndoStack', () => {
  it('undoes lay_track and refunds 100% of cash, iron, and timber', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack();
    const rw = state.buildings[state.railworksId];
    const cash0 = state.cash;
    const iron0 = rw.storage.iron;
    const timber0 = rw.storage.timber;

    const plan = planTrackPath(state, '0,0', '-3,0');
    expect(plan.valid).toBe(true);
    const addedSegs = plan.segmentsToAdd
      .filter((s) => !s.alreadyExists)
      .map((s) => ({
        hexKey: s.hexKey,
        portA: s.portA,
        portB: s.portB,
        elevA: s.elevA,
        elevB: s.elevB,
      }));
    expect(commitTrackPlan(state, plan).ok).toBe(true);
    undo.push({ kind: 'lay_track', label: 'Lay track', segments: addedSegs, cost: { ...plan.totalCost } });

    expect(state.tiles['-1,0'].rails.length).toBe(1);
    expect(state.cash).toBeLessThan(cash0);

    const res = undo.undo(state);
    expect(res.ok).toBe(true);
    expect(state.tiles['-1,0'].rails.length).toBe(0);
    expect(state.tiles['-2,0'].rails.length).toBe(0);
    expect(state.cash).toBe(cash0);
    expect(rw.storage.iron).toBe(iron0);
    expect(rw.storage.timber).toBe(timber0);
  });

  it('undoes place_building and refunds full cost', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack();
    const rw = state.buildings[state.railworksId];
    const cash0 = state.cash;
    const iron0 = rw.storage.iron;
    const timber0 = rw.storage.timber;

    const res = placeBuilding(state, 'iron_mine', '-3,-2');
    expect(res.ok).toBe(true);
    const bld = res.building!;
    undo.push({
      kind: 'place_building',
      label: 'Build Iron Mine',
      buildingId: bld.id,
      hexKey: '-3,-2',
      cost: { ...BUILDING_SPECS.iron_mine.cost },
    });

    const u = undo.undo(state);
    expect(u.ok).toBe(true);
    expect(state.tiles['-3,-2'].buildingId).toBeNull();
    expect(state.buildings[bld.id]).toBeUndefined();
    expect(state.cash).toBe(cash0);
    expect(rw.storage.iron).toBe(iron0);
    expect(rw.storage.timber).toBe(timber0);
  });

  it('undoes demolish and restores building, lines, and reverses refund', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack();
    const rw = state.buildings[state.railworksId];
    const cashAfterBuild = (() => {
      const r = placeBuilding(state, 'iron_mine', '-3,-2');
      expect(r.ok).toBe(true);
      return { cash: state.cash, iron: rw.storage.iron, timber: rw.storage.timber, id: r.building!.id };
    })();

    const tile = state.tiles['-3,-2'];
    const prevBuilding = JSON.parse(JSON.stringify(state.buildings[tile.buildingId!])) as Building;
    const prevLinesJson = JSON.stringify(state.lines);
    const cashBefore = state.cash;
    const ironBefore = rw.storage.iron;
    const timberBefore = rw.storage.timber;

    expect(demolishHex(state, '-3,-2').ok).toBe(true);
    undo.push({
      kind: 'demolish',
      label: 'Demolish Iron Mine',
      hexKey: '-3,-2',
      prevRails: [],
      prevBuilding,
      prevLinesJson,
      refundGiven: {
        cash: state.cash - cashBefore,
        iron: rw.storage.iron - ironBefore,
        timber: rw.storage.timber - timberBefore,
      },
    });
    expect(state.tiles['-3,-2'].buildingId).toBeNull();

    const u = undo.undo(state);
    expect(u.ok).toBe(true);
    expect(state.tiles['-3,-2'].buildingId).toBe(cashAfterBuild.id);
    expect(state.cash).toBe(cashAfterBuild.cash);
    expect(rw.storage.iron).toBe(cashAfterBuild.iron);
    expect(rw.storage.timber).toBe(cashAfterBuild.timber);
  });

  it('undoes upgrade_building, build_train, and lines_change', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack();
    const rw = state.buildings[state.railworksId];
    const cash0 = state.cash;

    // 1. Upgrade building
    const upCost = getBuildingUpgradeCost(rw)!;
    const prevLevel = rw.level;
    const prevCapacity = rw.capacity;
    expect(upgradeBuilding(state, rw.id).ok).toBe(true);
    undo.push({
      kind: 'upgrade_building',
      label: 'Upgrade Railworks',
      buildingId: rw.id,
      prevLevel,
      prevCapacity,
      cost: upCost,
    });

    // 2. Lines change
    const prevLinesJson = JSON.stringify(state.lines);
    const line = createTrainLine(state, 'Test Line');
    undo.push({ kind: 'lines_change', label: 'Create Line', prevLinesJson });

    // 3. Build train
    const trainCost = computeTrainComposeCost('penydarren_1804', ['hopper']);
    const tr = buildTrainAtDepot(state, rw.id, 'penydarren_1804', ['hopper'], line.id);
    expect(tr.ok).toBe(true);
    undo.push({ kind: 'build_train', label: 'Build Train', trainId: tr.train!.id, cost: trainCost });

    expect(undo.undo(state).ok).toBe(true);
    expect(state.trains[tr.train!.id]).toBeUndefined();

    expect(undo.undo(state).ok).toBe(true);
    expect(state.lines[line.id]).toBeUndefined();

    expect(undo.undo(state).ok).toBe(true);
    expect(rw.level).toBe(prevLevel);
    expect(rw.capacity).toBe(prevCapacity);
    expect(state.cash).toBe(cash0);
  });

  it('undoes steel_upgrade, refuses train-occupied track undo, and handles clear/cap', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack(2);
    const rw = state.buildings[state.railworksId];
    state.unlocked.steelRails = true;

    const cash0 = state.cash;
    const iron0 = rw.storage.iron;
    const prevTiers = state.tiles['2,0'].rails.map((r) => r.tier);
    expect(upgradeTrackToSteel(state, '2,0').ok).toBe(true);
    undo.push({
      kind: 'steel_upgrade',
      label: 'Steel Upgrade',
      hexKey: '2,0',
      prevTiers,
      cost: { ...STEEL_UPGRADE_COST },
    });

    expect(undo.canUndo()).toBe(true);
    expect(undo.peekLabel()).toBe('Steel Upgrade');
    expect(undo.undo(state).ok).toBe(true);
    expect(state.tiles['2,0'].rails[0].tier).toBe('iron');
    expect(state.cash).toBe(cash0);
    expect(rw.storage.iron).toBe(iron0);
    expect(undo.canUndo()).toBe(false);

    // Train currently occupies 1,0 -> refuse undoing 1,0 rail
    undo.push({
      kind: 'lay_track',
      label: 'Occupied Rail',
      segments: [{ hexKey: '1,0', portA: 0, portB: 3, elevA: 1, elevB: 1 }],
      cost: { cash: 10, iron: 1, timber: 1 },
    });
    expect(undo.undo(state).ok).toBe(false);

    // Cap at maxSize=2 & clear()
    undo.push({ kind: 'lines_change', label: 'L1', prevLinesJson: '{}' });
    undo.push({ kind: 'lines_change', label: 'L2', prevLinesJson: '{}' });
    expect(undo.peekLabel()).toBe('L2');
    undo.clear();
    expect(undo.canUndo()).toBe(false);
    expect(undo.undo(state).ok).toBe(false);
  });

  it('undoes reshape_track and restores original rails and net cost', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack();
    const rw = state.buildings[state.railworksId];
    state.cash = 5000;
    rw.storage.iron = 200;
    rw.storage.timber = 200;

    for (let q = -5; q <= -1; q++) {
      for (let r = -2; r <= 1; r++) {
        const k = `${q},${r}`;
        if (state.tiles[k]) {
          state.tiles[k].elevation = 1;
          state.tiles[k].buildingId = null;
          state.tiles[k].rails = [];
        }
      }
    }
    expect(commitTrackPlan(state, planTrackPath(state, '0,0', '-5,0')).ok).toBe(true);
    const cashAfterLay = state.cash;

    const reshape = planTrackReshape(state, '-2,0', '-2,-1');
    expect(reshape.valid).toBe(true);
    expect(commitTrackReshape(state, reshape).ok).toBe(true);
    const newSegs = reshape.newPlan!.segmentsToAdd
      .filter((s) => !s.alreadyExists)
      .map((s) => ({
        hexKey: s.hexKey,
        portA: s.portA,
        portB: s.portB,
        elevA: s.elevA,
        elevB: s.elevB,
      }));
    undo.push({
      kind: 'reshape_track',
      label: 'Reshape Track',
      oldSegments: reshape.oldSegments,
      newSegments: newSegs,
      deltaCost: { ...reshape.deltaCost },
    });
    expect(state.tiles['-2,-1'].rails.length).toBeGreaterThan(0);

    expect(undo.undo(state).ok).toBe(true);
    expect(state.tiles['-2,-1'].rails.length).toBe(0);
    expect(state.tiles['-2,0'].rails.length).toBe(1);
    expect(state.cash).toBe(cashAfterLay);
  });

  it('undoes train sales (decommission), train wagon sales (with cargo), spare wagon sales, and wagon purchases', () => {
    const state = createNewGame(4207);
    const undo = new UndoStack();
    const rw = state.buildings[state.railworksId];
    state.cash = 1000;
    rw.storage.iron = 100;
    rw.storage.timber = 100;
    rw.storage.coal = 50;

    const train = Object.values(state.trains)[0];
    expect(train).toBeDefined();

    // 1. Purchase & couple a wagon -> undo removes wagon & refunds cost
    const cashBeforeAdd = state.cash;
    const ironBeforeAdd = rw.storage.iron;
    const timberBeforeAdd = rw.storage.timber;
    const wCountBefore = train.wagons.length;
    expect(addWagonToTrain(state, train.id, 'flatbed').ok).toBe(true);
    undo.push({
      kind: 'add_train_wagon',
      label: 'Buy Flatbed',
      trainId: train.id,
      wagonIndex: train.wagons.length - 1,
      cost: {
        cash: cashBeforeAdd - state.cash,
        iron: ironBeforeAdd - rw.storage.iron,
        timber: timberBeforeAdd - rw.storage.timber,
      },
    });
    expect(train.wagons.length).toBe(wCountBefore + 1);
    expect(undo.undo(state).ok).toBe(true);
    expect(train.wagons.length).toBe(wCountBefore);
    expect(state.cash).toBe(cashBeforeAdd);
    expect(rw.storage.iron).toBe(ironBeforeAdd);

    // 2. Scrap/sell a loaded wagon off a train -> undo restores wagon + cargo & reverses refund
    train.wagons[0].cargo = 'coal';
    train.wagons[0].amount = 10;
    const cashBeforeScrapW = state.cash;
    const coalBeforeScrapW = rw.storage.coal;
    const prevWagon = { ...train.wagons[0] };
    const rmW = removeWagonFromTrain(state, train.id, 0);
    expect(rmW.ok).toBe(true);
    undo.push({
      kind: 'sell_train_wagon',
      label: 'Scrap Hopper',
      trainId: train.id,
      wagonIndex: 0,
      prevWagon,
      refundGiven: { ...rmW.refund! },
      returnedCargo: rmW.returnedCargo,
      returnedAmount: rmW.returnedAmount,
    });
    expect(state.cash).toBeGreaterThan(cashBeforeScrapW);
    expect(undo.undo(state).ok).toBe(true);
    expect(train.wagons.length).toBe(wCountBefore);
    expect(train.wagons[0].cargo).toBe('coal');
    expect(train.wagons[0].amount).toBe(10);
    expect(state.cash).toBe(cashBeforeScrapW);
    expect(rw.storage.coal).toBe(coalBeforeScrapW);

    // 3. Build & scrap a spare wagon -> undo restores spare wagon & reverses refund, then undo purchase
    expect(manufactureWagonToYard(state, 'hopper').ok).toBe(true);
    const spareIdx = (state.yardWagons?.length ?? 1) - 1;
    const cashBeforeSpareScrap = state.cash;
    const spRes = scrapYardWagon(state, spareIdx);
    expect(spRes.ok).toBe(true);
    undo.push({
      kind: 'sell_spare_wagon',
      label: 'Scrap Spare Hopper',
      spareIndex: spareIdx,
      wagonType: spRes.wagonType!,
      refundGiven: { ...spRes.refund! },
    });
    expect(state.yardWagons?.length ?? 0).toBe(spareIdx);
    expect(undo.undo(state).ok).toBe(true);
    expect(state.yardWagons?.[spareIdx]).toBe('hopper');
    expect(state.cash).toBe(cashBeforeSpareScrap);

    // 4. Sell / decommission entire train -> undo restores exact train & reverses salvage refund
    const cashBeforeTrainSale = state.cash;
    const ironBeforeTrainSale = rw.storage.iron;
    const timberBeforeTrainSale = rw.storage.timber;
    const prevTrainJson = JSON.stringify(train);
    const decommRes = decommissionTrain(state, train.id);
    expect(decommRes.ok).toBe(true);
    expect(state.trains[train.id]).toBeUndefined();
    undo.push({
      kind: 'sell_train',
      label: `Scrap ${train.name}`,
      prevTrainJson,
      refundGiven: { ...decommRes.refund! },
    });
    expect(state.cash).toBeGreaterThan(cashBeforeTrainSale);

    expect(undo.undo(state).ok).toBe(true);
    expect(state.trains[train.id]).toBeDefined();
    expect(state.trains[train.id].name).toBe(train.name);
    expect(state.trains[train.id].wagons.length).toBe(wCountBefore);
    expect(state.cash).toBe(cashBeforeTrainSale);
    expect(rw.storage.iron).toBe(ironBeforeTrainSale);
    expect(rw.storage.timber).toBe(timberBeforeTrainSale);
  });
});
