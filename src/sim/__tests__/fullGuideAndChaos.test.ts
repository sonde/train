import { describe, expect, it } from 'vitest';
import {
  addStopToExistingLine,
  addWagonToTrain,
  buildFirstStationBeside,
  buildTrainAtDepot,
  buyDirectSupplyCargo,
  canPlaceBuilding,
  coupleWagonFromYard,
  createTrainLine,
  deleteTrainLine,
  dispatchTrainFromYard,
  ensurePermanentEngineWorks,
  findAdjacentTrackForStop,
  getAdjacentBuildings,
  getLineWagonRecommendation,
  manufactureLocomotiveToYard,
  manufactureWagonToYard,
  moveLineStop,
  optimizeLineStopOrder,
  parkTrainInYard,
  placeBuilding,
  removeWagonFromTrain,
  replaceTrainWagon,
  scrapYardWagon,
  sellSurplusStockForCash,
  sendTrainToYard,
  transferWagonBetweenTrains,
  unclogTrafficNetwork,
  uncoupleWagonToYard,
} from '../economy';
import { claimCompletedChapterRewards, claimCompletedStepRewards, evaluateGuide } from '../guide';
import { hexDistance, hexNeighbors } from '../hex';
import { evaluateEraProgress, performEraUnveiling } from '../history';
import { SimulationRunner } from '../simulation';
import {
  canAffordCost,
  commitTrackPlan,
  getRailworksConnectedHexes,
  planAutoConnectToHex,
  planTrackPath,
  upgradeTrackToSteel,
} from '../trackBuilder';
import { diagnoseLineCargoFlow, diagnoseLineConnectivity, fixLineCargoFlow } from '../trains';
import { BUILDING_SPECS, CargoType, GameState, WagonType } from '../types';
import { STARTER_COAL_HEX, STARTER_FOREST_HEX, STARTER_IRON_HEX, STARTER_WORKSHOP_HEX, createNewGame, mulberry32 } from '../worldGen';

function ensureTrackAndStopBeside(state: GameState, targetHexKey: string, preferTunnel = false): ReturnType<typeof placeBuilding> {
  const adjStop = getAdjacentBuildings(state, targetHexKey).find((b) => b.type === 'train_stop');
  if (adjStop) return { ok: true, building: adjStop };

  const targetTile = state.tiles[targetHexKey];
  if (!targetTile) return { ok: false, reason: 'Invalid hex' };

  const rwHexes = getRailworksConnectedHexes(state);
  const validTrackHex = findAdjacentTrackForStop(state, targetHexKey, rwHexes);
  if (validTrackHex && canPlaceBuilding(state, 'train_stop', validTrackHex).ok) {
    const res = placeBuilding(state, 'train_stop', validTrackHex);
    if (res.ok) return res;
  }

  const existingAdjRail = hexNeighbors(targetTile.q, targetTile.r)
    .map((nb) => state.tiles[nb.key])
    .find(
      (nt) =>
        nt &&
        nt.rails.length > 0 &&
        !nt.buildingId &&
        rwHexes.has(nt.key) &&
        canPlaceBuilding(state, 'train_stop', nt.key).ok
    );
  if (existingAdjRail) {
    const res = placeBuilding(state, 'train_stop', existingAdjRail.key);
    if (res.ok) return res;
  }

  const ac = planAutoConnectToHex(state, targetHexKey, !preferTunnel);
  if (!ac) return { ok: false, reason: `Could not auto-connect ${targetHexKey}` };
  if (state.cash < ac.plan.totalCost.cash) {
    sellSurplusStockForCash(state, 10);
  }
  const committed = commitTrackPlan(state, ac.plan);
  if (!committed.ok) return { ok: false, reason: committed.reason };
  return placeBuilding(state, 'train_stop', ac.targetHexKey);
}

function getHubStopOrWorks(state: GameState) {
  const rw = state.buildings[state.railworksId]!;
  return getAdjacentBuildings(state, rw.hexKey).find((b) => b.type === 'train_stop') ?? null;
}

