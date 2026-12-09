import * as THREE from 'three';
import { SoundEngine } from './audio/sound';
import { BuildingRenderer } from './render/buildingMesh';
import { LabelOverlay } from './render/labels';
import { SteamParticleSystem } from './render/particles';
import { PeopleRenderer } from './render/peopleMesh';
import { RailRenderer } from './render/railMesh';
import { RolloutShowcase } from './render/rolloutShowcase';
import { SceneManager } from './render/sceneManager';
import { TerrainRenderer } from './render/terrainMesh';
import { TrainRenderer } from './render/trainMesh';
import {
  addStopToExistingLine,
  buildFirstStationBeside,
  buyEmergencyMaterials,
  canPlaceBuilding,
  getAdjacentBuildings,
  placeBuilding,
} from './sim/economy';
import { elevationToY, hexDistance, hexNeighbors, hexToWorld } from './sim/hex';
import { claimCompletedChapterRewards, claimCompletedStepRewards } from './sim/guide';
import { HISTORICAL_ERAS, performEraUnveiling } from './sim/history';
import { loadGame, saveGame } from './sim/persistence';
import { SimulationRunner, runOfflineCatchUp } from './sim/simulation';
import {
  TrackPlanResult,
  TrackReshapePlan,
  canAffordCost,
  commitTrackPlan,
  commitTrackReshape,
  demolishHex,
  isTrackHexInUse,
  planTrackPath,
  planTrackReshape,
  stepFollowMouseTrack,
  upgradeTrackToSteel,
} from './sim/trackBuilder';
import { getTrainCarTransforms } from './sim/trains';
import { BUILDING_SPECS, Building, BuildingType, CargoType, GameState, LocoType, RAIL_COSTS, STEEL_UPGRADE_COST, WAGON_SPECS } from './sim/types';
import { UndoStack } from './sim/undo';
import { STARTER_WORKSHOP_EXIT_HEX, STARTER_WORKSHOP_HEX, createNewGame } from './sim/worldGen';
import './style.css';
import { GameHud } from './ui/hud';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const labelContainer = document.getElementById('world-labels') as HTMLElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;

const restoredSave = loadGame();
let state: GameState = restoredSave ?? createNewGame(4207);
const sim = new SimulationRunner();
const sound = new SoundEngine();
const undoStack = new UndoStack();

const sceneMgr = new SceneManager(canvas);
let terrainRenderer = new TerrainRenderer(state);
const railRenderer = new RailRenderer();
const buildingRenderer = new BuildingRenderer();
const trainRenderer = new TrainRenderer();
const peopleRenderer = new PeopleRenderer();
const steamParticles = new SteamParticleSystem();
const rolloutShowcase = new RolloutShowcase();

sceneMgr.scene.add(
  terrainRenderer.group,
  railRenderer.group,
  buildingRenderer.group,
  trainRenderer.group,
  peopleRenderer.group,
  steamParticles.mesh,
  rolloutShowcase.group
);

let openingIntroRunning = false;
let unveilingDetailsRevealed = false;
let preShowcaseCamera: { x: number; y: number; z: number; zoomT: number; yaw: number } | null = null;
const CAMERA_BOOKMARK_KEY = 'iron_and_steam_camera_v1';

function saveCameraBookmark(): void {
  try {
    if (sceneMgr.cameraCtrl.isShowcaseActive()) return;
    localStorage.setItem(
      CAMERA_BOOKMARK_KEY,
      JSON.stringify({
        x: sceneMgr.cameraCtrl.desiredTarget.x,
        y: sceneMgr.cameraCtrl.desiredTarget.y,
        z: sceneMgr.cameraCtrl.desiredTarget.z,
        zoomT: sceneMgr.cameraCtrl.desiredZoomT,
        yaw: sceneMgr.cameraCtrl.desiredYaw,
      })
    );
  } catch {
    // Ignore storage quota / private-browsing errors
  }
}

