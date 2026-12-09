import { getStationParallelTracks } from './economy';
import { hexNeighbors, oppositePort } from './hex';
import { BUILDING_SPECS, GameState, TrainState } from './types';

export function getStationLaneOffsets(parallelTracks: number): number[] {
  if (parallelTracks >= 3) return [-0.23, 0, 0.23];
  if (parallelTracks === 2) return [-0.175, 0.175];
  return [0];
}

export function stationLaneWeight(t: number): number {
  return stationRailLaneWeight(t, false, false);
}

export function stationRailLaneWeight(t: number, fullAtA: boolean, fullAtB: boolean): number {
  if (fullAtA && fullAtB) return 1;
  if (!fullAtA && !fullAtB) {
    const edge = 0.24;
    if (t <= 0 || t >= 1) return 0;
    if (t < edge) {
      const u = t / edge;
      return u * u * (3 - 2 * u);
    }
    if (t > 1 - edge) {
      const u = (1 - t) / edge;
      return u * u * (3 - 2 * u);
    }
    return 1;
  }
  const throat = 0.55;
  if (!fullAtA) {
    if (t <= 0) return 0;
    if (t >= throat) return 1;
    const u = t / throat;
    return u * u * (3 - 2 * u);
  }
  if (t >= 1) return 0;
  if (t <= 1 - throat) return 1;
  const u = (1 - t) / throat;
  return u * u * (3 - 2 * u);
}

export interface RailParallelLayout {
  parallelTracks: 1 | 2 | 3;
  fullAtA: boolean;
  fullAtB: boolean;
  laneSign: 1 | -1;
  isApproachHex: boolean;
  stationHexKey?: string;
}

function canHexCarryParallelApproach(state: GameState, hexKey: string): boolean {
  const tile = state.tiles[hexKey];
  if (!tile || tile.rails.length !== 1 || tile.rails[0].kind !== 'flat') return false;
  if (!tile.buildingId) return true;
  const bld = state.buildings[tile.buildingId];
  return Boolean(bld && (bld.type === 'train_stop' || bld.type === 'signal_box'));
}

function getStationRailLaneSign(state: GameState, stationHexKey: string, portA: number, portB: number): 1 | -1 {
  const tile = state.tiles[stationHexKey];
  if (!tile || tile.rails.length <= 1) return 1;
  const primary = tile.rails[0];
  const ca = Math.min(portA, portB);
  const cb = Math.max(portA, portB);
  if (primary.portA === ca && primary.portB === cb) return 1;
  if (ca === primary.portB || cb === primary.portA) return -1;
  return 1;
}

/**
 * Computes the parallel track count, smooth turnout endpoint flags, and canonical lateral lane sign
 * for any rail segment on a multi-track station OR on the approach/departure hexes directly before and after it.
 */
