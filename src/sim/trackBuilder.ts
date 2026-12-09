import {
  canonicalPorts,
  hexDistance,
  hexNeighbors,
  isStraightRailPair,
  isValidRailPair,
  oppositePort,
  parseHexKey,
} from './hex';
import { findTrainPath } from './trains';
import {
  BUILDING_SPECS,
  Building,
  CargoType,
  GameState,
  HexTile,
  RAIL_COSTS,
  RailConnection,
  RailKind,
  ResourceCost,
  STEEL_UPGRADE_COST,
} from './types';

export interface PlannedRailSegment {
  hexKey: string;
  portA: number;
  portB: number;
  elevA: number;
  elevB: number;
  kind: RailKind;
  alreadyExists: boolean;
}

export interface TrackPlanResult {
  valid: boolean;
  reason?: string;
  segmentsToAdd: PlannedRailSegment[];
  segmentsToRemove?: Array<{ hexKey: string; rail: RailConnection }>;
  totalCost: ResourceCost;
  maxGradePercent: number;
  counts: Record<RailKind, number>;
  endEntryPort?: number;
  endEntryElev?: number;
}

const VALID_ELEVS = [1, 1.5, 2, 2.5, 3] as const;

function isHalfElev(e: number): boolean {
  return Math.abs(e - Math.round(e)) > 0.1;
}

function getMaxStationTracks(bld: Building): number {
  return bld.type === 'train_stop' ? Math.min(4, Math.max(2, bld.level + 1)) : 1;
}

function canSupportTrackOnTile(state: GameState, tile: HexTile, portIn: number, portOut: number): boolean {
  if (!tile.buildingId) return true;
  const bld = state.buildings[tile.buildingId];
  if (!bld) return true;
  const spec = BUILDING_SPECS[bld.type];
  if (!spec.trackMounted) return false;
  const [ca, cb] = canonicalPorts(portIn, portOut);
  if (bld.type === 'train_stop') {
    if (tile.rails.some((r) => r.portA === ca && r.portB === cb)) return true;
    return isValidRailPair(ca, cb) && tile.rails.length < getMaxStationTracks(bld);
  }
  if (tile.rails.length > 0) {
    return tile.rails.some((r) => r.portA === ca && r.portB === cb);
  }
  if (bld.trackAxis === undefined) return false;
  return ca === bld.trackAxis && cb === bld.trackAxis + 3;
}

function getBuildingAllowedPorts(tile: HexTile, bld: Building): Set<number> {
  const ports = new Set<number>();
  if (bld.type === 'train_stop') {
    if (tile.rails.length < getMaxStationTracks(bld)) {
      if (tile.rails.length === 0) {
        for (let p = 0; p < 6; p++) ports.add(p);
        return ports;
      }
      for (const r of tile.rails) {
        ports.add(r.portA);
        ports.add(r.portB);
        for (let p = 0; p < 6; p++) {
          if (isValidRailPair(p, r.portA) || isValidRailPair(p, r.portB)) {
            ports.add(p);
          }
        }
      }
      return ports;
    }
  }
  if (tile.rails.length > 0) {
    for (const r of tile.rails) {
      ports.add(r.portA);
      ports.add(r.portB);
    }
    return ports;
  }
  if (bld.trackAxis !== undefined) {
    ports.add(bld.trackAxis);
    ports.add(bld.trackAxis + 3);
  }
  return ports;
}

function classifySegment(
  tile: HexTile,
  portIn: number,
  portOut: number,
  elevIn: number,
  elevOut: number
): RailKind | null {
  if (!isValidRailPair(portIn, portOut)) return null;

  const straight = isStraightRailPair(portIn, portOut);
  const diff = Math.abs(elevIn - elevOut);

  // Ramps & sloped trestle bridges (must be straight)
  if (diff > 0.01) {
    if (!straight) return null;
    if (Math.abs(diff - 0.5) > 0.01 && Math.abs(diff - 1.0) > 0.01) return null;
    const minE = Math.min(elevIn, elevOut);
    const maxE = Math.max(elevIn, elevOut);
    // Earth/stone ramps always sit ABOVE land terrain (tile.elevation .. tile.elevation + 1)
    if (tile.elevation >= 1 && minE >= tile.elevation - 0.01 && maxE <= tile.elevation + 1.01) {
      return 'ramp';
    }
    // Sloped trestle bridge above water or lower terrain connecting different elevations cleanly
    if (minE >= 1 - 0.01 && minE > tile.elevation + 0.01 && maxE - tile.elevation <= 2.01) {
      return 'bridge';
    }
    return null;
  }

  // Flat level at tile.elevation (cannot be half-elevation flat)
  if (Math.abs(elevIn - tile.elevation) < 0.01 && tile.elevation >= 1) {
    return 'flat';
  }

  // Bridge above lower terrain / water (integer elev only, max 2 levels above terrain)
  if (!isHalfElev(elevIn) && elevIn > tile.elevation && elevIn - tile.elevation <= 2) {
    return 'bridge';
  }

  // Tunnel under higher terrain (straight only, integer elev only, max 2 levels below hill)
  if (!isHalfElev(elevIn) && straight && elevIn < tile.elevation && tile.elevation - elevIn <= 2 && elevIn >= 1) {
    return 'tunnel';
  }

  return null;
}

function segmentExists(tile: HexTile, portA: number, portB: number, elevA: number, elevB: number): boolean {
  return tile.rails.some((r) => {
    if (r.portA === portA && r.portB === portB) {
      return Math.abs(r.elevA - elevA) < 0.01 && Math.abs(r.elevB - elevB) < 0.01;
    }
    return false;
  });
}

function getBoundaryPortElevations(tile: HexTile, port: number): number[] {
  const out = new Set<number>();
  if (tile.elevation >= 1) out.add(tile.elevation);
  for (const r of tile.rails) {
    if (r.portA === port) out.add(r.elevA);
    if (r.portB === port) out.add(r.elevB);
  }
  if (tile.elevation === 0) {
    out.add(1);
    out.add(2);
  }
  return Array.from(out);
}

interface AStarNode {
  hexKey: string;
  entryPort: number; // -1 for start hex
  entryElev: number;
  g: number;
  f: number;
  parent: AStarNode | null;
  seg: PlannedRailSegment | null;
  rem?: { hexKey: string; rail: RailConnection } | null;
}

interface PlanTrackOptions {
  omitEndStub?: boolean;
  forcedStartEntry?: { port: number; elev: number };
  forbiddenHexes?: Set<string>;
  avoidStubIntoHexKey?: string;
}

function chooseSafeEndOutPort(
  state: GameState,
  endTile: HexTile,
  endInPort: number,
  entryElev: number,
  avoidHexKey?: string
): number {
  const nbs = hexNeighbors(endTile.q, endTile.r);
  for (const nb of nbs) {
    if (!isValidRailPair(endInPort, nb.port)) continue;
    const nbTile = state.tiles[nb.key];
    const opp = oppositePort(nb.port);
    const pointsAtEnd = nbTile?.rails.some(
      (nr) =>
        (nr.portA === opp && Math.abs(nr.elevA - entryElev) < 0.01) ||
        (nr.portB === opp && Math.abs(nr.elevB - entryElev) < 0.01)
    );
    if (pointsAtEnd) return nb.port;
  }

  const opp = oppositePort(endInPort);
  const candidates: Array<{ port: number; basePen: number }> = [
    { port: opp, basePen: 0 },
    { port: (opp + 1) % 6, basePen: 2 },
    { port: (opp + 5) % 6, basePen: 2 },
  ];

  let bestPort = opp;
  let bestPenalty = Infinity;
  for (const c of candidates) {
    if (!isValidRailPair(endInPort, c.port)) continue;
    const nbKey = nbs[c.port]?.key;
    const nbTile = nbKey ? state.tiles[nbKey] : undefined;
    let pen = c.basePen;
    if (!nbTile) {
      pen += 100;
    } else {
      if (avoidHexKey && nbTile.key === avoidHexKey) pen += 80;
      const nbBld = nbTile.buildingId ? state.buildings[nbTile.buildingId] : null;
      if (nbBld && !BUILDING_SPECS[nbBld.type].trackMounted) pen += 60;
      if (nbTile.resource !== 'none') pen += 35;
      if (nbTile.elevation === 0) pen += 20;
      if (Math.abs(nbTile.elevation - endTile.elevation) > 1) pen += 25;
    }
    if (pen < bestPenalty) {
      bestPenalty = pen;
      bestPort = c.port;
    }
  }
  return bestPort;
}

