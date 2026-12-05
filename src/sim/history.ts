import { GameState, LocoType } from './types';

// February 21, 1804 — Richard Trevithick's Pen-y-darren tramway trial
export const EPOCH_UTC_MS = Date.UTC(1804, 1, 21);

export interface HistoricalEra {
  id: string;
  index: number;
  year: number;
  releaseUtcMs: number;
  dateLabel: string;
  title: string;
  eraTitle: string;
  summary: string;
  unveilsLoco: LocoType;
}

export const HISTORICAL_ERAS: HistoricalEra[] = [
  {
    id: 'era_1804',
    index: 0,
    year: 1804,
    releaseUtcMs: Date.UTC(1804, 1, 21),
    dateLabel: '21 Feb 1804',
    title: 'Pen-y-darren Tramway Trial',
    eraTitle: 'Dawn of Steam (1804)',
    summary: 'Richard Trevithick proves high-pressure steam can haul iron & passengers on iron rails.',
    unveilsLoco: 'penydarren_1804',
  },
  {
    id: 'era_1825',
    index: 1,
    year: 1825,
    releaseUtcMs: Date.UTC(1825, 8, 27),
    dateLabel: '27 Sep 1825',
    title: 'Stockton & Darlington Railway',
    eraTitle: 'Public Steam Freight (1825)',
    summary: 'George & Robert Stephenson’s Locomotion No. 1 launches public steam freight with coupled drivers.',
    unveilsLoco: 'locomotion_1825',
  },
  {
    id: 'era_1829',
    index: 2,
    year: 1829,
    releaseUtcMs: Date.UTC(1829, 9, 6),
    dateLabel: '6 Oct 1829',
    title: 'The Rainhill Trials',
    eraTitle: 'Rainhill & Blast Pipe (1829)',
    summary: 'Stephenson’s canary-yellow Rocket triumphs at Rainhill with multi-tube boiler & angled cylinders.',
    unveilsLoco: 'rocket_1829',
  },
  {
    id: 'era_1850',
    index: 3,
    year: 1850,
    releaseUtcMs: Date.UTC(1850, 4, 1),
    dateLabel: '1 May 1850',
    title: 'Victorian Trunk Lines',
    eraTitle: 'Trunk Line Boom (1850)',
    summary: '4-4-0 Mixed locomotives and iron trunk lines link rapidly growing foundry towns.',
    unveilsLoco: 'american_440',
  },
  {
    id: 'era_1880',
    index: 4,
    year: 1880,
    releaseUtcMs: Date.UTC(1880, 5, 15),
    dateLabel: '15 Jun 1880',
    title: 'Bessemer Steel & Heavy Freight',
    eraTitle: 'Steel & Mountain Steam (1880)',
    summary: 'Heavy 2-8-0 Consolidation freight haulers conquer steep mountain grades on steel rails.',
    unveilsLoco: 'freight_280',
  },
  {
    id: 'era_1901',
    index: 5,
    year: 1901,
    releaseUtcMs: Date.UTC(1901, 3, 12),
    dateLabel: '12 Apr 1901',
    title: 'Golden Age of Express Steam',
    eraTitle: 'Express Metropolis Era (1901)',
    summary: 'High-speed 4-6-2 Pacific expresses crown the continent’s industrial railway network.',
    unveilsLoco: 'pacific_462',
  },
];

export const HISTORICAL_MILESTONES = HISTORICAL_ERAS;

export interface EraCheckItem {
  label: string;
  met: boolean;
  current: number;
  target: number;
}

export interface EraProgressSnapshot {
  currentEra: HistoricalEra;
  nextEra: HistoricalEra | null;
  checks: EraCheckItem[];
  progress: number;
  readyForUnveiling: boolean;
}