export function getRailParallelLayout(
  state: GameState,
  hexKey: string,
  rawPortA: number,
  rawPortB: number
): RailParallelLayout {
  const tile = state.tiles[hexKey];
  if (!tile || tile.rails.length === 0) {
    return { parallelTracks: 1, fullAtA: false, fullAtB: false, laneSign: 1, isApproachHex: false };
  }
  const ca = Math.min(rawPortA, rawPortB);
  const cb = Math.max(rawPortA, rawPortB);
  const rail = tile.rails.find(
    (r) => (r.portA === ca && r.portB === cb) || (r.portA === cb && r.portB === ca)
  );
  if (!rail || rail.kind !== 'flat') {
    return { parallelTracks: 1, fullAtA: false, fullAtB: false, laneSign: 1, isApproachHex: false };
  }

  const nbs = hexNeighbors(tile.q, tile.r);
  const directStationPar = getStationParallelTracks(state, hexKey);
  const directDoubleTrack: 1 | 2 =
    tile.doubleTrack && tile.rails.length === 1 && rail.kind === 'flat' ? 2 : 1;
  const directPar = (directStationPar >= 2 ? directStationPar : directDoubleTrack) as 1 | 2 | 3;

  // Case 1: Tile itself is a multi-track station (2 or 3 parallel tracks) OR a Double-Track mainline hex (2 parallel tracks)
  if (directPar >= 2) {
    const checkNeighborParallel = (port: number, elev: number): boolean => {
      const nb = nbs[port];
      if (!nb) return false;
      const nbTile = state.tiles[nb.key];
      if (!nbTile || nbTile.rails.length === 0) return false;
      const opp = oppositePort(port);
      const nbDirectStation = getStationParallelTracks(state, nb.key);
      const nbDirectDouble = nbTile.doubleTrack && nbTile.rails.length === 1 && nbTile.rails[0].kind === 'flat' ? 2 : 1;
      const nbDirect = Math.max(nbDirectStation, nbDirectDouble);
      if (nbDirect >= 2) {
        return nbTile.rails.some(
          (nr) =>
            nr.kind === 'flat' &&
            ((nr.portA === opp && Math.abs(nr.elevA - elev) < 0.01) ||
              (nr.portB === opp && Math.abs(nr.elevB - elev) < 0.01))
        );
      }
      // Only multi-track stations auto-extend parallel tracks onto adjacent single-track approach hexes
      if (directStationPar < 2) return false;
      if (!canHexCarryParallelApproach(state, nb.key)) return false;
      const nr = nbTile.rails[0];
      return (
        (nr.portA === opp && Math.abs(nr.elevA - elev) < 0.01) ||
        (nr.portB === opp && Math.abs(nr.elevB - elev) < 0.01)
      );
    };

    const fullAtA = checkNeighborParallel(rail.portA, rail.elevA);
    const fullAtB = checkNeighborParallel(rail.portB, rail.elevB);
    const laneSign = getStationRailLaneSign(state, hexKey, rail.portA, rail.portB);
    return {
      parallelTracks: directPar,
      fullAtA,
      fullAtB,
      laneSign,
      isApproachHex: false,
      stationHexKey: directStationPar >= 2 ? hexKey : undefined,
    };
  }

  // Case 2: Non-station flat hex directly before or after a multi-track station
  if (!canHexCarryParallelApproach(state, hexKey)) {
    return { parallelTracks: 1, fullAtA: false, fullAtB: false, laneSign: 1, isApproachHex: false };
  }

  const checkEndStation = (
    port: number,
    elev: number,
    isPortAOnThisTile: boolean
  ): { par: 1 | 2 | 3; sign: 1 | -1; stationKey?: string } => {
    const nb = nbs[port];
    if (!nb) return { par: 1, sign: 1 };
    const nbPar = getStationParallelTracks(state, nb.key);
    if (nbPar < 2) return { par: 1, sign: 1 };
    const nbTile = state.tiles[nb.key];
    if (!nbTile) return { par: 1, sign: 1 };
    const opp = oppositePort(port);
    const matchRail = nbTile.rails.find(
      (nr) =>
        nr.kind === 'flat' &&
        ((nr.portA === opp && Math.abs(nr.elevA - elev) < 0.01) ||
          (nr.portB === opp && Math.abs(nr.elevB - elev) < 0.01))
    );
    if (!matchRail) return { par: 1, sign: 1 };
    const isPortAOnStation = matchRail.portA === opp;
    const stationSign = getStationRailLaneSign(state, nb.key, matchRail.portA, matchRail.portB);
    // If both rails treat the shared edge as portA (or both as portB), canonical tangents oppose -> flip sign!
    const boundaryFlip: 1 | -1 = isPortAOnThisTile === isPortAOnStation ? -1 : 1;
    return {
      par: nbPar,
      sign: (stationSign * boundaryFlip) as 1 | -1,
      stationKey: nb.key,
    };
  };

  const endA = checkEndStation(rail.portA, rail.elevA, true);
  const endB = checkEndStation(rail.portB, rail.elevB, false);
  if (endA.par >= 2 || endB.par >= 2) {
    const par = (endA.par >= 2 && endB.par >= 2 ? Math.min(endA.par, endB.par) : Math.max(endA.par, endB.par)) as
      | 1
      | 2
      | 3;
    const laneSign = endA.par >= endB.par ? endA.sign : endB.sign;
    const stationHexKey = endA.par >= endB.par ? endA.stationKey : endB.stationKey;
    return {
      parallelTracks: par,
      fullAtA: endA.par >= 2,
      fullAtB: endB.par >= 2,
      laneSign,
      isApproachHex: true,
      stationHexKey,
    };
  }

  return { parallelTracks: 1, fullAtA: false, fullAtB: false, laneSign: 1, isApproachHex: false };
}

