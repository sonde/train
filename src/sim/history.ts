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
  scienceUnlock: string;
  economyUnlock: string;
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
    summary: 'Richard Trevithick proves high-pressure steam can haul ore, timber, and coal on iron rails.',
    unveilsLoco: 'penydarren_1804',
    scienceUnlock: 'High-Pressure Steam & Iron Plateways',
    economyUnlock: 'Valley Mine-to-Town Freight Charter',
  },
  {
    id: 'era_1825',
    index: 1,
    year: 1825,
    releaseUtcMs: Date.UTC(1825, 8, 27),
    dateLabel: '27 Sep 1825',
    title: 'Stockton & Darlington Railway',
    eraTitle: 'Public Steam Freight (1825)',
    summary: 'George & Robert Stephenson’s Locomotion No. 1 launches tender-equipped freight with coupled drivers.',
    unveilsLoco: 'locomotion_1825',
    scienceUnlock: 'Coupled Drivers, Tenders & Timber Bridges',
    economyUnlock: 'River Crossings & Regional Village Trade',
  },
  {
    id: 'era_1829',
    index: 2,
    year: 1829,
    releaseUtcMs: Date.UTC(1829, 9, 6),
    dateLabel: '6 Oct 1829',
    title: 'The Rainhill Trials',
    eraTitle: 'Rainhill & Passenger Steam (1829)',
    summary: 'Stephenson’s canary-yellow Rocket triumphs at Rainhill — unlocking fast Passenger Coaches!',
    unveilsLoco: 'rocket_1829',
    scienceUnlock: 'Multi-Tube Boiler & Blastpipe Speed',
    economyUnlock: 'Passenger Coaches & Intercity Ticket Fares',
  },
  {
    id: 'era_1845',
    index: 3,
    year: 1845,
    releaseUtcMs: Date.UTC(1845, 5, 10),
    dateLabel: '10 Jun 1845',
    title: 'Branch & Shunter Steam',
    eraTitle: 'Branch Network Era (1845)',
    summary: 'Nimble 0-4-0 Tank engines, Mechanical Semaphore Signals & Livestock Cars power booming branch networks.',
    unveilsLoco: 'tank_040',
    scienceUnlock: 'Mechanical Semaphore Block Signals',
    economyUnlock: 'Cattle Ranches & Livestock Express',
  },
  {
    id: 'era_1855',
    index: 4,
    year: 1855,
    releaseUtcMs: Date.UTC(1855, 4, 1),
    dateLabel: '1 May 1855',
    title: 'Victorian Trunk Lines',
    eraTitle: 'Trunk Line Boom (1855)',
    summary: '4-4-0 American Mixed locomotives conquer mountain grades & rock tunnels to link towns and Alpine ski slopes.',
    unveilsLoco: 'american_440',
    scienceUnlock: 'Mountain Ramps, Rock Drills & Tunnels',
    economyUnlock: 'Alpine Ski Resorts & Winter Tourism',
  },
  {
    id: 'era_1880',
    index: 5,
    year: 1880,
    releaseUtcMs: Date.UTC(1880, 5, 15),
    dateLabel: '15 Jun 1880',
    title: 'Bessemer Steel & Heavy Grades',
    eraTitle: 'Steel & Mountain Steam (1880)',
    summary: 'Heavy 2-8-0 Consolidation freight haulers & high-speed Bessemer Steel Rails conquer steep mountain grades.',
    unveilsLoco: 'freight_280',
    scienceUnlock: 'Bessemer Steel Rails (+35% Speed)',
    economyUnlock: 'Heavy Highland Freight & Industrial Exchange',
  },
  {
    id: 'era_1901',
    index: 6,
    year: 1901,
    releaseUtcMs: Date.UTC(1901, 3, 12),
    dateLabel: '12 Apr 1901',
    title: 'Golden Age of Express Steam',
    eraTitle: 'Express Metropolis Era (1901)',
    summary: 'High-speed 4-6-2 Pacific expresses crown the continent’s thriving metropolitan railway network.',
    unveilsLoco: 'pacific_462',
    scienceUnlock: 'Superheated Express Steam & Grand Terminals',
    economyUnlock: 'Continental Metropolis Express Network',
  },
];

export const HISTORICAL_MILESTONES = HISTORICAL_ERAS;

