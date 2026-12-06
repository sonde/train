import { getAdjacentBuildings, getHubStopBuilding } from './economy';
import { GuideActionKind, GuideSnapshot, GuideStep, evaluateGuide } from './guide';
import { evaluateEraProgress } from './history';
import { getNetworkStock } from './trackBuilder';
import { diagnoseLineCargoFlow, diagnoseLineConnectivity } from './trains';
import { GameState } from './types';

export type ConductorMood = 'urgent' | 'celebrate' | 'tip' | 'guide';

export type ConductorActionKind =
  | GuideActionKind
  | 'inspect_train'
  | 'open_lines'
  | 'fix_line_flow'
  | 'open_market'
  | 'sell_surplus_and_market'
  | 'trigger_unveiling';

export interface ConductorCue {
  id: string;
  mood: ConductorMood;
  badge: string;
  headline: string;
  message: string;
  actionLabel: string;
  actionKind: ConductorActionKind;
  focusHexKey?: string;
  trainId?: string;
  lineId?: string;
  guideStep?: GuideStep;
  guideSnapshot: GuideSnapshot;
  mapPointerLabel: string;
  isAlert: boolean;
}

const GUIDE_STEP_NARRATION: Record<string, { headline: string; message: string; pointer: string }> = {
  ch1_millbrook_stop: {
    headline: 'Open the gates of Millbrook!',
    message:
      'Step up to Millbrook in City View and erect your first Train Station alongside town so locomotives may call here.',
    pointer: '👇 Build Town Station',
  },
  ch1_first_train: {
    headline: 'Time to commission a locomotive!',
    message:
      'Every railway begins with iron and steam. Open the Fleet Workshop and buy your first Penydarren with Hopper & Flatbed.',
    pointer: '👇 Commission Train',
  },
  ch1_connect_yards: {
    headline: 'Join our Supply Yards to the main line!',
    message:
      'Lay track past both the Iron Rail Storage and Railway Sleepers Yard so Millbrook Railworks can draw iron and timber.',
    pointer: '👇 Connect Supply Yard',
  },
  ch1_deposit_stop: {
    headline: 'Run steel to the Coalfields!',
    message:
      'Extend rails out beside a Coal deposit and place a Train Station beside it for colliery wagons to load.',
    pointer: '👇 Track & Coal Station',
  },
  ch1_first_extractor: {
    headline: 'Strike the Coal seam!',
    message:
      'Select this highlighted Coal hex and build a Coal Mine so hopper wagons always have steaming coal to haul home.',
    pointer: '👇 Build Coal Mine',
  },
  ch1_first_line: {
    headline: 'Dispatch your maiden freight!',
    message:
      'Open Lines and create a route calling at Millbrook and your Coal Station, then assign your new locomotive to it.',
    pointer: '👇 Create Freight Line',
  },
  ch2_iron_stop: {
    headline: 'Charter rails to the Iron Ore ridge!',
    message:
      'Extend track out beside an Iron Ore deposit and build a Train Station so our future foundry never runs dry.',
    pointer: '👇 Track & Iron Station',
  },
  ch2_iron_mine: {
    headline: 'Open an Iron Mine!',
    message:
      'Build an Iron Mine on the highlighted deposit right next to your new Iron siding.',
    pointer: '👇 Build Iron Mine',
  },
  ch2_iron_line: {
    headline: 'Put Iron Ore onto the timetable!',
    message:
      'Add the Iron Station to a Freight Line (or create a dedicated Iron route) with an active locomotive.',
    pointer: '👇 Route Iron Freight',
  },
  ch2_timber_stop: {
    headline: 'Reach the Timberlands!',
    message:
      'Lay track past a Forest Timber hex and place a Train Station beside it before Millbrook grows short of sleepers.',
    pointer: '👇 Track & Forest Station',
  },
  ch2_lumber_line: {
    headline: 'Fell Timber & assign a Timber Line!',
    message:
      'Build a Lumber Camp on the forest hex and wire its adjacent station into an active Freight Line.',
    pointer: '👇 Timber Camp & Line',
  },
  ch2_town_lv2: {
    headline: 'Grow Millbrook into a Foundry Town!',
    message:
      'Keep Coal, Ore, and Wood rolling into Millbrook Station until 50 cargo units raise it to Level 2.',
    pointer: '👇 Deliver to Millbrook',
  },
  ch3_unveil_1825: {
    headline: 'Unveil the 1825 Locomotion No. 1!',
    message:
      'Your Era goals are nearly complete! Ring the brass bell in the Top Bar to hold the Grand Unveiling and unlock tender locomotives.',
    pointer: '👇 Grand Unveiling!',
  },
  ch3_second_train: {
    headline: 'Double your iron horse fleet!',
    message:
      'With Coin, Ore, Wood & Coal stocked, open the Workshop (W) and commission your 2nd locomotive.',
    pointer: '👇 Build 2nd Train',
  },
  ch3_third_train: {
    headline: 'Complete the 3-Train Charter!',
    message:
      'Commission a 3rd locomotive so Coal, Ore, Wood & Intercity routes run continuously without queues.',
    pointer: '👇 Build 3rd Train',
  },
};