export function planTrackPath(
  state: GameState,
  fromKey: string,
  toKey: string,
  preferGentleGrades = true,
  options?: PlanTrackOptions
): TrackPlanResult {
  const emptyCounts: Record<RailKind, number> = { flat: 0, ramp: 0, bridge: 0, tunnel: 0 };
  const emptyPlan = (reason: string): TrackPlanResult => ({
    valid: false,
    reason,
    segmentsToAdd: [],
    totalCost: { cash: 0, iron: 0, timber: 0 },
    maxGradePercent: 0,
    counts: { ...emptyCounts },
  });

  const startTile = state.tiles[fromKey];
  const endTile = state.tiles[toKey];
  if (!startTile || !endTile) return emptyPlan('Out of map bounds');
  if (fromKey === toKey) return emptyPlan('Drag across at least 2 hexes');

  const endBld = endTile.buildingId ? state.buildings[endTile.buildingId] : null;
  if (endBld && !BUILDING_SPECS[endBld.type].trackMounted) {
    return emptyPlan('Cannot build track through this building');
  }
  const startBld = startTile.buildingId ? state.buildings[startTile.buildingId] : null;
  if (startBld && !BUILDING_SPECS[startBld.type].trackMounted) {
    return emptyPlan('Cannot start track inside this building');
  }

  const endCoords = parseHexKey(toKey);
  const startCoords = parseHexKey(fromKey);
  const startDistToEnd = hexDistance(startCoords.q, startCoords.r, endCoords.q, endCoords.r);
  const open: AStarNode[] = [];
  const bestCost = new Map<string, number>();

  const hasAncestorHex = (node: AStarNode | null, key: string): boolean => {
    let p: AStarNode | null = node;
    while (p) {
      if (p.hexKey === key) return true;
      p = p.parent;
    }
    return false;
  };

  // Classify startTile ports: which ports already connect to an adjacent rail vs open tips
  const connectedStartPorts = new Set<number>();
  const openStartPorts = new Set<number>();
  for (const r of startTile.rails) {
    for (const [p, e] of [
      [r.portA, r.elevA],
      [r.portB, r.elevB],
    ] as const) {
      const nb = hexNeighbors(startCoords.q, startCoords.r)[p];
      const nbTile = nb ? state.tiles[nb.key] : undefined;
      const opp = oppositePort(p);
      const linked = Boolean(
        nbTile?.rails.some(
          (nr) =>
            (nr.portA === opp && Math.abs(nr.elevA - e) < 0.01) ||
            (nr.portB === opp && Math.abs(nr.elevB - e) < 0.01)
        )
      );
      if (linked) connectedStartPorts.add(p);
      else openStartPorts.add(p);
    }
  }
  const isTrackTip = connectedStartPorts.size > 0 && openStartPorts.size > 0;

  // Seed possible starting ports out of fromKey
  if (options?.forcedStartEntry) {
    const forced = options.forcedStartEntry;
    const h = startDistToEnd * 14;
    const stateKey = `${fromKey}:${forced.port}:${forced.elev}`;
    bestCost.set(stateKey, 0);
    open.push({
      hexKey: fromKey,
      entryPort: forced.port,
      entryElev: forced.elev,
      g: 0,
      f: h,
      parent: null,
      seg: null,
    });
  } else {
    for (const nb of hexNeighbors(startCoords.q, startCoords.r)) {
    const nbTile = state.tiles[nb.key];
    if (!nbTile) continue;
    if (nb.key !== toKey && options?.forbiddenHexes?.has(nb.key)) continue;
    const nbBld = nbTile.buildingId ? state.buildings[nbTile.buildingId] : null;
    if (nbBld && !BUILDING_SPECS[nbBld.type].trackMounted) continue;
    const outPort = nb.port;
    const inPort = oppositePort(outPort);

    // If startTile has a track-mounted building, must exit along its allowed ports
    if (startBld) {
      const allowed = getBuildingAllowedPorts(startTile, startBld);
      if (!allowed.has(outPort)) continue;
    } else if (startTile.rails.length > 0 && connectedStartPorts.size > 0) {
      const hasPort = startTile.rails.some((r) => r.portA === outPort || r.portB === outPort);
      const canCurveFromConnected = Array.from(connectedStartPorts).some((cp) => isValidRailPair(cp, outPort));
      if (!hasPort && !canCurveFromConnected) continue;
    }

    const nbDistToEnd = hexDistance(nb.q, nb.r, endCoords.q, endCoords.r);
    let initCost = 0;
    if (isTrackTip) {
      if (connectedStartPorts.has(outPort)) {
        initCost = 80; // Strongly discourage backtracking along already-connected track
      } else {
        const smoothFromConnected = Array.from(connectedStartPorts).some((cp) => isValidRailPair(cp, outPort));
        if (!smoothFromConnected) {
          initCost = 45; // Non-smooth angle relative to incoming track
        }
      }
    } else if (connectedStartPorts.has(outPort) && nbDistToEnd >= startDistToEnd) {
      initCost = 75; // Don't backtrack away from destination on existing track
    }
    if (nb.key !== toKey && nbTile.resource !== 'none') {
      initCost += 65; // Avoid routing through intermediate resource deposits
    }

    const startElevs = startTile.elevation >= 1 ? [startTile.elevation] : [1, 2];
    for (const startElev of startElevs) {
      const nbInPort = oppositePort(outPort);
      const h = nbDistToEnd * 14;
      const stateKey = `${nb.key}:${nbInPort}:${startElev}`;
      if ((bestCost.get(stateKey) ?? Infinity) > initCost) {
        bestCost.set(stateKey, initCost);
        open.push({
          hexKey: nb.key,
          entryPort: nbInPort,
          entryElev: startElev,
          g: initCost,
          f: initCost + h,
          parent: null,
          seg: null,
        });
      }

      // Direct uphill ramp starting right on startTile (when startTile has no building and nbTile is 1 level higher)
      if (!startBld && startTile.elevation >= 1 && nbTile.elevation === startTile.elevation + 1) {
        const rampInPort = oppositePort(outPort);
        const connectsExisting =
          startTile.rails.length === 0 ||
          startTile.rails.some((r) => r.portA === rampInPort || r.portB === rampInPort);
        if (connectsExisting && canSupportTrackOnTile(state, startTile, rampInPort, outPort)) {
          const [spA, spB] = canonicalPorts(rampInPort, outPort);
          const eA = spA === rampInPort ? startTile.elevation : nbTile.elevation;
          const eB = spB === outPort ? nbTile.elevation : startTile.elevation;
          const exists = segmentExists(startTile, spA, spB, eA, eB);
          const rampCost =
            initCost + (exists ? 15 : RAIL_COSTS.ramp.cash + RAIL_COSTS.ramp.iron * 4 + RAIL_COSTS.ramp.timber * 3);
          const rKey = `${nb.key}:${nbInPort}:${nbTile.elevation}`;
          if ((bestCost.get(rKey) ?? Infinity) > rampCost) {
            bestCost.set(rKey, rampCost);
            open.push({
              hexKey: nb.key,
              entryPort: nbInPort,
              entryElev: nbTile.elevation,
              g: rampCost,
              f: rampCost + h,
              parent: null,
              seg: {
                hexKey: startTile.key,
                portA: spA,
                portB: spB,
                elevA: eA,
                elevB: eB,
                kind: 'ramp',
                alreadyExists: exists,
              },
            });
          }
        }
      }
    }

    // Re-slope an existing unused dead-end flat bridge/rail stub on startTile (e.g. elev-2 bridge hovering above elev-1 land)
    if (!startBld && startTile.rails.length === 1 && !isTrackHexInUse(state, startTile.key)) {
      const sr = startTile.rails[0];
      const backPort = oppositePort(outPort);
      const backIsA = sr.portA === backPort && sr.portB === outPort;
      const backIsB = sr.portB === backPort && sr.portA === outPort;
      if (backIsA || backIsB) {
        const backElev = backIsA ? sr.elevA : sr.elevB;
        const fwdElev = backIsA ? sr.elevB : sr.elevA;
        if (
          isHexPortLinked(state, startTile, backPort, backElev) &&
          !isHexPortLinked(state, startTile, outPort, fwdElev)
        ) {
          const [spA, spB] = canonicalPorts(backPort, outPort);
          const nbInPort = oppositePort(outPort);
          const h = nbDistToEnd * 14;
          for (const exitE of [backElev - 1, backElev - 0.5, backElev + 0.5, backElev + 1]) {
            if (isHalfElev(exitE) && nbTile.elevation === 0 && exitE < 1.49) continue;
            const kind = classifySegment(startTile, backPort, outPort, backElev, exitE);
            if (!kind) continue;
            const eA = spA === backPort ? backElev : exitE;
            const eB = spB === outPort ? exitE : backElev;
            const rc = RAIL_COSTS[kind];
            const slopeCost =
              initCost + rc.cash + rc.iron * 4 + rc.timber * 3 + (preferGentleGrades && Math.abs(eA - eB) > 0.75 ? 26 : 0);
            const rKey = `${nb.key}:${nbInPort}:${exitE}`;
            if ((bestCost.get(rKey) ?? Infinity) > slopeCost) {
              bestCost.set(rKey, slopeCost);
              open.push({
                hexKey: nb.key,
                entryPort: nbInPort,
                entryElev: exitE,
                g: slopeCost,
                f: slopeCost + h,
                parent: null,
                seg: {
                  hexKey: startTile.key,
                  portA: spA,
                  portB: spB,
                  elevA: eA,
                  elevB: eB,
                  kind,
                  alreadyExists: false,
                },
                rem: { hexKey: startTile.key, rail: { ...sr } },
              });
            }
          }
        }
      }
    }
    void inPort;
    void getBoundaryPortElevations;
  }
  }

  let goalNode: AStarNode | null = null;
  let goalUsesEndRamp = false;
  let iterations = 0;
  const MAX_ITERS = 3500;

  while (open.length > 0 && iterations < MAX_ITERS) {
    iterations++;
    // pop lowest f
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();

    if (cur.hexKey === toKey) {
      // Must land at endTile.elevation if endTile is land and flat, or bridge/tunnel if river
      if (
        (endTile.elevation >= 1 && Math.abs(cur.entryElev - endTile.elevation) < 0.01) ||
        (endTile.elevation === 0 && cur.entryElev >= 1)
      ) {
        // Also respect endBld allowed ports OR smart-merge onto existing rails without hairpin T-bone
        let validArrival = true;
        if (endBld) {
          validArrival = getBuildingAllowedPorts(endTile, endBld).has(cur.entryPort);
        } else if (endTile.rails.length > 0 && !options?.omitEndStub) {
          const matchingRails = endTile.rails.filter(
            (r) => Math.abs(r.elevA - cur.entryElev) < 0.01 || Math.abs(r.elevB - cur.entryElev) < 0.01
          );
          if (matchingRails.length > 0) {
            const hasExactPort = matchingRails.some((r) => r.portA === cur.entryPort || r.portB === cur.entryPort);
            const canPairExisting = matchingRails.some(
              (r) => isValidRailPair(cur.entryPort, r.portA) || isValidRailPair(cur.entryPort, r.portB)
            );
            validArrival = hasExactPort || canPairExisting;
          }
        }
        if (validArrival) {
          goalNode = cur;
          goalUsesEndRamp = false;
          break;
        }
      }
      // Allow downhill 1-hex ramp ending on empty lower endTile (e.g. elev 2 -> elev 1)
      if (
        !endBld &&
        endTile.rails.length === 0 &&
        endTile.elevation >= 1 &&
        Math.abs(cur.entryElev - (endTile.elevation + 1)) < 0.01
      ) {
        const endOutPort = oppositePort(cur.entryPort);
        if (canSupportTrackOnTile(state, endTile, cur.entryPort, endOutPort)) {
          goalNode = cur;
          goalUsesEndRamp = true;
          break;
        }
      }
    }

    const tile = state.tiles[cur.hexKey];
    if (!tile) continue;
    const { q, r } = tile;

    for (const nb of hexNeighbors(q, r)) {
      const nbTile = state.tiles[nb.key];
      if (!nbTile || nb.key === fromKey) continue;
      if (nb.key !== toKey && options?.forbiddenHexes?.has(nb.key)) continue;
      if (hasAncestorHex(cur, nb.key)) continue;
      const nbBld = nbTile.buildingId ? state.buildings[nbTile.buildingId] : null;
      if (nbBld && !BUILDING_SPECS[nbBld.type].trackMounted) continue;
      const outPort = nb.port;
      if (!isValidRailPair(cur.entryPort, outPort)) continue;
      if (!canSupportTrackOnTile(state, tile, cur.entryPort, outPort)) continue;

      const curDistToEnd = hexDistance(q, r, endCoords.q, endCoords.r);
      const nbDistToEnd = hexDistance(nb.q, nb.r, endCoords.q, endCoords.r);

      for (const exitElev of VALID_ELEVS) {
        const kind = classifySegment(tile, cur.entryPort, outPort, cur.entryElev, exitElev);
        if (!kind) continue;

        const [pA, pB] = canonicalPorts(cur.entryPort, outPort);
        const eA = pA === cur.entryPort ? cur.entryElev : exitElev;
        const eB = pB === outPort ? exitElev : cur.entryElev;

        // Keep alreadyExists nearly equal to flat track and penalize riding away from destination
        let stepCost = 0;
        const alreadyExists = segmentExists(tile, pA, pB, eA, eB);
        if (alreadyExists) {
          stepCost = 15 + (nbDistToEnd >= curDistToEnd ? 30 : 0);
        } else {
          const rc = RAIL_COSTS[kind];
          stepCost = rc.cash + rc.iron * 4 + rc.timber * 3;
          if (!isStraightRailPair(cur.entryPort, outPort)) {
            stepCost += 4;
          }
          if (kind === 'ramp') {
            const diff = Math.abs(eA - eB);
            if (preferGentleGrades && diff > 0.75) {
              stepCost += 26;
            }
          }
        }
        if (nb.key !== toKey && nbTile.resource !== 'none') {
          stepCost += 65;
        }

        // Allow half-elevation only when the next tile supports a ramp or high sloped bridge
        if (isHalfElev(exitElev) && nbTile.elevation === 0 && exitElev < 1.49) {
          continue;
        }

        let replaceDeadStub: { hexKey: string; rail: RailConnection } | null = null;
        if (
          !alreadyExists &&
          Math.abs(eA - eB) > 0.01 &&
          tile.rails.length === 1 &&
          !tile.buildingId &&
          !isTrackHexInUse(state, tile.key)
        ) {
          const sr = tile.rails[0];
          if (
            sr.portA === pA &&
            sr.portB === pB &&
            Math.abs(sr.elevA - sr.elevB) < 0.01 &&
            (!isHexPortLinked(state, tile, sr.portA, sr.elevA) || !isHexPortLinked(state, tile, sr.portB, sr.elevB))
          ) {
            replaceDeadStub = { hexKey: tile.key, rail: { ...sr } };
          }
        }

        const nextInPort = oppositePort(outPort);
        const stateKey = `${nb.key}:${nextInPort}:${exitElev}`;
        const ng = cur.g + stepCost;
        const prevBest = bestCost.get(stateKey);
        if (prevBest !== undefined && ng >= prevBest) continue;
        bestCost.set(stateKey, ng);

        const h = hexDistance(nb.q, nb.r, endCoords.q, endCoords.r) * 14;
        open.push({
          hexKey: nb.key,
          entryPort: nextInPort,
          entryElev: exitElev,
          g: ng,
          f: ng + h,
          parent: cur,
          seg: {
            hexKey: tile.key,
            portA: pA,
            portB: pB,
            elevA: eA,
            elevB: eB,
            kind,
            alreadyExists,
          },
          rem: replaceDeadStub,
        });
      }
    }
  }

  if (!goalNode) {
    return emptyPlan('No valid rail route (check cliffs, buildings, or hairpins)');
  }

  const rawSegments: PlannedRailSegment[] = [];
  const segmentsToRemove: Array<{ hexKey: string; rail: RailConnection }> = [];
  let walk: AStarNode | null = goalNode;
  while (walk) {
    if (walk.seg) rawSegments.push(walk.seg);
    if (walk.rem) segmentsToRemove.push(walk.rem);
    walk = walk.parent;
  }
  rawSegments.reverse();
  segmentsToRemove.reverse();

  const isPortLinked = (tile: HexTile, port: number, elev: number): boolean => {
    const nb = hexNeighbors(tile.q, tile.r)[port];
    const nbTile = nb ? state.tiles[nb.key] : undefined;
    const opp = oppositePort(port);
    return Boolean(
      nbTile?.rails.some(
        (nr) =>
          (nr.portA === opp && Math.abs(nr.elevA - elev) < 0.01) ||
          (nr.portB === opp && Math.abs(nr.elevB - elev) < 0.01)
      )
    );
  };

  // Also add entry/exit stubs on startTile and endTile (including 1-hex adjacent drags where rawSegments is empty!)
  const firstSeg = rawSegments[0];
  const startNextKey = firstSeg ? firstSeg.hexKey : goalNode.hexKey;
  if (startNextKey !== startTile.key && !options?.forcedStartEntry) {
    const startNb = hexNeighbors(startCoords.q, startCoords.r).find((n) => n.key === startNextKey);
    if (startNb) {
      const startOutPort = startNb.port;
      const startHasPort = startTile.rails.some((r) => r.portA === startOutPort || r.portB === startOutPort);
      if (!startHasPort) {
        let partnerPort = oppositePort(startOutPort);
        if ((!startBld || startBld.type === 'train_stop') && startTile.rails.length > 0) {
          let found = false;
          for (const cp of connectedStartPorts) {
            if (isValidRailPair(cp, startOutPort)) {
              partnerPort = cp;
              found = true;
              break;
            }
          }
          if (!found) {
            for (const r of startTile.rails) {
              if (isValidRailPair(r.portA, startOutPort)) {
                partnerPort = r.portA;
                break;
              }
              if (isValidRailPair(r.portB, startOutPort)) {
                partnerPort = r.portB;
                break;
              }
            }
          }
          // Replace unused dead-end stub cleanly instead of leaving an extra prong
          if (!startBld && startTile.rails.length === 1 && !isTrackHexInUse(state, startTile.key)) {
            const sr = startTile.rails[0];
            const aLinked = isPortLinked(startTile, sr.portA, sr.elevA);
            const bLinked = isPortLinked(startTile, sr.portB, sr.elevB);
            if ((aLinked && !bLinked && sr.portA === partnerPort) || (bLinked && !aLinked && sr.portB === partnerPort)) {
              segmentsToRemove.push({ hexKey: startTile.key, rail: { ...sr } });
            }
          }
        }
        const [spA, spB] = canonicalPorts(partnerPort, startOutPort);
        const sElev = startTile.elevation >= 1 ? startTile.elevation : 1;
        const sKind: RailKind = startTile.elevation >= 1 ? 'flat' : 'bridge';
        if (canSupportTrackOnTile(state, startTile, spA, spB)) {
          rawSegments.unshift({
            hexKey: startTile.key,
            portA: spA,
            portB: spB,
            elevA: sElev,
            elevB: sElev,
            kind: sKind,
            alreadyExists: segmentExists(startTile, spA, spB, sElev, sElev),
          });
        }
      }
    }
  }

  // Add stub (or downhill end ramp / dead-tip replacement) on endTile
  const endInPort = goalNode.entryPort;
  const endHasPort = endTile.rails.some((r) => r.portA === endInPort || r.portB === endInPort);
  if (options?.omitEndStub) {
    // Intermediate waypoint: leave endTile open so the next waypoint leg continues seamlessly
  } else if (goalUsesEndRamp) {
    const endOutPort = oppositePort(endInPort);
    const [epA, epB] = canonicalPorts(endInPort, endOutPort);
    const eA = epA === endInPort ? goalNode.entryElev : endTile.elevation;
    const eB = epB === endOutPort ? endTile.elevation : goalNode.entryElev;
    rawSegments.push({
      hexKey: endTile.key,
      portA: epA,
      portB: epB,
      elevA: eA,
      elevB: eB,
      kind: 'ramp',
      alreadyExists: segmentExists(endTile, epA, epB, eA, eB),
    });
  } else if (!endHasPort) {
    let endOutPort = oppositePort(endInPort);
    if ((!endBld || endBld.type === 'train_stop') && endTile.rails.length > 0) {
      let found = false;
      for (const r of endTile.rails) {
        for (const [p, e] of [
          [r.portA, r.elevA],
          [r.portB, r.elevB],
        ] as const) {
          if (isPortLinked(endTile, p, e) && isValidRailPair(endInPort, p)) {
            endOutPort = p;
            found = true;
            break;
          }
        }
        if (found) break;
      }
      if (!found) {
        for (const r of endTile.rails) {
          if (isValidRailPair(endInPort, r.portA)) {
            endOutPort = r.portA;
            break;
          }
          if (isValidRailPair(endInPort, r.portB)) {
            endOutPort = r.portB;
            break;
          }
        }
      }
      if (!endBld && endTile.rails.length === 1 && !isTrackHexInUse(state, endTile.key)) {
        const er = endTile.rails[0];
        const aLinked = isPortLinked(endTile, er.portA, er.elevA);
        const bLinked = isPortLinked(endTile, er.portB, er.elevB);
        if ((aLinked && !bLinked && er.portA === endOutPort) || (bLinked && !aLinked && er.portB === endOutPort)) {
          segmentsToRemove.push({ hexKey: endTile.key, rail: { ...er } });
        }
      }
    } else if (!endBld && endTile.rails.length === 0) {
      // Auto-snap onto aligned neighboring rail or route stub safely past buildings, deposits & cliffs
      endOutPort = chooseSafeEndOutPort(state, endTile, endInPort, goalNode.entryElev, options?.avoidStubIntoHexKey);
    }
    const [epA, epB] = canonicalPorts(endInPort, endOutPort);
    const eElev = goalNode.entryElev;
    const eKind: RailKind = endTile.elevation >= 1 ? 'flat' : 'bridge';
    if (canSupportTrackOnTile(state, endTile, epA, epB)) {
      rawSegments.push({
        hexKey: endTile.key,
        portA: epA,
        portB: epB,
        elevA: eElev,
        elevB: eElev,
        kind: eKind,
        alreadyExists: segmentExists(endTile, epA, epB, eElev, eElev),
      });
    }
  }

  const totalCost: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  const counts: Record<RailKind, number> = { ...emptyCounts };
  let maxGradePercent = 0;

  for (const s of rawSegments) {
    const grade = Math.round((Math.abs(s.elevB - s.elevA) * 0.6 / Math.sqrt(3)) * 100);
    if (grade > maxGradePercent) maxGradePercent = grade;
    if (!s.alreadyExists) {
      counts[s.kind]++;
      const rc = RAIL_COSTS[s.kind];
      totalCost.cash += rc.cash;
      totalCost.iron += rc.iron;
      totalCost.timber += rc.timber;
      totalCost.coal = (totalCost.coal ?? 0) + (rc.coal ?? 0);
    }
  }
  for (const rem of segmentsToRemove) {
    const rc = RAIL_COSTS[rem.rail.kind];
    totalCost.cash = Math.max(0, totalCost.cash - rc.cash);
    totalCost.iron = Math.max(0, totalCost.iron - rc.iron);
    totalCost.timber = Math.max(0, totalCost.timber - rc.timber);
    totalCost.coal = Math.max(0, (totalCost.coal ?? 0) - (rc.coal ?? 0));
  }

  return {
    valid: true,
    segmentsToAdd: rawSegments,
    segmentsToRemove: segmentsToRemove.length > 0 ? segmentsToRemove : undefined,
    totalCost,
    maxGradePercent,
    counts,
    endEntryPort: goalNode.entryPort,
    endEntryElev: goalNode.entryElev,
  };
}