function loadCameraBookmark(): { x: number; y: number; z: number; zoomT: number; yaw: number } | null {
  try {
    const raw = localStorage.getItem(CAMERA_BOOKMARK_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as Partial<{ x: number; y: number; z: number; zoomT: number; yaw: number }>;
    if (
      typeof b.x === 'number' &&
      typeof b.y === 'number' &&
      typeof b.z === 'number' &&
      typeof b.zoomT === 'number' &&
      typeof b.yaw === 'number'
    ) {
      return { x: b.x, y: b.y, z: b.z, zoomT: b.zoomT, yaw: b.yaw };
    }
  } catch {
    // Ignore invalid bookmark data
  }
  return null;
}

function restorePreShowcaseCamera(): void {
  if (!preShowcaseCamera) return;
  const c = preShowcaseCamera;
  preShowcaseCamera = null;
  sceneMgr.cameraCtrl.desiredTarget.set(c.x, c.y, c.z);
  sceneMgr.cameraCtrl.desiredZoomT = c.zoomT;
  sceneMgr.cameraCtrl.zoomT = c.zoomT;
  sceneMgr.cameraCtrl.desiredYaw = c.yaw;
}

function findShowcaseAnchorBesideTown(): { x: number; y: number; z: number; tx: number; ty: number; tz: number } {
  const wsTile = state.tiles[STARTER_WORKSHOP_HEX];
  const exitTile = state.tiles[STARTER_WORKSHOP_EXIT_HEX];
  if (wsTile && exitTile && wsTile.elevation >= 1) {
    const wA = hexToWorld(wsTile.q, wsTile.r);
    const wB = hexToWorld(exitTile.q, exitTile.r);
    const dx = wB.x - wA.x;
    const dz = wB.z - wA.z;
    const len = Math.hypot(dx, dz) || 1;
    return {
      x: wA.x,
      y: elevationToY(wsTile.elevation),
      z: wA.z,
      tx: dx / len,
      ty: 0,
      tz: dz / len,
    };
  }

  const town =
    state.buildings[state.railworksId] ??
    Object.values(state.buildings).find((b) => b.type === 'town');
  const tTile = town ? state.tiles[town.hexKey] : undefined;
  const tq = tTile?.q ?? 0;
  const tr = tTile?.r ?? 0;

  const openTiles = Object.values(state.tiles)
    .filter((t) => t.elevation >= 1 && !t.buildingId && t.rails.length === 0)
    .sort((a, b) => {
      const resDiff = (a.resource ? 1 : 0) - (b.resource ? 1 : 0);
      if (resDiff !== 0) return resDiff;
      return hexDistance(tq, tr, a.q, a.r) - hexDistance(tq, tr, b.q, b.r);
    });

  // Prefer a clear, rail-free meadow hex facing a clear, flat rail-free neighbor
  for (const allowDiffElev of [false, true]) {
    for (const candidate of openTiles) {
      const wA = hexToWorld(candidate.q, candidate.r);
      const nb = hexNeighbors(candidate.q, candidate.r)
        .map((n) => state.tiles[n.key])
        .find(
          (nt) =>
            nt &&
            nt.elevation >= 1 &&
            !nt.buildingId &&
            nt.rails.length === 0 &&
            (allowDiffElev || nt.elevation === candidate.elevation)
        );
      if (nb) {
        const wB = hexToWorld(nb.q, nb.r);
        const dx = wB.x - wA.x;
        const dz = wB.z - wA.z;
        const len = Math.hypot(dx, dz) || 1;
        return {
          x: wA.x,
          y: elevationToY(candidate.elevation),
          z: wA.z,
          tx: dx / len,
          ty: 0,
          tz: dz / len,
        };
      }
    }
  }

  if (openTiles.length > 0) {
    const first = openTiles[0];
    const w = hexToWorld(first.q, first.r);
    return { x: w.x, y: elevationToY(first.elevation), z: w.z, tx: 1, ty: 0, tz: 0.2 };
  }

  return { x: 0, y: 0.45, z: -1.4, tx: 1, ty: 0, tz: 0.2 };
}

function finishStandaloneUnveiling(): void {
  const wasIntro = openingIntroRunning;
  openingIntroRunning = false;
  unveilingDetailsRevealed = false;
  buildingRenderer.hiddenBuildingId = null;
  rolloutShowcase.stop();
  sceneMgr.cameraCtrl.endShowcase();
  hud.showRolloutBanner(null);
  if (wasIntro) {
    preShowcaseCamera = null;
    hud.setIntroActive(false);
    // Keep a wide valley overview showing Millbrook, Train Yard, Sleepers Yard & Coal Deposit (never a tight closeup!)
    frameHexKeys([state.buildings[state.railworksId]?.hexKey ?? '0,0', '0,-1', STARTER_WORKSHOP_HEX, '1,0', '4,-2'], 0.38, 0.50);
    hud.pushToast('Step 1: Click "Build Millbrook Station" in the guide to start your railway!');
    triggerAutosave();
  } else {
    restorePreShowcaseCamera();
  }
}

function startStandaloneUnveiling(opts: {
  title: string;
  dateLabel: string;
  locoType: LocoType;
  blurb: string;
  isOpeningIntro?: boolean;
}): void {
  openingIntroRunning = Boolean(opts.isOpeningIntro);
  unveilingDetailsRevealed = false;
  preShowcaseCamera = !opts.isOpeningIntro
    ? {
        x: sceneMgr.cameraCtrl.desiredTarget.x,
        y: sceneMgr.cameraCtrl.desiredTarget.y,
        z: sceneMgr.cameraCtrl.desiredTarget.z,
        zoomT: sceneMgr.cameraCtrl.desiredZoomT,
        yaw: sceneMgr.cameraCtrl.desiredYaw,
      }
    : null;
  if (hud.activeCityTownId) hud.setCityView(null);
  if (hud.activeDrawer !== 'none') hud.toggleDrawer('none');
  const existingWorks = Object.values(state.buildings).find(
    (b) => b.type === 'depot' && (b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works')
  );
  buildingRenderer.hiddenBuildingId = existingWorks?.id ?? null;
  const model = trainRenderer.createShowcaseModel(opts.locoType);
  const anchor = findShowcaseAnchorBesideTown();
  const camPose = rolloutShowcase.startStandalone(opts.locoType, model, anchor);
  hud.showRolloutBanner(
    opts,
    undefined,
    () => finishStandaloneUnveiling(),
    (locoType) => {
      finishStandaloneUnveiling();
      hud.openWorkshopForLoco(locoType);
    },
    (locoType) => {
      finishStandaloneUnveiling();
      hud.openUpgradeForLoco(locoType);
    },
    true
  );
  sceneMgr.cameraCtrl.startShowcase(camPose.targetX, camPose.targetY, camPose.targetZ, camPose.yaw);
  sound.unlock();
  sound.playWhistle();
}

function startTrainRollout(trainId: string): void {
  const train = state.trains[trainId];
  if (!train) return;
  rolloutShowcase.stop();
  sceneMgr.cameraCtrl.endShowcase();
  if (hud.activeCityTownId) hud.setCityView(null);
  if (hud.activeDrawer === 'fleet' || hud.activeDrawer === 'workshop' || hud.activeDrawer === 'lines') {
    hud.toggleDrawer('none');
  }
}

function isReshapableRailHex(hexKey: string | null): boolean {
  if (!hexKey) return false;
  const tile = state.tiles[hexKey];
  if (!tile || tile.buildingId || tile.rails.length !== 1) return false;
  return !isTrackHexInUse(state, hexKey);
}

sceneMgr.cameraCtrl.attachEvents(canvas, {
  canLeftDragPan: (e) => {
    if (hud.activeTool !== 'select' || hud.addingStopToLineId) return false;
    const hit = pickHexAt(e.clientX, e.clientY);
    return !isReshapableRailHex(hit);
  },
});

function focusHexInSafeArea(hexKey: string, closeZoom = true): void {
  const tile = state.tiles[hexKey];
  if (!tile) return;
  const w = hexToWorld(tile.q, tile.r);
  sceneMgr.cameraCtrl.focusOn(w.x, elevationToY(tile.elevation), w.z, closeZoom, hud.getSafeViewportInsets());
}

function frameHexKeys(hexKeys: string[], minZoomT = 0.32, maxZoomT = 0.56): void {
  const seen = new Set<string>();
  const pts: Array<{ x: number; y: number; z: number }> = [];
  for (const k of hexKeys) {
    if (seen.has(k)) continue;
    seen.add(k);
    const t = state.tiles[k];
    if (!t) continue;
    const w = hexToWorld(t.q, t.r);
    pts.push({ x: w.x, y: elevationToY(t.elevation), z: w.z });
  }
  if (pts.length > 0) {
    sceneMgr.cameraCtrl.frameWorldPoints(pts, hud.getSafeViewportInsets(), minZoomT, maxZoomT);
  }
}

function doPlaceBuilding(type: BuildingType, hexKey: string, keepBuildMode = false): void {
  const res = placeBuilding(state, type, hexKey);
  if (res.ok && res.building) {
    undoStack.push({
      kind: 'place_building',
      label: `Build ${res.building.name}`,
      buildingId: res.building.id,
      hexKey,
      cost: { ...BUILDING_SPECS[type].cost },
    });
    sound.unlock();
    sound.playBuildThud();
    sim.invalidateSignals();
    terrainRenderer.refreshResources(state);
    if (!keepBuildMode && hud.activeTool === 'build') {
      hud.setTool('select');
    }
    const quietPlacement =
      type === 'coal_mine' ||
      type === 'iron_mine' ||
      type === 'lumber_camp' ||
      type === 'train_stop' ||
      type === 'cattle_ranch';
    if (!quietPlacement) {
      hud.selectHex(hexKey);
    } else {
      hud.renderHint();
      hud.renderDock();
    }
    if (
      type === 'smelter' ||
      type === 'rolling_mill' ||
      type === 'machine_works' ||
      type === 'storage_yard' ||
      type === 'depot'
    ) {
      focusHexInSafeArea(hexKey, false);
    }
    hud.pushToast(`Built ${res.building.name}`);
    triggerAutosave();
  } else if (res.reason) {
    hud.pushToast(res.reason);
  }
}

function doUpgradeSteel(hitHex: string): void {
  const tile = state.tiles[hitHex];
  const prevTiers = tile ? tile.rails.map((r) => r.tier) : [];
  const res = upgradeTrackToSteel(state, hitHex);
  if (res.ok) {
    undoStack.push({
      kind: 'steel_upgrade',
      label: 'Upgrade to Steel Rails',
      hexKey: hitHex,
      prevTiers,
      cost: { ...STEEL_UPGRADE_COST },
    });
    sound.playRailClack();
    railRenderer.forceRebuild(state);
    hud.renderInspector();
    hud.pushToast('Upgraded track to Steel Rails!');
    triggerAutosave();
  } else if (res.reason) {
    hud.pushToast(res.reason);
  }
}

function doDemolishHex(hitHex: string): void {
  const tile = state.tiles[hitHex];
  const prevRails = tile ? tile.rails.map((r) => ({ ...r })) : [];
  const prevBuilding =
    tile?.buildingId && state.buildings[tile.buildingId]
      ? (JSON.parse(JSON.stringify(state.buildings[tile.buildingId])) as Building)
      : null;
  const prevLinesJson = JSON.stringify(state.lines);
  const rw = state.buildings[state.railworksId];
  const cashBefore = state.cash;
  const ironBefore = rw?.storage.iron ?? 0;
  const timberBefore = rw?.storage.timber ?? 0;

  const res = demolishHex(state, hitHex);
  if (res.ok) {
    undoStack.push({
      kind: 'demolish',
      label: prevBuilding ? `Demolish ${prevBuilding.name}` : 'Demolish Track',
      hexKey: hitHex,
      prevRails,
      prevBuilding,
      prevLinesJson,
      refundGiven: {
        cash: state.cash - cashBefore,
        iron: (rw?.storage.iron ?? 0) - ironBefore,
        timber: (rw?.storage.timber ?? 0) - timberBefore,
      },
    });
    sound.unlock();
    sound.playBuildThud();
    sim.invalidateSignals();
    railRenderer.forceRebuild(state);
    terrainRenderer.refreshResources(state);
    hud.renderDrawer();
    hud.renderInspector();
    triggerAutosave();
  } else if (res.reason) {
    hud.pushToast(res.reason);
  }
}

function performUndo(): void {
  const res = undoStack.undo(state);
  if (!res.ok) {
    hud.pushToast(res.reason ?? 'Nothing to undo');
    return;
  }
  sound.unlock();
  sound.playRailClack();
  sim.invalidateSignals();
  if (res.touchedRails) {
    railRenderer.forceRebuild(state);
    terrainRenderer.refreshCityZones(state);
  }
  if (res.touchedTerrain) {
    terrainRenderer.refreshResources(state);
  }
  hud.renderDrawer();
  hud.renderInspector();
  hud.renderDock();
  hud.pushToast(`Undid: ${res.label}`);
  triggerAutosave();
}

function triggerAutosave(): void {
  saveCameraBookmark();
  if (saveGame(state)) {
    hud.markSaved();
  }
}

const hud = new GameHud(hudRoot, state, {
  onZoomChange: (z) => sceneMgr.cameraCtrl.setZoomT(z),
  onToggleMute: () => sound.toggleMute(),
  onSave: () => {
    triggerAutosave();
  },
  onLoad: () => {
    const loaded = loadGame();
    if (!loaded) {
      hud.pushToast('No saved game found.');
      return;
    }
    rebuildWorldFromState(loaded);
    hud.pushToast('Saved game loaded!');
  },
  onNewGame: () => {
    const seed = Math.floor(1000 + Math.random() * 90000);
    rebuildWorldFromState(createNewGame(seed));
    hud.pushToast(`Generated new region (Seed ${seed}).`);
  },
  onUndo: () => performUndo(),
  canUndo: () => undoStack.canUndo(),
  getUndoLabel: () => undoStack.peekLabel(),
  onRecordUndo: (action) => {
    undoStack.push(action);
    triggerAutosave();
  },
  onFollowTrain: (trainId) => {
    rolloutShowcase.stop();
    hud.showRolloutBanner(null);
    sceneMgr.cameraCtrl.followTrainId = trainId;
    if (trainId) {
      sceneMgr.cameraCtrl.setZoomT(0.14);
    }
  },
  onCloseUpTrain: (trainId) => {
    rolloutShowcase.stop();
    hud.showRolloutBanner(null);
    if (hud.activeDrawer === 'fleet' || hud.activeDrawer === 'workshop' || hud.activeDrawer === 'lines') {
      hud.toggleDrawer('none');
    }
    sceneMgr.cameraCtrl.followTrainCloseUp(trainId);
  },
  onTrainLaunched: (trainId) => {
    startTrainRollout(trainId);
  },
  onStartIntroUnveiling: () => {
    const era0 = HISTORICAL_ERAS[0];
    startStandaloneUnveiling({
      title: `Grand Unveiling · ${era0.title}`,
      dateLabel: era0.dateLabel,
      locoType: 'penydarren_1804',
      blurb: era0.summary,
      isOpeningIntro: true,
    });
  },
  onTriggerEraUnveiling: () => {
    const res = performEraUnveiling(state);
    if (!res.ok || !res.era) {
      if (res.reason) hud.pushToast(res.reason);
      return;
    }
    const era = res.era;
    hud.selectComposeLoco(era.unveilsLoco);
    sound.unlock();
    sound.playCashChime();
    hud.pushToast(`${era.dateLabel} — ${era.title} Unveiled!`);
    hud.renderAll(sceneMgr.cameraCtrl.zoomT, sound.muted);
    triggerAutosave();
    startStandaloneUnveiling({
      title: `Grand Unveiling · ${era.title}`,
      dateLabel: era.dateLabel,
      locoType: era.unveilsLoco,
      blurb: era.summary,
    });
  },
  onFocusLine: (lineId) => {
    void lineId;
  },
  onFocusHex: (hexKey, closeZoom) => {
    if (hud.activeCityTownId) hud.setCityView(null);
    focusHexInSafeArea(hexKey, closeZoom ?? false);
  },
  onFrameHexes: (hexKeys) => {
    if (hud.activeCityTownId) hud.setCityView(null);
    frameHexKeys(hexKeys, 0.36, 0.48);
  },
  onEnterCityView: (townId) => {
    const bld = state.buildings[townId];
    const tile = bld ? state.tiles[bld.hexKey] : undefined;
    if (!bld || !tile) return;
    hud.setCityView(bld.id);
    hud.selectHex(bld.hexKey);
    const w = hexToWorld(tile.q, tile.r);
    sceneMgr.cameraCtrl.enterCityView(tile.key, w.x, elevationToY(tile.elevation), w.z, hud.getSafeViewportInsets());
  },
  onExitCityView: () => {
    sceneMgr.cameraCtrl.exitCityView();
    hud.setCityView(null);
  },
  onBuildFirstStation: (townHexKey) => {
    const res = buildFirstStationBeside(state, townHexKey);
    if (res.ok && res.building && res.hexKey && res.portA !== undefined && res.portB !== undefined) {
      const stTile = state.tiles[res.hexKey];
      const elev = stTile?.elevation ?? 1;
      undoStack.push({
        kind: 'lay_track',
        label: 'First Station Track',
        segments: [{ hexKey: res.hexKey, portA: res.portA, portB: res.portB, elevA: elev, elevB: elev }],
        cost: { ...RAIL_COSTS.flat },
      });
      undoStack.push({
        kind: 'place_building',
        label: `Build ${res.building.name}`,
        buildingId: res.building.id,
        hexKey: res.hexKey,
        cost: { ...BUILDING_SPECS.train_stop.cost },
      });
      sound.unlock();
      sound.playBuildThud();
      sim.invalidateSignals();
      railRenderer.forceRebuild(state);
      terrainRenderer.refreshResources(state);
      if (hud.activeCityTownId) hud.setCityView(null);
      hud.renderDrawer();
      hud.renderHint();
      hud.renderDock();
      // Keep full valley overview (skip City View popup & tight closeup so laying tracks has clear oversight!)
      frameHexKeys([res.hexKey, '1,0', '4,-2'], 0.38, 0.50);
      hud.pushToast(`Built ${res.building.name}! Next: Lay track east past Sleepers Yard toward Coal.`);
      triggerAutosave();
    } else if (res.reason) {
      hud.pushToast(res.reason);
    }
  },
  onPlaceBuilding: (type, hexKey) => {
    doPlaceBuilding(type, hexKey);
  },
  onDemolishHex: (hexKey) => {
    doDemolishHex(hexKey);
  },
  onUpgradeSteel: (hexKey) => {
    doUpgradeSteel(hexKey);
  },
  onBuyEmergencyMaterials: () => {
    const res = buyEmergencyMaterials(state);
    if (res.ok) {
      sound.unlock();
      sound.playCashChime();
      hud.pushToast('Delivered +10 Iron & +10 Timber to Central Railworks (-$40)');
      hud.renderInspector();
      triggerAutosave();
    } else if (res.reason) {
      hud.pushToast(res.reason);
    }
  },
  onPreviewTrackPlan: (plan) => {
    const ok = Boolean(plan && plan.valid && canAffordCost(state, plan.totalCost).ok);
    railRenderer.setTrackPreview(state, plan, ok);
  },
  onCommitTrackPlan: (plan, focusHexAfter) => {
    railRenderer.setTrackPreview(state, null, false);
    const addedSegs = plan.segmentsToAdd
      .filter((s) => !s.alreadyExists)
      .map((s) => ({
        hexKey: s.hexKey,
        portA: s.portA,
        portB: s.portB,
        elevA: s.elevA,
        elevB: s.elevB,
      }));
    const replacedSegs = plan.segmentsToRemove?.map((r) => ({ hexKey: r.hexKey, rail: { ...r.rail } }));
    const costSnapshot = { ...plan.totalCost };
    const res = commitTrackPlan(state, plan);
    if (res.ok) {
      if (addedSegs.length > 0 || (replacedSegs && replacedSegs.length > 0)) {
        undoStack.push({
          kind: 'lay_track',
          label: 'Connect Track',
          segments: addedSegs,
          replacedSegments: replacedSegs,
          cost: costSnapshot,
        });
      }
      sound.unlock();
      sound.playRailClack();
      sim.invalidateSignals();
      railRenderer.forceRebuild(state);
      terrainRenderer.refreshCityZones(state);
      if (focusHexAfter) {
        hud.selectHex(focusHexAfter);
      } else {
        hud.renderInspector();
      }
      hud.pushToast('Tracks connected!');
      triggerAutosave();
    } else if (res.reason) {
      hud.pushToast(res.reason);
    }
  },
  onToolChanged: () => {
    cancelTrackDrag();
  },
  onPlaySound: (kind) => {
    sound.unlock();
    if (kind === 'build') sound.playBuildThud();
    else if (kind === 'whistle') sound.playWhistle();
    else if (kind === 'cash') sound.playCashChime();
  },
});

const labels = new LabelOverlay(labelContainer, {
  onClickTrain: (trainId) => {
    hud.selectTrain(trainId);
    const t = state.trains[trainId];
    const tile = t ? state.tiles[t.lastHexKey] : undefined;
    if (tile) {
      const w = hexToWorld(tile.q, tile.r);
      sceneMgr.cameraCtrl.focusOn(w.x, elevationToY(tile.elevation), w.z);
    }
  },
  onClickBuilding: (bldId) => {
    const bld = state.buildings[bldId];
    if (!bld) return;
    if (hud.addingStopToLineId) {
      handleAddStopToLine(bldId);
      return;
    }
    hud.selectHex(bld.hexKey);
  },
  onClickHex: (hexKey) => {
    hud.selectHex(hexKey);
  },
  onClickConductor: () => {
    hud.triggerActiveConductorCue();
  },
});

function rebuildWorldFromState(newState: GameState): void {
  rolloutShowcase.stop();
  openingIntroRunning = false;
  hud.showRolloutBanner(null);
  state = newState;
  undoStack.clear();
  sim.invalidateSignals();
  sceneMgr.scene.remove(terrainRenderer.group);
  terrainRenderer = new TerrainRenderer(state);
  sceneMgr.scene.add(terrainRenderer.group);
  buildingRenderer.clear();
  trainRenderer.clear();
  peopleRenderer.clear();
  railRenderer.forceRebuild(state);
  lastSeenSimEventId = state.events[state.events.length - 1]?.id ?? 0;
  hud.setState(state);
  sceneMgr.cameraCtrl.focusOn(0, 0.45, 0, true, hud.getSafeViewportInsets());
  if (!state.introCompleted) {
    hud.setIntroActive(true);
    hud.showBroadsheetIntro();
  } else {
    hud.setIntroActive(false);
  }
  triggerAutosave();
}

// Raycasting & Pointer Interactions
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let hoveredHexKey: string | null = null;
let dragStartHexKey: string | null = null;
let followHexes: string[] = [];
let currentPlan: TrackPlanResult | null = null;
let reshapeGrabHexKey: string | null = null;
let currentReshape: TrackReshapePlan | null = null;
let selectClickHexKey: string | null = null;
let selectClickTrainId: string | null = null;
let selectClickShift = false;
let pointerClientX = 0;
let pointerClientY = 0;

function pickTrainAtPointer(clientX: number, clientY: number): string | null {
  ndc.x = (clientX / window.innerWidth) * 2 - 1;
  ndc.y = -(clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ndc, sceneMgr.cameraCtrl.camera);
  return (
    trainRenderer.pickTrainAt(raycaster) ??
    trainRenderer.pickTrainNearScreen(clientX, clientY, sceneMgr.cameraCtrl.camera, 28)
  );
}

function pickHexAt(clientX: number, clientY: number): string | null {
  ndc.x = (clientX / window.innerWidth) * 2 - 1;
  ndc.y = -(clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(ndc, sceneMgr.cameraCtrl.camera);
  const hits = raycaster.intersectObject(terrainRenderer.pickMesh, false);
  if (hits.length === 0 || hits[0].instanceId === undefined) return null;
  return terrainRenderer.instanceToHexKey[hits[0].instanceId] ?? null;
}

function cancelTrackDrag(): void {
  dragStartHexKey = null;
  followHexes = [];
  currentPlan = null;
  reshapeGrabHexKey = null;
  currentReshape = null;
  selectClickHexKey = null;
  selectClickTrainId = null;
  railRenderer.setTrackPreview(state, null, false);
  hud.updateTrackTooltip(false, 0, 0, null, false);
  hud.updateReshapeTooltip(false, 0, 0, null, false);
  hud.updateUnusedRailHint(false, 0, 0);
}

function handleAddStopToLine(bldId: string): void {
  if (!hud.addingStopToLineId) return;
  const line = state.lines[hud.addingStopToLineId];
  if (!line) return;

  const prevLinesJson = JSON.stringify(state.lines);
  const res = addStopToExistingLine(state, line.id, bldId);
  if (!res.ok || !res.stopBuilding) {
    if (res.reason) hud.pushToast(res.reason);
    return;
  }

  undoStack.push({
    kind: 'lines_change',
    label: `Add stop ${res.stopBuilding.name} to ${line.name}`,
    prevLinesJson,
  });
  // When defining a line from a specific train, align open/auto filters with what that train's wagons can haul
  if (hud.definingLineForTrainId) {
    const defTrain = state.trains[hud.definingLineForTrainId];
    const addedStop = line.stops[line.stops.length - 1];
    if (defTrain && addedStop && defTrain.wagons.length > 0) {
      const allowed = new Set<CargoType>();
      for (const w of defTrain.wagons) {
        for (const c of WAGON_SPECS[w.type].allowedCargo) allowed.add(c);
      }
      if (addedStop.cargoFilter !== 'any' && !allowed.has(addedStop.cargoFilter)) {
        addedStop.cargoFilter = 'any';
      }
    }
  }
  sound.playRailClack();
  hud.pushToast(`Added ${res.stopBuilding.name} (${res.action} ${res.cargoFilter}) to ${line.name}`);
  hud.renderDrawer();
  hud.renderLineDefineBanner();
}

canvas.addEventListener('pointermove', (e) => {
  pointerClientX = e.clientX;
  pointerClientY = e.clientY;
  hoveredHexKey = pickHexAt(e.clientX, e.clientY);
  const tile = hoveredHexKey ? state.tiles[hoveredHexKey] : null;

  if (hud.activeTool === 'track' && dragStartHexKey && hoveredHexKey) {
    let warning: string | undefined;
    if (hud.trackDrawMode === 'follow') {
      const step = stepFollowMouseTrack(state, followHexes, hoveredHexKey, hud.preferGentleGrades);
      followHexes = step.hexes;
      currentPlan = step.plan;
      warning = step.warning;
    } else {
      currentPlan = planTrackPath(state, dragStartHexKey, hoveredHexKey, hud.preferGentleGrades);
    }
    const afford = currentPlan
      ? canAffordCost(state, currentPlan.totalCost)
      : { ok: true, reason: undefined };
    railRenderer.setTrackPreview(state, currentPlan, afford.ok, hoveredHexKey);
    hud.updateTrackTooltip(true, pointerClientX, pointerClientY, currentPlan, afford.ok, afford.reason, warning);
    terrainRenderer.setHoveredHex(
      tile,
      currentPlan && currentPlan.valid && afford.ok && !warning ? 'valid' : 'invalid'
    );
    return;
  }

  if (hud.activeTool === 'select' && reshapeGrabHexKey && hoveredHexKey) {
    if (hoveredHexKey !== reshapeGrabHexKey) {
      currentReshape = planTrackReshape(state, reshapeGrabHexKey, hoveredHexKey, hud.preferGentleGrades);
      const posSpend = {
        cash: Math.max(0, currentReshape.deltaCost.cash),
        iron: Math.max(0, currentReshape.deltaCost.iron),
        timber: Math.max(0, currentReshape.deltaCost.timber),
      };
      const afford = canAffordCost(state, posSpend);
      railRenderer.setReshapePreview(state, currentReshape, afford.ok);
      hud.updateUnusedRailHint(false, 0, 0);
      hud.updateReshapeTooltip(true, pointerClientX, pointerClientY, currentReshape, afford.ok, afford.reason);
      terrainRenderer.setHoveredHex(tile, currentReshape.valid && afford.ok ? 'valid' : 'invalid');
    } else {
      currentReshape = null;
      railRenderer.setTrackPreview(state, null, false);
      hud.updateReshapeTooltip(false, 0, 0, null, false);
      terrainRenderer.setHoveredHex(tile, 'default');
    }
    return;
  }

  if (hud.activeTool === 'build' && tile) {
    if (tile.buildingId) {
      // Hovering existing building in Build mode: highlight gold to indicate click will inspect/manipulate it
      terrainRenderer.setHoveredHex(tile, 'default');
      hud.updateBuildTooltip(false, 0, 0, null);
    } else {
      const check = canPlaceBuilding(state, hud.activeBuildType, tile.key);
      terrainRenderer.setHoveredHex(tile, check.ok ? 'valid' : 'invalid');
      hud.updateBuildTooltip(true, pointerClientX, pointerClientY, tile.key);
    }
  } else {
    terrainRenderer.setHoveredHex(tile, 'default');
    hud.updateBuildTooltip(false, 0, 0, null);
    const hoveredTrainId =
      hud.activeTool === 'select' && !hud.addingStopToLineId && !dragStartHexKey && !reshapeGrabHexKey
        ? pickTrainAtPointer(e.clientX, e.clientY)
        : null;
    canvas.style.cursor = hoveredTrainId ? 'pointer' : '';
    if (hud.activeTool === 'select' && !hoveredTrainId && !hud.addingStopToLineId && isReshapableRailHex(hoveredHexKey)) {
      hud.updateUnusedRailHint(true, pointerClientX, pointerClientY);
    } else {
      hud.updateUnusedRailHint(false, 0, 0);
    }
  }
});

canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  if (e.button !== 0) return;

  const hitHex = pickHexAt(e.clientX, e.clientY);
  const hitTrainId = hud.activeTool === 'select' && !hud.addingStopToLineId ? pickTrainAtPointer(e.clientX, e.clientY) : null;
  if (!hitHex) {
    if (hitTrainId) {
      selectClickTrainId = hitTrainId;
      selectClickHexKey = null;
      selectClickShift = e.shiftKey;
    }
    return;
  }

  if (hud.activeTool === 'track') {
    dragStartHexKey = hitHex;
    followHexes = [hitHex];
    currentPlan = null;
    return;
  }

  if (hud.activeTool === 'steel') {
    doUpgradeSteel(hitHex);
    return;
  }

  if (hud.activeTool === 'demolish') {
    doDemolishHex(hitHex);
    return;
  }

  if (hud.activeTool === 'build') {
    const tile = state.tiles[hitHex];
    if (tile?.buildingId) {
      hud.setTool('select');
      hud.selectHex(hitHex);
      return;
    }
    const attempted = hud.activeBuildType;
    const check = canPlaceBuilding(state, attempted, hitHex);
    if (check.ok) {
      doPlaceBuilding(attempted, hitHex, e.shiftKey);
      return;
    }
    if (check.reason) {
      hud.pushToast(check.reason);
    }
    // Clicked a hex where build is blocked: switch to Select & surface actionable unblock steps
    hud.selectHexWithBlockedBuild(hitHex, attempted);
    focusHexInSafeArea(hitHex, false);
    return;
  }

  // Select tool: defer selection to pointerup so left-drag pan or unused-rail reshape works seamlessly
  if (hud.addingStopToLineId && state.tiles[hitHex]?.buildingId) {
    handleAddStopToLine(state.tiles[hitHex].buildingId!);
    return;
  }

  if (!hud.addingStopToLineId && !hitTrainId && isReshapableRailHex(hitHex)) {
    reshapeGrabHexKey = hitHex;
    currentReshape = null;
  }
  selectClickHexKey = hitHex;
  selectClickTrainId = hitTrainId;
  selectClickShift = e.shiftKey;
});

window.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;

  if (hud.activeTool === 'track' && dragStartHexKey) {
    if (currentPlan && currentPlan.valid) {
      const addedSegs = currentPlan.segmentsToAdd
        .filter((s) => !s.alreadyExists)
        .map((s) => ({
          hexKey: s.hexKey,
          portA: s.portA,
          portB: s.portB,
          elevA: s.elevA,
          elevB: s.elevB,
        }));
      const replacedSegs = currentPlan.segmentsToRemove?.map((r) => ({ hexKey: r.hexKey, rail: { ...r.rail } }));
      const costSnapshot = { ...currentPlan.totalCost };
      const lastHex =
        hud.trackDrawMode === 'follow' && followHexes.length > 0
          ? followHexes[followHexes.length - 1]
          : hoveredHexKey ?? dragStartHexKey;
      const res = commitTrackPlan(state, currentPlan);
      if (res.ok) {
        if (addedSegs.length > 0 || (replacedSegs && replacedSegs.length > 0)) {
          undoStack.push({
            kind: 'lay_track',
            label: `Lay ${addedSegs.length} track hex${addedSegs.length === 1 ? '' : 'es'}`,
            segments: addedSegs,
            replacedSegments: replacedSegs,
            cost: costSnapshot,
          });
        }
        sound.playRailClack();
        sim.invalidateSignals();
        railRenderer.forceRebuild(state);
        terrainRenderer.refreshCityZones(state);

        // If the newly laid end hex sits beside an unserved Mine/Camp/Pump/Town, select it for 1-click Stop placement
        const endTile = state.tiles[lastHex];
        if (endTile && !endTile.buildingId && endTile.rails.length === 1 && endTile.rails[0].kind === 'flat') {
          const adjUnserved = getAdjacentBuildings(state, lastHex).some(
            (b) =>
              (b.type === 'coal_mine' ||
                b.type === 'iron_mine' ||
                b.type === 'lumber_camp' ||
                b.type === 'water_pump' ||
                b.type === 'storage_yard' ||
                b.type === 'smelter' ||
                b.type === 'town') &&
              !getAdjacentBuildings(state, b.hexKey).some((sb) => sb.type === 'train_stop')
          );
          if (adjUnserved) {
            hud.selectHex(lastHex);
          }
        }
        triggerAutosave();
      } else if (res.reason) {
        hud.pushToast(res.reason);
      }
    }
    cancelTrackDrag();
    return;
  }

  if (hud.activeTool === 'select' && reshapeGrabHexKey && currentReshape) {
    if (currentReshape.valid && currentReshape.newPlan) {
      const reshapeSnapshot = currentReshape;
      const newPlan = currentReshape.newPlan;
      const res = commitTrackReshape(state, reshapeSnapshot);
      if (res.ok) {
        const newSegs = newPlan.segmentsToAdd
          .filter((s) => !s.alreadyExists)
          .map((s) => ({
            hexKey: s.hexKey,
            portA: s.portA,
            portB: s.portB,
            elevA: s.elevA,
            elevB: s.elevB,
          }));
        undoStack.push({
          kind: 'reshape_track',
          label: 'Reshape Track',
          oldSegments: reshapeSnapshot.oldSegments,
          newSegments: newSegs,
          deltaCost: { ...reshapeSnapshot.deltaCost },
        });
        sound.playRailClack();
        sim.invalidateSignals();
        railRenderer.forceRebuild(state);
        terrainRenderer.refreshCityZones(state);
        hud.selectHex(reshapeSnapshot.targetHexKey);
        triggerAutosave();
      } else if (res.reason) {
        hud.pushToast(res.reason);
      }
    } else if (!currentReshape.valid && currentReshape.reason) {
      hud.pushToast(currentReshape.reason);
    }
    cancelTrackDrag();
    return;
  }

  // Regular click in Select mode (if not panning)
  if (hud.activeTool === 'select' && (selectClickTrainId || selectClickHexKey) && !sceneMgr.cameraCtrl.didLeftPanDrag) {
    if (selectClickTrainId && state.trains[selectClickTrainId]) {
      hud.selectTrain(selectClickTrainId);
    } else if (selectClickHexKey) {
      const hitHex = selectClickHexKey;
      const tile = state.tiles[hitHex];
      const trainAtHex = Object.values(state.trains).find(
        (t) => !t.parkedInYard && (t.lastHexKey === hitHex || t.trail.some((tr) => tr.hexKey === hitHex))
      );
      if (trainAtHex && (!tile?.buildingId || selectClickShift)) {
        hud.selectTrain(trainAtHex.id);
      } else {
        hud.selectHex(hitHex);
      }
    }
  }
  cancelTrackDrag();
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    performUndo();
    return;
  }
  if (e.key === '1') hud.setTool('select');
  else if (e.key === '2') hud.setTool('track');
  else if (e.key === '3' && state.unlocked.steelRails) hud.setTool('steel');
  else if (e.key === '4') hud.setTool('demolish');
  else if (e.key === '5') hud.setTool('build');
  else if (e.key.toLowerCase() === 'g' && hud.activeTool === 'track') {
    hud.preferGentleGrades = !hud.preferGentleGrades;
    hud.renderDock();
  } else if (e.key.toLowerCase() === 'm' && hud.activeTool === 'track') {
    cancelTrackDrag();
    hud.trackDrawMode = hud.trackDrawMode === 'auto' ? 'follow' : 'auto';
    hud.renderDock();
  } else if (e.key.toLowerCase() === 'l') hud.toggleDrawer('lines');
  else if (e.key.toLowerCase() === 't' || e.key.toLowerCase() === 'w') hud.toggleDrawer('fleet');
  else if (e.key.toLowerCase() === 'b') hud.toggleDrawer('bank');
  else if (e.key.toLowerCase() === 'c') {
    if (hud.activeCityTownId) {
      sceneMgr.cameraCtrl.exitCityView();
      hud.setCityView(null);
    } else {
      const selBld =
        hud.selectedHexKey && state.tiles[hud.selectedHexKey]?.buildingId
          ? state.buildings[state.tiles[hud.selectedHexKey].buildingId!]
          : null;
      const town =
        selBld?.type === 'town' ? selBld : Object.values(state.buildings).find((b) => b.type === 'town');
      if (town && state.tiles[town.hexKey]) {
        const t = state.tiles[town.hexKey];
        const w = hexToWorld(t.q, t.r);
        hud.setCityView(town.id);
        hud.selectHex(town.hexKey);
        sceneMgr.cameraCtrl.enterCityView(t.key, w.x, elevationToY(t.elevation), w.z, hud.getSafeViewportInsets());
      }
    }
  } else if (e.key === ' ') {
    e.preventDefault();
    state.speedMultiplier = state.speedMultiplier === 0 ? 1 : 0;
  } else if (e.key === 'Escape') {
    if (rolloutShowcase.isActive()) {
      if (openingIntroRunning) {
        finishStandaloneUnveiling();
      } else {
        rolloutShowcase.stop();
        sceneMgr.cameraCtrl.endShowcase();
        hud.showRolloutBanner(null);
      }
      return;
    }
    if (sceneMgr.cameraCtrl.isInCityView() || hud.activeCityTownId) {
      sceneMgr.cameraCtrl.exitCityView();
      hud.setCityView(null);
      return;
    }
    cancelTrackDrag();
    hud.addingStopToLineId = null;
    hud.definingLineForTrainId = null;
    hud.renderLineDefineBanner();
    hud.setTool('select');
  }
});