export function getHexParallelTracks(state: GameState, hexKey: string): 1 | 2 | 3 {
  const direct = getStationParallelTracks(state, hexKey);
  if (direct >= 2) return direct;
  const tile = state.tiles[hexKey];
  if (!tile || tile.rails.length !== 1) return 1;
  if (tile.doubleTrack && tile.rails[0].kind === 'flat') return 2;
  const r = tile.rails[0];
  return getRailParallelLayout(state, hexKey, r.portA, r.portB).parallelTracks;
}

/**
 * Returns the canonical lane index corresponding to the train's right-hand track in travel direction
 * (inPort -> outPort), enabling seamless continuous right-hand double-track running across straights & curves!
 */
export function getTravelRightLane(
  state: GameState,
  hexKey: string,
  inPort: number,
  outPort: number,
  tracks: number
): number {
  if (tracks <= 1) return 0;
  const layout = getRailParallelLayout(state, hexKey, inPort, outPort);
  const canonSign = (inPort < outPort ? 1 : -1) * layout.laneSign;
  // Offsets are ordered negative -> positive along canonical right vector:
  // If canonSign > 0, travel right === canonical right (+offset -> highest lane index).
  // If canonSign < 0, travel right === -canonical right (-offset -> lane 0).
  return canonSign > 0 ? tracks - 1 : 0;
}

export function isSafePassingHex(state: GameState, hexKey: string): boolean {
  if (getHexParallelTracks(state, hexKey) >= 2) return true;
  const tile = state.tiles[hexKey];
  if (!tile?.buildingId) return false;
  const bld = state.buildings[tile.buildingId];
  return Boolean(bld && (bld.type === 'train_stop' || bld.type === 'railworks' || bld.type === 'depot'));
}

export type BlockKind = 'junction' | 'station' | 'corridor';

export interface SignalBlock {
  id: string;
  kind: BlockKind;
  hexKeys: string[];
  orderedIndex: Map<string, number>;
}

export interface SignalIndex {
  blocks: Map<string, SignalBlock>;
  hexToBlock: Map<string, string>;
}

function isStationHex(state: GameState, key: string): boolean {
  const tile = state.tiles[key];
  if (!tile) return false;
  if (tile.buildingId) {
    const bld = state.buildings[tile.buildingId];
    if (bld && BUILDING_SPECS[bld.type].trackMounted) return true;
  }
  // Approach/departure parallel tracks right before & after a multi-track station form multi-lane blocks too!
  return getHexParallelTracks(state, key) >= 2;
}

function isJunctionHex(state: GameState, key: string): boolean {
  const tile = state.tiles[key];
  if (!tile) return false;
  return tile.rails.length > 1;
}