export const ERA_UNVEILING_COOLDOWN_SEC = 18;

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
  const townsServed = allBlds.filter((b) => b.type === 'town' && b.totalDelivered > 0).length;

  const checks: EraCheckItem[] = [];

  if (idx === 0) {
    const runningTrains = allTrains.some((t) => Boolean(t.lineId)) ? 1 : 0;
    const extractors = allBlds.filter(
      (b) =>
        b.type === 'coal_mine' ||
        b.type === 'iron_mine' ||
        b.type === 'lumber_camp' ||
        b.type === 'water_pump'
    ).length;
    checks.push(
      { label: 'Operate an active Freight Line', met: runningTrains >= 1, current: runningTrains, target: 1 },
      { label: 'Deliver 20 cargo', met: delivered >= 20, current: Math.min(20, delivered), target: 20 },
      { label: 'Build 2 mines/camps', met: extractors >= 2, current: Math.min(2, extractors), target: 2 }
    );
  } else if (idx === 1) {
    const hasLocomotion = allTrains.some((t) => t.locoType === 'locomotion_1825') ? 1 : 0;
    checks.push(
      { label: 'Grow Millbrook to Lv 2', met: maxTownLv >= 2, current: maxTownLv >= 2 ? 1 : 0, target: 1 },
      { label: 'Deliver 55 total cargo', met: delivered >= 55, current: Math.min(55, delivered), target: 55 },
      { label: 'Commission Locomotion No. 1', met: hasLocomotion >= 1, current: hasLocomotion, target: 1 }
    );
  } else if (idx === 2) {
    const hasRocket = allTrains.some((t) => t.locoType === 'rocket_1829') ? 1 : 0;
    checks.push(
      { label: 'Serve 2 Towns by rail', met: townsServed >= 2, current: Math.min(2, townsServed), target: 2 },
      { label: 'Deliver 140 total cargo', met: delivered >= 140, current: Math.min(140, delivered), target: 140 },
      { label: 'Commission Stephenson’s Rocket', met: hasRocket >= 1, current: hasRocket, target: 1 }
    );
  } else if (idx === 3) {
    const hasSignalOrRanchOrFleet =
      allBlds.some((b) => b.type === 'signal_box' || b.type === 'cattle_ranch') || allTrains.length >= 3 ? 1 : 0;
    checks.push(
      { label: 'Reach Town Lv 3 Hub City', met: maxTownLv >= 3, current: maxTownLv >= 3 ? 1 : 0, target: 1 },
      { label: 'Deliver 240 total cargo', met: delivered >= 240, current: Math.min(240, delivered), target: 240 },
      { label: 'Build Signal Box/Cattle Ranch (or 3 trains)', met: hasSignalOrRanchOrFleet >= 1, current: hasSignalOrRanchOrFleet, target: 1 }
    );
  } else if (idx === 4) {
    const hasEngineeringRail = Object.values(state.tiles).some((t) =>
      t.rails.some((r) => r.kind === 'bridge' || r.kind === 'ramp' || r.kind === 'tunnel')
    )
      ? 1
      : 0;
    const hasSkiOrFourTrains =
      allBlds.some((b) => b.type === 'ski_resort' && b.totalDelivered > 0) || allTrains.length >= 4 ? 1 : 0;
    checks.push(
      { label: 'Deliver 380 total cargo', met: delivered >= 380, current: Math.min(380, delivered), target: 380 },
      { label: 'Build a Bridge, Ramp, or Tunnel', met: hasEngineeringRail >= 1, current: hasEngineeringRail, target: 1 },
      { label: 'Serve Ski Slopes or run 4 trains', met: hasSkiOrFourTrains >= 1, current: hasSkiOrFourTrains, target: 1 }
    );
  } else {
    let steelRailCount = 0;
    for (const tile of Object.values(state.tiles)) {
      if (tile.rails.some((r) => r.tier === 'steel')) steelRailCount++;
    }
    const townsOrSteel = townsServed >= 3 || steelRailCount >= 5 ? 1 : 0;
    checks.push(
      { label: 'Reach Town Lv 4 Metropolis', met: maxTownLv >= 4, current: maxTownLv >= 4 ? 1 : 0, target: 1 },
      { label: 'Deliver 600 total cargo', met: delivered >= 600, current: Math.min(600, delivered), target: 600 },
      { label: 'Serve 3 Towns or lay 5+ Steel Rails', met: townsOrSteel >= 1, current: townsOrSteel, target: 1 }
    );
  }

  let ratioSum = 0;
  for (const c of checks) {
    ratioSum += Math.min(1, c.current / Math.max(1, c.target));
  }
  const progress = checks.length > 0 ? Math.min(1, Math.max(0, ratioSum / checks.length)) : 1;
  const allChecksMet = checks.every((c) => c.met);
  const inUnveilingCooldown =
    typeof state.eraUnlockedAtTime === 'number' &&
    state.time >= state.eraUnlockedAtTime &&
    state.time - state.eraUnlockedAtTime < ERA_UNVEILING_COOLDOWN_SEC;
  const readyForUnveiling = allChecksMet && !inUnveilingCooldown;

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

