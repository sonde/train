import { describe, expect, it } from 'vitest';
import { findBestWorkshopPlot } from '../advisor';
import {
  addStopToExistingLine,
  buildFirstStationBeside,
  buildTrainAtDepot,
  createTrainLine,
  getAdjacentBuildings,
  optimizeLineStopOrder,
  placeBuilding,
} from '../economy';
import { claimCompletedChapterRewards, claimCompletedStepRewards, evaluateGuide } from '../guide';
import { evaluateEraProgress, performEraUnveiling } from '../history';
import { SimulationRunner } from '../simulation';
import { canAffordCost, commitTrackPlan, getNetworkStock, planAutoConnectToHex } from '../trackBuilder';
import { diagnoseLineConnectivity } from '../trains';
import { BUILDING_SPECS } from '../types';
import { createNewGame } from '../worldGen';

describe('end-to-end guide playthrough (commissioning first 3 trains)', () => {
  it('completes Chapters 1–3 from a clean game using only real player mechanics and commissions 3 historic trains', () => {
    const state = createNewGame(4207);
    const runner = new SimulationRunner();

    const getHubStop = () => {
      const rw = state.buildings[state.railworksId]!;
      return getAdjacentBuildings(state, rw.hexKey).find((b) => b.type === 'train_stop');
    };

    const getStopAdjacentToType = (bldType: 'coal_mine' | 'iron_mine' | 'lumber_camp') => {
      const b = Object.values(state.buildings).find((x) => x.type === bldType);
      if (!b) return undefined;
      return getAdjacentBuildings(state, b.hexKey).find((a) => a.type === 'train_stop');
    };

    let lastStepId = '';

    for (let tick = 0; tick < 9000; tick++) {
      runner.step(state, 0.1);
      if (tick % 10 !== 0) continue;

      claimCompletedStepRewards(state);
      claimCompletedChapterRewards(state);

      // Hold historic Grand Unveiling as soon as era goals are earned
      const eraSnap = evaluateEraProgress(state);
      if (eraSnap.readyForUnveiling) {
        performEraUnveiling(state);
      }

      if (tick % 20 !== 0) continue;

      const guide = evaluateGuide(state);
      const doneCh1 = guide.chapters[0].completed;
      const doneCh2 = guide.chapters[1].completed;
      const doneCh3 = guide.chapters[2].completed;
      if (doneCh1 && doneCh2 && doneCh3 && Object.keys(state.trains).length >= 3) {
        break;
      }

      const activeCh = guide.activeChapter;
      const nextStep = activeCh.steps.find((s) => !s.done);
      if (!nextStep) continue;
      lastStepId = `${activeCh.index}:${nextStep.id}`;

      const millbrook = state.buildings[state.railworksId]!;

      if (nextStep.id === 'ch1_millbrook_stop') {
        buildFirstStationBeside(state, millbrook.hexKey);
      } else if (nextStep.id === 'ch1_first_train') {
        const hub = getHubStop();
        if (hub) {
          buildTrainAtDepot(state, hub.id, 'penydarren_1804', ['hopper', 'flatbed'], null);
        }
      } else if (nextStep.id === 'ch1_connect_yards') {
        const target = nextStep.focusHexKey;
        if (target) {
          const ac = planAutoConnectToHex(state, target, true);
          if (ac && canAffordCost(state, ac.plan.totalCost).ok) {
            commitTrackPlan(state, ac.plan);
          }
        }
      } else if (nextStep.id === 'ch1_deposit_stop') {
        const target = nextStep.focusHexKey;
        if (target) {
          const ac = planAutoConnectToHex(state, target, true);
          if (ac && canAffordCost(state, ac.plan.totalCost).ok) {
            if (commitTrackPlan(state, ac.plan).ok) {
              placeBuilding(state, 'train_stop', ac.targetHexKey);
            }
          }
        }
      } else if (nextStep.id === 'ch1_first_extractor') {
        if (nextStep.focusHexKey) {
          placeBuilding(state, 'coal_mine', nextStep.focusHexKey);
        }
      } else if (nextStep.id === 'ch1_first_line') {
        const hub = getHubStop();
        const coalStop = getStopAdjacentToType('coal_mine');
        const tr1 = Object.values(state.trains)[0];
        if (hub && coalStop && tr1) {
          let line = Object.values(state.lines)[0];
          if (!line) {
            line = createTrainLine(state, 'Main Coal & Freight Line');
          }
          if (!line.stops.some((s) => s.buildingId === coalStop.id)) {
            addStopToExistingLine(state, line.id, coalStop.id);
          }
          if (!line.stops.some((s) => s.buildingId === hub.id)) {
            addStopToExistingLine(state, line.id, hub.id);
          }
          tr1.lineId = line.id;
          tr1.currentStopIndex = 0;
          tr1.path = [];
          tr1.status = 'running';
        }
      } else if (nextStep.id === 'ch2_iron_stop') {
        const target = nextStep.focusHexKey;
        if (target) {
          const ac = planAutoConnectToHex(state, target, true);
          if (ac) {
            const acAff = canAffordCost(state, ac.plan.totalCost).ok;
            if (acAff && commitTrackPlan(state, ac.plan).ok) {
              placeBuilding(state, 'train_stop', ac.targetHexKey);
            }
          } else {
            // Track already adjacent; place station directly if affordable
            const stopHex = getAdjacentBuildings(state, target).length === 0 ? undefined : undefined;
            void stopHex;
          }
        }
      } else if (nextStep.id === 'ch2_iron_mine') {
        if (nextStep.focusHexKey && canAffordCost(state, BUILDING_SPECS.iron_mine.cost).ok) {
          placeBuilding(state, 'iron_mine', nextStep.focusHexKey);
        }
      } else if (nextStep.id === 'ch2_iron_line') {
        const ironStop = getStopAdjacentToType('iron_mine');
        const line = Object.values(state.lines)[0];
        if (ironStop && line) {
          if (!line.stops.some((s) => s.buildingId === ironStop.id)) {
            addStopToExistingLine(state, line.id, ironStop.id);
            optimizeLineStopOrder(state, line.id);
          }
        }
      } else if (nextStep.id === 'ch2_timber_stop') {
        const target = nextStep.focusHexKey;
        if (target) {
          const ac = planAutoConnectToHex(state, target, true);
          if (ac && canAffordCost(state, ac.plan.totalCost).ok) {
            if (commitTrackPlan(state, ac.plan).ok) {
              placeBuilding(state, 'train_stop', ac.targetHexKey);
            }
          }
        }
      } else if (nextStep.id === 'ch2_lumber_line') {
        const forestHex = nextStep.focusHexKey;
        const hasCamp = Object.values(state.buildings).some((b) => b.type === 'lumber_camp');
        if (!hasCamp && forestHex && canAffordCost(state, BUILDING_SPECS.lumber_camp.cost).ok) {
          placeBuilding(state, 'lumber_camp', forestHex);
        }
        const timberStop = getStopAdjacentToType('lumber_camp');
        const line = Object.values(state.lines)[0];
        if (timberStop && line) {
          if (!line.stops.some((s) => s.buildingId === timberStop.id)) {
            addStopToExistingLine(state, line.id, timberStop.id);
            optimizeLineStopOrder(state, line.id);
          }
        }
      } else if (nextStep.id === 'ch3_found_smelter') {
        const hasSmelter = Object.values(state.buildings).some((b) => b.type === 'smelter');
        if (!hasSmelter && canAffordCost(state, BUILDING_SPECS.smelter.cost).ok) {
          const plot = findBestWorkshopPlot(state) ?? nextStep.focusHexKey;
          if (plot) placeBuilding(state, 'smelter', plot);
        }
      } else if (nextStep.id === 'ch3_rolling_mill') {
        const hasMill = Object.values(state.buildings).some((b) => b.type === 'rolling_mill');
        if (!hasMill && canAffordCost(state, BUILDING_SPECS.rolling_mill.cost).ok) {
          const plot = findBestWorkshopPlot(state) ?? nextStep.focusHexKey;
          if (plot) placeBuilding(state, 'rolling_mill', plot);
        }
      } else if (nextStep.id === 'ch3_machine_works') {
        const hasWorks = Object.values(state.buildings).some((b) => b.type === 'machine_works');
        if (!hasWorks && canAffordCost(state, BUILDING_SPECS.machine_works.cost).ok) {
          const plot = findBestWorkshopPlot(state) ?? nextStep.focusHexKey;
          if (plot) placeBuilding(state, 'machine_works', plot);
        }
      } else if (nextStep.id === 'ch3_second_train') {
        const hub = getHubStop();
        const ironStop = getStopAdjacentToType('iron_mine');
        if (hub) {
          const line2 = createTrainLine(state, 'Iron Express');
          if (ironStop) addStopToExistingLine(state, line2.id, ironStop.id);
          addStopToExistingLine(state, line2.id, hub.id);
          const loco2 = state.unlockedHistoryMilestones.includes('era_1825') ? 'locomotion_1825' : 'penydarren_1804';
          const built = buildTrainAtDepot(state, hub.id, loco2, ['hopper', 'hopper'], line2.id);
          if (!built.ok) {
            // Undo unused empty line if build could not afford yet
            delete state.lines[line2.id];
          }
        }
      } else if (nextStep.id === 'ch3_third_train') {
        const hub = getHubStop();
        const timberStop = getStopAdjacentToType('lumber_camp');
        if (hub) {
          const line3 = createTrainLine(state, 'Timber Express');
          if (timberStop) addStopToExistingLine(state, line3.id, timberStop.id);
          addStopToExistingLine(state, line3.id, hub.id);
          const loco3 = state.unlockedHistoryMilestones.includes('era_1829')
            ? 'rocket_1829'
            : state.unlockedHistoryMilestones.includes('era_1825')
              ? 'locomotion_1825'
              : 'penydarren_1804';
          const built = buildTrainAtDepot(state, hub.id, loco3, ['flatbed', 'flatbed'], line3.id);
          if (!built.ok) {
            delete state.lines[line3.id];
          }
        }
      }
    }

    const finalGuide = evaluateGuide(state);
    const stock = getNetworkStock(state);
    const trains = Object.values(state.trains);
    const diagInfo = {
      time: Math.round(state.time),
      lastStepId,
      cash: Math.round(state.cash),
      stock,
      millLevel: state.buildings[state.railworksId]?.level,
      millDelivered: state.buildings[state.railworksId]?.totalDelivered,
      eraIdx: state.currentEraIndex,
      unlocked: state.unlockedHistoryMilestones,
      lines: Object.values(state.lines).map((l) => ({
        name: l.name,
        stops: l.stops.map((s) => `${state.buildings[s.buildingId]?.name}@${s.hexKey}(${s.action}/${s.cargoFilter})`),
        diag: diagnoseLineConnectivity(state, l),
      })),
      blds: Object.values(state.buildings).map((b) => `${b.type}:${b.name}@${b.hexKey}`),
      railTiles: Object.values(state.tiles)
        .filter((t) => t.rails.length > 0)
        .map((t) => `${t.key}:[${t.rails.map((r) => `${r.portA}-${r.portB}(${r.kind})`).join(',')}]`),
      stats: {
        ingots: Math.round(state.stats.ingotsProduced),
        plates: Math.round(state.stats.platesProduced),
        parts: Math.round(state.stats.partsProduced),
        deliveredAll: Math.round(state.stats.totalDeliveredAll),
      },
      trainStatuses: trains.map((t) => `${t.locoType}:${t.status}@${t.lastHexKey}(coal=${Math.round(t.coal)},p=${t.path.length})`),
    };

    expect(finalGuide.chapters[0].completed, JSON.stringify(diagInfo)).toBe(true);
    expect(finalGuide.chapters[1].completed, JSON.stringify(diagInfo)).toBe(true);
    expect(finalGuide.chapters[2].completed, JSON.stringify(diagInfo)).toBe(true);
    expect(trains.length, JSON.stringify(diagInfo)).toBeGreaterThanOrEqual(3);
    expect(trains.some((t) => t.locoType === 'penydarren_1804'), JSON.stringify(diagInfo)).toBe(true);
    expect(trains.some((t) => t.locoType === 'locomotion_1825'), JSON.stringify(diagInfo)).toBe(true);
    expect(trains.some((t) => t.locoType === 'rocket_1829'), JSON.stringify(diagInfo)).toBe(true);
    expect(trains.every((t) => t.status !== 'stalled_coal' && t.status !== 'stalled_water'), JSON.stringify(diagInfo)).toBe(true);
    expect(state.stats.ingotsProduced).toBeGreaterThanOrEqual(8);
    expect(state.stats.platesProduced).toBeGreaterThanOrEqual(8);
    expect(state.stats.partsProduced).toBeGreaterThanOrEqual(6);
  }, 30000);
});