window.addEventListener('resize', () => sceneMgr.resize());
window.addEventListener('beforeunload', () => {
  saveCameraBookmark();
  saveGame(state);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) triggerAutosave();
});

const savedCam = restoredSave ? loadCameraBookmark() : null;
if (savedCam) {
  sceneMgr.cameraCtrl.desiredTarget.set(savedCam.x, savedCam.y, savedCam.z);
  sceneMgr.cameraCtrl.target.set(savedCam.x, savedCam.y, savedCam.z);
  sceneMgr.cameraCtrl.desiredZoomT = savedCam.zoomT;
  sceneMgr.cameraCtrl.zoomT = savedCam.zoomT;
  sceneMgr.cameraCtrl.desiredYaw = savedCam.yaw;
  sceneMgr.cameraCtrl.yaw = savedCam.yaw;
} else {
  sceneMgr.cameraCtrl.focusOn(0, 0.45, 0, true, hud.getSafeViewportInsets());
}
if (restoredSave) {
  hud.markSaved();
  const elapsedSec = state.lastSavedAtMs > 0 ? Math.max(0, (Date.now() - state.lastSavedAtMs) / 1000) : 0;
  if (elapsedSec >= 10) {
    const summary = runOfflineCatchUp(state, elapsedSec);
    sim.invalidateSignals();
    railRenderer.forceRebuild(state);
    terrainRenderer.refreshResources(state);
    hud.renderAll(sceneMgr.cameraCtrl.zoomT, sound.muted);
    if (elapsedSec >= 30) {
      hud.showOfflineSummary(summary);
    }
  } else {
    hud.pushToast('Resumed your saved railway!');
  }
} else if (!state.introCompleted) {
  hud.setIntroActive(true);
  hud.showBroadsheetIntro();
}