describe('Multi-Seed Full 7-Chapter Guide Playthrough & Random-Click Chaos Deadlock Verification', () => {
  it.each([4207, 1804, 7777])(
    'completes all 7 guide chapters end-to-end on world seed %i without stalls or deadlocks',
    (seed) => {
      const state = createNewGame(seed);
      const runner = new SimulationRunner();
      let stuckSteps = 0;

      for (let tick = 0; tick < 12000; tick++) {
        runner.step(state, 0.2);
        if (tick % 5 !== 0) continue;

        claimCompletedStepRewards(state);
        claimCompletedChapterRewards(state);

        // Hold Grand Unveilings from Millbrook Engine Works as soon as milestones unlock
        const eraSnap = evaluateEraProgress(state);
        if (eraSnap.readyForUnveiling) {
          performEraUnveiling(state);
        }

        const rw = state.buildings[state.railworksId]!;
        if (tick % 15 !== 0) continue;

        const guide = evaluateGuide(state);
        if (guide.allComplete) break;

        // Recover if trains stalled only via genuine cash emergency refuel/reroute
        const works = ensurePermanentEngineWorks(state);
        const hubStop = getHubStopOrWorks(state);
        const dispatchDepotId = works?.id ?? hubStop?.id;

        const activeCh = guide.activeChapter;
        const step = activeCh.steps.find((s) => !s.done);
        if (!step) continue;

        // Sell surplus if hub is healthy and cash runs thin during rapid bot construction
        if (state.cash < 180 && tick > 800) {
          sellSurplusStockForCash(state, 10);
        }
        if (rw.storage.coal < 15 && state.cash >= 100 && tick > 600) {
          buyDirectSupplyCargo(state, 'coal', 10);
        }

        const prevId = step.id;
        switch (step.id) {
          case 'ch1_millbrook_stop': {
            buildFirstStationBeside(state, rw.hexKey);
            break;
          }
          case 'ch1_first_train': {
            ensurePermanentEngineWorks(state);
            const dep = ensurePermanentEngineWorks(state) ?? hubStop;
            if (dep) {
              buildTrainAtDepot(state, dep.id, 'penydarren_1804', ['hopper', 'flatbed'], null);
            }
            break;
          }
          case 'ch1_connect_timber_yard':
          case 'ch2_connect_iron_yard':
          case 'ch1_coal_track': {
            if (step.focusHexKey) {
              const ac = planAutoConnectToHex(state, step.focusHexKey, true);
              if (ac && canAffordCost(state, ac.plan.totalCost).ok) {
                commitTrackPlan(state, ac.plan);
              }
            }
            break;
          }
          case 'ch1_coal_stop': {
            if (step.focusHexKey && state.tiles[step.focusHexKey]?.rails.length > 0 && canPlaceBuilding(state, 'train_stop', step.focusHexKey).ok) {
              placeBuilding(state, 'train_stop', step.focusHexKey);
            } else {
              const coalHex =
                Object.values(state.tiles).find((t) => t.resource === 'coal' && !t.buildingId)?.key ?? STARTER_COAL_HEX;
              ensureTrackAndStopBeside(state, coalHex);
            }
            break;
          }
          case 'ch1_coal_mine': {
            if (step.focusHexKey) {
              placeBuilding(state, 'coal_mine', step.focusHexKey);
            }
            break;
          }
          case 'ch1_first_line': {
            const coalMine = Object.values(state.buildings).find((b) => b.type === 'coal_mine');
            const coalStop = coalMine
              ? getAdjacentBuildings(state, coalMine.hexKey).find((b) => b.type === 'train_stop')
              : null;
            const tr1 = Object.values(state.trains)[0];
            if (hubStop && coalStop && tr1) {
              const line = Object.values(state.lines)[0] ?? createTrainLine(state, 'Coal Line');
              if (!line.stops.some((s) => s.buildingId === coalStop.id)) {
                addStopToExistingLine(state, line.id, coalStop.id);
              }
              if (!line.stops.some((s) => s.buildingId === hubStop.id)) {
                addStopToExistingLine(state, line.id, hubStop.id);
              }
              tr1.lineId = line.id;
              tr1.currentStopIndex = 0;
              tr1.path = [];
              tr1.status = 'running';
            }
            break;
          }
          case 'ch2_iron_track':
          case 'ch2_iron_stop': {
            ensureTrackAndStopBeside(state, STARTER_IRON_HEX);
            break;
          }
          case 'ch2_iron_mine': {
            if (step.focusHexKey && canAffordCost(state, BUILDING_SPECS.iron_mine.cost).ok) {
              placeBuilding(state, 'iron_mine', step.focusHexKey);
            }
            break;
          }
          case 'ch2_iron_line': {
            const ironMine = Object.values(state.buildings).find((b) => b.type === 'iron_mine');
            const ironStop = ironMine
              ? getAdjacentBuildings(state, ironMine.hexKey).find((b) => b.type === 'train_stop')
              : null;
            if (hubStop && ironStop) {
              const ironLine = createTrainLine(state, 'Iron Ore Line');
              addStopToExistingLine(state, ironLine.id, ironStop.id);
              addStopToExistingLine(state, ironLine.id, hubStop.id);
              const existingIdle = Object.values(state.trains).find((t) => !t.lineId);
              if (existingIdle) {
                existingIdle.lineId = ironLine.id;
                existingIdle.status = 'running';
              } else if (dispatchDepotId) {
                const loco = (state.currentEraIndex ?? 0) >= 1 ? 'locomotion_1825' : 'penydarren_1804';
                const res = buildTrainAtDepot(state, dispatchDepotId, loco, ['hopper', 'hopper'], ironLine.id);
                if (!res.ok) {
                  // Reuse mainline loop cleanly if train cannot yet be afforded
                  const firstLine = Object.values(state.lines)[0];
                  if (firstLine && !firstLine.stops.some((s) => s.buildingId === ironStop.id)) {
                    addStopToExistingLine(state, firstLine.id, ironStop.id);
                    optimizeLineStopOrder(state, firstLine.id);
                  }
                  delete state.lines[ironLine.id];
                }
              }
            }
            break;
          }
          case 'ch2_timber_track':
          case 'ch2_timber_stop': {
            const forestHex =
              Object.values(state.tiles)
                .filter((t) => t.resource === 'forest' && !t.buildingId)
                .sort((a, b) => hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r))[0]?.key ??
              STARTER_FOREST_HEX;
            ensureTrackAndStopBeside(state, forestHex);
            break;
          }
          case 'ch2_lumber_camp': {
            const lumTarget = step.focusHexKey ?? STARTER_FOREST_HEX;
            if (!Object.values(state.buildings).some((b) => b.type === 'lumber_camp')) {
              placeBuilding(state, 'lumber_camp', lumTarget);
            }
            break;
          }
          case 'ch2_lumber_line': {
            const lumTarget = step.focusHexKey ?? STARTER_FOREST_HEX;
            if (!Object.values(state.buildings).some((b) => b.type === 'lumber_camp')) {
              placeBuilding(state, 'lumber_camp', lumTarget);
            }
            const camp = Object.values(state.buildings).find((b) => b.type === 'lumber_camp');
            const lumStop = camp
              ? getAdjacentBuildings(state, camp.hexKey).find((b) => b.type === 'train_stop')
              : null;
            if (hubStop && lumStop) {
              const lumLine = createTrainLine(state, 'Timber Express');
              addStopToExistingLine(state, lumLine.id, lumStop.id);
              addStopToExistingLine(state, lumLine.id, hubStop.id);
              const dep = dispatchDepotId;
              const built = dep ? buildTrainAtDepot(state, dep, 'penydarren_1804', ['flatbed', 'flatbed'], lumLine.id) : { ok: false };
              if (!built.ok) {
                const firstLine = Object.values(state.lines)[0];
                if (firstLine && !firstLine.stops.some((s) => s.buildingId === lumStop.id)) {
                  addStopToExistingLine(state, firstLine.id, lumStop.id);
                  optimizeLineStopOrder(state, firstLine.id);
                }
                delete state.lines[lumLine.id];
              }
            }
            break;
          }
          case 'ch3_second_train':
          case 'ch3_third_train': {
            const coalLine = Object.values(state.lines).find((l) => diagnoseLineConnectivity(state, l).ok);
            const loco =
              step.id === 'ch3_third_train' && (state.currentEraIndex ?? 0) >= 2
                ? 'rocket_1829'
                : (state.currentEraIndex ?? 0) >= 1
                  ? 'locomotion_1825'
                  : 'penydarren_1804';
            if (dispatchDepotId && coalLine) {
              buildTrainAtDepot(state, dispatchDepotId, loco, ['hopper', 'flatbed'], coalLine.id);
            }
            break;
          }
          case 'ch4_bridge': {
            const bridgeTarget = step.focusHexKey;
            if (bridgeTarget) {
              const ac = planAutoConnectToHex(state, bridgeTarget, false);
              if (ac && canAffordCost(state, ac.plan.totalCost).ok) {
                commitTrackPlan(state, ac.plan);
              } else {
                // Connect toward Oakhaven across southern river
                const oakhaven = Object.values(state.buildings).find((b) => b.type === 'town' && b.id !== state.railworksId);
                if (oakhaven) {
                  ensureTrackAndStopBeside(state, oakhaven.hexKey);
                }
              }
            }
            break;
          }
          case 'ch4_village_track':
          case 'ch4_village_stop': {
            const village = Object.values(state.buildings)
              .filter((b) => b.type === 'town' && b.id !== state.railworksId)
              .sort((a, b) => {
                const ta = state.tiles[a.hexKey]!;
                const tb = state.tiles[b.hexKey]!;
                return hexDistance(0, 0, ta.q, ta.r) - hexDistance(0, 0, tb.q, tb.r);
              })[0];
            if (village) {
              ensureTrackAndStopBeside(state, village.hexKey);
            }
            break;
          }
          case 'ch4_passenger_line': {
            const village = Object.values(state.buildings).find(
              (b) =>
                b.type === 'town' &&
                b.id !== state.railworksId &&
                getAdjacentBuildings(state, b.hexKey).some((s) => s.type === 'train_stop')
            );
            const vStop = village
              ? getAdjacentBuildings(state, village.hexKey).find((s) => s.type === 'train_stop')
              : null;
            if (hubStop && vStop && dispatchDepotId) {
              const passLine = createTrainLine(state, 'Oakhaven Express');
              addStopToExistingLine(state, passLine.id, hubStop.id);
              addStopToExistingLine(state, passLine.id, vStop.id);
              const built = buildTrainAtDepot(state, dispatchDepotId, 'rocket_1829', ['coach', 'coach'], passLine.id);
              if (!built.ok) delete state.lines[passLine.id];
            }
            break;
          }
          case 'ch5_signal_box': {
            if (step.focusHexKey && canAffordCost(state, BUILDING_SPECS.signal_box.cost).ok) {
              placeBuilding(state, 'signal_box', step.focusHexKey);
            }
            break;
          }
          case 'ch5_cattle_ranch': {
            const pasture = step.focusHexKey;
            if (pasture && canAffordCost(state, BUILDING_SPECS.cattle_ranch.cost).ok) {
              const placed = placeBuilding(state, 'cattle_ranch', pasture);
              if (placed.ok) {
                ensureTrackAndStopBeside(state, pasture);
              }
            }
            break;
          }
          case 'ch5_cattle_train': {
            const ranch = Object.values(state.buildings).find((b) => b.type === 'cattle_ranch');
            if (ranch && hubStop && dispatchDepotId) {
              ensureTrackAndStopBeside(state, ranch.hexKey);
              const rStop = getAdjacentBuildings(state, ranch.hexKey).find((b) => b.type === 'train_stop');
              if (rStop) {
                const cLine = createTrainLine(state, 'Cattle Express');
                addStopToExistingLine(state, cLine.id, rStop.id);
                addStopToExistingLine(state, cLine.id, hubStop.id);
                const loco = (state.currentEraIndex ?? 0) >= 3 ? 'tank_040' : 'rocket_1829';
                const built = buildTrainAtDepot(state, dispatchDepotId, loco, ['livestock', 'livestock'], cLine.id);
                if (!built.ok) delete state.lines[cLine.id];
              }
            }
            break;
          }
          case 'ch6_ramp': {
            const ski = Object.values(state.buildings).find((b) => b.type === 'ski_resort');
            let builtRamp = false;
            if (ski) {
              const acSki = planAutoConnectToHex(state, ski.hexKey, false);
              if (acSki && acSki.plan.valid && acSki.plan.counts.ramp > 0) {
                builtRamp = commitTrackPlan(state, acSki.plan).ok;
              }
            }
            if (!builtRamp) {
              const hills = Object.values(state.tiles)
                .filter((t) => t.elevation === 2 && !t.buildingId && t.rails.length === 0)
                .sort((a, b) => hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r));
              const connectedList = Array.from(getRailworksConnectedHexes(state))
                .map((k) => state.tiles[k])
                .filter((t) => t && t.elevation === 1);
              outer: for (const hill of hills.slice(0, 15)) {
                const ac = planAutoConnectToHex(state, hill.key, false);
                if (ac && ac.plan.valid && ac.plan.counts.ramp > 0 && commitTrackPlan(state, ac.plan).ok) {
                  builtRamp = true;
                  break;
                }
                const nearConn = connectedList
                  .slice()
                  .sort((a, b) => hexDistance(a.q, a.r, hill.q, hill.r) - hexDistance(b.q, b.r, hill.q, hill.r));
                for (const fromTile of nearConn.slice(0, 4)) {
                  const plan = planTrackPath(state, fromTile.key, hill.key, true);
                  if (plan.valid && plan.counts.ramp > 0 && commitTrackPlan(state, plan).ok) {
                    builtRamp = true;
                    break outer;
                  }
                }
              }
            }
            void builtRamp;
            break;
          }
          case 'ch6_tunnel': {
            const ski = Object.values(state.buildings).find((b) => b.type === 'ski_resort');
            const peakHexes = Object.values(state.tiles)
              .filter((t) => t.elevation === 3 && !t.buildingId)
              .sort((a, b) => hexDistance(0, 0, a.q, a.r) - hexDistance(0, 0, b.q, b.r));
            const connected = Array.from(getRailworksConnectedHexes(state))
              .map((k) => state.tiles[k])
              .filter(Boolean);
            let bored = false;
            if (ski) {
              const acSki = planAutoConnectToHex(state, ski.hexKey, false);
              if (acSki && acSki.plan.valid && acSki.plan.counts.tunnel > 0) {
                bored = commitTrackPlan(state, acSki.plan).ok;
              }
            }
            if (!bored) {
              outerTunnel: for (const pk of peakHexes.slice(0, 18)) {
                const nbs = hexNeighbors(pk.q, pk.r);
                for (let d = 0; d < 3; d++) {
                  const sideA = state.tiles[nbs[d].key];
                  const sideB = state.tiles[nbs[d + 3].key];
                  if (!sideA || !sideB || sideA.buildingId || sideB.buildingId) continue;
                  if (sideA.elevation < 1 || sideB.elevation < 1 || sideA.elevation >= 3 || sideB.elevation >= 3) continue;
                  const startAnchor = connected
                    .slice()
                    .sort((a, b) => hexDistance(a.q, a.r, sideA.q, sideA.r) - hexDistance(b.q, b.r, sideA.q, sideA.r))[0];
                  if (!startAnchor) continue;
                  const toA = planTrackPath(state, startAnchor.key, sideA.key);
                  if (toA.valid && (sideA.rails.length > 0 || commitTrackPlan(state, toA).ok)) {
                    const tp = planTrackPath(state, sideA.key, sideB.key);
                    if (tp.valid && tp.counts.tunnel > 0 && commitTrackPlan(state, tp).ok) {
                      bored = true;
                      break outerTunnel;
                    }
                  }
                }
              }
            }
            void bored;
            break;
          }
          case 'ch6_ski_express': {
            const ski = Object.values(state.buildings).find((b) => b.type === 'ski_resort');
            if (ski && hubStop && dispatchDepotId) {
              ensureTrackAndStopBeside(state, ski.hexKey, true);
              const skiStop = getAdjacentBuildings(state, ski.hexKey).find((b) => b.type === 'train_stop');
              if (skiStop) {
                const skiLine = createTrainLine(state, 'Alpine Ski Express');
                addStopToExistingLine(state, skiLine.id, hubStop.id);
                addStopToExistingLine(state, skiLine.id, skiStop.id);
                const loco = (state.currentEraIndex ?? 0) >= 4 ? 'american_440' : 'rocket_1829';
                const built = buildTrainAtDepot(state, dispatchDepotId, loco, ['coach', 'coach'], skiLine.id);
                if (!built.ok) delete state.lines[skiLine.id];
              }
            }
            break;
          }
          case 'ch7_steel_rails': {
            const flatConnected = Array.from(getRailworksConnectedHexes(state))
              .map((k) => state.tiles[k])
              .filter((t) => t && t.rails.some((r) => r.tier !== 'steel'));
            for (const ft of flatConnected.slice(0, 6)) {
              upgradeTrackToSteel(state, ft.key);
            }
            break;
          }
          case 'ch7_unveil_1901':
          case 'ch7_pacific_train': {
            if ((state.currentEraIndex ?? 0) >= 6 && dispatchDepotId) {
              const targetLine = Object.values(state.lines).find((l) => diagnoseLineConnectivity(state, l).ok);
              if (targetLine) {
                buildTrainAtDepot(state, dispatchDepotId, 'pacific_462', ['coach', 'coach'], targetLine.id);
              }
            }
            break;
          }
          default:
            break;
        }

        const guideAfter = evaluateGuide(state);
        if (guideAfter.activeChapter.steps.find((s) => !s.done)?.id === prevId) {
          stuckSteps++;
        } else {
          stuckSteps = 0;
        }
        // If multiple trains on shared single track accumulate brief congestion while growing city, unclog gracefully
        if (stuckSteps > 120) {
          unclogTrafficNetwork(state);
          stuckSteps = 0;
        }
      }

      const finalGuide = evaluateGuide(state);
      const summary = {
        allComplete: finalGuide.allComplete,
        chapters: finalGuide.chapters.map((c) => ({
          title: c.title,
          done: c.completed,
          remaining: c.steps.filter((s) => !s.done).map((s) => s.id),
        })),
        millLv: state.buildings[state.railworksId]?.level,
        millDelivered: Math.round(state.buildings[state.railworksId]?.totalDelivered ?? 0),
        eraIdx: state.currentEraIndex,
        cash: Math.round(state.cash),
        trains: Object.keys(state.trains).length,
      };
      expect(finalGuide.allComplete, JSON.stringify(summary)).toBe(true);
      expect(finalGuide.chapters.every((c) => c.completed), JSON.stringify(summary)).toBe(true);
    },
    45000
  );

  it.each([101, 202, 303, 404, 505])(
    'survives random user-click chaos across 120 interactions on seed %i with zero everlasting deadlocks and safe return-to-yard',
    (chaosSeed) => {
      const rng = mulberry32(chaosSeed);
      const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];

      const state = createNewGame(4207);
      const runner = new SimulationRunner();
      const rw = state.buildings[state.railworksId]!;
      state.cash = 18000;
      state.currentEraIndex = 4;
      rw.level = 3;
      rw.storage = {
        coal: 250,
        iron: 250,
        timber: 250,
        water: 250,
        ingots: 120,
        plates: 120,
        parts: 120,
        passengers: 80,
        livestock: 40,
      };

      // Build interconnected starter valley with Millbrook Engine Works + 4 active mines/stops + extra siding bypass
      const works = ensurePermanentEngineWorks(state)!;
      const hubStop = buildFirstStationBeside(state, rw.hexKey).building!;
      ensurePermanentEngineWorks(state);

      ensureTrackAndStopBeside(state, STARTER_COAL_HEX);
      placeBuilding(state, 'coal_mine', STARTER_COAL_HEX);
      ensureTrackAndStopBeside(state, STARTER_IRON_HEX);
      placeBuilding(state, 'iron_mine', STARTER_IRON_HEX);
      ensureTrackAndStopBeside(state, STARTER_FOREST_HEX);
      placeBuilding(state, 'lumber_camp', STARTER_FOREST_HEX);

      const allStops = Object.values(state.buildings).filter((b) => b.type === 'train_stop');
      const coalStop = getAdjacentBuildings(state, STARTER_COAL_HEX).find((b) => b.type === 'train_stop')!;
      const ironStop = getAdjacentBuildings(state, STARTER_IRON_HEX).find((b) => b.type === 'train_stop')!;
      const lumStop = getAdjacentBuildings(state, STARTER_FOREST_HEX).find((b) => b.type === 'train_stop')!;

      const l1 = createTrainLine(state, 'Chaos Coal Line');
      addStopToExistingLine(state, l1.id, coalStop.id);
      addStopToExistingLine(state, l1.id, hubStop.id);

      const l2 = createTrainLine(state, 'Chaos Iron Line');
      addStopToExistingLine(state, l2.id, ironStop.id);
      addStopToExistingLine(state, l2.id, hubStop.id);

      const l3 = createTrainLine(state, 'Chaos Timber Line');
      addStopToExistingLine(state, l3.id, lumStop.id);
      addStopToExistingLine(state, l3.id, hubStop.id);

      // Commission 4 trains directly out of Millbrook Engine Works!
      buildTrainAtDepot(state, works.id, 'penydarren_1804', ['hopper', 'hopper'], l1.id);
      buildTrainAtDepot(state, works.id, 'locomotion_1825', ['hopper', 'hopper'], l2.id);
      buildTrainAtDepot(state, works.id, 'rocket_1829', ['flatbed', 'flatbed'], l3.id);
      buildTrainAtDepot(state, works.id, 'tank_040', ['hopper', 'flatbed'], l1.id);

      const wagonPoolTypes: WagonType[] = ['hopper', 'flatbed', 'coach', 'tanker', 'livestock'];
      const filterChoices: Array<CargoType | 'any'> = ['any', 'coal', 'iron', 'timber', 'passengers'];
      const actionChoices: Array<'both' | 'load' | 'unload' | 'refuel'> = ['both', 'load', 'unload', 'refuel'];

      // Run 120 random user clicks interleaved with sim stepping
      for (let click = 0; click < 120; click++) {
        const trains = Object.values(state.trains);
        const lines = Object.values(state.lines);
        const op = Math.floor(rng() * 14);

        if (op === 0 && lines.length < 7) {
          const nl = createTrainLine(state);
          const sA = pick(allStops);
          const sB = pick(allStops);
          addStopToExistingLine(state, nl.id, sA.id);
          if (sB.id !== sA.id) addStopToExistingLine(state, nl.id, sB.id);
        } else if (op === 1 && lines.length > 2) {
          const victim = pick(lines);
          deleteTrainLine(state, victim.id);
        } else if (op === 2 && lines.length > 0) {
          const ln = pick(lines);
          if (ln.stops.length >= 2) {
            const i = Math.floor(rng() * ln.stops.length);
            const j = Math.floor(rng() * ln.stops.length);
            moveLineStop(state, ln.id, i, j);
          }
        } else if (op === 3 && lines.length > 0) {
          const ln = pick(lines);
          if (ln.stops.length > 0) {
            const st = pick(ln.stops);
            st.action = pick(actionChoices);
            st.cargoFilter = pick(filterChoices);
          }
        } else if (op === 4 && lines.length > 0) {
          fixLineCargoFlow(state, pick(lines).id);
        } else if (op === 5 && trains.length >= 2) {
          const tA = pick(trains);
          const tB = pick(trains);
          if (tA.wagons.length > 0) {
            const idx = Math.floor(rng() * tA.wagons.length);
            transferWagonBetweenTrains(state, tA.id, idx, tB.id);
          }
        } else if (op === 6 && trains.length > 0) {
          const tr = pick(trains);
          if (tr.wagons.length > 0) {
            uncoupleWagonToYard(state, tr.id, Math.floor(rng() * tr.wagons.length));
          }
        } else if (op === 7 && (state.yardWagons?.length ?? 0) > 0 && trains.length > 0) {
          coupleWagonFromYard(state, pick(trains).id, Math.floor(rng() * state.yardWagons!.length));
        } else if (op === 8) {
          if (rng() < 0.5) {
            manufactureWagonToYard(state, pick(wagonPoolTypes));
          } else if (trains.length > 0) {
            addWagonToTrain(state, pick(trains).id, pick(wagonPoolTypes));
          }
        } else if (op === 9 && trains.length > 0) {
          const tr = pick(trains);
          if (tr.wagons.length > 1 && rng() < 0.5) {
            removeWagonFromTrain(state, tr.id, Math.floor(rng() * tr.wagons.length));
          } else if ((state.yardWagons?.length ?? 0) > 0) {
            scrapYardWagon(state, 0);
          }
        } else if (op === 10 && trains.length > 0) {
          const tr = pick(trains);
          if (tr.wagons.length > 0) {
            replaceTrainWagon(state, tr.id, Math.floor(rng() * tr.wagons.length), pick(wagonPoolTypes));
          }
        } else if (op === 11 && trains.length > 0 && lines.length > 0) {
          const tr = pick(trains);
          const targetLine = rng() < 0.15 ? null : pick(lines);
          tr.lineId = targetLine ? targetLine.id : null;
          tr.currentStopIndex = 0;
          tr.path = [];
          if (!tr.parkedInYard) {
            tr.status = tr.lineId ? 'running' : 'idle';
          }
        } else if (op === 12 && trains.length > 0) {
          const tr = pick(trains);
          if (tr.parkedInYard) {
            dispatchTrainFromYard(state, tr.id, lines.length > 0 ? pick(lines).id : null);
          } else if (rng() < 0.65) {
            sendTrainToYard(state, tr.id, works.id);
          } else {
            parkTrainInYard(state, tr.id, works.id, true);
          }
        } else if (op === 13 && lines.length > 0) {
          // Simulate pressing "Switch Wagons" button on random line
          const ln = pick(lines);
          const diag = diagnoseLineCargoFlow(state, ln);
          const rec = getLineWagonRecommendation(state, ln, diag.blockedCargo);
          for (const tr of Object.values(state.trains).filter((t) => t.lineId === ln.id)) {
            if (tr.wagons.length > 0) {
              replaceTrainWagon(state, tr.id, 0, rec.recommendedWagon);
            }
          }
          if (trains.length < 4 && rng() < 0.4) {
            manufactureLocomotiveToYard(state, 'penydarren_1804', works.id);
          }
        }

        // Advance simulation 2.5 seconds after each random click
        for (let s = 0; s < 25; s++) {
          runner.step(state, 0.1);
        }

        // Assert invariants never corrupt mid-chaos
        expect(Number.isFinite(state.cash)).toBe(true);
        for (const tr of Object.values(state.trains)) {
          expect(Number.isFinite(tr.speed)).toBe(true);
          expect(Number.isFinite(tr.segProgress)).toBe(true);
          expect(Number.isFinite(tr.coal)).toBe(true);
          expect(Number.isFinite(tr.water)).toBe(true);
        }
      }

      // Now verify: 1) Every active train can safely route back to Millbrook Engine Works to unclog & park!
      const allChaosTrains = Object.values(state.trains);
      expect(allChaosTrains.length).toBeGreaterThanOrEqual(2);
      for (const tr of allChaosTrains) {
        if (!tr.parkedInYard) {
          const res = sendTrainToYard(state, tr.id, works.id);
          expect(res.ok, `Train ${tr.name} @ ${tr.lastHexKey}: ${res.reason}`).toBe(true);
        }
      }
      for (let t = 0; t < 450; t++) {
        runner.step(state, 0.1);
        if (allChaosTrains.every((tr) => tr.parkedInYard)) break;
      }
      const unparked = allChaosTrains.filter((tr) => !tr.parkedInYard);
      expect(
        unparked.map((t) => `${t.name}:${t.status}@${t.lastHexKey}(wait=${Math.round(t.signalWaitSec ?? 0)})`),
        'All trains must safely route back and dock inside Millbrook Engine Works'
      ).toEqual([]);

      // 2) Cleanly re-configure 2 lines & dispatch 3 trains on shared Hub -> zero everlasting deadlock & real deliveries!
      const cleanLine = createTrainLine(state, 'Post-Chaos Coal Express');
      addStopToExistingLine(state, cleanLine.id, coalStop.id);
      addStopToExistingLine(state, cleanLine.id, hubStop.id);

      const postTrains = allChaosTrains.slice(0, 3);
      for (const tr of postTrains) {
        tr.wagons = [
          { type: 'hopper', cargo: null, amount: 0, capacity: 20 },
          { type: 'hopper', cargo: null, amount: 0, capacity: 20 },
        ];
        expect(dispatchTrainFromYard(state, tr.id, cleanLine.id).ok).toBe(true);
        expect(tr.lastHexKey).toBe(STARTER_WORKSHOP_HEX);
      }

      const deliveredBefore = state.stats.deliveredToRailworks.coal;
      const prevMaxWaitByTrain = new Map<string, number>();
      let maxObservedWaitSec = 0;

      for (let t = 0; t < 600; t++) {
        runner.step(state, 0.1);
        for (const tr of postTrains) {
          const w = tr.signalWaitSec ?? 0;
          if (w > maxObservedWaitSec) maxObservedWaitSec = w;
          prevMaxWaitByTrain.set(tr.id, Math.max(prevMaxWaitByTrain.get(tr.id) ?? 0, w));
        }
      }

      // Verify none stayed stuck in everlasting waiting_signal deadlock and real coal flowed!
      expect(maxObservedWaitSec).toBeLessThan(18);
      expect(postTrains.every((tr) => (tr.signalWaitSec ?? 0) < 12)).toBe(true);
      expect(state.stats.deliveredToRailworks.coal).toBeGreaterThan(deliveredBefore + 30);
    },
    30000
  );
});