export function buildSignalBlocks(state: GameState): SignalIndex {
  const blocks = new Map<string, SignalBlock>();
  const hexToBlock = new Map<string, string>();
  let blockCounter = 1;

  // 1. Station and Junction single-hex blocks
  for (const tile of Object.values(state.tiles)) {
    if (tile.rails.length === 0) continue;
    if (isStationHex(state, tile.key)) {
      const id = `blk_${blockCounter++}`;
      const map = new Map<string, number>([[tile.key, 0]]);
      blocks.set(id, { id, kind: 'station', hexKeys: [tile.key], orderedIndex: map });
      hexToBlock.set(tile.key, id);
    } else if (isJunctionHex(state, tile.key)) {
      const id = `blk_${blockCounter++}`;
      const map = new Map<string, number>([[tile.key, 0]]);
      blocks.set(id, { id, kind: 'junction', hexKeys: [tile.key], orderedIndex: map });
      hexToBlock.set(tile.key, id);
    }
  }

  // 2. Group contiguous single-rail non-station hexes into CorridorBlocks
  for (const tile of Object.values(state.tiles)) {
    if (tile.rails.length !== 1 || hexToBlock.has(tile.key)) continue;

    // Walk in both directions from tile to build an ordered chain
    const walkChain = (startKey: string, startOutPort: number): string[] => {
      const chain: string[] = [];
      let curKey = startKey;
      let outPort = startOutPort;
      const seen = new Set<string>([tile.key]);

      while (true) {
        const curTile = state.tiles[curKey];
        if (!curTile) break;
        const nb = hexNeighbors(curTile.q, curTile.r)[outPort];
        if (!nb) break;
        const nextTile = state.tiles[nb.key];
        if (!nextTile || nextTile.rails.length !== 1 || hexToBlock.has(nextTile.key) || seen.has(nextTile.key)) {
          break;
        }
        const entryPort = oppositePort(outPort);
        const rail = nextTile.rails[0];
        if (rail.portA !== entryPort && rail.portB !== entryPort) break;
        seen.add(nextTile.key);
        chain.push(nextTile.key);
        curKey = nextTile.key;
        outPort = rail.portA === entryPort ? rail.portB : rail.portA;
      }
      return chain;
    };

    const r0 = tile.rails[0];
    const sideA = walkChain(tile.key, r0.portA).reverse();
    const sideB = walkChain(tile.key, r0.portB);
    const ordered = [...sideA, tile.key, ...sideB];

    const id = `blk_${blockCounter++}`;
    const orderedIndex = new Map<string, number>();
    ordered.forEach((k, idx) => {
      orderedIndex.set(k, idx);
      hexToBlock.set(k, id);
    });
    blocks.set(id, { id, kind: 'corridor', hexKeys: ordered, orderedIndex });
  }

  return { blocks, hexToBlock };
}

export interface BlockOccupant {
  trainId: string;
  dir: number;
  idx: number;
  progress: number;
  lane?: number;
}

export interface BlockOccupancy {
  blockTrains: Map<string, BlockOccupant[]>;
}

function getTrainCorridorDirection(state: GameState, train: TrainState, block: SignalBlock): number {
  const curIdx = block.orderedIndex.get(train.lastHexKey);
  if (curIdx === undefined) return 0;
  const nextStep = train.path[train.pathIndex + 1];
  if (nextStep) {
    const nextIdx = block.orderedIndex.get(nextStep.hexKey);
    if (nextIdx !== undefined) return Math.sign(nextIdx - curIdx);
  }
  const prevStep = train.trail[0];
  if (prevStep) {
    const prevIdx = block.orderedIndex.get(prevStep.hexKey);
    if (prevIdx !== undefined) return Math.sign(curIdx - prevIdx);
  }
  const curTile = state.tiles[train.lastHexKey];
  if (curTile) {
    if (train.lastOutPort >= 0) {
      const outNb = hexNeighbors(curTile.q, curTile.r)[train.lastOutPort];
      const outIdx = outNb ? block.orderedIndex.get(outNb.key) : undefined;
      if (outIdx !== undefined) return Math.sign(outIdx - curIdx);
    }
    if (train.lastInPort >= 0) {
      const inNb = hexNeighbors(curTile.q, curTile.r)[train.lastInPort];
      const inIdx = inNb ? block.orderedIndex.get(inNb.key) : undefined;
      if (inIdx !== undefined) return Math.sign(curIdx - inIdx);
    }
  }
  return 1;
}

