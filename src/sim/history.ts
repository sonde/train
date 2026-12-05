import { GameState, LocoType } from './types';

// February 21, 1804 — Richard Trevithick's Pen-y-darren steam trial
export const EPOCH_UTC_MS = Date.UTC(1804, 1, 21);
export const DAYS_PER_SIM_SECOND = 28;

export interface GameDateInfo {
  year: number;
  month: number;
  day: number;
  formatted: string;
  eraTitle: string;
}

export interface HistoricalMilestone {
  id: string;
  year: number;
  dateLabel: string;
  title: string;
  summary: string;
  unlocksLoco?: LocoType;
}

export const HISTORICAL_MILESTONES: HistoricalMilestone[] = [
  {
    id: 'm_1804',
    year: 1804,
    dateLabel: '21 Feb 1804',
    title: 'Pen-y-darren Tramway Trial',
    summary: 'Richard Trevithick proves high-pressure steam can haul iron & passengers on iron rails.',
    unlocksLoco: 'penydarren_1804',
  },
  {
    id: 'm_1825',
    year: 1825,
    dateLabel: '27 Sep 1825',
    title: 'Stockton & Darlington Railway',
    summary: 'George Stephenson’s Locomotion No. 1 launches public steam freight & opens coupling rods.',
    unlocksLoco: 'locomotion_1825',
  },
  {
    id: 'm_1829',
    year: 1829,
    dateLabel: '6 Oct 1829',
    title: 'The Rainhill Trials',
    summary: 'Stephenson’s Rocket wins at Rainhill with a multi-tube boiler & blast pipe.',
    unlocksLoco: 'rocket_1829',
  },
  {
    id: 'm_1850',
    year: 1850,
    dateLabel: '1850',
    title: 'Victorian Trunk Lines',
    summary: 'Standard gauge mainlines expand rapidly across industrial towns and coal fields.',
  },
  {
    id: 'm_1880',
    year: 1880,
    dateLabel: '1880',
    title: 'Bessemer Steel & Heavy Freight',
    summary: 'Steel rails and heavy multi-coupled freight engines conquer steep mountain passes.',
  },
  {
    id: 'm_1901',
    year: 1901,
    dateLabel: '1901',
    title: 'Golden Age of Express Steam',
    summary: 'High-speed Pacific express locomotives link major railway metropolises.',
  },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getGameDate(simTimeSec: number): GameDateInfo {
  const daysElapsed = Math.max(0, Math.floor(simTimeSec * DAYS_PER_SIM_SECOND));
  const dt = new Date(EPOCH_UTC_MS + daysElapsed * 86_400_000);
  const year = dt.getUTCFullYear();
  const month = dt.getUTCMonth() + 1;
  const day = dt.getUTCDate();
  const formatted = `${day} ${MONTHS[month - 1]} ${year}`;
  let eraTitle = 'Dawn of Steam';
  if (year >= 1901) eraTitle = 'Express Age';
  else if (year >= 1880) eraTitle = 'Steel & Heavy Freight';
  else if (year >= 1850) eraTitle = 'Trunk Line Boom';
  else if (year >= 1829) eraTitle = 'Post-Rainhill Expansion';
  else if (year >= 1825) eraTitle = 'Early Public Railways';
  return { year, month, day, formatted, eraTitle };
}

export function getNextHistoricalMilestone(simTimeSec: number): HistoricalMilestone | null {
  const { year } = getGameDate(simTimeSec);
  return HISTORICAL_MILESTONES.find((m) => m.year > year) ?? null;
}

export function isLocoUnlockedByHistory(
  state: GameState,
  locoType: LocoType,
  maxTownLv: 1 | 2 | 3 | 4
): { ok: boolean; reason?: string; waitingForYear?: number } {
  const { year } = getGameDate(state.time);
  if (locoType === 'penydarren_1804' || locoType === 'tank_040') {
    return { ok: true };
  }
  if (locoType === 'locomotion_1825') {
    if (year >= 1825 || maxTownLv >= 2) return { ok: true };
    return {
      ok: false,
      waitingForYear: 1825,
      reason: 'Unlocks in 1825 (Stockton & Darlington) or at Town Lv 2',
    };
  }
  if (locoType === 'rocket_1829') {
    const hasSmelter = Object.values(state.buildings).some((b) => b.type === 'smelter' || b.type === 'rolling_mill');
    if (year >= 1829 || (maxTownLv >= 2 && hasSmelter)) return { ok: true };
    return {
      ok: false,
      waitingForYear: 1829,
      reason: 'Unlocks in 1829 (Rainhill Trials) or at Town Lv 2 with Ingot Smelter',
    };
  }
  if (locoType === 'freight_280') {
    if (state.unlocked.freight280 || maxTownLv >= 3) return { ok: true };
    return {
      ok: false,
      reason: 'Requires Town Lv 3 (Steel City) or Milestone 2 to unlock 2-8-0 Freight',
    };
  }
  if (locoType === 'american_440') {
    if (maxTownLv >= 2) return { ok: true };
    return {
      ok: false,
      reason: 'Requires Town Lv 2 (Foundry Town) to unlock 4-4-0 American Mixed',
    };
  }
  if (locoType === 'pacific_462') {
    if (maxTownLv >= 4) return { ok: true };
    return {
      ok: false,
      reason: 'Requires Town Lv 4 (Railway Metropolis) to unlock 4-6-2 Pacific Express',
    };
  }
  return { ok: true };
}

export function tickHistoricalMilestones(state: GameState): HistoricalMilestone[] {
  if (!Array.isArray(state.unlockedHistoryMilestones)) {
    state.unlockedHistoryMilestones = [];
  }
  const { year } = getGameDate(state.time);
  const newlyUnlocked: HistoricalMilestone[] = [];
  for (const m of HISTORICAL_MILESTONES) {
    if (year >= m.year && !state.unlockedHistoryMilestones.includes(m.id)) {
      state.unlockedHistoryMilestones.push(m.id);
      newlyUnlocked.push(m);
      const nextEvId = (state.events[state.events.length - 1]?.id ?? 0) + 1;
      state.events.push({
        id: nextEvId,
        time: state.time,
        type: 'milestone',
        text: `${m.dateLabel} — ${m.title}: ${m.summary}`,
      });
    }
  }
  return newlyUnlocked;
}
