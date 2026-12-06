import { getCargoCashValue, getStationCargoProfile } from './economy';
import { hexDistance, parseHexKey, sampleRailBezier } from './hex';
import { findTrainPath } from './trains';
import { CargoType, GameState, LOCO_SPECS, LocoType, WAGON_SPECS, WagonType } from './types';

export interface ConsistConfig {
  locoType: LocoType;
  wagons: WagonType[];
  boilerLevel?: 1 | 2 | 3;
  tenderLevel?: 1 | 2;
  brakeLevel?: 1 | 2;
  condition?: number;
  polished?: boolean;
}

export interface RouteMetrics {
  lineId: string | null;
  lineName: string;
  isBenchmark: boolean;
  stopCount: number;
  routeLength: number;
  weightedAvgSlope: number;
  maxSlope: number;
  steelRatio: number;
  deliverableCargos: Array<{ cargo: CargoType; destElev: number }>;
  totalDeliverableRatioByWagon?: never;
}

export interface ConsistPerformance {
  emptyMass: number;
  loadedMass: number;
  tractivePower: number;
  powerToWeight: number;
  loadRating: 'optimal' | 'heavy' | 'overloaded';
  flatSpeed: number;
  gradeSpeed: number;
  maxGradeSlope: number;
  maxGradePct: number;
  totalCapacity: number;
  cargoCaps: {
    bulk: number;
    timberSteel: number;
    parts: number;
    water: number;
    passengers: number;
  };
  coalBurnPerMin: number;
  waterBurnPerMin: number;
  rangeMin: number;
  routeLength: number;
  roundTripSec: number;
  tripRevenue: number;
  incomePerMin: number;
  lineMatchOk: boolean;
  warnings: string[];
}

export interface ConsistComparison {
  a: ConsistPerformance;
  b: ConsistPerformance;
  incomePerMinDelta: number;
  incomePerMinPct: number;
  gradeSpeedDelta: number;
  flatSpeedDelta: number;
  capacityDelta: number;
  roundTripDelta: number;
  rangeDelta: number;
  verdict: string;
}