export function getIndustrialPoolBuildings(state: GameState): Building[] {
  const pool: Building[] = [];
  const seen = new Set<string>();
  const rw = state.buildings[state.railworksId];
  if (!rw) return pool;
  pool.push(rw);
  seen.add(rw.id);

  const rwTile = state.tiles[rw.hexKey];
  const adjRwKeys = new Set<string>(rwTile ? hexNeighbors(rwTile.q, rwTile.r).map((n) => n.key) : []);
  const rwHexes = getRailworksConnectedHexes(state);

  const isDirectlyHubLinked = (b: Building): boolean => {
    const bTile = state.tiles[b.hexKey];
    return (
      adjRwKeys.has(b.hexKey) ||
      rwHexes.has(b.hexKey) ||
      Boolean(bTile && hexNeighbors(bTile.q, bTile.r).some((n) => rwHexes.has(n.key)))
    );
  };

  // Pass 1: buildings adjacent to Railworks or connected to tracked Railworks corridor
  for (const b of Object.values(state.buildings)) {
    if (seen.has(b.id)) continue;
    if (
      b.type !== 'storage_yard' &&
      b.type !== 'smelter' &&
      b.type !== 'rolling_mill' &&
      b.type !== 'machine_works'
    ) {
      continue;
    }
    if (isDirectlyHubLinked(b)) {
      pool.push(b);
      seen.add(b.id);
    }
  }

  // Pass 2: workshops/yards flanking a starter yard or hub workshop within Millbrook district (dist <= 3)
  if (rwTile) {
    const pass1Hexes = new Set(pool.map((p) => p.hexKey));
    for (const b of Object.values(state.buildings)) {
      if (seen.has(b.id)) continue;
      if (
        b.type !== 'storage_yard' &&
        b.type !== 'smelter' &&
        b.type !== 'rolling_mill' &&
        b.type !== 'machine_works'
      ) {
        continue;
      }
      const bTile = state.tiles[b.hexKey];
      if (!bTile || hexDistance(rwTile.q, rwTile.r, bTile.q, bTile.r) > 3) continue;
      if (hexNeighbors(bTile.q, bTile.r).some((n) => pass1Hexes.has(n.key))) {
        pool.push(b);
        seen.add(b.id);
      }
    }
  }

  return pool;
}

export function getNetworkStock(state: GameState): Record<CargoType, number> {
  const stock: Record<CargoType, number> = {
    coal: 0,
    iron: 0,
    timber: 0,
    water: 0,
    ingots: 0,
    plates: 0,
    parts: 0,
    passengers: 0,
    livestock: 0,
  };
  for (const b of getIndustrialPoolBuildings(state)) {
    for (const c of Object.keys(stock) as CargoType[]) {
      stock[c] += b.storage[c] ?? 0;
    }
  }
  return stock;
}

export function canAffordCost(state: GameState, cost: ResourceCost): { ok: boolean; reason?: string } {
  if (state.cash < cost.cash) return { ok: false, reason: `Need $${cost.cash}` };
  const rw = state.buildings[state.railworksId];
  if (!rw) return { ok: false, reason: 'Missing Central Railworks' };

  const stock = getNetworkStock(state);
  if (stock.iron < cost.iron) {
    return { ok: false, reason: `Need ${cost.iron} Ore in storage (have ${Math.floor(stock.iron)})` };
  }
  if (stock.timber < cost.timber) {
    return { ok: false, reason: `Need ${cost.timber} Wood in storage (have ${Math.floor(stock.timber)})` };
  }
  const needCoal = cost.coal ?? 0;
  if (needCoal > 0 && stock.coal < needCoal) {
    return { ok: false, reason: `Need ${needCoal} Coal in storage (have ${Math.floor(stock.coal)})` };
  }
  const needIngots = cost.ingots ?? 0;
  if (needIngots > 0 && stock.ingots < needIngots) {
    return {
      ok: false,
      reason: `Need ${needIngots} Steel Ingots in storage (have ${Math.floor(stock.ingots)})`,
    };
  }
  const needPlates = cost.plates ?? 0;
  if (needPlates > 0 && stock.plates < needPlates) {
    return {
      ok: false,
      reason: `Need ${needPlates} Steel Plates in storage (have ${Math.floor(stock.plates)})`,
    };
  }
  const needParts = cost.parts ?? 0;
  if (needParts > 0 && stock.parts < needParts) {
    return {
      ok: false,
      reason: `Need ${needParts} Machined Parts in storage (have ${Math.floor(stock.parts)})`,
    };
  }
  return { ok: true };
}