export function evaluateConductorCue(state: GameState): ConductorCue {
  const guideSnapshot = evaluateGuide(state);
  const trains = Object.values(state.trains);
  const lines = Object.values(state.lines);
  const buildings = Object.values(state.buildings);

  // Priority 1: Stalled train (NO COAL / NO WATER)
  const stalled = trains.find((t) => !t.parkedInYard && (t.status === 'stalled_coal' || t.status === 'stalled_water'));
  if (stalled) {
    const outOfCoal = stalled.status === 'stalled_coal';
    return {
      id: `stalled:${stalled.id}:${stalled.status}`,
      mood: 'urgent',
      badge: outOfCoal ? 'All Stop · No Coal!' : 'All Stop · No Water!',
      headline: `${stalled.name} is stranded ${outOfCoal ? 'without Coal' : 'without Water'}!`,
      message: outOfCoal
        ? `Her firebox is stone cold on the line. Click below to open her Train Workshop and dispatch a $25 Emergency Coal Tender or tow her home!`
        : `Her boiler has boiled dry! Click below to open her Train Workshop and refill water or tow her to the depot.`,
      actionLabel: `Fix ${stalled.name}`,
      actionKind: 'inspect_train',
      focusHexKey: stalled.lastHexKey,
      trainId: stalled.id,
      guideSnapshot,
      mapPointerLabel: outOfCoal ? '👇 Refuel Coal Here' : '👇 Refill Water Here',
      isAlert: true,
    };
  }

  // Priority 2: Disconnected line with an assigned train
  for (const line of lines) {
    const hasTrain = trains.some((t) => !t.parkedInYard && t.lineId === line.id);
    if (!hasTrain) continue;
    const diag = diagnoseLineConnectivity(state, line);
    if (!diag.ok) {
      const legStop = line.stops[diag.brokenLegIndex ?? 0] ?? line.stops[0];
      return {
        id: `broken_line:${line.id}:${diag.brokenLegIndex ?? 0}`,
        mood: 'urgent',
        badge: 'Track Disconnected!',
        headline: `${line.name} has a break on the line!`,
        message: `${diag.reason ?? 'Two stops cannot reach one another.'} Check junctions, missing track tiles, or add a dead-end turntable.`,
        actionLabel: 'Inspect Line',
        actionKind: 'open_lines',
        focusHexKey: legStop?.hexKey,
        lineId: line.id,
        guideSnapshot,
        mapPointerLabel: '👇 Broken Route',
        isAlert: true,
      };
    }
  }

  // Priority 2.5: Clogged / un-unloadable cargo or single-hopper mine starvation on an active line
  for (const line of lines) {
    const hasTrain = trains.some((t) => !t.parkedInYard && t.lineId === line.id);
    if (!hasTrain) continue;
    const flow = diagnoseLineCargoFlow(state, line);
    if (!flow.ok) {
      const targetHex = getHubStopBuilding(state)?.hexKey ?? line.stops[0]?.hexKey;
      return {
        id: `flow:${line.id}:${flow.issueKind}:${(flow.blockedCargo ?? []).join(',')}`,
        mood: 'urgent',
        badge: 'Line Cargo Clogged!',
        headline: `${line.name}: Wagons Blocked!`,
        message: flow.summary ?? 'Cargo on this line cannot unload cleanly.',
        actionLabel: flow.fixable ? 'Auto-Fix Line Now' : 'Open Train Workshop',
        actionKind: flow.fixable ? 'fix_line_flow' : 'fleet',
        focusHexKey: targetHex,
        lineId: line.id,
        guideSnapshot,
        mapPointerLabel: '👇 Fix Clogged Line',
        isAlert: true,
      };
    }
  }

  // Priority 3: Historic Grand Unveiling ready
  const era = evaluateEraProgress(state);
  if (era.readyForUnveiling && era.nextEra) {
    const rw = state.buildings[state.railworksId];
    return {
      id: `unveil:${era.nextEra.index}`,
      mood: 'celebrate',
      badge: `Grand Unveiling · ${era.nextEra.year}!`,
      headline: `Clear the hall for the ${era.nextEra.title}!`,
      message: `All historical requirements are met. Ring the brass bell and host the Grand Unveiling Ceremony to unlock ${era.nextEra.year} steam engineering!`,
      actionLabel: 'Grand Unveiling',
      actionKind: 'trigger_unveiling',
      focusHexKey: rw?.hexKey,
      guideSnapshot,
      mapPointerLabel: '👇 Grand Unveiling!',
      isAlert: true,
    };
  }

  // Priority 5: Idle train waiting without orders when a line exists
  const readyLine = lines.find((l) => l.stops.length >= 2 && diagnoseLineConnectivity(state, l).ok);
  const idleTrain = trains.find((t) => !t.lineId);
  if (idleTrain && readyLine) {
    return {
      id: `idle_train:${idleTrain.id}:${readyLine.id}`,
      mood: 'tip',
      badge: 'Steam Up · Idle Engine',
      headline: `${idleTrain.name} is waiting for a route!`,
      message: `She has steam in the boiler and no timetable! Open Trains (T) or Lines (L) to assign ${idleTrain.name} to "${readyLine.name}" or define a new line.`,
      actionLabel: 'Assign to Line',
      actionKind: 'open_lines',
      focusHexKey: idleTrain.lastHexKey,
      trainId: idleTrain.id,
      lineId: readyLine.id,
      guideSnapshot,
      mapPointerLabel: '👇 Idle Engine',
      isAlert: true,
    };
  }

  // Priority 5.5: Active railway short on Ore or Coal -> point directly to the mine or Market
  const hasRunningLine = lines.some((l) => l.stops.length >= 2 && trains.some((t) => t.lineId === l.id));
  if (hasRunningLine) {
    const stock = getNetworkStock(state);

    const ironMines = buildings.filter((b) => b.type === 'iron_mine');
    const unservedFullIronMine = ironMines.find((m) => {
      if (m.storage.iron < 8) return false;
      const adjStopIds = new Set(getAdjacentBuildings(state, m.hexKey).filter((a) => a.type === 'train_stop').map((a) => a.id));
      return !lines.some(
        (l) => trains.some((t) => t.lineId === l.id) && l.stops.some((s) => adjStopIds.has(s.buildingId))
      );
    });
    if (unservedFullIronMine) {
      return {
        id: `iron_unserved:${unservedFullIronMine.id}`,
        mood: 'tip',
        badge: 'Ore Waiting!',
        headline: `${unservedFullIronMine.name} has ${Math.floor(unservedFullIronMine.storage.iron)} Ore waiting!`,
        message: 'Your Iron Mine has no active train line hauling ore back to Millbrook. Connect a station & assign a train!',
        actionLabel: 'Inspect Iron Mine',
        actionKind: 'focus',
        focusHexKey: unservedFullIronMine.hexKey,
        guideSnapshot,
        mapPointerLabel: '👇 Unhauled Ore',
        isAlert: true,
      };
    }

    if (stock.iron < 10) {
      return {
        id: `low_iron:${Math.floor(stock.iron)}`,
        mood: 'tip',
        badge: 'Low Ore Supply!',
        headline: `Only ${Math.floor(stock.iron)} Ore in storage`,
        message: 'Haul Ore from an Iron Mine or purchase emergency Ore at the Supply Market ($12/u).',
        actionLabel: 'Buy Ore in Market (B)',
        actionKind: 'open_market',
        focusHexKey: ironMines[0]?.hexKey ?? state.buildings[state.railworksId]?.hexKey,
        guideSnapshot,
        mapPointerLabel: '👇 Low Ore Supply',
        isAlert: true,
      };
    }
  }

  // Priority 6: Chief Conductor runs the active Guide chapter & step
  const ch = guideSnapshot.activeChapter;
  const activeStep = ch.steps.find((s) => !s.done) ?? ch.steps[ch.steps.length - 1];
  if (guideSnapshot.allComplete) {
    return {
      id: 'guide:complete',
      mood: 'celebrate',
      badge: 'Chief Conductor · Charter Complete!',
      headline: 'The Valley Railway Charter is complete!',
      message:
        'Splendid work! Follow the Era Roadmap in the top bar to unlock Passenger Coaches (1829 Rocket), Trunk Lines (1855), Mountain Freight (1880), and the Pacific Express (1901).',
      actionLabel: 'Inspect Fleet',
      actionKind: 'fleet',
      focusHexKey: state.buildings[state.railworksId]?.hexKey,
      guideSnapshot,
      mapPointerLabel: '👇 Network Hub',
      isAlert: false,
    };
  }

  const narration = activeStep ? GUIDE_STEP_NARRATION[activeStep.id] : undefined;
  return {
    id: `guide:${activeStep?.id ?? ch.index}`,
    mood: 'guide',
    badge: `Ch ${ch.index + 1}/${guideSnapshot.chapters.length} · Chief Conductor`,
    headline: narration?.headline ?? ch.title,
    message: narration?.message ?? activeStep?.label ?? ch.subtitle,
    actionLabel: activeStep?.actionLabel ?? 'Show Me',
    actionKind: activeStep?.actionKind ?? 'focus',
    focusHexKey: activeStep?.focusHexKey,
    guideStep: activeStep,
    guideSnapshot,
    mapPointerLabel: narration?.pointer ?? '👇 Next Step',
    isAlert: false,
  };
}