export function computeRouteMetrics(state: GameState, lineId?: string | null): RouteMetrics {
  const line = lineId ? state.lines[lineId] : undefined;
  if (!line || line.stops.length < 2) {
    return {
      lineId: line?.id ?? null,
      lineName: line?.name ?? 'Standard Valley Loop (Benchmark)',
      isBenchmark: true,
      stopCount: 2,
      routeLength: 14,
      weightedAvgSlope: 0.06,
      maxSlope: 0.22,
      steelRatio: 0,
      deliverableCargos: [
        { cargo: 'coal', destElev: 1 },
        { cargo: 'iron', destElev: 1 },
        { cargo: 'timber', destElev: 1 },
        { cargo: 'water', destElev: 2 },
        { cargo: 'passengers', destElev: 1 },
      ],
    };
  }

  let totalLength = 0;
  let slopeAccum = 0;
  let maxSlope = 0;
  let steelLength = 0;

  for (let i = 0; i < line.stops.length; i++) {
    const fromStop = line.stops[i];
    const toStop = line.stops[(i + 1) % line.stops.length];
    const fromTile = state.tiles[fromStop.hexKey];
    const toTile = state.tiles[toStop.hexKey];
    if (!fromTile || !toTile) continue;

    const r0 = fromTile.rails[0];
    const path = r0
      ? findTrainPath(state, fromStop.hexKey, r0.portB, r0.elevB, toStop.hexKey)
      : null;

    if (path && path.length > 0) {
      for (const step of path) {
        const st = state.tiles[step.hexKey];
        if (!st) continue;
        const sample = sampleRailBezier(st.q, st.r, step.inPort, step.outPort, step.elevIn, step.elevOut, 0.5);
        const absSlope = Math.abs(sample.slope);
        totalLength += step.length;
        slopeAccum += Math.max(0, sample.slope) * step.length;
        if (absSlope > maxSlope) maxSlope = absSlope;
        const rail = st.rails.find(
          (r) =>
            (r.portA === step.inPort && r.portB === step.outPort) ||
            (r.portB === step.inPort && r.portA === step.outPort)
        );
        if (rail?.tier === 'steel') {
          steelLength += step.length;
        }
      }
    } else {
      const a = parseHexKey(fromStop.hexKey);
      const b = parseHexKey(toStop.hexKey);
      const approxLen = Math.max(1.73, hexDistance(a.q, a.r, b.q, b.r) * 1.73);
      totalLength += approxLen;
      const dElev = Math.abs(toTile.elevation - fromTile.elevation);
      const approxSlope = dElev > 0 ? Math.min(0.45, (dElev * 0.28) / approxLen) : 0.04;
      slopeAccum += approxSlope * approxLen;
      if (approxSlope > maxSlope) maxSlope = approxSlope;
    }
  }

  if (totalLength < 2) totalLength = 2;

  // Match supply -> consumer flows across the line's stops
  const supplyCargos = new Set<CargoType>();
  const deliverableMap = new Map<CargoType, number>();

  for (const st of line.stops) {
    const prof = getStationCargoProfile(state, st.hexKey);
    if (st.action === 'load' || st.action === 'both') {
      const candidates = st.cargoFilter === 'any' ? prof.outputs : [st.cargoFilter];
      for (const c of candidates) supplyCargos.add(c);
    }
  }

  for (const st of line.stops) {
    const prof = getStationCargoProfile(state, st.hexKey);
    const tile = state.tiles[st.hexKey];
    const elev = tile?.elevation ?? 1;
    if (st.action === 'unload' || st.action === 'both') {
      const candidates = st.cargoFilter === 'any' ? prof.inputs : [st.cargoFilter];
      for (const c of candidates) {
        if (supplyCargos.has(c) || line.stops.length >= 2) {
          const prevElev = deliverableMap.get(c) ?? 0;
          if (elev > prevElev) deliverableMap.set(c, elev);
        }
      }
    }
  }

  const deliverableCargos: Array<{ cargo: CargoType; destElev: number }> = [];
  for (const [cargo, destElev] of deliverableMap.entries()) {
    if (supplyCargos.size === 0 || supplyCargos.has(cargo)) {
      deliverableCargos.push({ cargo, destElev });
    }
  }

  return {
    lineId: line.id,
    lineName: line.name,
    isBenchmark: false,
    stopCount: line.stops.length,
    routeLength: totalLength,
    weightedAvgSlope: slopeAccum / totalLength,
    maxSlope: Math.max(0.05, maxSlope),
    steelRatio: steelLength / totalLength,
    deliverableCargos,
  };
}

function calcInstantSpeed(
  maxSpeed: number,
  railSpeedMult: number,
  tractivePower: number,
  mass: number,
  slope: number,
  condMult: number,
  polishMult: number
): number {
  const upSlope = Math.max(0, slope);
  const gradeLoad = (mass * upSlope * 2.4) / tractivePower;
  const overloadPenalty = Math.max(0, mass - tractivePower) * 0.012;
  return ((maxSpeed * railSpeedMult) / (1 + gradeLoad + overloadPenalty)) * condMult * polishMult;
}

