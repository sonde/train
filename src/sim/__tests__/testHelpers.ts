import { hexKey } from '../hex';
import { Building, GameState, TrainLine, TrainState } from '../types';
import { createNewGame, emptyStorage } from '../worldGen';

/**
 * Helper for tests that exercise an already-running network (tracks, depot, coal shuttle).
 */
export function createStarterNetworkState(seed = 4207): GameState {
  const state = createNewGame(seed);

  // Move starter Millbrook from (0,0) to (-4,4) so (0,0) hosts track-mounted Central Railworks
  const rwBld = state.buildings[state.railworksId];
  rwBld.type = 'railworks';
  rwBld.name = 'Central Railworks';
  rwBld.trackAxis = 0;
  rwBld.capacity = 800;
  rwBld.storage.ingots = 60;
  rwBld.storage.plates = 120;
  rwBld.storage.parts = 120;

  if (state.tiles['-4,4'] && !state.tiles['-4,4'].buildingId) {
    state.tiles['-4,4'].elevation = 1;
    state.tiles['-4,4'].resource = 'none';
    const millId = `bld_${state.nextId++}`;
    const mill: Building = {
      id: millId,
      type: 'town',
      hexKey: '-4,4',
      name: 'Millbrook',
      level: 1,
      storage: emptyStorage(),
      capacity: 500,
      totalDelivered: 0,
    };
    state.buildings[millId] = mill;
    state.tiles['-4,4'].buildingId = millId;
  }

  // Eastseam Coal Mine at (4,-1)
  const coalMineId = `bld_${state.nextId++}`;
  state.tiles['4,-1'].elevation = 1;
  state.tiles['4,-1'].resource = 'coal';
  state.tiles['4,-1'].resourceRichness = 1.2;
  state.buildings[coalMineId] = {
    id: coalMineId,
    type: 'coal_mine',
    hexKey: '4,-1',
    name: 'Eastseam Coal Mine',
    level: 1,
    storage: { coal: 36, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 },
    capacity: 80,
    totalDelivered: 0,
  };
  state.tiles['4,-1'].buildingId = coalMineId;

  // Eastseam Halt at (4,0)
  const coalStopId = `bld_${state.nextId++}`;
  state.buildings[coalStopId] = {
    id: coalStopId,
    type: 'train_stop',
    hexKey: '4,0',
    name: 'Eastseam Halt',
    level: 1,
    trackAxis: 0,
    storage: { coal: 16, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 },
    capacity: 90,
    totalDelivered: 0,
  };
  state.tiles['4,0'].buildingId = coalStopId;

  // Clear Railway Sleepers Yard from (1,0) so the legacy east coal test line runs along (0,0)..(4,0)
  if (state.tiles['1,0']?.buildingId) {
    delete state.buildings[state.tiles['1,0'].buildingId];
    state.tiles['1,0'].buildingId = null;
  }

  // Flat East-West rails (0,0)..(4,0)
  for (let q = 0; q <= 4; q++) {
    const k = hexKey(q, 0);
    state.tiles[k].rails.push({
      portA: 0,
      portB: 3,
      elevA: 1,
      elevB: 1,
      kind: 'flat',
      tier: 'iron',
    });
  }

  // Starter Coal Line + No. 1 Pioneer train
  const lineId = `line_${state.nextId++}`;
  const line: TrainLine = {
    id: lineId,
    name: 'Starter Coal',
    color: '#d9534f',
    stops: [
      { buildingId: coalStopId, hexKey: '4,0', action: 'load', cargoFilter: 'coal', waitMode: 'brief' },
      { buildingId: rwBld.id, hexKey: '0,0', action: 'unload', cargoFilter: 'coal', waitMode: 'brief' },
    ],
  };
  state.lines[lineId] = line;

  const trainId = `trn_${state.nextId++}`;
  const train: TrainState = {
    id: trainId,
    name: 'No. 1 Pioneer',
    locoType: 'tank_040',
    lineId,
    wagons: [
      { type: 'hopper', cargo: null, amount: 0, capacity: 20 },
      { type: 'hopper', cargo: null, amount: 0, capacity: 20 },
    ],
    boilerLevel: 1,
    tenderLevel: 1,
    coal: 38,
    maxCoal: 42,
    water: 54,
    maxWater: 60,
    speed: 1.2,
    maxSpeed: 1.55,
    status: 'running',
    waitTimer: 0,
    currentStopIndex: 0,
    path: [
      { hexKey: '1,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: Math.sqrt(3) },
      { hexKey: '2,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: Math.sqrt(3) },
      { hexKey: '3,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: Math.sqrt(3) },
      { hexKey: '4,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: Math.sqrt(3) },
    ],
    pathIndex: 0,
    segProgress: 0.35,
    trail: [{ hexKey: '0,0', inPort: 3, outPort: 0, elevIn: 1, elevOut: 1, length: Math.sqrt(3) }],
    lastHexKey: '1,0',
    lastInPort: 3,
    lastOutPort: 0,
    effort: 0.45,
    wheelAngle: 0,
  };
  state.trains[trainId] = train;

  return state;
}