export function computeBlockOccupancy(state: GameState, index: SignalIndex): BlockOccupancy {
  const blockTrains = new Map<string, BlockOccupant[]>();

  for (const train of Object.values(state.trains)) {
    if (train.parkedInYard) continue;
    const bId = index.hexToBlock.get(train.lastHexKey);
    const headBlock = bId ? index.blocks.get(bId) : undefined;
    if (bId && headBlock) {
      const list = blockTrains.get(bId) ?? [];
      list.push({
        trainId: train.id,
        dir: headBlock.kind === 'corridor' ? getTrainCorridorDirection(state, train, headBlock) : 0,
        idx: headBlock.orderedIndex.get(train.lastHexKey) ?? 0,
        progress: train.segProgress,
        lane: headBlock.kind === 'station' ? (train.platformLane ?? 0) : undefined,
      });
      blockTrains.set(bId, list);
    }

    // If train is already stopped/loading/waiting inside a station block, its wagons have cleared adjacent corridors
    const parkedInStation = headBlock?.kind === 'station' && train.status !== 'running';
    if (parkedInStation) continue;

    // Also reserve trailing wagon hexes if inside a junction or corridor
    for (const tr of train.trail.slice(0, Math.min(2, train.trail.length))) {
      const tbId = index.hexToBlock.get(tr.hexKey);
      if (!tbId || tbId === bId) continue;
      const blk = index.blocks.get(tbId)!;
      if (blk.kind === 'station') continue;
      const list = blockTrains.get(tbId) ?? [];
      if (!list.some((x) => x.trainId === train.id)) {
        list.push({
          trainId: train.id,
          dir: blk.kind === 'corridor' ? getTrainCorridorDirection(state, train, blk) : 0,
          idx: blk.orderedIndex.get(tr.hexKey) ?? 0,
          progress: 0.5,
        });
        blockTrains.set(tbId, list);
      }
    }
  }

  return { blockTrains };
}

export function pickFreeStationLane(
  state: GameState,
  index: SignalIndex,
  occ: BlockOccupancy,
  trainId: string,
  hexKey: string,
  preferredLane?: number,
  travelInPort?: number,
  travelOutPort?: number
): number {
  const tracks = getHexParallelTracks(state, hexKey);
  if (tracks <= 1) return 0;
  const bId = index.hexToBlock.get(hexKey);
  const occupants = bId ? (occ.blockTrains.get(bId) ?? []).filter((o) => o.trainId !== trainId) : [];
  const usedHere = new Set<number>(occupants.map((o) => o.lane ?? 0));

  // On Double-Track mainline hexes (non-station), strongly prefer right-hand running so opposing trains
  // seamlessly pass side-by-side around straights and curves with zero lane-swapping!
  const tile = state.tiles[hexKey];
  const r0 = tile?.rails[0];
  const layout = r0 ? getRailParallelLayout(state, hexKey, r0.portA, r0.portB) : null;
  const isDoubleMainline = Boolean(tile?.doubleTrack && !tile.buildingId);
  const rightLane =
    travelInPort !== undefined && travelOutPort !== undefined
      ? getTravelRightLane(state, hexKey, travelInPort, travelOutPort, tracks)
      : undefined;

  if (isDoubleMainline && rightLane !== undefined && !usedHere.has(rightLane)) {
    return rightLane;
  }

  // If entering an approach hex before a multi-track station, also look ahead into the station hex
  // so arriving trains already steer into an open passing lane before reaching the platform!
  const usedAhead = new Set<number>();
  if (layout?.isApproachHex && layout.stationHexKey) {
    const stBlkId = index.hexToBlock.get(layout.stationHexKey);
    const stOcc = stBlkId ? (occ.blockTrains.get(stBlkId) ?? []).filter((o) => o.trainId !== trainId) : [];
    for (const o of stOcc) usedAhead.add(o.lane ?? 0);
  }

  // 1. Prefer right-hand lane or keeping the train's current lane if free both here and in the station ahead
  const candidates: number[] = [];
  if (preferredLane !== undefined && preferredLane >= 0 && preferredLane < tracks) candidates.push(preferredLane);
  if (rightLane !== undefined && !candidates.includes(rightLane)) candidates.push(rightLane);
  for (let lane = 0; lane < tracks; lane++) {
    if (!candidates.includes(lane)) candidates.push(lane);
  }

  for (const lane of candidates) {
    if (!usedHere.has(lane) && !usedAhead.has(lane)) return lane;
  }
  for (const lane of candidates) {
    if (!usedHere.has(lane)) return lane;
  }
  return occupants.length % tracks;
}