export function evaluateConsistPerformance(
  state: GameState,
  consist: ConsistConfig,
  lineId?: string | null
): ConsistPerformance {
  const spec = LOCO_SPECS[consist.locoType];
  const boilerLv = consist.boilerLevel ?? 1;
  const tenderLv = consist.tenderLevel ?? 1;
  const brakeLv = consist.brakeLevel ?? 1;
  const condition = consist.condition ?? 100;
  const polished = consist.polished ?? false;

  const boilerPowerMult = boilerLv === 3 ? 1.5 : boilerLv === 2 ? 1.25 : 1.0;
  const boilerSpeedMult = boilerLv === 3 ? 1.38 : boilerLv === 2 ? 1.22 : 1.0;
  const tractivePower = spec.tractivePower * boilerPowerMult;
  const maxSpeed = spec.baseMaxSpeed * boilerSpeedMult;
  const condMult = 0.78 + 0.22 * (condition / 100);
  const polishMult = polished ? 1.06 : 1.0;

  let emptyMass = spec.mass;
  let totalCapacity = 0;
  const cargoCaps = { bulk: 0, timberSteel: 0, parts: 0, water: 0, passengers: 0 };

  for (const wt of consist.wagons) {
    const ws = WAGON_SPECS[wt];
    emptyMass += ws.emptyMass;
    totalCapacity += ws.capacity;
    if (wt === 'hopper') cargoCaps.bulk += ws.capacity;
    else if (wt === 'flatbed') cargoCaps.timberSteel += ws.capacity;
    else if (wt === 'boxcar') cargoCaps.parts += ws.capacity;
    else if (wt === 'tanker') cargoCaps.water += ws.capacity;
    else if (wt === 'coach') cargoCaps.passengers += ws.capacity;
  }

  const loadedMass = emptyMass + totalCapacity * 0.55;
  const powerToWeight = tractivePower / Math.max(1, loadedMass);
  const loadRating: ConsistPerformance['loadRating'] =
    loadedMass > tractivePower * 1.12
      ? 'overloaded'
      : loadedMass > tractivePower * 0.85
        ? 'heavy'
        : 'optimal';

  const metrics = computeRouteMetrics(state, lineId);
  const railSpeedMult = 1 + metrics.steelRatio * 0.35;

  const flatSpeed = calcInstantSpeed(maxSpeed, railSpeedMult, tractivePower, loadedMass, 0, condMult, polishMult);
  const gradeSpeed = calcInstantSpeed(
    maxSpeed,
    railSpeedMult,
    tractivePower,
    loadedMass,
    metrics.maxSlope,
    condMult,
    polishMult
  );

  // Average loop speed blends empty return & loaded haul over avg slope
  const loadedAvgSpeed = calcInstantSpeed(
    maxSpeed,
    railSpeedMult,
    tractivePower,
    loadedMass,
    metrics.weightedAvgSlope,
    condMult,
    polishMult
  );
  const emptyAvgSpeed = calcInstantSpeed(
    maxSpeed,
    railSpeedMult,
    tractivePower,
    emptyMass,
    metrics.weightedAvgSlope,
    condMult,
    polishMult
  );
  const blendedSpeed = Math.max(0.15, (loadedAvgSpeed + emptyAvgSpeed) * 0.5);

  const dwellPerStop = brakeLv >= 2 ? 0.85 : 1.4;
  const turnaroundSec = metrics.stopCount >= 2 ? 2.2 : 0;
  const roundTripSec = metrics.routeLength / blendedSpeed + metrics.stopCount * dwellPerStop + turnaroundSec;

  // Estimate fuel consumption & autonomy using tickTrains effort formula
  const avgMass = (loadedMass + emptyMass) * 0.5;
  const effort = Math.min(1.6, Math.max(0.2, 0.28 + metrics.weightedAvgSlope * 2.0 + (avgMass / tractivePower) * 0.35));
  const coalBurnPerMin = spec.coalBurnRate * effort * 60;
  const waterBurnPerMin = spec.waterBurnRate * effort * 60;
  const maxCoal = tenderLv >= 2 ? Math.round(spec.baseCoal * 1.5) : spec.baseCoal;
  const maxWater = tenderLv >= 2 ? Math.round(spec.baseWater * 1.5) : spec.baseWater;
  const coalMin = coalBurnPerMin > 0 ? maxCoal / coalBurnPerMin : 99;
  const waterMin = waterBurnPerMin > 0 ? maxWater / waterBurnPerMin : 99;
  const rangeMin = Math.min(coalMin, waterMin);

  // Compute expected cargo cash revenue per round trip matching wagons to line cargo
  let tripRevenue = 0;
  let matchedWagons = 0;
  const warnings: string[] = [];

  if (consist.wagons.length === 0) {
    warnings.push('No wagons coupled — couple Hoppers, Flatbeds, Coaches, or Tankers to haul freight & passengers.');
  }

  const expressSpeedBonus = 1 + Math.max(0, maxSpeed - 1.2) * 0.65;
  for (const wt of consist.wagons) {
    const ws = WAGON_SPECS[wt];
    let bestUnitVal = 0;
    for (const allowedCargo of ws.allowedCargo) {
      const match = metrics.deliverableCargos.find((dc) => dc.cargo === allowedCargo);
      if (match) {
        let val = getCargoCashValue(allowedCargo, match.destElev);
        if (allowedCargo === 'passengers') val *= expressSpeedBonus;
        if (val > bestUnitVal) bestUnitVal = val;
      }
    }
    if (bestUnitVal > 0) {
      matchedWagons++;
      tripRevenue += ws.capacity * bestUnitVal;
    }
  }

  const lineMatchOk = consist.wagons.length > 0 && (metrics.isBenchmark || matchedWagons > 0);
  if (consist.wagons.length > 0 && !metrics.isBenchmark && matchedWagons === 0) {
    warnings.push(`Coupled wagons cannot haul any cargo produced/delivered on ${metrics.lineName}.`);
  }
  if (loadRating === 'overloaded') {
    warnings.push(`Train weight (${Math.round(loadedMass)}t) exceeds tractive rating (${Math.round(tractivePower)}): heavy speed penalty on grades.`);
  }
  if (rangeMin * 60 < roundTripSec * 1.1 && consist.wagons.length > 0) {
    warnings.push(`Short fuel range (${rangeMin.toFixed(1)} min) for this route — add Coaling/Water Towers or upgrade Tender.`);
  }

  const incomePerMin = roundTripSec > 0 ? (tripRevenue / roundTripSec) * 60 : 0;

  return {
    emptyMass,
    loadedMass,
    tractivePower,
    powerToWeight,
    loadRating,
    flatSpeed,
    gradeSpeed,
    maxGradeSlope: metrics.maxSlope,
    maxGradePct: Math.round(metrics.maxSlope * 100),
    totalCapacity,
    cargoCaps,
    coalBurnPerMin,
    waterBurnPerMin,
    rangeMin,
    routeLength: metrics.routeLength,
    roundTripSec,
    tripRevenue,
    incomePerMin,
    lineMatchOk,
    warnings,
  };
}