export function spendCost(state: GameState, cost: ResourceCost): boolean {
  const check = canAffordCost(state, cost);
  if (!check.ok) return false;
  state.cash -= cost.cash;

  const pool = getIndustrialPoolBuildings(state);
  const spendMat = (mat: CargoType, amount: number) => {
    let rem = amount;
    for (const b of pool) {
      if (rem <= 0) break;
      const avail = b.storage[mat] ?? 0;
      const take = Math.min(rem, avail);
      if (take > 0) {
        b.storage[mat] -= take;
        rem -= take;
      }
    }
  };

  spendMat('iron', cost.iron);
  spendMat('timber', cost.timber);
  if (cost.coal) spendMat('coal', cost.coal);
  if (cost.ingots) spendMat('ingots', cost.ingots);
  if (cost.plates) spendMat('plates', cost.plates);
  if (cost.parts) spendMat('parts', cost.parts);
  return true;
}

export function commitTrackPlan(state: GameState, plan: TrackPlanResult): { ok: boolean; reason?: string } {
  if (!plan.valid) return { ok: false, reason: plan.reason };
  const afford = canAffordCost(state, plan.totalCost);
  if (!afford.ok) return afford;

  spendCost(state, plan.totalCost);

  if (plan.segmentsToRemove) {
    for (const rem of plan.segmentsToRemove) {
      const tile = state.tiles[rem.hexKey];
      if (!tile) continue;
      const idx = tile.rails.findIndex(
        (r) =>
          r.portA === rem.rail.portA &&
          r.portB === rem.rail.portB &&
          Math.abs(r.elevA - rem.rail.elevA) < 0.01 &&
          Math.abs(r.elevB - rem.rail.elevB) < 0.01
      );
      if (idx !== -1) tile.rails.splice(idx, 1);
    }
  }

  const touchedHexes = new Set<string>();
  for (const seg of plan.segmentsToAdd) {
    if (seg.alreadyExists) continue;
    const tile = state.tiles[seg.hexKey];
    if (!tile) continue;
    if (segmentExists(tile, seg.portA, seg.portB, seg.elevA, seg.elevB)) continue;
    const conn: RailConnection = {
      portA: seg.portA,
      portB: seg.portB,
      elevA: seg.elevA,
      elevB: seg.elevB,
      kind: seg.kind,
      tier: 'iron',
    };
    tile.rails.push(conn);
    touchedHexes.add(seg.hexKey);
  }

  for (const hk of touchedHexes) {
    completeJunctionWyeSwitches(state, hk);
  }

  return { ok: true };
}

/**
 * Ensures any flat open junction hex with 3+ connected rail ports (e.g. a 3-way Y-intersection
 * like {0, 2, 4} or 4-way crossing) has all valid 120°/180° curved/straight switch legs so trains
 * can route smoothly in every direction across the intersection.
 */
export function completeJunctionWyeSwitches(state: GameState, specificHexKey?: string): number {
  const keys = specificHexKey ? [specificHexKey] : Object.keys(state.tiles);
  let added = 0;
  for (const hk of keys) {
    const tile = state.tiles[hk];
    if (!tile || tile.rails.length < 2) continue;
    if (tile.buildingId) {
      const bld = state.buildings[tile.buildingId];
      if (bld && bld.type !== 'signal_box') continue;
    }
    const flatRails = tile.rails.filter(
      (r) =>
        r.kind === 'flat' &&
        Math.abs(r.elevA - tile.elevation) < 0.01 &&
        Math.abs(r.elevB - tile.elevation) < 0.01
    );
    if (flatRails.length < 2) continue;

    const ports = new Set<number>();
    let hasSteel = false;
    for (const r of flatRails) {
      ports.add(r.portA);
      ports.add(r.portB);
      if (r.tier === 'steel') hasSteel = true;
    }
    if (ports.size < 3) continue;

    const portList = Array.from(ports).sort((a, b) => a - b);
    for (let i = 0; i < portList.length; i++) {
      for (let j = i + 1; j < portList.length; j++) {
        const p1 = portList[i];
        const p2 = portList[j];
        if (!isValidRailPair(p1, p2)) continue;
        const [ca, cb] = canonicalPorts(p1, p2);
        if (segmentExists(tile, ca, cb, tile.elevation, tile.elevation)) continue;
        tile.rails.push({
          portA: ca,
          portB: cb,
          elevA: tile.elevation,
          elevB: tile.elevation,
          kind: 'flat',
          tier: hasSteel ? 'steel' : 'iron',
        });
        added++;
      }
    }
  }
  return added;
}

export function findNearbyTrackSnap(state: GameState, hexKeyStr: string): TrackPlanResult | null {
  const tile = state.tiles[hexKeyStr];
  if (!tile || tile.rails.length === 0) return null;

  for (const nb of hexNeighbors(tile.q, tile.r)) {
    const nbTile = state.tiles[nb.key];
    if (!nbTile || nbTile.rails.length === 0) continue;

    // Check if there is an unconnected open boundary between tile[nb.port] and nbTile[opp]
    const opp = oppositePort(nb.port);
    const tileTouchesPort = tile.rails.some((r) => r.portA === nb.port || r.portB === nb.port);
    const nbTouchesOpp = nbTile.rails.some((r) => r.portA === opp || r.portB === opp);
    if (tileTouchesPort && nbTouchesOpp) continue;

    if (nbTouchesOpp && !tileTouchesPort) {
      const p1 = planTrackPath(state, hexKeyStr, nb.key);
      if (p1.valid && p1.segmentsToAdd.some((s) => !s.alreadyExists)) return p1;
    }
    if (tileTouchesPort && !nbTouchesOpp) {
      const p2 = planTrackPath(state, nb.key, hexKeyStr);
      if (p2.valid && p2.segmentsToAdd.some((s) => !s.alreadyExists)) return p2;
    }
  }

  return null;
}

export function upgradeTrackToSteel(state: GameState, hexKeyStr: string): { ok: boolean; reason?: string } {
  if (!state.unlocked.steelRails) {
    return { ok: false, reason: 'Complete Milestone 1 to unlock Steel Rails' };
  }
  const tile = state.tiles[hexKeyStr];
  if (!tile || tile.rails.length === 0) return { ok: false, reason: 'No rails on this hex' };
  if (tile.rails.every((r) => r.tier === 'steel')) return { ok: false, reason: 'Already Steel Rails' };

  const afford = canAffordCost(state, STEEL_UPGRADE_COST);
  if (!afford.ok) return afford;
  spendCost(state, STEEL_UPGRADE_COST);
  for (const r of tile.rails) {
    r.tier = 'steel';
  }
  return { ok: true };
}

export function demolishHex(state: GameState, hexKeyStr: string): { ok: boolean; reason?: string } {
  const tile = state.tiles[hexKeyStr];
  if (!tile) return { ok: false, reason: 'Invalid hex' };

  // Check if any train occupies this hex
  for (const train of Object.values(state.trains)) {
    if (train.lastHexKey === hexKeyStr) {
      return { ok: false, reason: 'Train currently on this hex' };
    }
    if (train.trail.some((t) => t.hexKey === hexKeyStr)) {
      return { ok: false, reason: 'Train currently on this hex' };
    }
  }

  const rw = state.buildings[state.railworksId];

  if (tile.buildingId) {
    const bld = state.buildings[tile.buildingId];
    if (bld) {
      if (bld.type === 'railworks' || bld.type === 'town') {
        return { ok: false, reason: `Cannot demolish ${bld.name}` };
      }
      const spec = BUILDING_SPECS[bld.type];
      state.cash += Math.floor(spec.cost.cash * 0.5);
      if (rw) {
        rw.storage.iron = Math.min(rw.capacity, rw.storage.iron + Math.floor(spec.cost.iron * 0.5));
        rw.storage.timber = Math.min(rw.capacity, rw.storage.timber + Math.floor(spec.cost.timber * 0.5));
      }
      // Remove references from lines
      for (const line of Object.values(state.lines)) {
        line.stops = line.stops.filter((s) => s.buildingId !== bld.id);
      }
      delete state.buildings[bld.id];
      tile.buildingId = null;
      if (bld.type === 'storage_yard' && rw) {
        rw.capacity = Math.max(400, rw.capacity - 120);
      }
      return { ok: true };
    }
  }

  if (tile.rails.length > 0) {
    for (const r of tile.rails) {
      const rc = RAIL_COSTS[r.kind];
      state.cash += Math.floor(rc.cash * 0.5);
      if (rw) {
        rw.storage.iron = Math.min(rw.capacity, rw.storage.iron + Math.floor(rc.iron * 0.5));
        rw.storage.timber = Math.min(rw.capacity, rw.storage.timber + Math.floor(rc.timber * 0.5));
      }
    }
    tile.rails = [];
    return { ok: true };
  }

  return { ok: false, reason: 'Nothing to demolish' };
}

