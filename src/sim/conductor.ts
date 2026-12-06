import { diagnoseWorkshopProduction, getAdjacentBuildings, getHubStopBuilding, getSurplusStockSalePreview } from './economy';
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
      'Keep Coal, Iron, and Timber rolling into Millbrook Station until 60 cargo unites raise it to Level 2.',
    pointer: '👇 Deliver to Millbrook',
  },
  ch3_found_smelter: {
    headline: 'Fire the Ingot Smelter!',
    message:
      'Build an Ingot Smelter beside Millbrook or its stations to turn 2 Iron + 1 Coal into Steel Ingots.',
    pointer: '👇 Build / Check Smelter',
  },
  ch3_rolling_mill: {
    headline: 'Roll Steel Plates at the Mill!',
    message:
      'Build a Steel Rolling Mill nearby (or beside a hub station) to press Steel Ingots + Coal into Steel Plates.',
    pointer: '👇 Build / Check Rolling Mill',
  },
  ch3_machine_works: {
    headline: 'Open the Machine Works!',
    message:
      'Construct a Machine Works beside your Millbrook industrial hub to craft Plates & Timber into Machined Parts.',
    pointer: '👇 Build / Check Works',
  },
  ch3_second_train: {
    headline: 'Double your iron horse fleet!',
    message:
      'With Steel Plates and Machined Parts stocked, open the Fleet Workshop and commission your 2nd locomotive.',
    pointer: '👇 Build 2nd Train',
  },
  ch3_third_train: {
    headline: 'Complete the 3-Train Charter!',
    message:
      'Commission a 3rd trainset (try the brisk 1829 Rocket!) so Coal, Iron, and Timber flow continuously without queues.',
    pointer: '👇 Build 3rd Train',
  },
  ch4_village_rail: {
    headline: 'Link our neighboring villages!',
    message:
      'Lay rails out toward the next emerging town and greet its square with a proper Train Station.',
    pointer: '👇 Connect Village',
  },
  ch4_village_facility: {
    headline: 'Establish a Village Yard!',
    message:
      'Place a Station and a nearby Storage Yard beside the village so trade freight can be buffered and distributed.',
    pointer: '👇 Village Station & Yard',
  },
  ch4_village_supply: {
    headline: 'Send goods to the Village!',
    message:
      'Add this village station to an active Freight Line and deliver at least 15 cargo to spur its growth.',
    pointer: '👇 Supply Village',
  },
  ch5_town_lv3: {
    headline: 'Raise a Lv 3 Steel City!',
    message:
      'Keep smelting Steel Ingots and delivering town freight until your leading hub reaches 160 delivered cargo.',
    pointer: '👇 Grow Steel City',
  },
  ch5_steel_heavy: {
    headline: 'Lay heavy Steel Rails or a 2-8-0 Freight!',
    message:
      'Use the Steel Rail upgrade tool along busy grades, or build a mighty 2-8-0 Heavy Freight locomotive.',
    pointer: '👇 Heavy Steam & Steel',
  },
  ch5_tower: {
    headline: 'Erect wayside Coaling or Water Towers!',
    message:
      'Build a Coaling or Water Tower directly astride a track tile on long hauls so engines refill on the fly.',
    pointer: '👇 Service Tower',
  },
  ch6_town_lv4: {
    headline: 'Crown a Lv 4 Railway Metropolis!',
    message:
      'Keep Steel Plates, Machined Parts, and regional cargo flowing until a city reaches 340 deliveries.',
    pointer: '👇 Build Metropolis',
  },
  ch6_pacific: {
    headline: 'Commission the 4-6-2 Pacific Express!',
    message:
      'Open the Fleet Workshop and construct your flagship 4-6-2 Pacific Express locomotive.',
    pointer: '👇 Build Pacific Express',
  },
  ch6_upgrade_bld: {
    headline: 'Modernize a Railway Facility!',
    message:
      'Inspect a busy Mine, Workshop, or Station and upgrade it to Level 2 to boost output and capacity.',
    pointer: '👇 Upgrade Facility',
  },
  ch6_upgrade_train: {
    headline: 'Refit a Locomotive in the Workshop!',
    message:
      'Select any active locomotive to upgrade its Boiler pressure or Tender capacity at the Train Workshop.',
    pointer: '👇 Refit Locomotive',
  },
  ch6_three_towns: {
    headline: 'Unite three Towns by rail!',
    message:
      'Ensure at least three Towns across the valley are receiving regular train deliveries on active lines.',
    pointer: '👇 Connect 3rd Town',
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

  // Priority 4: Stalled industrial workshop (missing inputs / disconnected)
  for (const bld of buildings) {
    if (bld.type !== 'smelter' && bld.type !== 'rolling_mill' && bld.type !== 'machine_works') continue;
    const diag = diagnoseWorkshopProduction(state, bld);
    if (diag.status === 'missing_inputs' || diag.status === 'disconnected') {
      return {
        id: `workshop:${bld.id}:${diag.status}:${diag.summary}`,
        mood: 'tip',
        badge: diag.status === 'disconnected' ? 'Workshop Off-Grid' : 'Workshop Needs Stock',
        headline: `${bld.name} sits idle (${diag.summary})`,
        message:
          diag.status === 'disconnected'
            ? `${bld.name} is outside your Railworks supply pool and lacks an adjacent Train Station. Build a station beside it or supply it directly.`
            : `${bld.name} needs ${diag.missing
                .map((m) => `${m.need - Math.floor(m.have)} more ${m.cargo}`)
                .join(' & ')}. Deliver inputs by rail — or open it to purchase supplies directly for Cash.`,
        actionLabel: `Check ${bld.name}`,
        actionKind: 'focus',
        focusHexKey: bld.hexKey,
        guideSnapshot,
        mapPointerLabel: `👇 Check ${bld.type === 'smelter' ? 'Smelter' : bld.type === 'rolling_mill' ? 'Rolling Mill' : 'Machine Works'}`,
        isAlert: true,
      };
    }
  }

  // Priority 5: Idle train waiting without orders when a line exists
  const readyLine = lines.find((l) => l.stops.length >= 2 && diagnoseLineConnectivity(state, l).ok);
  const idleTrain = trains.find((t) => !t.lineId);
  if (idleTrain && readyLine) {
    return {
      id: `idle_train:${idleTrain.id}:${readyLine.id}`,
      mood: 'tip',
      badge: 'Steam Up · Idle Engine',
      headline: `${idleTrain.name} is waiting in the yard!`,
      message: `She has steam in the boiler and no timetable! Open Lines and assign ${idleTrain.name} to "${readyLine.name}" (or a new route).`,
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

  // Priority 5.5: Active railway short on Iron or Ingots -> point directly to the bottleneck & Market
  const hasRunningLine = lines.some((l) => l.stops.length >= 2 && trains.some((t) => t.lineId === l.id));
  if (hasRunningLine) {
    const stock = getNetworkStock(state);
    const surplus = getSurplusStockSalePreview(state, 15);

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
        badge: 'Iron Ore Waiting!',
        headline: `${unservedFullIronMine.name} has ${Math.floor(unservedFullIronMine.storage.iron)} Ore waiting!`,
        message: 'Your Iron Mine has no active train line hauling ore back to Millbrook. Connect a station & assign a train!',
        actionLabel: 'Inspect Iron Mine',
        actionKind: 'focus',
        focusHexKey: unservedFullIronMine.hexKey,
        guideSnapshot,
        mapPointerLabel: '👇 Unhauled Iron Ore',
        isAlert: true,
      };
    }

    if (stock.iron < 10) {
      const shouldCashOut = surplus.revenue > 0 && state.cash < 180;
      return {
        id: `low_iron:${Math.floor(stock.iron)}:${shouldCashOut ? 1 : 0}`,
        mood: 'tip',
        badge: 'Iron Shortage!',
        headline: `Only ${Math.floor(stock.iron)} Iron in storage — let's stock up!`,
        message: shouldCashOut
          ? `Millbrook only trickles up to 6 Iron on its own. Sell surplus stock (+$${surplus.revenue}) and buy Iron at the Exchange, or dedicate a Hopper train to Iron Mine!`
          : `Millbrook's emergency trickle caps at 6 Iron. Buy Iron directly at the Supply Market ($12/u) or check your Iron Mine train.`,
        actionLabel: shouldCashOut ? `Sell Surplus (+$${surplus.revenue}) & Buy Iron` : 'Buy Iron in Market (B)',
        actionKind: shouldCashOut ? 'sell_surplus_and_market' : 'open_market',
        focusHexKey: ironMines[0]?.hexKey ?? state.buildings[state.railworksId]?.hexKey,
        guideSnapshot,
        mapPointerLabel: '👇 Low Iron Supply',
        isAlert: true,
      };
    }

    const smelter = buildings.find((b) => b.type === 'smelter');
    if (smelter && stock.ingots < 4) {
      const shouldCashOut = surplus.revenue > 0 && state.cash < 150;
      return {
        id: `low_ingots:${Math.floor(stock.ingots)}:${shouldCashOut ? 1 : 0}`,
        mood: 'tip',
        badge: 'Low Steel Ingots!',
        headline: `Only ${Math.floor(stock.ingots)} Steel Ingots in stock`,
        message: `Buy Steel Ingots directly in the Market for instant building, or keep Iron & Coal flowing into ${smelter.name}.`,
        actionLabel: shouldCashOut ? `Sell Surplus (+$${surplus.revenue}) & Buy Ingots` : 'Buy Ingots in Market (B)',
        actionKind: shouldCashOut ? 'sell_surplus_and_market' : 'open_market',
        focusHexKey: smelter.hexKey,
        guideSnapshot,
        mapPointerLabel: '👇 Low Steel Ingots',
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
      badge: 'Chief Conductor · All Chapters Complete!',
      headline: 'The Valley Railway stands in full glory!',
      message:
        'Splendid work, Guv’nor! All six Railway Charter chapters are complete. Expand your fleet, polish express locos, and link every town.',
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
