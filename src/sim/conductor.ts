import { getAdjacentBuildings, getHubStopBuilding } from './economy';
import { GuideActionKind, GuideSnapshot, GuideStep, evaluateGuide } from './guide';
import { evaluateEraProgress } from './history';
import { canAffordCost, getNetworkStock } from './trackBuilder';
import { diagnoseLineCargoFlow, diagnoseLineConnectivity } from './trains';
import { GameState, ResourceCost } from './types';

export type ConductorMood = 'urgent' | 'celebrate' | 'tip' | 'guide';

export type ConductorActionKind =
  | GuideActionKind
  | 'inspect_train'
  | 'open_lines'
  | 'fix_line_flow'
  | 'open_market'
  | 'sell_surplus_and_market'
  | 'grant_ch1_rescue'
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
  rescueCost?: ResourceCost;
  guideStep?: GuideStep;
  guideSnapshot: GuideSnapshot;
  mapPointerLabel: string;
  isAlert: boolean;
}

const GUIDE_STEP_NARRATION: Record<string, { headline: string; message: string; pointer: string }> = {
  ch1_millbrook_stop: {
    headline: 'Build Millbrook’s first Train Station!',
    message:
      'Click "Build Millbrook Station" to place your first platform right beside town and keep full valley oversight.',
    pointer: '👇 Build Town Station',
  },
  ch1_connect_timber_yard: {
    headline: 'Connect Railway Sleepers Yard (1,0)!',
    message:
      'With "Lay Track (2)" selected, drag track from Millbrook Station (0,-1) east past Railway Sleepers Yard (1,0) on the way to Coal.',
    pointer: '👇 Lay Track Past Sleepers',
  },
  ch1_coal_track: {
    headline: 'Run rails out beside the Coal Deposit!',
    message:
      'Continue laying track east from Sleepers Yard until track runs right next to the highlighted Coal deposit.',
    pointer: '👇 Lay Track Beside Coal',
  },
  ch1_coal_stop: {
    headline: 'Place a Train Station beside Coal!',
    message:
      'Select Build (5) → Train Stop and click the highlighted flat track hex next to the Coal deposit.',
    pointer: '👇 Build Coal Station',
  },
  ch1_coal_mine: {
    headline: 'Strike the Coal seam!',
    message:
      'Select Build (5) → Coal Mine and click the highlighted Coal hex beside your new station.',
    pointer: '👇 Build Coal Mine',
  },
  ch1_first_train: {
    headline: 'Commission your starter locomotive!',
    message:
      'Your Coal track, station, and mine are ready! Open Workshop (W) to build your starter Pen-y-darren at Millbrook Engine Works.',
    pointer: '👇 Buy Starter Train',
  },
  ch1_first_line: {
    headline: 'Start your maiden Coal line!',
    message:
      'Open Lines (L) to link Coal Station and Millbrook Station, then assign your new locomotive to begin hauling!',
    pointer: '👇 Create Freight Line',
  },
  ch2_connect_iron_yard: {
    headline: 'Connect Iron Rail Storage (-1,-2)!',
    message:
      'With "Lay Track (2)" selected, drag track west from Millbrook Station (0,-1) past Iron Rail Storage (-1,-2) on the way to Iron Ore.',
    pointer: '👇 Lay Track Past Iron Yard',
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
  ch2_unveil_1825: {
    headline: 'Unveil the 1825 Locomotion No. 1 first!',
    message:
      'Before building a 2nd train for Iron Ore, ring the brass bell to unveil Stephenson’s Locomotion No. 1 — then your Iron line gets a stronger tender engine!',
    pointer: '👇 Grand Unveiling!',
  },
  ch2_iron_line: {
    headline: 'Put Locomotion No. 1 onto the Ore run!',
    message:
      'Open Workshop (W) to commission Locomotion No. 1 for your Iron Station (or assign a line) so two distinct steam types haul freight.',
    pointer: '👇 Commission Ore Train',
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
  ch3_second_train: {
    headline: 'Double your fleet with Locomotion No. 1!',
    message:
      'Open Workshop (W) and commission your 2nd locomotive so Coal and Ore run concurrently.',
    pointer: '👇 Build 2nd Train',
  },
  ch3_unveil_1829: {
    headline: 'Unveil the 1829 Rocket & Coaches!',
    message:
      'All Rainhill prerequisites are met! Hold the 1829 Grand Unveiling before commissioning your 3rd train.',
    pointer: '👇 Grand Unveiling!',
  },
  ch3_third_train: {
    headline: 'Commission Stephenson’s Rocket!',
    message:
      'Open Workshop (W) and build the newly unveiled 1829 Rocket to complete a 3-era steam fleet.',
    pointer: '👇 Build Rocket',
  },
  ch4_bridge: {
    headline: 'Span the River with a Railway Bridge!',
    message:
      'Notice how Millbrook’s terminal automatically expanded as it leveled up! Use Lay Track (2) across any river hex to bridge toward Oakhaven.',
    pointer: '👇 Build River Bridge',
  },
  ch4_village_stop: {
    headline: 'Connect your nearest neighboring Village!',
    message:
      'Extend your branch rails across the river to the nearest village and place a Train Station alongside it.',
    pointer: '👇 Reach Village',
  },
  ch4_passenger_line: {
    headline: 'Launch a Victorian Passenger Express!',
    message:
      'With 1829 Rocket unlocked, link two Towns using Passenger Coaches — express speed multiplies ticket revenue!',
    pointer: '👇 Passenger Express',
  },
  ch4_unveil_1845: {
    headline: 'Hold the 1845 Branch & Signal Unveiling!',
    message:
      'Mechanical Semaphore Signals, 0-4-0 Tank shunters, and Cattle Ranches await! Host the 1845 Grand Unveiling.',
    pointer: '👇 1845 Unveiling',
  },
  ch5_signal_box: {
    headline: 'Install Mechanical Semaphore Signals!',
    message:
      'Build a Signal Box directly onto a flat mainline rail hex to divide long corridors into safe blocks for multiple trains.',
    pointer: '👇 Place Signal Box',
  },
  ch5_cattle_ranch: {
    headline: 'Establish a Cattle Ranch on open pasture!',
    message:
      'Choose a flat, clear green pasture hex beside a connected siding and construct a Cattle Ranch.',
    pointer: '👇 Build Cattle Ranch',
  },
  ch5_cattle_train: {
    headline: 'Haul Livestock in slatted Cattle Cars!',
    message:
      'Dispatch a train with Cattle Cars from your Ranch Station to Town — fresh beef boosts both coin and city growth!',
    pointer: '👇 Dispatch Cattle Train',
  },
  ch5_unveil_1855: {
    headline: 'Hold the 1855 Trunk Lines Unveiling!',
    message:
      'Unlock the 4-4-0 American locomotive, Rock Drills for mountain tunnels, and Alpine Ski Tourism!',
    pointer: '👇 1855 Unveiling',
  },
  ch6_ramp: {
    headline: 'Grade a Mountain Ramp into the foothills!',
    message:
      'Select Lay Track (2) and drag from valley Elevation 1 onto Elevation 2 foothills to automatically engineer a climbing Ramp.',
    pointer: '👇 Build Mountain Ramp',
  },
  ch6_tunnel: {
    headline: 'Bore a Tunnel through the alpine ridge!',
    message:
      'Drag track across an Elevation 3 mountain peak (or switch Steep/Gentle ramp) to bore a stone Tunnel!',
    pointer: '👇 Bore Tunnel',
  },
  ch6_ski_express: {
    headline: 'Open the Frostpeak Ski Slopes Express!',
    message:
      'Build a station beside Frostpeak Ski Slopes and run Passenger Coaches up the mountain for huge round-trip resort fares!',
    pointer: '👇 Connect Ski Slopes',
  },
  ch6_unveil_1880: {
    headline: 'Hold the 1880 Bessemer Steel Unveiling!',
    message:
      'Unlock heavy 2-8-0 Consolidation freight haulers and high-speed Bessemer Steel Rails (+35% track speed)!',
    pointer: '👇 1880 Unveiling',
  },
  ch7_steel_rails: {
    headline: 'Relaying the Trunkline in Bessemer Steel!',
    message:
      'Choose Steel Rail (3) on the bottom dock and upgrade at least 5 busy mainline tiles for +35% maximum speed.',
    pointer: '👇 Lay Steel Rails',
  },
  ch7_metropolis: {
    headline: 'Raise Millbrook to a Level 4 Metropolis!',
    message:
      'Supply Freight, Livestock, Plates, Parts & Passengers to crown Millbrook as a Level 4 Railway Metropolis (watching its grand terminal grow!).',
    pointer: '👇 Grow Metropolis',
  },
  ch7_unveil_1901: {
    headline: 'Crown the Golden Age: 1901 Pacific Express!',
    message:
      'Hold the final 1901 Grand Unveiling and build a majestic 4-6-2 Pacific Express!',
    pointer: '👇 1901 Pacific Express',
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

  // Priority 5.8: Chapter 1 Emergency Charter Grant if player ran short before starting Line #1
  const ch = guideSnapshot.activeChapter;
  const activeStep = ch.steps.find((s) => !s.done) ?? ch.steps[ch.steps.length - 1];
  if (!guideSnapshot.chapters[0].completed && !hasRunningLine && activeStep?.requiredCost) {
    const affordStep = canAffordCost(state, activeStep.requiredCost);
    if (!affordStep.ok) {
      return {
        id: `ch1_rescue:${activeStep.id}`,
        mood: 'urgent',
        badge: 'Ch 1 Charter Rescue',
        headline: `Short on supplies for "${activeStep.label}"!`,
        message: `${affordStep.reason ?? 'Supplies ran low before your first Coal line began running.'} Claim a Millbrook Emergency Charter Grant to finish Chapter 1 cleanly.`,
        actionLabel: 'Claim Charter Supplies',
        actionKind: 'grant_ch1_rescue',
        focusHexKey: activeStep.focusHexKey,
        rescueCost: activeStep.requiredCost,
        guideSnapshot,
        mapPointerLabel: '👇 Claim Charter Grant',
        isAlert: true,
      };
    }
  }

  // Priority 6: Chief Conductor runs the active Guide chapter & step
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
