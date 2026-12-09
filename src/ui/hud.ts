import { ViewportInsets } from '../render/camera';
import {
  UnblockAdvice,
  UnblockShortcut,
  findBestWorkshopPlot,
  getBuildingPlacementAdvice,
  getCostUnblockAdvice,
  getTrainBuildAdvice,
} from '../sim/advisor';
import {
  evaluateConsistPerformance,
} from '../sim/consistEval';
import {
  BANK_INTEREST_INTERVAL,
  BANK_INTEREST_RATE,
  DIRECT_SUPPLY_PRICES,
  DOUBLE_TRACK_UPGRADE_COST,
  DirectSupplyCargo,
  EMERGENCY_SUPPLY_AMOUNT,
  EMERGENCY_SUPPLY_COST,
  MARKET_CATALOG,
  TRAIN_LIVERIES,
  TRAIN_LIVERY_COST,
  TRAIN_POLISH_COST,
  addStopToExistingLine,
  addWagonToTrain,
  buildTrainAtDepot,
  buyAndBuildTrainWithCash,
  buyAndManufactureLocomotiveToYardWithCash,
  buyAndManufactureWagonToYardWithCash,
  buyDirectSupplyCargo,
  buyMarketGoods,
  buyMissingResourcesWithCash,
  canBuildTrain,
  canPlaceBuilding,
  checkChapter1ReserveForOptionalSpend,
  computeTrainComposeCost,
  coupleWagonFromYard,
  createTrainLine,
  decommissionTrain,
  deleteTrainLine,
  diagnoseWorkshopProduction,
  dispatchTrainFromYard,
  ensurePermanentEngineWorks,
  findAdjacentTrackForStop,
  findBestNewStationHexBeside,
  getAdjacentBuildings,
  getBuildingUpgradeCost,
  getCashImportQuote,
  getHighestTownLevel,
  getHubStopBuilding,
  getLineWagonRecommendation,
  getLoanCreditLimit,
  getRecommendedStopRoute,
  getStationCargoProfile,
  getStationParallelTracks,
  getStationParallelUpgradeCost,
  getSurplusStockSalePreview,
  getTownNextTierRequirements,
  getTownTierInfo,
  getTrainDecommissionRefund,
  getTrainLocoUpgradeQuote,
  getTrainRepairCost,
  getTrainTelemetry,
  getTrainUpgradeCost,
  getWagonTelemetry,
  getYardCapacity,
  grantChapter1CharterRescue,
  isAdjacentToWater,
  isBankMarketUnlocked,
  isWagonUnlocked,
  manufactureLocomotiveToYard,
  manufactureWagonToYard,
  moveLineStop,
  optimizeLineStopOrder,
  parkTrainInYard,
  polishTrain,
  removeWagonFromTrain,
  renameTrain,
  repayBankLoan,
  repairTrain,
  replaceTrainWagon,
  scrapYardWagon,
  sellDirectSupplyCargo,
  sellSurplusStockForCash,
  sendTrainToYard,
  setTrainLivery,
  takeBankLoan,
  transferWagonBetweenTrains,
  unclogTrafficNetwork,
  uncoupleWagonToYard,
  upgradeBuilding,
  upgradeStationParallelTracks,
  upgradeTrackToDoubleTrack,
  upgradeTrain,
  upgradeTrainLocomotive,
} from '../sim/economy';
import { renderBuildingIcon, renderDockIcon } from './dockIcons';
import { renderConsistStripSvg, renderLocoSvg, renderWagonSvg } from './trainVisualSvg';
import { ConductorCue, ConductorMood, evaluateConductorCue } from '../sim/conductor';
import { GuideStep, evaluateGuide } from '../sim/guide';
import {
  HISTORICAL_ERAS,
  evaluateEraProgress,
  getBestUnlockedLoco,
  getGameDate,
  getLocoEraIndex,
  getUnlockedLocos,
  isLocoUnlockedByHistory,
} from '../sim/history';
import { hexNeighbors } from '../sim/hex';
import { hasSavedGame } from '../sim/persistence';
import { OfflineCatchUpSummary } from '../sim/simulation';
import {
  TrackPlanResult,
  TrackReshapePlan,
  canAffordCost,
  findNearbyTrackSnap,
  getNetworkStock,
  getRailworksConnectedHexes,
  isTrackHexInUse,
  planAutoConnectToHex,
} from '../sim/trackBuilder';
import {
  EMERGENCY_REFUEL_COST,
  diagnoseLineCargoFlow,
  diagnoseLineConnectivity,
  emergencyRefuelTrain,
  emergencyTowTrain,
  findTrainPath,
  fixLineCargoFlow,
  getEmergencyTowFee,
} from '../sim/trains';
import {
  BUILDING_SPECS,
  Building,
  BuildingType,
  CargoType,
  GameState,
  LOCO_SPECS,
  LocoType,
  RAIL_COSTS,
  ResourceCost,
  STEEL_UPGRADE_COST,
  TrainState,
  WAGON_SPECS,
  WagonType,
} from '../sim/types';
import { UndoAction } from '../sim/undo';
import { STARTER_WORKSHOP_HEX } from '../sim/worldGen';

export type ToolMode = 'select' | 'track' | 'steel' | 'demolish' | 'build';
export type DrawerMode = 'none' | 'lines' | 'fleet' | 'workshop' | 'bank';

export interface HudCallbacks {
  onZoomChange: (zoomT: number) => void;
  onToggleMute: () => boolean;
  onSave: () => void;
  onLoad: () => void;
  onNewGame: () => void;
  onUndo: () => void;
  canUndo: () => boolean;
  getUndoLabel: () => string | null;
  onRecordUndo: (action: UndoAction) => void;
  onFollowTrain: (trainId: string | null) => void;
  onCloseUpTrain: (trainId: string) => void;
  onTrainLaunched: (trainId: string) => void;
  onStartIntroUnveiling: () => void;
  onTriggerEraUnveiling: () => void;
  onFocusLine: (lineId: string) => void;
  onFocusHex: (hexKey: string, closeZoom?: boolean) => void;
  onFrameHexes: (hexKeys: string[]) => void;
  onEnterCityView: (townId: string) => void;
  onExitCityView: () => void;
  onBuildFirstStation: (townHexKey: string) => void;
  onPlaceBuilding: (type: BuildingType, hexKey: string) => void;
  onDemolishHex: (hexKey: string) => void;
  onUpgradeSteel: (hexKey: string) => void;
  onBuyEmergencyMaterials: () => void;
  onPreviewTrackPlan: (plan: TrackPlanResult | null) => void;
  onCommitTrackPlan: (plan: TrackPlanResult, focusHexAfter?: string) => void;
  onToolChanged: () => void;
  onPlaySound: (kind: 'build' | 'whistle' | 'cash') => void;
}

const BUILD_PALETTE: BuildingType[] = [
  'coal_mine',
  'iron_mine',
  'lumber_camp',
  'cattle_ranch',
  'water_pump',
  'train_stop',
  'signal_box',
  'storage_yard',
  'coaling_tower',
  'water_tower',
  'depot',
  'ski_resort',
];

export class GameHud {
  private root: HTMLElement;
  private state: GameState;
  private cb: HudCallbacks;

  public activeTool: ToolMode = 'select';
  public activeBuildType: BuildingType = 'train_stop';
  public preferGentleGrades = true;
  public trackDrawMode: 'auto' | 'follow' = 'auto';
  public activeDrawer: DrawerMode = 'none';
  public selectedHexKey: string | null = null;
  public selectedTrainId: string | null = null;
  public blockedBuildType: BuildingType | null = null;
  public addingStopToLineId: string | null = null;
  public definingLineForTrainId: string | null = null;
  public activeCityTownId: string | null = null;
  private showHint = true;
  private showMapPointer = true;
  private dismissedAlertId: string | null = null;
  private introFlowActive = false;
  private shortcutRegistry = new Map<string, UnblockShortcut>();
  private lastSelectedTrainStalled: boolean | null = null;
  private dragStopInfo: { lineId: string; fromIndex: number } | null = null;
  private advancedLineIds = new Set<string>();
  private workshopTab: 'stock' | 'quick' | 'overhaul' = 'stock';
  private composerTrainId: string | null = null;
  private overhaulTrainId: string | null = null;
  private workshopWagonTarget: string | 'stall' | null = null;
  private selectedStopLoco: LocoType | null = null;
  private upgradeTargetLoco: LocoType | null = null;
  private storyStageChapter = 0;
  private celebratingChapterIndex: number | null = null;
  private lastDrawerLiveSig = '';
  private lastLineDefineBannerSig = '';
  private isPointerDownInDrawer = false;
  private lastDrawerScrollMs = 0;
  private armedDuplicateKey: string | null = null;
  private armedDuplicateUntil = 0;
  private hqSelection:
    | { kind: 'train'; trainId: string }
    | { kind: 'wagon'; trainId: string; wagonIndex: number }
    | { kind: 'spare'; spareIndex: number }
    | null = null;
  private hqOrderWagonType: WagonType = 'hopper';
  private hqOrderLocoType: LocoType = 'penydarren_1804';
  private hqDragPayload:
    | { source: 'train'; trainId: string; wagonIndex: number }
    | { source: 'spare'; spareIndex: number }
    | null = null;

  // Train composer state
  private composeDepotId = '';
  private composeLoco: LocoType = 'penydarren_1804';
  private composeWagons: WagonType[] = ['hopper', 'flatbed'];
  private composeLineId = '';

  // Persistent DOM sections
  private topBarEl: HTMLElement;
  private cityViewEl: HTMLElement;
  private hintEl: HTMLElement;
  private dockEl: HTMLElement;
  private drawerEl: HTMLElement;
  private inspectorEl: HTMLElement;
  private tooltipEl: HTMLElement;
  private rolloutBannerEl: HTMLElement;
  private lineDefineBannerEl: HTMLElement;
  private modalOverlayEl: HTMLElement;
  private toastStackEl: HTMLElement;

  private lastSeenEventId = 0;

  constructor(root: HTMLElement, state: GameState, cb: HudCallbacks) {
    this.root = root;
    this.state = state;
    this.cb = cb;
    this.composeDepotId = state.railworksId;
    this.composeLineId = Object.keys(state.lines)[0] ?? '';
    const initGuide = evaluateGuide(state);
    this.storyStageChapter = initGuide.allComplete ? initGuide.chapters.length : initGuide.activeChapterIndex;

    this.topBarEl = document.createElement('div');
    this.topBarEl.className = 'top-bar';

    this.cityViewEl = document.createElement('div');
    this.cityViewEl.className = 'city-banner panel hud-interactive';
    this.cityViewEl.style.display = 'none';

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'hint-banner panel hud-interactive';

    this.dockEl = document.createElement('div');
    this.dockEl.className = 'bottom-dock';

    this.drawerEl = document.createElement('div');
    this.drawerEl.className = 'side-drawer panel hud-interactive';
    this.drawerEl.style.display = 'none';
    this.drawerEl.addEventListener('pointerdown', () => {
      this.isPointerDownInDrawer = true;
    });
    window.addEventListener('pointerup', () => {
      this.isPointerDownInDrawer = false;
    });
    window.addEventListener('pointercancel', () => {
      this.isPointerDownInDrawer = false;
    });
    this.drawerEl.addEventListener(
      'scroll',
      () => {
        this.lastDrawerScrollMs = Date.now();
      },
      true
    );

    this.inspectorEl = document.createElement('div');
    this.inspectorEl.className = 'inspector panel hud-interactive';
    this.inspectorEl.style.display = 'none';

    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'drag-tooltip panel';
    this.tooltipEl.style.display = 'none';

    this.rolloutBannerEl = document.createElement('div');
    this.rolloutBannerEl.className = 'rollout-banner panel hud-interactive';
    this.rolloutBannerEl.style.display = 'none';

    this.lineDefineBannerEl = document.createElement('div');
    this.lineDefineBannerEl.className = 'line-define-banner panel hud-interactive';
    this.lineDefineBannerEl.style.display = 'none';

    this.modalOverlayEl = document.createElement('div');
    this.modalOverlayEl.className = 'broadsheet-overlay hud-interactive';
    this.modalOverlayEl.style.display = 'none';

    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'toast-stack';

    this.root.append(
      this.topBarEl,
      this.cityViewEl,
      this.hintEl,
      this.drawerEl,
      this.inspectorEl,
      this.dockEl,
      this.rolloutBannerEl,
      this.lineDefineBannerEl,
      this.modalOverlayEl,
      this.tooltipEl,
      this.toastStackEl
    );

    this.renderAll(0.24, false);
  }

  public setIntroActive(active: boolean): void {
    this.introFlowActive = active;
    if (active) {
      this.activeDrawer = 'none';
      this.dockEl.style.display = 'none';
      this.renderDrawer();
    } else {
      this.dockEl.style.display = 'flex';
      this.showHint = true;
    }
    this.renderHint();
    this.renderDock();
  }

  public showBroadsheetIntro(): void {
    let step: 1 | 2 | 3 = 1;
    const renderStep = () => {
      this.modalOverlayEl.style.display = 'flex';
      let headline = '';
      let body = '';
      let btnLabel = '';
      if (step === 1) {
        headline = 'Have You Heard of the New Wonder?';
        body = `<p>From the Merthyr Tydfil ironworks comes astonishing word: Mr. <strong>Richard Trevithick</strong> has set a high-pressure steam engine upon wheels of iron!</p>
                <p>Wait not upon draft horses — it is whispered that this smoking iron monster hauled <em>ten tons of bar iron and seventy good citizens</em> nine miles down the valley tramroad today.</p>`;
        btnLabel = 'Tell Me More of This Wonder →';
      } else if (step === 2) {
        headline = 'Do You Wish to See It With Your Own Eyes?';
        body = `<p>Gentlemen and ironmasters alike gather outside the Construction Hall doors. Within stands the <strong>1804 Pen-y-darren Engine</strong> — roaring horizontal firebox, towering chimney, meshing spur gears, and a great spoked cast-iron flywheel!</p>
                <p>The engine stokers have raised steam pressure. Shall we open the oak doors and roll it into the daylight?</p>`;
        btnLabel = 'Yes — Show Me the Engine! →';
      } else {
        headline = 'Will You Take Part in This New World?';
        body = `<p>Every era of rail — from <em>21 February 1804</em> through Stephenson’s <em>Locomotion No. 1</em> and the canary-yellow <em>Rocket</em> — waits upon the industry you build around <strong>Millbrook</strong>.</p>
                <p>Accept your charter as Railway Superintendent, witness the Grand Unveiling of the Pen-y-darren, and lay the first iron rails!</p>`;
        btnLabel = 'I Shall — Witness the Grand Unveiling!';
      }

      this.modalOverlayEl.innerHTML = `
        <div class="broadsheet-card panel">
          <div class="broadsheet-masthead">The Cambrian &amp; Railway Chronicle</div>
          <div class="broadsheet-dateline">MERTHYR TYDFIL &amp; MILLBROOK · TUESDAY, 21 FEBRUARY 1804 · VOL. I · SIXPENCE</div>
          <div class="broadsheet-step-tag">Edition Dispatch ${step} of 3</div>
          <h2 class="broadsheet-headline">${headline}</h2>
          <div class="broadsheet-body">${body}</div>
          <div style="display:flex;justify-content:center;gap:10px;margin-top:14px;">
            <button class="btn btn-primary" id="btn-broadsheet-next" style="font-size:14px;padding:8px 18px;">${btnLabel}</button>
          </div>
        </div>
      `;

      this.modalOverlayEl.querySelector('#btn-broadsheet-next')!.addEventListener('click', () => {
        this.cb.onPlaySound('build');
        if (step < 3) {
          step = (step + 1) as 1 | 2 | 3;
          renderStep();
        } else {
          this.modalOverlayEl.style.display = 'none';
          this.modalOverlayEl.innerHTML = '';
          this.state.introCompleted = true;
          this.cb.onStartIntroUnveiling();
        }
      });
    };
    renderStep();
  }

  public showOfflineSummary(summary: OfflineCatchUpSummary): void {
    const mins = Math.floor(summary.elapsedSeconds / 60);
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    const durLabel = hrs > 0 ? `${hrs}h ${remMins}m` : `${Math.max(1, remMins)}m`;

    const stockLines = Object.entries(summary.stockChanges)
      .filter(([, v]) => (v ?? 0) !== 0)
      .map(([k, v]) => `<span><strong>+${v}</strong> ${k}</span>`)
      .join(' · ');

    this.modalOverlayEl.style.display = 'flex';
    this.modalOverlayEl.innerHTML = `
      <div class="broadsheet-card ledger-card panel">
        <div class="broadsheet-masthead" style="font-size:22px;">Stationmaster’s Ledger</div>
        <div class="broadsheet-dateline">WHILE YOU WERE AWAY (${durLabel}${summary.cappedAtMax ? ' · Capped at 8h max' : ''})</div>
        <div class="card" style="margin-top:10px;">
          <div class="row"><span>Revenue Earned</span><strong>+$${summary.cashEarned}</strong></div>
          <div class="row"><span>Freight Delivered</span><strong>${summary.cargoDelivered} units</strong></div>
          ${stockLines ? `<div class="muted" style="margin-top:4px;">Stockpiles: ${stockLines}</div>` : ''}
        </div>
        ${
          summary.fullBuildings.length > 0
            ? `<div class="card">
                 <div style="font-weight:700;color:var(--accent-gold);">⏸ Storage Full (Paused cleanly without penalty)</div>
                 <div class="muted">${summary.fullBuildings.join(', ')}</div>
               </div>`
            : ''
        }
        ${
          summary.waitingTrains.length > 0
            ? `<div class="card">
                 <div style="font-weight:700;color:var(--accent-gold);">⏸ Trains Waiting With Cargo</div>
                 <div class="muted">${summary.waitingTrains.join(', ')}</div>
               </div>`
            : ''
        }
        <div style="text-align:center;margin-top:12px;">
          <button class="btn btn-primary" id="btn-ledger-close" style="padding:7px 20px;">Return to Railway Dispatch</button>
        </div>
      </div>
    `;
    this.modalOverlayEl.querySelector('#btn-ledger-close')!.addEventListener('click', () => {
      this.modalOverlayEl.style.display = 'none';
      this.modalOverlayEl.innerHTML = '';
    });
  }

  public showRolloutBanner(
    target: TrainState | { title: string; dateLabel: string; locoType: LocoType; blurb: string; isOpeningIntro?: boolean } | null,
    onFollowCloseUp?: () => void,
    onDismiss?: () => void,
    onCommissionLoco?: (locoType: LocoType) => void,
    onUpgradeExisting?: (locoType: LocoType) => void,
    deferDetailsUntilSettled = false
  ): void {
    if (!target) {
      this.rolloutBannerEl.style.display = 'none';
      this.rolloutBannerEl.innerHTML = '';
      return;
    }
    const locoType = target.locoType;
    const spec = LOCO_SPECS[locoType];
    const isRealTrain = 'wagons' in target;
    const title = isRealTrain ? `Engine Works Rollout · ${spec.label}` : target.title;
    const dateBadge = isRealTrain ? `${spec.year}` : target.dateLabel;
    const blurb = isRealTrain ? spec.historicalBlurb : target.blurb;
    const bonusNote =
      !isRealTrain && !target.isOpeningIntro
        ? locoType === 'rocket_1829'
          ? ' · ★ Unlocks Victorian Passenger Coaches!'
          : locoType === 'tank_040'
            ? ' · ★ Unlocks Signal Boxes & Cattle Cars!'
            : locoType === 'american_440'
              ? ' · ★ Unlocks Tunnels & Alpine Ski Express!'
              : locoType === 'freight_280'
                ? ' · ★ Unlocks High-Speed Bessemer Steel Rails!'
                : spec.hasTender
                  ? ' · ★ Tender-Equipped Engine'
                  : ''
        : '';
    const subline = isRealTrain
      ? `<strong>${target.name}</strong> · Max Speed ${spec.baseMaxSpeed.toFixed(2)} u/s · Tractive Power ${spec.tractivePower} · ${target.wagons.length} wagons`
      : `<strong>${spec.label}</strong> · Speed ${spec.baseMaxSpeed.toFixed(2)} u/s · Power ${spec.tractivePower}${bonusNote}`;
    const matchingEra = !isRealTrain ? HISTORICAL_ERAS.find((e) => e.unveilsLoco === locoType) : undefined;
    const hasOlderTrainToUpgrade =
      !isRealTrain &&
      !target.isOpeningIntro &&
      Object.values(this.state.trains).some((t) => getLocoEraIndex(t.locoType) < getLocoEraIndex(locoType));

    const headerBarHtml = `
      <div class="row" style="align-items:center;gap:10px;">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1;">
          <strong style="color:var(--accent-gold);font-size:14px;">🏛 ${title}</strong>
          <span class="muted">${dateBadge}</span>
        </div>
        ${
          deferDetailsUntilSettled
            ? `<button class="btn" id="btn-rollout-skip-early" style="padding:3px 9px;font-size:11px;">Skip (Esc)</button>`
            : ''
        }
      </div>
    `;

    const detailsBodyHtml = `
      <div id="rollout-details-body" style="display:${deferDetailsUntilSettled ? 'none' : 'block'};margin-top:6px;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
          ${
            !isRealTrain
              ? `<div style="padding:4px 6px;border-radius:6px;border:1px solid var(--border-brass);background:rgba(20,16,12,0.45);flex-shrink:0;">
                   ${renderLocoSvg(locoType, undefined, false)}
                 </div>`
              : ''
          }
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;margin-bottom:3px;">${blurb}</div>
            <div class="muted" style="font-size:11px;">${subline}</div>
            ${
              matchingEra && !isRealTrain && !target.isOpeningIntro
                ? `<div style="font-size:10px;color:var(--accent-gold);margin-top:2px;">🔬 ${matchingEra.scienceUnlock} · 📈 ${matchingEra.economyUnlock}</div>`
                : ''
            }
            ${
              !isRealTrain && !target.isOpeningIntro
                ? `<div style="font-size:10px;color:var(--accent-green);margin-top:2px;">✓ Unveiling Charter Grant received (+$120 · +10 Ore · +10 Wood · +8 Coal)</div>`
                : ''
            }
          </div>
        </div>
        <div class="row" style="gap:6px;flex-wrap:wrap;">
          ${
            isRealTrain
              ? `<button class="btn btn-primary" id="btn-rollout-closeup" style="flex:1;">👁 Railfan Close-Up Follow</button>
                 <button class="btn" id="btn-rollout-dismiss">Resume View (Esc)</button>`
              : target.isOpeningIntro
                ? `<button class="btn btn-primary" id="btn-rollout-dismiss" style="flex:1;">Begin Chartered Railway →</button>`
                : `<button class="btn btn-primary" id="btn-rollout-commission" style="flex:1 1 42%;">🚂 Open ${spec.label} in Trains HQ</button>
                   ${
                     hasOlderTrainToUpgrade
                       ? `<button class="btn" id="btn-rollout-upgrade" style="flex:1 1 32%;">🔄 Trade-In Upgrade Existing</button>`
                       : ''
                   }
                   <button class="btn" id="btn-rollout-dismiss">Admire &amp; Continue →</button>`
          }
        </div>
      </div>
    `;

    this.rolloutBannerEl.style.display = 'block';
    this.rolloutBannerEl.innerHTML = headerBarHtml + detailsBodyHtml;
    this.rolloutBannerEl.querySelector('#btn-rollout-skip-early')?.addEventListener('click', () => {
      onDismiss?.();
    });
    this.rolloutBannerEl.querySelector('#btn-rollout-closeup')?.addEventListener('click', () => {
      onFollowCloseUp?.();
    });
    this.rolloutBannerEl.querySelector('#btn-rollout-commission')?.addEventListener('click', () => {
      onCommissionLoco?.(locoType);
    });
    this.rolloutBannerEl.querySelector('#btn-rollout-upgrade')?.addEventListener('click', () => {
      onUpgradeExisting?.(locoType);
    });
    this.rolloutBannerEl.querySelector('#btn-rollout-dismiss')?.addEventListener('click', () => {
      onDismiss?.();
    });
  }

  public revealRolloutBannerDetails(): void {
    const body = this.rolloutBannerEl.querySelector('#rollout-details-body') as HTMLElement | null;
    if (body && body.style.display === 'none') {
      body.style.display = 'block';
    }
    const earlySkip = this.rolloutBannerEl.querySelector('#btn-rollout-skip-early') as HTMLElement | null;
    if (earlySkip) {
      earlySkip.style.display = 'none';
    }
  }

  private isDuplicateArmed(key: string): boolean {
    return this.armedDuplicateKey === key && Date.now() < this.armedDuplicateUntil;
  }

  private armDuplicate(key: string): void {
    this.armedDuplicateKey = key;
    this.armedDuplicateUntil = Date.now() + 5000;
  }

  private clearArmedDuplicate(): void {
    this.armedDuplicateKey = null;
    this.armedDuplicateUntil = 0;
  }

  private switchLineTrainsWagons(lineId: string): void {
    const line = this.state.lines[lineId];
    if (!line) return;
    const flowDiag = diagnoseLineCargoFlow(this.state, line);
    const rec = getLineWagonRecommendation(this.state, line, flowDiag.blockedCargo);
    const targetCargos =
      flowDiag.issueKind === 'missing_wagon_type' && flowDiag.blockedCargo?.length
        ? flowDiag.blockedCargo
        : rec.requiredCargos;
    const assigned = Object.values(this.state.trains).filter((t) => t.lineId === lineId);
    if (assigned.length === 0) {
      this.pushToast(`Assign a train to ${line.name} first!`);
      return;
    }

    const changedNames: string[] = [];
    let lastError: string | undefined;
    for (const tr of assigned) {
      let trChanged = false;
      if (tr.wagons.length === 0) {
        for (let k = 0; k < 2; k++) {
          const r = addWagonToTrain(this.state, tr.id, rec.recommendedWagon);
          if (!r.ok) {
            lastError = r.reason;
            break;
          }
          trChanged = true;
        }
      } else {
        for (let i = 0; i < tr.wagons.length; i++) {
          const w = tr.wagons[i];
          const carriesTarget = WAGON_SPECS[w.type].allowedCargo.some((c) => targetCargos.includes(c));
          if (!carriesTarget) {
            const r = replaceTrainWagon(this.state, tr.id, i, rec.recommendedWagon);
            if (!r.ok) {
              lastError = r.reason;
              break;
            }
            trChanged = true;
          }
        }
      }
      if (trChanged) changedNames.push(tr.name);
    }

    if (changedNames.length > 0) {
      this.cb.onPlaySound('build');
      this.pushToast(
        `Switched wagons on ${changedNames.join(', ')} to ${WAGON_SPECS[rec.recommendedWagon].label}s!`
      );
      this.renderHint();
      this.renderDrawer();
      this.renderInspector();
      this.renderLineDefineBanner();
    } else if (lastError) {
      this.pushToast(lastError);
    } else {
      this.pushToast(`${line.name} trains already have matching ${WAGON_SPECS[rec.recommendedWagon].label}s.`);
    }
  }

  setState(state: GameState): void {
    this.state = state;
    this.composeDepotId = state.railworksId;
    this.composeLineId = Object.keys(state.lines)[0] ?? '';
    this.selectedHexKey = null;
    this.selectedTrainId = null;
    this.composerTrainId = null;
    this.overhaulTrainId = null;
    this.selectedStopLoco = null;
    this.upgradeTargetLoco = null;
    const initGuide = evaluateGuide(state);
    this.storyStageChapter = initGuide.allComplete ? initGuide.chapters.length : initGuide.activeChapterIndex;
    this.celebratingChapterIndex = null;
    this.addingStopToLineId = null;
    this.definingLineForTrainId = null;
    this.activeCityTownId = null;
    this.lastSeenEventId = 0;
    this.renderAll(0.20, false);
  }

  selectComposeLoco(loco: LocoType): void {
    this.composeLoco = loco;
    this.selectedStopLoco = loco;
  }

  public openWorkshopForLoco(locoType: LocoType): void {
    this.composeLoco = locoType;
    this.hqOrderLocoType = locoType;
    this.selectedStopLoco = locoType;
    const townCount = Object.values(this.state.buildings).filter((b) => b.type === 'town').length;
    if ((locoType === 'rocket_1829' || locoType === 'pacific_462' || locoType === 'american_440') && townCount >= 2) {
      this.composeWagons = ['coach', 'coach'];
    } else {
      this.composeWagons = ['hopper', 'hopper'];
    }
    this.activeDrawer = 'fleet';
    this.renderHint();
    this.renderDrawer();
    this.renderDock();
    this.renderInspector();
  }

  public openUpgradeForLoco(locoType: LocoType): void {
    const targetEra = getLocoEraIndex(locoType);
    const oldestUpgradeable = Object.values(this.state.trains)
      .filter((t) => getLocoEraIndex(t.locoType) < targetEra)
      .sort((a, b) => getLocoEraIndex(a.locoType) - getLocoEraIndex(b.locoType))[0];
    if (oldestUpgradeable) {
      this.overhaulTrainId = oldestUpgradeable.id;
      this.composerTrainId = oldestUpgradeable.id;
      this.hqSelection = { kind: 'train', trainId: oldestUpgradeable.id };
    }
    this.hqOrderLocoType = locoType;
    this.upgradeTargetLoco = locoType;
    this.activeDrawer = 'fleet';
    this.renderHint();
    this.renderDrawer();
    this.renderDock();
    this.renderInspector();
  }

  setCityView(townId: string | null): void {
    this.activeCityTownId = townId;
    this.renderCityView();
    (this.topBarEl.querySelector('#btn-city-view') as HTMLElement | null)?.classList.toggle('active', Boolean(townId));
  }

  getSafeViewportInsets(): ViewportInsets {
    const isVis = (el: HTMLElement): boolean => el.style.display !== 'none';
    let left = 12;
    let right = 12;
    let top = 66;
    let bottom = 76;

    const topR = this.topBarEl.getBoundingClientRect();
    if (topR.height > 0) top = Math.max(top, topR.bottom + 8);
    if (isVis(this.cityViewEl)) {
      const cr = this.cityViewEl.getBoundingClientRect();
      if (cr.height > 0) top = Math.max(top, cr.bottom + 8);
    }
    const dockR = this.dockEl.getBoundingClientRect();
    if (dockR.height > 0) bottom = Math.max(bottom, window.innerHeight - dockR.top + 8);

    if (isVis(this.hintEl)) {
      const hr = this.hintEl.getBoundingClientRect();
      if (hr.width > 0) left = Math.max(left, hr.right + 12);
    }
    if (isVis(this.drawerEl)) {
      const dr = this.drawerEl.getBoundingClientRect();
      if (dr.width > 0) left = Math.max(left, dr.right + 12);
    }
    if (isVis(this.inspectorEl)) {
      const ir = this.inspectorEl.getBoundingClientRect();
      if (ir.width > 0) right = Math.max(right, window.innerWidth - ir.left + 12);
    }
    return { left, right, top, bottom };
  }

  pushToast(msg: string): void {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    this.toastStackEl.appendChild(t);
    setTimeout(() => {
      t.remove();
    }, 3600);
  }

  setTool(tool: ToolMode, buildType?: BuildingType): void {
    const toolChanged = tool !== this.activeTool;
    const buildChanged = Boolean(buildType && buildType !== this.activeBuildType);
    this.activeTool = tool;
    if (buildType) this.activeBuildType = buildType;
    if (tool !== 'select') {
      this.addingStopToLineId = null;
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
    }
    if (toolChanged || buildChanged) {
      this.tooltipEl.style.display = 'none';
    }
    this.renderDock();
    if (toolChanged) {
      this.cb.onToolChanged();
    }
  }

  toggleDrawer(mode: DrawerMode): void {
    const normalized: DrawerMode = mode === 'workshop' ? 'fleet' : mode;
    this.activeDrawer = this.activeDrawer === normalized ? 'none' : normalized;
    if (this.activeDrawer === 'lines') {
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
    } else if (this.activeDrawer !== 'none') {
      this.definingLineForTrainId = null;
      this.addingStopToLineId = null;
      this.renderLineDefineBanner();
    } else if (!this.definingLineForTrainId) {
      this.addingStopToLineId = null;
    }
    this.renderHint();
    this.renderDrawer();
    this.renderDock();
  }

  selectTrain(trainId: string): void {
    this.selectedTrainId = trainId;
    this.selectedHexKey = null;
    this.blockedBuildType = null;
    const tr = this.state.trains[trainId];
    this.lastSelectedTrainStalled = tr ? tr.status === 'stalled_coal' || tr.status === 'stalled_water' : null;
    this.renderInspector();
  }

  selectHex(hexKey: string | null): void {
    this.selectedHexKey = hexKey;
    this.selectedTrainId = null;
    this.blockedBuildType = null;
    this.lastSelectedTrainStalled = null;
    this.renderInspector();
  }

  selectHexWithBlockedBuild(hexKey: string, buildingType: BuildingType): void {
    this.selectedHexKey = hexKey;
    this.selectedTrainId = null;
    this.blockedBuildType = buildingType;
    this.activeTool = 'select';
    this.renderDock();
    this.renderInspector();
    this.cb.onToolChanged();
  }

  updateTrackTooltip(
    visible: boolean,
    clientX: number,
    clientY: number,
    plan: TrackPlanResult | null,
    affordable: boolean,
    affordReason?: string,
    warning?: string
  ): void {
    if (!visible || (!plan && !warning)) {
      this.tooltipEl.style.display = 'none';
      return;
    }
    this.tooltipEl.style.display = 'block';
    this.tooltipEl.style.left = `${Math.min(window.innerWidth - 230, clientX + 16)}px`;
    this.tooltipEl.style.top = `${Math.max(10, clientY - 12)}px`;

    if (!plan) {
      this.tooltipEl.innerHTML = `<div style="color:var(--accent-gold, #f59e0b);font-weight:700;">Cannot Step Here</div><div class="muted">${warning}</div>`;
      return;
    }

    if (!plan.valid) {
      this.tooltipEl.innerHTML = `<div style="color:var(--accent-red);font-weight:700;">Cannot Lay Track</div><div class="muted">${plan.reason ?? 'Invalid route'}</div>`;
      return;
    }

    const parts: string[] = [];
    if (plan.counts.flat) parts.push(`${plan.counts.flat} Flat`);
    if (plan.counts.ramp) parts.push(`${plan.counts.ramp} Ramp`);
    if (plan.counts.bridge) parts.push(`${plan.counts.bridge} Bridge`);
    if (plan.counts.tunnel) parts.push(`${plan.counts.tunnel} Tunnel`);

    const statusLine = affordable
      ? `<span style="color:var(--accent-green);font-weight:700;">Release to Build Track</span>`
      : `<span style="color:var(--accent-red);font-weight:700;">${affordReason ?? 'Insufficient resources'}</span>`;
    const warnLine = warning
      ? `<div style="color:var(--accent-gold, #f59e0b);font-weight:600;margin-top:3px;">${warning}</div>`
      : '';

    this.tooltipEl.innerHTML = `
      <div>${statusLine}</div>
      <div style="margin:3px 0;font-weight:600;">Cost: $${plan.totalCost.cash} · ${plan.totalCost.iron} Fe · ${plan.totalCost.timber} Timber</div>
      <div class="muted">${parts.join(', ') || 'Existing rail'} · Max Grade: ${plan.maxGradePercent}%</div>
      ${warnLine}
    `;
  }

  updateBuildTooltip(visible: boolean, clientX: number, clientY: number, hexKey: string | null): void {
    if (!visible || !hexKey || this.activeTool !== 'build') {
      if (this.activeTool !== 'track') this.tooltipEl.style.display = 'none';
      return;
    }
    const check = canPlaceBuilding(this.state, this.activeBuildType, hexKey);
    const spec = BUILDING_SPECS[this.activeBuildType];
    this.tooltipEl.style.display = 'block';
    this.tooltipEl.style.left = `${Math.min(window.innerWidth - 240, clientX + 16)}px`;
    this.tooltipEl.style.top = `${Math.max(10, clientY - 12)}px`;
    if (check.ok) {
      this.tooltipEl.innerHTML = `<div style="color:var(--accent-green);font-weight:700;">✓ Build ${spec.label}</div>
         <div class="muted">Cost: $${spec.cost.cash} · ${spec.cost.iron} Fe · ${spec.cost.timber} Timber</div>`;
    } else {
      const advice = getBuildingPlacementAdvice(this.state, this.activeBuildType, hexKey);
      const firstSc = advice?.shortcuts[0];
      this.tooltipEl.innerHTML = `<div style="color:var(--accent-red);font-weight:700;">✗ ${spec.label}</div>
         <div class="muted">${advice?.reason ?? check.reason ?? 'Cannot place here'}</div>
         ${firstSc ? `<div style="color:var(--accent-gold);font-size:10px;margin-top:3px;">Click hex to unblock: ${firstSc.label}</div>` : ''}`;
    }
  }

  updateReshapeTooltip(
    visible: boolean,
    clientX: number,
    clientY: number,
    reshape: TrackReshapePlan | null,
    affordable: boolean,
    affordReason?: string
  ): void {
    if (!visible || !reshape) {
      this.tooltipEl.style.display = 'none';
      return;
    }
    this.tooltipEl.style.display = 'block';
    this.tooltipEl.style.left = `${Math.min(window.innerWidth - 240, clientX + 16)}px`;
    this.tooltipEl.style.top = `${Math.max(10, clientY - 12)}px`;

    if (!reshape.valid) {
      this.tooltipEl.innerHTML = `<div style="color:var(--accent-red);font-weight:700;">Cannot Reshape Track</div><div class="muted">${reshape.reason ?? 'Invalid curve'}</div>`;
      return;
    }

    const dc = reshape.deltaCost;
    const fmt = (n: number, unit: string) => (n > 0 ? `+${n}${unit}` : n < 0 ? `${n}${unit}` : `0${unit}`);
    const netText = `Net: ${fmt(dc.cash, '$')} · ${fmt(dc.iron, 'Fe')} · ${fmt(dc.timber, 'T')}`;
    const statusLine = affordable
      ? `<span style="color:var(--accent-green);font-weight:700;">Release to Reshape Track</span>`
      : `<span style="color:var(--accent-red);font-weight:700;">${affordReason ?? 'Insufficient resources'}</span>`;

    this.tooltipEl.innerHTML = `
      <div>${statusLine}</div>
      <div style="margin:3px 0;font-weight:600;">${netText}</div>
      <div class="muted">Amber = old track · Green = new shape</div>
    `;
  }

  updateUnusedRailHint(visible: boolean, clientX: number, clientY: number): void {
    if (!visible) {
      if (this.activeTool === 'select') this.tooltipEl.style.display = 'none';
      return;
    }
    this.tooltipEl.style.display = 'block';
    this.tooltipEl.style.left = `${Math.min(window.innerWidth - 240, clientX + 16)}px`;
    this.tooltipEl.style.top = `${Math.max(10, clientY - 12)}px`;
    this.tooltipEl.innerHTML = `
      <div style="color:var(--accent-gold);font-weight:700;">Unused Rail</div>
      <div class="muted">Drag to bend/reshape · Click to inspect or add Stop</div>
    `;
  }

  renderAll(zoomT: number, muted: boolean): void {
    this.renderTopBar(zoomT, muted);
    this.renderCityView();
    this.renderHint();
    this.renderDock();
    this.renderDrawer();
    this.renderInspector();
    this.renderLineDefineBanner();
  }

  tickLiveStats(zoomT: number, muted: boolean): void {
    this.renderTopBar(zoomT, muted);
    this.renderHint();
    if (this.definingLineForTrainId) {
      this.renderLineDefineBanner();
    }
    if (
      (this.activeDrawer === 'bank' ||
        this.activeDrawer === 'fleet' ||
        this.activeDrawer === 'workshop' ||
        this.activeDrawer === 'lines') &&
      !this.dragStopInfo &&
      !this.hqDragPayload &&
      !this.isPointerDownInDrawer &&
      Date.now() - this.lastDrawerScrollMs > 450
    ) {
      const activeEl = document.activeElement;
      const editingInsideDrawer = Boolean(
        activeEl &&
          this.drawerEl.contains(activeEl) &&
          (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT')
      );
      if (!editingInsideDrawer) {
        const st = getNetworkStock(this.state);
        const wagonSig =
          this.activeDrawer === 'lines'
            ? Object.values(this.state.trains)
                .map((t) => `${t.id}:${t.wagons.map((w) => `${w.cargo ?? ''}${Math.floor(w.amount)}`).join(',')}`)
                .join(';')
            : '';
        const fleetSig =
          this.activeDrawer === 'fleet' || this.activeDrawer === 'workshop'
            ? `${this.composerTrainId ?? ''}:${this.hqSelection ? JSON.stringify(this.hqSelection) : ''}:${(this.state.yardWagons ?? []).join(',')}:${Object.values(
                this.state.trains
              )
                .map(
                  (t) =>
                    `${t.id}:${t.parkedInYard ? 1 : 0}:${t.returningToYardId ?? ''}:${t.status}:${t.wagons.map((w) => `${w.type}${w.cargo ?? ''}${Math.floor(w.amount)}`).join('|')}:${t.lineId ?? ''}`
                )
                .join(',')}`
            : '';
        const cashBucket = this.activeDrawer === 'fleet' ? Math.floor(this.state.cash / 25) : Math.floor(this.state.cash);
        const matBucket =
          this.activeDrawer === 'fleet'
            ? `${Math.floor(st.iron / 10)}:${Math.floor(st.timber / 10)}:${Math.floor(st.coal / 10)}`
            : `${Math.floor(st.iron)}:${Math.floor(st.timber)}:${Math.floor(st.coal)}`;
        const sig = `${this.activeDrawer}:${fleetSig}:${cashBucket}:${matBucket}:${Object.keys(this.state.trains).length}:${this.state.currentEraIndex ?? 0}:${wagonSig}`;
        if (sig !== this.lastDrawerLiveSig) {
          this.lastDrawerLiveSig = sig;
          this.renderDrawer();
        }
      }
    }
    for (const ev of this.state.events) {
      if (ev.id <= this.lastSeenEventId) continue;
      this.lastSeenEventId = ev.id;
      if (ev.type === 'stall' || ev.type === 'milestone') {
        this.pushToast(ev.text);
      } else if (ev.type === 'village') {
        this.pushToast(`🏘 ${ev.text}`);
      }
    }
    if (this.inspectorEl.style.display !== 'none') {
      const coalEl = this.inspectorEl.querySelector('[data-live="train-coal"]') as HTMLElement | null;
      const waterEl = this.inspectorEl.querySelector('[data-live="train-water"]') as HTMLElement | null;
      const statusEl = this.inspectorEl.querySelector('[data-live="train-status"]') as HTMLElement | null;
      if (this.selectedTrainId && this.state.trains[this.selectedTrainId]) {
        const t = this.state.trains[this.selectedTrainId];
        const stalledNow = t.status === 'stalled_coal' || t.status === 'stalled_water';
        if (this.lastSelectedTrainStalled !== stalledNow) {
          this.lastSelectedTrainStalled = stalledNow;
          this.renderInspector();
        } else {
          if (coalEl) coalEl.style.width = `${Math.round((t.coal / t.maxCoal) * 100)}%`;
          if (waterEl) waterEl.style.width = `${Math.round((t.water / t.maxWater) * 100)}%`;
          if (statusEl) statusEl.textContent = this.formatTrainStatus(t.status, t.speed, t.returningToYardId);
        }
      }
    }
  }

  private formatTrainStatus(status: string, speed: number, returningToYardId?: string | null): string {
    if (status === 'parked') return 'Parked in Train Yard';
    if (returningToYardId && status === 'no_route') return 'Returning to Yard — No Track';
    if (returningToYardId) return `🏠 Returning to Yard (${speed.toFixed(1)} u/s)`;
    if (status === 'no_route') return 'No Track Route (check Lines)';
    if (status === 'waiting_signal') return 'Holding at Signal';
    if (status === 'stalled_coal') return 'STALLED: Out of Coal';
    if (status === 'stalled_water') return 'STALLED: Out of Water';
    return `${status.replace('_', ' ')} (${speed.toFixed(1)} u/s)`;
  }

  public markSaved(): void {
    const el = this.topBarEl.querySelector('#hud-autosave') as HTMLElement | null;
    if (el) {
      el.textContent = 'Saved';
      el.style.color = 'var(--accent-green)';
    }
  }

  private renderTopBar(zoomT: number, muted: boolean): void {
    const stock = getNetworkStock(this.state);
    const iron = Math.floor(stock.iron);
    const timber = Math.floor(stock.timber);
    const coal = Math.floor(stock.coal);
    const zoomLabel =
      zoomT < 0.12
        ? 'Railfan Close-Up'
        : zoomT > 0.6
          ? '2D Atlas'
          : zoomT > 0.42
            ? 'Morphing'
            : '3D Diorama';
    const dateInfo = getGameDate(this.state);
    const eraSnap = evaluateEraProgress(this.state);
    const eraPct = eraSnap.nextEra ? Math.min(100, Math.round(eraSnap.progress * 100)) : 100;
    const metCount = eraSnap.checks.filter((c) => c.met).length;
    const goalChecklist = eraSnap.checks
      .map((c) => `${c.met ? '✓' : '○'} ${c.label} (${Math.floor(c.current)}/${c.target})`)
      .join(' · ');
    const nextLocoSpec = eraSnap.nextEra ? LOCO_SPECS[eraSnap.nextEra.unveilsLoco] : null;
    const dateTitle = eraSnap.nextEra
      ? `${dateInfo.eraTitle} → Next: ${eraSnap.nextEra.dateLabel} (${nextLocoSpec?.label ?? eraSnap.nextEra.title}) — 🔬 ${eraSnap.nextEra.scienceUnlock} | 📈 ${eraSnap.nextEra.economyUnlock} — ${goalChecklist}`
      : `${dateInfo.eraTitle} · Golden Age of Steam`;

    if (!this.topBarEl.dataset.init) {
      this.topBarEl.dataset.init = '1';
      this.topBarEl.innerHTML = `
        <div class="panel stock-strip hud-interactive" id="hud-stock-strip" title="Coin, Ore, Wood & Coal — Click to open Bank & Exchange (B)" style="cursor:pointer;">
          <div class="stock-item"><span class="stock-label">Coin</span><span class="stock-val val-cash" id="hud-cash"></span></div>
          <div class="stock-item"><span class="stock-label">Ore</span><span class="stock-val" id="hud-iron"></span></div>
          <div class="stock-item"><span class="stock-label">Wood</span><span class="stock-val" id="hud-timber"></span></div>
          <div class="stock-item"><span class="stock-label">Coal</span><span class="stock-val" id="hud-coal"></span></div>
        </div>
        <div class="panel era-pill hud-interactive" id="hud-era-pill" title="${dateTitle}">
          <div class="era-pill-meta">
            <div class="era-pill-date" id="hud-date">📅 ${dateInfo.formatted}</div>
            <div class="muted" id="hud-era-sub" style="font-size:10px;white-space:nowrap;"></div>
          </div>
          <div class="era-pill-next" id="hud-era-next">
            <div id="hud-era-loco-svg" style="line-height:0;"></div>
            <div>
              <div style="font-size:10px;font-weight:700;" id="hud-era-next-lbl"></div>
              <div class="progress-bar" style="width:84px;"><div class="progress-fill" id="ms-bar"></div></div>
            </div>
          </div>
          <button class="btn btn-primary" id="btn-grand-unveiling" style="display:none;padding:3px 8px;font-size:11px;"></button>
          <button class="btn btn-danger" id="btn-stalled-alert" style="display:none;padding:3px 8px;font-size:11px;"></button>
        </div>
        <div class="panel controls-strip hud-interactive">
          <button class="btn" data-spd="0" title="Pause">||</button>
          <button class="btn" data-spd="1">1x</button>
          <button class="btn" data-spd="2">2x</button>
          <button class="btn" data-spd="4">4x</button>
          <span style="width:1px;height:18px;background:var(--border-subtle);margin:0 2px;"></span>
          <span class="muted" id="hud-zoom-label" style="min-width:64px;text-align:center;"></span>
          <input type="range" class="zoom-slider" id="hud-zoom-slider" min="0" max="100" value="14" />
          <span style="width:1px;height:18px;background:var(--border-subtle);margin:0 2px;"></span>
          <button class="btn" id="btn-undo" title="Undo (Ctrl/Cmd+Z)">Undo</button>
          <button class="btn" id="btn-guide" title="Toggle Chief Conductor & Charter Guide">🎩 Conductor</button>
          <button class="btn" id="btn-city-view" title="Zoom into Town / City View (C)">🏘 City</button>
          <button class="btn" id="btn-mute"></button>
          <button class="btn" id="btn-save" title="Autosaves automatically every 10s and on actions">Save</button>
          <span class="muted" id="hud-autosave" style="font-size:10px;min-width:34px;">Auto</span>
          <button class="btn" id="btn-load">Load</button>
          <button class="btn" id="btn-new">New</button>
        </div>
      `;

      this.topBarEl.querySelectorAll('[data-spd]').forEach((el) => {
        el.addEventListener('click', () => {
          const spd = Number((el as HTMLElement).dataset.spd) as 0 | 1 | 2 | 4;
          this.state.speedMultiplier = spd;
          this.renderTopBar(zoomT, muted);
        });
      });

      const slider = this.topBarEl.querySelector('#hud-zoom-slider') as HTMLInputElement;
      slider.addEventListener('input', () => {
        this.cb.onZoomChange(Number(slider.value) / 100);
      });

      this.topBarEl.querySelector('#btn-undo')!.addEventListener('click', () => {
        this.cb.onUndo();
      });
      this.topBarEl.querySelector('#btn-guide')!.addEventListener('click', () => {
        this.showHint = !this.showHint;
        if (this.showHint && this.activeDrawer !== 'none') {
          this.activeDrawer = 'none';
          this.renderDrawer();
          this.renderDock();
        }
        this.renderHint();
      });
      this.topBarEl.querySelector('#btn-city-view')!.addEventListener('click', () => {
        if (this.activeCityTownId) {
          this.cb.onExitCityView();
          return;
        }
        const selectedBld =
          this.selectedHexKey && this.state.tiles[this.selectedHexKey]?.buildingId
            ? this.state.buildings[this.state.tiles[this.selectedHexKey].buildingId!]
            : null;
        const targetTown =
          selectedBld?.type === 'town'
            ? selectedBld
            : Object.values(this.state.buildings).find((b) => b.type === 'town');
        if (targetTown) {
          this.cb.onEnterCityView(targetTown.id);
        }
      });
      this.topBarEl.querySelector('#btn-mute')!.addEventListener('click', () => {
        const nowMuted = this.cb.onToggleMute();
        this.renderTopBar(zoomT, nowMuted);
      });
      this.topBarEl.querySelector('#btn-save')!.addEventListener('click', () => {
        this.cb.onSave();
        this.pushToast('Game saved to browser storage.');
      });
      this.topBarEl.querySelector('#btn-load')!.addEventListener('click', () => {
        this.cb.onLoad();
      });
      this.topBarEl.querySelector('#btn-new')!.addEventListener('click', () => {
        this.cb.onNewGame();
      });
      this.topBarEl.querySelector('#btn-grand-unveiling')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.cb.onTriggerEraUnveiling();
      });
      this.topBarEl.querySelector('#hud-stock-strip')?.addEventListener('click', () => {
        this.toggleDrawer('bank');
      });
      this.topBarEl.querySelector('#hud-era-pill')?.addEventListener('click', (ev) => {
        const target = ev.target as HTMLElement;
        if (target.closest('button')) return;
        this.toggleDrawer('fleet');
      });
      this.topBarEl.querySelector('#btn-stalled-alert')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const tid = (ev.currentTarget as HTMLElement).dataset.trainId;
        const tr = tid ? this.state.trains[tid] : undefined;
        if (tr) {
          this.selectTrain(tr.id);
          this.cb.onFocusHex(tr.lastHexKey, true);
        }
      });
    }

    (this.topBarEl.querySelector('#hud-cash') as HTMLElement).textContent = `$${Math.floor(this.state.cash)}`;
    (this.topBarEl.querySelector('#hud-iron') as HTMLElement).textContent = `${iron}`;
    (this.topBarEl.querySelector('#hud-timber') as HTMLElement).textContent = `${timber}`;
    (this.topBarEl.querySelector('#hud-coal') as HTMLElement).textContent = `${coal}`;
    const eraPill = this.topBarEl.querySelector('#hud-era-pill') as HTMLElement | null;
    if (eraPill) eraPill.title = dateTitle;
    const dateEl = this.topBarEl.querySelector('#hud-date') as HTMLElement | null;
    if (dateEl) dateEl.textContent = `📅 ${dateInfo.formatted}`;
    const eraSubEl = this.topBarEl.querySelector('#hud-era-sub') as HTMLElement | null;
    if (eraSubEl) eraSubEl.textContent = dateInfo.eraTitle;

    const eraNextEl = this.topBarEl.querySelector('#hud-era-next') as HTMLElement | null;
    const eraSvgEl = this.topBarEl.querySelector('#hud-era-loco-svg') as HTMLElement | null;
    const eraNextLbl = this.topBarEl.querySelector('#hud-era-next-lbl') as HTMLElement | null;
    const eraBar = this.topBarEl.querySelector('#ms-bar') as HTMLElement | null;
    if (eraNextEl) {
      if (eraSnap.nextEra && nextLocoSpec) {
        eraNextEl.style.display = 'flex';
        const svgKey = eraSnap.nextEra.unveilsLoco;
        if (eraSvgEl && eraSvgEl.dataset.loco !== svgKey) {
          eraSvgEl.dataset.loco = svgKey;
          eraSvgEl.innerHTML = renderLocoSvg(svgKey, undefined, true);
        }
        if (eraNextLbl) {
          eraNextLbl.textContent = `Next ${eraSnap.nextEra.dateLabel}: ${nextLocoSpec.label.split(' ')[0]} (${metCount}/${eraSnap.checks.length})`;
        }
        if (eraBar) eraBar.style.width = `${eraPct}%`;
      } else {
        eraNextEl.style.display = 'none';
      }
    }

    const unveilBtn = this.topBarEl.querySelector('#btn-grand-unveiling') as HTMLButtonElement | null;
    if (unveilBtn) {
      if (eraSnap.readyForUnveiling && eraSnap.nextEra) {
        unveilBtn.style.display = 'inline-block';
        unveilBtn.textContent = `🎺 Unveil ${eraSnap.nextEra.dateLabel}`;
        unveilBtn.title = `Unveil ${eraSnap.nextEra.title} (${LOCO_SPECS[eraSnap.nextEra.unveilsLoco].label})`;
      } else {
        unveilBtn.style.display = 'none';
      }
    }
    const stalledTrain = Object.values(this.state.trains).find(
      (tr) => tr.status === 'stalled_coal' || tr.status === 'stalled_water'
    );
    const stalledBtn = this.topBarEl.querySelector('#btn-stalled-alert') as HTMLButtonElement | null;
    if (stalledBtn) {
      if (stalledTrain) {
        stalledBtn.style.display = 'inline-block';
        stalledBtn.dataset.trainId = stalledTrain.id;
        stalledBtn.textContent =
          stalledTrain.status === 'stalled_coal'
            ? `⚠ NO COAL: ${stalledTrain.name} (Fix)`
            : `⚠ NO WATER: ${stalledTrain.name} (Fix)`;
        stalledBtn.title = 'Click to focus stalled train and refuel or tow it';
      } else {
        stalledBtn.style.display = 'none';
      }
    }

    this.topBarEl.querySelectorAll('[data-spd]').forEach((el) => {
      const spd = Number((el as HTMLElement).dataset.spd);
      el.classList.toggle('active', spd === this.state.speedMultiplier);
    });

    (this.topBarEl.querySelector('#hud-zoom-label') as HTMLElement).textContent = zoomLabel;
    const slider = this.topBarEl.querySelector('#hud-zoom-slider') as HTMLInputElement;
    if (document.activeElement !== slider) {
      slider.value = `${Math.round(zoomT * 100)}`;
    }
    const undoBtn = this.topBarEl.querySelector('#btn-undo') as HTMLButtonElement;
    const canUndo = this.cb.canUndo();
    const undoLabel = this.cb.getUndoLabel();
    undoBtn.disabled = !canUndo;
    undoBtn.title = undoLabel ? `Undo: ${undoLabel} (Ctrl/Cmd+Z)` : 'Nothing to undo (Ctrl/Cmd+Z)';
    (this.topBarEl.querySelector('#btn-guide') as HTMLElement).classList.toggle('active', this.showHint);
    (this.topBarEl.querySelector('#btn-city-view') as HTMLElement).classList.toggle('active', Boolean(this.activeCityTownId));
    const guideSnapTop = evaluateGuide(this.state);
    const activeGuideStep = !guideSnapTop.allComplete
      ? guideSnapTop.activeChapter.steps.find((s) => !s.done)
      : undefined;
    (this.topBarEl.querySelector('#btn-city-view') as HTMLElement).classList.toggle(
      'btn-guide-pulse',
      activeGuideStep?.highlightTool === 'city' && !this.activeCityTownId
    );
    (this.topBarEl.querySelector('#btn-mute') as HTMLElement).textContent = muted ? 'Audio: Off' : 'Audio: On';
    (this.topBarEl.querySelector('#btn-load') as HTMLButtonElement).disabled = !hasSavedGame();
  }

  private runGuideStepAction(step: GuideStep): void {
    if (step.actionKind === 'build_first_station') {
      const rwHex = step.focusHexKey ?? this.state.buildings[this.state.railworksId]?.hexKey ?? '0,0';
      this.activeDrawer = 'none';
      this.cb.onBuildFirstStation(rwHex);
      return;
    }
    if (step.actionKind === 'city_view' && step.focusHexKey) {
      const bldId = this.state.tiles[step.focusHexKey]?.buildingId;
      const bld = bldId ? this.state.buildings[bldId] : null;
      if (bld && bld.type === 'town') {
        this.cb.onEnterCityView(bld.id);
        this.selectHex(step.focusHexKey);
        return;
      }
    }
    if (step.actionKind === 'fleet_flatbed') {
      this.composeLoco = getBestUnlockedLoco(this.state);
      this.hqOrderLocoType = this.composeLoco;
      this.composeWagons = ['hopper', 'flatbed'];
      this.activeDrawer = 'fleet';
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (step.actionKind === 'fleet') {
      this.composeLoco = getBestUnlockedLoco(this.state);
      this.hqOrderLocoType = this.composeLoco;
      this.activeDrawer = 'fleet';
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (step.actionKind === 'lines') {
      this.activeDrawer = 'lines';
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (step.actionKind === 'train_select') {
      const tid = Object.keys(this.state.trains)[0];
      if (tid) {
        this.selectTrain(tid);
        this.cb.onFollowTrain(tid);
      }
      return;
    }
    if (step.actionKind === 'track') {
      this.activeDrawer = 'none';
      this.setTool('track');
      return;
    }
    if (step.actionKind === 'steel_rail') {
      this.activeDrawer = 'none';
      this.setTool(this.state.unlocked.steelRails ? 'steel' : 'select');
      return;
    }
    if (
      step.actionKind === 'build_stop' ||
      step.actionKind === 'build_coal_mine' ||
      step.actionKind === 'build_iron_mine' ||
      step.actionKind === 'build_lumber_camp' ||
      step.actionKind === 'build_signal_box' ||
      step.actionKind === 'build_cattle_ranch' ||
      step.actionKind === 'build_ski_resort'
    ) {
      const bt: BuildingType =
        step.actionKind === 'build_stop'
          ? 'train_stop'
          : step.actionKind === 'build_coal_mine'
            ? 'coal_mine'
            : step.actionKind === 'build_iron_mine'
              ? 'iron_mine'
              : step.actionKind === 'build_signal_box'
                ? 'signal_box'
                : step.actionKind === 'build_cattle_ranch'
                  ? 'cattle_ranch'
                  : step.actionKind === 'build_ski_resort'
                    ? 'ski_resort'
                    : 'lumber_camp';
      this.activeDrawer = 'none';
      const bSpec = BUILDING_SPECS[bt];
      if (bSpec.requiredEraIndex !== undefined && (this.state.currentEraIndex ?? 0) < bSpec.requiredEraIndex) {
        this.pushToast(`Unlocks in ${HISTORICAL_ERAS[bSpec.requiredEraIndex]?.year ?? 1845} — hold the Grand Unveiling first!`);
        return;
      }
      this.setTool('build', bt);
      return;
    }
    if (step.actionKind === 'trigger_unveiling') {
      this.cb.onTriggerEraUnveiling();
      return;
    }
    if (
      step.actionKind === 'build_smelter' ||
      step.actionKind === 'build_rolling_mill' ||
      step.actionKind === 'build_machine_works' ||
      step.actionKind === 'build_storage'
    ) {
      this.activeBuildType = 'storage_yard';
      this.setTool('select');
      if (step.focusHexKey) {
        this.selectHex(step.focusHexKey);
        this.cb.onFocusHex(step.focusHexKey, false);
      }
      return;
    }
    if (step.focusHexKey) {
      this.selectHex(step.focusHexKey);
      this.cb.onFocusHex(step.focusHexKey, false);
    }
  }

  private renderConductorPortraitSvg(mood: ConductorMood, compact = false): string {
    const lanternGlow =
      mood === 'urgent' ? '#e85a3c' : mood === 'celebrate' ? '#f6d25a' : mood === 'tip' ? '#f0a640' : '#f4cf70';
    const coatHex = mood === 'urgent' ? '#2c3747' : '#243040';
    const size = compact ? 30 : 48;
    return `
      <svg class="conductor-svg ${mood === 'urgent' ? 'conductor-wave' : ''}" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">
        <defs>
          <radialGradient id="lanternGlow-${mood}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${lanternGlow}" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="${lanternGlow}" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <circle cx="32" cy="32" r="30" fill="#ede0c2" stroke="#7d5320" stroke-width="2.2"/>
        <!-- Shoulders / Coat -->
        <path d="M12 60 C13 46, 20 42, 32 42 C44 42, 51 46, 52 60 Z" fill="${coatHex}"/>
        <path d="M27 42 L32 51 L37 42 Z" fill="#f7eed8"/>
        <!-- Brass Buttons -->
        <circle cx="29" cy="52" r="1.4" fill="#d4a644"/>
        <circle cx="35" cy="52" r="1.4" fill="#d4a644"/>
        <!-- Head & Sideburns -->
        <circle cx="32" cy="29" r="10.5" fill="#ebc6a2"/>
        <path d="M21.5 27 C20 31, 21 35, 24 36" fill="#6f6358"/>
        <path d="M42.5 27 C44 31, 43 35, 40 36" fill="#6f6358"/>
        <!-- Expressive Eyes & Spectacles -->
        <circle cx="28" cy="28" r="1.4" fill="#231b15"/>
        <circle cx="36" cy="28" r="1.4" fill="#231b15"/>
        <path d="M25 25 L30 25.5 M34 25.5 L39 25" stroke="#5a4431" stroke-width="1.3" stroke-linecap="round"/>
        <!-- Victorian Handlebar Mustache -->
        <path d="M22 33 C26 30, 30 32, 32 33 C34 32, 38 30, 42 33 C39 36, 35 35.5, 32 34.5 C29 35.5, 25 36, 22 33 Z" fill="#6f6358"/>
        <!-- Conductor Peaked Cap + Winged Brass Badge -->
        <path d="M20 22 L23 11 L41 11 L44 22 Z" fill="#1e2836"/>
        <rect x="20" y="20" width="24" height="3.2" rx="1.2" fill="#b4832c"/>
        <ellipse cx="32" cy="23.5" rx="13.5" ry="2.4" fill="#171d26"/>
        <circle cx="32" cy="16" r="2.6" fill="#e0b54c"/>
        <!-- Raised Signal Lantern / Pointing Hand -->
        <circle cx="51" cy="36" r="9" fill="url(#lanternGlow-${mood})"/>
        <rect x="47.5" y="31" width="7" height="9" rx="1.5" fill="#4f3b26" stroke="#c89a42" stroke-width="1"/>
        <rect x="49" y="33" width="4" height="5" rx="0.8" fill="${lanternGlow}"/>
        <circle cx="47" cy="43" r="3" fill="#ebc6a2"/>
      </svg>
    `;
  }

  private executeConductorCue(cue: ConductorCue): void {
    if (cue.actionKind === 'inspect_train' && cue.trainId) {
      this.selectTrain(cue.trainId);
      this.cb.onCloseUpTrain(cue.trainId);
      return;
    }
    if (cue.actionKind === 'open_lines') {
      this.activeDrawer = 'lines';
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      if (cue.focusHexKey) {
        this.cb.onFocusHex(cue.focusHexKey, false);
      }
      return;
    }
    if (cue.actionKind === 'fix_line_flow' && cue.lineId) {
      const line = this.state.lines[cue.lineId];
      const prevLinesJson = JSON.stringify(this.state.lines);
      const res = fixLineCargoFlow(this.state, cue.lineId);
      if (res.ok) {
        this.cb.onRecordUndo({
          kind: 'lines_change',
          label: `Auto-fix ${line?.name ?? 'line'} cargo flow`,
          prevLinesJson,
        });
        this.cb.onPlaySound('whistle');
        this.pushToast(res.changes[0] ?? 'Fixed line cargo filters & return route!');
        this.cb.onFocusLine(cue.lineId);
      }
      this.activeDrawer = 'lines';
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (cue.actionKind === 'sell_surplus_and_market') {
      const res = sellSurplusStockForCash(this.state, 15);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast(`Sold ${res.summary} (+$${res.revenue}) — now buy needed Iron/Ingots!`);
      }
      this.activeDrawer = 'bank';
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (cue.actionKind === 'open_market') {
      this.activeDrawer = 'bank';
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (cue.actionKind === 'grant_ch1_rescue' && cue.rescueCost) {
      const res = grantChapter1CharterRescue(this.state, cue.rescueCost);
      this.cb.onPlaySound('cash');
      this.pushToast(`Charter Rescue Grant delivered to Millbrook: ${res.granted}`);
      this.renderAll(0.28, false);
      return;
    }
    if (cue.actionKind === 'trigger_unveiling') {
      this.cb.onTriggerEraUnveiling();
      return;
    }
    if (cue.guideStep) {
      this.runGuideStepAction(cue.guideStep);
      return;
    }
    if (cue.actionKind === 'fleet') {
      this.composeLoco = getBestUnlockedLoco(this.state);
      this.workshopTab = 'quick';
      this.activeDrawer = Object.keys(this.state.trains).length > 0 ? 'fleet' : 'workshop';
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      return;
    }
    if (cue.focusHexKey) {
      this.selectHex(cue.focusHexKey);
      this.cb.onFocusHex(cue.focusHexKey, true);
    }
  }

  public triggerActiveConductorCue(): void {
    const cue = evaluateConductorCue(this.state);
    this.executeConductorCue(cue);
  }

  public getConductorMapTarget(): { hexKey?: string; trainId?: string; label: string; mood: ConductorMood } | null {
    if (this.introFlowActive || !this.showMapPointer) return null;
    const cue = evaluateConductorCue(this.state);
    if (this.celebratingChapterIndex !== null && !cue.isAlert) return null;
    if (!cue.focusHexKey && !cue.trainId) return null;
    const isUrgentActive = cue.isAlert && this.dismissedAlertId !== cue.id;
    if (!this.showHint && !isUrgentActive) return null;
    return {
      hexKey: cue.focusHexKey,
      trainId: cue.trainId,
      label: cue.mapPointerLabel,
      mood: cue.mood,
    };
  }

  public renderHint(): void {
    if (this.activeDrawer !== 'none' || this.introFlowActive) {
      this.hintEl.style.display = 'none';
      return;
    }
    this.hintEl.style.display = 'flex';

    const cue = evaluateConductorCue(this.state);
    const snap = cue.guideSnapshot;
    const stageKey = snap.allComplete ? snap.chapters.length : snap.activeChapterIndex;
    if (stageKey > this.storyStageChapter && this.celebratingChapterIndex === null) {
      this.celebratingChapterIndex = this.storyStageChapter;
    } else if (stageKey < this.storyStageChapter) {
      this.storyStageChapter = stageKey;
      this.celebratingChapterIndex = null;
    }

    const ch = snap.activeChapter;
    const firstTodoIdx = ch.steps.findIndex((s) => !s.done);
    const isMinimizedAlert = !this.showHint && cue.isAlert && this.dismissedAlertId !== cue.id;
    const mode = this.showHint ? 'full' : isMinimizedAlert ? 'alert' : 'pill';

    const guideKey = `${mode}:${this.showMapPointer ? 1 : 0}:${cue.id}:${snap.activeChapterIndex}:${this.celebratingChapterIndex ?? 'none'}:${snap.allComplete}:${ch.steps
      .map((s) => `${s.id}:${s.done ? 1 : 0}:${s.label}:${s.focusHexKey ?? ''}`)
      .join('|')}`;
    if (this.hintEl.dataset.guideKey === guideKey && this.hintEl.dataset.init) return;
    this.hintEl.dataset.init = '1';
    this.hintEl.dataset.guideKey = guideKey;

    if (mode === 'pill') {
      this.hintEl.classList.add('conductor-minimized');
      this.hintEl.innerHTML = `
        <button class="conductor-pill-btn" id="btn-conductor-expand" title="Speak with Mr. Hargreaves, Chief Conductor">
          ${this.renderConductorPortraitSvg(cue.mood, true)}
          <span style="text-align:left;">
            <strong style="display:block;font-size:11px;color:var(--accent-gold);">Chief Conductor</strong>
            <span class="muted" style="font-size:10px;">Ch ${ch.index + 1}/${snap.chapters.length} · Guide &amp; Help</span>
          </span>
        </button>
      `;
      this.hintEl.querySelector('#btn-conductor-expand')!.addEventListener('click', () => {
        this.showHint = true;
        this.renderHint();
        (this.topBarEl.querySelector('#btn-guide') as HTMLElement | null)?.classList.toggle('active', true);
      });
      return;
    }

    this.hintEl.classList.remove('conductor-minimized');

    if (mode === 'alert') {
      const cardTone = cue.mood === 'urgent' ? 'conductor-urgent' : cue.mood === 'celebrate' ? 'conductor-celebrate' : 'conductor-tip';
      this.hintEl.innerHTML = `
        <div class="conductor-header ${cardTone}">
          <div class="conductor-avatar">${this.renderConductorPortraitSvg(cue.mood, false)}</div>
          <div class="conductor-speech">
            <div class="row" style="gap:6px;">
              <span class="conductor-tag">${cue.badge}</span>
              <button class="btn" id="btn-conductor-dismiss-alert" style="padding:1px 6px;font-size:10px;">Dismiss</button>
            </div>
            <div class="conductor-headline">${cue.headline}</div>
            <div class="conductor-msg">${cue.message}</div>
            <div style="display:flex;gap:6px;margin-top:5px;">
              <button class="btn btn-primary" id="btn-conductor-action" style="flex:1;padding:3px 8px;font-size:11px;">👉 ${cue.actionLabel}</button>
              <button class="btn" id="btn-conductor-open-guide" style="padding:3px 7px;font-size:10px;">Guide</button>
            </div>
          </div>
        </div>
      `;
      this.hintEl.querySelector('#btn-conductor-action')!.addEventListener('click', () => {
        this.executeConductorCue(cue);
      });
      this.hintEl.querySelector('#btn-conductor-dismiss-alert')!.addEventListener('click', () => {
        this.dismissedAlertId = cue.id;
        this.renderHint();
      });
      this.hintEl.querySelector('#btn-conductor-open-guide')!.addEventListener('click', () => {
        this.showHint = true;
        this.renderHint();
        (this.topBarEl.querySelector('#btn-guide') as HTMLElement | null)?.classList.toggle('active', true);
      });
      return;
    }

    const doneCount = ch.steps.filter((s) => s.done).length;
    const chapterDots = snap.chapters
      .map((c) => {
        const bg = c.completed
          ? 'var(--accent-green)'
          : c.index === snap.activeChapterIndex
            ? 'var(--accent-gold)'
            : 'rgba(112,79,36,0.22)';
        return `<span title="Chapter ${c.index + 1}: ${c.title}" style="flex:1;height:4px;border-radius:99px;background:${bg};"></span>`;
      })
      .join('');

    if (this.celebratingChapterIndex !== null && !cue.isAlert) {
      const doneCh = snap.chapters[this.celebratingChapterIndex] ?? snap.chapters[0];
      const nextPreview = snap.allComplete
        ? 'All charter chapters are complete! Expand into the Metropolis & Golden Express eras at your leisure.'
        : `Up Next: Chapter ${snap.activeChapter.index + 1} — ${snap.activeChapter.title}`;
      const interludeNotes: Record<number, string> = {
        0: 'Splendid! Your first iron horse is steaming back and forth with coal. Watch the line earn coin before expanding!',
        1: 'Bravo! Millbrook leveled up to Foundry Town — and automatically expanded its Station with a new branch spur! Build more lines from the new platform when ready.',
        2: 'Marvelous! Three historic eras of steam share your rails. Ahead lie river bridges, nearby villages, and Victorian Passenger Coaches!',
        3: 'Bridge over the valley complete! Now install mechanical Semaphore Signals and haul Cattle from pastures to your growing towns.',
        4: 'Signals and livestock keep booming towns thriving! Ahead lie steep foothills, bored rock tunnels, and the lucrative Frostpeak Ski Slopes Express!',
        5: 'Alpine tunnels & ski tourists conquered! Bessemer Steel Rails await — relay your trunkline and prepare for the 1901 Pacific Express!',
        6: 'Master Engineer! Your Continental Metropolis Express stands complete from 1804 tramways to the 1901 Pacific Golden Age.',
      };
      const storyMsg =
        interludeNotes[doneCh.index] ??
        'Your railway keeps strict timetable order! Admire your progress before charting the next stage.';
      this.hintEl.innerHTML = `
        <div class="conductor-header conductor-celebrate">
          <div class="conductor-avatar">${this.renderConductorPortraitSvg('celebrate', false)}</div>
          <div class="conductor-speech">
            <div class="row" style="gap:4px;">
              <span class="conductor-tag">STAGE COMPLETE</span>
              <button class="btn" id="btn-dismiss-hint" style="padding:1px 7px;font-size:10px;">Hide</button>
            </div>
            <div class="conductor-headline">Chapter ${doneCh.index + 1} Complete · ${doneCh.title}!</div>
            <div class="conductor-msg">${storyMsg}</div>
            <div class="muted" style="font-size:10px;margin-top:4px;">${nextPreview}</div>
            <button class="btn btn-primary" id="btn-conductor-next-stage" style="width:100%;margin-top:6px;padding:4px 8px;font-size:11px;">
              ${snap.allComplete ? 'Continue Free Play →' : `Begin Chapter ${snap.activeChapter.index + 1} →`}
            </button>
          </div>
        </div>
        <div style="display:flex;gap:4px;margin:2px 0;">${chapterDots}</div>
      `;
      this.hintEl.querySelector('#btn-dismiss-hint')!.addEventListener('click', () => {
        this.showHint = false;
        this.renderHint();
        (this.topBarEl.querySelector('#btn-guide') as HTMLElement | null)?.classList.toggle('active', false);
      });
      this.hintEl.querySelector('#btn-conductor-next-stage')!.addEventListener('click', () => {
        this.storyStageChapter = stageKey;
        this.celebratingChapterIndex = null;
        this.renderHint();
        this.renderDock();
      });
      return;
    }

    const cardTone =
      cue.mood === 'urgent'
        ? 'conductor-urgent'
        : cue.mood === 'celebrate'
          ? 'conductor-celebrate'
          : cue.mood === 'tip'
            ? 'conductor-tip'
            : '';

    this.hintEl.innerHTML = `
      <div class="conductor-header ${cardTone}">
        <div class="conductor-avatar">${this.renderConductorPortraitSvg(cue.mood, false)}</div>
        <div class="conductor-speech">
          <div class="row" style="gap:4px;">
            <span class="conductor-tag">${cue.badge}</span>
            <div style="display:flex;gap:3px;">
              <button class="btn ${this.showMapPointer ? 'active' : ''}" id="btn-conductor-pin" title="Toggle Conductor Map Pointer Arrow" style="padding:1px 6px;font-size:10px;">📌</button>
              <button class="btn" id="btn-dismiss-hint" style="padding:1px 7px;font-size:10px;">Hide</button>
            </div>
          </div>
          <div class="conductor-headline">${cue.headline}</div>
          <div class="conductor-msg">${cue.message}</div>
          <button class="btn btn-primary" id="btn-conductor-action" style="width:100%;margin-top:5px;padding:4px 8px;font-size:11px;">👉 ${cue.actionLabel}</button>
        </div>
      </div>
      <div class="row" style="border-top:1px solid var(--border-subtle);padding-top:4px;">
        <strong style="color:var(--accent-gold);font-size:11px;">Ch ${ch.index + 1}/${snap.chapters.length} · ${ch.title}</strong>
        <span class="muted" style="font-size:10px;">${doneCount}/${ch.steps.length}</span>
      </div>
      <div style="display:flex;gap:4px;margin:1px 0;">${chapterDots}</div>
      ${ch.steps
        .map((st, idx) => {
          const isCurrent = idx === firstTodoIdx;
          const borderStyle = isCurrent ? 'border:1px solid var(--accent-gold);' : '';
          const btnClass = isCurrent ? 'btn btn-primary' : 'btn';
          return `
            <div class="guide-step ${st.done ? 'done' : ''}" style="${borderStyle}">
              <span>${st.done ? '✓' : `${idx + 1}.`} ${st.label}</span>
              <button class="${btnClass}" data-guide-step="${idx}" style="padding:2px 6px;font-size:10px;white-space:nowrap;">${st.actionLabel}</button>
            </div>
          `;
        })
        .join('')}
      <div class="muted" style="font-size:10px;margin-top:2px;">Left-drag: Pan (or bend unused rail) · Scroll: Zoom 3D↔2D · Ctrl/Cmd+Z: Undo</div>
    `;

    this.hintEl.querySelector('#btn-conductor-action')!.addEventListener('click', () => {
      this.executeConductorCue(cue);
    });
    this.hintEl.querySelector('#btn-conductor-pin')!.addEventListener('click', () => {
      this.showMapPointer = !this.showMapPointer;
      this.renderHint();
    });
    this.hintEl.querySelector('#btn-dismiss-hint')!.addEventListener('click', () => {
      this.showHint = false;
      this.renderHint();
      (this.topBarEl.querySelector('#btn-guide') as HTMLElement | null)?.classList.toggle('active', false);
    });
    this.hintEl.querySelectorAll('[data-guide-step]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number((el as HTMLElement).dataset.guideStep);
        const step = ch.steps[idx];
        if (step) this.runGuideStepAction(step);
      });
    });
  }

  private renderCityView(): void {
    if (!this.activeCityTownId) {
      this.cityViewEl.style.display = 'none';
      return;
    }
    const town = this.state.buildings[this.activeCityTownId];
    if (!town || town.type !== 'town') {
      this.activeCityTownId = null;
      this.cityViewEl.style.display = 'none';
      return;
    }

    this.cityViewEl.style.display = 'flex';
    const towns = Object.values(this.state.buildings).filter((b) => b.type === 'town');
    const adj = getAdjacentBuildings(this.state, town.hexKey);
    const adjStop = adj.find((b) => b.type === 'train_stop');
    const rwHexes = getRailworksConnectedHexes(this.state);
    const adjFlatHex = !adjStop ? findAdjacentTrackForStop(this.state, town.hexKey, rwHexes) : null;
    const firstStationSpot = !adjStop && !adjFlatHex ? findBestNewStationHexBeside(this.state, town.hexKey) : null;
    const autoConn = adjStop && !rwHexes.has(adjStop.hexKey) ? planAutoConnectToHex(this.state, adjStop.hexKey, this.preferGentleGrades) : null;

    const firstStationCost: ResourceCost = {
      cash: RAIL_COSTS.flat.cash + BUILDING_SPECS.train_stop.cost.cash,
      iron: RAIL_COSTS.flat.iron + BUILDING_SPECS.train_stop.cost.iron,
      timber: RAIL_COSTS.flat.timber + BUILDING_SPECS.train_stop.cost.timber,
      coal: (RAIL_COSTS.flat.coal ?? 0) + (BUILDING_SPECS.train_stop.cost.coal ?? 0),
    };
    const tierInfo = getTownTierInfo(town.level);
    const tierReq = getTownNextTierRequirements(this.state, town);
    const growthPct = Math.min(100, Math.round((town.totalDelivered / tierInfo.nextGoal) * 100));
    const hasYard = adj.some((b) => b.type === 'storage_yard');
    const hasDepot = adj.some((b) => b.type === 'depot');

    // Find an open land hex beside town for quick workshops/storage
    const townTile = this.state.tiles[town.hexKey];
    let openPlotKey: string | null = null;
    if (townTile) {
      const q = townTile.q;
      const r = townTile.r;
      const offsets: Array<[number, number]> = [
        [1, 0],
        [1, -1],
        [0, -1],
        [-1, 0],
        [-1, 1],
        [0, 1],
      ];
      for (const [dq, dr] of offsets) {
        const t = this.state.tiles[`${q + dq},${r + dr}`];
        if (t && t.elevation >= 1 && !t.buildingId && t.rails.length === 0) {
          openPlotKey = t.key;
          break;
        }
      }
    }

    let actionBtns = '';
    if (!adjStop && adjFlatHex) {
      actionBtns += `<button class="btn btn-primary" id="cv-build-stop">Build Train Stop (${this.formatCost(BUILDING_SPECS.train_stop.cost)})</button>`;
    } else if (!adjStop && firstStationSpot) {
      actionBtns += `<button class="btn btn-primary" id="cv-build-first-station" ${!canAffordCost(this.state, firstStationCost).ok ? 'disabled' : ''}>Build First Train Station (${this.formatCost(firstStationCost)})</button>`;
    } else if (adjStop) {
      if (autoConn) {
        actionBtns += `<button class="btn btn-primary" id="cv-auto-connect" ${!canAffordCost(this.state, autoConn.plan.totalCost).ok ? 'disabled' : ''}>Auto-Connect Rail (${this.formatCost(autoConn.plan.totalCost)})</button>`;
      }
      actionBtns += `<button class="btn btn-primary" id="cv-buy-train">🚂 Trains HQ (T)</button>`;
      if (!hasYard && openPlotKey) {
        actionBtns += `<button class="btn" id="cv-build-yard" ${!canAffordCost(this.state, BUILDING_SPECS.storage_yard.cost).ok ? 'disabled' : ''}>+ Storage Yard</button>`;
      }
      if (!hasDepot && openPlotKey) {
        actionBtns += `<button class="btn" id="cv-build-depot" ${!canAffordCost(this.state, BUILDING_SPECS.depot.cost).ok ? 'disabled' : ''}>+ Engine Yard</button>`;
      }
    }

    const townPills =
      towns.length > 1
        ? `<div style="display:flex;gap:4px;">${towns
            .map(
              (t) =>
                `<button class="btn ${t.id === town.id ? 'active' : ''}" data-cv-town="${t.id}" style="padding:2px 7px;font-size:11px;">${t.name}</button>`
            )
            .join('')}</div>`
        : '';

    const reqLine = tierReq.nextLevel
      ? tierReq.checks.map((c) => `${c.met ? '✓' : '○'} ${c.label}`).join(' · ')
      : tierInfo.unlockSummary;

    this.cityViewEl.innerHTML = `
      <div>
        <div style="display:flex;align-items:center;gap:8px;">
          <strong style="color:var(--accent-gold);font-size:13px;">🏘 ${town.name} · Lv ${town.level} ${tierInfo.title}</strong>
          <span class="muted">(${Math.floor(town.totalDelivered)}/${tierInfo.nextGoal} growth · Q/E rotate)</span>
        </div>
        <div class="progress-bar" style="width:220px;margin-top:4px;"><div class="progress-fill" style="width:${growthPct}%"></div></div>
        <div class="muted" style="font-size:10px;margin-top:3px;">${reqLine}</div>
        ${townPills ? `<div style="margin-top:5px;">${townPills}</div>` : ''}
      </div>
      <div class="city-banner-actions">
        ${actionBtns}
        <button class="btn" id="cv-exit">← Back to Region (Esc)</button>
      </div>
    `;

    this.cityViewEl.querySelector('#cv-exit')!.addEventListener('click', () => this.cb.onExitCityView());
    this.cityViewEl.querySelector('#cv-build-first-station')?.addEventListener('click', () => {
      this.cb.onBuildFirstStation(town.hexKey);
    });
    this.cityViewEl.querySelector('#cv-build-stop')?.addEventListener('click', () => {
      if (adjFlatHex) this.cb.onPlaceBuilding('train_stop', adjFlatHex);
    });
    this.cityViewEl.querySelector('#cv-auto-connect')?.addEventListener('click', () => {
      if (autoConn) this.cb.onCommitTrackPlan(autoConn.plan, town.hexKey);
    });
    this.cityViewEl.querySelector('#cv-buy-train')?.addEventListener('click', () => {
      if (adjStop) this.composeDepotId = adjStop.id;
      this.composeWagons = ['hopper', 'flatbed'];
      this.activeDrawer = 'fleet';
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
    });
    this.cityViewEl.querySelector('#cv-build-yard')?.addEventListener('click', () => {
      if (openPlotKey) this.cb.onPlaceBuilding('storage_yard', openPlotKey);
    });
    this.cityViewEl.querySelector('#cv-build-depot')?.addEventListener('click', () => {
      if (openPlotKey) this.cb.onPlaceBuilding('depot', openPlotKey);
    });
    this.cityViewEl.querySelectorAll('[data-cv-town]').forEach((el) => {
      el.addEventListener('click', () => {
        const tid = (el as HTMLElement).dataset.cvTown!;
        this.cb.onEnterCityView(tid);
      });
    });
  }

  renderDock(): void {
    const steelLocked = !this.state.unlocked.steelRails;
    const bankUnlocked = isBankMarketUnlocked(this.state);
    const guideSnap = evaluateGuide(this.state);
    const interludeActive = this.celebratingChapterIndex !== null;
    const activeStep =
      !guideSnap.allComplete && !interludeActive ? guideSnap.activeChapter.steps.find((s) => !s.done) : undefined;
    const hlTool = activeStep?.highlightTool;
    const hlBuild = activeStep?.highlightBuildType;

    const buildSub =
      this.activeTool === 'build'
        ? `<div class="panel build-subbar hud-interactive">
            ${BUILD_PALETTE.map((bt) => {
              const s = BUILDING_SPECS[bt];
              const act = this.activeBuildType === bt ? 'active' : '';
              const pulseCls = hlTool === 'build' && hlBuild === bt ? ' btn-guide-pulse' : '';
              const eraLocked = Boolean(s.requiredEraIndex !== undefined && (this.state.currentEraIndex ?? 0) < s.requiredEraIndex);
              const tierLocked = Boolean(s.requiredTownLevel && getHighestTownLevel(this.state) < s.requiredTownLevel);
              const isLocked = eraLocked || tierLocked;
              const afford = canAffordCost(this.state, s.cost);
              const reqYear = s.requiredEraIndex !== undefined ? HISTORICAL_ERAS[s.requiredEraIndex]?.year ?? 1845 : 1845;
              const lockBadge = eraLocked ? `🔒 ${reqYear} · ` : tierLocked ? `🔒 Lv${s.requiredTownLevel} · ` : !afford.ok ? '⚠ ' : '';
              const title = eraLocked
                ? `Unlocks in ${reqYear} Grand Unveiling — ${s.description}`
                : tierLocked
                  ? `Requires Town Lv ${s.requiredTownLevel} (${getTownTierInfo(s.requiredTownLevel!).title}) — click to see how to unlock`
                  : !afford.ok
                    ? `${afford.reason ?? 'Short on supplies'} — click any hex to unblock`
                    : s.description;
              return `<button class="btn dock-btn ${act}${pulseCls}" data-build="${bt}" data-build-locked="${isLocked ? '1' : '0'}" title="${title}" style="${isLocked || !afford.ok ? 'opacity:0.72;' : ''}">${renderBuildingIcon(bt)}<span>${lockBadge}${s.label}</span><span class="dock-cost">(${this.formatCost(s.cost)})</span></button>`;
            }).join('')}
          </div>`
        : '';

    const trainCount = Object.keys(this.state.trains).length;
    const spareCount = (this.state.yardWagons ?? []).length;
    const trainBtnBadge = trainCount > 0 || spareCount > 0 ? ` (${trainCount})` : '';
    const trainsPulse = hlTool === 'fleet' || hlTool === 'workshop';

    this.dockEl.innerHTML = `
      ${buildSub}
      <div class="panel main-dock hud-interactive">
        <button class="btn dock-btn ${this.activeTool === 'track' ? 'active' : ''}${hlTool === 'track' ? ' btn-guide-pulse' : ''}" data-tool="track">${renderDockIcon('track')}<span>Lay Track (2)</span></button>
        ${steelLocked ? '' : `<button class="btn dock-btn ${this.activeTool === 'steel' ? 'active' : ''}${hlTool === 'steel' ? ' btn-guide-pulse' : ''}" data-tool="steel" title="Upgrade iron track to Steel Rail (+35% speed)">${renderDockIcon('steel')}<span>Steel Rail (3)</span></button>`}
        <button class="btn dock-btn ${this.activeTool === 'build' ? 'active' : ''}${hlTool === 'build' ? ' btn-guide-pulse' : ''}" data-tool="build">${renderDockIcon('build')}<span>Build (5)</span></button>
        <span style="width:1px;height:20px;background:var(--border-subtle);margin:0 2px;"></span>
        <button class="btn dock-btn ${this.activeDrawer === 'fleet' || this.activeDrawer === 'workshop' ? 'active' : ''}${trainsPulse ? ' btn-guide-pulse' : ''}" id="btn-drawer-fleet">${renderDockIcon('fleet')}<span>Trains${trainBtnBadge} (T)</span></button>
        <button class="btn dock-btn ${this.activeDrawer === 'lines' ? 'active' : ''}${hlTool === 'lines' ? ' btn-guide-pulse' : ''}" id="btn-drawer-lines">${renderDockIcon('lines')}<span>Lines (L)</span></button>
        <button class="btn dock-btn ${this.activeDrawer === 'bank' ? 'active' : ''}" id="btn-drawer-bank">${renderDockIcon('bank')}<span>${bankUnlocked ? 'Bank & Market' : 'Bank'} (B)</span></button>
        <span style="width:1px;height:20px;background:var(--border-subtle);margin:0 2px;"></span>
        <button class="btn dock-btn ${this.activeTool === 'select' ? 'active' : ''}" data-tool="select">${renderDockIcon('select')}<span>Select (1)</span></button>
        <button class="btn dock-btn ${this.activeTool === 'demolish' ? 'active' : ''}" data-tool="demolish">${renderDockIcon('demolish')}<span>Demolish (4)</span></button>
      </div>
    `;

    this.dockEl.querySelectorAll('[data-tool]').forEach((el) => {
      el.addEventListener('click', () => {
        this.setTool((el as HTMLElement).dataset.tool as ToolMode);
      });
    });
    this.dockEl.querySelectorAll('[data-build]').forEach((el) => {
      el.addEventListener('click', () => {
        const bt = (el as HTMLElement).dataset.build as BuildingType;
        const locked = (el as HTMLElement).dataset.buildLocked === '1';
        if (locked) {
          const targetHex =
            this.selectedHexKey ??
            findBestWorkshopPlot(this.state) ??
            this.state.buildings[this.state.railworksId]?.hexKey ??
            '0,0';
          this.selectHexWithBlockedBuild(targetHex, bt);
          this.cb.onFocusHex(targetHex, false);
          return;
        }
        this.setTool('build', bt);
      });
    });
    this.dockEl.querySelector('#btn-grade-toggle')?.addEventListener('click', () => {
      this.preferGentleGrades = !this.preferGentleGrades;
      this.renderDock();
    });
    this.dockEl.querySelector('#btn-track-mode')?.addEventListener('click', () => {
      this.trackDrawMode = this.trackDrawMode === 'auto' ? 'follow' : 'auto';
      this.renderDock();
    });
    this.dockEl.querySelector('#btn-drawer-lines')!.addEventListener('click', () => this.toggleDrawer('lines'));
    this.dockEl.querySelector('#btn-drawer-fleet')!.addEventListener('click', () => this.toggleDrawer('fleet'));
    this.dockEl.querySelector('#btn-drawer-bank')?.addEventListener('click', () => this.toggleDrawer('bank'));
  }

  private preserveDrawerScroll(renderFn: () => void): void {
    const drawerScroll = this.drawerEl.scrollTop;
    const trainsScroll = this.drawerEl.querySelector('.hq-trains-scroll')?.scrollTop ?? 0;
    const spareScroll = this.drawerEl.querySelector('.hq-spare-dock')?.scrollTop ?? 0;
    const detailScroll = this.drawerEl.querySelector('.hq-detail-pane')?.scrollTop ?? 0;
    renderFn();
    this.drawerEl.scrollTop = drawerScroll;
    const nextTrains = this.drawerEl.querySelector('.hq-trains-scroll');
    if (nextTrains) nextTrains.scrollTop = trainsScroll;
    const nextSpare = this.drawerEl.querySelector('.hq-spare-dock');
    if (nextSpare) nextSpare.scrollTop = spareScroll;
    const nextDetail = this.drawerEl.querySelector('.hq-detail-pane');
    if (nextDetail) nextDetail.scrollTop = detailScroll;
  }

  renderDrawer(): void {
    if (this.activeDrawer === 'none') {
      this.drawerEl.style.display = 'none';
      this.drawerEl.classList.remove('side-drawer-wide', 'side-drawer-fullscreen');
      return;
    }
    if (this.activeDrawer === 'workshop') {
      this.activeDrawer = 'fleet';
    }
    this.drawerEl.style.display = 'block';
    this.drawerEl.classList.toggle('side-drawer-fullscreen', this.activeDrawer === 'fleet');
    this.drawerEl.classList.remove('side-drawer-wide');

    this.preserveDrawerScroll(() => {
      if (this.activeDrawer === 'lines') {
        this.renderLinesDrawer();
      } else if (this.activeDrawer === 'bank') {
        this.renderBankDrawer();
      } else {
        this.renderFleetDrawer();
      }
    });
  }

  private formatCost(cost: ResourceCost): string {
    const parts: string[] = [];
    if (cost.cash > 0) parts.push(`$${cost.cash}`);
    if (cost.iron > 0) parts.push(`${cost.iron} Ore`);
    if (cost.timber > 0) parts.push(`${cost.timber} Wood`);
    if (cost.coal && cost.coal > 0) parts.push(`${cost.coal} Coal`);
    return parts.join(' · ') || 'Free';
  }

  private renderUnblockAdviceHtml(advice: UnblockAdvice | null, title = 'How to Unblock'): string {
    if (!advice) return '';
    for (const sc of advice.shortcuts) {
      this.shortcutRegistry.set(sc.id, sc);
    }
    const btns = advice.shortcuts
      .map(
        (sc) => `
          <button class="btn" data-unblock-sc="${sc.id}" style="width:100%;margin-top:4px;text-align:left;" title="${sc.hint}">
            ➜ ${sc.label}
          </button>
          <div class="muted" style="font-size:10px;margin:1px 0 3px 4px;">${sc.hint}</div>`
      )
      .join('');
    return `
      <div class="card" style="border-color:var(--accent-gold);margin-top:6px;margin-bottom:6px;padding:7px;">
        <div style="font-weight:700;color:var(--accent-gold);margin-bottom:3px;">${title}</div>
        <div class="muted" style="margin-bottom:4px;">${advice.reason}</div>
        ${btns}
      </div>
    `;
  }

  private renderShortageSupplyHtml(cost: ResourceCost | null | undefined): string {
    if (!cost) return '';
    const advice = getCostUnblockAdvice(this.state, cost);
    return this.renderUnblockAdviceHtml(advice, 'Unblock Required Resources');
  }

  private bindUnblockButtons(container: HTMLElement): void {
    container.querySelectorAll('[data-unblock-sc]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = (el as HTMLElement).dataset.unblockSc;
        const sc = id ? this.shortcutRegistry.get(id) : undefined;
        if (sc) this.runUnblockShortcut(sc);
      });
    });
  }

  private runUnblockShortcut(sc: UnblockShortcut): void {
    if (sc.kind === 'city_view') {
      const town =
        (sc.townId ? this.state.buildings[sc.townId] : undefined) ??
        Object.values(this.state.buildings).find((b) => b.type === 'town');
      if (town) this.cb.onEnterCityView(town.id);
    } else if (sc.kind === 'focus_hex' && sc.hexKey) {
      this.setTool('select');
      this.selectHex(sc.hexKey);
      this.cb.onFocusHex(sc.hexKey, true);
    } else if (sc.kind === 'build_at_plot' && sc.buildingType && sc.hexKey) {
      const check = canPlaceBuilding(this.state, sc.buildingType, sc.hexKey);
      if (check.ok) {
        this.cb.onPlaceBuilding(sc.buildingType, sc.hexKey);
      } else {
        this.selectHexWithBlockedBuild(sc.hexKey, sc.buildingType);
        this.cb.onFocusHex(sc.hexKey, true);
        this.pushToast(check.reason ?? 'Select plot to unblock build');
      }
    } else if (sc.kind === 'order_supply') {
      this.cb.onBuyEmergencyMaterials();
      this.renderDrawer();
      this.renderInspector();
    } else if (sc.kind === 'buy_missing_with_cash' && sc.cost) {
      const res = buyMissingResourcesWithCash(this.state, sc.cost);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast(`Purchased ${res.summary} for Millbrook (-$${res.spent})`);
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
        this.renderDock();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    } else if (sc.kind === 'buy_direct_cargo' && sc.cargo) {
      const qty = sc.qty ?? 5;
      const res = buyDirectSupplyCargo(this.state, sc.cargo, qty);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast(`Delivered +${qty} ${sc.cargo} to Millbrook (-$${res.totalCost})`);
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
        this.renderDock();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    } else if (sc.kind === 'open_lines') {
      this.activeDrawer = 'lines';
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
    } else if (sc.kind === 'open_fleet') {
      this.activeDrawer = 'fleet';
      this.definingLineForTrainId = null;
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
    } else if (sc.kind === 'open_bank') {
      this.activeDrawer = 'bank';
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
    } else if (sc.kind === 'lay_track') {
      this.setTool('track');
      if (sc.hexKey) this.cb.onFocusHex(sc.hexKey, false);
    } else if (sc.kind === 'speed_boost') {
      this.state.speedMultiplier = this.state.speedMultiplier < 2 ? 2 : 4;
      this.pushToast(`Sim speed set to ${this.state.speedMultiplier}x`);
      this.renderDrawer();
      this.renderInspector();
    } else if (sc.kind === 'build_first_station') {
      const rwHex = this.state.buildings[this.state.railworksId]?.hexKey ?? '0,0';
      this.cb.onBuildFirstStation(sc.hexKey ?? rwHex);
      this.renderDrawer();
      this.renderInspector();
    } else if (sc.kind === 'trigger_unveiling') {
      this.cb.onTriggerEraUnveiling();
    }
  }

  private renderBankDrawer(): void {
    const bankUnlocked = isBankMarketUnlocked(this.state);
    const owed = Math.round(this.state.loanBalance ?? 0);
    const limit = getLoanCreditLimit(this.state);
    const availCredit = Math.max(0, limit - owed);
    const maxLv = getHighestTownLevel(this.state);
    const stock = getNetworkStock(this.state);
    const nextInterestIn = owed > 0 ? Math.max(1, Math.ceil(BANK_INTEREST_INTERVAL - (this.state.loanInterestTimer ?? 0))) : 0;

    const marketRows = MARKET_CATALOG.map((m) => {
      const unitBuy = DIRECT_SUPPLY_PRICES[m.cargo as DirectSupplyCargo] ?? m.buyPrice;
      const inStock = Math.floor(stock[m.cargo] ?? 0);
      const batchCost = unitBuy * m.batchSize;
      const canBuyOne = this.state.cash >= unitBuy;
      const canBuyBatch = this.state.cash >= batchCost;
      const sellQty = Math.min(inStock, m.batchSize);
      const canSell = inStock >= 1;
      const canSellBulk = inStock >= 20;
      const lockedNote = maxLv < m.requiredTownLevel ? `<span class="muted">[Direct Trade]</span>` : '';
      return `
        <div class="card" style="padding:7px;margin-bottom:5px;">
          <div class="row">
            <strong>${m.label} ${lockedNote}</strong>
            <span class="muted">Stock: <strong>${inStock}</strong></span>
          </div>
          <div class="muted" style="font-size:10px;margin:2px 0;">Buy $${unitBuy}/u · Sell $${m.sellPrice}/u</div>
          <div class="row" style="gap:4px;margin-top:4px;flex-wrap:wrap;">
            <button class="btn" data-mkt-buy1="${m.cargo}" style="flex:1;" ${!canBuyOne ? 'disabled' : ''}>
              +1 ($${unitBuy})
            </button>
            <button class="btn btn-primary" data-mkt-buy="${m.cargo}" style="flex:1;" ${!canBuyBatch ? 'disabled' : ''}>
              +${m.batchSize} ($${batchCost})
            </button>
            <button class="btn" data-mkt-sell="${m.cargo}" style="flex:1;" ${!canSell ? 'disabled' : ''}>
              Sell -${sellQty || 1} (+$${(sellQty || 1) * m.sellPrice})
            </button>
            ${
              canSellBulk
                ? `<button class="btn" data-mkt-sell-bulk="${m.cargo}" title="Sell 25 units for quick Cash">
                     -25 (+$${25 * m.sellPrice})
                   </button>`
                : ''
            }
          </div>
        </div>
      `;
    }).join('');

    this.drawerEl.innerHTML = `
      <div class="drawer-header">
        <span class="drawer-title">${bankUnlocked ? 'Railway Bank &amp; Exchange' : 'Direct Cash Supply Market'}</span>
        <button class="btn" id="btn-close-drawer">✕</button>
      </div>
      ${
        bankUnlocked
          ? `<div class="card" style="border-color:var(--border-brass);margin-bottom:8px;">
               <div class="row">
                 <strong style="color:var(--accent-gold);">🏦 Railway Credit</strong>
                 <span>Cash: <strong class="val-cash">$${Math.floor(this.state.cash)}</strong></span>
               </div>
               <div class="row" style="margin-top:4px;">
                 <span class="muted">Loan Debt</span>
                 <strong style="color:${owed > 0 ? 'var(--accent-red)' : 'var(--accent-green)'};">$${owed} / $${limit}</strong>
               </div>
               <div class="muted" style="font-size:10px;margin:3px 0 6px 0;">
                 Interest: ${Math.round(BANK_INTEREST_RATE * 100)}% per ${BANK_INTEREST_INTERVAL}s${owed > 0 ? ` · Next in ${nextInterestIn}s (~$${Math.max(1, Math.round(owed * BANK_INTEREST_RATE))})` : ' · Debt-free'}
               </div>
               <div class="row" style="gap:4px;margin-bottom:4px;">
                 <button class="btn btn-primary" id="btn-loan-100" style="flex:1;" ${availCredit < 100 ? 'disabled' : ''}>Borrow $100</button>
                 <button class="btn btn-primary" id="btn-loan-250" style="flex:1;" ${availCredit < 250 ? 'disabled' : ''}>Borrow $250</button>
               </div>
               <div class="row" style="gap:4px;">
                 <button class="btn" id="btn-repay-100" style="flex:1;" ${owed <= 0 || this.state.cash < 1 ? 'disabled' : ''}>Repay $100</button>
                 <button class="btn" id="btn-repay-all" style="flex:1;" ${owed <= 0 || this.state.cash < 1 ? 'disabled' : ''}>Repay Max</button>
               </div>
             </div>`
          : `<div class="card" style="border-color:var(--border-brass);margin-bottom:8px;">
               <div class="row">
                 <strong style="color:var(--accent-gold);">💰 Cash Reserve: $${Math.floor(this.state.cash)}</strong>
                 <span class="muted">Loans unlock after Ch. 1</span>
               </div>
             </div>`
      }
      <div style="font-weight:700;color:var(--accent-gold);margin-bottom:5px;">📦 Commodity Exchange (Millbrook Depot)</div>
      <div class="muted" style="font-size:10px;margin-bottom:6px;">Buy Ore, Wood &amp; Coal with Coin, or sell surplus raw commodities to fund new locomotives and lines.</div>
      ${marketRows}
    `;

    this.bindUnblockButtons(this.drawerEl);
    this.drawerEl.querySelector('#btn-close-drawer')!.addEventListener('click', () => this.toggleDrawer('none'));
    this.drawerEl.querySelector('#btn-loan-100')?.addEventListener('click', () => {
      const res = takeBankLoan(this.state, 100);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast('Borrowed $100 from Railway Bank');
        this.renderBankDrawer();
        this.renderInspector();
      } else if (res.reason) this.pushToast(res.reason);
    });
    this.drawerEl.querySelector('#btn-loan-250')?.addEventListener('click', () => {
      const res = takeBankLoan(this.state, 250);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast('Borrowed $250 from Railway Bank');
        this.renderBankDrawer();
        this.renderInspector();
      } else if (res.reason) this.pushToast(res.reason);
    });
    this.drawerEl.querySelector('#btn-repay-100')?.addEventListener('click', () => {
      const res = repayBankLoan(this.state, 100);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast(`Repaid $${res.repaid} of loan`);
        this.renderBankDrawer();
        this.renderInspector();
      } else if (res.reason) this.pushToast(res.reason);
    });
    this.drawerEl.querySelector('#btn-repay-all')?.addEventListener('click', () => {
      const res = repayBankLoan(this.state, this.state.loanBalance);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast(`Repaid $${res.repaid} of loan`);
        this.renderBankDrawer();
        this.renderInspector();
      } else if (res.reason) this.pushToast(res.reason);
    });
    this.drawerEl.querySelectorAll('[data-mkt-buy1]').forEach((el) => {
      el.addEventListener('click', () => {
        const cargo = (el as HTMLElement).dataset.mktBuy1 as DirectSupplyCargo;
        const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
        if (!entry) return;
        const res = buyDirectSupplyCargo(this.state, cargo, 1);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Purchased 1 ${entry.label} (-$${res.totalCost})`);
          this.renderBankDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) this.pushToast(res.reason);
      });
    });
    this.drawerEl.querySelectorAll('[data-mkt-buy]').forEach((el) => {
      el.addEventListener('click', () => {
        const cargo = (el as HTMLElement).dataset.mktBuy as DirectSupplyCargo;
        const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
        if (!entry) return;
        const res =
          bankUnlocked && maxLv >= entry.requiredTownLevel
            ? buyMarketGoods(this.state, cargo, entry.batchSize)
            : buyDirectSupplyCargo(this.state, cargo, entry.batchSize);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Purchased ${entry.batchSize} ${entry.label} (-$${res.totalCost})`);
          this.renderBankDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) this.pushToast(res.reason);
      });
    });
    this.drawerEl.querySelectorAll('[data-mkt-sell]').forEach((el) => {
      el.addEventListener('click', () => {
        const cargo = (el as HTMLElement).dataset.mktSell as CargoType;
        const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
        if (!entry) return;
        const res = sellDirectSupplyCargo(this.state, cargo, entry.batchSize);
        if (res.ok) {
          this.cb.onPlaySound('cash');
          this.pushToast(`Sold ${res.sold} ${entry.label} (+$${res.revenue})`);
          this.renderBankDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) this.pushToast(res.reason);
      });
    });
    this.drawerEl.querySelectorAll('[data-mkt-sell-bulk]').forEach((el) => {
      el.addEventListener('click', () => {
        const cargo = (el as HTMLElement).dataset.mktSellBulk as CargoType;
        const entry = MARKET_CATALOG.find((m) => m.cargo === cargo);
        if (!entry) return;
        const res = sellDirectSupplyCargo(this.state, cargo, 25);
        if (res.ok) {
          this.cb.onPlaySound('cash');
          this.pushToast(`Sold ${res.sold} ${entry.label} (+$${res.revenue})`);
          this.renderBankDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) this.pushToast(res.reason);
      });
    });
  }

  private ensureLineForStop(stopBld: Building): { lineId: string; rec: ReturnType<typeof getRecommendedStopRoute> } | null {
    const isHubPlatform = getAdjacentBuildings(this.state, stopBld.hexKey).some(
      (a) => a.id === this.state.railworksId
    );
    const hub = getHubStopBuilding(this.state, stopBld.hexKey);
    if (!hub || hub.id === stopBld.id || isHubPlatform) {
      const otherStop = Object.values(this.state.buildings).find(
        (b) =>
          b.id !== stopBld.id &&
          (b.type === 'train_stop' || b.type === 'depot' || b.type === 'railworks') &&
          !(isHubPlatform && getAdjacentBuildings(this.state, b.hexKey).some((a) => a.id === this.state.railworksId))
      );
      if (!otherStop) {
        this.pushToast(
          isHubPlatform
            ? `Lay track from ${stopBld.name} to a new destination & build a station there first!`
            : 'Lay track to a Deposit & build a Station there first to link a route!'
        );
        return null;
      }
      const rec = getRecommendedStopRoute(this.state, stopBld);
      const prevLinesJson = JSON.stringify(this.state.lines);
      const line = createTrainLine(this.state, `${stopBld.name} ↔ ${otherStop.name}`);
      line.stops.push(
        { buildingId: stopBld.id, hexKey: stopBld.hexKey, action: rec.stopAction, cargoFilter: rec.cargoFilter, waitMode: 'brief' },
        { buildingId: otherStop.id, hexKey: otherStop.hexKey, action: rec.rwAction, cargoFilter: rec.cargoFilter, waitMode: 'brief' }
      );
      this.cb.onRecordUndo({ kind: 'lines_change', label: `Create Line ${line.name}`, prevLinesJson });
      return { lineId: line.id, rec };
    }
    const rec = getRecommendedStopRoute(this.state, stopBld);
    const prevLinesJson = JSON.stringify(this.state.lines);
    const line = createTrainLine(this.state, rec.lineName);
    if (rec.stopAction === 'unload') {
      line.stops.push(
        { buildingId: hub.id, hexKey: hub.hexKey, action: rec.rwAction, cargoFilter: rec.cargoFilter, waitMode: 'brief' },
        { buildingId: stopBld.id, hexKey: stopBld.hexKey, action: rec.stopAction, cargoFilter: rec.cargoFilter, waitMode: 'brief' }
      );
    } else {
      line.stops.push(
        { buildingId: stopBld.id, hexKey: stopBld.hexKey, action: rec.stopAction, cargoFilter: rec.cargoFilter, waitMode: 'brief' },
        { buildingId: hub.id, hexKey: hub.hexKey, action: rec.rwAction, cargoFilter: rec.cargoFilter, waitMode: 'brief' }
      );
    }
    this.cb.onRecordUndo({ kind: 'lines_change', label: `Create Line ${line.name}`, prevLinesJson });
    return { lineId: line.id, rec };
  }

  private findDispatchDepotId(forStopHexKey?: string): string | null {
    ensurePermanentEngineWorks(this.state);
    const depots = Object.values(this.state.buildings)
      .filter((b) => b.type === 'depot' && (this.state.tiles[b.hexKey]?.rails.length ?? 0) > 0)
      .sort((a, b) => {
        const aW = a.hexKey === STARTER_WORKSHOP_HEX || a.name === 'Millbrook Engine Works' ? 0 : 1;
        const bW = b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works' ? 0 : 1;
        return aW - bW;
      });
    if (forStopHexKey) {
      for (const dep of depots) {
        if (dep.hexKey === forStopHexKey) return dep.id;
        const rail = this.state.tiles[dep.hexKey]?.rails[0];
        if (!rail) continue;
        if (
          findTrainPath(this.state, dep.hexKey, rail.portB, rail.elevB, forStopHexKey) !== null ||
          findTrainPath(this.state, dep.hexKey, rail.portA, rail.elevA, forStopHexKey) !== null
        ) {
          return dep.id;
        }
      }
      const matchingHub = getHubStopBuilding(this.state, forStopHexKey);
      if (matchingHub && (this.state.tiles[matchingHub.hexKey]?.rails.length ?? 0) > 0) {
        return matchingHub.id;
      }
    }
    if (depots[0]) return depots[0].id;
    const rw = this.state.buildings[this.state.railworksId];
    if (rw && BUILDING_SPECS[rw.type].trackMounted && (this.state.tiles[rw.hexKey]?.rails.length ?? 0) > 0) {
      return rw.id;
    }
    return getHubStopBuilding(this.state, forStopHexKey)?.id ?? null;
  }

  private createQuickLineForStop(stopBld: Building): void {
    const created = this.ensureLineForStop(stopBld);
    if (!created) return;

    this.composeLineId = created.lineId;
    this.composeWagons = [...created.rec.wagons];
    this.cb.onPlaySound('whistle');
    this.pushToast(`Created line "${this.state.lines[created.lineId].name}"! Buy & dispatch a train or assign one.`);
    this.renderHint();
    this.renderDrawer();
    this.renderDock();
    this.renderInspector();
    this.cb.onFocusLine(created.lineId);
  }

  private renderLocoUpgradeCardHtml(train: TrainState, selectId: string, btnId: string): string {
    const unlockedNewer = getUnlockedLocos(this.state).filter(
      (lt) => getLocoEraIndex(lt) > getLocoEraIndex(train.locoType)
    );
    if (unlockedNewer.length === 0) return '';
    const chosenTarget =
      this.upgradeTargetLoco && unlockedNewer.includes(this.upgradeTargetLoco)
        ? this.upgradeTargetLoco
        : unlockedNewer[unlockedNewer.length - 1];
    const quote = getTrainLocoUpgradeQuote(this.state, train.id, chosenTarget);
    const curSpec = LOCO_SPECS[train.locoType];
    const newSpec = LOCO_SPECS[chosenTarget];
    const afford = canAffordCost(this.state, quote.netCost);
    const hasSurplusRefund =
      quote.netRefund.cash > 0 ||
      quote.netRefund.iron > 0 ||
      quote.netRefund.timber > 0 ||
      (quote.netRefund.coal ?? 0) > 0;
    const tradeInPct = Math.round(quote.tradeInRate * 100);
    const depNote =
      quote.eraLag > 0 ? `−${quote.eraLag * 12}% stage depreciation` : 'Current-era value';

    return `
      <div class="card" style="border-color:var(--accent-gold);margin-top:6px;">
        <div class="row" style="margin-bottom:4px;">
          <strong style="color:var(--accent-gold);">🔄 Upgrade Locomotive (Trade-In)</strong>
          <span class="muted" style="font-size:10px;">${tradeInPct}% value</span>
        </div>
        <div class="muted" style="font-size:10px;margin-bottom:5px;">
          Trade in <strong>${curSpec.label}</strong> (${depNote}; pays only the difference). Keeps all ${train.wagons.length} wagons &amp; active route!
        </div>
        <select id="${selectId}" style="width:100%;margin-bottom:5px;">
          ${[...unlockedNewer]
            .reverse()
            .map((lt) => {
              const sp = LOCO_SPECS[lt];
              return `<option value="${lt}" ${lt === chosenTarget ? 'selected' : ''}>${sp.label} (${sp.year}) · ${sp.baseMaxSpeed.toFixed(2)} u/s · Power ${sp.tractivePower}</option>`;
            })
            .join('')}
        </select>
        <div class="muted" style="font-size:10px;margin-bottom:5px;">
          Trade-in credit: <strong>${this.formatCost(quote.tradeInValue)}</strong> · New cost: ${this.formatCost(quote.newLocoCost)}
        </div>
        <button class="btn btn-primary" id="${btnId}" style="width:100%;" ${!afford.ok ? 'disabled' : ''}>
          ${afford.ok ? `🔄 Trade-In &amp; Upgrade → ${newSpec.label} (Pay ${this.formatCost(quote.netCost)}${hasSurplusRefund ? `, +${this.formatCost(quote.netRefund)}` : ''})` : `${afford.reason ?? 'Short on supplies'} (Need ${this.formatCost(quote.netCost)})`}
        </button>
      </div>
    `;
  }

  private bindLocoUpgradeCard(container: HTMLElement, train: TrainState, selectId: string, btnId: string): void {
    container.querySelector(`#${selectId}`)?.addEventListener('change', (ev) => {
      this.upgradeTargetLoco = (ev.currentTarget as HTMLSelectElement).value as LocoType;
      this.renderInspector();
      this.renderDrawer();
    });
    container.querySelector(`#${btnId}`)?.addEventListener('click', () => {
      const sel = container.querySelector(`#${selectId}`) as HTMLSelectElement | null;
      const unlockedNewer = getUnlockedLocos(this.state).filter(
        (lt) => getLocoEraIndex(lt) > getLocoEraIndex(train.locoType)
      );
      const targetLoco = (sel?.value as LocoType | undefined) ?? unlockedNewer[unlockedNewer.length - 1];
      if (!targetLoco) return;
      const res = upgradeTrainLocomotive(this.state, train.id, targetLoco);
      if (res.ok) {
        this.upgradeTargetLoco = null;
        this.cb.onPlaySound('whistle');
        this.pushToast(
          `Upgraded ${train.name} (Trade-in ${Math.round((res.tradeInRate ?? 0) * 100)}%, paid ${this.formatCost(res.netCost ?? { cash: 0, iron: 0, timber: 0 })})!`
        );
        this.renderHint();
        this.renderDrawer();
        this.renderDock();
        this.renderInspector();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
  }

  private launchDeliveryTrainForStop(stopBld: Building, existingLineId?: string, locoOverride?: LocoType): void {
    const rec = getRecommendedStopRoute(this.state, stopBld);
    let lineId = existingLineId;
    if (!lineId) {
      const created = this.ensureLineForStop(stopBld);
      if (!created) return;
      lineId = created.lineId;
    }

    const depotId = this.findDispatchDepotId(stopBld.hexKey);
    if (!depotId) {
      this.pushToast('No Depot or Railworks with track available to spawn train');
      this.renderInspector();
      return;
    }

    const bestLoco: LocoType = locoOverride ?? getBestUnlockedLoco(this.state);
    const cost = computeTrainComposeCost(bestLoco, rec.wagons);
    const res = buildTrainAtDepot(this.state, depotId, bestLoco, [...rec.wagons], lineId);
    if (res.ok && res.train) {
      this.cb.onRecordUndo({
        kind: 'build_train',
        label: `Send ${res.train.name}`,
        trainId: res.train.id,
        cost,
      });
      this.cb.onPlaySound('whistle');
      this.pushToast(`Dispatched ${res.train.name} on ${this.state.lines[lineId]?.name ?? 'route'}!`);
      this.renderHint();
      this.renderDrawer();
      this.renderDock();
      this.renderInspector();
      this.cb.onTrainLaunched(res.train.id);
    } else if (res.reason) {
      this.pushToast(res.reason);
      this.renderDrawer();
      this.renderInspector();
    }
  }

  private openFleetForLine(lineId: string): void {
    const line = this.state.lines[lineId];
    this.composeLineId = lineId;
    this.composeLoco = getBestUnlockedLoco(this.state);
    if (line) {
      const needsFlatbed = line.stops.some((s) => s.cargoFilter === 'timber' || s.cargoFilter === 'ingots');
      const hasWater = line.stops.some((s) => s.cargoFilter === 'water');
      const hasPass = line.stops.some((s) => s.cargoFilter === 'passengers');
      const hasLivestock = line.stops.some((s) => s.cargoFilter === 'livestock');
      if (hasPass && (this.state.currentEraIndex ?? 0) >= 2) this.composeWagons = ['coach', 'coach'];
      else if (hasLivestock && (this.state.currentEraIndex ?? 0) >= 3) this.composeWagons = ['livestock', 'livestock'];
      else if (needsFlatbed) this.composeWagons = ['flatbed', 'flatbed'];
      else if (hasWater) this.composeWagons = ['tanker', 'tanker'];
      else this.composeWagons = ['hopper', 'hopper'];
    }
    const availableTrain = Object.values(this.state.trains).find((t) => !t.lineId || t.parkedInYard);
    if (availableTrain) {
      this.composerTrainId = availableTrain.id;
      this.hqSelection = { kind: 'train', trainId: availableTrain.id };
    }
    this.hqOrderLocoType = this.composeLoco;
    this.activeDrawer = 'fleet';
    this.definingLineForTrainId = null;
    this.renderLineDefineBanner();
    this.renderHint();
    this.renderDrawer();
    this.renderDock();
  }

  public startDefineLineForTrain(trainId: string): void {
    const train = this.state.trains[trainId];
    if (!train) return;
    const prevLinesJson = JSON.stringify(this.state.lines);
    const l = createTrainLine(this.state, `${train.name} Line`);
    this.cb.onRecordUndo({ kind: 'lines_change', label: `Create ${l.name}`, prevLinesJson });
    train.lineId = l.id;
    train.currentStopIndex = 0;
    train.path = [];
    if (!train.parkedInYard) {
      train.status = 'running';
    }
    this.definingLineForTrainId = train.id;
    this.addingStopToLineId = l.id;
    this.activeDrawer = 'none';
    this.activeTool = 'select';
    this.cb.onToolChanged();
    this.renderHint();
    this.renderDrawer();
    this.renderDock();
    this.renderInspector();
    this.renderLineDefineBanner();
    this.pushToast(`Click stations on the map to build ${l.name} for ${train.name}!`);
  }

  public renderLineDefineBanner(): void {
    const train = this.definingLineForTrainId ? this.state.trains[this.definingLineForTrainId] : undefined;
    const line = this.addingStopToLineId ? this.state.lines[this.addingStopToLineId] : undefined;
    if (!train || !line || this.activeDrawer !== 'none') {
      if (!this.definingLineForTrainId || !train || !line) {
        this.definingLineForTrainId = null;
      }
      this.lastLineDefineBannerSig = '';
      this.lineDefineBannerEl.style.display = 'none';
      this.lineDefineBannerEl.innerHTML = '';
      return;
    }

    const allowedSet = new Set<CargoType>();
    for (const w of train.wagons) {
      for (const c of WAGON_SPECS[w.type].allowedCargo) allowedSet.add(c);
    }
    const carriesLabel = allowedSet.size > 0 ? Array.from(allowedSet).join(', ') : 'No wagons coupled yet';
    const perf = evaluateConsistPerformance(
      this.state,
      {
        locoType: train.locoType,
        wagons: train.wagons.map((w) => w.type),
        boilerLevel: train.boilerLevel,
        tenderLevel: train.tenderLevel,
        brakeLevel: train.brakeLevel,
        condition: train.condition,
        polished: train.polished,
      },
      line.id
    );

    const rec = getLineWagonRecommendation(this.state, line);
    const hasCargoMismatch =
      line.stops.length >= 1 &&
      rec.requiredCargos.length > 0 &&
      (train.wagons.length === 0 ||
        train.wagons.some((w) => !WAGON_SPECS[w.type].allowedCargo.some((c) => rec.requiredCargos.includes(c))));

    const rwHexes = getRailworksConnectedHexes(this.state);
    const lineStopBldIds = new Set(line.stops.map((s) => s.buildingId));
    const quickStops = Object.values(this.state.buildings)
      .filter(
        (b) =>
          (b.type === 'train_stop' || b.type === 'railworks') &&
          !lineStopBldIds.has(b.id) &&
          (rwHexes.has(b.hexKey) || (this.state.tiles[b.hexKey]?.rails.length ?? 0) > 0)
      )
      .slice(0, 6);

    const bannerSig = [
      train.id,
      train.parkedInYard ? 1 : 0,
      train.wagons.map((w) => w.type).join(','),
      line.id,
      line.name,
      line.stops.map((s) => s.buildingId).join(','),
      Math.round(perf.incomePerMin),
      hasCargoMismatch ? rec.recommendedWagon : 'ok',
      quickStops.map((s) => s.id).join(','),
    ].join('|');

    if (this.lineDefineBannerEl.style.display === 'flex' && bannerSig === this.lastLineDefineBannerSig) {
      return;
    }
    this.lastLineDefineBannerSig = bannerSig;

    const stopsHtml =
      line.stops.length > 0
        ? line.stops
            .map((st, idx) => {
              const b = this.state.buildings[st.buildingId];
              return `<span style="padding:2px 6px;border-radius:4px;background:rgba(110,76,33,0.14);font-size:11px;">${idx + 1}. ${b?.name ?? st.hexKey}</span>`;
            })
            .join(' <span class="muted">→</span> ')
        : '<span class="muted">Click stations on the map (or quick-pick below)…</span>';

    const wagonChipsHtml =
      train.wagons.length > 0
        ? train.wagons
            .map((w, idx) => {
              const sp = WAGON_SPECS[w.type];
              return `<button class="btn" data-define-rm-wag="${idx}" style="padding:1px 6px;font-size:10px;" title="Remove ${sp.label}">× ${sp.label.split(' ')[0]} (${sp.allowedCargo.join('/')})</button>`;
            })
            .join(' ')
        : '<span class="muted" style="font-size:10px;">No wagons — add below</span>';

    const addWagTypes: Array<{ wt: WagonType; label: string }> = [
      { wt: 'hopper', label: '+ Hopper' },
      { wt: 'flatbed', label: '+ Flatbed' },
      { wt: 'coach', label: '+ Coach' },
      { wt: 'livestock', label: '+ Cattle' },
      { wt: 'tanker', label: '+ Tanker' },
    ];
    const atWagCap = train.wagons.length >= 5;
    const addWagHtml = addWagTypes
      .filter(({ wt }) => wt !== 'coach' && wt !== 'livestock' ? true : isWagonUnlocked(this.state, wt).ok)
      .map(
        ({ wt, label }) =>
          `<button class="btn" data-define-add-wag="${wt}" style="padding:1px 6px;font-size:10px;" ${atWagCap ? 'disabled' : ''}>${label}</button>`
      )
      .join('');

    const mismatchBannerHtml = hasCargoMismatch
      ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 8px;border-radius:5px;background:rgba(196,120,24,0.18);border:1px solid rgba(196,120,24,0.5);font-size:11px;">
           <span>⚠ Carries <strong>${carriesLabel}</strong>, but route moves <strong>${rec.cargoLabel}</strong>.</span>
           <button class="btn btn-primary" id="btn-define-fix-wagons" style="padding:2px 8px;font-size:10px;flex-shrink:0;">🔧 Swap Wagons to ${WAGON_SPECS[rec.recommendedWagon].label}</button>
         </div>`
      : '';

    const quickStopHtml =
      quickStops.length > 0
        ? `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;font-size:10px;">
             <span class="muted">Quick-add stop:</span>
             ${quickStops.map((b) => `<button class="btn" data-define-quick-stop="${b.id}" style="padding:1px 6px;font-size:10px;">+ ${b.name}</button>`).join('')}
           </div>`
        : '';

    const missingStops = Math.max(0, 2 - line.stops.length);
    const dispatchLabel =
      missingStops > 0
        ? `Pick ${missingStops} More Stop${missingStops === 1 ? '' : 's'} (${line.stops.length}/2)`
        : train.parkedInYard
          ? '▶ Dispatch Train from Stall on Line'
          : '▶ Start Train on Line';

    this.lineDefineBannerEl.style.display = 'flex';
    this.lineDefineBannerEl.innerHTML = `
      <div class="row" style="gap:8px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:8px;">
          <strong style="color:var(--accent-gold);font-size:13px;">✨ Defining Line: ${line.name}</strong>
          <span class="muted">for ${train.name} · Carries: <strong>${carriesLabel}</strong></span>
        </div>
        <div style="font-size:11px;font-weight:700;color:${perf.incomePerMin > 0 ? 'var(--accent-green)' : 'var(--text-muted)'};">
          ${line.stops.length >= 2 ? `Est. $${Math.round(perf.incomePerMin)}/min · ${perf.gradeSpeed.toFixed(2)} u/s grade` : 'Need 2+ stops'}
        </div>
      </div>
      ${renderConsistStripSvg(train, true)}
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;">${wagonChipsHtml} <span class="muted">|</span> ${addWagHtml}</div>
      ${mismatchBannerHtml}
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;">${stopsHtml}</div>
      ${quickStopHtml}
      <div class="row" style="gap:6px;justify-content:flex-end;flex-wrap:wrap;">
        <button class="btn" id="btn-define-cancel">Cancel</button>
        <button class="btn" id="btn-define-edit-wagons">🎛 Alter Wagons (T)</button>
        <button class="btn" id="btn-define-edit-lines">Edit Stops in Lines (L)</button>
        <button class="btn btn-primary" id="btn-define-dispatch" ${line.stops.length < 2 ? 'disabled' : ''}>
          ${dispatchLabel}
        </button>
      </div>
    `;

    this.lineDefineBannerEl.querySelector('#btn-define-cancel')?.addEventListener('click', () => {
      this.definingLineForTrainId = null;
      this.addingStopToLineId = null;
      this.renderLineDefineBanner();
      this.renderInspector();
    });
    this.lineDefineBannerEl.querySelector('#btn-define-edit-wagons')?.addEventListener('click', () => {
      this.composerTrainId = train.id;
      this.definingLineForTrainId = null;
      this.activeDrawer = 'fleet';
      this.renderLineDefineBanner();
      this.renderDrawer();
      this.renderDock();
    });
    this.lineDefineBannerEl.querySelector('#btn-define-edit-lines')?.addEventListener('click', () => {
      this.definingLineForTrainId = null;
      this.activeDrawer = 'lines';
      this.renderLineDefineBanner();
      this.renderDrawer();
      this.renderDock();
    });
    this.lineDefineBannerEl.querySelectorAll('[data-define-rm-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number((el as HTMLElement).dataset.defineRmWag);
        const prevWagon = train.wagons[idx] ? { ...train.wagons[idx] } : null;
        const res = removeWagonFromTrain(this.state, train.id, idx);
        if (res.ok) {
          if (prevWagon && res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_train_wagon',
              label: `Scrap ${WAGON_SPECS[prevWagon.type].label} from ${train.name}`,
              trainId: train.id,
              wagonIndex: idx,
              prevWagon,
              refundGiven: { ...res.refund },
              returnedCargo: res.returnedCargo,
              returnedAmount: res.returnedAmount,
            });
          }
          this.cb.onPlaySound('build');
          this.renderLineDefineBanner();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.lineDefineBannerEl.querySelectorAll('[data-define-add-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const wt = (el as HTMLElement).dataset.defineAddWag as WagonType;
        const res = addWagonToTrain(this.state, train.id, wt);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.renderLineDefineBanner();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.lineDefineBannerEl.querySelector('#btn-define-fix-wagons')?.addEventListener('click', () => {
      if (train.wagons.length === 0) {
        for (let i = 0; i < 2; i++) {
          const r = addWagonToTrain(this.state, train.id, rec.recommendedWagon);
          if (!r.ok) {
            if (r.reason) this.pushToast(r.reason);
            break;
          }
        }
      } else {
        for (let i = 0; i < train.wagons.length; i++) {
          const r = replaceTrainWagon(this.state, train.id, i, rec.recommendedWagon);
          if (!r.ok) {
            if (r.reason) this.pushToast(r.reason);
            break;
          }
        }
      }
      this.cb.onPlaySound('build');
      this.pushToast(`Updated ${train.name} wagons to ${WAGON_SPECS[rec.recommendedWagon].label}s!`);
      this.renderLineDefineBanner();
      this.renderInspector();
    });
    this.lineDefineBannerEl.querySelectorAll('[data-define-quick-stop]').forEach((el) => {
      el.addEventListener('click', () => {
        const bldId = (el as HTMLElement).dataset.defineQuickStop!;
        const prevLinesJson = JSON.stringify(this.state.lines);
        const res = addStopToExistingLine(this.state, line.id, bldId);
        if (res.ok) {
          this.cb.onRecordUndo({ kind: 'lines_change', label: `Add stop to ${line.name}`, prevLinesJson });
          this.cb.onPlaySound('build');
          this.renderLineDefineBanner();
          this.cb.onFocusLine(line.id);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.lineDefineBannerEl.querySelector('#btn-define-dispatch')?.addEventListener('click', () => {
      if (train.parkedInYard) {
        const res = dispatchTrainFromYard(this.state, train.id, line.id);
        if (!res.ok && res.reason) {
          this.pushToast(res.reason);
          return;
        }
        this.cb.onTrainLaunched(train.id);
      } else {
        train.lineId = line.id;
        train.currentStopIndex = 0;
        train.path = [];
        train.status = 'running';
      }
      this.definingLineForTrainId = null;
      this.addingStopToLineId = null;
      this.cb.onPlaySound('whistle');
      this.cb.onFocusLine(line.id);
      this.pushToast(`Dispatched ${train.name} on ${line.name}!`);
      this.renderLineDefineBanner();
      this.renderHint();
      this.renderInspector();
      this.renderDock();
    });
  }

  private renderLinesDrawer(): void {
    const lines = Object.values(this.state.lines).reverse();
    const idleTrains = Object.values(this.state.trains).filter((t) => !t.lineId);
    const rwHexes = getRailworksConnectedHexes(this.state);
    const hub = getHubStopBuilding(this.state);
    const firstConnectedStop =
      lines.length === 0 && hub
        ? Object.values(this.state.buildings).find(
            (b) => b.id !== hub.id && b.type === 'train_stop' && rwHexes.has(b.hexKey)
          ) ?? null
        : null;

    const quickStartCard = firstConnectedStop
      ? `<div class="card" style="border-color:var(--accent-gold);background:rgba(184,142,70,0.14);">
           <div style="font-weight:700;color:var(--accent-gold);margin-bottom:4px;">Ready to Start First Line</div>
           <div class="muted" style="margin-bottom:6px;">Link ${hub!.name} ↔ ${firstConnectedStop.name}${idleTrains[0] ? ` and dispatch ${idleTrains[0].name}` : ''}.</div>
           <button class="btn btn-primary" id="btn-quickstart-first-line" style="width:100%;">
             ▶ Create First Line${idleTrains[0] ? ` &amp; Start ${idleTrains[0].name}` : ''}
           </button>
         </div>`
      : '';

    const addingInfo = this.addingStopToLineId
      ? `<div class="card" style="border-color:var(--accent-gold);background:rgba(184,142,70,0.16);">
           <div class="row" style="gap:8px;align-items:center;">
             <strong style="flex:1;">Click Stops on the Map to Start Transporting</strong>
             <button class="btn btn-primary" id="btn-cancel-add-stop" style="flex-shrink:0;">Done Picking</button>
           </div>
         </div>`
      : '';

    this.drawerEl.innerHTML = `
      <div class="drawer-header">
        <span class="drawer-title">Train Lines</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-primary" id="btn-new-line">+ New Line</button>
          <button class="btn" id="btn-close-drawer">✕</button>
        </div>
      </div>
      ${quickStartCard}
      ${addingInfo}
      ${lines
        .map((line) => {
          const diag = diagnoseLineConnectivity(this.state, line);
          const flowDiag = diag.ok ? diagnoseLineCargoFlow(this.state, line) : { ok: true, fixable: false };
          const assignedTrains = Object.values(this.state.trains).filter((t) => t.lineId === line.id);
          const fmtTrainLoad = (t: TrainState) => {
            const items = t.wagons
              .filter((w) => w.cargo && w.amount > 0.5)
              .map((w) => `${Math.round(w.amount)} ${w.cargo}`);
            return `${t.name} [${items.length > 0 ? items.join(', ') : 'Empty'}]`;
          };
          const describeStopFlow = (st: (typeof line.stops)[number]): string => {
            const prof = getStationCargoProfile(this.state, st.hexKey);
            const fmtList = (items: CargoType[]) =>
              items.length > 0 ? items.map((c) => c.charAt(0).toUpperCase() + c.slice(1)).join(', ') : 'None';
            if (st.action === 'refuel') return `${prof.label}: Coal & Water Refuel`;
            if (st.cargoFilter !== 'any') {
              const cName = st.cargoFilter.charAt(0).toUpperCase() + st.cargoFilter.slice(1);
              return st.action === 'load'
                ? `${prof.label}: Loads ${cName}`
                : st.action === 'unload'
                  ? `${prof.label}: Unloads ${cName}`
                  : `${prof.label}: Auto In/Out (${cName})`;
            }
            if (st.action === 'load') return `${prof.label}: Loads ${fmtList(prof.outputs)}`;
            if (st.action === 'unload') return `${prof.label}: Unloads ${fmtList(prof.inputs)}`;
            if (prof.role === 'hub') return `${prof.label}: Unloads freight · Loads downstream inputs`;
            return `${prof.label}: Unloads ${fmtList(prof.inputs)} · Loads ${fmtList(prof.outputs)}`;
          };
          const isAdv = this.advancedLineIds.has(line.id);
          const stopsHtml = line.stops
            .map((st, idx) => {
              const bld = this.state.buildings[st.buildingId];
              const prof = getStationCargoProfile(this.state, st.hexKey);
              const rawName = bld?.name ?? st.hexKey;
              const displayName =
                rawName.startsWith('Train Stop #') && prof.label && prof.label !== rawName
                  ? `${rawName} (${prof.label})`
                  : rawName;
              const advSelects = isAdv
                ? `<div class="row" style="margin-top:4px;gap:4px;">
                     <select data-line="${line.id}" data-stop-idx="${idx}" data-field="action" style="flex:1;">
                       <option value="both" ${st.action === 'both' ? 'selected' : ''}>Smart Auto (In/Out)</option>
                       <option value="load" ${st.action === 'load' ? 'selected' : ''}>Load Only</option>
                       <option value="unload" ${st.action === 'unload' ? 'selected' : ''}>Unload Only</option>
                       <option value="refuel" ${st.action === 'refuel' ? 'selected' : ''}>Refuel Only</option>
                     </select>
                     <select data-line="${line.id}" data-stop-idx="${idx}" data-field="cargo" style="flex:1;">
                       <option value="any" ${st.cargoFilter === 'any' ? 'selected' : ''}>Auto</option>
                       <option value="coal" ${st.cargoFilter === 'coal' ? 'selected' : ''}>Coal</option>
                       <option value="iron" ${st.cargoFilter === 'iron' ? 'selected' : ''}>Ore (Iron)</option>
                       <option value="timber" ${st.cargoFilter === 'timber' ? 'selected' : ''}>Wood (Timber)</option>
                       <option value="water" ${st.cargoFilter === 'water' ? 'selected' : ''}>Water</option>
                       <option value="passengers" ${st.cargoFilter === 'passengers' ? 'selected' : ''}>Passengers</option>
                       <option value="livestock" ${st.cargoFilter === 'livestock' ? 'selected' : ''}>Cattle (Livestock)</option>
                     </select>
                   </div>`
                : '';
              return `
                <div draggable="true" data-stop-row="${line.id}:${idx}" style="margin-top:6px;padding:5px 7px;border-radius:5px;background:rgba(112,79,36,0.09);border:1px solid rgba(112,79,36,0.18);">
                  <div class="row" style="font-size:12px;gap:4px;align-items:flex-start;">
                    <span data-focus-stop="${st.hexKey}" title="Click to focus on map · Drag or use ▲▼ to reorder" style="flex:1;font-weight:700;line-height:1.25;word-break:break-word;cursor:pointer;color:#2c1e12;">⋮ ${idx + 1}. ${displayName}</span>
                    <div style="display:flex;gap:3px;flex-shrink:0;">
                      <button class="btn" data-move-stop="${line.id}:${idx}:-1" style="padding:1px 5px;font-size:10px;" title="Move stop earlier" ${idx === 0 ? 'disabled' : ''}>▲</button>
                      <button class="btn" data-move-stop="${line.id}:${idx}:1" style="padding:1px 5px;font-size:10px;" title="Move stop later" ${idx === line.stops.length - 1 ? 'disabled' : ''}>▼</button>
                      <button class="btn btn-danger" data-del-stop="${line.id}:${idx}" style="padding:1px 6px;font-size:10px;" title="Remove stop">✕</button>
                    </div>
                  </div>
                  ${advSelects}
                  <div class="muted" style="font-size:10px;margin-top:3px;padding-left:8px;">↳ ${describeStopFlow(st)}</div>
                </div>
              `;
            })
            .join('');

          const isAddingTarget = this.addingStopToLineId === line.id;
          const delArmed = this.isDuplicateArmed(`del-line:${line.id}`);
          return `
            <div class="card" style="${!flowDiag.ok ? 'border-color:var(--accent-red);' : isAddingTarget ? 'border-color:var(--accent-gold);' : ''}">
              <div class="row" style="gap:6px;">
                <div style="display:flex;align-items:center;gap:6px;flex:1;min-width:0;">
                  <span style="width:11px;height:11px;border-radius:50%;background:${line.color};display:inline-block;flex-shrink:0;"></span>
                  <strong style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${line.name}</strong>
                </div>
                <button class="btn ${isAdv ? 'active' : ''}" data-toggle-line-adv="${line.id}" style="padding:1px 6px;font-size:10px;" title="Toggle manual Load/Unload and Cargo filters">⚙ Filters</button>
                <span style="font-size:10px;font-weight:700;color:${!diag.ok || !flowDiag.ok ? 'var(--accent-red)' : 'var(--accent-green)'};">
                  ${!diag.ok ? `⚠ ${diag.reason}` : !flowDiag.ok ? '⚠ Cargo Clogged' : '✓ Ready'}
                </span>
                <button class="btn btn-danger" data-delete-line="${line.id}" style="padding:1px 6px;font-size:10px;" title="${assignedTrains.length > 0 ? 'Delete line and unassign its trains' : 'Delete line'}">${delArmed ? 'Confirm ✕' : '🗑'}</button>
              </div>
              ${
                !flowDiag.ok
                  ? (() => {
                      const rec = getLineWagonRecommendation(this.state, line, flowDiag.blockedCargo);
                      const isMissingWag = flowDiag.issueKind === 'missing_wagon_type';
                      const canSwitchWags = assignedTrains.length > 0 && isWagonUnlocked(this.state, rec.recommendedWagon).ok;
                      return `<div style="margin-top:5px;padding:6px;border-radius:5px;background:rgba(164,48,34,0.12);border:1px solid rgba(178,52,34,0.4);font-size:11px;">
                                <div style="color:#6c1d14;font-weight:700;">Cargo Flow Bottleneck</div>
                                <div style="color:#4a1d17;margin-top:2px;">${flowDiag.summary}</div>
                                ${
                                  flowDiag.fixable
                                    ? `<button class="btn btn-primary" data-fix-line-flow="${line.id}" style="width:100%;margin-top:5px;">🔧 Auto-Fix Line Filters &amp; Route</button>`
                                    : ''
                                }
                                ${
                                  isMissingWag && assignedTrains.length > 0
                                    ? `<div class="row" style="gap:4px;margin-top:5px;">
                                         ${
                                           canSwitchWags
                                             ? `<button class="btn btn-primary" data-switch-line-wagons="${line.id}" style="flex:1;">🔄 Switch Wagons → ${WAGON_SPECS[rec.recommendedWagon].label}s</button>`
                                             : ''
                                         }
                                         <button class="btn" data-open-train-wagons="${assignedTrains[0].id}" style="flex:1;">🎛 Trains HQ (T)</button>
                                       </div>`
                                    : ''
                                }
                              </div>`;
                    })()
                  : ''
              }
              ${stopsHtml || '<div class="muted" style="margin-top:4px;">No stops yet. Click + Add Stop then click stops on the map.</div>'}
              <div class="muted" style="margin-top:5px;">Trains: ${assignedTrains.map(fmtTrainLoad).join(' · ') || 'None assigned'}</div>
              ${
                assignedTrains.some(
                  (t) =>
                    !t.parkedInYard &&
                    !t.returningToYardId &&
                    (t.status === 'waiting_signal' || t.status === 'no_route' || t.status === 'stalled_coal' || t.status === 'stalled_water')
                )
                  ? (() => {
                      const blockedTrain = assignedTrains.find(
                        (t) =>
                          !t.parkedInYard &&
                          !t.returningToYardId &&
                          (t.status === 'waiting_signal' || t.status === 'no_route' || t.status === 'stalled_coal' || t.status === 'stalled_water')
                      )!;
                      return `<div class="row" style="margin-top:5px;gap:4px;">
                                <button class="btn" data-line-return-yard="${blockedTrain.id}" style="flex:1;font-size:10px;">🏠 Return ${blockedTrain.name} to Yard (Unclog)</button>
                              </div>`;
                    })()
                  : ''
              }
              <div class="row" style="margin-top:6px;gap:4px;">
                <button class="btn" data-add-stop="${line.id}" style="flex:1;">+ Add Stop</button>
                ${line.stops.length >= 3 ? `<button class="btn" data-optimize-line="${line.id}" title="Sort stations by shortest geographic loop">↕ Auto-Order</button>` : ''}
                ${
                  diag.ok && assignedTrains.length === 0 && idleTrains.length > 0
                    ? `<button class="btn btn-primary" data-assign-idle-line="${line.id}" style="flex:1;">▶ Assign ${idleTrains[0].name}</button>`
                    : assignedTrains.length > 0
                      ? `<button class="btn" data-open-train-wagons="${assignedTrains[0].id}" style="flex:1;">🎛 Edit ${assignedTrains[0].name}</button>`
                      : `<button class="btn" data-buy-for-line="${line.id}" style="flex:1;">Manufacture Train →</button>`
                }
              </div>
            </div>
          `;
        })
        .join('')}
    `;

    this.bindUnblockButtons(this.drawerEl);
    this.drawerEl.querySelector('#btn-close-drawer')!.addEventListener('click', () => this.toggleDrawer('none'));
    this.drawerEl.querySelectorAll('[data-toggle-line-adv]').forEach((el) => {
      el.addEventListener('click', () => {
        const lid = (el as HTMLElement).dataset.toggleLineAdv!;
        if (this.advancedLineIds.has(lid)) this.advancedLineIds.delete(lid);
        else this.advancedLineIds.add(lid);
        this.renderLinesDrawer();
      });
    });
    this.drawerEl.querySelector('#btn-quickstart-first-line')?.addEventListener('click', () => {
      if (!firstConnectedStop) return;
      const created = this.ensureLineForStop(firstConnectedStop);
      if (!created) return;
      if (idleTrains[0]) {
        const tr = idleTrains[0];
        tr.lineId = created.lineId;
        tr.currentStopIndex = 0;
        tr.path = [];
        tr.status = 'running';
        this.pushToast(`Started ${tr.name} on ${this.state.lines[created.lineId]?.name ?? 'first line'}!`);
      } else {
        this.pushToast(`Created line "${this.state.lines[created.lineId]?.name ?? 'Line'}"!`);
      }
      this.cb.onPlaySound('whistle');
      this.renderHint();
      this.renderDrawer();
      this.renderInspector();
    });
    this.drawerEl.querySelectorAll('[data-assign-idle-line]').forEach((el) => {
      el.addEventListener('click', () => {
        const lineId = (el as HTMLElement).dataset.assignIdleLine!;
        const tr = idleTrains[0];
        if (!tr) return;
        tr.lineId = lineId;
        tr.currentStopIndex = 0;
        tr.path = [];
        tr.status = 'running';
        this.cb.onPlaySound('whistle');
        this.pushToast(`Assigned ${tr.name} to ${this.state.lines[lineId]?.name ?? 'line'}!`);
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
      });
    });
    this.drawerEl.querySelector('#btn-new-line')!.addEventListener('click', () => {
      const prevLinesJson = JSON.stringify(this.state.lines);
      const l = createTrainLine(this.state);
      this.cb.onRecordUndo({ kind: 'lines_change', label: `Create ${l.name}`, prevLinesJson });
      this.addingStopToLineId = l.id;
      this.setTool('select');
      this.renderDrawer();
      this.drawerEl.scrollTop = 0;
      this.pushToast(`Created "${l.name}" — click stations on the map to add stops!`);
    });
    this.drawerEl.querySelectorAll('[data-delete-line]').forEach((el) => {
      el.addEventListener('click', () => {
        const lid = (el as HTMLElement).dataset.deleteLine!;
        const line = this.state.lines[lid];
        if (!line) return;
        const assignedCount = Object.values(this.state.trains).filter((t) => t.lineId === lid).length;
        const dupKey = `del-line:${lid}`;
        if (assignedCount > 0 && !this.isDuplicateArmed(dupKey)) {
          this.armDuplicate(dupKey);
          this.renderLinesDrawer();
          this.pushToast(`${line.name} has ${assignedCount} train(s) — click "Confirm ✕" to delete line and unassign them.`);
          return;
        }
        this.clearArmedDuplicate();
        const prevLinesJson = JSON.stringify(this.state.lines);
        this.cb.onRecordUndo({ kind: 'lines_change', label: `Delete ${line.name}`, prevLinesJson });
        const res = deleteTrainLine(this.state, lid);
        if (this.addingStopToLineId === lid) this.addingStopToLineId = null;
        if (this.composeLineId === lid) this.composeLineId = '';
        if (this.definingLineForTrainId && this.state.trains[this.definingLineForTrainId]?.lineId === null) {
          this.definingLineForTrainId = null;
        }
        this.cb.onPlaySound('build');
        if (res.ok) {
          this.pushToast(
            `Deleted line "${res.lineName}"${res.unassignedCount > 0 ? ` (${res.unassignedCount} train(s) unassigned)` : ''}`
          );
        }
        this.renderLineDefineBanner();
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
      });
    });
    this.drawerEl.querySelector('#btn-cancel-add-stop')?.addEventListener('click', () => {
      this.addingStopToLineId = null;
      this.renderDrawer();
    });
    this.drawerEl.querySelectorAll('[data-add-stop]').forEach((el) => {
      el.addEventListener('click', () => {
        this.addingStopToLineId = (el as HTMLElement).dataset.addStop!;
        this.setTool('select');
        this.renderDrawer();
      });
    });
    this.drawerEl.querySelectorAll('[data-buy-for-line]').forEach((el) => {
      el.addEventListener('click', () => {
        this.openFleetForLine((el as HTMLElement).dataset.buyForLine!);
      });
    });
    this.drawerEl.querySelectorAll('[data-switch-line-wagons]').forEach((el) => {
      el.addEventListener('click', () => {
        this.switchLineTrainsWagons((el as HTMLElement).dataset.switchLineWagons!);
      });
    });
    this.drawerEl.querySelectorAll('[data-open-train-wagons]').forEach((el) => {
      el.addEventListener('click', () => {
        const tid = (el as HTMLElement).dataset.openTrainWagons!;
        this.composerTrainId = tid;
        this.hqSelection = { kind: 'train', trainId: tid };
        this.activeDrawer = 'fleet';
        this.renderDrawer();
        this.renderDock();
      });
    });
    this.drawerEl.querySelectorAll('[data-line-return-yard]').forEach((el) => {
      el.addEventListener('click', () => {
        const tid = (el as HTMLElement).dataset.lineReturnYard!;
        const tr = this.state.trains[tid];
        if (!tr) return;
        const res = sendTrainToYard(this.state, tr.id);
        if (res.ok) {
          this.cb.onPlaySound('whistle');
          this.pushToast(
            res.parkedImmediately
              ? `Parked ${tr.name} in ${res.yardName}!`
              : `${tr.name} routing safely back to ${res.yardName} to clear traffic!`
          );
        } else if (res.canRecall) {
          parkTrainInYard(this.state, tr.id, res.yardId, true);
          this.cb.onPlaySound('build');
          this.pushToast(`Recalled ${tr.name} back to ${res.yardName}!`);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
        this.renderDrawer();
        this.renderInspector();
        this.renderDock();
      });
    });
    this.drawerEl.querySelectorAll('[data-launch-shuttle]').forEach((el) => {
      el.addEventListener('click', () => {
        const lineId = (el as HTMLElement).dataset.launchShuttle!;
        const line = this.state.lines[lineId];
        if (!line) return;
        const existingTrains = Object.values(this.state.trains).filter((t) => t.lineId === lineId);
        const dupKey = `shuttle:${lineId}`;
        if (existingTrains.length > 0 && !this.isDuplicateArmed(dupKey)) {
          this.armDuplicate(dupKey);
          this.pushToast(`${line.name} already has ${existingTrains.length} train(s). Click once more to add an extra copy.`);
          return;
        }
        this.clearArmedDuplicate();
        const needsFlatbed = line.stops.some((s) => s.cargoFilter === 'timber');
        const hasWater = line.stops.some((s) => s.cargoFilter === 'water');
        const hasPass = line.stops.some((s) => s.cargoFilter === 'passengers');
        const hasLivestock = line.stops.some((s) => s.cargoFilter === 'livestock');
        const wagons: WagonType[] = hasPass
          ? ['coach', 'coach']
          : hasLivestock && (this.state.currentEraIndex ?? 0) >= 3
            ? ['livestock', 'livestock']
            : needsFlatbed
              ? ['flatbed', 'flatbed']
              : hasWater
                ? ['tanker', 'tanker']
                : ['hopper', 'hopper'];
        const bestLoco: LocoType = getBestUnlockedLoco(this.state);
        const cost = computeTrainComposeCost(bestLoco, wagons);
        const res = buildTrainAtDepot(this.state, this.findDispatchDepotId(line.stops[0]?.hexKey) ?? this.state.railworksId, bestLoco, wagons, line.id);
        if (res.ok && res.train) {
          this.cb.onRecordUndo({
            kind: 'build_train',
            label: `Launch ${res.train.name}`,
            trainId: res.train.id,
            cost,
          });
          this.cb.onPlaySound('whistle');
          this.pushToast(`Launched ${res.train.name} on ${line.name}!`);
          this.renderDrawer();
          this.cb.onTrainLaunched(res.train.id);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.drawerEl.querySelectorAll('select[data-line]').forEach((el) => {
      el.addEventListener('change', () => {
        const sel = el as HTMLSelectElement;
        const line = this.state.lines[sel.dataset.line!];
        const idx = Number(sel.dataset.stopIdx);
        if (!line || !line.stops[idx]) return;
        if (sel.dataset.field === 'action') {
          line.stops[idx].action = sel.value as 'load' | 'unload' | 'both' | 'refuel';
        } else {
          line.stops[idx].cargoFilter = sel.value as CargoType | 'any';
        }
        this.renderLinesDrawer();
      });
    });
    this.drawerEl.querySelectorAll('[data-fix-line-flow]').forEach((el) => {
      el.addEventListener('click', () => {
        const lid = (el as HTMLElement).dataset.fixLineFlow!;
        const line = this.state.lines[lid];
        const prevLinesJson = JSON.stringify(this.state.lines);
        const res = fixLineCargoFlow(this.state, lid);
        if (res.ok) {
          this.cb.onRecordUndo({
            kind: 'lines_change',
            label: `Auto-fix ${line?.name ?? 'line'} cargo flow`,
            prevLinesJson,
          });
          this.cb.onPlaySound('whistle');
          this.pushToast(res.changes[0] ?? 'Fixed line cargo flow!');
          this.cb.onFocusLine(lid);
        }
        this.renderHint();
        this.renderLinesDrawer();
      });
    });
    this.drawerEl.querySelectorAll('[data-focus-stop]').forEach((el) => {
      el.addEventListener('click', () => {
        const hk = (el as HTMLElement).dataset.focusStop!;
        this.selectHex(hk);
        this.cb.onFocusHex(hk, true);
      });
    });
    this.drawerEl.querySelectorAll('[data-move-stop]').forEach((el) => {
      el.addEventListener('click', () => {
        const [lid, idxStr, deltaStr] = (el as HTMLElement).dataset.moveStop!.split(':');
        const fromIdx = Number(idxStr);
        const toIdx = fromIdx + Number(deltaStr);
        const line = this.state.lines[lid];
        if (!line) return;
        const prevLinesJson = JSON.stringify(this.state.lines);
        if (moveLineStop(this.state, lid, fromIdx, toIdx)) {
          this.cb.onRecordUndo({ kind: 'lines_change', label: `Reorder stops on ${line.name}`, prevLinesJson });
          this.cb.onFocusLine(lid);
          this.renderLinesDrawer();
          this.renderHint();
        }
      });
    });
    this.drawerEl.querySelectorAll('[data-optimize-line]').forEach((el) => {
      el.addEventListener('click', () => {
        const lid = (el as HTMLElement).dataset.optimizeLine!;
        const line = this.state.lines[lid];
        if (!line) return;
        const prevLinesJson = JSON.stringify(this.state.lines);
        if (optimizeLineStopOrder(this.state, lid)) {
          this.cb.onRecordUndo({ kind: 'lines_change', label: `Auto-order ${line.name}`, prevLinesJson });
          this.pushToast(`Ordered stops along ${line.name}`);
          this.cb.onFocusLine(lid);
          this.renderLinesDrawer();
        }
      });
    });
    this.drawerEl.querySelectorAll('[data-stop-row]').forEach((el) => {
      const row = el as HTMLElement;
      row.addEventListener('dragstart', (ev) => {
        const [lid, idxStr] = row.dataset.stopRow!.split(':');
        this.dragStopInfo = { lineId: lid, fromIndex: Number(idxStr) };
        row.style.opacity = '0.5';
        if (ev instanceof DragEvent && ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', row.dataset.stopRow!);
        }
      });
      row.addEventListener('dragend', () => {
        row.style.opacity = '1';
        this.dragStopInfo = null;
      });
      row.addEventListener('dragover', (ev) => {
        const [lid] = row.dataset.stopRow!.split(':');
        if (this.dragStopInfo && this.dragStopInfo.lineId === lid) {
          ev.preventDefault();
          row.style.outline = '1px solid var(--accent-gold)';
        }
      });
      row.addEventListener('dragleave', () => {
        row.style.outline = '';
      });
      row.addEventListener('drop', (ev) => {
        ev.preventDefault();
        row.style.outline = '';
        const [lid, toIdxStr] = row.dataset.stopRow!.split(':');
        if (!this.dragStopInfo || this.dragStopInfo.lineId !== lid) return;
        const toIdx = Number(toIdxStr);
        const fromIdx = this.dragStopInfo.fromIndex;
        this.dragStopInfo = null;
        if (fromIdx === toIdx) return;
        const line = this.state.lines[lid];
        if (!line) return;
        const prevLinesJson = JSON.stringify(this.state.lines);
        if (moveLineStop(this.state, lid, fromIdx, toIdx)) {
          this.cb.onRecordUndo({ kind: 'lines_change', label: `Reorder stops on ${line.name}`, prevLinesJson });
          this.cb.onFocusLine(lid);
          this.renderLinesDrawer();
        }
      });
    });
    this.drawerEl.querySelectorAll('[data-del-stop]').forEach((el) => {
      el.addEventListener('click', () => {
        const [lid, idxStr] = (el as HTMLElement).dataset.delStop!.split(':');
        const line = this.state.lines[lid];
        if (line) {
          const prevLinesJson = JSON.stringify(this.state.lines);
          line.stops.splice(Number(idxStr), 1);
          this.cb.onRecordUndo({ kind: 'lines_change', label: `Remove stop from ${line.name}`, prevLinesJson });
          this.renderDrawer();
        }
      });
    });
  }

  private renderFleetDrawer(): void {
    const prevTrainsScroll = this.drawerEl.querySelector('.hq-trains-scroll')?.scrollTop ?? 0;
    const prevSpareScroll = this.drawerEl.querySelector('.hq-spare-dock')?.scrollTop ?? 0;
    const prevDetailScroll = this.drawerEl.querySelector('.hq-detail-pane')?.scrollTop ?? 0;
    ensurePermanentEngineWorks(this.state);
    const trainsList = Object.values(this.state.trains).reverse();
    const lines = Object.values(this.state.lines);
    const yardCap = getYardCapacity(this.state);
    const spareWagons = this.state.yardWagons ?? [];
    const unlockedLocos = getUnlockedLocos(this.state);
    const unlockedWagons = (['hopper', 'flatbed', 'coach', 'livestock', 'tanker', 'boxcar'] as WagonType[]).filter(
      (wt) => isWagonUnlocked(this.state, wt).ok
    );
    if (!unlockedWagons.includes(this.hqOrderWagonType)) {
      this.hqOrderWagonType = unlockedWagons[0] ?? 'hopper';
    }
    if (!unlockedLocos.includes(this.hqOrderLocoType)) {
      this.hqOrderLocoType = unlockedLocos[unlockedLocos.length - 1] ?? 'penydarren_1804';
    }

    // Normalize active train and HQ selection
    if (!this.composerTrainId || !this.state.trains[this.composerTrainId]) {
      this.composerTrainId =
        (this.selectedTrainId && this.state.trains[this.selectedTrainId]?.id) || trainsList[0]?.id || null;
    }
    if (this.hqSelection) {
      if (this.hqSelection.kind === 'train' && !this.state.trains[this.hqSelection.trainId]) {
        this.hqSelection = null;
      } else if (this.hqSelection.kind === 'wagon') {
        const st = this.state.trains[this.hqSelection.trainId];
        if (!st || !st.wagons[this.hqSelection.wagonIndex]) {
          this.hqSelection = st ? { kind: 'train', trainId: st.id } : null;
        }
      } else if (this.hqSelection.kind === 'spare' && !spareWagons[this.hqSelection.spareIndex]) {
        this.hqSelection = null;
      }
    }
    if (!this.hqSelection && this.composerTrainId && this.state.trains[this.composerTrainId]) {
      this.hqSelection = { kind: 'train', trainId: this.composerTrainId };
    }
    const targetTrainId =
      this.hqSelection?.kind === 'train'
        ? this.hqSelection.trainId
        : this.hqSelection?.kind === 'wagon'
          ? this.hqSelection.trainId
          : this.composerTrainId;
    const targetTrain = targetTrainId ? this.state.trains[targetTrainId] ?? null : null;

    // Fleet-wide aggregates
    let totalFleetBookValue = 0;
    let totalFleetEstDay = 0;
    let totalFleetActDay = 0;
    const trainTelemMap = new Map<
      string,
      ReturnType<typeof getTrainTelemetry> & {
        estEarningsPerDay: number;
        tractivePower: number;
        gradeSpeed: number;
        rangeMin: number;
      }
    >();
    for (const tr of trainsList) {
      const tm = getTrainTelemetry(this.state, tr);
      const perf = evaluateConsistPerformance(
        this.state,
        {
          locoType: tr.locoType,
          wagons: tr.wagons.map((w) => w.type),
          boilerLevel: tr.boilerLevel,
          tenderLevel: tr.tenderLevel,
          brakeLevel: tr.brakeLevel,
          condition: tr.condition,
          polished: tr.polished,
        },
        tr.lineId
      );
      const estEarningsPerDay = Math.round(perf.incomePerMin);
      trainTelemMap.set(tr.id, {
        ...tm,
        estEarningsPerDay,
        tractivePower: perf.tractivePower,
        gradeSpeed: perf.gradeSpeed,
        rangeMin: perf.rangeMin,
      });
      totalFleetBookValue += tm.totalBookValue;
      totalFleetEstDay += estEarningsPerDay;
      totalFleetActDay += tm.actualEarningsPerDay;
    }
    for (const swt of spareWagons) {
      totalFleetBookValue += WAGON_SPECS[swt].cost.cash;
    }
    const activeCount = trainsList.filter((t) => !t.parkedInYard).length;
    const parkedCount = trainsList.filter((t) => Boolean(t.parkedInYard)).length;
    const cloggedTrafficCount = trainsList.filter(
      (t) =>
        !t.parkedInYard &&
        (t.status === 'waiting_signal' ||
          t.status === 'no_route' ||
          t.status === 'stalled_coal' ||
          t.status === 'stalled_water')
    ).length;

    const wagonOrderCost = WAGON_SPECS[this.hqOrderWagonType].cost;
    const wagonImport = getCashImportQuote(this.state, wagonOrderCost);
    const wagonCashFallback = wagonOrderCost.cash + wagonImport.totalCash;
    const canAffordWagonMats = canAffordCost(this.state, wagonOrderCost).ok;
    const canAffordWagon = canAffordWagonMats || this.state.cash >= wagonCashFallback;
    const coupleBlockedByLen = !targetTrain || targetTrain.wagons.length >= 5;

    const locoOrderCost = LOCO_SPECS[this.hqOrderLocoType].cost;
    const locoImport = getCashImportQuote(this.state, locoOrderCost);
    const locoCashFallback = locoOrderCost.cash + locoImport.totalCash;
    const canAffordLocoMats = canAffordCost(this.state, locoOrderCost).ok;
    const canAffordLoco = canAffordLocoMats || this.state.cash >= locoCashFallback;
    const stallsFull = yardCap.usedLocoStalls >= yardCap.maxLocoStalls;

    const getDefaultWagonsForLoco = (lt: LocoType): WagonType[] => {
      if (trainsList.length === 0) return ['hopper', 'flatbed'];
      const townCount = Object.values(this.state.buildings).filter((b) => b.type === 'town').length;
      if ((lt === 'rocket_1829' || lt === 'pacific_462' || lt === 'american_440') && townCount >= 2 && isWagonUnlocked(this.state, 'coach').ok) {
        return ['coach', 'coach'];
      }
      return ['hopper', 'hopper'];
    };
    const commissionWagons = getDefaultWagonsForLoco(this.hqOrderLocoType);
    const commissionCost = computeTrainComposeCost(this.hqOrderLocoType, commissionWagons);
    const commissionImport = getCashImportQuote(this.state, commissionCost);
    const commissionCashTotal = commissionCost.cash + commissionImport.totalCash;
    const canAffordCommissionMats = canAffordCost(this.state, commissionCost).ok;
    const canAffordCommission = canAffordCommissionMats || this.state.cash >= commissionCashTotal;
    const starterCost = computeTrainComposeCost('penydarren_1804', ['hopper', 'flatbed']);
    const starterImport = getCashImportQuote(this.state, starterCost);
    const starterCashTotal = starterCost.cash + starterImport.totalCash;
    const canAffordStarterMats = canAffordCost(this.state, starterCost).ok;
    const canAffordStarter = canAffordStarterMats || this.state.cash >= starterCashTotal;

    const getStatusChip = (tr: TrainState): { text: string; bg: string; fg: string } => {
      if (tr.parkedInYard) return { text: '🏠 In Yard', bg: 'rgba(124,76,16,0.14)', fg: '#6e4510' };
      if (tr.returningToYardId) return { text: '🏠 Returning', bg: 'rgba(188,128,32,0.2)', fg: '#7c4c10' };
      if (tr.status === 'stalled_coal' || tr.status === 'stalled_water' || tr.status === 'no_route') {
        return {
          text: tr.status === 'no_route' ? '⚠ No Route' : '⚠ Stalled',
          bg: 'rgba(176,46,34,0.16)',
          fg: '#8f2217',
        };
      }
      if (tr.status === 'waiting_signal') return { text: '🟡 Signal Hold', bg: 'rgba(188,128,32,0.18)', fg: '#7c4c10' };
      if (tr.lineId) return { text: '● Running', bg: 'rgba(43,102,63,0.15)', fg: '#1e5b34' };
      return { text: '⏸ Idle', bg: 'rgba(90,68,49,0.12)', fg: '#5a4431' };
    };

    const trainsHtml =
      trainsList.length > 0
        ? trainsList
            .map((tr) => {
              const tm = trainTelemMap.get(tr.id)!;
              const isRowSelected =
                (this.hqSelection?.kind === 'train' && this.hqSelection.trainId === tr.id) ||
                (this.hqSelection?.kind === 'wagon' && this.hqSelection.trainId === tr.id);
              const line = tr.lineId ? this.state.lines[tr.lineId] : null;
              const stChip = getStatusChip(tr);
              const wagonsHtml = tr.wagons
                .map((w, idx) => {
                  const wt = getWagonTelemetry(this.state, w);
                  const isWagSel =
                    this.hqSelection?.kind === 'wagon' &&
                    this.hqSelection.trainId === tr.id &&
                    this.hqSelection.wagonIndex === idx;
                  const fillPct = wt.capacity > 0 ? Math.min(1, w.amount / wt.capacity) : 0;
                  const loadLabel =
                    w.amount > 0.2 && w.cargo
                      ? `${Math.round(w.amount)} ${w.cargo} ($${wt.loadValue})`
                      : `Empty · ${wt.capacity}u`;
                  return `
                    <div class="hq-wagon-tile ${isWagSel ? 'is-selected' : ''}"
                         draggable="true"
                         data-hq-drag-train="${tr.id}:${idx}"
                         data-hq-drop-slot="${tr.id}:${idx}"
                         data-hq-select-wagon="${tr.id}:${idx}"
                         title="Click for weight &amp; value · Drag to reorder, move to another train, or drop in Spare Pool">
                      <button class="hq-scrap-x" data-hq-scrap-wagon="${tr.id}:${idx}" title="Scrap ${wt.label} (+$${wt.scrapCash} + materials)">✕</button>
                      ${renderWagonSvg(w.type, w.cargo, fillPct || 0.15, false)}
                      <strong style="font-size:10px;margin-top:2px;">#${idx + 1} ${wt.label.split(' ')[0]}</strong>
                      <span class="muted" style="font-size:9px;line-height:1.15;">${loadLabel}</span>
                      <div style="display:flex;gap:3px;width:100%;margin-top:3px;">
                        <span class="muted" style="font-size:9px;flex:1;text-align:left;">${Math.round(wt.totalWeight)}t</span>
                        <button class="btn" data-hq-pool-wagon="${tr.id}:${idx}" style="padding:0 5px;font-size:9px;" title="Send to Spare Pool (cargo safely returns to Millbrook)">↓ Pool</button>
                      </div>
                    </div>
                  `;
                })
                .join('');

              return `
                <div class="hq-train-row ${isRowSelected ? 'is-selected' : ''}"
                     data-hq-select-train="${tr.id}"
                     data-hq-drop-train="${tr.id}">
                  <div class="hq-train-head">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                      ${
                        isRowSelected
                          ? `<span style="padding:1px 6px;border-radius:4px;font-size:9px;font-weight:800;letter-spacing:0.03em;background:var(--accent-green);color:#fff;">● SELECTED</span>`
                          : ''
                      }
                      <strong style="font-size:13px;color:#241911;">${tr.name}${tr.polished ? ' ✨' : ''}</strong>
                      <span style="padding:1px 6px;border-radius:4px;font-size:10px;font-weight:700;background:${stChip.bg};color:${stChip.fg};">${stChip.text}</span>
                      ${
                        line
                          ? `<span style="padding:1px 6px;border-radius:4px;font-size:10px;border:1px solid ${line.color};color:#2c1e12;">● ${line.name}</span>`
                          : '<span class="muted" style="font-size:10px;">Unassigned</span>'
                      }
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;font-size:10px;flex-wrap:wrap;">
                      <span title="Book Value">$${tm.totalBookValue} val</span>
                      <span title="Total Weight vs Tractive Power">${Math.round(tm.totalWeight)}t / ${Math.round(tm.tractivePower)} pwr</span>
                      <strong style="color:var(--accent-green);" title="Estimated &amp; Actual Earnings per Day">Est $${tm.estEarningsPerDay}/d · Act $${tm.actualEarningsPerDay}/d</strong>
                    </div>
                  </div>
                  <div class="hq-wagon-strip">
                    <div class="hq-loco-badge" data-hq-select-train="${tr.id}">
                      ${renderLocoSvg(tr.locoType, tr.liveryColor, false)}
                      <strong style="margin-top:2px;">${LOCO_SPECS[tr.locoType].label.split(' ')[0]}</strong>
                      <span class="muted">${tr.wagons.length}/5 cars</span>
                    </div>
                    ${wagonsHtml}
                    ${
                      tr.wagons.length < 5
                        ? `<div class="coupling-slot-empty" style="min-width:84px;" data-hq-drop-slot="${tr.id}:${tr.wagons.length}">Drop wagon<br/>to couple</div>`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="card" style="max-width:460px;margin:16px auto;padding:18px;border:2px solid var(--border-brass);background:#fffaf0;">
             <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
               <div style="padding:8px;border-radius:6px;border:1px solid var(--border-brass);background:rgba(242,228,198,0.85);">
                 ${renderLocoSvg('penydarren_1804', undefined, false)}
               </div>
               <div>
                 <strong style="font-size:16px;color:#241911;">1804 Pen-y-darren Starter Train</strong>
                 <div class="muted" style="margin-top:2px;">Includes 1 Open Hopper (Coal/Ore) + 1 Flatbed (Wood) · Launches from Millbrook Engine Works</div>
               </div>
             </div>
             <div class="muted" style="margin-bottom:10px;">
               Cost: <strong>${this.formatCost(starterCost)}</strong>${!canAffordStarterMats && starterImport.totalUnits > 0 ? ` · Cash import option: <strong>$${starterCashTotal}</strong>` : ''}
             </div>
             <button class="btn btn-primary" id="hq-btn-buy-starter" style="width:100%;padding:10px 14px;font-size:14px;" ${!canAffordStarter ? 'disabled' : ''}>
               ${
                 canAffordStarterMats
                   ? `🚂 Buy Starter Train (${this.formatCost(starterCost)})`
                   : canAffordStarter
                     ? `🚂 Buy Starter Train with Cash ($${starterCashTotal})`
                     : `Need ${this.formatCost(starterCost)} (or $${starterCashTotal} cash)`
               }
             </button>
             ${!canAffordStarter ? this.renderShortageSupplyHtml(starterCost) : ''}
           </div>`;

    const spareHtml =
      spareWagons.length > 0
        ? spareWagons
            .map((wt, idx) => {
              const sp = WAGON_SPECS[wt];
              const scrapCash = Math.floor(sp.cost.cash * 0.5);
              const isSel = this.hqSelection?.kind === 'spare' && this.hqSelection.spareIndex === idx;
              return `
                <div class="hq-spare-chip ${isSel ? 'is-selected' : ''}"
                     draggable="true"
                     data-hq-drag-spare="${idx}"
                     data-hq-select-spare="${idx}"
                     title="Drag onto any train above or click to inspect">
                  <button class="hq-scrap-x" data-hq-scrap-spare="${idx}" title="Scrap ${sp.label} (+$${scrapCash} + materials)">✕</button>
                  ${renderWagonSvg(wt, null, 0.45, true)}
                  <strong style="margin-top:2px;">${sp.label.split(' ')[0]}</strong>
                  <span class="muted" style="font-size:9px;">${sp.allowedCargo.join('/')} · $${sp.cost.cash}</span>
                  <button class="btn btn-primary" data-hq-attach-spare="${idx}" style="margin-top:3px;width:100%;padding:1px 5px;font-size:9px;" ${coupleBlockedByLen ? 'disabled title="Select a train with <5 wagons"' : `title="Couple to ${targetTrain?.name}"`}>+ Attach</button>
                </div>
              `;
            })
            .join('')
        : `<div class="muted" style="padding:8px 0;">Spare Wagon Sidings empty. Drag any wagon off a train here, click <strong>↓ Pool</strong>, or click <strong>+ Build to Spare Pool</strong> above!</div>`;

    // Right Persistent Detail & Telemetry Pane
    let detailHtml = '';
    if (this.hqSelection?.kind === 'wagon') {
      const tr = this.state.trains[this.hqSelection.trainId]!;
      const w = tr.wagons[this.hqSelection.wagonIndex]!;
      const wt = getWagonTelemetry(this.state, w);
      const otherTrains = trainsList.filter((ot) => ot.id !== tr.id && ot.wagons.length < 5);
      const fillPct = wt.capacity > 0 ? Math.min(1, w.amount / wt.capacity) : 0;
      detailHtml = `
        <div class="row" style="gap:6px;">
          <button class="btn" data-hq-select-train="${tr.id}" style="font-size:10px;padding:2px 7px;">← ${tr.name}</button>
          <span class="muted" style="font-size:10px;">Wagon #${this.hqSelection.wagonIndex + 1}</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;padding:6px;border-radius:6px;background:rgba(255,249,236,0.85);border:1px solid var(--border-brass);">
          ${renderWagonSvg(w.type, w.cargo, fillPct || 0.2, false)}
          <div>
            <strong style="font-size:14px;">${wt.label}</strong>
            <div class="muted" style="font-size:10px;">Hauls: ${wt.allowedCargo.join(', ')}</div>
          </div>
        </div>
        <div class="hq-kpi-grid">
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Book Value</div><div class="hq-kpi-val">$${wt.bookValue}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Scrap Refund</div><div class="hq-kpi-val" style="color:var(--accent-green);">+$${wt.scrapCash}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Weight (Empty + Load)</div><div class="hq-kpi-val">${wt.emptyWeight}t + ${wt.cargoWeight.toFixed(1)}t = ${wt.totalWeight.toFixed(1)}t</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Capacity</div><div class="hq-kpi-val">${wt.capacity} units</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Current Load</div><div class="hq-kpi-val">${w.amount > 0.1 && w.cargo ? `${Math.round(w.amount)} ${w.cargo}` : 'Empty'}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Live Load Value</div><div class="hq-kpi-val" style="color:var(--accent-gold);">$${wt.loadValue}</div></div>
        </div>
        ${
          otherTrains.length > 0
            ? `<div class="card">
                 <div style="font-weight:700;margin-bottom:4px;">Move to Another Train</div>
                 <div class="row" style="gap:4px;">
                   <select id="hq-move-target-train" style="flex:1;">
                     ${otherTrains.map((ot) => `<option value="${ot.id}">${ot.name} (${ot.wagons.length}/5)</option>`).join('')}
                   </select>
                   <button class="btn btn-primary" id="hq-btn-move-wagon">Move →</button>
                 </div>
               </div>`
            : ''
        }
        <div class="card">
          <div style="font-weight:700;margin-bottom:4px;">Re-equip &amp; Actions</div>
          <div class="row" style="gap:4px;margin-bottom:6px;">
            <select id="hq-swap-wagon-type" style="flex:1;">
              ${unlockedWagons
                .map((uwt) => `<option value="${uwt}" ${uwt === w.type ? 'selected' : ''}>${WAGON_SPECS[uwt].label} ($${WAGON_SPECS[uwt].cost.cash})</option>`)
                .join('')}
            </select>
            <button class="btn" id="hq-btn-swap-wagon">Swap</button>
          </div>
          <div class="row" style="gap:4px;">
            <button class="btn" id="hq-btn-detail-pool" style="flex:1;">↓ Move to Spare Pool</button>
            <button class="btn btn-danger" id="hq-btn-detail-scrap" style="flex:1;">✕ Scrap (+$${wt.scrapCash})</button>
          </div>
        </div>
      `;
    } else if (this.hqSelection?.kind === 'spare') {
      const idx = this.hqSelection.spareIndex;
      const wtKey = spareWagons[idx];
      const wt = getWagonTelemetry(this.state, {
        type: wtKey,
        cargo: null,
        amount: 0,
        capacity: WAGON_SPECS[wtKey].capacity,
      });
      const attachTargets = trainsList.filter((ot) => ot.wagons.length < 5);
      detailHtml = `
        <div style="display:flex;align-items:center;gap:10px;padding:6px;border-radius:6px;background:rgba(255,249,236,0.85);border:1px solid var(--border-brass);">
          ${renderWagonSvg(wtKey, null, 0.45, true)}
          <div>
            <strong style="font-size:14px;">Spare ${wt.label}</strong>
            <div class="muted" style="font-size:10px;">Hauls: ${wt.allowedCargo.join(', ')}</div>
          </div>
        </div>
        <div class="hq-kpi-grid">
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Book Value</div><div class="hq-kpi-val">$${wt.bookValue}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Scrap Refund</div><div class="hq-kpi-val" style="color:var(--accent-green);">+$${wt.scrapCash}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Empty Weight</div><div class="hq-kpi-val">${wt.emptyWeight}t</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Capacity</div><div class="hq-kpi-val">${wt.capacity} units</div></div>
        </div>
        <div class="card">
          ${
            attachTargets.length > 0
              ? `<div style="font-weight:700;margin-bottom:4px;">Couple onto Train</div>
                 <div class="row" style="gap:4px;margin-bottom:6px;">
                   <select id="hq-spare-couple-train" style="flex:1;">
                     ${attachTargets.map((ot) => `<option value="${ot.id}" ${ot.id === targetTrain?.id ? 'selected' : ''}>${ot.name} (${ot.wagons.length}/5)</option>`).join('')}
                   </select>
                   <button class="btn btn-primary" id="hq-btn-spare-couple">+ Attach</button>
                 </div>`
              : '<div class="muted" style="margin-bottom:6px;">No train has a free coupling slot (5w max) right now.</div>'
          }
          <button class="btn btn-danger" id="hq-btn-spare-scrap" style="width:100%;">✕ Scrap for Money (+$${wt.scrapCash})</button>
        </div>
      `;
    } else if (targetTrain) {
      const tm = trainTelemMap.get(targetTrain.id)!;
      const cond = Math.round(targetTrain.condition ?? 100);
      const repCost = getTrainRepairCost(targetTrain);
      const decomm = getTrainDecommissionRefund(targetTrain);
      const curLocoSpec = LOCO_SPECS[targetTrain.locoType];
      const cargoManifestHtml =
        targetTrain.wagons.length > 0
          ? targetTrain.wagons
              .map((w, idx) => {
                const wtm = getWagonTelemetry(this.state, w);
                const cargoTxt =
                  w.amount > 0.1 && w.cargo
                    ? `${Math.round(w.amount)}/${w.capacity} ${w.cargo} ($${wtm.loadValue})`
                    : `Empty (cap ${w.capacity}u)`;
                return `<div class="row" style="font-size:10px;padding:2px 0;border-bottom:1px dashed rgba(110,76,33,0.16);">
                          <span>#${idx + 1} ${wtm.label.split(' ')[0]}</span>
                          <span>${cargoTxt}</span>
                        </div>`;
              })
              .join('')
          : '<div class="muted" style="font-size:10px;">No wagons coupled to this locomotive.</div>';

      const decommArmed = this.isDuplicateArmed(`hq-decomm:${targetTrain.id}`);
      const upBoiler = getTrainUpgradeCost('boiler', targetTrain.boilerLevel);
      const upTender = getTrainUpgradeCost('tender', targetTrain.tenderLevel);
      const upBrake = getTrainUpgradeCost('brakes', targetTrain.brakeLevel ?? 1);

      detailHtml = `
        <div class="row" style="gap:4px;">
          <input id="hq-train-rename" type="text" value="${targetTrain.name.replace(/"/g, '&quot;')}" style="flex:1;font-weight:700;" />
          <button class="btn" id="hq-btn-rename">Save</button>
        </div>
        <div class="muted" style="font-size:10px;">${curLocoSpec.label} · ${this.formatTrainStatus(targetTrain.status, targetTrain.speed, targetTrain.returningToYardId)} · ${cond}% cond</div>
        <div class="hq-kpi-grid">
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Train + Consist Value</div><div class="hq-kpi-val">$${tm.totalBookValue} (resale $${tm.totalResaleCash})</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Weight vs Power</div><div class="hq-kpi-val">${Math.round(tm.emptyWeight)}t + ${Math.round(tm.cargoWeight)}t = ${Math.round(tm.totalWeight)}t / ${Math.round(tm.tractivePower)}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Capacity &amp; Load</div><div class="hq-kpi-val">${Math.round(tm.currentLoad)}/${tm.totalCapacity}u ($${tm.currentLoadValue})</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Earnings / Day (1d=60s)</div><div class="hq-kpi-val" style="color:var(--accent-green);">Est $${tm.estEarningsPerDay} · Act $${tm.actualEarningsPerDay}</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Grade Speed / Lifetime</div><div class="hq-kpi-val">${tm.gradeSpeed.toFixed(2)} u/s · $${Math.round(tm.lifetimeRevenue)} total</div></div>
          <div class="hq-kpi-tile"><div class="hq-kpi-label">Coal &amp; Water Range</div><div class="hq-kpi-val">${Math.round(targetTrain.coal)}/${targetTrain.maxCoal}c · ${tm.rangeMin.toFixed(1)}m</div></div>
        </div>
        <div class="card">
          <div style="font-weight:700;margin-bottom:3px;">Wagon Load Manifest</div>
          ${cargoManifestHtml}
        </div>
        <div class="card">
          <div class="row" style="margin-bottom:4px;">
            <strong>Route &amp; Yard Control</strong>
            <button class="btn btn-primary" id="btn-fleet-define-line" style="padding:2px 7px;font-size:10px;">✨ Define Line</button>
          </div>
          <div class="row" style="gap:4px;margin-bottom:5px;">
            <select id="sel-composer-line" style="flex:1;">
              <option value="">-- Unassigned --</option>
              ${lines.map((l) => `<option value="${l.id}" ${targetTrain.lineId === l.id ? 'selected' : ''}>${l.name}</option>`).join('')}
            </select>
            ${
              targetTrain.parkedInYard
                ? `<button class="btn btn-primary" id="btn-fleet-dispatch">▶ Dispatch</button>`
                : targetTrain.returningToYardId
                  ? `<button class="btn" id="btn-fleet-recall-now">⚡ Recall Now</button>`
                  : `<button class="btn" id="btn-fleet-park">🏠 Return to Yard</button>`
            }
          </div>
          <div class="row" style="gap:4px;">
            <button class="btn" id="btn-fleet-follow" style="flex:1;" ${targetTrain.parkedInYard ? 'disabled' : ''}>Follow</button>
            <button class="btn" id="btn-fleet-closeup" style="flex:1;" ${targetTrain.parkedInYard ? 'disabled' : ''}>👁 Close-Up</button>
            ${targetTrain.wagons.some((w) => w.amount > 0.5) ? `<button class="btn" id="hq-btn-clear-cargo" style="flex:1;">Clear Cargo</button>` : ''}
          </div>
        </div>
        ${this.renderLocoUpgradeCardHtml(targetTrain, 'hq-upgrade-loco', 'btn-hq-tradein-loco')}
        <div class="card">
          <div style="font-weight:700;margin-bottom:4px;">Workshop Upgrades &amp; Maintenance</div>
          <div class="row" style="gap:4px;margin-bottom:5px;flex-wrap:wrap;">
            ${repCost > 0 ? `<button class="btn" id="hq-btn-repair" style="font-size:10px;" ${this.state.cash < repCost ? 'disabled' : ''}>🔧 Repair ($${repCost})</button>` : ''}
            ${!targetTrain.polished ? `<button class="btn" id="hq-btn-polish" style="font-size:10px;" ${this.state.cash < TRAIN_POLISH_COST ? 'disabled' : ''}>✨ Polish ($${TRAIN_POLISH_COST})</button>` : ''}
            <button class="btn" data-hq-upgrade="boiler" style="font-size:10px;" ${!upBoiler || !canAffordCost(this.state, upBoiler).ok ? 'disabled' : ''}>Boiler Lv${targetTrain.boilerLevel} ${upBoiler ? `(${this.formatCost(upBoiler)})` : 'MAX'}</button>
            <button class="btn" data-hq-upgrade="tender" style="font-size:10px;" ${!upTender || !canAffordCost(this.state, upTender).ok ? 'disabled' : ''}>Tender Lv${targetTrain.tenderLevel} ${upTender ? `(${this.formatCost(upTender)})` : 'MAX'}</button>
            <button class="btn" data-hq-upgrade="brakes" style="font-size:10px;" ${!upBrake || !canAffordCost(this.state, upBrake).ok ? 'disabled' : ''}>Brakes Lv${targetTrain.brakeLevel ?? 1} ${upBrake ? `(${this.formatCost(upBrake)})` : 'MAX'}</button>
          </div>
          <div class="row" style="gap:4px;flex-wrap:wrap;margin-bottom:5px;">
            ${TRAIN_LIVERIES.map(
              (lv) => `<button class="btn ${(targetTrain.liveryColor ?? '') === lv.color ? 'active' : ''}" data-hq-livery="${lv.color}" style="padding:2px 6px;font-size:9px;" title="${lv.label} ($${lv.color === '' ? 0 : TRAIN_LIVERY_COST})"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${lv.color || '#4d5661'};vertical-align:middle;"></span> ${lv.label.split(' ')[0]}</button>`
            ).join('')}
          </div>
          <button class="btn btn-danger" id="hq-btn-decommission" style="width:100%;font-size:10px;">
            ${decommArmed ? `Confirm Scrap Locomotive (+$${decomm.cash} +${decomm.iron} Ore)` : `🗑 Scrap Entire Train (+$${decomm.cash})`}
          </button>
        </div>
      `;
    } else {
      detailHtml = `
        <div class="card">
          <strong>Detail &amp; Telemetry</strong>
          <p class="muted" style="margin-top:4px;">Select any train, attached wagon, or spare wagon to inspect its book value, scrap refund, weight, load value, and earnings per day.</p>
        </div>
      `;
    }

    this.drawerEl.innerHTML = `
      <div class="hq-shell">
        <div class="hq-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span class="drawer-title">🚂 Trains &amp; Rolling Stock HQ</span>
            <div class="hq-header-stats">
              <span class="hq-stat-pill">Fleet: ${trainsList.length} (${activeCount} active · ${parkedCount} yard)</span>
              <span class="hq-stat-pill">Spare: ${spareWagons.length}</span>
              <span class="hq-stat-pill" style="color:var(--accent-green);">Est $${Math.round(totalFleetEstDay)}/day · Act $${Math.round(totalFleetActDay)}/day</span>
              <span class="hq-stat-pill">Value: $${totalFleetBookValue}</span>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <button class="btn" id="btn-hq-undo" ${!this.cb.canUndo() ? 'disabled' : ''} title="${this.cb.getUndoLabel() ? `Undo: ${this.cb.getUndoLabel()} (Ctrl/Cmd+Z)` : 'Nothing to undo (Ctrl/Cmd+Z)'}">↩ Undo</button>
            <button class="btn ${cloggedTrafficCount > 0 ? 'btn-primary' : ''}" id="btn-hq-unclog" title="Clear signal deadlocks &amp; reset blocked paths">🧹 Unclog${cloggedTrafficCount > 0 ? ` (${cloggedTrafficCount})` : ''}</button>
            <button class="btn" id="btn-hq-pause">${this.state.speedMultiplier === 0 ? '▶ Resume' : '⏸ Pause'}</button>
            <button class="btn" id="btn-hq-lines">Lines (L)</button>
            <button class="btn" id="btn-close-drawer">✕ Close</button>
          </div>
        </div>

        ${
          trainsList.length > 0
            ? `<div class="hq-order-strip">
                 <div class="hq-order-group">
                   <strong style="font-size:11px;color:var(--accent-gold);min-width:118px;">+ Commission Train:</strong>
                   <select id="hq-order-loco-type">
                     ${[...unlockedLocos]
                       .reverse()
                       .map((lt) => `<option value="${lt}" ${lt === this.hqOrderLocoType ? 'selected' : ''}>${LOCO_SPECS[lt].label} (${LOCO_SPECS[lt].year} · $${LOCO_SPECS[lt].cost.cash})</option>`)
                       .join('')}
                   </select>
                   <button class="btn btn-primary" id="hq-btn-commission-train" ${!canAffordCommission ? 'disabled' : ''} title="${canAffordCommissionMats ? `Build ${LOCO_SPECS[this.hqOrderLocoType].label} + 2 wagons (${this.formatCost(commissionCost)})` : canAffordCommission ? `Build with cash import ($${commissionCashTotal})` : `Need ${this.formatCost(commissionCost)} or $${commissionCashTotal}`}">
                     + Build Train (${canAffordCommissionMats ? `$${commissionCost.cash}` : `$${commissionCashTotal}`})
                   </button>
                   <button class="btn" id="hq-btn-order-loco" ${stallsFull || !canAffordLoco ? 'disabled' : ''} title="${stallsFull ? 'Engine Stalls full — upgrade or build another Engine Yard' : 'Order bare locomotive parked into Millbrook Engine Works'}">
                     + Bare Loco to Yard (${yardCap.usedLocoStalls}/${yardCap.maxLocoStalls})
                   </button>
                 </div>
                 <div class="hq-order-group">
                   <strong style="font-size:11px;color:var(--accent-gold);min-width:118px;">+ Order Wagon:</strong>
                   <select id="hq-order-wagon-type">
                     ${unlockedWagons
                       .map((wt) => `<option value="${wt}" ${wt === this.hqOrderWagonType ? 'selected' : ''}>${WAGON_SPECS[wt].label} ($${WAGON_SPECS[wt].cost.cash})</option>`)
                       .join('')}
                   </select>
                   <button class="btn btn-primary" id="hq-btn-order-couple" ${coupleBlockedByLen || !canAffordWagon ? 'disabled' : ''} title="${coupleBlockedByLen ? 'Select a train with <5 wagons' : !canAffordWagon ? `Need ${this.formatCost(wagonOrderCost)} or $${wagonCashFallback}` : `Build & couple onto ${targetTrain?.name}`}">
                     + Build &amp; Couple${targetTrain ? ` → ${targetTrain.name}` : ''}
                   </button>
                   <button class="btn" id="hq-btn-order-spare" ${!canAffordWagon ? 'disabled' : ''}>
                     + Build to Spare Pool
                   </button>
                 </div>
               </div>`
            : ''
        }

        <div class="hq-body">
          <div class="hq-left-col">
            <div class="hq-trains-scroll">${trainsHtml}</div>
            <div class="hq-spare-dock" id="hq-spare-dock">
              <div class="row">
                <strong>📦 Excess &amp; Spare Wagons (${spareWagons.length}) <span class="muted" style="font-weight:400;">— Drag onto any train above, or drop wagons here to uncouple</span></strong>
              </div>
              <div class="hq-spare-grid">${spareHtml}</div>
            </div>
          </div>
          <div class="hq-detail-pane">${detailHtml}</div>
        </div>
      </div>
    `;

    const handleDropOnTrain = (toTrainId: string, toIndex?: number) => {
      const drag = this.hqDragPayload;
      this.hqDragPayload = null;
      if (!drag) return;
      if (drag.source === 'spare') {
        const res = coupleWagonFromYard(this.state, toTrainId, drag.spareIndex, toIndex);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.hqSelection = { kind: 'train', trainId: toTrainId };
          this.composerTrainId = toTrainId;
          this.pushToast(`Coupled ${WAGON_SPECS[res.wagonType!].label} onto ${this.state.trains[toTrainId]?.name}!`);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      } else if (drag.source === 'train') {
        const res = transferWagonBetweenTrains(this.state, drag.trainId, drag.wagonIndex, toTrainId, toIndex);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.hqSelection = { kind: 'train', trainId: toTrainId };
          this.composerTrainId = toTrainId;
          if (drag.trainId !== toTrainId) {
            this.pushToast(`Transferred ${WAGON_SPECS[res.wagonType!].label} to ${this.state.trains[toTrainId]?.name}!`);
          }
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      }
      this.renderFleetDrawer();
      this.renderInspector();
      this.renderDock();
    };

    // Header actions
    this.drawerEl.querySelector('#btn-hq-undo')?.addEventListener('click', () => this.cb.onUndo());
    this.drawerEl.querySelector('#btn-close-drawer')!.addEventListener('click', () => this.toggleDrawer('none'));
    this.drawerEl.querySelector('#btn-hq-lines')!.addEventListener('click', () => this.toggleDrawer('lines'));
    this.bindUnblockButtons(this.drawerEl);
    const snapshotStock = () => {
      const rw = this.state.buildings[this.state.railworksId];
      return {
        cash: this.state.cash,
        iron: rw?.storage.iron ?? 0,
        timber: rw?.storage.timber ?? 0,
        coal: rw?.storage.coal ?? 0,
      };
    };
    const spentDelta = (before: { cash: number; iron: number; timber: number; coal: number }): ResourceCost => {
      const after = snapshotStock();
      return {
        cash: Math.max(0, Math.round(before.cash - after.cash)),
        iron: Math.max(0, Math.round(before.iron - after.iron)),
        timber: Math.max(0, Math.round(before.timber - after.timber)),
        coal: Math.max(0, Math.round(before.coal - after.coal)),
      };
    };
    this.drawerEl.querySelector('#hq-btn-buy-starter')?.addEventListener('click', () => {
      ensurePermanentEngineWorks(this.state);
      const works = Object.values(this.state.buildings).find(
        (b) => b.type === 'depot' && (b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works')
      );
      const depotId = works?.id ?? this.findDispatchDepotId() ?? this.state.railworksId;
      const wagons: WagonType[] = ['hopper', 'flatbed'];
      const cost = computeTrainComposeCost('penydarren_1804', wagons);
      const before = snapshotStock();
      const res = canAffordCost(this.state, cost).ok
        ? buildTrainAtDepot(this.state, depotId, 'penydarren_1804', wagons, null)
        : buyAndBuildTrainWithCash(this.state, depotId, 'penydarren_1804', wagons, null);
      if (res.ok && res.train) {
        this.cb.onRecordUndo({
          kind: 'build_train',
          label: `Buy ${res.train.name}`,
          trainId: res.train.id,
          cost: spentDelta(before),
        });
        this.composerTrainId = res.train.id;
        this.hqSelection = { kind: 'train', trainId: res.train.id };
        this.cb.onPlaySound('whistle');
        this.activeDrawer = 'none';
        this.selectedHexKey = null;
        this.definingLineForTrainId = null;
        this.addingStopToLineId = null;
        this.renderLineDefineBanner();
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
        this.renderDock();
        this.pushToast(`Built ${res.train.name}! Click Start Line to connect your route.`);
        this.cb.onTrainLaunched(res.train.id);
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
    this.drawerEl.querySelector('#btn-hq-pause')!.addEventListener('click', () => {
      this.state.speedMultiplier = this.state.speedMultiplier === 0 ? 1 : 0;
      this.renderFleetDrawer();
    });
    this.drawerEl.querySelector('#btn-hq-unclog')!.addEventListener('click', () => {
      const res = unclogTrafficNetwork(this.state);
      this.cb.onPlaySound('whistle');
      this.pushToast(
        res.rerouted + res.returnedToYard + res.recalledToYard > 0
          ? `Unclogged network: ${res.rerouted} rerouted, ${res.returnedToYard} returning to yard, ${res.recalledToYard} docked.`
          : 'All signal blocks & paths are already clear!'
      );
      this.renderFleetDrawer();
      this.renderInspector();
    });

    // Inline ordering strip
    this.drawerEl.querySelector('#hq-order-wagon-type')?.addEventListener('change', (e) => {
      this.hqOrderWagonType = (e.target as HTMLSelectElement).value as WagonType;
      this.renderFleetDrawer();
    });
    this.drawerEl.querySelector('#hq-order-loco-type')?.addEventListener('change', (e) => {
      this.hqOrderLocoType = (e.target as HTMLSelectElement).value as LocoType;
      this.renderFleetDrawer();
    });
    this.drawerEl.querySelector('#hq-btn-order-couple')?.addEventListener('click', () => {
      if (!targetTrain) {
        this.pushToast('Select a train row first to couple a wagon onto it.');
        return;
      }
      const wt = this.hqOrderWagonType;
      const before = snapshotStock();
      let res = addWagonToTrain(this.state, targetTrain.id, wt);
      if (!res.ok) {
        const specCost = WAGON_SPECS[wt].cost;
        const missingMats = !canAffordCost(this.state, specCost).ok;
        if (missingMats) {
          const imp = buyMissingResourcesWithCash(this.state, specCost);
          if (imp.ok) {
            res = addWagonToTrain(this.state, targetTrain.id, wt);
          } else {
            const cashRes = buyAndManufactureWagonToYardWithCash(this.state, wt);
            if (cashRes.ok) {
              const newIdx = (this.state.yardWagons?.length ?? 1) - 1;
              const cp = coupleWagonFromYard(this.state, targetTrain.id, newIdx);
              res = { ok: cp.ok, reason: cp.reason };
            } else {
              res = { ok: false, reason: cashRes.reason ?? imp.reason };
            }
          }
        }
      }
      if (res.ok) {
        this.cb.onRecordUndo({
          kind: 'add_train_wagon',
          label: `Buy & Couple ${WAGON_SPECS[wt].label} onto ${targetTrain.name}`,
          trainId: targetTrain.id,
          wagonIndex: targetTrain.wagons.length - 1,
          cost: spentDelta(before),
        });
        this.cb.onPlaySound('build');
        this.pushToast(`Ordered & coupled ${WAGON_SPECS[wt].label} onto ${targetTrain.name}!`);
        this.renderFleetDrawer();
        this.renderInspector();
        this.renderDock();
      } else {
        this.pushToast(res.reason ?? `Could not couple ${WAGON_SPECS[wt].label} onto ${targetTrain.name}`);
      }
    });
    this.drawerEl.querySelector('#hq-btn-commission-train')?.addEventListener('click', () => {
      const lt = this.hqOrderLocoType;
      ensurePermanentEngineWorks(this.state);
      const works = Object.values(this.state.buildings).find(
        (b) => b.type === 'depot' && (b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works')
      );
      const depotId = works?.id ?? this.findDispatchDepotId() ?? this.state.railworksId;
      const wagons = getDefaultWagonsForLoco(lt);
      const cost = computeTrainComposeCost(lt, wagons);
      const before = snapshotStock();
      const res = canAffordCost(this.state, cost).ok
        ? buildTrainAtDepot(this.state, depotId, lt, wagons, null)
        : buyAndBuildTrainWithCash(this.state, depotId, lt, wagons, null);
      if (res.ok && res.train) {
        this.cb.onRecordUndo({
          kind: 'build_train',
          label: `Commission ${res.train.name}`,
          trainId: res.train.id,
          cost: spentDelta(before),
        });
        this.composerTrainId = res.train.id;
        this.hqSelection = { kind: 'train', trainId: res.train.id };
        this.cb.onPlaySound('whistle');
        this.pushToast(`Commissioned ${res.train.name} (${LOCO_SPECS[lt].label}) at Millbrook Engine Works!`);
        this.renderFleetDrawer();
        this.renderHint();
        this.renderInspector();
        this.renderDock();
      } else {
        this.pushToast(res.reason ?? 'Could not commission train');
      }
    });
    this.drawerEl.querySelector('#hq-btn-order-spare')?.addEventListener('click', () => {
      const wt = this.hqOrderWagonType;
      const before = snapshotStock();
      const res = canAffordCost(this.state, WAGON_SPECS[wt].cost).ok
        ? manufactureWagonToYard(this.state, wt)
        : buyAndManufactureWagonToYardWithCash(this.state, wt);
      if (res.ok) {
        this.cb.onRecordUndo({
          kind: 'add_spare_wagon',
          label: `Build Spare ${WAGON_SPECS[wt].label}`,
          spareIndex: (this.state.yardWagons?.length ?? 1) - 1,
          cost: spentDelta(before),
        });
        this.cb.onPlaySound('build');
        this.pushToast(`Built ${WAGON_SPECS[wt].label} into Spare Wagons Pool!`);
        this.renderFleetDrawer();
        this.renderDock();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
    this.drawerEl.querySelector('#hq-btn-order-loco')?.addEventListener('click', () => {
      const lt = this.hqOrderLocoType;
      ensurePermanentEngineWorks(this.state);
      const works = Object.values(this.state.buildings).find(
        (b) => b.type === 'depot' && (b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works')
      );
      const before = snapshotStock();
      const res = canAffordCost(this.state, LOCO_SPECS[lt].cost).ok
        ? manufactureLocomotiveToYard(this.state, lt, works?.id)
        : buyAndManufactureLocomotiveToYardWithCash(this.state, lt, works?.id);
      if (res.ok && res.train) {
        this.cb.onRecordUndo({
          kind: 'build_train',
          label: `Order ${res.train.name}`,
          trainId: res.train.id,
          cost: spentDelta(before),
        });
        this.cb.onPlaySound('whistle');
        this.composerTrainId = res.train.id;
        this.hqSelection = { kind: 'train', trainId: res.train.id };
        this.pushToast(`Ordered ${res.train.name} into Millbrook Engine Works!`);
        this.renderFleetDrawer();
        this.renderDock();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });

    // Left column selection, drag & drop, pool, scrap
    this.drawerEl.querySelectorAll('[data-hq-select-train]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        const tid = (el as HTMLElement).dataset.hqSelectTrain!;
        this.composerTrainId = tid;
        this.selectedTrainId = tid;
        this.hqSelection = { kind: 'train', trainId: tid };
        this.renderFleetDrawer();
      });
    });
    this.drawerEl.querySelectorAll('[data-hq-select-wagon]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if ((e.target as HTMLElement).closest('button')) return;
        const [tid, idxStr] = (el as HTMLElement).dataset.hqSelectWagon!.split(':');
        this.composerTrainId = tid;
        this.hqSelection = { kind: 'wagon', trainId: tid, wagonIndex: Number(idxStr) };
        this.renderFleetDrawer();
      });
    });
    this.drawerEl.querySelectorAll('[data-hq-select-spare]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if ((e.target as HTMLElement).closest('button')) return;
        const idx = Number((el as HTMLElement).dataset.hqSelectSpare);
        this.hqSelection = { kind: 'spare', spareIndex: idx };
        this.renderFleetDrawer();
      });
    });

    this.drawerEl.querySelectorAll('[data-hq-drag-train]').forEach((el) => {
      el.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        const [tid, idxStr] = (el as HTMLElement).dataset.hqDragTrain!.split(':');
        this.hqDragPayload = { source: 'train', trainId: tid, wagonIndex: Number(idxStr) };
      });
      el.addEventListener('dragend', () => {
        this.hqDragPayload = null;
        this.drawerEl.querySelectorAll('.hq-drop-active').forEach((n) => n.classList.remove('hq-drop-active'));
      });
    });
    this.drawerEl.querySelectorAll('[data-hq-drag-spare]').forEach((el) => {
      el.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        this.hqDragPayload = { source: 'spare', spareIndex: Number((el as HTMLElement).dataset.hqDragSpare) };
      });
      el.addEventListener('dragend', () => {
        this.hqDragPayload = null;
        this.drawerEl.querySelectorAll('.hq-drop-active').forEach((n) => n.classList.remove('hq-drop-active'));
      });
    });

    this.drawerEl.querySelectorAll('[data-hq-drop-slot]').forEach((el) => {
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.add('hq-drop-active');
      });
      el.addEventListener('dragleave', () => el.classList.remove('hq-drop-active'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        el.classList.remove('hq-drop-active');
        const [toTrainId, toIdxStr] = (el as HTMLElement).dataset.hqDropSlot!.split(':');
        handleDropOnTrain(toTrainId, Number(toIdxStr));
      });
    });

    this.drawerEl.querySelectorAll('[data-hq-drop-train]').forEach((el) => {
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.classList.add('hq-drop-active');
      });
      el.addEventListener('dragleave', () => el.classList.remove('hq-drop-active'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('hq-drop-active');
        handleDropOnTrain((el as HTMLElement).dataset.hqDropTrain!);
      });
    });

    const spareDock = this.drawerEl.querySelector('#hq-spare-dock');
    spareDock?.addEventListener('dragover', (e) => {
      if (this.hqDragPayload?.source === 'train') {
        e.preventDefault();
        spareDock.classList.add('hq-drop-active');
      }
    });
    spareDock?.addEventListener('dragleave', () => spareDock.classList.remove('hq-drop-active'));
    spareDock?.addEventListener('drop', (e) => {
      e.preventDefault();
      spareDock.classList.remove('hq-drop-active');
      const drag = this.hqDragPayload;
      this.hqDragPayload = null;
      if (drag?.source === 'train') {
        const res = uncoupleWagonToYard(this.state, drag.trainId, drag.wagonIndex);
        if (res.ok) {
          this.cb.onPlaySound('build');
          const cargoNote =
            res.returnedAmount && res.returnedCargo ? ` (${res.returnedAmount} ${res.returnedCargo} saved to Hub)` : '';
          this.pushToast(`Moved ${WAGON_SPECS[res.wagonType!].label} to Spare Pool${cargoNote}`);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
        this.renderFleetDrawer();
        this.renderInspector();
        this.renderDock();
      }
    });

    this.drawerEl.querySelectorAll('[data-hq-pool-wagon]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const [tid, idxStr] = (el as HTMLElement).dataset.hqPoolWagon!.split(':');
        const res = uncoupleWagonToYard(this.state, tid, Number(idxStr));
        if (res.ok) {
          this.cb.onPlaySound('build');
          const cargoNote =
            res.returnedAmount && res.returnedCargo ? ` (${res.returnedAmount} ${res.returnedCargo} saved to Hub)` : '';
          this.pushToast(`Moved ${WAGON_SPECS[res.wagonType!].label} to Spare Pool${cargoNote}`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });

    this.drawerEl.querySelectorAll('[data-hq-scrap-wagon]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const [tid, idxStr] = (el as HTMLElement).dataset.hqScrapWagon!.split(':');
        const idx = Number(idxStr);
        const tr = this.state.trains[tid];
        const prevWagon = tr?.wagons[idx] ? { ...tr.wagons[idx] } : null;
        const res = removeWagonFromTrain(this.state, tid, idx);
        if (res.ok) {
          if (tr && prevWagon && res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_train_wagon',
              label: `Scrap ${WAGON_SPECS[prevWagon.type].label} from ${tr.name}`,
              trainId: tid,
              wagonIndex: idx,
              prevWagon,
              refundGiven: { ...res.refund },
              returnedCargo: res.returnedCargo,
              returnedAmount: res.returnedAmount,
            });
          }
          this.cb.onPlaySound('cash');
          const cargoNote =
            res.returnedAmount && res.returnedCargo ? ` · ${res.returnedAmount} ${res.returnedCargo} saved to Hub` : '';
          this.pushToast(`Scrapped wagon (+$${res.refund?.cash ?? 0} + materials${cargoNote})`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });

    this.drawerEl.querySelectorAll('[data-hq-attach-spare]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!targetTrain) return;
        const idx = Number((el as HTMLElement).dataset.hqAttachSpare);
        const res = coupleWagonFromYard(this.state, targetTrain.id, idx);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Coupled ${WAGON_SPECS[res.wagonType!].label} onto ${targetTrain.name}!`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });

    this.drawerEl.querySelectorAll('[data-hq-scrap-spare]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number((el as HTMLElement).dataset.hqScrapSpare);
        const res = scrapYardWagon(this.state, idx);
        if (res.ok) {
          if (res.wagonType && res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_spare_wagon',
              label: `Scrap Spare ${WAGON_SPECS[res.wagonType].label}`,
              spareIndex: idx,
              wagonType: res.wagonType,
              refundGiven: { ...res.refund },
            });
          }
          this.cb.onPlaySound('cash');
          this.pushToast(`Scrapped spare wagon (+$${res.refund?.cash ?? 0} + materials)`);
          this.renderFleetDrawer();
          this.renderDock();
        }
      });
    });

    // Right Detail Pane handlers
    if (this.hqSelection?.kind === 'wagon') {
      const { trainId, wagonIndex } = this.hqSelection;
      this.drawerEl.querySelector('#hq-btn-move-wagon')?.addEventListener('click', () => {
        const sel = this.drawerEl.querySelector('#hq-move-target-train') as HTMLSelectElement | null;
        if (!sel) return;
        const res = transferWagonBetweenTrains(this.state, trainId, wagonIndex, sel.value);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.hqSelection = { kind: 'train', trainId: sel.value };
          this.composerTrainId = sel.value;
          this.pushToast(`Moved wagon to ${this.state.trains[sel.value]?.name}!`);
          this.renderFleetDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#hq-btn-swap-wagon')?.addEventListener('click', () => {
        const sel = this.drawerEl.querySelector('#hq-swap-wagon-type') as HTMLSelectElement | null;
        if (!sel) return;
        const res = replaceTrainWagon(this.state, trainId, wagonIndex, sel.value as WagonType);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Swapped wagon to ${WAGON_SPECS[sel.value as WagonType].label}!`);
          this.renderFleetDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#hq-btn-detail-pool')?.addEventListener('click', () => {
        const res = uncoupleWagonToYard(this.state, trainId, wagonIndex);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.hqSelection = { kind: 'train', trainId };
          this.pushToast(`Moved ${WAGON_SPECS[res.wagonType!].label} to Spare Pool`);
          this.renderFleetDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#hq-btn-detail-scrap')?.addEventListener('click', () => {
        const tr = this.state.trains[trainId];
        const prevWagon = tr?.wagons[wagonIndex] ? { ...tr.wagons[wagonIndex] } : null;
        const res = removeWagonFromTrain(this.state, trainId, wagonIndex);
        if (res.ok) {
          if (tr && prevWagon && res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_train_wagon',
              label: `Scrap ${WAGON_SPECS[prevWagon.type].label} from ${tr.name}`,
              trainId,
              wagonIndex,
              prevWagon,
              refundGiven: { ...res.refund },
              returnedCargo: res.returnedCargo,
              returnedAmount: res.returnedAmount,
            });
          }
          this.cb.onPlaySound('cash');
          this.hqSelection = { kind: 'train', trainId };
          this.pushToast(`Scrapped wagon (+$${res.refund?.cash ?? 0})`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    } else if (this.hqSelection?.kind === 'spare') {
      const spareIdx = this.hqSelection.spareIndex;
      this.drawerEl.querySelector('#hq-btn-spare-couple')?.addEventListener('click', () => {
        const sel = this.drawerEl.querySelector('#hq-spare-couple-train') as HTMLSelectElement | null;
        if (!sel) return;
        const res = coupleWagonFromYard(this.state, sel.value, spareIdx);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.hqSelection = { kind: 'train', trainId: sel.value };
          this.composerTrainId = sel.value;
          this.pushToast(`Coupled ${WAGON_SPECS[res.wagonType!].label} onto ${this.state.trains[sel.value]?.name}!`);
          this.renderFleetDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#hq-btn-spare-scrap')?.addEventListener('click', () => {
        const res = scrapYardWagon(this.state, spareIdx);
        if (res.ok) {
          if (res.wagonType && res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_spare_wagon',
              label: `Scrap Spare ${WAGON_SPECS[res.wagonType].label}`,
              spareIndex: spareIdx,
              wagonType: res.wagonType,
              refundGiven: { ...res.refund },
            });
          }
          this.cb.onPlaySound('cash');
          this.hqSelection = null;
          this.pushToast(`Scrapped spare wagon (+$${res.refund?.cash ?? 0})`);
          this.renderFleetDrawer();
          this.renderDock();
        }
      });
    } else if (targetTrain) {
      this.bindLocoUpgradeCard(this.drawerEl, targetTrain, 'hq-upgrade-loco', 'btn-hq-tradein-loco');
      this.drawerEl.querySelector('#hq-btn-rename')?.addEventListener('click', () => {
        const inp = this.drawerEl.querySelector('#hq-train-rename') as HTMLInputElement | null;
        if (!inp) return;
        const res = renameTrain(this.state, targetTrain.id, inp.value);
        if (res.ok) {
          this.pushToast(`Renamed train to ${targetTrain.name}`);
          this.renderFleetDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#sel-composer-line')?.addEventListener('change', (e) => {
        const val = (e.target as HTMLSelectElement).value || null;
        targetTrain.lineId = val;
        targetTrain.currentStopIndex = 0;
        targetTrain.path = [];
        targetTrain.signalWaitSec = 0;
        if (!targetTrain.parkedInYard && !targetTrain.returningToYardId) {
          targetTrain.status = val ? 'running' : 'idle';
        }
        if (val) this.cb.onFocusLine(val);
        this.renderFleetDrawer();
        this.renderInspector();
      });
      this.drawerEl.querySelector('#btn-fleet-define-line')?.addEventListener('click', () => {
        this.startDefineLineForTrain(targetTrain.id);
      });
      this.drawerEl.querySelector('#btn-fleet-park')?.addEventListener('click', () => {
        const res = sendTrainToYard(this.state, targetTrain.id);
        if (res.ok) {
          this.cb.onPlaySound(res.parkedImmediately ? 'build' : 'whistle');
          if (res.parkedImmediately) this.cb.onFollowTrain(null);
          this.pushToast(
            res.parkedImmediately
              ? `Parked ${targetTrain.name} in ${res.yardName}`
              : `${targetTrain.name} routing safely back to ${res.yardName}!`
          );
        } else if (res.canRecall) {
          parkTrainInYard(this.state, targetTrain.id, res.yardId, true);
          this.cb.onPlaySound('build');
          this.cb.onFollowTrain(null);
          this.pushToast(`No track link to yard — recalled ${targetTrain.name} into ${res.yardName}!`);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
        this.renderFleetDrawer();
        this.renderInspector();
        this.renderDock();
      });
      this.drawerEl.querySelector('#btn-fleet-recall-now')?.addEventListener('click', () => {
        const res = parkTrainInYard(this.state, targetTrain.id, targetTrain.returningToYardId ?? undefined, true);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.cb.onFollowTrain(null);
          this.pushToast(`Docked ${targetTrain.name} in ${res.yardName}`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
        }
      });
      this.drawerEl.querySelector('#btn-fleet-dispatch')?.addEventListener('click', () => {
        const res = dispatchTrainFromYard(this.state, targetTrain.id);
        if (res.ok) {
          this.cb.onPlaySound('whistle');
          this.pushToast(`Dispatched ${targetTrain.name} from ${res.spawnName}!`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
          this.cb.onTrainLaunched(targetTrain.id);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#btn-fleet-follow')?.addEventListener('click', () => {
        this.cb.onFollowTrain(targetTrain.id);
      });
      this.drawerEl.querySelector('#btn-fleet-closeup')?.addEventListener('click', () => {
        this.cb.onCloseUpTrain(targetTrain.id);
      });
      this.drawerEl.querySelector('#hq-btn-clear-cargo')?.addEventListener('click', () => {
        for (const w of targetTrain.wagons) {
          w.cargo = null;
          w.amount = 0;
        }
        this.cb.onPlaySound('build');
        this.pushToast(`Cleared cargo from ${targetTrain.name}`);
        this.renderFleetDrawer();
        this.renderInspector();
      });
      this.drawerEl.querySelector('#hq-btn-repair')?.addEventListener('click', () => {
        const res = repairTrain(this.state, targetTrain.id);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Repaired ${targetTrain.name} (-$${res.cost})`);
          this.renderFleetDrawer();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#hq-btn-polish')?.addEventListener('click', () => {
        const res = polishTrain(this.state, targetTrain.id);
        if (res.ok) {
          this.cb.onPlaySound('whistle');
          this.pushToast(`Polished brasswork on ${targetTrain.name}!`);
          this.renderFleetDrawer();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelectorAll('[data-hq-upgrade]').forEach((el) => {
        el.addEventListener('click', () => {
          const part = (el as HTMLElement).dataset.hqUpgrade as 'boiler' | 'tender' | 'brakes';
          const res = upgradeTrain(this.state, targetTrain.id, part);
          if (res.ok) {
            this.cb.onPlaySound('build');
            this.pushToast(`Upgraded ${targetTrain.name} ${part}!`);
            this.renderFleetDrawer();
            this.renderInspector();
          } else if (res.reason) {
            this.pushToast(res.reason);
          }
        });
      });
      this.drawerEl.querySelectorAll('[data-hq-livery]').forEach((el) => {
        el.addEventListener('click', () => {
          const color = (el as HTMLElement).dataset.hqLivery!;
          const res = setTrainLivery(this.state, targetTrain.id, color);
          if (res.ok) {
            this.cb.onPlaySound('build');
            this.renderFleetDrawer();
          } else if (res.reason) {
            this.pushToast(res.reason);
          }
        });
      });
      this.drawerEl.querySelector('#hq-btn-decommission')?.addEventListener('click', () => {
        const dupKey = `hq-decomm:${targetTrain.id}`;
        if (!this.isDuplicateArmed(dupKey)) {
          this.armDuplicate(dupKey);
          this.renderFleetDrawer();
          this.pushToast(`Click once more to scrap ${targetTrain.name}!`);
          return;
        }
        this.clearArmedDuplicate();
        const prevTrainJson = JSON.stringify(targetTrain);
        const res = decommissionTrain(this.state, targetTrain.id);
        if (res.ok) {
          if (res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_train',
              label: `Scrap ${targetTrain.name}`,
              prevTrainJson,
              refundGiven: { ...res.refund },
            });
          }
          this.cb.onPlaySound('cash');
          if (this.selectedTrainId === targetTrain.id) this.selectedTrainId = null;
          this.hqSelection = null;
          this.composerTrainId = null;
          this.pushToast(`Scrapped ${targetTrain.name} (+$${res.refund?.cash ?? 0})`);
          this.renderFleetDrawer();
          this.renderInspector();
          this.renderDock();
        }
      });
    }
    const nextTrainsEl = this.drawerEl.querySelector('.hq-trains-scroll');
    if (nextTrainsEl) nextTrainsEl.scrollTop = prevTrainsScroll;
    const nextSpareEl = this.drawerEl.querySelector('.hq-spare-dock');
    if (nextSpareEl) nextSpareEl.scrollTop = prevSpareScroll;
    const nextDetailEl = this.drawerEl.querySelector('.hq-detail-pane');
    if (nextDetailEl) nextDetailEl.scrollTop = prevDetailScroll;
  }

  private renderWorkshopDrawer(): void {
    ensurePermanentEngineWorks(this.state);
    const depots = Object.values(this.state.buildings)
      .filter(
        (b) =>
          (b.type === 'railworks' || b.type === 'depot' || b.type === 'train_stop') &&
          (this.state.tiles[b.hexKey]?.rails.length ?? 0) > 0
      )
      .sort((a, b) => {
        const aW = a.hexKey === STARTER_WORKSHOP_HEX || a.name === 'Millbrook Engine Works' ? 0 : a.type === 'depot' ? 1 : 2;
        const bW = b.hexKey === STARTER_WORKSHOP_HEX || b.name === 'Millbrook Engine Works' ? 0 : b.type === 'depot' ? 1 : 2;
        return aW - bW;
      });
    if (!depots.some((d) => d.id === this.composeDepotId)) {
      this.composeDepotId = depots[0]?.id ?? '';
    }
    const lines = Object.values(this.state.lines);
    const maxTownLv = getHighestTownLevel(this.state);
    const stock = getNetworkStock(this.state);
    const yardCap = getYardCapacity(this.state);
    const earlyLocos: LocoType[] = ['penydarren_1804', 'locomotion_1825', 'rocket_1829'];
    const laterLocos: LocoType[] = ['tank_040', 'american_440', 'freight_280', 'pacific_462'];
    const allLocos: LocoType[] = [...earlyLocos, ...laterLocos];
    const histUnlock = isLocoUnlockedByHistory(this.state, this.composeLoco, maxTownLv);
    const eraSnap = evaluateEraProgress(this.state);
    const bestUnlockedLoco =
      [...allLocos].reverse().find((lt) => isLocoUnlockedByHistory(this.state, lt, maxTownLv).ok) ?? 'penydarren_1804';

    const renderLocoBtns = (list: LocoType[]) =>
      list
        .map((lt) => {
          const sp = LOCO_SPECS[lt];
          const unl = isLocoUnlockedByHistory(this.state, lt, maxTownLv);
          const act = this.composeLoco === lt ? 'active' : '';
          const lockedStyle = unl.ok ? '' : 'opacity:0.72;';
          const title = unl.ok ? sp.historicalBlurb : unl.reason ?? sp.eraLabel;
          return `<button class="btn ${act}" data-loco="${lt}" style="flex:1 1 45%;${lockedStyle}" title="${title}">${unl.ok ? '' : '🔒 '}${sp.label}</button>`;
        })
        .join('');

    const formatChecklist = (c: ResourceCost) =>
      (
        [
          { label: 'Coin', need: c.cash, have: Math.floor(this.state.cash), prefix: '$' },
          { label: 'Ore', need: c.iron, have: Math.floor(stock.iron), prefix: '' },
          { label: 'Wood', need: c.timber, have: Math.floor(stock.timber), prefix: '' },
          { label: 'Coal', need: c.coal ?? 0, have: Math.floor(stock.coal), prefix: '' },
        ] as const
      )
        .filter((r) => r.need > 0)
        .map((r) => {
          const ok = r.have >= r.need;
          const short = r.need - r.have;
          return `<span style="padding:2px 6px;border-radius:4px;font-size:10px;border:1px solid ${ok ? 'rgba(43,102,63,0.4)' : 'rgba(164,48,34,0.45)'};background:${ok ? 'rgba(43,102,63,0.1)' : 'rgba(164,48,34,0.1)'};color:${ok ? 'var(--accent-green)' : 'var(--accent-red)'};">${ok ? '✓' : '✗'} ${r.label} ${r.prefix}${r.have}/${r.prefix}${r.need}${ok ? '' : ` (-${short})`}</span>`;
        })
        .join('');

    const selSpec = LOCO_SPECS[this.composeLoco];
    let bodyHtml = '';

    if (this.workshopTab === 'stock') {
      const locoCost = selSpec.cost;
      const locoAfford = canAffordCost(this.state, locoCost);
      const locoCh1Guard = checkChapter1ReserveForOptionalSpend(this.state, locoCost);
      const locoStallOk = yardCap.usedLocoStalls < yardCap.maxLocoStalls;
      const canBuildLocoToStall = histUnlock.ok && locoStallOk && locoCh1Guard.ok && locoAfford.ok;
      const locoQuote = getCashImportQuote(this.state, locoCost);
      const totalLocoCash = locoCost.cash + locoQuote.totalCash;
      const wagonTypes: WagonType[] = ['hopper', 'flatbed', 'coach', 'livestock', 'tanker'];
      const defaultTrain =
        (this.selectedTrainId && this.state.trains[this.selectedTrainId]) ||
        (this.composerTrainId && this.state.trains[this.composerTrainId]) ||
        null;
      const resolvedWagonTargetId =
        this.workshopWagonTarget === 'stall'
          ? 'stall'
          : this.workshopWagonTarget && this.state.trains[this.workshopWagonTarget]
            ? this.workshopWagonTarget
            : defaultTrain?.id ?? 'stall';
      const coupleTargetTrain =
        resolvedWagonTargetId !== 'stall' ? this.state.trains[resolvedWagonTargetId] ?? null : null;
      const allTrainsList = Object.values(this.state.trains);

      bodyHtml = `
        <div class="muted" style="margin-bottom:6px;padding:4px 6px;background:rgba(112,79,36,0.1);border-radius:5px;">
          Stock: <strong class="val-cash">$${Math.floor(this.state.cash)}</strong> · <strong>${Math.floor(stock.iron)}</strong> Ore · <strong>${Math.floor(stock.timber)}</strong> Wood · <strong>${Math.floor(stock.coal)}</strong> Coal
        </div>
        <div class="card" style="border-color:var(--border-brass);">
          <div class="row" style="margin-bottom:5px;">
            <strong style="color:var(--accent-gold);">1. Order Locomotive → Engine Stall</strong>
            <span class="muted">${yardCap.usedLocoStalls}/${yardCap.maxLocoStalls} stalls</span>
          </div>
          <div class="muted" style="font-size:10px;margin-bottom:3px;">Early Pioneers (1804–1829)</div>
          <div class="row" style="margin-bottom:5px;flex-wrap:wrap;gap:4px;">${renderLocoBtns(earlyLocos)}</div>
          <div class="muted" style="font-size:10px;margin-bottom:3px;">Victorian &amp; Express Era</div>
          <div class="row" style="margin-bottom:6px;flex-wrap:wrap;gap:4px;">${renderLocoBtns(laterLocos)}</div>
          <div class="row" style="gap:8px;padding:6px;background:rgba(112,79,36,0.09);border-radius:5px;margin-bottom:6px;">
            ${renderLocoSvg(this.composeLoco, undefined, false)}
            <div style="flex:1;">
              <strong style="font-size:12px;">${selSpec.label}</strong>
              <div class="muted" style="font-size:10px;">${selSpec.eraLabel}</div>
              <div class="muted" style="font-size:10px;">Speed ${selSpec.baseMaxSpeed.toFixed(2)} u/s · Power ${selSpec.tractivePower} · Mass ${selSpec.mass}t</div>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;">${formatChecklist(locoCost)}</div>
          <button class="btn btn-primary" id="btn-ws-build-loco" style="width:100%;" ${!canBuildLocoToStall ? 'disabled' : ''}>
            ${
              !histUnlock.ok
                ? histUnlock.reason
                : !locoStallOk
                  ? 'Engine Stalls Full (Build/Upgrade Engine Yard)'
                  : !locoCh1Guard.ok
                    ? locoCh1Guard.reason
                    : !locoAfford.ok
                      ? locoAfford.reason
                      : 'Build Locomotive into Engine Stall'
            }
          </button>
          ${
            !canBuildLocoToStall && histUnlock.ok && locoStallOk && locoQuote.totalUnits > 0 && this.state.cash >= totalLocoCash
              ? `<button class="btn" id="btn-ws-cash-loco" style="width:100%;margin-top:4px;">💰 Import Missing ($${locoQuote.totalCash}) &amp; Build to Stall ($${totalLocoCash})</button>`
              : !histUnlock.ok && eraSnap.readyForUnveiling
                ? `<button class="btn" id="btn-fleet-unveil" style="width:100%;margin-top:4px;">🎺 Hold ${eraSnap.nextEra?.dateLabel ?? 'Grand'} Unveiling</button>`
                : !histUnlock.ok && bestUnlockedLoco !== this.composeLoco
                  ? `<button class="btn" id="btn-fleet-switch-unlocked" data-switch-loco="${bestUnlockedLoco}" style="width:100%;margin-top:4px;">🚂 Select ${LOCO_SPECS[bestUnlockedLoco].label}</button>`
                  : ''
          }
        </div>

        <div class="card" style="border-color:var(--border-brass);">
          <div class="row" style="margin-bottom:5px;gap:6px;">
            <strong style="color:var(--accent-gold);">${
              coupleTargetTrain
                ? `2. Order Wagons → Couple to ${coupleTargetTrain.name}`
                : '2. Order Wagons → Wagon Stall'
            }</strong>
            <span class="muted">${
              coupleTargetTrain
                ? `${coupleTargetTrain.wagons.length}/5 wagons`
                : `${yardCap.usedWagonStalls}/${yardCap.maxWagonStalls} stalls`
            }</span>
          </div>
          ${
            allTrainsList.length > 0
              ? `<div class="row" style="gap:4px;margin-bottom:6px;">
                   <span class="muted" style="font-size:10px;">Target:</span>
                   <select id="sel-ws-wagon-target" style="flex:1;">
                     ${allTrainsList.map((tr) => `<option value="${tr.id}" ${coupleTargetTrain?.id === tr.id ? 'selected' : ''}>🚂 Couple to ${tr.name} (${tr.wagons.length}/5)</option>`).join('')}
                     <option value="stall" ${!coupleTargetTrain ? 'selected' : ''}>🚃 Build to Wagon Stall (${yardCap.usedWagonStalls}/${yardCap.maxWagonStalls})</option>
                   </select>
                 </div>`
              : ''
          }
          <div class="stall-tray">
            ${wagonTypes
              .map((wt) => {
                const sp = WAGON_SPECS[wt];
                const wagUnlock = isWagonUnlocked(this.state, wt);
                const locked = !wagUnlock.ok;
                const lockLabel = sp.requiredEraIndex ? '1829 Rocket' : `Lv${sp.requiredTownLevel}`;
                const afford = canAffordCost(this.state, sp.cost);
                const ch1Guard = checkChapter1ReserveForOptionalSpend(this.state, sp.cost);
                const capOk = coupleTargetTrain
                  ? coupleTargetTrain.wagons.length < 5
                  : yardCap.usedWagonStalls < yardCap.maxWagonStalls;
                const q = getCashImportQuote(this.state, sp.cost);
                const totalCashW = sp.cost.cash + q.totalCash;
                const canCashW = !locked && capOk && ch1Guard.ok && q.totalUnits > 0 && this.state.cash >= totalCashW;
                const btnAttr = coupleTargetTrain
                  ? `data-ws-couple-wag="${wt}" data-target-train="${coupleTargetTrain.id}"`
                  : `data-ws-build-wag="${wt}"`;
                const cashBtnAttr = coupleTargetTrain
                  ? `data-ws-cash-couple-wag="${wt}" data-target-train="${coupleTargetTrain.id}"`
                  : `data-ws-cash-wag="${wt}"`;
                const btnLabel = locked
                  ? `🔒 ${lockLabel}`
                  : !capOk
                    ? coupleTargetTrain
                      ? 'Train Full (5/5)'
                      : 'Stall Full'
                    : !ch1Guard.ok
                      ? 'Ch.1 Reserved'
                      : coupleTargetTrain
                        ? '+ Build & Couple'
                        : '+ Build to Stall';
                return `
                  <div class="stall-wagon-chip" style="flex:1 1 46%;align-items:stretch;" title="${ch1Guard.ok ? (wagUnlock.reason ?? sp.label) : ch1Guard.reason}">
                    <div class="row" style="gap:6px;">
                      ${renderWagonSvg(wt, null, 0.55, true)}
                      <div style="flex:1;text-align:left;">
                        <strong>${locked ? '🔒 ' : ''}${sp.label.split(' ')[0]}</strong>
                        <div class="muted" style="font-size:9px;">${sp.capacity}u · ${sp.allowedCargo.join('/')}</div>
                        <div class="muted" style="font-size:9px;">${this.formatCost(sp.cost)}</div>
                      </div>
                    </div>
                    <button class="btn btn-primary" ${btnAttr} style="margin-top:4px;font-size:10px;padding:3px;" ${locked || !capOk || !ch1Guard.ok || !afford.ok ? 'disabled' : ''}>
                      ${btnLabel}
                    </button>
                    ${
                      canCashW && !afford.ok
                        ? `<button class="btn" ${cashBtnAttr} style="margin-top:3px;font-size:9px;padding:2px;">💰 ${coupleTargetTrain ? 'Cash & Couple' : 'Cash Build'} ($${totalCashW})</button>`
                        : ''
                    }
                  </div>
                `;
              })
              .join('')}
          </div>
          <button class="btn" id="btn-ws-goto-trains" style="width:100%;margin-top:6px;">🚂 Go Couple &amp; Dispatch in Trains (T) →</button>
        </div>
      `;
    } else if (this.workshopTab === 'quick') {
      const cost = computeTrainComposeCost(this.composeLoco, this.composeWagons);
      const buildCheck =
        depots.length > 0
          ? canBuildTrain(this.state, this.composeDepotId, this.composeLoco, this.composeWagons)
          : { ok: false, reason: 'Build Station Beside Town First' };
      const trainAdvice = !buildCheck.ok
        ? getTrainBuildAdvice(this.state, this.composeDepotId, this.composeLoco, this.composeWagons)
        : null;
      const coachUnlock = isWagonUnlocked(this.state, 'coach');
      const cashQuote = getCashImportQuote(this.state, cost);
      const surplusPreview = getSurplusStockSalePreview(this.state, 15);
      const totalCashBuyAndBuild = cost.cash + cashQuote.totalCash;
      const wagonReqOk = this.composeWagons.every((wt) => isWagonUnlocked(this.state, wt).ok);

      const actionableBuyBlock = !buildCheck.ok
        ? (() => {
            const btns: string[] = [];
            if (!histUnlock.ok) {
              if (eraSnap.readyForUnveiling) {
                btns.push(
                  `<button class="btn btn-primary" id="btn-fleet-unveil" style="width:100%;">🎺 Hold ${eraSnap.nextEra?.dateLabel ?? 'Grand'} Unveiling Now</button>`
                );
              }
              if (bestUnlockedLoco !== this.composeLoco) {
                btns.push(
                  `<button class="btn btn-primary" id="btn-fleet-switch-unlocked" data-switch-loco="${bestUnlockedLoco}" style="width:100%;">🚂 Select Unlocked ${LOCO_SPECS[bestUnlockedLoco].label}</button>`
                );
              }
            } else if (depots.length > 0 && wagonReqOk && cashQuote.totalUnits > 0) {
              if (this.state.cash >= totalCashBuyAndBuild) {
                btns.push(
                  `<button class="btn btn-primary" id="btn-buy-and-build-train" style="width:100%;">💰 Buy Missing (${cashQuote.label}: $${cashQuote.totalCash}) &amp; Launch Now ($${totalCashBuyAndBuild})</button>`
                );
              } else {
                btns.push(
                  `<div class="muted" style="font-size:10px;color:var(--accent-red);">Need $${totalCashBuyAndBuild} total to buy supplies ($${cashQuote.totalCash}) &amp; build ($${cost.cash}).</div>`
                );
              }
            }
            if (surplusPreview.revenue > 0 && (this.state.cash < totalCashBuyAndBuild || this.state.cash < cost.cash)) {
              btns.push(
                `<button class="btn" id="btn-fleet-sell-surplus" style="width:100%;">💵 Sell Surplus (${surplusPreview.summary}) for +$${surplusPreview.revenue}</button>`
              );
            }
            if (histUnlock.ok && depots.length > 0 && (cashQuote.totalUnits > 0 || this.state.cash < cost.cash)) {
              btns.push(
                `<button class="btn" id="btn-fleet-open-market" style="width:100%;">📦 Open Supply Market &amp; Bank (B)</button>`
              );
            }
            return btns.length > 0
              ? `<div style="display:flex;flex-direction:column;gap:5px;margin-top:6px;">${btns.join('')}</div>`
              : this.renderUnblockAdviceHtml(trainAdvice, 'How to Manufacture This Train');
          })()
        : '';

      bodyHtml = `
        <div class="card" style="border-color:var(--border-brass);">
          <div class="row" style="margin-bottom:5px;">
            <span style="font-weight:700;color:var(--accent-gold);">Quick Full Train Dispatch</span>
            <span class="muted">Town Tier Lv ${maxTownLv}</span>
          </div>
          ${
            depots.length === 0
              ? `<div class="muted" style="margin-bottom:6px;">No tracked Station yet. Build your first Train Station beside Millbrook so trains can spawn on track!</div>
                 <button class="btn btn-primary" id="btn-fleet-build-first-station" style="width:100%;margin-bottom:6px;">Build First Station at Millbrook</button>`
              : `<div class="row" style="margin-bottom:6px;">
                   <span class="muted">Launch at:</span>
                   <select id="comp-depot" style="flex:1;">
                     ${depots.map((d) => `<option value="${d.id}" ${d.id === this.composeDepotId ? 'selected' : ''}>${d.name}</option>`).join('')}
                   </select>
                 </div>`
          }
          <div class="row" style="margin-bottom:5px;flex-wrap:wrap;gap:4px;">${renderLocoBtns(earlyLocos)}</div>
          <div class="row" style="margin-bottom:6px;flex-wrap:wrap;gap:4px;">${renderLocoBtns(laterLocos)}</div>
          ${renderConsistStripSvg({ locoType: this.composeLoco, wagons: this.composeWagons }, true)}
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:5px 0;">
            ${
              this.composeWagons.length > 0
                ? this.composeWagons
                    .map((wt, idx) => {
                      const sp = WAGON_SPECS[wt];
                      return `<button class="btn" data-comp-rm-wag="${idx}" style="font-size:10px;padding:1px 6px;" title="Remove ${sp.label}">× ${sp.label.split(' ')[0]} (${sp.allowedCargo.join('/')})</button>`;
                    })
                    .join('')
                : '<span class="muted" style="font-size:10px;">No wagons selected — add below</span>'
            }
          </div>
          <div class="row" style="margin:4px 0 5px;flex-wrap:wrap;">
            <span class="muted" style="font-size:10px;">Presets:</span>
            <button class="btn" data-preset="starter" style="font-size:10px;padding:2px 6px;">Starter Mix</button>
            <button class="btn" data-preset="ore" style="font-size:10px;padding:2px 6px;">Coal/Ore</button>
            <button class="btn" data-preset="timber" style="font-size:10px;padding:2px 6px;">Wood</button>
            <button class="btn" data-preset="passengers" style="font-size:10px;padding:2px 6px;${!coachUnlock.ok ? 'opacity:0.72;' : ''}" ${!coachUnlock.ok ? 'disabled title="Unlocks with 1829 Rocket"' : ''}>${coachUnlock.ok ? '' : '🔒 '}Express Coaches</button>
            <button class="btn" data-preset="water" style="font-size:10px;padding:2px 6px;">Water</button>
          </div>
          <div class="row" style="margin-bottom:6px;flex-wrap:wrap;gap:4px;">
            ${(() => {
              const ch1Limit = !this.state.guideCompletedChapters.includes(0) ? 2 : 5;
              const atWagCap = this.composeWagons.length >= ch1Limit;
              const cattleUnlock = isWagonUnlocked(this.state, 'livestock');
              return `
                <button class="btn" data-add-wag="hopper" ${atWagCap ? 'disabled' : ''}>+ Hopper (Coal/Ore)</button>
                <button class="btn" data-add-wag="flatbed" ${atWagCap ? 'disabled' : ''}>+ Flatbed (Wood)</button>
                <button class="btn" data-add-wag="coach" style="${!coachUnlock.ok ? 'opacity:0.72;' : ''}" ${!coachUnlock.ok || atWagCap ? 'disabled' : ''} ${!coachUnlock.ok ? `title="${coachUnlock.reason}"` : ''}>${coachUnlock.ok ? '' : '🔒 '}+ Coach (Pass.)</button>
                <button class="btn" data-add-wag="livestock" style="${!cattleUnlock.ok ? 'opacity:0.72;' : ''}" ${!cattleUnlock.ok || atWagCap ? 'disabled' : ''} ${!cattleUnlock.ok ? `title="${cattleUnlock.reason}"` : ''}>${cattleUnlock.ok ? '' : '🔒 '}+ Cattle</button>
                <button class="btn" data-add-wag="tanker" ${atWagCap ? 'disabled' : ''}>+ Tanker (Water)</button>
                <button class="btn" id="comp-clear-wag">Clear</button>
                ${ch1Limit < 5 ? '<div class="muted" style="width:100%;font-size:10px;margin-top:2px;">Starter Charter: 2 wagons max on 1-hex station (longer 5-wagon trains unlock once Line #1 runs!).</div>' : ''}
              `;
            })()}
          </div>
          <div class="row" style="margin-bottom:6px;">
            <span class="muted">Assign Line:</span>
            <select id="comp-line" style="flex:1;">
              <option value="">-- Pick Route Next --</option>
              ${lines.map((l) => `<option value="${l.id}" ${l.id === this.composeLineId ? 'selected' : ''}>${l.name}</option>`).join('')}
            </select>
          </div>
          ${(() => {
            const idleExisting = Object.values(this.state.trains).find((tr) => !tr.lineId || tr.parkedInYard);
            if (!idleExisting) return '';
            return `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 7px;margin-bottom:6px;border-radius:5px;background:rgba(196,140,34,0.14);border:1px solid rgba(196,140,34,0.45);font-size:10px;">
                      <span>Unassigned train ready: <strong>${idleExisting.name}</strong></span>
                      <button class="btn" id="btn-ws-use-idle-train" data-train-id="${idleExisting.id}" style="padding:2px 6px;font-size:10px;">Use ${idleExisting.name} →</button>
                    </div>`;
          })()}
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;">${formatChecklist(cost)}</div>
          <button class="btn btn-primary" id="btn-build-train" style="width:100%;" ${!buildCheck.ok || depots.length === 0 ? 'disabled' : ''}>${
            !buildCheck.ok
              ? buildCheck.reason
              : this.isDuplicateArmed('ws-quick-build')
                ? `⚠ Click Again to Confirm Extra Train ($${cost.cash})`
                : this.composeLineId
                  ? 'Manufacture & Dispatch Full Train'
                  : Object.values(this.state.buildings).filter((b) => b.type === 'train_stop').length >= 2
                    ? 'Manufacture Train & Pick Route →'
                    : 'Manufacture Train at Train Yard'
          }</button>
          ${actionableBuyBlock}
        </div>
      `;
    } else {
      const trainsList = Object.values(this.state.trains);
      if (!this.overhaulTrainId || !this.state.trains[this.overhaulTrainId]) {
        this.overhaulTrainId = this.composerTrainId ?? trainsList[0]?.id ?? null;
      }
      const ot = this.overhaulTrainId ? this.state.trains[this.overhaulTrainId] : null;
      if (!ot) {
        bodyHtml = '<div class="muted">No locomotives built yet — order one in Stock tab first!</div>';
      } else {
        const boilerCost = getTrainUpgradeCost('boiler', ot.boilerLevel);
        const tenderCost = getTrainUpgradeCost('tender', ot.tenderLevel);
        const brakesCost = getTrainUpgradeCost('brakes', ot.brakeLevel ?? 1);
        const repairCost = getTrainRepairCost(ot);
        const decommRefund = getTrainDecommissionRefund(ot, this.state);
        const liveryHtml = TRAIN_LIVERIES.map((liv) => {
          const active = (ot.liveryColor ?? '') === liv.color;
          const bg = liv.color || '#485058';
          return `<button class="btn ${active ? 'active' : ''}" data-ws-livery="${liv.color}" title="${liv.label}${liv.color ? ` ($${TRAIN_LIVERY_COST})` : ' (Free)'}" style="width:26px;height:22px;padding:0;background:${bg};border:${active ? '2px solid var(--accent-gold)' : '1px solid rgba(255,255,255,0.25)'};"></button>`;
        }).join('');
        bodyHtml = `
          <div class="row" style="gap:4px;margin-bottom:6px;">
            <span class="muted">Train:</span>
            <select id="sel-overhaul-train" style="flex:1;">
              ${trainsList.map((t) => `<option value="${t.id}" ${t.id === ot.id ? 'selected' : ''}>${t.name} (${t.parkedInYard ? 'Parked' : 'Active'})</option>`).join('')}
            </select>
          </div>
          ${renderLocoSvg(ot.locoType, ot.liveryColor, false)}
          ${this.renderLocoUpgradeCardHtml(ot, 'ws-upgrade-loco', 'btn-ws-tradein-loco')}
          <div class="card" style="margin-top:6px;">
            <div style="font-weight:700;margin-bottom:5px;">Mechanical Upgrades</div>
            <button class="btn" id="ws-up-boiler" style="width:100%;margin-bottom:4px;" ${!boilerCost || !canAffordCost(this.state, boilerCost).ok || (ot.boilerLevel === 2 && maxTownLv < 3) ? 'disabled' : ''}>
              ${boilerCost ? `Upgrade Boiler Lv${ot.boilerLevel + 1} (${this.formatCost(boilerCost)})` : 'Boiler Lv3 Superheater (Max)'}
            </button>
            <button class="btn" id="ws-up-tender" style="width:100%;margin-bottom:4px;" ${!tenderCost || !canAffordCost(this.state, tenderCost).ok ? 'disabled' : ''}>
              ${tenderCost ? `Upgrade Tender Lv2 (${this.formatCost(tenderCost)})` : 'Tender Lv2 (Max)'}
            </button>
            <button class="btn" id="ws-up-brakes" style="width:100%;" ${!brakesCost || !canAffordCost(this.state, brakesCost).ok ? 'disabled' : ''}>
              ${brakesCost ? `Upgrade Steam Brakes Lv2 (${this.formatCost(brakesCost)})` : 'Steam Brakes Lv2 (Max)'}
            </button>
          </div>
          <div class="card">
            <div style="font-weight:700;margin-bottom:5px;">Name, Livery &amp; Repair</div>
            <div class="row" style="gap:4px;margin-bottom:6px;">
              <input type="text" id="ws-train-name" value="${ot.name.replace(/"/g, '&quot;')}" maxlength="28" style="flex:1;min-width:0;padding:3px 6px;border-radius:4px;border:1px solid var(--border-subtle);background:rgba(20,16,12,0.55);color:var(--text-cream);font-family:inherit;font-size:11px;" />
              <button class="btn" id="ws-rename-btn">Rename</button>
            </div>
            <div class="row" style="margin-bottom:6px;gap:4px;">
              <span class="muted" style="font-size:10px;">Paint ($${TRAIN_LIVERY_COST}):</span>
              <div style="display:flex;gap:4px;flex-wrap:wrap;">${liveryHtml}</div>
            </div>
            <div class="row" style="gap:4px;">
              <button class="btn" id="ws-polish-btn" style="flex:1;" ${this.state.cash < TRAIN_POLISH_COST ? 'disabled' : ''}>
                ${ot.polished ? '✨ Re-Polish' : '✨ Polish'} ($${TRAIN_POLISH_COST})
              </button>
              <button class="btn" id="ws-repair-btn" style="flex:1;" ${repairCost <= 0 || this.state.cash < repairCost ? 'disabled' : ''}>
                ${repairCost <= 0 ? '🔧 Mint (100%)' : `🔧 Repair ($${repairCost})`}
              </button>
            </div>
            <button class="btn btn-danger" id="ws-decomm-btn" style="width:100%;margin-top:6px;">
              🗑 Scrap Whole Train (+${this.formatCost(decommRefund)})
            </button>
          </div>
        `;
      }
    }

    this.drawerEl.innerHTML = `
      <div class="drawer-header">
        <span class="drawer-title">🏭 Locomotive &amp; Carriage Works</span>
        <button class="btn" id="btn-close-drawer">✕</button>
      </div>
      <div class="row" style="gap:4px;margin-bottom:8px;">
        <button class="btn ${this.workshopTab === 'stock' ? 'active' : ''}" id="tab-ws-stock" style="flex:1;">🏭 Stock → Stalls</button>
        <button class="btn ${this.workshopTab === 'quick' ? 'active' : ''}" id="tab-ws-quick" style="flex:1;">⚡ Quick Train</button>
        <button class="btn ${this.workshopTab === 'overhaul' ? 'active' : ''}" id="tab-ws-overhaul" style="flex:1;">🔧 Overhaul</button>
      </div>
      ${bodyHtml}
    `;

    this.bindUnblockButtons(this.drawerEl);
    this.drawerEl.querySelector('#btn-close-drawer')!.addEventListener('click', () => this.toggleDrawer('none'));
    this.drawerEl.querySelector('#tab-ws-stock')!.addEventListener('click', () => {
      this.workshopTab = 'stock';
      this.renderWorkshopDrawer();
    });
    this.drawerEl.querySelector('#tab-ws-quick')!.addEventListener('click', () => {
      this.workshopTab = 'quick';
      this.renderWorkshopDrawer();
    });
    this.drawerEl.querySelector('#tab-ws-overhaul')!.addEventListener('click', () => {
      this.workshopTab = 'overhaul';
      this.renderWorkshopDrawer();
    });
    this.drawerEl.querySelectorAll('[data-loco]').forEach((el) => {
      el.addEventListener('click', () => {
        this.composeLoco = (el as HTMLElement).dataset.loco as LocoType;
        this.renderWorkshopDrawer();
      });
    });
    this.drawerEl.querySelector('#btn-fleet-unveil')?.addEventListener('click', () => {
      this.cb.onTriggerEraUnveiling();
    });
    this.drawerEl.querySelector('#btn-fleet-switch-unlocked')?.addEventListener('click', (e) => {
      this.composeLoco = (e.currentTarget as HTMLElement).dataset.switchLoco as LocoType;
      this.renderWorkshopDrawer();
    });
    this.drawerEl.querySelector('#btn-ws-build-loco')?.addEventListener('click', () => {
      const res = manufactureLocomotiveToYard(this.state, this.composeLoco, this.composeDepotId || undefined);
      if (res.ok && res.train) {
        this.cb.onPlaySound('whistle');
        this.composerTrainId = res.train.id;
        this.workshopWagonTarget = res.train.id;
        this.pushToast(`Built ${res.train.name} into Engine Stall! Build & couple wagons below.`);
        this.renderWorkshopDrawer();
        this.renderInspector();
        this.renderDock();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
    this.drawerEl.querySelector('#btn-ws-cash-loco')?.addEventListener('click', () => {
      const res = buyAndManufactureLocomotiveToYardWithCash(this.state, this.composeLoco, this.composeDepotId || undefined);
      if (res.ok && res.train) {
        this.cb.onPlaySound('whistle');
        this.composerTrainId = res.train.id;
        this.workshopWagonTarget = res.train.id;
        this.pushToast(`Imported ${res.importedSummary ?? 'supplies'} & built ${res.train.name} into Stall (-$${res.totalCashSpent})!`);
        this.renderWorkshopDrawer();
        this.renderInspector();
        this.renderDock();
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
    this.drawerEl.querySelector('#sel-ws-wagon-target')?.addEventListener('change', (e) => {
      this.workshopWagonTarget = (e.target as HTMLSelectElement).value;
      this.renderWorkshopDrawer();
    });
    this.drawerEl.querySelectorAll('[data-ws-couple-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const wt = (el as HTMLElement).dataset.wsCoupleWag as WagonType;
        const tid = (el as HTMLElement).dataset.targetTrain!;
        const tr = this.state.trains[tid];
        if (!tr) return;
        const res = addWagonToTrain(this.state, tid, wt);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Built & coupled ${WAGON_SPECS[wt].label} onto ${tr.name}!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.drawerEl.querySelectorAll('[data-ws-cash-couple-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const wt = (el as HTMLElement).dataset.wsCashCoupleWag as WagonType;
        const tid = (el as HTMLElement).dataset.targetTrain!;
        const tr = this.state.trains[tid];
        if (!tr) return;
        if (tr.wagons.length >= 5) {
          this.pushToast('Maximum 5 wagons per trainset');
          return;
        }
        const sp = WAGON_SPECS[wt];
        const ch1 = checkChapter1ReserveForOptionalSpend(this.state, sp.cost);
        if (!ch1.ok && ch1.reason) {
          this.pushToast(ch1.reason);
          return;
        }
        const q = getCashImportQuote(this.state, sp.cost);
        if (this.state.cash < sp.cost.cash + q.totalCash) {
          this.pushToast(`Need $${sp.cost.cash + q.totalCash}`);
          return;
        }
        if (q.totalUnits > 0) {
          const imp = buyMissingResourcesWithCash(this.state, sp.cost);
          if (!imp.ok && imp.reason) {
            this.pushToast(imp.reason);
            return;
          }
        }
        const res = addWagonToTrain(this.state, tid, wt);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Built & coupled ${sp.label} onto ${tr.name} (-$${sp.cost.cash + q.totalCash})!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.drawerEl.querySelectorAll('[data-ws-build-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const wt = (el as HTMLElement).dataset.wsBuildWag as WagonType;
        const res = manufactureWagonToYard(this.state, wt);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Built ${WAGON_SPECS[wt].label} into Wagon Stall!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.drawerEl.querySelectorAll('[data-ws-cash-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const wt = (el as HTMLElement).dataset.wsCashWag as WagonType;
        const res = buyAndManufactureWagonToYardWithCash(this.state, wt);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Built ${WAGON_SPECS[wt].label} into Wagon Stall (-$${res.totalCashSpent})!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
    });
    this.drawerEl.querySelector('#btn-ws-goto-trains')?.addEventListener('click', () => {
      this.activeDrawer = 'fleet';
      this.renderDrawer();
      this.renderDock();
    });
    this.drawerEl.querySelector('#btn-ws-use-idle-train')?.addEventListener('click', (e) => {
      const tid = (e.currentTarget as HTMLElement).dataset.trainId;
      if (tid) {
        this.composerTrainId = tid;
        this.activeDrawer = 'fleet';
        this.renderDrawer();
        this.renderDock();
      }
    });
    this.drawerEl.querySelectorAll('[data-comp-rm-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number((el as HTMLElement).dataset.compRmWag);
        if (idx >= 0 && idx < this.composeWagons.length) {
          this.composeWagons.splice(idx, 1);
          this.renderWorkshopDrawer();
        }
      });
    });
    this.drawerEl.querySelector('#btn-buy-and-build-train')?.addEventListener('click', () => {
      const hasIdle = Object.values(this.state.trains).some((t) => !t.lineId || t.parkedInYard);
      const lineHasTrain = Boolean(this.composeLineId && Object.values(this.state.trains).some((t) => t.lineId === this.composeLineId));
      if ((hasIdle || lineHasTrain) && !this.isDuplicateArmed('ws-quick-buy')) {
        this.armDuplicate('ws-quick-buy');
        this.pushToast('Another train already exists for this role — click once more to confirm buying an extra copy.');
        return;
      }
      this.clearArmedDuplicate();
      const res = buyAndBuildTrainWithCash(
        this.state,
        this.composeDepotId,
        this.composeLoco,
        [...this.composeWagons],
        this.composeLineId || null
      );
      if (res.ok && res.train) {
        this.cb.onPlaySound('whistle');
        this.composerTrainId = res.train.id;
        this.pushToast(
          res.importedSummary
            ? `Imported ${res.importedSummary} & built ${res.train.name}! (-$${res.totalCashSpent})`
            : `Built ${res.train.name}!`
        );
        this.activeDrawer = 'none';
        this.selectedHexKey = null;
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
        this.renderDock();
        this.cb.onTrainLaunched(res.train.id);
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
    this.drawerEl.querySelector('#btn-fleet-sell-surplus')?.addEventListener('click', () => {
      const res = sellSurplusStockForCash(this.state, 15);
      if (res.ok) {
        this.cb.onPlaySound('cash');
        this.pushToast(`Sold ${res.summary} (+$${res.revenue})`);
        this.renderWorkshopDrawer();
        this.renderDock();
      }
    });
    this.drawerEl.querySelector('#btn-fleet-open-market')?.addEventListener('click', () => {
      this.toggleDrawer('bank');
    });
    this.drawerEl.querySelector('#btn-fleet-build-first-station')?.addEventListener('click', () => {
      const rwHex = this.state.buildings[this.state.railworksId]?.hexKey ?? '0,0';
      this.cb.onBuildFirstStation(rwHex);
    });
    this.drawerEl.querySelector('#comp-depot')?.addEventListener('change', (e) => {
      this.composeDepotId = (e.target as HTMLSelectElement).value;
    });
    this.drawerEl.querySelector('#comp-line')?.addEventListener('change', (e) => {
      this.composeLineId = (e.target as HTMLSelectElement).value;
    });
    this.drawerEl.querySelectorAll('[data-preset]').forEach((el) => {
      el.addEventListener('click', () => {
        const p = (el as HTMLElement).dataset.preset;
        this.composeWagons =
          p === 'starter'
            ? ['hopper', 'flatbed']
            : p === 'timber'
              ? ['flatbed', 'flatbed']
              : p === 'passengers'
                ? ['coach', 'coach']
                : p === 'water'
                  ? ['tanker', 'tanker']
                  : ['hopper', 'hopper'];
        this.renderWorkshopDrawer();
      });
    });
    this.drawerEl.querySelectorAll('[data-add-wag]').forEach((el) => {
      el.addEventListener('click', () => {
        const ch1Limit = !this.state.guideCompletedChapters.includes(0) ? 2 : 5;
        if (this.composeWagons.length < ch1Limit) {
          this.composeWagons.push((el as HTMLElement).dataset.addWag as WagonType);
          this.renderWorkshopDrawer();
        }
      });
    });
    this.drawerEl.querySelector('#comp-clear-wag')?.addEventListener('click', () => {
      this.composeWagons = [];
      this.renderWorkshopDrawer();
    });
    this.drawerEl.querySelector('#btn-build-train')?.addEventListener('click', () => {
      const hasIdle = Object.values(this.state.trains).some((t) => !t.lineId || t.parkedInYard);
      const lineHasTrain = Boolean(this.composeLineId && Object.values(this.state.trains).some((t) => t.lineId === this.composeLineId));
      if ((hasIdle || lineHasTrain) && !this.isDuplicateArmed('ws-quick-build')) {
        this.armDuplicate('ws-quick-build');
        this.renderWorkshopDrawer();
        this.pushToast('Another train already exists — click Confirm to buy an extra copy, or use the existing train above.');
        return;
      }
      this.clearArmedDuplicate();
      const buildCost = computeTrainComposeCost(this.composeLoco, this.composeWagons);
      const res = buildTrainAtDepot(
        this.state,
        this.composeDepotId,
        this.composeLoco,
        [...this.composeWagons],
        this.composeLineId || null
      );
      if (res.ok && res.train) {
        this.composerTrainId = res.train.id;
        this.cb.onRecordUndo({
          kind: 'build_train',
          label: `Build ${res.train.name}`,
          trainId: res.train.id,
          cost: buildCost,
        });
        this.cb.onPlaySound('whistle');
        this.pushToast(`Built ${res.train.name}!`);
        this.activeDrawer = 'none';
        this.selectedHexKey = null;
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
        this.renderDock();
        this.cb.onTrainLaunched(res.train.id);
      } else if (res.reason) {
        this.pushToast(res.reason);
      }
    });
    this.drawerEl.querySelector('#sel-overhaul-train')?.addEventListener('change', (e) => {
      this.overhaulTrainId = (e.target as HTMLSelectElement).value;
      this.renderWorkshopDrawer();
    });
    const ot = this.overhaulTrainId ? this.state.trains[this.overhaulTrainId] : undefined;
    if (ot) {
      this.bindLocoUpgradeCard(this.drawerEl, ot, 'ws-upgrade-loco', 'btn-ws-tradein-loco');
      this.drawerEl.querySelector('#ws-up-boiler')?.addEventListener('click', () => {
        const res = upgradeTrain(this.state, ot.id, 'boiler');
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Upgraded ${ot.name} Boiler!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
        }
      });
      this.drawerEl.querySelector('#ws-up-tender')?.addEventListener('click', () => {
        const res = upgradeTrain(this.state, ot.id, 'tender');
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Upgraded ${ot.name} Tender!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
        }
      });
      this.drawerEl.querySelector('#ws-up-brakes')?.addEventListener('click', () => {
        const res = upgradeTrain(this.state, ot.id, 'brakes');
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.pushToast(`Upgraded ${ot.name} Brakes!`);
          this.renderWorkshopDrawer();
          this.renderInspector();
        }
      });
      this.drawerEl.querySelector('#ws-rename-btn')?.addEventListener('click', () => {
        const input = this.drawerEl.querySelector('#ws-train-name') as HTMLInputElement | null;
        if (!input) return;
        const res = renameTrain(this.state, ot.id, input.value);
        if (res.ok) {
          this.pushToast(`Renamed trainset to ${ot.name}`);
          this.renderWorkshopDrawer();
          this.renderInspector();
        }
      });
      this.drawerEl.querySelectorAll('[data-ws-livery]').forEach((el) => {
        el.addEventListener('click', () => {
          const color = (el as HTMLElement).dataset.wsLivery ?? '';
          const res = setTrainLivery(this.state, ot.id, color);
          if (res.ok) {
            this.cb.onPlaySound('build');
            this.renderWorkshopDrawer();
            this.renderInspector();
          } else if (res.reason) {
            this.pushToast(res.reason);
          }
        });
      });
      this.drawerEl.querySelector('#ws-polish-btn')?.addEventListener('click', () => {
        const res = polishTrain(this.state, ot.id);
        if (res.ok) {
          this.cb.onPlaySound('cash');
          this.renderWorkshopDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#ws-repair-btn')?.addEventListener('click', () => {
        const res = repairTrain(this.state, ot.id);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.renderWorkshopDrawer();
          this.renderInspector();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.drawerEl.querySelector('#ws-decomm-btn')?.addEventListener('click', () => {
        const prevTrainJson = JSON.stringify(ot);
        const res = decommissionTrain(this.state, ot.id);
        if (res.ok) {
          if (res.refund) {
            this.cb.onRecordUndo({
              kind: 'sell_train',
              label: `Scrap ${ot.name}`,
              prevTrainJson,
              refundGiven: { ...res.refund },
            });
          }
          this.cb.onPlaySound('cash');
          this.pushToast(`Scrapped ${res.name} (+$${res.refund?.cash ?? 0})`);
          if (this.selectedTrainId === ot.id) this.selectedTrainId = null;
          if (this.composerTrainId === ot.id) this.composerTrainId = null;
          this.overhaulTrainId = null;
          this.renderWorkshopDrawer();
          this.renderInspector();
          this.renderDock();
        }
      });
    }
  }

  renderInspector(): void {
    if (this.activeTool !== 'track') {
      this.cb.onPreviewTrackPlan(null);
    }
    this.renderCityView();
    if (this.selectedTrainId && this.state.trains[this.selectedTrainId]) {
      const t = this.state.trains[this.selectedTrainId];
      const isStalled = t.status === 'stalled_coal' || t.status === 'stalled_water';
      const lowCoal = t.coal / Math.max(1, t.maxCoal) < 0.25;
      const towFee = getEmergencyTowFee(this.state, t);
      const cond = Math.round(t.condition ?? 100);
      const rw = this.state.buildings[this.state.railworksId];
      const rwCoal = rw ? Math.floor(rw.storage.coal) : 0;
      const lines = Object.values(this.state.lines);
      const assignedLine = t.lineId ? this.state.lines[t.lineId] : null;
      const lineFlow = assignedLine ? diagnoseLineCargoFlow(this.state, assignedLine) : { ok: true, fixable: false };
      const hasAnyCargo = t.wagons.some((w) => w.amount > 0.5);

      const trainPerf = evaluateConsistPerformance(
        this.state,
        {
          locoType: t.locoType,
          wagons: t.wagons.map((w) => w.type),
          boilerLevel: t.boilerLevel,
          tenderLevel: t.tenderLevel,
          brakeLevel: t.brakeLevel,
          condition: t.condition,
          polished: t.polished,
        },
        t.lineId
      );
      const cargoSummary = hasAnyCargo
        ? t.wagons
            .filter((w) => w.amount > 0.5)
            .map((w) => `${Math.round(w.amount)} ${w.cargo}`)
            .join(', ')
        : 'Empty wagons';

      this.inspectorEl.style.display = 'block';
      this.inspectorEl.innerHTML = `
        <div class="drawer-header">
          <span class="drawer-title">🚂 ${t.name}${t.polished ? ' ✨' : ''}</span>
          <button class="btn" id="btn-close-insp">✕</button>
        </div>
        ${renderConsistStripSvg(t, true)}
        <div class="row" style="margin-top:4px;">
          <span class="muted">${LOCO_SPECS[t.locoType].label} · ${cond}%</span>
          <strong style="font-size:11px;color:var(--accent-green);">Est. $${Math.round(trainPerf.incomePerMin)}/min</strong>
        </div>
        <div class="muted" style="font-size:10px;margin:2px 0;">Cargo (${t.wagons.length}w): ${cargoSummary}</div>
        <div style="margin:4px 0;" data-live="train-status">${this.formatTrainStatus(t.status, t.speed, t.returningToYardId)}</div>
        <div class="muted">Coal: ${Math.round(t.coal)}/${t.maxCoal}</div>
        <div class="fuel-bar-wrap"><div class="fuel-coal" data-live="train-coal" style="width:${Math.round((t.coal / t.maxCoal) * 100)}%"></div></div>
        <div class="muted">Water: ${Math.round(t.water)}/${t.maxWater}</div>
        <div class="fuel-bar-wrap"><div class="fuel-water" data-live="train-water" style="width:${Math.round((t.water / t.maxWater) * 100)}%"></div></div>
        <div class="row" style="gap:4px;margin-top:6px;flex-wrap:wrap;">
          <button class="btn btn-primary" id="insp-open-composer" style="flex:1 1 46%;font-size:11px;">🎛 Trains HQ (T)</button>
          <button class="btn" id="insp-define-line" style="flex:1 1 46%;font-size:11px;">✨ Define New Line</button>
          ${
            t.parkedInYard
              ? `<button class="btn btn-primary" id="insp-dispatch-yard" style="flex:1 1 46%;font-size:11px;">▶ Dispatch from Yard</button>`
              : t.returningToYardId
                ? `<button class="btn" id="insp-recall-now" style="flex:1 1 46%;font-size:11px;" title="Instantly move into the Train Yard now">⚡ Recall to Yard Now</button>`
                : `<button class="btn" id="insp-park-yard" style="flex:1 1 46%;font-size:11px;" title="Route this train safely back along rails into the Train Yard to park and clear congestion">🏠 Return to Yard</button>`
          }
          <button class="btn" id="insp-open-workshop" style="flex:1 1 46%;font-size:11px;">🔧 Overhaul (W)</button>
        </div>
        ${this.renderLocoUpgradeCardHtml(t, 'insp-upgrade-loco', 'btn-insp-tradein-loco')}

        ${
          assignedLine && !lineFlow.ok
            ? (() => {
                const rec = getLineWagonRecommendation(this.state, assignedLine, lineFlow.blockedCargo);
                const isMissingWag = lineFlow.issueKind === 'missing_wagon_type';
                const canSwitchWags = isWagonUnlocked(this.state, rec.recommendedWagon).ok;
                return `<div class="card" style="border-color:var(--accent-red);margin-top:6px;background:rgba(164,48,34,0.12);">
                          <div style="font-weight:700;color:#8f2217;margin-bottom:3px;">⚠ Assigned Route Clogged</div>
                          <div style="font-size:11px;margin-bottom:6px;color:#3d1914;">${lineFlow.summary}</div>
                          ${
                            lineFlow.fixable
                              ? `<button class="btn btn-primary" id="insp-fix-train-line" data-line-id="${assignedLine.id}" style="width:100%;margin-bottom:4px;">🔧 Auto-Fix Route &amp; Unclog Now</button>`
                              : ''
                          }
                          ${
                            isMissingWag && canSwitchWags
                              ? `<button class="btn btn-primary" data-switch-line-wagons="${assignedLine.id}" style="width:100%;margin-bottom:4px;">🔄 Switch Wagons → ${WAGON_SPECS[rec.recommendedWagon].label}s</button>`
                              : ''
                          }
                          <button class="btn" id="insp-open-lines" style="width:100%;">📋 Edit Stops &amp; Filters (L)</button>
                        </div>`;
              })()
            : ''
        }

        ${
          isStalled || lowCoal
            ? `<div class="card" style="border-color:var(--accent-red);margin-top:6px;">
                 <div style="font-weight:700;color:var(--accent-red);margin-bottom:3px;">
                   ${isStalled ? '⚠ Train Out of Fuel — Recovery' : '⚠ Low Coal Warning'}
                 </div>
                 <div class="muted" style="font-size:10px;margin-bottom:6px;">
                   Trains refuel Coal automatically at Millbrook Station, Coal Mines, Depots, Storage Yards &amp; Coaling Towers.
                 </div>
                 <button class="btn btn-primary" id="insp-refuel" style="width:100%;margin-bottom:4px;" ${this.state.cash < EMERGENCY_REFUEL_COST ? 'disabled' : ''}>
                   ⛽ Refuel On Spot ($${EMERGENCY_REFUEL_COST} — Full Coal &amp; Water)
                 </button>
                 ${
                   rwCoal < 15
                     ? `<button class="btn" id="insp-buy-coal" style="width:100%;margin-bottom:4px;" ${this.state.cash < DIRECT_SUPPLY_PRICES.coal * 10 ? 'disabled' : ''}>
                          📦 Buy +10 Coal for Millbrook ($${DIRECT_SUPPLY_PRICES.coal * 10})
                        </button>`
                     : ''
                 }
                 ${
                   isStalled
                     ? `<button class="btn btn-danger" id="insp-tow" style="width:100%;">
                          🚜 Emergency Tow to Depot ($${towFee})
                        </button>`
                     : ''
                 }
               </div>`
            : ''
        }

        <div class="card" style="margin-top:6px;">
          <div style="font-weight:700;margin-bottom:4px;">Route &amp; Camera</div>
          <div class="row" style="gap:4px;">
            <select id="insp-line" style="flex:1;">
              <option value="">-- Unassigned --</option>
              ${lines.map((l) => `<option value="${l.id}" ${t.lineId === l.id ? 'selected' : ''}>${l.name}</option>`).join('')}
            </select>
            <button class="btn" id="insp-follow">Follow</button>
            <button class="btn" id="insp-closeup" title="Ultra-close Railfan view">👁</button>
          </div>
          ${hasAnyCargo ? `<button class="btn" id="insp-dump-cargo" style="width:100%;margin-top:5px;font-size:10px;" title="Empty cargo from wagons">Clear Cargo from Wagons</button>` : ''}
        </div>
      `;

      this.bindUnblockButtons(this.inspectorEl);
      this.bindLocoUpgradeCard(this.inspectorEl, t, 'insp-upgrade-loco', 'btn-insp-tradein-loco');

      this.inspectorEl.querySelector('#btn-close-insp')!.addEventListener('click', () => {
        this.selectedTrainId = null;
        this.renderInspector();
      });
      this.inspectorEl.querySelector('#insp-open-composer')?.addEventListener('click', () => {
        this.composerTrainId = t.id;
        this.hqSelection = { kind: 'train', trainId: t.id };
        this.activeDrawer = 'fleet';
        this.renderHint();
        this.renderDrawer();
        this.renderDock();
      });
      this.inspectorEl.querySelector('#insp-define-line')?.addEventListener('click', () => {
        this.startDefineLineForTrain(t.id);
      });
      this.inspectorEl.querySelector('#insp-park-yard')?.addEventListener('click', () => {
        const res = sendTrainToYard(this.state, t.id);
        if (res.ok) {
          this.cb.onPlaySound(res.parkedImmediately ? 'build' : 'whistle');
          if (res.parkedImmediately) this.cb.onFollowTrain(null);
          this.pushToast(
            res.parkedImmediately
              ? `Parked ${t.name} in ${res.yardName}`
              : `${t.name} routing safely back to ${res.yardName} to park!`
          );
          this.renderInspector();
          this.renderDrawer();
          this.renderDock();
        } else if (res.canRecall) {
          parkTrainInYard(this.state, t.id, res.yardId, true);
          this.cb.onPlaySound('build');
          this.cb.onFollowTrain(null);
          this.pushToast(`No track link to yard — recalled ${t.name} directly into ${res.yardName}!`);
          this.renderInspector();
          this.renderDrawer();
          this.renderDock();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.inspectorEl.querySelector('#insp-recall-now')?.addEventListener('click', () => {
        const res = parkTrainInYard(this.state, t.id, t.returningToYardId ?? undefined, true);
        if (res.ok) {
          this.cb.onPlaySound('build');
          this.cb.onFollowTrain(null);
          this.pushToast(`Docked ${t.name} in ${res.yardName}`);
          this.renderInspector();
          this.renderDrawer();
          this.renderDock();
        }
      });
      this.inspectorEl.querySelector('#insp-dispatch-yard')?.addEventListener('click', () => {
        const res = dispatchTrainFromYard(this.state, t.id);
        if (res.ok) {
          this.cb.onPlaySound('whistle');
          this.pushToast(`Dispatched ${t.name} from ${res.spawnName}!`);
          this.renderInspector();
          this.renderDrawer();
          this.renderDock();
          this.cb.onTrainLaunched(t.id);
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.inspectorEl.querySelector('#insp-open-workshop')?.addEventListener('click', () => {
        this.overhaulTrainId = t.id;
        this.composerTrainId = t.id;
        this.hqSelection = { kind: 'train', trainId: t.id };
        this.activeDrawer = 'fleet';
        this.renderHint();
        this.renderDrawer();
        this.renderDock();
      });
      this.inspectorEl.querySelector('#insp-fix-train-line')?.addEventListener('click', (ev) => {
        const lid = (ev.currentTarget as HTMLElement).dataset.lineId!;
        const line = this.state.lines[lid];
        const prevLinesJson = JSON.stringify(this.state.lines);
        const res = fixLineCargoFlow(this.state, lid);
        if (res.ok) {
          this.cb.onRecordUndo({ kind: 'lines_change', label: `Auto-fix ${line?.name ?? 'line'} cargo flow`, prevLinesJson });
          this.cb.onPlaySound('whistle');
          this.pushToast(res.changes[0] ?? 'Fixed clogged route!');
          this.cb.onFocusLine(lid);
        }
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
      });
      this.inspectorEl.querySelector('#insp-open-lines')?.addEventListener('click', () => {
        this.activeDrawer = 'lines';
        this.renderDrawer();
      });
      this.inspectorEl.querySelectorAll('[data-switch-line-wagons]').forEach((el) => {
        el.addEventListener('click', () => {
          this.switchLineTrainsWagons((el as HTMLElement).dataset.switchLineWagons!);
        });
      });
      this.inspectorEl.querySelector('#insp-dump-cargo')?.addEventListener('click', () => {
        for (const w of t.wagons) {
          w.cargo = null;
          w.amount = 0;
        }
        this.cb.onPlaySound('build');
        this.pushToast(`Cleared all cargo from ${t.name}'s wagons`);
        this.renderHint();
        this.renderDrawer();
        this.renderInspector();
      });
      this.inspectorEl.querySelector('#insp-follow')!.addEventListener('click', () => this.cb.onFollowTrain(t.id));
      this.inspectorEl.querySelector('#insp-closeup')!.addEventListener('click', () => this.cb.onCloseUpTrain(t.id));
      this.inspectorEl.querySelector('#insp-line')!.addEventListener('change', (e) => {
        const val = (e.target as HTMLSelectElement).value;
        t.lineId = val || null;
        t.currentStopIndex = 0;
        t.path = [];
        t.status = t.lineId ? 'running' : 'idle';
        if (t.lineId) this.cb.onFocusLine(t.lineId);
        this.renderDrawer();
      });
      this.inspectorEl.querySelector('#insp-refuel')?.addEventListener('click', () => {
        const res = emergencyRefuelTrain(this.state, t.id);
        if (res.ok) {
          this.cb.onPlaySound('whistle');
          this.pushToast(`Refueled ${t.name} on site (-$${res.fee})`);
          this.renderInspector();
          this.renderDrawer();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.inspectorEl.querySelector('#insp-buy-coal')?.addEventListener('click', () => {
        const res = buyDirectSupplyCargo(this.state, 'coal', 10);
        if (res.ok) {
          this.cb.onPlaySound('cash');
          this.pushToast(`Delivered +10 Coal to Millbrook (-$${res.totalCost})`);
          this.renderInspector();
          this.renderDrawer();
        } else if (res.reason) {
          this.pushToast(res.reason);
        }
      });
      this.inspectorEl.querySelector('#insp-tow')?.addEventListener('click', () => {
        const res = emergencyTowTrain(this.state, t.id);
        if (res.ok) {
          this.cb.onPlaySound('whistle');
          this.pushToast(`Towed to ${res.depotName} (-$${res.fee})`);
          this.renderInspector();
          this.renderDrawer();
        }
      });
      return;
    }

    if (this.selectedHexKey && this.state.tiles[this.selectedHexKey]) {
      const tile = this.state.tiles[this.selectedHexKey];
      const bld = tile.buildingId ? this.state.buildings[tile.buildingId] : null;
      this.inspectorEl.style.display = 'block';

      if (bld) {
        const spec = BUILDING_SPECS[bld.type];
        const upCost = getBuildingUpgradeCost(bld);
        const adj = getAdjacentBuildings(this.state, tile.key);
        const adjStop = adj.find((a) => a.type === 'train_stop');
        const rwHexes = getRailworksConnectedHexes(this.state);
        const allLines = Object.values(this.state.lines);
        const idleTrains = Object.values(this.state.trains).filter((t) => !t.lineId);

        let autoConnectTarget: ReturnType<typeof planAutoConnectToHex> = null;
        let stopForDispatch: Building | null = null;
        let quickActionHtml = '';

        const renderConnectedStopActions = (stopBld: Building, labelPrefix: string): string => {
          stopForDispatch = stopBld;
          const rec = getRecommendedStopRoute(this.state, stopBld);
          const unlockedLocos = getUnlockedLocos(this.state);
          const bestLoco: LocoType = getBestUnlockedLoco(this.state);
          const chosenLoco: LocoType =
            this.selectedStopLoco && unlockedLocos.includes(this.selectedStopLoco) ? this.selectedStopLoco : bestLoco;
          const chosenLocoLabel = LOCO_SPECS[chosenLoco].label;
          const eraSnap = evaluateEraProgress(this.state);
          const trainCost = computeTrainComposeCost(chosenLoco, rec.wagons);
          const depotId = this.findDispatchDepotId(stopBld.hexKey) ?? stopBld.id;
          const trainCheck = canBuildTrain(this.state, depotId, chosenLoco, rec.wagons);
          const matchingLines = allLines.filter((l) => l.stops.some((s) => s.buildingId === stopBld.id));
          const otherLines = allLines.filter((l) => !l.stops.some((s) => s.buildingId === stopBld.id));
          const isMillbrookHubStop = getAdjacentBuildings(this.state, stopBld.hexKey).some(
            (a) => a.id === this.state.railworksId
          );
          const unveilCalloutHtml =
            eraSnap.readyForUnveiling && eraSnap.nextEra
              ? `<div class="card" style="border-color:var(--accent-gold);margin-bottom:6px;padding:6px;background:rgba(218,165,58,0.12);">
                   <div style="font-size:11px;font-weight:700;color:var(--accent-gold);margin-bottom:4px;">
                     🎺 ${LOCO_SPECS[eraSnap.nextEra.unveilsLoco].label} Ready to Unveil (${eraSnap.nextEra.dateLabel})!
                   </div>
                   <button class="btn btn-primary" id="btn-stop-trigger-unveiling" style="width:100%;">
                     🎺 Hold Grand Unveiling Before Buying
                   </button>
                 </div>`
              : '';
          const locoPickerHtml =
            unlockedLocos.length > 1
              ? `<div class="row" style="gap:4px;margin-bottom:5px;">
                   <span class="muted" style="font-size:10px;">Engine:</span>
                   <select id="sel-stop-loco" style="flex:1;">
                     ${[...unlockedLocos]
                       .reverse()
                       .map((lt) => {
                         const sp = LOCO_SPECS[lt];
                         return `<option value="${lt}" ${lt === chosenLoco ? 'selected' : ''}>${sp.label} (${sp.year}) · ${sp.baseMaxSpeed.toFixed(2)} u/s</option>`;
                       })
                       .join('')}
                   </select>
                 </div>`
              : '';

          if (matchingLines.length === 0) {
            if (Object.keys(this.state.trains).length === 0 && !this.state.guideCompletedChapters.includes(0)) {
              return `
                <div class="card" style="border-color:var(--accent-green);">
                  <div class="muted" style="margin-bottom:6px;">${labelPrefix}Connected! Commission your starter locomotive in <strong>Trains (T)</strong> to start hauling.</div>
                  <button class="btn btn-primary" id="btn-insp-open-trains" style="width:100%;">🚂 Open Trains HQ (T)</button>
                </div>`;
            }
            if (isMillbrookHubStop) {
              return `
                <div class="card" style="border-color:var(--accent-gold);">
                  ${unveilCalloutHtml}
                  <div style="font-weight:700;color:var(--accent-gold);margin-bottom:4px;">🧭 Ready for a New Adventure!</div>
                  <div class="muted" style="margin-bottom:6px;">
                    <strong>${stopBld.name}</strong> is an independent branch platform for Millbrook. Lay track outward to a neighboring village, river bridge, cattle ranch, or Frostpeak Ski Slopes to launch a separate line!
                  </div>
                  <button class="btn btn-primary" id="btn-insp-track" style="width:100%;">🛤 Lay Track from ${stopBld.name} (2)</button>
                </div>`;
            }
            return `
              <div class="card" style="border-color:var(--accent-green);">
                ${unveilCalloutHtml}
                <div class="muted" style="margin-bottom:6px;">${labelPrefix}Connected to Railworks! Ready for service.</div>
                ${locoPickerHtml}
                ${
                  idleTrains.length > 0
                    ? `<button class="btn btn-primary" id="btn-create-line-assign-idle" data-train-id="${idleTrains[0].id}" style="width:100%;margin-bottom:5px;">
                         🚂 Create Route &amp; Start ${idleTrains[0].name} (Free)
                       </button>
                       <button class="btn" id="btn-launch-stop-train" style="width:100%;margin-bottom:5px;" ${!trainCheck.ok ? 'disabled' : ''}>
                         ${trainCheck.ok ? `+ Send ${chosenLocoLabel} (${this.formatCost(trainCost)})` : trainCheck.reason}
                       </button>`
                    : `<button class="btn btn-primary" id="btn-launch-stop-train" style="width:100%;margin-bottom:5px;" ${!trainCheck.ok ? 'disabled' : ''}>
                         ${trainCheck.ok ? `🚂 Create Route &amp; Send ${chosenLocoLabel} (${this.formatCost(trainCost)})` : trainCheck.reason}
                       </button>`
                }
                ${!trainCheck.ok ? this.renderUnblockAdviceHtml(getTrainBuildAdvice(this.state, depotId, chosenLoco, rec.wagons), 'How to Launch Train') : ''}
                <button class="btn" id="btn-quick-line" style="width:100%;">+ Create Route Only</button>
                ${
                  otherLines.length > 0
                    ? `<div class="row" style="margin-top:6px;gap:4px;">
                         <select id="sel-add-stop-line" style="flex:1;">
                           ${otherLines.map((l) => `<option value="${l.id}">${l.name}</option>`).join('')}
                         </select>
                         <button class="btn" id="btn-add-stop-line">+ Add</button>
                       </div>`
                    : ''
                }
              </div>`;
          }

          const primaryLine = matchingLines[0];
          const cloggedEntry = matchingLines
            .map((l) => ({ line: l, flow: diagnoseLineCargoFlow(this.state, l) }))
            .find((x) => !x.flow.ok);
          const trainsOnLines = Object.values(this.state.trains).filter(
            (t) => t.lineId && matchingLines.some((l) => l.id === t.lineId)
          );
          if (cloggedEntry) {
            const rec = getLineWagonRecommendation(this.state, cloggedEntry.line, cloggedEntry.flow.blockedCargo);
            const isMissingWag = cloggedEntry.flow.issueKind === 'missing_wagon_type';
            const canSwitchWags = trainsOnLines.length > 0 && isWagonUnlocked(this.state, rec.recommendedWagon).ok;
            return `
              <div class="card" style="border-color:var(--accent-red);background:rgba(164,48,34,0.12);">
                <div style="font-weight:700;margin-bottom:3px;color:#8f2217;">⚠ Route Clogged: ${cloggedEntry.line.name}</div>
                <div style="font-size:11px;margin-bottom:6px;color:#3d1914;">${cloggedEntry.flow.summary}</div>
                ${
                  cloggedEntry.flow.fixable
                    ? `<button class="btn btn-primary" id="btn-insp-fix-clogged-line" data-line-id="${cloggedEntry.line.id}" style="width:100%;margin-bottom:5px;">🔧 Auto-Fix Clogged Line Now</button>`
                    : ''
                }
                ${
                  isMissingWag && canSwitchWags
                    ? `<button class="btn btn-primary" data-switch-line-wagons="${cloggedEntry.line.id}" style="width:100%;margin-bottom:5px;">🔄 Switch Wagons → ${WAGON_SPECS[rec.recommendedWagon].label}s</button>`
                    : ''
                }
                <div class="row" style="gap:4px;">
                  <button class="btn" id="btn-open-lines" style="flex:1;">Edit Lines (L)</button>
                  ${trainsOnLines[0] ? `<button class="btn" id="btn-insp-open-train" data-train-id="${trainsOnLines[0].id}" style="flex:1;">🚂 Train</button>` : ''}
                </div>
              </div>`;
          }
          return `
            <div class="card" style="border-color:var(--accent-green);">
              ${unveilCalloutHtml}
              <div style="font-weight:700;margin-bottom:3px;color:var(--accent-green);">✓ Served by ${matchingLines.map((l) => l.name).join(', ')}</div>
              <div class="muted" style="margin-bottom:6px;">Active trains on route: <strong>${trainsOnLines.length}</strong></div>
              ${locoPickerHtml}
              ${
                idleTrains.length > 0
                  ? `<button class="btn btn-primary" id="btn-assign-idle-train" data-train-id="${idleTrains[0].id}" data-line-id="${primaryLine.id}" style="width:100%;margin-bottom:5px;">
                       ▶ Assign Idle ${idleTrains[0].name}
                     </button>`
                  : ''
              }
              <button class="btn ${idleTrains.length === 0 && trainsOnLines.length === 0 ? 'btn-primary' : ''}" id="btn-send-another-train" data-line-id="${primaryLine.id}" data-has-trains="${trainsOnLines.length > 0 ? '1' : '0'}" style="width:100%;margin-bottom:5px;" ${!trainCheck.ok ? 'disabled' : ''}>
                ${
                  !trainCheck.ok
                    ? trainCheck.reason
                    : trainsOnLines.length > 0 && this.isDuplicateArmed(`stop-dup:${primaryLine.id}`)
                      ? `⚠ Click Again to Buy Extra Copy (${this.formatCost(trainCost)})`
                      : `🚂 ${trainsOnLines.length === 0 ? 'Send' : 'Buy Extra Copy:'} ${chosenLocoLabel} (${this.formatCost(trainCost)})`
                }
              </button>
              ${!trainCheck.ok && trainsOnLines.length === 0 ? this.renderUnblockAdviceHtml(getTrainBuildAdvice(this.state, depotId, chosenLoco, rec.wagons), 'How to Launch Train') : ''}
              <div class="row" style="gap:4px;">
                ${trainsOnLines[0] ? `<button class="btn" id="btn-insp-open-train" data-train-id="${trainsOnLines[0].id}" style="flex:1;">🚂 ${trainsOnLines[0].name}</button>` : ''}
                <button class="btn" id="btn-open-lines" style="flex:1;">Edit Lines (L)</button>
                ${otherLines.length > 0 ? `<button class="btn" id="btn-add-stop-toggle" style="flex:1;" data-line-id="${otherLines[0].id}">+ Add to ${otherLines[0].name}</button>` : ''}
              </div>
            </div>`;
        };

        if (bld.type === 'railworks' || bld.type === 'depot') {
          const yCap = getYardCapacity(this.state);
          const parkedHere = Object.values(this.state.trains).filter(
            (tr) => tr.parkedInYard && (bld.type === 'railworks' ? !tr.yardBuildingId || tr.yardBuildingId === bld.id : tr.yardBuildingId === bld.id)
          );
          const spareWagons = this.state.yardWagons ?? [];
          quickActionHtml = `
            <div class="card" style="border-color:var(--border-brass);margin-bottom:8px;">
              <div class="row" style="margin-bottom:4px;">
                <strong>🏠 Yard &amp; Stalls</strong>
                <span class="muted">${yCap.usedLocoStalls}/${yCap.maxLocoStalls} Locos · ${yCap.usedWagonStalls}/${yCap.maxWagonStalls} Wagons</span>
              </div>
              ${
                parkedHere.length > 0
                  ? parkedHere
                      .map(
                        (pt) => `
                          <div class="row" style="margin-bottom:4px;gap:4px;">
                            <span style="font-size:11px;flex:1;"><strong>${pt.name}</strong> (${pt.wagons.length}w)</span>
                            <button class="btn" data-insp-compose-parked="${pt.id}" style="padding:2px 6px;font-size:10px;">🎛 Compose</button>
                            <button class="btn btn-primary" data-insp-dispatch-parked="${pt.id}" style="padding:2px 6px;font-size:10px;">▶ Dispatch</button>
                          </div>
                        `
                      )
                      .join('')
                  : '<div class="muted" style="font-size:10px;margin-bottom:4px;">No locomotives parked here right now.</div>'
              }
              ${
                spareWagons.length > 0
                  ? `<div class="muted" style="font-size:10px;">Spare Wagons: ${spareWagons.map((w) => WAGON_SPECS[w].label.split(' ')[0]).join(', ')}</div>`
                  : ''
              }
            </div>
            ${
              allLines.length > 0
                ? `<div class="card" style="border-color:var(--border-brass);margin-bottom:8px;">
                     <div style="font-weight:700;margin-bottom:5px;">Quick Dispatch</div>
                     <div class="row" style="gap:4px;">
                       <select id="sel-depot-line" style="flex:1;">
                         ${allLines.map((l) => `<option value="${l.id}">${l.name}</option>`).join('')}
                       </select>
                       <button class="btn btn-primary" id="btn-depot-quick-launch">🚂 Launch ${LOCO_SPECS[getBestUnlockedLoco(this.state)].label}</button>
                     </div>
                   </div>`
                : ''
            }
            <div class="row" style="gap:4px;margin-bottom:6px;">
              <button class="btn btn-primary" id="btn-insp-buy-train" style="flex:1;">🏭 Workshop (W)</button>
              <button class="btn" id="btn-insp-open-trains" style="flex:1;">🚂 Consist Stalls (T)</button>
            </div>
            ${
              bld.type === 'railworks'
                ? `<button class="btn" id="btn-insp-supply" style="width:100%;margin-bottom:8px;" ${this.state.cash < EMERGENCY_SUPPLY_COST ? 'disabled' : ''}>🚂 Order Supply ($${EMERGENCY_SUPPLY_COST} → +${EMERGENCY_SUPPLY_AMOUNT} Fe, +${EMERGENCY_SUPPLY_AMOUNT} T)</button>`
                : ''
            }
          `;
        } else if (
          bld.type === 'coal_mine' ||
          bld.type === 'iron_mine' ||
          bld.type === 'lumber_camp' ||
          bld.type === 'water_pump' ||
          bld.type === 'cattle_ranch' ||
          bld.type === 'ski_resort' ||
          bld.type === 'storage_yard' ||
          bld.type === 'smelter' ||
          bld.type === 'rolling_mill' ||
          bld.type === 'machine_works' ||
          bld.type === 'town'
        ) {
          if (!adjStop) {
            const adjFlatHex = findAdjacentTrackForStop(this.state, tile.key, rwHexes);
            const isYardPassingTrack =
              bld.type === 'storage_yard' &&
              hexNeighbors(tile.q, tile.r).some((nb) => rwHexes.has(nb.key));
            if (isYardPassingTrack) {
              const stopCost = BUILDING_SPECS.train_stop.cost;
              const stopAfford = canAffordCost(this.state, stopCost);
              quickActionHtml = `
                <div class="card" style="border-color:var(--accent-green);">
                  <div style="font-weight:700;color:var(--accent-green);margin-bottom:4px;">✓ Connected by passing track</div>
                  <div class="muted" style="margin-bottom:6px;">No station needed here for Step 3 — passing track already links this yard to Millbrook.</div>
                  ${
                    adjFlatHex
                      ? `<button class="btn" id="btn-build-adj-stop" data-target-hex="${adjFlatHex}" style="width:100%;" ${!stopAfford.ok ? 'disabled' : ''}>
                           Build Optional Train Stop (${this.formatCost(stopCost)})
                         </button>`
                      : ''
                  }
                </div>`;
            } else if (adjFlatHex) {
              const stopCost = BUILDING_SPECS.train_stop.cost;
              const stopAfford = canAffordCost(this.state, stopCost);
              quickActionHtml = `
                <div class="card" style="border-color:var(--accent-gold);">
                  <div class="muted" style="margin-bottom:6px;">Step 1: Place a <strong>Train Stop</strong> on the flat track beside this hex.</div>
                  <button class="btn btn-primary" id="btn-build-adj-stop" data-target-hex="${adjFlatHex}" style="width:100%;" ${!stopAfford.ok ? 'disabled' : ''}>
                    Build Train Stop Beside Here (${this.formatCost(stopCost)})
                  </button>
                  ${this.renderShortageSupplyHtml(stopCost)}
                  <button class="btn" id="btn-insp-track" style="width:100%;margin-top:5px;">Lay Track Manually (2)</button>
                </div>`;
            } else {
              autoConnectTarget = planAutoConnectToHex(this.state, tile.key, this.preferGentleGrades);
              const firstStationSpot = bld.type === 'town' ? findBestNewStationHexBeside(this.state, tile.key) : null;
              if (autoConnectTarget) {
                const acCost = autoConnectTarget.plan.totalCost;
                const acAfford = canAffordCost(this.state, acCost);
                quickActionHtml = `
                  <div class="card" style="border-color:var(--accent-gold);">
                    <div class="muted" style="margin-bottom:6px;">Step 1: Connect track next to <strong>${bld.name}</strong> (hover to preview route).</div>
                    <button class="btn btn-primary" id="btn-auto-connect" style="width:100%;" ${!acAfford.ok ? 'disabled' : ''}>
                      Auto-Connect Track (${this.formatCost(acCost)})
                    </button>
                    ${this.renderShortageSupplyHtml(acCost)}
                    <button class="btn" id="btn-insp-track" style="width:100%;margin-top:5px;">Lay Track Manually (2)</button>
                  </div>`;
              } else if (firstStationSpot) {
                const fsCost: ResourceCost = {
                  cash: RAIL_COSTS.flat.cash + BUILDING_SPECS.train_stop.cost.cash,
                  iron: RAIL_COSTS.flat.iron + BUILDING_SPECS.train_stop.cost.iron,
                  timber: RAIL_COSTS.flat.timber + BUILDING_SPECS.train_stop.cost.timber,
                };
                const fsAfford = canAffordCost(this.state, fsCost);
                quickActionHtml = `
                  <div class="card" style="border-color:var(--accent-gold);">
                    <div class="muted" style="margin-bottom:6px;">Step 1: Build your first <strong>Train Station</strong> right beside ${bld.name}!</div>
                    <button class="btn btn-primary" id="btn-build-first-station" data-town-hex="${tile.key}" style="width:100%;" ${!fsAfford.ok ? 'disabled' : ''}>
                      Build First Train Station (${this.formatCost(fsCost)})
                    </button>
                    ${this.renderShortageSupplyHtml(fsCost)}
                    <button class="btn" id="btn-insp-track" style="width:100%;margin-top:5px;">Lay Track Manually (2)</button>
                  </div>`;
              } else {
                quickActionHtml = `
                  <div class="card" style="border-color:var(--accent-gold);">
                    <div class="muted" style="margin-bottom:6px;">Step 1: Lay flat track right beside this hex, then build a Train Stop there.</div>
                    <button class="btn btn-primary" id="btn-insp-track" style="width:100%;">Lay Track (2)</button>
                  </div>`;
              }
            }
          } else if (!rwHexes.has(adjStop.hexKey)) {
            autoConnectTarget = planAutoConnectToHex(this.state, adjStop.hexKey, this.preferGentleGrades);
            const acCost = autoConnectTarget?.plan.totalCost;
            const acAfford = acCost ? canAffordCost(this.state, acCost) : null;
            quickActionHtml = `
              <div class="card" style="border-color:var(--accent-gold);">
                <div class="muted" style="margin-bottom:6px;">Track at <strong>${adjStop.name}</strong> is not connected to Central Railworks yet.</div>
                ${
                  autoConnectTarget && acCost
                    ? `<button class="btn btn-primary" id="btn-auto-connect" style="width:100%;" ${!acAfford?.ok ? 'disabled' : ''}>
                         Auto-Connect to Railworks (${this.formatCost(acCost)})
                       </button>
                       ${this.renderShortageSupplyHtml(acCost)}`
                    : ''
                }
                <button class="btn" id="btn-insp-track" style="width:100%;margin-top:5px;">Lay Track Manually (2)</button>
              </div>`;
          } else {
            quickActionHtml = renderConnectedStopActions(adjStop, `Via ${adjStop.name}: `);
          }
        } else if (bld.type === 'train_stop' || bld.type === 'water_tower' || bld.type === 'coaling_tower') {
          if (!rwHexes.has(tile.key)) {
            autoConnectTarget = planAutoConnectToHex(this.state, tile.key, this.preferGentleGrades);
            const acCost = autoConnectTarget?.plan.totalCost;
            const acAfford = acCost ? canAffordCost(this.state, acCost) : null;
            quickActionHtml = `
              <div class="card" style="border-color:var(--accent-gold);">
                <div class="muted" style="margin-bottom:6px;">Not connected to Central Railworks yet.</div>
                ${
                  autoConnectTarget && acCost
                    ? `<button class="btn btn-primary" id="btn-auto-connect" style="width:100%;" ${!acAfford?.ok ? 'disabled' : ''}>
                         Auto-Connect to Railworks (${this.formatCost(acCost)})
                       </button>
                       ${this.renderShortageSupplyHtml(acCost)}`
                    : ''
                }
                <button class="btn" id="btn-insp-track" style="width:100%;margin-top:5px;">Lay Track Manually (2)</button>
              </div>`;
          } else {
            quickActionHtml = renderConnectedStopActions(bld, '');
          }
        }

        const canDemolish = bld.type !== 'railworks' && bld.type !== 'town';
        const townReqHtml =
          bld.type === 'town'
            ? (() => {
                const ti = getTownTierInfo(bld.level);
                const tr = getTownNextTierRequirements(this.state, bld);
                return `
                  <div class="card" style="border-color:var(--border-brass);">
                    <div style="font-weight:700;color:var(--accent-gold);margin-bottom:3px;">Tier: ${ti.title} (Lv ${bld.level}/4)</div>
                    ${
                      tr.nextLevel
                        ? tr.checks
                            .map((c) => `<div class="muted" style="color:${c.met ? 'var(--accent-green)' : 'var(--text-muted)'};">${c.met ? '✓' : '○'} ${c.label}</div>`)
                            .join('')
                        : `<div class="muted" style="color:var(--accent-green);">✓ ${ti.unlockSummary}</div>`
                    }
                    <div class="muted" style="font-size:10px;margin-top:4px;">${ti.unlockSummary}</div>
                  </div>`;
              })()
            : '';

        const workshopDiagHtml =
          bld.type === 'smelter' || bld.type === 'rolling_mill' || bld.type === 'machine_works'
            ? (() => {
                const diag = diagnoseWorkshopProduction(this.state, bld);
                const statusColor =
                  diag.status === 'producing'
                    ? 'var(--accent-green)'
                    : diag.status === 'output_full'
                      ? 'var(--accent-gold)'
                      : 'var(--accent-red)';
                const statusLabel =
                  diag.status === 'producing'
                    ? '✓ Producing'
                    : diag.status === 'output_full'
                      ? '⏸ Output Full'
                      : diag.status === 'disconnected'
                        ? '⚠ Disconnected'
                        : '⚠ Missing Inputs';
                const buyBtns = diag.missing
                  .map((m) => {
                    const qty = m.cargo === 'coal' || m.cargo === 'iron' ? 10 : 5;
                    const cashCost = DIRECT_SUPPLY_PRICES[m.cargo] * qty;
                    const label = m.cargo.charAt(0).toUpperCase() + m.cargo.slice(1);
                    return `<button class="btn" data-diag-buy="${m.cargo}:${qty}" style="width:100%;margin-top:4px;" ${this.state.cash < cashCost ? 'disabled' : ''}>
                              📦 Buy +${qty} ${label} for Hub ($${cashCost})
                            </button>`;
                  })
                  .join('');
                return `
                  <div class="card" style="border-color:${statusColor};">
                    <div class="row" style="margin-bottom:3px;">
                      <strong style="color:${statusColor};">${statusLabel}</strong>
                      <span class="muted" style="font-size:10px;">${diag.inIndustrialPool ? 'Millbrook Pool' : 'Remote Site'}</span>
                    </div>
                    <div class="muted" style="font-size:10px;margin-bottom:3px;">Recipe: ${diag.recipeText}</div>
                    <div style="font-size:11px;margin-bottom:4px;">${diag.summary}</div>
                    ${buyBtns}
                  </div>`;
              })()
            : '';

        const trainsHere = Object.values(this.state.trains).filter(
          (tr) => !tr.parkedInYard && (tr.lastHexKey === tile.key || tr.trail.some((s) => s.hexKey === tile.key))
        );
        const trainsHereHtml =
          trainsHere.length > 0
            ? `<div class="card" style="border-color:var(--border-brass);">
                 <div style="font-weight:700;color:var(--accent-gold);margin-bottom:4px;">🚂 Trains at ${bld.name}</div>
                 ${trainsHere
                   .map(
                     (tr) =>
                       `<button class="btn btn-primary" data-insp-open-train="${tr.id}" style="width:100%;margin-bottom:4px;">
                          🔧 Open ${tr.name} Workshop (${tr.wagons.length}w · ${Math.round(tr.coal)}/${tr.maxCoal} Coal)
                        </button>`
                   )
                   .join('')}
               </div>`
            : '';

        const parallelTracksCardHtml =
          bld.type === 'train_stop'
            ? (() => {
                const curTracks = getStationParallelTracks(this.state, bld);
                const parCost = getStationParallelUpgradeCost(curTracks);
                const parAfford = parCost ? canAffordCost(this.state, parCost) : null;
                return `
                  <div class="card" style="border-color:var(--border-brass);">
                    <div class="row" style="margin-bottom:4px;">
                      <strong style="color:var(--accent-gold);">🛤 Parallel Station Tracks</strong>
                      <strong>${curTracks} / 3 Tracks</strong>
                    </div>
                    <div class="muted" style="font-size:10px;margin-bottom:5px;">
                      ${
                        curTracks === 1
                          ? 'Single track — expand to 2 or 3 parallel tracks across this station and its approach/departure hexes so faster trains pass, overtake, and load side-by-side! (Also auto-expands at Town Lv 2 & Lv 3.)'
                          : curTracks === 2
                            ? '2 parallel tracks active across station + approach/departure hexes — trains steer into an open lane early and overtake cleanly!'
                            : '3-track Grand Terminal active across station + approach/departure hexes — full express passing & simultaneous multi-train loading!'
                      }
                    </div>
                    ${
                      parCost
                        ? `<button class="btn btn-primary" id="btn-expand-parallel" style="width:100%;" ${!parAfford?.ok ? 'disabled' : ''}>
                             🛤 Expand to ${curTracks + 1} Parallel Tracks (${this.formatCost(parCost)})
                           </button>`
                        : `<div class="muted" style="color:var(--accent-green);font-size:10px;">✓ Maximum 3 parallel passing tracks installed</div>`
                    }
                  </div>`;
              })()
            : '';

        this.inspectorEl.innerHTML = `
          <div class="drawer-header">
            <span class="drawer-title">${bld.name}</span>
            <button class="btn" id="btn-close-insp">✕</button>
          </div>
          <div class="muted">${spec.label} · Level ${bld.level} · Hex (${tile.q},${tile.r})</div>
          <p class="muted" style="margin:6px 0;">${spec.description}</p>
          ${trainsHereHtml}
          ${parallelTracksCardHtml}
          ${bld.type === 'town' ? `<button class="btn btn-primary" id="btn-enter-city-view" style="width:100%;margin-bottom:8px;">🏘 Enter City View (C)</button>` : ''}
          ${townReqHtml}
          ${workshopDiagHtml}
          ${quickActionHtml}
          <div class="card">
            <div style="font-weight:700;margin-bottom:4px;">Storage (${bld.capacity} cap)</div>
            <div class="row"><span>Coal</span><strong>${Math.floor(bld.storage.coal)}</strong></div>
            <div class="row"><span>Ore (Iron)</span><strong>${Math.floor(bld.storage.iron)}</strong></div>
            <div class="row"><span>Wood (Timber)</span><strong>${Math.floor(bld.storage.timber)}</strong></div>
            ${
              bld.type === 'town' || bld.type === 'ski_resort' || (bld.storage.passengers ?? 0) > 0
                ? `<div class="row"><span>${bld.type === 'ski_resort' ? 'Alpine Skiers Waiting' : 'Passengers Waiting'}</span><strong>${Math.floor(bld.storage.passengers ?? 0)}</strong></div>`
                : ''
            }
            ${
              bld.type === 'cattle_ranch' || (bld.storage.livestock ?? 0) > 0
                ? `<div class="row"><span>Cattle (Livestock)</span><strong>${Math.floor(bld.storage.livestock ?? 0)}</strong></div>`
                : ''
            }
            ${(bld.storage.ingots ?? 0) > 0 ? `<div class="row"><span>Ingots (Legacy)</span><strong>${Math.floor(bld.storage.ingots ?? 0)}</strong></div>` : ''}
            ${(bld.storage.plates ?? 0) > 0 ? `<div class="row"><span>Plates (Legacy)</span><strong>${Math.floor(bld.storage.plates ?? 0)}</strong></div>` : ''}
            ${(bld.storage.parts ?? 0) > 0 ? `<div class="row"><span>Parts (Legacy)</span><strong>${Math.floor(bld.storage.parts ?? 0)}</strong></div>` : ''}
            <div class="row"><span>Water</span><strong>${Math.floor(bld.storage.water)}</strong></div>
          </div>
          ${adj.length > 0 ? `<div class="card"><div style="font-weight:700;margin-bottom:4px;">Adjacent Links</div>${adj.map((a) => `<div class="muted">• ${a.name} (${BUILDING_SPECS[a.type].label})</div>`).join('')}</div>` : ''}
          ${
            upCost
              ? `<button class="btn btn-primary" id="btn-up-bld" style="width:100%;margin-bottom:6px;" ${!canAffordCost(this.state, upCost).ok ? 'disabled' : ''}>Upgrade to Lv ${bld.level + 1} (${this.formatCost(upCost)})</button>
                 ${this.renderShortageSupplyHtml(upCost)}`
              : '<div class="muted" style="margin-bottom:6px;">Maximum Level Reached</div>'
          }
          ${canDemolish ? `<button class="btn btn-danger" id="btn-insp-demolish" style="width:100%;">Demolish (50% Refund)</button>` : ''}
        `;
        this.inspectorEl.querySelector('#btn-close-insp')!.addEventListener('click', () => {
          this.cb.onPreviewTrackPlan(null);
          this.selectedHexKey = null;
          this.renderInspector();
        });
        this.bindUnblockButtons(this.inspectorEl);
        this.inspectorEl.querySelectorAll('[data-insp-open-train]').forEach((el) => {
          el.addEventListener('click', () => {
            const tid = (el as HTMLElement).dataset.inspOpenTrain;
            if (tid) this.selectTrain(tid);
          });
        });
        this.inspectorEl.querySelectorAll('[data-order-supply]').forEach((el) => {
          el.addEventListener('click', () => this.cb.onBuyEmergencyMaterials());
        });
        this.inspectorEl.querySelectorAll('[data-diag-buy]').forEach((el) => {
          el.addEventListener('click', () => {
            const [cargo, qtyStr] = (el as HTMLElement).dataset.diagBuy!.split(':');
            const qty = Number(qtyStr) || 5;
            const res = buyDirectSupplyCargo(this.state, cargo as DirectSupplyCargo, qty);
            if (res.ok) {
              this.cb.onPlaySound('cash');
              this.pushToast(`Delivered +${qty} ${cargo} to Millbrook (-$${res.totalCost})`);
              this.renderInspector();
              this.renderHint();
            } else if (res.reason) {
              this.pushToast(res.reason);
            }
          });
        });
        this.inspectorEl.querySelector('#btn-expand-parallel')?.addEventListener('click', () => {
          const res = upgradeStationParallelTracks(this.state, bld.id);
          if (res.ok) {
            this.cb.onPlaySound('build');
            this.pushToast(`Expanded ${bld.name} to ${res.parallelTracks} parallel passing tracks!`);
            this.renderInspector();
            this.renderHint();
            this.renderDock();
          } else if (res.reason) {
            this.pushToast(res.reason);
          }
        });
        this.inspectorEl.querySelector('#btn-insp-buy-train')?.addEventListener('click', () => {
          this.composeDepotId = bld.id;
          this.activeDrawer = 'fleet';
          this.renderHint();
          this.renderDrawer();
          this.renderDock();
        });
        this.inspectorEl.querySelector('#btn-insp-open-trains')?.addEventListener('click', () => {
          this.activeDrawer = 'fleet';
          this.renderHint();
          this.renderDrawer();
          this.renderDock();
        });
        this.inspectorEl.querySelectorAll('[data-insp-compose-parked]').forEach((el) => {
          el.addEventListener('click', () => {
            this.composerTrainId = (el as HTMLElement).dataset.inspComposeParked!;
            this.activeDrawer = 'fleet';
            this.renderHint();
            this.renderDrawer();
            this.renderDock();
          });
        });
        this.inspectorEl.querySelectorAll('[data-insp-dispatch-parked]').forEach((el) => {
          el.addEventListener('click', () => {
            const tid = (el as HTMLElement).dataset.inspDispatchParked!;
            const res = dispatchTrainFromYard(this.state, tid);
            if (res.ok) {
              this.cb.onPlaySound('whistle');
              this.pushToast(`Dispatched ${res.train?.name ?? 'train'}!`);
              this.renderInspector();
              this.renderDrawer();
              this.renderDock();
              this.cb.onTrainLaunched(tid);
            } else if (res.reason) {
              this.pushToast(res.reason);
            }
          });
        });
        this.inspectorEl.querySelector('#btn-depot-quick-launch')?.addEventListener('click', () => {
          const lineId = (this.inspectorEl.querySelector('#sel-depot-line') as HTMLSelectElement | null)?.value;
          const line = lineId ? this.state.lines[lineId] : undefined;
          if (!line) return;
          const needsFlatbed = line.stops.some((s) => s.cargoFilter === 'timber');
          const hasWater = line.stops.some((s) => s.cargoFilter === 'water');
          const hasPass = line.stops.some((s) => s.cargoFilter === 'passengers');
          const hasLivestock = line.stops.some((s) => s.cargoFilter === 'livestock');
          const wagons: WagonType[] = hasPass ? ['coach', 'coach'] : hasLivestock && (this.state.currentEraIndex ?? 0) >= 3 ? ['livestock', 'livestock'] : needsFlatbed ? ['flatbed', 'flatbed'] : hasWater ? ['tanker', 'tanker'] : ['hopper', 'hopper'];
          const bestLoco: LocoType = getBestUnlockedLoco(this.state);
          const cost = computeTrainComposeCost(bestLoco, wagons);
          const res = buildTrainAtDepot(this.state, bld.id, bestLoco, wagons, line.id);
          if (res.ok && res.train) {
            this.cb.onRecordUndo({ kind: 'build_train', label: `Launch ${res.train.name}`, trainId: res.train.id, cost });
            this.cb.onPlaySound('whistle');
            this.pushToast(`Launched ${res.train.name} on ${line.name}!`);
            this.renderDrawer();
            this.renderInspector();
            this.cb.onTrainLaunched(res.train.id);
          } else if (res.reason) {
            this.pushToast(res.reason);
          }
        });
        this.inspectorEl.querySelector('#btn-insp-supply')?.addEventListener('click', () => {
          this.cb.onBuyEmergencyMaterials();
        });
        this.inspectorEl.querySelector('#btn-insp-demolish')?.addEventListener('click', () => {
          this.cb.onDemolishHex(tile.key);
        });
        this.inspectorEl.querySelector('#btn-build-adj-stop')?.addEventListener('click', (ev) => {
          const hex = (ev.currentTarget as HTMLElement).dataset.targetHex;
          if (hex) this.cb.onPlaceBuilding('train_stop', hex);
        });
        this.inspectorEl.querySelector('#btn-build-first-station')?.addEventListener('click', (ev) => {
          const hex = (ev.currentTarget as HTMLElement).dataset.townHex;
          if (hex) this.cb.onBuildFirstStation(hex);
        });
        this.inspectorEl.querySelector('#btn-enter-city-view')?.addEventListener('click', () => {
          this.cb.onEnterCityView(bld.id);
        });
        const autoBtn = this.inspectorEl.querySelector('#btn-auto-connect');
        if (autoBtn && autoConnectTarget) {
          const planSnap = autoConnectTarget.plan;
          autoBtn.addEventListener('mouseenter', () => this.cb.onPreviewTrackPlan(planSnap));
          autoBtn.addEventListener('mouseleave', () => this.cb.onPreviewTrackPlan(null));
          autoBtn.addEventListener('click', () => {
            this.cb.onCommitTrackPlan(planSnap, tile.key);
          });
        }
        this.inspectorEl.querySelector('#btn-create-line-assign-idle')?.addEventListener('click', (ev) => {
          if (!stopForDispatch) return;
          const trId = (ev.currentTarget as HTMLElement).dataset.trainId;
          const tr = trId ? this.state.trains[trId] : undefined;
          const created = this.ensureLineForStop(stopForDispatch);
          if (!created) return;
          if (tr) {
            tr.lineId = created.lineId;
            tr.currentStopIndex = 0;
            tr.path = [];
            tr.status = 'running';
            this.pushToast(`Started ${tr.name} on ${this.state.lines[created.lineId]?.name ?? 'route'}!`);
          }
          this.cb.onPlaySound('whistle');
          this.renderHint();
          this.renderDrawer();
          this.renderInspector();
          this.cb.onFocusLine(created.lineId);
        });
        this.inspectorEl.querySelector('#btn-stop-trigger-unveiling')?.addEventListener('click', () => {
          this.cb.onTriggerEraUnveiling();
        });
        this.inspectorEl.querySelector('#sel-stop-loco')?.addEventListener('change', (ev) => {
          this.selectedStopLoco = (ev.currentTarget as HTMLSelectElement).value as LocoType;
          this.renderInspector();
        });
        this.inspectorEl.querySelector('#btn-launch-stop-train')?.addEventListener('click', () => {
          const sel = this.inspectorEl.querySelector('#sel-stop-loco') as HTMLSelectElement | null;
          const loco = (sel?.value as LocoType | undefined) ?? this.selectedStopLoco ?? getBestUnlockedLoco(this.state);
          if (stopForDispatch) this.launchDeliveryTrainForStop(stopForDispatch, undefined, loco);
        });
        this.inspectorEl.querySelector('#btn-send-another-train')?.addEventListener('click', (ev) => {
          const el = ev.currentTarget as HTMLElement;
          const lineId = el.dataset.lineId;
          const hasTrains = el.dataset.hasTrains === '1';
          if (hasTrains && lineId && !this.isDuplicateArmed(`stop-dup:${lineId}`)) {
            this.armDuplicate(`stop-dup:${lineId}`);
            this.renderInspector();
            this.pushToast('This route already has a train — click once more if you want a second copy.');
            return;
          }
          this.clearArmedDuplicate();
          const sel = this.inspectorEl.querySelector('#sel-stop-loco') as HTMLSelectElement | null;
          const loco = (sel?.value as LocoType | undefined) ?? this.selectedStopLoco ?? getBestUnlockedLoco(this.state);
          if (stopForDispatch && lineId) this.launchDeliveryTrainForStop(stopForDispatch, lineId, loco);
        });
        this.inspectorEl.querySelector('#btn-assign-idle-train')?.addEventListener('click', (ev) => {
          const el = ev.currentTarget as HTMLElement;
          const tr = this.state.trains[el.dataset.trainId!];
          const lineId = el.dataset.lineId;
          if (tr && lineId) {
            tr.lineId = lineId;
            tr.currentStopIndex = 0;
            tr.path = [];
            tr.status = 'running';
            this.cb.onPlaySound('whistle');
            this.pushToast(`Assigned ${tr.name} to ${this.state.lines[lineId]?.name ?? 'route'}!`);
            this.renderDrawer();
            this.renderInspector();
            this.cb.onFocusLine(lineId);
          }
        });
        this.inspectorEl.querySelector('#btn-add-stop-line')?.addEventListener('click', () => {
          const lid = (this.inspectorEl.querySelector('#sel-add-stop-line') as HTMLSelectElement | null)?.value;
          if (stopForDispatch && lid) {
            const prevLinesJson = JSON.stringify(this.state.lines);
            const res = addStopToExistingLine(this.state, lid, stopForDispatch.id);
            if (res.ok) {
              this.cb.onRecordUndo({ kind: 'lines_change', label: `Add ${stopForDispatch.name} to line`, prevLinesJson });
              this.cb.onPlaySound('whistle');
              this.pushToast(`Added ${stopForDispatch.name} to ${this.state.lines[lid].name}!`);
              this.cb.onFocusLine(lid);
              this.renderDrawer();
              this.renderInspector();
            } else if (res.reason) {
              this.pushToast(res.reason);
            }
          }
        });
        this.inspectorEl.querySelector('#btn-add-stop-toggle')?.addEventListener('click', (ev) => {
          const lid = (ev.currentTarget as HTMLElement).dataset.lineId;
          if (stopForDispatch && lid) {
            const prevLinesJson = JSON.stringify(this.state.lines);
            const res = addStopToExistingLine(this.state, lid, stopForDispatch.id);
            if (res.ok) {
              this.cb.onRecordUndo({ kind: 'lines_change', label: `Add ${stopForDispatch.name} to line`, prevLinesJson });
              this.cb.onPlaySound('whistle');
              this.pushToast(`Added ${stopForDispatch.name} to ${this.state.lines[lid].name}!`);
              this.cb.onFocusLine(lid);
              this.renderDrawer();
              this.renderInspector();
            }
          }
        });
        this.inspectorEl.querySelector('#btn-insp-fix-clogged-line')?.addEventListener('click', (ev) => {
          const lid = (ev.currentTarget as HTMLElement).dataset.lineId!;
          const line = this.state.lines[lid];
          const prevLinesJson = JSON.stringify(this.state.lines);
          const res = fixLineCargoFlow(this.state, lid);
          if (res.ok) {
            this.cb.onRecordUndo({
              kind: 'lines_change',
              label: `Auto-fix ${line?.name ?? 'line'} cargo flow`,
              prevLinesJson,
            });
            this.cb.onPlaySound('whistle');
            this.pushToast(res.changes[0] ?? 'Fixed clogged line!');
            this.cb.onFocusLine(lid);
          }
          this.renderHint();
          this.renderDrawer();
          this.renderInspector();
        });
        this.inspectorEl.querySelector('#btn-insp-open-train')?.addEventListener('click', (ev) => {
          const tid = (ev.currentTarget as HTMLElement).dataset.trainId!;
          this.selectTrain(tid);
        });
        this.inspectorEl.querySelectorAll('[data-switch-line-wagons]').forEach((el) => {
          el.addEventListener('click', () => {
            this.switchLineTrainsWagons((el as HTMLElement).dataset.switchLineWagons!);
          });
        });
        this.inspectorEl.querySelector('#btn-open-lines')?.addEventListener('click', () => {
          this.activeDrawer = 'lines';
          this.renderDrawer();
        });
        this.inspectorEl.querySelector('#btn-quick-line')?.addEventListener('click', () => {
          const targetStop = adjStop ?? bld;
          this.createQuickLineForStop(targetStop);
        });
        this.inspectorEl.querySelector('#btn-insp-track')?.addEventListener('click', () => this.setTool('track'));
        this.inspectorEl.querySelector('#btn-up-bld')?.addEventListener('click', () => {
          const prevLevel = bld.level;
          const prevCapacity = bld.capacity;
          if (!upCost) return;
          const res = upgradeBuilding(this.state, bld.id);
          if (res.ok) {
            this.cb.onRecordUndo({
              kind: 'upgrade_building',
              label: `Upgrade ${bld.name}`,
              buildingId: bld.id,
              prevLevel,
              prevCapacity,
              cost: upCost,
            });
            this.cb.onPlaySound('build');
            this.pushToast(`Upgraded ${bld.name} to Level ${bld.level}!`);
            this.renderInspector();
          }
        });
      } else {
        const elevNames = ['River / Water', 'Plains', 'Foothills', 'Highlands'];
        const rwHexes = getRailworksConnectedHexes(this.state);
        const adj = getAdjacentBuildings(this.state, tile.key);
        const adjStopHere = tile.resource !== 'none' ? adj.find((b) => b.type === 'train_stop') : undefined;
        const adjFlatStopHex =
          tile.resource !== 'none' && !adjStopHere ? findAdjacentTrackForStop(this.state, tile.key, rwHexes) : null;
        const adjServe = adj.find(
          (b) =>
            b.type === 'coal_mine' ||
            b.type === 'iron_mine' ||
            b.type === 'lumber_camp' ||
            b.type === 'water_pump' ||
            b.type === 'storage_yard' ||
            b.type === 'smelter' ||
            b.type === 'rolling_mill' ||
            b.type === 'machine_works' ||
            b.type === 'town'
        );

        let quickBuildTypes: BuildingType[] = [];
        if (tile.rails.length === 0 && tile.elevation >= 1) {
          if (tile.resource === 'coal') quickBuildTypes.push('coal_mine');
          else if (tile.resource === 'iron') quickBuildTypes.push('iron_mine');
          else if (tile.resource === 'forest') quickBuildTypes.push('lumber_camp');
          if (isAdjacentToWater(this.state, tile.key)) quickBuildTypes.push('water_pump');
          quickBuildTypes.push('storage_yard', 'smelter');
          if (getHighestTownLevel(this.state) >= 2) {
            quickBuildTypes.push('rolling_mill', 'machine_works');
          }
        } else if (tile.rails.length === 1 && tile.rails[0].kind === 'flat') {
          quickBuildTypes = ['train_stop', 'coaling_tower', 'water_tower', 'depot'];
        }

        const canReshapeHere = tile.rails.length === 1 && !isTrackHexInUse(this.state, tile.key);
        const snapPlan = tile.rails.length > 0 ? findNearbyTrackSnap(this.state, tile.key) : null;
        const snapAfford = snapPlan ? canAffordCost(this.state, snapPlan.totalCost) : null;
        const snapCostLabel = snapPlan ? this.formatCost(snapPlan.totalCost) : '';
        const autoConn =
          tile.elevation >= 1 && (tile.rails.length === 0 || !rwHexes.has(tile.key))
            ? planAutoConnectToHex(this.state, tile.key, this.preferGentleGrades)
            : null;
        const autoCost = autoConn?.plan.totalCost;
        const autoAfford = autoCost ? canAffordCost(this.state, autoCost) : null;
        const canUpgradeDoubleTrack =
          tile.rails.length === 1 && tile.rails[0].kind === 'flat' && !tile.doubleTrack;
        const doubleTrackAfford = canUpgradeDoubleTrack ? canAffordCost(this.state, DOUBLE_TRACK_UPGRADE_COST) : null;
        const canUpgradeSteel =
          this.state.unlocked.steelRails && tile.rails.length > 0 && tile.rails.some((r) => r.tier !== 'steel');
        const steelAfford = canUpgradeSteel ? canAffordCost(this.state, STEEL_UPGRADE_COST) : null;

        let shortageCost: ResourceCost | null = null;
        if (autoCost && !autoAfford?.ok) shortageCost = autoCost;
        for (const bt of quickBuildTypes) {
          if (!canAffordCost(this.state, BUILDING_SPECS[bt].cost).ok) {
            shortageCost = BUILDING_SPECS[bt].cost;
            break;
          }
        }
        if (!shortageCost && canUpgradeSteel && !steelAfford?.ok) {
          shortageCost = STEEL_UPGRADE_COST;
        }

        const buildButtonsHtml = quickBuildTypes
          .map((bt, idx) => {
            const spec = BUILDING_SPECS[bt];
            const afford = canAffordCost(this.state, spec.cost);
            const isPrimary = idx === 0 && (tile.rails.length === 0 || Boolean(adjServe));
            const note =
              bt === 'train_stop' && adjServe
                ? ` · Serves ${adjServe.name}`
                : bt === 'water_tower' && isAdjacentToWater(this.state, tile.key)
                  ? ' · Auto-refills by river'
                  : '';
            return `<button class="btn ${isPrimary ? 'btn-primary' : ''}" data-quick-build="${bt}" style="width:100%;margin-top:6px;" ${!afford.ok ? 'disabled' : ''}>
                      Build ${spec.label} (${this.formatCost(spec.cost)})${note}
                    </button>`;
          })
          .join('');

        const blockedAdvice = this.blockedBuildType
          ? getBuildingPlacementAdvice(this.state, this.blockedBuildType, tile.key)
          : null;

        this.inspectorEl.innerHTML = `
          <div class="drawer-header">
            <span class="drawer-title">Hex (${tile.q}, ${tile.r})</span>
            <button class="btn" id="btn-close-insp">✕</button>
          </div>
          <div class="row"><span>Terrain</span><strong>${elevNames[tile.elevation]}</strong></div>
          <div class="row"><span>Resource</span><strong>${tile.resource === 'none' ? 'None' : `${tile.resource.toUpperCase()} (${Math.round(tile.resourceRichness * 100)}%)`}</strong></div>
          <div class="row"><span>Tracks</span><strong>${tile.rails.length}${tile.doubleTrack ? ' · Double Track (2 lanes)' : ''} (${tile.rails.map((r) => `${r.kind}/${r.tier}`).join(', ') || 'none'})</strong></div>
          ${blockedAdvice && this.blockedBuildType ? this.renderUnblockAdviceHtml(blockedAdvice, `Blocked: Build ${BUILDING_SPECS[this.blockedBuildType].label}`) : ''}
          ${
            snapPlan
              ? `<button class="btn btn-primary" id="btn-snap-nearby" style="width:100%;margin-top:8px;" ${!snapAfford?.ok ? 'disabled' : ''}>
                   🔗 Connect Nearby Track (${snapCostLabel})
                 </button>`
              : ''
          }
          ${canReshapeHere ? `<div class="muted" style="margin-top:6px;color:var(--accent-gold);">Tip: Drag this unused rail hex in Select mode to bend or reshape it.</div>` : ''}
          ${buildButtonsHtml}
          ${
            adjFlatStopHex
              ? `<button class="btn btn-primary" id="btn-build-adj-stop-hex" data-target-hex="${adjFlatStopHex}" style="width:100%;margin-top:6px;" ${!canAffordCost(this.state, BUILDING_SPECS.train_stop.cost).ok ? 'disabled' : ''}>
                   Build Train Stop Beside Here (${this.formatCost(BUILDING_SPECS.train_stop.cost)})
                 </button>`
              : ''
          }
          ${
            autoConn && autoCost
              ? `<button class="btn ${quickBuildTypes.length === 0 ? 'btn-primary' : ''}" id="btn-auto-connect-hex" style="width:100%;margin-top:6px;" ${!autoAfford?.ok ? 'disabled' : ''}>
                   ${tile.rails.length > 0 ? 'Auto-Connect to Railworks' : 'Auto-Lay Track Here'} (${this.formatCost(autoCost)})
                 </button>`
              : ''
          }
          ${shortageCost ? this.renderShortageSupplyHtml(shortageCost) : ''}
          ${
            canUpgradeDoubleTrack
              ? `<button class="btn btn-primary" id="btn-insp-double-track" style="width:100%;margin-top:6px;" ${!doubleTrackAfford?.ok ? 'disabled' : ''}>
                   🛤 Upgrade to Double Track (${this.formatCost(DOUBLE_TRACK_UPGRADE_COST)})
                 </button>`
              : tile.doubleTrack
                ? `<div class="muted" style="margin-top:5px;color:var(--accent-green);">✓ Double Track active — opposing trains pass at full speed</div>`
                : ''
          }
          ${
            canUpgradeSteel
              ? `<button class="btn" id="btn-insp-steel" style="width:100%;margin-top:6px;" ${!steelAfford?.ok ? 'disabled' : ''}>
                   Upgrade to Steel Rail (${this.formatCost(STEEL_UPGRADE_COST)})
                 </button>`
              : ''
          }
          ${
            tile.elevation >= 1 || tile.rails.length > 0
              ? `<button class="btn" id="btn-insp-track" style="width:100%;margin-top:6px;">
                   ${tile.rails.length > 0 ? 'Extend Track From Here (2)' : 'Lay Track Manually (2)'}
                 </button>`
              : ''
          }
          ${tile.rails.length > 0 ? `<button class="btn btn-danger" id="btn-insp-demolish-rail" style="width:100%;margin-top:6px;">Demolish Track (50% Refund)</button>` : ''}
        `;
        this.inspectorEl.querySelector('#btn-close-insp')!.addEventListener('click', () => {
          this.cb.onPreviewTrackPlan(null);
          this.selectedHexKey = null;
          this.renderInspector();
        });
        this.bindUnblockButtons(this.inspectorEl);
        this.inspectorEl.querySelectorAll('[data-insp-open-train]').forEach((el) => {
          el.addEventListener('click', () => {
            const tid = (el as HTMLElement).dataset.inspOpenTrain;
            if (tid) this.selectTrain(tid);
          });
        });
        this.inspectorEl.querySelectorAll('[data-order-supply]').forEach((el) => {
          el.addEventListener('click', () => this.cb.onBuyEmergencyMaterials());
        });
        this.inspectorEl.querySelectorAll('[data-diag-buy]').forEach((el) => {
          el.addEventListener('click', () => {
            const [cargo, qtyStr] = (el as HTMLElement).dataset.diagBuy!.split(':');
            const qty = Number(qtyStr) || 5;
            const res = buyDirectSupplyCargo(this.state, cargo as DirectSupplyCargo, qty);
            if (res.ok) {
              this.cb.onPlaySound('cash');
              this.pushToast(`Delivered +${qty} ${cargo} to Millbrook (-$${res.totalCost})`);
              this.renderInspector();
              this.renderHint();
            } else if (res.reason) {
              this.pushToast(res.reason);
            }
          });
        });
        this.inspectorEl.querySelector('#btn-snap-nearby')?.addEventListener('click', () => {
          if (snapPlan) {
            this.cb.onCommitTrackPlan(snapPlan);
          }
        });
        this.inspectorEl.querySelector('#btn-build-adj-stop-hex')?.addEventListener('click', (ev) => {
          const hex = (ev.currentTarget as HTMLElement).dataset.targetHex;
          if (hex) this.cb.onPlaceBuilding('train_stop', hex);
        });
        this.inspectorEl.querySelectorAll('[data-quick-build]').forEach((el) => {
          el.addEventListener('click', () => {
            const bt = (el as HTMLElement).dataset.quickBuild as BuildingType;
            this.cb.onPlaceBuilding(bt, tile.key);
          });
        });
        const autoHexBtn = this.inspectorEl.querySelector('#btn-auto-connect-hex');
        if (autoHexBtn && autoConn) {
          const planSnap = autoConn.plan;
          autoHexBtn.addEventListener('mouseenter', () => this.cb.onPreviewTrackPlan(planSnap));
          autoHexBtn.addEventListener('mouseleave', () => this.cb.onPreviewTrackPlan(null));
          autoHexBtn.addEventListener('click', () => {
            this.cb.onCommitTrackPlan(planSnap, tile.key);
          });
        }
        this.inspectorEl.querySelector('#btn-insp-double-track')?.addEventListener('click', () => {
          const res = upgradeTrackToDoubleTrack(this.state, tile.key);
          if (res.ok) {
            this.cb.onPlaySound('build');
            this.pushToast('Upgraded hex to Double Track (2 parallel passing lanes)!');
            this.renderInspector();
            this.renderHint();
            this.renderDock();
          } else if (res.reason) {
            this.pushToast(res.reason);
          }
        });
        this.inspectorEl.querySelector('#btn-insp-steel')?.addEventListener('click', () => {
          this.cb.onUpgradeSteel(tile.key);
        });
        this.inspectorEl.querySelector('#btn-insp-track')?.addEventListener('click', () => {
          this.setTool('track');
        });
        this.inspectorEl.querySelector('#btn-insp-demolish-rail')?.addEventListener('click', () => {
          this.cb.onDemolishHex(tile.key);
        });
      }
      return;
    }

    this.inspectorEl.style.display = 'none';
  }
}
