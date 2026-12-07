import { describe, expect, it } from 'vitest';
import {
  buildFirstStationBeside,
  buildTrainAtDepot,
  createTrainLine,
  deleteTrainLine,
  evaluateTownIndustrialization,
  getAdjacentBuildings,
  getHubStopBuilding,
  getLineWagonRecommendation,
  getYardCapacity,
  placeBuilding,
  replaceTrainWagon,
  tickBuildingsProduction,
} from '../economy';
import { evaluateGuide } from '../guide';
import { hexDistance } from '../hex';
import { HISTORICAL_ERAS } from '../history';
import { buildSignalBlocks } from '../signaling';
import { SimulationRunner } from '../simulation';
import {
  buildExactHexChainPlan,
  commitTrackPlan,
  getRailworksConnectedHexes,
  planTrackPath,
} from '../trackBuilder';
import { findTrainPath } from '../trains';
import { STARTER_WORKSHOP_EXIT_HEX, STARTER_WORKSHOP_HEX, createNewGame } from '../worldGen';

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

  it('curates starter valley, expands Millbrook Station with multi-track turnouts, and routes trains across points', () => {
    const state = createNewGame(4207);
    const millbrook = state.buildings[state.railworksId]!;
    state.cash = 3000;
    millbrook.storage.iron = 150;
    millbrook.storage.timber = 150;
    millbrook.storage.coal = 150;

    // Curated starter valley plots & nearby Oakhaven at (2,3)
    expect(state.tiles[STARTER_WORKSHOP_HEX].elevation).toBe(1);
    expect(state.tiles[STARTER_WORKSHOP_HEX].resource).toBe('none');
    expect(state.tiles[STARTER_WORKSHOP_EXIT_HEX].elevation).toBe(1);
    expect(state.tiles['-1,0'].elevation).toBe(1);
    expect(state.tiles['0,-2'].elevation).toBe(1);
    const oakhaven = Object.values(state.buildings).find((b) => b.name === 'Oakhaven');
    expect(oakhaven).toBeDefined();
    expect(oakhaven!.hexKey).toBe('2,3');

    // Build starter station & extend mainline east
    const st = buildFirstStationBeside(state, millbrook.hexKey).building!;
    expect(st.level).toBe(1);
    commitTrackPlan(state, planTrackPath(state, st.hexKey, '2,-1'));
    expect(state.tiles[st.hexKey].rails.length).toBe(1);

    // Building first train constructs permanent Millbrook Engine Works on NE siding (1,-2) without inflating base stalls
    const built = buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper', 'flatbed'], null);
    expect(built.ok).toBe(true);
    const works = state.buildings[state.tiles[STARTER_WORKSHOP_HEX].buildingId ?? ''];
    expect(works).toBeDefined();
    expect(works!.type).toBe('depot');
    expect(works!.name).toBe('Millbrook Engine Works');
    expect(state.tiles[st.hexKey].rails.some((r) => r.portA === 3 && r.portB === 5)).toBe(true);
    expect(getYardCapacity(state).maxLocoStalls).toBe(2);

    // Promote Millbrook to Lv 2 -> multi-track turnout (0,2) onto (-1,0)
    millbrook.totalDelivered = 55;
    const promoted = evaluateTownIndustrialization(state, millbrook);
    expect(promoted).toBe(true);
    expect(millbrook.level).toBe(2);
    expect(st.level).toBe(2);

    const stopsAfter = getAdjacentBuildings(state, millbrook.hexKey).filter((b) => b.type === 'train_stop');
    expect(stopsAfter.length).toBe(1);
    expect(state.tiles[st.hexKey].rails.some((r) => r.portA === 0 && r.portB === 2)).toBe(true);
    expect(state.tiles['-1,0'].rails.length).toBeGreaterThan(0);
    expect(getRailworksConnectedHexes(state).has('-1,0')).toBe(true);

    // Train pathfinding switches smoothly across the multi-track turnout from east mainline (1,-1) to SW branch (-1,0)
    const turnoutPath = findTrainPath(state, '1,-1', 3, 1, '-1,0');
    expect(turnoutPath).not.toBeNull();
    expect(turnoutPath!.some((step) => step.hexKey === st.hexKey && step.outPort === 2)).toBe(true);

    // Promote Millbrook to Lv 3 (requires 150 freight + 2+ locomotives) -> adds NW turnout (0,4) onto (0,-2)
    expect(buildTrainAtDepot(state, st.id, 'penydarren_1804', ['hopper'], null).ok).toBe(true);
    millbrook.totalDelivered = 150;
    state.stats.ingotsProduced = 20;
    evaluateTownIndustrialization(state, millbrook);
    expect(millbrook.level).toBe(3);
    expect(state.tiles[st.hexKey].rails.some((r) => r.portA === 0 && r.portB === 4)).toBe(true);
    expect(state.tiles['0,-2'].rails.length).toBeGreaterThan(0);

    // Hub remains Millbrook Station
    expect(getHubStopBuilding(state)?.id).toBe(st.id);
    expect(getHubStopBuilding(state, '2,-1')?.id).toBe(st.id);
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

  it('supports sloped bridges across rivers, exposes live signal state, and swaps empty/mismatched wagons at 100% credit', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();
    const mill = state.buildings[state.railworksId]!;
    state.cash = 4000;
    mill.storage.iron = 200;
    mill.storage.timber = 200;
    mill.storage.coal = 200;
    state.currentEraIndex = 2;

    // 1. Live signal state getter
    const st = buildFirstStationBeside(state, mill.hexKey).building!;
    commitTrackPlan(state, planTrackPath(state, st.hexKey, '3,-1'));
    const sigState = runner.getSignalState(state);
    expect(sigState.index).not.toBeNull();
    expect(sigState.index!.blocks.size).toBeGreaterThan(0);

    // 2. Empty mismatched train wagon replacement gives 100% credit & line recommendation flags Timber -> Flatbed
    commitTrackPlan(state, planTrackPath(state, st.hexKey, '1,-3'));
    const lumStop = placeBuilding(state, 'train_stop', '1,-3').building!;
    const lumCamp = placeBuilding(state, 'lumber_camp', '2,-4');
    expect(lumCamp.ok).toBe(true);
    const timLine = createTrainLine(state, 'Timber Line');
    timLine.stops.push(
      { buildingId: lumStop.id, hexKey: lumStop.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' },
      { buildingId: st.id, hexKey: st.hexKey, action: 'both', cargoFilter: 'any', waitMode: 'brief' }
    );
    const rec = getLineWagonRecommendation(state, timLine);
    expect(rec.recommendedWagon).toBe('flatbed');
    const wrongTrain = buildTrainAtDepot(state, st.id, 'rocket_1829', ['coach', 'tanker'], timLine.id).train!;
    const cashBeforeSwap = state.cash;
    expect(replaceTrainWagon(state, wrongTrain.id, 0, 'flatbed').ok).toBe(true);
    expect(replaceTrainWagon(state, wrongTrain.id, 1, 'flatbed').ok).toBe(true);
    expect(wrongTrain.wagons.map((w) => w.type)).toEqual(['flatbed', 'flatbed']);
    // Coach (65) & Tanker (45) swapped into Flatbeds (35+35) refunds +40 cash at 100% trade-in!
    expect(state.cash).toBe(cashBeforeSwap + 40);

    // 3. Sloped trestle bridge from elev-2 plateau over elev-0 river down to elev-1 grass with dead-end flat bridge stub
    state.tiles['-1,1'].elevation = 0;
    state.tiles['-1,1'].rails = [
      { portA: 1, portB: 4, elevA: 2, elevB: 2, kind: 'bridge', tier: 'iron' },
    ];
    state.tiles['-1,0'].elevation = 2;
    state.tiles['-1,0'].rails = [
      { portA: 1, portB: 4, elevA: 2, elevB: 2, kind: 'flat', tier: 'iron' },
    ];
    state.tiles['-1,2'].elevation = 1;
    state.tiles['-1,2'].rails = [
      { portA: 0, portB: 4, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
    ];
    state.tiles['0,2'].elevation = 1;
    state.tiles['0,2'].rails = [
      { portA: 0, portB: 3, elevA: 1, elevB: 1, kind: 'flat', tier: 'iron' },
    ];

    const bridgePlan = buildExactHexChainPlan(state, ['-1,0', '-1,1', '-1,2'], false);
    expect(bridgePlan.valid).toBe(true);
    expect(commitTrackPlan(state, bridgePlan).ok).toBe(true);
    expect(state.tiles['-1,1'].rails.length).toBe(1);
    const bridgeRail = state.tiles['-1,1'].rails[0];
    expect(bridgeRail.kind).toBe('bridge');
    expect(Math.min(bridgeRail.elevA, bridgeRail.elevB)).toBe(1);
    expect(Math.max(bridgeRail.elevA, bridgeRail.elevB)).toBe(2);

    const routedAcrossBridge = findTrainPath(state, '-1,0', 1, 2, '0,2');
    expect(routedAcrossBridge).not.toBeNull();
    expect(routedAcrossBridge!.some((step) => step.hexKey === '-1,1')).toBe(true);

    // 4. Deleting a line removes it cleanly and unassigns trains back to idle
    const delRes = deleteTrainLine(state, timLine.id);
    expect(delRes.ok).toBe(true);
    expect(delRes.unassignedCount).toBe(1);
    expect(state.lines[timLine.id]).toBeUndefined();
    expect(wrongTrain.lineId).toBeNull();
    expect(wrongTrain.status).toBe('idle');
  });
});