export function compareConsists(
  state: GameState,
  baseline: ConsistConfig,
  candidate: ConsistConfig,
  lineId?: string | null
): ConsistComparison {
  const a = evaluateConsistPerformance(state, baseline, lineId);
  const b = evaluateConsistPerformance(state, candidate, lineId);

  const incomePerMinDelta = b.incomePerMin - a.incomePerMin;
  const incomePerMinPct =
    a.incomePerMin > 0.1
      ? Math.round((incomePerMinDelta / a.incomePerMin) * 100)
      : b.incomePerMin > 0.1
        ? 100
        : 0;
  const gradeSpeedDelta = b.gradeSpeed - a.gradeSpeed;
  const flatSpeedDelta = b.flatSpeed - a.flatSpeed;
  const capacityDelta = b.totalCapacity - a.totalCapacity;
  const roundTripDelta = b.roundTripSec - a.roundTripSec;
  const rangeDelta = b.rangeMin - a.rangeMin;

  let verdict: string;
  if (!b.lineMatchOk && b.totalCapacity > 0) {
    verdict = 'Candidate wagons do not match this line’s cargo — switch wagon types to earn freight revenue.';
  } else if (incomePerMinDelta >= 15 && gradeSpeedDelta >= 0) {
    verdict = `Strong upgrade: +$${Math.round(incomePerMinDelta)}/min (${incomePerMinPct >= 0 ? '+' : ''}${incomePerMinPct}%) with faster hill climbing (+${gradeSpeedDelta.toFixed(2)} u/s).`;
  } else if (incomePerMinDelta >= 10) {
    verdict = `Higher throughput: +$${Math.round(incomePerMinDelta)}/min (${incomePerMinPct >= 0 ? '+' : ''}${incomePerMinPct}%)${b.loadRating === 'overloaded' ? ', though locomotive is strained on steep grades.' : '.'}`;
  } else if (incomePerMinDelta <= -10) {
    verdict = `Slower return (${Math.round(incomePerMinDelta)}/min): lighter capacity or overloaded grade penalty reduces net $/min.`;
  } else if (Math.abs(gradeSpeedDelta) >= 0.15) {
    verdict =
      gradeSpeedDelta > 0
        ? `Similar $/min, but climbs grades +${gradeSpeedDelta.toFixed(2)} u/s faster with better tractive margin.`
        : `Similar $/min, though climbs grades ${Math.abs(gradeSpeedDelta).toFixed(2)} u/s slower under load.`;
  } else {
    verdict = 'Comparable overall throughput — choose based on cargo mix and fuel autonomy.';
  }

  return {
    a,
    b,
    incomePerMinDelta,
    incomePerMinPct,
    gradeSpeedDelta,
    flatSpeedDelta,
    capacityDelta,
    roundTripDelta,
    rangeDelta,
    verdict,
  };
}