export function reserveBlockForTrain(
  index: SignalIndex,
  occ: BlockOccupancy,
  trainId: string,
  hexKey: string,
  dir = 0,
  lane?: number
): void {
  const bId = index.hexToBlock.get(hexKey);
  if (!bId) return;
  const blk = index.blocks.get(bId);
  if (!blk) return;
  const list = occ.blockTrains.get(bId) ?? [];
  const existing = list.find((o) => o.trainId === trainId);
  if (!existing) {
    list.push({
      trainId,
      dir,
      idx: blk.orderedIndex.get(hexKey) ?? 0,
      progress: 0,
      lane,
    });
    occ.blockTrains.set(bId, list);
  } else if (lane !== undefined) {
    existing.lane = lane;
  }
}

export function getSameDirectionCorridorLeader(
  state: GameState,
  index: SignalIndex,
  occ: BlockOccupancy,
  train: TrainState,
  nextHexKey?: string
): { leader: TrainState; distHexes: number } | null {
  const curBlockId = index.hexToBlock.get(train.lastHexKey);
  if (!curBlockId) return null;
  const blk = index.blocks.get(curBlockId);
  if (!blk || blk.kind !== 'corridor') return null;

  const myIdx = blk.orderedIndex.get(train.lastHexKey);
  if (myIdx === undefined) return null;
  const nextIdx = nextHexKey ? blk.orderedIndex.get(nextHexKey) : undefined;
  const myDir = nextIdx !== undefined ? Math.sign(nextIdx - myIdx) : getTrainCorridorDirection(state, train, blk);
  if (myDir === 0) return null;

  let closest: { leader: TrainState; distHexes: number } | null = null;
  for (const other of occ.blockTrains.get(curBlockId) ?? []) {
    if (other.trainId === train.id) continue;
    if (other.dir !== myDir) continue;
    const dist = (other.idx - myIdx) * myDir + (other.progress - train.segProgress) * myDir;
    if (dist > 0 && (!closest || dist < closest.distHexes)) {
      const lt = state.trains[other.trainId];
      if (lt && !lt.parkedInYard) {
        closest = { leader: lt, distHexes: dist };
      }
    }
  }
  return closest;
}

