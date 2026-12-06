import { describe, expect, it } from 'vitest';
import {
  buildFirstStationBeside,
  buildTrainAtDepot,
  createTrainLine,
  evaluateTownIndustrialization,
  getAdjacentBuildings,
  getHubStopBuilding,
  placeBuilding,
  tickBuildingsProduction,
} from '../economy';
import { evaluateGuide } from '../guide';
import { hexDistance, hexNeighbors } from '../hex';
import { HISTORICAL_ERAS } from '../history';
import { buildSignalBlocks } from '../signaling';
import { SimulationRunner } from '../simulation';
import { commitTrackPlan, getRailworksConnectedHexes, planTrackPath } from '../trackBuilder';
import { createNewGame } from '../worldGen';

describe('Station Auto-Expansion, Science/Economy Timeline & New Mechanics', () => {
  it('defines a complete 7-era science and economic progress timeline and spawns Frostpeak Ski Slopes', () => {
    expect(HISTORICAL_ERAS.length).toBe(7);
    for (const era of HISTORICAL_ERAS) {
      expect(era.scienceUnlock.length).toBeGreaterThan(5);
      expect(era.economyUnlock.length).toBeGreaterThan(5);
    }

    const state = createNewGame(4207);
    const ski = Object.values(state.buildings).find((b) => b.type === 'ski_resort');
    expect(ski).toBeDefined();
    expect(ski!.name).toBe('Frostpeak Ski Slopes');
    expect(state.tiles[ski!.hexKey].elevation).toBe(3);

    const guide = evaluateGuide(state);
    expect(guide.chapters.length).toBe(7);
  });

  it('automatically upgrades existing station and adds an independent branch platform when Millbrook grows', () => {
    const state = createNewGame(4207);
    const millbrook = state.buildings[state.railworksId]!;
    state.cash = 2000;
    millbrook.storage.iron = 100;
    millbrook.storage.timber = 100;

    // Build starter station & extend mainline east
    const st = buildFirstStationBeside(state, millbrook.hexKey).building!;
    expect(st.level).toBe(1);
    commitTrackPlan(state, planTrackPath(state, st.hexKey, '2,-1'));

    const stopsBefore = getAdjacentBuildings(state, millbrook.hexKey).filter((b) => b.type === 'train_stop');
    expect(stopsBefore.length).toBe(1);

    // Promote Millbrook to Lv 2
    millbrook.totalDelivered = 55;
    const promoted = evaluateTownIndustrialization(state, millbrook);
    expect(promoted).toBe(true);
    expect(millbrook.level).toBe(2);
    expect(st.level).toBe(2);

    const stopsAfter = getAdjacentBuildings(state, millbrook.hexKey).filter((b) => b.type === 'train_stop');
    expect(stopsAfter.length).toBe(2);
    const newPlatform = stopsAfter.find((b) => b.id !== st.id)!;
    expect(newPlatform.level).toBe(2);
    expect(getRailworksConnectedHexes(state).has(newPlatform.hexKey)).toBe(true);

    // Default hub remains the original Millbrook Station
    expect(getHubStopBuilding(state)?.id).toBe(st.id);
    // Destinations on the original mainline still pair with original Millbrook Station
    expect(getHubStopBuilding(state, '2,-1')?.id).toBe(st.id);

    // Extending outward from the new platform pairs new destinations directly with the new platform!
    const platTile = state.tiles[newPlatform.hexKey]!;
    const outPort = platTile.rails[0].portA;
    const outNb = hexNeighbors(platTile.q, platTile.r)[outPort]!;
    const outNbTile = state.tiles[outNb.key];
    if (outNbTile && !outNbTile.buildingId && outNbTile.elevation >= 1) {
      expect(commitTrackPlan(state, planTrackPath(state, newPlatform.hexKey, outNbTile.key)).ok).toBe(true);
      expect(getHubStopBuilding(state, outNbTile.key)?.id).toBe(newPlatform.id);
    }
  });

  it('splits long corridors when a Semaphore Signal Box is placed on flat track', () => {
    const state = createNewGame(4207);
    const mill = state.buildings[state.railworksId]!;
    mill.storage.iron = 100;
    mill.storage.timber = 100;
    state.cash = 2000;
    state.currentEraIndex = 3;

    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    commitTrackPlan(state, planTrackPath(state, st.hexKey, '4,-1'));

    const blocksBefore = buildSignalBlocks(state);
    const corridorsBefore = Array.from(blocksBefore.blocks.values()).filter((b) => b.kind === 'corridor');
    expect(corridorsBefore.length).toBe(1);

    const sb = placeBuilding(state, 'signal_box', '2,-1');
    expect(sb.ok).toBe(true);

    const blocksAfter = buildSignalBlocks(state);
    const corridorsAfter = Array.from(blocksAfter.blocks.values()).filter((b) => b.kind === 'corridor');
    expect(corridorsAfter.length).toBe(2);
  });

  it('produces cattle at Cattle Ranch, hauls livestock in Cattle Cars, and operates Frostpeak Ski Express', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const mill = state.buildings[state.railworksId]!;
    state.cash = 5000;
    state.currentEraIndex = 4;
    mill.level = 2;
    mill.storage.iron = 200;
    mill.storage.timber = 200;
    mill.storage.coal = 200;

    const hubStop = buildFirstStationBeside(state, mill.hexKey).building!;

    // 1. Cattle Ranch shuttle on flat meadow beside (1,-1)
    commitTrackPlan(state, planTrackPath(state, hubStop.hexKey, '1,-1'));
    const ranchStop = placeBuilding(state, 'train_stop', '1,-1').building!;
    const pastureHex = Object.values(state.tiles).find(
      (t) =>
        t.elevation === 1 &&
        t.resource === 'none' &&
        !t.buildingId &&
        t.rails.length === 0 &&
        hexDistance(t.q, t.r, 1, -1) === 1
    )!;
    const ranch = placeBuilding(state, 'cattle_ranch', pastureHex.key).building!;
    ranch.storage.livestock = 18;

    const cattleLine = createTrainLine(state, 'Livestock Line');
    cattleLine.stops.push(
      { buildingId: ranchStop.id, hexKey: ranchStop.hexKey, action: 'load', cargoFilter: 'livestock', waitMode: 'brief' },
      { buildingId: hubStop.id, hexKey: hubStop.hexKey, action: 'unload', cargoFilter: 'livestock', waitMode: 'brief' }
    );
    const cattleTrain = buildTrainAtDepot(state, hubStop.id, 'tank_040', ['livestock'], cattleLine.id).train!;

    const cashBefore = state.cash;
    for (let i = 0; i < 240; i++) {
      runner.step(state, 0.1);
    }
    expect(state.stats.deliveredToTowns.livestock).toBeGreaterThan(0);
    expect(state.cash).toBeGreaterThan(cashBefore);
    expect(mill.storage.livestock).toBe(0); // consumed directly for town growth, not cluttering storage
    expect(cattleTrain.wagons[0].type).toBe('livestock');

    // 2. Alpine Ski Resort skier production & express payout
    const ski = Object.values(state.buildings).find((b) => b.type === 'ski_resort')!;
    ski.storage.passengers = 0;
    tickBuildingsProduction(state, 5);
    expect(ski.storage.passengers).toBeGreaterThan(3);

    const guide = evaluateGuide(state);
    expect(guide.chapters[4].steps.find((s) => s.id === 'ch5_cattle_ranch')?.done).toBe(true);
    expect(guide.chapters[4].steps.find((s) => s.id === 'ch5_cattle_train')?.done).toBe(true);
  });
});