export interface GameDateInfo {
  utcMs: number;
  year: number;
  month: number;
  day: number;
  formatted: string;
  eraTitle: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getHighestTownLv(state: GameState): 1 | 2 | 3 | 4 {
  let maxLv: 1 | 2 | 3 | 4 = 1;
  for (const b of Object.values(state.buildings)) {
    if (b.type === 'town' && b.level > maxLv) {
      maxLv = b.level as 1 | 2 | 3 | 4;
    }
  }
  return maxLv;
}

export function evaluateEraProgress(state: GameState): EraProgressSnapshot {
  const idx = Math.max(0, Math.min(HISTORICAL_ERAS.length - 1, state.currentEraIndex ?? 0));
  const currentEra = HISTORICAL_ERAS[idx];
  const nextEra = idx + 1 < HISTORICAL_ERAS.length ? HISTORICAL_ERAS[idx + 1] : null;

  if (!nextEra) {
    return {
      currentEra,
      nextEra: null,
      checks: [],
      progress: 1,
      readyForUnveiling: false,
    };
  }

  const allBlds = Object.values(state.buildings);
  const allTrains = Object.values(state.trains);
  const maxTownLv = getHighestTownLv(state);
  const delivered = Math.floor(state.stats.totalDeliveredAll ?? 0);
  const ingots = Math.floor(state.stats.ingotsProduced ?? 0);

  const checks: EraCheckItem[] = [];

  if (idx === 0) {
    const runningTrains = allTrains.some((t) => Boolean(t.lineId)) ? 1 : 0;
    const industries = allBlds.filter(
      (b) =>
        b.type === 'coal_mine' ||
        b.type === 'iron_mine' ||
        b.type === 'lumber_camp' ||
        b.type === 'water_pump' ||
        b.type === 'smelter'
    ).length;
    checks.push(
      { label: 'Operate an active Freight Line', met: runningTrains >= 1, current: runningTrains, target: 1 },
      { label: 'Deliver 25 cargo units', met: delivered >= 25, current: Math.min(25, delivered), target: 25 },
      { label: 'Build 2 mines or workshops', met: industries >= 2, current: Math.min(2, industries), target: 2 }
    );
  } else if (idx === 1) {
    const hasSmelter = allBlds.some((b) => b.type === 'smelter') ? 1 : 0;
    const town = allBlds.find((b) => b.type === 'town');
    const growthCur = maxTownLv >= 2 ? 60 : Math.min(59, Math.floor(town?.totalDelivered ?? 0));
    const lvProg = maxTownLv >= 2 ? 1 : growthCur / 60;
    checks.push(
      { label: 'Grow Millbrook to Lv 2 Foundry Town', met: maxTownLv >= 2, current: lvProg, target: 1 },
      { label: 'Build an Ingot Smelter', met: hasSmelter >= 1, current: hasSmelter, target: 1 },
      { label: 'Smelt 8 Steel Ingots', met: ingots >= 8, current: Math.min(8, ingots), target: 8 }
    );
  } else if (idx === 2) {
    const hasMill = allBlds.some((b) => b.type === 'rolling_mill') ? 1 : 0;
    const hasWorks = allBlds.some((b) => b.type === 'machine_works') ? 1 : 0;
    const delivRel = Math.max(0, delivered - 25);
    checks.push(
      { label: 'Build a Steel Rolling Mill', met: hasMill >= 1, current: hasMill, target: 1 },
      { label: 'Build a Machine Works', met: hasWorks >= 1, current: hasWorks, target: 1 },
      { label: 'Deliver 100 total cargo', met: delivered >= 100, current: Math.min(75, delivRel), target: 75 }
    );
  } else if (idx === 3) {
    const townsServed = allBlds.filter((b) => b.type === 'town' && b.totalDelivered > 0).length;
    const steelOrMultiTown = townsServed >= 2 || state.unlocked.steelRails ? 1 : 0;
    const lvProg = Math.max(0, maxTownLv - 2);
    const delivRel = Math.max(0, delivered - 100);
    checks.push(
      { label: 'Reach Town Lv 3 Steel City', met: maxTownLv >= 3, current: Math.min(1, lvProg), target: 1 },
      { label: 'Deliver 220 total cargo', met: delivered >= 220, current: Math.min(120, delivRel), target: 120 },
      { label: 'Serve 2 towns or unlock Steel Rails', met: steelOrMultiTown >= 1, current: steelOrMultiTown, target: 1 }
    );
  } else {
    const lvProg = Math.max(0, maxTownLv - 3);
    const delivRel = Math.max(0, delivered - 220);
    checks.push(
      { label: 'Reach Town Lv 4 Railway Metropolis', met: maxTownLv >= 4, current: Math.min(1, lvProg), target: 1 },
      { label: 'Deliver 400 total cargo', met: delivered >= 400, current: Math.min(180, delivRel), target: 180 }
    );
  }

  let ratioSum = 0;
  for (const c of checks) {
    ratioSum += Math.min(1, c.current / Math.max(1, c.target));
  }
  const progress = checks.length > 0 ? Math.min(1, Math.max(0, ratioSum / checks.length)) : 1;
  const readyForUnveiling = checks.every((c) => c.met);

  return {
    currentEra,
    nextEra,
    checks,
    progress,
    readyForUnveiling,
  };
}

export function getGameDate(state: GameState): GameDateInfo {
  const snap = evaluateEraProgress(state);
  const baseMs = snap.currentEra.releaseUtcMs;
  let interpolatedMs = baseMs;

  if (snap.nextEra) {
    // Progress moves date smoothly up to 97% of span; final jump to historic date happens on Grand Unveiling
    const span = Math.max(0, snap.nextEra.releaseUtcMs - baseMs);
    const cappedFrac = snap.readyForUnveiling ? 0.97 : Math.min(0.96, snap.progress * 0.96);
    interpolatedMs = Math.floor(baseMs + span * cappedFrac);
  }

  const utcMs = Math.max(baseMs, state.highestDateUtcMs ?? EPOCH_UTC_MS, interpolatedMs);
  const dt = new Date(utcMs);
  const year = dt.getUTCFullYear();
  const month = dt.getUTCMonth() + 1;
  const day = dt.getUTCDate();
  const formatted = `${day} ${MONTHS[month - 1]} ${year}`;

  return {
    utcMs,
    year,
    month,
    day,
    formatted,
    eraTitle: snap.currentEra.eraTitle,
  };
}

export function syncHistoricalProgress(state: GameState): void {
  const date = getGameDate(state);
  if (date.utcMs > (state.highestDateUtcMs ?? EPOCH_UTC_MS)) {
    state.highestDateUtcMs = date.utcMs;
  }
}

export function performEraUnveiling(state: GameState): { ok: boolean; era?: HistoricalEra; reason?: string } {
  const snap = evaluateEraProgress(state);
  if (!snap.nextEra) {
    return { ok: false, reason: 'Final Steam Express Era already unveiled!' };
  }
  if (!snap.readyForUnveiling) {
    return { ok: false, reason: 'Complete all current era goals before holding the Grand Unveiling.' };
  }
  const next = snap.nextEra;
  state.currentEraIndex = next.index;
  state.highestDateUtcMs = Math.max(state.highestDateUtcMs ?? EPOCH_UTC_MS, next.releaseUtcMs);
  if (!Array.isArray(state.unlockedHistoryMilestones)) {
    state.unlockedHistoryMilestones = [];
  }
  if (!state.unlockedHistoryMilestones.includes(next.id)) {
    state.unlockedHistoryMilestones.push(next.id);
  }
  const nextEvId = (state.events[state.events.length - 1]?.id ?? 0) + 1;
  state.events.push({
    id: nextEvId,
    time: state.time,
    type: 'milestone',
    text: `${next.dateLabel} — Grand Unveiling: ${next.title}!`,
  });
  return { ok: true, era: next };
}

export function isLocoUnlockedByHistory(
  state: GameState,
  locoType: LocoType,
  maxTownLv: 1 | 2 | 3 | 4
): { ok: boolean; reason?: string; waitingForEraIndex?: number } {
  const eraIdx = state.currentEraIndex ?? 0;

  if (locoType === 'penydarren_1804' || locoType === 'tank_040') {
    return { ok: true };
  }
  if (locoType === 'locomotion_1825') {
    if (eraIdx >= 1 || maxTownLv >= 2) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 1,
      reason: 'Hold the 27 Sep 1825 Grand Unveiling (complete Era 1 goals) or reach Town Lv 2',
    };
  }
  if (locoType === 'rocket_1829') {
    const hasSmelter = Object.values(state.buildings).some((b) => b.type === 'smelter' || b.type === 'rolling_mill');
    if (eraIdx >= 2 || (maxTownLv >= 2 && hasSmelter)) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 2,
      reason: 'Hold the 6 Oct 1829 Grand Unveiling (complete Era 2 goals) or reach Town Lv 2 + Ingot Smelter',
    };
  }
  if (locoType === 'freight_280') {
    if (state.unlocked.freight280 || maxTownLv >= 3 || eraIdx >= 4) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 4,
      reason: 'Requires Town Lv 3 (Steel City), Milestone 2, or the 1880 Grand Unveiling',
    };
  }
  if (locoType === 'american_440') {
    if (maxTownLv >= 2 || eraIdx >= 3) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 3,
      reason: 'Requires Town Lv 2 (Foundry Town) or the 1850 Grand Unveiling',
    };
  }
  if (locoType === 'pacific_462') {
    if (maxTownLv >= 4 || eraIdx >= 5) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 5,
      reason: 'Requires Town Lv 4 (Railway Metropolis) or the 1901 Grand Unveiling',
    };
  }
  return { ok: true };
}