// Main Loop
let lastTime = performance.now();
let hudRefreshAccum = 0;
let autosaveAccum = 0;
let lastCashEarned = state.stats.totalCashEarned;
let lastSeenSimEventId = state.events[state.events.length - 1]?.id ?? 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  // Step Simulation (freeze train traffic during Engine Hall unveiling showcase)
  if (!rolloutShowcase.isActive()) {
    sim.step(state, dt);
  }

  // React to dynamic village spawns & guide chapter completions
  for (const ev of state.events) {
    if (ev.id <= lastSeenSimEventId) continue;
    lastSeenSimEventId = ev.id;
    if (ev.type === 'village') {
      terrainRenderer.refreshResources(state);
      hud.renderHint();
      triggerAutosave();
    } else if (ev.type === 'milestone') {
      sound.playCashChime();
      hud.renderDrawer();
    }
  }
  const completedSteps = claimCompletedStepRewards(state);
  if (completedSteps.length > 0) {
    for (const sr of completedSteps) {
      sound.playCashChime();
      hud.pushToast(`Guide Grant: ${sr.label} (+$${sr.rewardCash})`);
    }
    hud.renderHint();
    hud.renderInspector();
    hud.renderDrawer();
    triggerAutosave();
  }
  const completedChapters = claimCompletedChapterRewards(state);
  if (completedChapters.length > 0) {
    for (const ch of completedChapters) {
      sound.playCashChime();
      hud.pushToast(`Chapter complete: ${ch.title} (+$${ch.rewardCash})!`);
    }
    hud.renderHint();
    triggerAutosave();
  }

  // Trigger audio chime on cash delivery
  if (state.stats.totalCashEarned > lastCashEarned) {
    lastCashEarned = state.stats.totalCashEarned;
    sound.playCashChime();
  }

  // Periodic autosave every 10 seconds
  autosaveAccum += dt;
  if (autosaveAccum >= 10) {
    autosaveAccum = 0;
    triggerAutosave();
  }

  // Camera follow train if enabled
  if (sceneMgr.cameraCtrl.followTrainId) {
    const fTrain = state.trains[sceneMgr.cameraCtrl.followTrainId];
    if (fTrain) {
      const cars = getTrainCarTransforms(state, fTrain);
      if (cars[0]) {
        sceneMgr.cameraCtrl.desiredTarget.set(cars[0].x, cars[0].y, cars[0].z);
      }
    } else {
      sceneMgr.cameraCtrl.followTrainId = null;
    }
  }

  // Construction Hall Rollout Showcase update
  const rolloutRes = rolloutShowcase.update(dt);
  if (rolloutRes) {
    if (rolloutRes.settled && !unveilingDetailsRevealed) {
      unveilingDetailsRevealed = true;
      hud.revealRolloutBannerDetails();
    }
    if (rolloutRes.finished) {
      finishStandaloneUnveiling();
    } else if (!sceneMgr.cameraCtrl.isShowcaseActive()) {
      finishStandaloneUnveiling();
    } else {
      sceneMgr.cameraCtrl.updateShowcaseTarget(
        rolloutRes.targetX,
        rolloutRes.targetY,
        rolloutRes.targetZ,
        rolloutRes.cameraYaw
      );
    }
  }

  sceneMgr.cameraCtrl.update(dt);
  if (hud.activeCityTownId && !sceneMgr.cameraCtrl.isInCityView()) {
    hud.setCityView(null);
  }
  sceneMgr.updateEnvironment();

  const morphT = sceneMgr.cameraCtrl.morphT;
  const timeSec = now * 0.001;
  const showLinesOverlay = hud.activeDrawer === 'lines' || Boolean(hud.addingStopToLineId);

  terrainRenderer.update(morphT, timeSec);
  railRenderer.rebuildIfNeeded(state);
  const sigState = sim.getSignalState(state);
  railRenderer.updateSignalLights(state, sigState.index, sigState.occupancy);
  railRenderer.update(morphT, showLinesOverlay);
  buildingRenderer.sync(state, morphT, dt);
  const exhausts = trainRenderer.sync(state, morphT, timeSec, rolloutRes?.active && !rolloutRes.isStandalone ? rolloutRes : null);
  peopleRenderer.update(state, dt, morphT, timeSec);
  if (rolloutRes?.extraSteamSource) {
    exhausts.push(rolloutRes.extraSteamSource);
  }
  steamParticles.update(dt, morphT, exhausts, rolloutShowcase.isActive() ? 1 : state.speedMultiplier);

  // Sound chug
  let topSpeed = 0;
  let topEffort = 0;
  for (const ex of exhausts) {
    if (ex.speed > topSpeed) topSpeed = ex.speed;
    if (ex.effort > topEffort) topEffort = ex.effort;
  }
  sound.tickChug(dt, topSpeed, topEffort, sceneMgr.cameraCtrl.zoomT, state.speedMultiplier);

  // World labels
  labels.update(state, sceneMgr.cameraCtrl.camera, morphT, dt, {
    highlightStops: showLinesOverlay,
    pickingStop: Boolean(hud.addingStopToLineId),
    hideAll: rolloutShowcase.isActive() || sceneMgr.cameraCtrl.zoomT < 0.09,
    conductorTarget: hud.getConductorMapTarget(),
  });

  // Live HUD refresh at ~8 Hz
  hudRefreshAccum += dt;
  if (hudRefreshAccum >= 0.12) {
    hudRefreshAccum = 0;
    hud.tickLiveStats(sceneMgr.cameraCtrl.zoomT, sound.muted);
  }

  sceneMgr.render();
}

requestAnimationFrame(frame);
