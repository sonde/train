import { getStationParallelTracks } from './economy';
import { hexNeighbors, oppositePort } from './hex';
import { BUILDING_SPECS, GameState, TrainState } from './types';

export function getStationLaneOffsets(parallelTracks: number): number[] {
  if (parallelTracks >= 3) return [-0.23, 0, 0.23];
  if (parallelTracks === 2) return [-0.175, 0.175];
  return [0];
}

export function stationLaneWeight(t: number): number {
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
  if (!tile || !tile.buildingId) return false;
  const bld = state.buildings[tile.buildingId];
  return Boolean(bld && BUILDING_SPECS[bld.type].trackMounted);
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
  hexKey: string
): number {
  const tracks = getStationParallelTracks(state, hexKey);
  if (tracks <= 1) return 0;
  const bId = index.hexToBlock.get(hexKey);
  const occupants = bId ? (occ.blockTrains.get(bId) ?? []).filter((o) => o.trainId !== trainId) : [];
  const usedLanes = new Set<number>(occupants.map((o) => o.lane ?? 0));
  for (let lane = 0; lane < tracks; lane++) {
    if (!usedLanes.has(lane)) return lane;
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
  if (occupants.length === 0) return true;

  if (nextBlk.kind === 'junction') {
    return false;
  }

  if (nextBlk.kind === 'station') {
    const parallelTracks = getStationParallelTracks(state, nextHexKey);
    // Multi-track parallel stations allow concurrent arrivals, passing, and overtaking on distinct open lanes!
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
        if (safeFollow) return true;
      }
    }
  }

  // Opposing traffic or close headway: single-track corridor remains exclusive
  return false;
}