export function planTrackWaypoints(
  state: GameState,
  waypoints: string[],
  preferGentleGrades = true
): TrackPlanResult {
  const cleaned: string[] = [];
  for (const w of waypoints) {
    const existingIdx = cleaned.indexOf(w);
    if (existingIdx !== -1) {
      // Pop back to repeated waypoint if player dragged backwards
      cleaned.length = existingIdx + 1;
    } else if (cleaned[cleaned.length - 1] !== w) {
      cleaned.push(w);
    }
  }

  if (cleaned.length <= 1) {
    return planTrackPath(state, cleaned[0] ?? '', cleaned[0] ?? '', preferGentleGrades);
  }
  if (cleaned.length === 2) {
    return planTrackPath(state, cleaned[0], cleaned[1], preferGentleGrades);
  }

  // Thin collinear intermediate hexes while keeping start, end, and bends (max ~8 waypoints)
  const keyPoints: string[] = [cleaned[0]];
  for (let i = 1; i < cleaned.length - 1; i++) {
    const prev = state.tiles[keyPoints[keyPoints.length - 1]];
    const cur = state.tiles[cleaned[i]];
    const next = state.tiles[cleaned[i + 1]];
    if (!prev || !cur || !next) continue;
    const bld = cur.buildingId ? state.buildings[cur.buildingId] : null;
    if (bld && !BUILDING_SPECS[bld.type].trackMounted) continue;
    if (hexDistance(prev.q, prev.r, cur.q, cur.r) >= 2 || cleaned.length <= 7) {
      keyPoints.push(cleaned[i]);
    }
  }
  if (keyPoints[keyPoints.length - 1] !== cleaned[cleaned.length - 1]) {
    keyPoints.push(cleaned[cleaned.length - 1]);
  }
  if (keyPoints.length === 2) {
    return planTrackPath(state, keyPoints[0], keyPoints[1], preferGentleGrades);
  }

  // Clone shallow working state so chained legs build seamlessly
  const workingTiles: Record<string, HexTile> = { ...state.tiles };
  const workingState: GameState = { ...state, tiles: workingTiles };
  const cloneTile = (k: string): HexTile | undefined => {
    const t = workingTiles[k];
    if (!t) return undefined;
    if (t === state.tiles[k]) {
      workingTiles[k] = { ...t, rails: t.rails.map((r) => ({ ...r })) };
    }
    return workingTiles[k];
  };

  const combined: PlannedRailSegment[] = [];
  const usedHexes = new Set<string>([keyPoints[0]]);
  let forcedEntry: { port: number; elev: number } | undefined;
  let legStart = keyPoints[0];

  for (let i = 1; i < keyPoints.length; i++) {
    const isLast = i === keyPoints.length - 1;
    const leg = planTrackPath(workingState, legStart, keyPoints[i], preferGentleGrades, {
      omitEndStub: !isLast,
      forcedStartEntry: forcedEntry,
      forbiddenHexes: new Set(usedHexes),
    });
    if (!leg.valid) {
      if (!isLast) {
        // Skip unreachable intermediate waypoint (e.g. cursor grazed a Mine)
        continue;
      }
      // Fallback to direct path start -> final hex
      return planTrackPath(state, keyPoints[0], keyPoints[keyPoints.length - 1], preferGentleGrades);
    }

    for (const seg of leg.segmentsToAdd) {
      usedHexes.add(seg.hexKey);
      const wt = cloneTile(seg.hexKey);
      if (wt && !segmentExists(wt, seg.portA, seg.portB, seg.elevA, seg.elevB)) {
        wt.rails.push({
          portA: seg.portA,
          portB: seg.portB,
          elevA: seg.elevA,
          elevB: seg.elevB,
          kind: seg.kind,
          tier: 'iron',
        });
      }
      combined.push(seg);
    }

    if (!isLast && leg.endEntryPort !== undefined && leg.endEntryElev !== undefined) {
      forcedEntry = { port: leg.endEntryPort, elev: leg.endEntryElev };
      legStart = keyPoints[i];
    }
  }

  // Deduplicate segments & compute costs against original state
  const seen = new Set<string>();
  const finalSegs: PlannedRailSegment[] = [];
  const counts: Record<RailKind, number> = { flat: 0, ramp: 0, bridge: 0, tunnel: 0 };
  const totalCost: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  let maxGradePercent = 0;

  for (const s of combined) {
    const k = `${s.hexKey}:${s.portA}:${s.portB}:${s.elevA}:${s.elevB}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const origTile = state.tiles[s.hexKey];
    const alreadyExists = origTile ? segmentExists(origTile, s.portA, s.portB, s.elevA, s.elevB) : false;
    finalSegs.push({ ...s, alreadyExists });

    const grade = Math.round(((Math.abs(s.elevB - s.elevA) * 0.6) / Math.sqrt(3)) * 100);
    if (grade > maxGradePercent) maxGradePercent = grade;
    if (!alreadyExists) {
      counts[s.kind]++;
      const rc = RAIL_COSTS[s.kind];
      totalCost.cash += rc.cash;
      totalCost.iron += rc.iron;
      totalCost.timber += rc.timber;
      totalCost.coal = (totalCost.coal ?? 0) + (rc.coal ?? 0);
    }
  }

  return {
    valid: finalSegs.length > 0,
    segmentsToAdd: finalSegs,
    totalCost,
    maxGradePercent,
    counts,
  };
}

export function isTrackHexInUse(state: GameState, hexKeyStr: string): boolean {
  for (const train of Object.values(state.trains)) {
    if (train.lastHexKey === hexKeyStr) return true;
    if (train.trail.some((t) => t.hexKey === hexKeyStr)) return true;
    if (train.path.some((p) => p.hexKey === hexKeyStr)) return true;
  }

  const assignedLineIds = new Set(
    Object.values(state.trains)
      .map((t) => t.lineId)
      .filter((id): id is string => Boolean(id))
  );

  for (const lineId of assignedLineIds) {
    const line = state.lines[lineId];
    if (!line || line.stops.length < 2) continue;
    if (line.stops.some((s) => s.hexKey === hexKeyStr)) return true;
    for (let i = 0; i < line.stops.length; i++) {
      const a = line.stops[i];
      const b = line.stops[(i + 1) % line.stops.length];
      const tileA = state.tiles[a.hexKey];
      if (!tileA || tileA.rails.length === 0) continue;
      const rA = tileA.rails[0];
      const path =
        findTrainPath(state, a.hexKey, rA.portA, rA.elevA, b.hexKey) ??
        findTrainPath(state, a.hexKey, rA.portB, rA.elevB, b.hexKey);
      if (path && path.some((step) => step.hexKey === hexKeyStr)) {
        return true;
      }
    }
  }

  return false;
}

export interface TrackReshapePlan {
  valid: boolean;
  reason?: string;
  grabHexKey: string;
  targetHexKey: string;
  oldSegments: Array<{ hexKey: string; rail: RailConnection }>;
  newPlan: TrackPlanResult | null;
  deltaCost: ResourceCost;
}

export function planTrackReshape(
  state: GameState,
  grabHexKey: string,
  targetHexKey: string,
  preferGentleGrades = true
): TrackReshapePlan {
  const emptyReshape = (reason: string): TrackReshapePlan => ({
    valid: false,
    reason,
    grabHexKey,
    targetHexKey,
    oldSegments: [],
    newPlan: null,
    deltaCost: { cash: 0, iron: 0, timber: 0 },
  });

  const grabTile = state.tiles[grabHexKey];
  const targetTile = state.tiles[targetHexKey];
  if (!grabTile || !targetTile) return emptyReshape('Out of map bounds');
  if (grabHexKey === targetHexKey) return emptyReshape('Drag track onto another hex to bend it');
  if (grabTile.buildingId) return emptyReshape('Cannot reshape hex with a building');
  if (grabTile.rails.length !== 1) return emptyReshape('Only single-rail tracks can be reshaped');
  if (isTrackHexInUse(state, grabHexKey)) return emptyReshape('Track is in use by a train or active line');

  const targetBld = targetTile.buildingId ? state.buildings[targetTile.buildingId] : null;
  if (targetBld && !BUILDING_SPECS[targetBld.type].trackMounted) {
    return emptyReshape('Cannot bend track through this building');
  }

  const walkSide = (startOutPort: number, startOutElev: number) => {
    const intermediates: string[] = [];
    let curKey = grabHexKey;
    let outPort = startOutPort;
    let outElev = startOutElev;
    let fixedAnchor: string | null = null;
    let hitTip = false;
    const seen = new Set<string>([grabHexKey]);

    for (let step = 0; step < 3; step++) {
      const curTile = state.tiles[curKey];
      if (!curTile) break;
      const nb = hexNeighbors(curTile.q, curTile.r)[outPort];
      const nbTile = nb ? state.tiles[nb.key] : undefined;
      const opp = oppositePort(outPort);
      const matchRail = nbTile?.rails.find(
        (r) =>
          (r.portA === opp && Math.abs(r.elevA - outElev) < 0.01) ||
          (r.portB === opp && Math.abs(r.elevB - outElev) < 0.01)
      );

      if (!nbTile || !matchRail || seen.has(nbTile.key)) {
        // Reached a dead-end tip on curKey!
        hitTip = true;
        break;
      }

      // Stop if nbTile is a building, junction, in-use hex, or we've walked 2 intermediates
      if (nbTile.buildingId || nbTile.rails.length > 1 || isTrackHexInUse(state, nbTile.key) || step === 2) {
        fixedAnchor = nbTile.key;
        break;
      }

      seen.add(nbTile.key);
      intermediates.push(nbTile.key);
      curKey = nbTile.key;
      outPort = matchRail.portA === opp ? matchRail.portB : matchRail.portA;
      outElev = matchRail.portA === opp ? matchRail.elevB : matchRail.elevA;
    }

    // If loop ran out without setting fixedAnchor, check if curKey had a tip
    if (!fixedAnchor && !hitTip) {
      hitTip = true;
    }
    return { intermediates, fixedAnchor, hitTip };
  };

  const grabRail = grabTile.rails[0];
  const sideA = walkSide(grabRail.portA, grabRail.elevA);
  const sideB = walkSide(grabRail.portB, grabRail.elevB);

  // Need at least one fixed anchor
  if (!sideA.fixedAnchor && !sideB.fixedAnchor) {
    return emptyReshape('Track must connect to an anchor');
  }

  const removeHexSet = new Set<string>([grabHexKey, ...sideA.intermediates, ...sideB.intermediates]);
  const oldSegments: Array<{ hexKey: string; rail: RailConnection }> = [];
  const oldCost: ResourceCost = { cash: 0, iron: 0, timber: 0 };

  const workingTiles: Record<string, HexTile> = { ...state.tiles };
  for (const k of removeHexSet) {
    const t = state.tiles[k];
    if (!t || t.rails.length === 0) continue;
    for (const r of t.rails) {
      oldSegments.push({ hexKey: k, rail: { ...r } });
      const rc = RAIL_COSTS[r.kind];
      oldCost.cash += rc.cash;
      oldCost.iron += rc.iron;
      oldCost.timber += rc.timber;
      oldCost.coal = (oldCost.coal ?? 0) + (rc.coal ?? 0);
    }
    workingTiles[k] = { ...t, rails: [] };
  }

  const workingState: GameState = { ...state, tiles: workingTiles };

  let waypoints: string[];
  if (sideA.fixedAnchor && sideB.fixedAnchor) {
    waypoints = [sideA.fixedAnchor, targetHexKey, sideB.fixedAnchor];
  } else {
    const anchor = (sideA.fixedAnchor ?? sideB.fixedAnchor)!;
    waypoints = [anchor, targetHexKey];
  }

  const newPlan = planTrackWaypoints(workingState, waypoints, preferGentleGrades);
  if (!newPlan.valid) {
    return emptyReshape(newPlan.reason ?? 'Cannot bend track here');
  }

  // Recompute newPlan's added cost against workingState (excluding existing anchor rails)
  const newCost: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  const filteredNewSegs: PlannedRailSegment[] = [];
  for (const s of newPlan.segmentsToAdd) {
    const wt = workingTiles[s.hexKey];
    const existsInWorking = wt ? segmentExists(wt, s.portA, s.portB, s.elevA, s.elevB) : false;
    filteredNewSegs.push({ ...s, alreadyExists: existsInWorking });
    if (!existsInWorking) {
      const rc = RAIL_COSTS[s.kind];
      newCost.cash += rc.cash;
      newCost.iron += rc.iron;
      newCost.timber += rc.timber;
      newCost.coal = (newCost.coal ?? 0) + (rc.coal ?? 0);
    }
  }

  const deltaCost: ResourceCost = {
    cash: newCost.cash - oldCost.cash,
    iron: newCost.iron - oldCost.iron,
    timber: newCost.timber - oldCost.timber,
    coal: (newCost.coal ?? 0) - (oldCost.coal ?? 0),
  };

  return {
    valid: true,
    grabHexKey,
    targetHexKey,
    oldSegments,
    newPlan: { ...newPlan, segmentsToAdd: filteredNewSegs, totalCost: newCost },
    deltaCost,
  };
}

export function commitTrackReshape(
  state: GameState,
  reshape: TrackReshapePlan
): { ok: boolean; reason?: string } {
  if (!reshape.valid || !reshape.newPlan) {
    return { ok: false, reason: reshape.reason ?? 'Invalid reshape' };
  }

  const positiveSpend: ResourceCost = {
    cash: Math.max(0, reshape.deltaCost.cash),
    iron: Math.max(0, reshape.deltaCost.iron),
    timber: Math.max(0, reshape.deltaCost.timber),
    coal: Math.max(0, reshape.deltaCost.coal ?? 0),
  };
  const afford = canAffordCost(state, positiveSpend);
  if (!afford.ok) return afford;

  // Adjust Cash & Materials by net delta
  const rw = state.buildings[state.railworksId];
  state.cash = Math.max(0, state.cash - reshape.deltaCost.cash);
  if (rw) {
    rw.storage.iron = Math.max(0, Math.min(rw.capacity, rw.storage.iron - reshape.deltaCost.iron));
    rw.storage.timber = Math.max(0, Math.min(rw.capacity, rw.storage.timber - reshape.deltaCost.timber));
    rw.storage.coal = Math.max(0, Math.min(rw.capacity, rw.storage.coal - (reshape.deltaCost.coal ?? 0)));
  }

  // Remove old intermediate rails
  for (const old of reshape.oldSegments) {
    const tile = state.tiles[old.hexKey];
    if (!tile) continue;
    const idx = tile.rails.findIndex(
      (r) =>
        r.portA === old.rail.portA &&
        r.portB === old.rail.portB &&
        Math.abs(r.elevA - old.rail.elevA) < 0.01 &&
        Math.abs(r.elevB - old.rail.elevB) < 0.01
    );
    if (idx !== -1) tile.rails.splice(idx, 1);
  }

  // Insert reshaped rails
  for (const seg of reshape.newPlan.segmentsToAdd) {
    if (seg.alreadyExists) continue;
    const tile = state.tiles[seg.hexKey];
    if (!tile) continue;
    if (segmentExists(tile, seg.portA, seg.portB, seg.elevA, seg.elevB)) continue;
    tile.rails.push({
      portA: seg.portA,
      portB: seg.portB,
      elevA: seg.elevA,
      elevB: seg.elevB,
      kind: seg.kind,
      tier: 'iron',
    });
  }

  return { ok: true };
}

export interface FollowTrackStepResult {
  hexes: string[];
  plan: TrackPlanResult | null;
  warning?: string;
}

function isHexPortLinked(state: GameState, tile: HexTile, port: number, elev: number): boolean {
  const nb = hexNeighbors(tile.q, tile.r)[port];
  const nbTile = nb ? state.tiles[nb.key] : undefined;
  const opp = oppositePort(port);
  return Boolean(
    nbTile?.rails.some(
      (nr) =>
        (nr.portA === opp && Math.abs(nr.elevA - elev) < 0.01) ||
        (nr.portB === opp && Math.abs(nr.elevB - elev) < 0.01)
    )
  );
}

/**
 * Builds a deterministic track plan strictly along an ordered chain of adjacent hexes
 * (no A* detours), handling curves, gentle 2-hex ramps, bridges, tunnels, and endpoint stubs.
 */
export function buildExactHexChainPlan(
  state: GameState,
  hexes: string[],
  preferGentleGrades = true
): TrackPlanResult {
  const emptyCounts: Record<RailKind, number> = { flat: 0, ramp: 0, bridge: 0, tunnel: 0 };
  const emptyPlan = (reason: string): TrackPlanResult => ({
    valid: false,
    reason,
    segmentsToAdd: [],
    totalCost: { cash: 0, iron: 0, timber: 0 },
    maxGradePercent: 0,
    counts: { ...emptyCounts },
  });

  if (hexes.length < 2) {
    return emptyPlan('Drag across adjacent hexes to lay track');
  }

  const seenHex = new Set<string>();
  const tiles: HexTile[] = [];
  for (const key of hexes) {
    if (seenHex.has(key)) return emptyPlan('Track cannot cross itself — retract mouse');
    const tile = state.tiles[key];
    if (!tile) return emptyPlan('Out of map bounds');
    seenHex.add(key);
    tiles.push(tile);
  }

  const outPorts: number[] = [];
  const inPorts: number[] = [-1];
  for (let i = 0; i < tiles.length - 1; i++) {
    const nb = hexNeighbors(tiles[i].q, tiles[i].r).find((n) => n.key === tiles[i + 1].key);
    if (!nb) return emptyPlan('Move smoothly across adjacent hexes');
    outPorts.push(nb.port);
    inPorts.push(oppositePort(nb.port));
  }

  const startTile = tiles[0];
  const endTile = tiles[tiles.length - 1];
  const startBld = startTile.buildingId ? state.buildings[startTile.buildingId] : null;
  if (startBld && !BUILDING_SPECS[startBld.type].trackMounted) {
    return emptyPlan('Cannot start track inside this building');
  }
  const endBld = endTile.buildingId ? state.buildings[endTile.buildingId] : null;
  if (endBld && !BUILDING_SPECS[endBld.type].trackMounted) {
    return emptyPlan('Cannot build track through this building');
  }

  if (startBld && !getBuildingAllowedPorts(startTile, startBld).has(outPorts[0])) {
    return emptyPlan('Exit aligns against building track axis');
  }

  for (let i = 1; i < tiles.length - 1; i++) {
    const tile = tiles[i];
    const bld = tile.buildingId ? state.buildings[tile.buildingId] : null;
    if (bld && !BUILDING_SPECS[bld.type].trackMounted) {
      return emptyPlan('Cannot build track through buildings — retract mouse');
    }
    if (!isValidRailPair(inPorts[i], outPorts[i])) {
      return emptyPlan('Turn too sharp (120° hairpin) — retract mouse');
    }
    if (!canSupportTrackOnTile(state, tile, inPorts[i], outPorts[i])) {
      return emptyPlan('Blocked by building or track alignment');
    }
  }

  const connectedStartPorts = new Set<number>();
  for (const r of startTile.rails) {
    for (const [p, e] of [
      [r.portA, r.elevA],
      [r.portB, r.elevB],
    ] as const) {
      if (isHexPortLinked(state, startTile, p, e)) connectedStartPorts.add(p);
    }
  }
  if (!startBld && startTile.rails.length > 0 && connectedStartPorts.size > 0) {
    const hasPort = startTile.rails.some((r) => r.portA === outPorts[0] || r.portB === outPorts[0]);
    const canCurveFromConnected = Array.from(connectedStartPorts).some((cp) => isValidRailPair(cp, outPorts[0]));
    if (!hasPort && !canCurveFromConnected) {
      return emptyPlan('Turn too sharp from existing track — retract mouse');
    }
  }

  const segmentCost = (kind: RailKind, eA: number, eB: number, alreadyExists: boolean): number => {
    if (alreadyExists) return 1;
    const rc = RAIL_COSTS[kind];
    let c = rc.cash + rc.iron * 4 + rc.timber * 3;
    if (kind === 'ramp' && preferGentleGrades && Math.abs(eA - eB) > 0.75) {
      c += 26;
    }
    return c;
  };

  interface ChainDpState {
    cost: number;
    prevElev: number | null;
    seg: PlannedRailSegment | null;
    rem?: { hexKey: string; rail: RailConnection } | null;
  }

  const dp: Array<Map<number, ChainDpState>> = tiles.map(() => new Map());
  let startRem: { hexKey: string; rail: RailConnection } | null = null;

  // Seed step 0 (startTile -> tiles[1])
  const startOutPort = outPorts[0];
  const startHasPort = startTile.rails.some((r) => r.portA === startOutPort || r.portB === startOutPort);
  if (startHasPort) {
    for (const r of startTile.rails) {
      for (const [p, e] of [
        [r.portA, r.elevA],
        [r.portB, r.elevB],
      ] as const) {
        if (p === startOutPort && !dp[0].has(e)) {
          dp[0].set(e, { cost: 0, prevElev: null, seg: null });
        }
      }
    }
    // Also allow replacing an unused flat dead-end bridge/rail stub with a sloped bridge/ramp on startTile
    if (!startBld && startTile.rails.length === 1 && !isTrackHexInUse(state, startTile.key)) {
      const sr = startTile.rails[0];
      const backPort = oppositePort(startOutPort);
      const backIsA = sr.portA === backPort && sr.portB === startOutPort;
      const backIsB = sr.portB === backPort && sr.portA === startOutPort;
      if (backIsA || backIsB) {
        const backElev = backIsA ? sr.elevA : sr.elevB;
        const fwdElev = backIsA ? sr.elevB : sr.elevA;
        if (
          isHexPortLinked(state, startTile, backPort, backElev) &&
          !isHexPortLinked(state, startTile, startOutPort, fwdElev)
        ) {
          const [spA, spB] = canonicalPorts(backPort, startOutPort);
          for (const exitE of [backElev - 1, backElev - 0.5, backElev + 0.5, backElev + 1]) {
            if (isHalfElev(exitE) && tiles[1].elevation === 0 && exitE < 1.49) continue;
            const kind = classifySegment(startTile, backPort, startOutPort, backElev, exitE);
            if (!kind) continue;
            const eA = spA === backPort ? backElev : exitE;
            const eB = spB === startOutPort ? exitE : backElev;
            const cost = segmentCost(kind, eA, eB, false);
            const prev = dp[0].get(exitE);
            if (!prev || cost < prev.cost) {
              dp[0].set(exitE, {
                cost,
                prevElev: null,
                seg: {
                  hexKey: startTile.key,
                  portA: spA,
                  portB: spB,
                  elevA: eA,
                  elevB: eB,
                  kind,
                  alreadyExists: false,
                },
                rem: { hexKey: startTile.key, rail: { ...sr } },
              });
            }
          }
        }
      }
    }
  } else {
    let partnerPort = oppositePort(startOutPort);
    if ((!startBld || startBld.type === 'train_stop') && startTile.rails.length > 0) {
      let found = false;
      for (const cp of connectedStartPorts) {
        if (isValidRailPair(cp, startOutPort)) {
          partnerPort = cp;
          found = true;
          break;
        }
      }
      if (!found) {
        for (const r of startTile.rails) {
          if (isValidRailPair(r.portA, startOutPort)) {
            partnerPort = r.portA;
            break;
          }
          if (isValidRailPair(r.portB, startOutPort)) {
            partnerPort = r.portB;
            break;
          }
        }
      }
      if (!startBld && startTile.rails.length === 1 && !isTrackHexInUse(state, startTile.key)) {
        const sr = startTile.rails[0];
        const aLinked = isHexPortLinked(state, startTile, sr.portA, sr.elevA);
        const bLinked = isHexPortLinked(state, startTile, sr.portB, sr.elevB);
        if ((aLinked && !bLinked && sr.portA === partnerPort) || (bLinked && !aLinked && sr.portB === partnerPort)) {
          startRem = { hexKey: startTile.key, rail: { ...sr } };
        }
      }
    }

    if (!canSupportTrackOnTile(state, startTile, partnerPort, startOutPort)) {
      return emptyPlan('Start tile cannot support this exit angle');
    }

    const [spA, spB] = canonicalPorts(partnerPort, startOutPort);
    const startElevs = startTile.elevation >= 1 ? [startTile.elevation] : [1, 2];
    for (const sElev of startElevs) {
      const candidateExitElevs = [sElev];
      if (
        !startBld &&
        startTile.elevation >= 1 &&
        isStraightRailPair(partnerPort, startOutPort) &&
        tiles[1].elevation >= 1
      ) {
        candidateExitElevs.push(sElev + 0.5, sElev + 1);
      }
      for (const exitE of candidateExitElevs) {
        if (isHalfElev(exitE) && tiles[1].elevation === 0 && exitE < 1.49) continue;
        const kind = classifySegment(startTile, partnerPort, startOutPort, sElev, exitE);
        if (!kind) continue;
        const eA = spA === partnerPort ? sElev : exitE;
        const eB = spB === startOutPort ? exitE : sElev;
        const exists = segmentExists(startTile, spA, spB, eA, eB);
        const cost = segmentCost(kind, eA, eB, exists);
        const prev = dp[0].get(exitE);
        if (!prev || cost < prev.cost) {
          dp[0].set(exitE, {
            cost,
            prevElev: null,
            seg: {
              hexKey: startTile.key,
              portA: spA,
              portB: spB,
              elevA: eA,
              elevB: eB,
              kind,
              alreadyExists: exists,
            },
          });
        }
      }
    }
  }

  if (dp[0].size === 0) {
    return emptyPlan('Cannot start track toward this hex');
  }

  // Forward DP across interior hexes 1 .. tiles.length - 2
  for (let i = 1; i < tiles.length - 1; i++) {
    const tile = tiles[i];
    const nextTile = tiles[i + 1];
    const inP = inPorts[i];
    const outP = outPorts[i];
    const [pA, pB] = canonicalPorts(inP, outP);

    for (const [entryElev, prevState] of dp[i - 1]) {
      for (const exitElev of VALID_ELEVS) {
        if (isHalfElev(exitElev) && nextTile.elevation === 0 && exitElev < 1.49) continue;
        const kind = classifySegment(tile, inP, outP, entryElev, exitElev);
        if (!kind) continue;

        const eA = pA === inP ? entryElev : exitElev;
        const eB = pB === outP ? exitElev : entryElev;
        const alreadyExists = segmentExists(tile, pA, pB, eA, eB);
        let replaceDeadStub: { hexKey: string; rail: RailConnection } | null = null;
        if (
          !alreadyExists &&
          Math.abs(eA - eB) > 0.01 &&
          tile.rails.length === 1 &&
          !tile.buildingId &&
          !isTrackHexInUse(state, tile.key)
        ) {
          const sr = tile.rails[0];
          if (
            sr.portA === pA &&
            sr.portB === pB &&
            Math.abs(sr.elevA - sr.elevB) < 0.01 &&
            (!isHexPortLinked(state, tile, sr.portA, sr.elevA) || !isHexPortLinked(state, tile, sr.portB, sr.elevB))
          ) {
            replaceDeadStub = { hexKey: tile.key, rail: { ...sr } };
          }
        }
        const totalCost = prevState.cost + segmentCost(kind, eA, eB, alreadyExists);
        const existing = dp[i].get(exitElev);
        if (!existing || totalCost < existing.cost) {
          dp[i].set(exitElev, {
            cost: totalCost,
            prevElev: entryElev,
            seg: {
              hexKey: tile.key,
              portA: pA,
              portB: pB,
              elevA: eA,
              elevB: eB,
              kind,
              alreadyExists,
            },
            rem: replaceDeadStub,
          });
        }
      }
    }

    if (dp[i].size === 0) {
      return emptyPlan('Cliff or turn cannot connect along traced hexes — retract mouse');
    }
  }

  // Evaluate terminal landing on endTile
  const lastIdx = tiles.length - 1;
  const endInPort = inPorts[lastIdx];
  const endHasPort = endTile.rails.some((r) => r.portA === endInPort || r.portB === endInPort);

  let bestEnd: {
    entryElev: number;
    cost: number;
    endSeg: PlannedRailSegment | null;
    endRem: { hexKey: string; rail: RailConnection } | null;
  } | null = null;

  for (const [entryElev, prevState] of dp[lastIdx - 1]) {
    // Option A: level landing (ground / bridge / matching rail)
    const matchesExistingEndRail = endTile.rails.some(
      (r) =>
        (r.portA === endInPort && Math.abs(r.elevA - entryElev) < 0.01) ||
        (r.portB === endInPort && Math.abs(r.elevB - entryElev) < 0.01)
    );
    const validLevelElev =
      (endTile.elevation >= 1 && Math.abs(entryElev - endTile.elevation) < 0.01) ||
      (endTile.elevation === 0 && entryElev >= 1 && !isHalfElev(entryElev)) ||
      matchesExistingEndRail;

    if (validLevelElev) {
      let validArrival = true;
      if (endBld) {
        validArrival = getBuildingAllowedPorts(endTile, endBld).has(endInPort);
      } else if (endTile.rails.length > 0) {
        const matchingRails = endTile.rails.filter(
          (r) => Math.abs(r.elevA - entryElev) < 0.01 || Math.abs(r.elevB - entryElev) < 0.01
        );
        if (matchingRails.length > 0) {
          const hasExactPort = matchingRails.some((r) => r.portA === endInPort || r.portB === endInPort);
          const canPairExisting = matchingRails.some(
            (r) => isValidRailPair(endInPort, r.portA) || isValidRailPair(endInPort, r.portB)
          );
          validArrival = hasExactPort || canPairExisting;
        }
      }

      if (validArrival) {
        if (endHasPort) {
          if (!bestEnd || prevState.cost < bestEnd.cost) {
            bestEnd = { entryElev, cost: prevState.cost, endSeg: null, endRem: null };
          }
        } else {
          let endOutPort = oppositePort(endInPort);
          let endRem: { hexKey: string; rail: RailConnection } | null = null;
          if ((!endBld || endBld.type === 'train_stop') && endTile.rails.length > 0) {
            let found = false;
            for (const r of endTile.rails) {
              for (const [p, e] of [
                [r.portA, r.elevA],
                [r.portB, r.elevB],
              ] as const) {
                if (isHexPortLinked(state, endTile, p, e) && isValidRailPair(endInPort, p)) {
                  endOutPort = p;
                  found = true;
                  break;
                }
              }
              if (found) break;
            }
            if (!found) {
              for (const r of endTile.rails) {
                if (isValidRailPair(endInPort, r.portA)) {
                  endOutPort = r.portA;
                  break;
                }
                if (isValidRailPair(endInPort, r.portB)) {
                  endOutPort = r.portB;
                  break;
                }
              }
            }
            if (!endBld && endTile.rails.length === 1 && !isTrackHexInUse(state, endTile.key)) {
              const er = endTile.rails[0];
              const aLinked = isHexPortLinked(state, endTile, er.portA, er.elevA);
              const bLinked = isHexPortLinked(state, endTile, er.portB, er.elevB);
              if ((aLinked && !bLinked && er.portA === endOutPort) || (bLinked && !aLinked && er.portB === endOutPort)) {
                endRem = { hexKey: endTile.key, rail: { ...er } };
              }
            }
          } else if (!endBld && endTile.rails.length === 0) {
            for (const nb of hexNeighbors(endTile.q, endTile.r)) {
              if (!isValidRailPair(endInPort, nb.port)) continue;
              const nbTile = state.tiles[nb.key];
              const opp = oppositePort(nb.port);
              const pointsAtEnd = nbTile?.rails.some(
                (nr) =>
                  (nr.portA === opp && Math.abs(nr.elevA - entryElev) < 0.01) ||
                  (nr.portB === opp && Math.abs(nr.elevB - entryElev) < 0.01)
              );
              if (pointsAtEnd) {
                endOutPort = nb.port;
                break;
              }
            }
          }

          const [epA, epB] = canonicalPorts(endInPort, endOutPort);
          const eKind = classifySegment(endTile, endInPort, endOutPort, entryElev, entryElev);
          if (eKind && canSupportTrackOnTile(state, endTile, epA, epB)) {
            const exists = segmentExists(endTile, epA, epB, entryElev, entryElev);
            const total = prevState.cost + segmentCost(eKind, entryElev, entryElev, exists);
            if (!bestEnd || total < bestEnd.cost) {
              bestEnd = {
                entryElev,
                cost: total,
                endRem,
                endSeg: {
                  hexKey: endTile.key,
                  portA: epA,
                  portB: epB,
                  elevA: entryElev,
                  elevB: entryElev,
                  kind: eKind,
                  alreadyExists: exists,
                },
              };
            }
          }
        }
      }
    }

    // Option B: downhill ramp landing onto empty lower endTile
    if (
      !endBld &&
      endTile.rails.length === 0 &&
      endTile.elevation >= 1 &&
      (Math.abs(entryElev - (endTile.elevation + 1)) < 0.01 ||
        Math.abs(entryElev - (endTile.elevation + 0.5)) < 0.01)
    ) {
      const endOutPort = oppositePort(endInPort);
      const [epA, epB] = canonicalPorts(endInPort, endOutPort);
      const eA = epA === endInPort ? entryElev : endTile.elevation;
      const eB = epB === endOutPort ? endTile.elevation : entryElev;
      const kind = classifySegment(endTile, endInPort, endOutPort, entryElev, endTile.elevation);
      if (kind === 'ramp' && canSupportTrackOnTile(state, endTile, endInPort, endOutPort)) {
        const exists = segmentExists(endTile, epA, epB, eA, eB);
        const total = prevState.cost + segmentCost('ramp', eA, eB, exists);
        if (!bestEnd || total < bestEnd.cost) {
          bestEnd = {
            entryElev,
            cost: total,
            endRem: null,
            endSeg: {
              hexKey: endTile.key,
              portA: epA,
              portB: epB,
              elevA: eA,
              elevB: eB,
              kind: 'ramp',
              alreadyExists: exists,
            },
          };
        }
      }
    }
  }

  if (!bestEnd) {
    return emptyPlan('Cannot connect elevation or angle at cursor — retract mouse');
  }

  // Reconstruct ordered segments from step lastIdx - 1 down to 0
  const segmentsToAdd: PlannedRailSegment[] = [];
  const stepRemovals: Array<{ hexKey: string; rail: RailConnection }> = [];
  let curElev: number | null = bestEnd.entryElev;
  for (let i = lastIdx - 1; i >= 0 && curElev !== null; i--) {
    const st = dp[i].get(curElev);
    if (!st) break;
    if (st.seg) segmentsToAdd.push(st.seg);
    if (st.rem) stepRemovals.push(st.rem);
    curElev = st.prevElev;
  }
  segmentsToAdd.reverse();
  stepRemovals.reverse();
  if (bestEnd.endSeg) segmentsToAdd.push(bestEnd.endSeg);

  const segmentsToRemove: Array<{ hexKey: string; rail: RailConnection }> = [];
  if (startRem) segmentsToRemove.push(startRem);
  for (const rem of stepRemovals) {
    if (!segmentsToRemove.some((existing) => existing.hexKey === rem.hexKey)) {
      segmentsToRemove.push(rem);
    }
  }
  if (bestEnd.endRem) segmentsToRemove.push(bestEnd.endRem);

  const totalCost: ResourceCost = { cash: 0, iron: 0, timber: 0, coal: 0 };
  const counts: Record<RailKind, number> = { ...emptyCounts };
  let maxGradePercent = 0;

  for (const s of segmentsToAdd) {
    const grade = Math.round(((Math.abs(s.elevB - s.elevA) * 0.6) / Math.sqrt(3)) * 100);
    if (grade > maxGradePercent) maxGradePercent = grade;
    if (!s.alreadyExists) {
      counts[s.kind]++;
      const rc = RAIL_COSTS[s.kind];
      totalCost.cash += rc.cash;
      totalCost.iron += rc.iron;
      totalCost.timber += rc.timber;
      totalCost.coal = (totalCost.coal ?? 0) + (rc.coal ?? 0);
    }
  }
  for (const rem of segmentsToRemove) {
    const rc = RAIL_COSTS[rem.rail.kind];
    totalCost.cash = Math.max(0, totalCost.cash - rc.cash);
    totalCost.iron = Math.max(0, totalCost.iron - rc.iron);
    totalCost.timber = Math.max(0, totalCost.timber - rc.timber);
    totalCost.coal = Math.max(0, (totalCost.coal ?? 0) - (rc.coal ?? 0));
  }

  return {
    valid: segmentsToAdd.length > 0,
    segmentsToAdd,
    segmentsToRemove: segmentsToRemove.length > 0 ? segmentsToRemove : undefined,
    totalCost,
    maxGradePercent,
    counts,
    endEntryPort: endInPort,
    endEntryElev: bestEnd.entryElev,
  };
}

/**
 * Interactive Follow-Mouse step updater:
 * - Hovering any previously visited hex retracts the chain back to that hex (erasing wrong turns).
 * - Moving to an adjacent hex appends if valid, or holds the valid tail with a warning.
 * - Sweeping fast across 2–3 hexes fills the short gap deterministically along valid rail geometry.
 */
export function stepFollowMouseTrack(
  state: GameState,
  currentHexes: string[],
  hoveredHexKey: string,
  preferGentleGrades = true
): FollowTrackStepResult {
  const planFor = (hexes: string[]): TrackPlanResult | null =>
    hexes.length >= 2 ? buildExactHexChainPlan(state, hexes, preferGentleGrades) : null;

  const hoveredTile = state.tiles[hoveredHexKey];
  if (!hoveredTile) {
    return { hexes: currentHexes, plan: planFor(currentHexes) };
  }

  if (currentHexes.length === 0) {
    return { hexes: [hoveredHexKey], plan: null };
  }

  // Retract-to-erase when cursor pulls back over an already-drawn hex
  const existingIdx = currentHexes.indexOf(hoveredHexKey);
  if (existingIdx !== -1) {
    if (existingIdx === currentHexes.length - 1) {
      return { hexes: currentHexes, plan: planFor(currentHexes) };
    }
    const retracted = currentHexes.slice(0, existingIdx + 1);
    return { hexes: retracted, plan: planFor(retracted) };
  }

  const tailKey = currentHexes[currentHexes.length - 1];
  const tailTile = state.tiles[tailKey];
  if (!tailTile) {
    return { hexes: currentHexes, plan: planFor(currentHexes) };
  }

  const dist = hexDistance(tailTile.q, tailTile.r, hoveredTile.q, hoveredTile.r);
  if (dist === 1) {
    const nextHexes = [...currentHexes, hoveredHexKey];
    const nextPlan = buildExactHexChainPlan(state, nextHexes, preferGentleGrades);
    if (nextPlan.valid) {
      return { hexes: nextHexes, plan: nextPlan };
    }
    return {
      hexes: currentHexes,
      plan: planFor(currentHexes),
      warning: nextPlan.reason ?? 'Blocked',
    };
  }

  if (dist >= 2 && dist <= 3) {
    // Fill a fast mouse skip smoothly over 2..3 hexes (max depth = dist + 1)
    const occupied = new Set(currentHexes);
    let tailInPort = -1;
    if (currentHexes.length >= 2) {
      const prevTile = state.tiles[currentHexes[currentHexes.length - 2]];
      const nb = prevTile
        ? hexNeighbors(tailTile.q, tailTile.r).find((n) => n.key === prevTile.key)
        : undefined;
      if (nb) tailInPort = nb.port;
    }

    const maxDepth = dist + 1;
    interface BfsChain {
      path: string[];
      lastInPort: number;
      penalty: number;
    }
    let frontier: BfsChain[] = [{ path: [], lastInPort: tailInPort, penalty: 0 }];
    const visitedAtDepth = new Set<string>();

    for (let depth = 1; depth <= maxDepth; depth++) {
      const nextFrontier: BfsChain[] = [];
      const matchingCandidates: Array<{ hexes: string[]; plan: TrackPlanResult; penalty: number }> = [];

      for (const item of frontier) {
        const curKey = item.path.length > 0 ? item.path[item.path.length - 1] : tailKey;
        const curTile = state.tiles[curKey];
        if (!curTile) continue;

        const neighbors = hexNeighbors(curTile.q, curTile.r).slice().sort((a, b) => {
          const da = hexDistance(a.q, a.r, hoveredTile.q, hoveredTile.r);
          const db = hexDistance(b.q, b.r, hoveredTile.q, hoveredTile.r);
          return da - db;
        });

        for (const nb of neighbors) {
          if (occupied.has(nb.key) || item.path.includes(nb.key)) continue;
          const nbTile = state.tiles[nb.key];
          if (!nbTile) continue;
          const nbBld = nbTile.buildingId ? state.buildings[nbTile.buildingId] : null;
          if (nbBld && !BUILDING_SPECS[nbBld.type].trackMounted) continue;
          if (item.lastInPort !== -1 && !isValidRailPair(item.lastInPort, nb.port)) continue;

          const newPath = [...item.path, nb.key];
          const resPen = nb.key !== hoveredHexKey && nbTile.resource !== 'none' ? 10 : 0;
          if (nb.key === hoveredHexKey) {
            const candHexes = [...currentHexes, ...newPath];
            const candPlan = buildExactHexChainPlan(state, candHexes, preferGentleGrades);
            if (candPlan.valid) {
              matchingCandidates.push({
                hexes: candHexes,
                plan: candPlan,
                penalty: item.penalty + resPen,
              });
            }
          } else if (depth < maxDepth) {
            const vKey = `${nb.key}:${oppositePort(nb.port)}`;
            if (!visitedAtDepth.has(vKey)) {
              visitedAtDepth.add(vKey);
              nextFrontier.push({
                path: newPath,
                lastInPort: oppositePort(nb.port),
                penalty: item.penalty + resPen,
              });
            }
          }
        }
      }

      if (matchingCandidates.length > 0) {
        matchingCandidates.sort((a, b) => a.penalty - b.penalty);
        return {
          hexes: matchingCandidates[0].hexes,
          plan: matchingCandidates[0].plan,
        };
      }
      frontier = nextFrontier;
    }

    return {
      hexes: currentHexes,
      plan: planFor(currentHexes),
      warning: 'Route blocked — trace around obstacle',
    };
  }

  return {
    hexes: currentHexes,
    plan: planFor(currentHexes),
    warning: 'Move cursor smoothly along hexes (or press M for Auto)',
  };
}

export interface AutoConnectPlan {
  plan: TrackPlanResult;
  fromHexKey: string;
  targetHexKey: string;
}

/**
 * Returns the set of all hex keys reachable by continuous track connections
 * starting from Central Railworks (matching ports and elevations across boundaries).
 */
export function getRailworksConnectedHexes(state: GameState): Set<string> {
  const visited = new Set<string>();
  const rwKey = state.buildings[state.railworksId]?.hexKey;
  const seeds: string[] = [];

  if (rwKey && state.tiles[rwKey]) {
    const rwTile = state.tiles[rwKey];
    if (rwTile.rails.length > 0) {
      visited.add(rwKey);
      seeds.push(rwKey);
    }
    // Also seed from any tracked station/rail directly adjacent to the starter hub (e.g., Millbrook Station)
    for (const nb of hexNeighbors(rwTile.q, rwTile.r)) {
      const nbTile = state.tiles[nb.key];
      if (nbTile && nbTile.rails.length > 0) {
        seeds.push(nb.key);
        visited.add(nb.key);
      }
    }
  }

  // If starter town still has no adjacent track, seed from any built Depot or Train Stop with track
  if (seeds.length === 0) {
    for (const bld of Object.values(state.buildings)) {
      if ((bld.type === 'depot' || bld.type === 'train_stop') && (state.tiles[bld.hexKey]?.rails.length ?? 0) > 0) {
        seeds.push(bld.hexKey);
        visited.add(bld.hexKey);
      }
    }
  }

  const queue: string[] = [...seeds];
  while (queue.length > 0) {
    const curKey = queue.shift()!;
    const tile = state.tiles[curKey];
    if (!tile) continue;

    for (const r of tile.rails) {
      for (const [port, elev] of [
        [r.portA, r.elevA],
        [r.portB, r.elevB],
      ] as const) {
        const nb = hexNeighbors(tile.q, tile.r)[port];
        if (!nb || visited.has(nb.key)) continue;
        const nbTile = state.tiles[nb.key];
        if (!nbTile || nbTile.rails.length === 0) continue;
        const opp = oppositePort(port);
        const linked = nbTile.rails.some(
          (nr) =>
            (nr.portA === opp && Math.abs(nr.elevA - elev) < 0.01) ||
            (nr.portB === opp && Math.abs(nr.elevB - elev) < 0.01)
        );
        if (linked) {
          visited.add(nb.key);
          queue.push(nb.key);
        }
      }
    }
  }

  return visited;
}

function leavesValidStopHex(destTile: HexTile, plan: TrackPlanResult): boolean {
  if (destTile.elevation < 1 || destTile.buildingId) return false;
  const removedOnDest = (plan.segmentsToRemove ?? []).filter((r) => r.hexKey === destTile.key);
  const remaining = destTile.rails.filter(
    (r) =>
      !removedOnDest.some(
        (rem) =>
          rem.rail.portA === r.portA &&
          rem.rail.portB === r.portB &&
          Math.abs(rem.rail.elevA - r.elevA) < 0.01 &&
          Math.abs(rem.rail.elevB - r.elevB) < 0.01
      )
  );
  const addedNew = plan.segmentsToAdd.filter((s) => s.hexKey === destTile.key && !s.alreadyExists);
  const resultingKinds = [...remaining.map((r) => r.kind), ...addedNew.map((s) => s.kind)];
  return resultingKinds.length === 1 && resultingKinds[0] === 'flat';
}

/**
 * Finds the lowest-cost automatic track connection from the Railworks network
 * to `targetHexKey` (or an adjacent stop-ready flat hex for Mines, Camps, Pumps, and Towns).
 */
export function planAutoConnectToHex(
  state: GameState,
  targetHexKey: string,
  preferGentleGrades = true
): AutoConnectPlan | null {
  const targetTile = state.tiles[targetHexKey];
  if (!targetTile) return null;

  const rwHexes = getRailworksConnectedHexes(state);
  const targetBld = targetTile.buildingId ? state.buildings[targetTile.buildingId] : null;
  const needsAdjacentFlatStop = Boolean(
    (targetBld && !BUILDING_SPECS[targetBld.type].trackMounted) ||
      (!targetBld && targetTile.rails.length === 0 && targetTile.resource !== 'none')
  );

  let destinations: Array<{ key: string; priority: number }> = [];
  if (needsAdjacentFlatStop) {
    for (const nb of hexNeighbors(targetTile.q, targetTile.r)) {
      const nbTile = state.tiles[nb.key];
      if (!nbTile || nbTile.elevation < 1 || nbTile.buildingId) continue;
      if (nbTile.rails.length === 1 && nbTile.rails[0].kind === 'flat' && !rwHexes.has(nb.key)) {
        destinations.push({ key: nb.key, priority: 0 });
      } else if (nbTile.rails.length === 0) {
        destinations.push({ key: nb.key, priority: 1 });
      }
    }
    destinations.sort((a, b) => a.priority - b.priority);
  } else {
    if (targetBld && rwHexes.has(targetHexKey)) return null;
    if (targetBld && !BUILDING_SPECS[targetBld.type].trackMounted) return null;
    if (!targetBld && targetTile.rails.length > 0 && rwHexes.has(targetHexKey)) return null;
    destinations = [{ key: targetHexKey, priority: 0 }];
  }

  if (destinations.length === 0) return null;
  const destSet = new Set(destinations.map((d) => d.key));

  const hasOpenTip = (t: HexTile): boolean =>
    t.rails.some((r) => !isHexPortLinked(state, t, r.portA, r.elevA) || !isHexPortLinked(state, t, r.portB, r.elevB));

  let rawSources = Array.from(rwHexes).filter((k) => {
    const t = state.tiles[k];
    return Boolean(t && t.rails.length > 0 && !destSet.has(k));
  });
  if (rawSources.length === 0) {
    rawSources = Object.keys(state.tiles).filter((k) => state.tiles[k].rails.length > 0 && !destSet.has(k));
  }
  if (rawSources.length === 0) return null;

  const sources = rawSources
    .map((key) => {
      const tile = state.tiles[key]!;
      const dist = hexDistance(tile.q, tile.r, targetTile.q, targetTile.r);
      const tipBonus = hasOpenTip(tile) ? 0.5 : 0;
      return { key, tile, dist, score: dist - tipBonus };
    })
    .filter((s) => s.dist <= 16)
    .sort((a, b) => a.score - b.score)
    .slice(0, 4);

  if (sources.length === 0) return null;

  const pairs: Array<{ src: string; dest: string; orderScore: number }> = [];
  for (const s of sources) {
    for (const d of destinations) {
      const dTile = state.tiles[d.key]!;
      const dist = hexDistance(s.tile.q, s.tile.r, dTile.q, dTile.r);
      const tipBonus = hasOpenTip(s.tile) ? 0.5 : 0;
      const resPen = needsAdjacentFlatStop && dTile.resource !== 'none' ? 3 : 0;
      pairs.push({
        src: s.key,
        dest: d.key,
        orderScore: d.priority * 2 + dist + resPen - tipBonus,
      });
    }
  }
  pairs.sort((a, b) => a.orderScore - b.orderScore);

  let best: AutoConnectPlan | null = null;
  let bestScore = Infinity;
  const maxEvals = Math.min(12, pairs.length);

  for (let i = 0; i < maxEvals; i++) {
    const { src, dest } = pairs[i];
    const plan = planTrackPath(state, src, dest, preferGentleGrades, {
      avoidStubIntoHexKey: needsAdjacentFlatStop ? targetHexKey : undefined,
    });
    if (!plan.valid) continue;
    const destTile = state.tiles[dest]!;
    if (needsAdjacentFlatStop && !leavesValidStopHex(destTile, plan)) {
      continue;
    }
    let costScore =
      plan.totalCost.cash +
      plan.totalCost.iron * 4 +
      plan.totalCost.timber * 3 +
      plan.segmentsToAdd.filter((s) => !s.alreadyExists).length * 0.1;

    if (needsAdjacentFlatStop) {
      const inwardPort = hexNeighbors(destTile.q, destTile.r).find((n) => n.key === targetHexKey)?.port ?? -1;
      const destSeg =
        plan.segmentsToAdd.find((s) => s.hexKey === dest) ??
        destTile.rails[0];
      if (destSeg && inwardPort !== -1) {
        if (destSeg.portA === inwardPort || destSeg.portB === inwardPort) {
          costScore += 500;
        } else if (isStraightRailPair(destSeg.portA, destSeg.portB)) {
          costScore -= 8;
        }
      }
    }

    if (costScore < bestScore) {
      bestScore = costScore;
      best = { plan, fromHexKey: src, targetHexKey: dest };
    }
  }

  return best;
}