export function canTrainEnterHex(
  state: GameState,
  index: SignalIndex,
  occ: BlockOccupancy,
  train: TrainState,
  nextHexKey: string,
  lookaheadDir?: number
): boolean {
  const curBlockId = index.hexToBlock.get(train.lastHexKey);
  const nextBlockId = index.hexToBlock.get(nextHexKey);
  if (!nextBlockId) return true;
  if (nextBlockId === curBlockId) {
    // Same block: check safe headway inside corridor
    const blk = index.blocks.get(nextBlockId)!;
    if (blk.kind === 'corridor') {
      const occupants = (occ.blockTrains.get(nextBlockId) ?? []).filter((o) => o.trainId !== train.id);
      const myIdx = blk.orderedIndex.get(train.lastHexKey) ?? 0;
      const nextIdx = blk.orderedIndex.get(nextHexKey) ?? myIdx;
      const dir = Math.sign(nextIdx - myIdx) || lookaheadDir || 1;
      for (const other of occupants) {
        if (other.dir !== 0 && other.dir !== dir) return false;
        const dist = (other.idx - myIdx) * dir + (other.progress - train.segProgress) * dir;
        if (dist > 0 && dist < 1.35) return false;
      }
    }
    return true;
  }

  const nextBlk = index.blocks.get(nextBlockId)!;
  const occupants = (occ.blockTrains.get(nextBlockId) ?? []).filter((o) => o.trainId !== train.id);

  // Chain-Signal Stretch Lookahead: before leaving a safe passing point onto a single-track stretch,
  // OR before entering a junction, verify that the entire single-track stretch (corridors + junctions)
  // up to the next safe passing hex (station / depot / double-track) is clear of opposing/blocking trains!
  const checkStretchClear = (): boolean => {
    const needsStretchLookahead =
      nextBlk.kind === 'junction' ||
      (nextBlk.kind === 'corridor' && isSafePassingHex(state, train.lastHexKey));
    if (!needsStretchLookahead || train.path.length === 0) return true;

    let startIdx = -1;
    for (let i = Math.max(0, train.pathIndex); i < train.path.length; i++) {
      if (train.path[i].hexKey === nextHexKey) {
        startIdx = i;
        break;
      }
    }
    if (startIdx === -1) return true;

    const checkedBlocks = new Set<string>([nextBlockId]);
    if (curBlockId) checkedBlocks.add(curBlockId);

    for (let i = startIdx + 1; i < Math.min(train.path.length, startIdx + 16); i++) {
      const st = train.path[i];
      if (isSafePassingHex(state, st.hexKey)) break;
      const bId = index.hexToBlock.get(st.hexKey);
      if (!bId || checkedBlocks.has(bId)) continue;
      checkedBlocks.add(bId);
      const blk = index.blocks.get(bId);
      if (!blk || blk.kind === 'station') break;
      const blkOcc = (occ.blockTrains.get(bId) ?? []).filter((o) => o.trainId !== train.id);
      if (blkOcc.length > 0) {
        // Stretch ahead is occupied before the next passing point — hold here so we never meet nose-to-nose!
        return false;
      }
    }
    return true;
  };

  if (occupants.length === 0) {
    return checkStretchClear();
  }

  if (nextBlk.kind === 'junction') {
    return false;
  }

  if (nextBlk.kind === 'station') {
    const parallelTracks = getHexParallelTracks(state, nextHexKey);
    // Multi-track parallel stations, double-track mainlines & approach throats allow concurrent passing/overtaking!
    if (parallelTracks >= 2 && occupants.length < parallelTracks) {
      return true;
    }
    // Allow entry so arriving trains can clear the single-track corridor while others wait/load at station
    if (occupants.length >= 4) return false;
    return occupants.every((o) => {
      const occTrain = state.trains[o.trainId];
      if (!occTrain) return true;
      return occTrain.status !== 'running';
    });
  }

  // Corridor block: keep short single-track spurs strictly 1-train exclusive;
  // on longer trunk corridors (4+ hexes), allow safe same-direction following with wide headway
  if (nextBlk.kind === 'corridor' && nextBlk.hexKeys.length >= 4) {
    const enterIdx = nextBlk.orderedIndex.get(nextHexKey);
    if (enterIdx !== undefined) {
      let enterDir = lookaheadDir ?? 0;
      if (enterDir === 0) {
        if (enterIdx === 0 && nextBlk.hexKeys.length > 1) enterDir = 1;
        else if (enterIdx === nextBlk.hexKeys.length - 1 && nextBlk.hexKeys.length > 1) enterDir = -1;
      }
      if (enterDir !== 0) {
        const safeFollow = occupants.every((o) => {
          if (o.dir !== enterDir) return false;
          const dist = (o.idx - enterIdx) * enterDir + o.progress * enterDir;
          return dist >= 2.2;
        });
        if (safeFollow) return checkStretchClear();
      }
    }
  }

  // Opposing traffic or close headway: single-track corridor remains exclusive
  return false;
}