export function getLocoEraIndex(locoType: LocoType): number {
  const idx = HISTORICAL_ERAS.findIndex((e) => e.unveilsLoco === locoType);
  return idx >= 0 ? idx : 0;
}

export function getUnlockedLocos(state: GameState): LocoType[] {
  const idx = Math.max(0, Math.min(HISTORICAL_ERAS.length - 1, state.currentEraIndex ?? 0));
  const locos: LocoType[] = [];
  for (const era of HISTORICAL_ERAS) {
    if (era.index <= idx && !locos.includes(era.unveilsLoco)) {
      locos.push(era.unveilsLoco);
    }
  }
  if (state.unlocked?.freight280 && !locos.includes('freight_280')) {
    locos.push('freight_280');
  }
  return locos;
}

export function getBestUnlockedLoco(state: GameState): LocoType {
  const idx = Math.max(0, Math.min(HISTORICAL_ERAS.length - 1, state.currentEraIndex ?? 0));
  return HISTORICAL_ERAS[idx].unveilsLoco;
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
  state.eraUnlockedAtTime = state.time;
  state.highestDateUtcMs = Math.max(state.highestDateUtcMs ?? EPOCH_UTC_MS, next.releaseUtcMs);
  if (!Array.isArray(state.unlockedHistoryMilestones)) {
    state.unlockedHistoryMilestones = [];
  }
  if (!state.unlockedHistoryMilestones.includes(next.id)) {
    state.unlockedHistoryMilestones.push(next.id);
  }
  if (next.index >= 5) {
    state.unlocked.steelRails = true;
    state.unlocked.freight280 = true;
  }
  // Celebratory Unveiling Charter Grant so player can build & run the newly unlocked train!
  state.cash += 120;
  const rw = state.buildings[state.railworksId];
  if (rw) {
    rw.storage.iron = Math.min(rw.capacity, (rw.storage.iron ?? 0) + 10);
    rw.storage.timber = Math.min(rw.capacity, (rw.storage.timber ?? 0) + 10);
    rw.storage.coal = Math.min(rw.capacity, (rw.storage.coal ?? 0) + 8);
  }
  const nextEvId = (state.events[state.events.length - 1]?.id ?? 0) + 1;
  state.events.push({
    id: nextEvId,
    time: state.time,
    type: 'milestone',
    text: `${next.dateLabel} — Grand Unveiling: ${next.title}! (+$120, +10 Ore, +10 Wood, +8 Coal)`,
  });
  return { ok: true, era: next };
}

export function isLocoUnlockedByHistory(
  state: GameState,
  locoType: LocoType,
  _maxTownLv: 1 | 2 | 3 | 4
): { ok: boolean; reason?: string; waitingForEraIndex?: number } {
  const eraIdx = state.currentEraIndex ?? 0;

  if (locoType === 'penydarren_1804') {
    return { ok: true };
  }
  if (locoType === 'locomotion_1825') {
    if (eraIdx >= 1) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 1,
      reason: 'Unlocks in Era 2 (27 Sep 1825 — Complete Era 1 goals & hold Grand Unveiling)',
    };
  }
  if (locoType === 'rocket_1829') {
    if (eraIdx >= 2) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 2,
      reason: 'Unlocks in Era 3 (6 Oct 1829 — Rainhill Trials Grand Unveiling)',
    };
  }
  if (locoType === 'tank_040') {
    if (eraIdx >= 3) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 3,
      reason: 'Unlocks in Era 4 (10 Jun 1845 — Branch & Shunter Grand Unveiling)',
    };
  }
  if (locoType === 'american_440') {
    if (eraIdx >= 4) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 4,
      reason: 'Unlocks in Era 5 (1 May 1855 — Victorian Trunk Lines Grand Unveiling)',
    };
  }
  if (locoType === 'freight_280') {
    if (state.unlocked.freight280 || eraIdx >= 5) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 5,
      reason: 'Unlocks in Era 6 (15 Jun 1880 — Bessemer Steel Grand Unveiling)',
    };
  }
  if (locoType === 'pacific_462') {
    if (eraIdx >= 6) return { ok: true };
    return {
      ok: false,
      waitingForEraIndex: 6,
      reason: 'Unlocks in Era 7 (12 Apr 1901 — Express Metropolis Grand Unveiling)',
    };
  }
  return { ok: true };
}
