import { describe, expect, it } from 'vitest';
import { hexDistance } from '../hex';
import { STARTER_WORKSHOP_HEX, createInitialMilestones, createNewGame, emptyStorage, mulberry32 } from '../worldGen';

describe('worldGen', () => {
  it('generates deterministic PRNG sequences and empty storage', () => {
    const r1 = mulberry32(12345);
    const r2 = mulberry32(12345);
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
    expect(emptyStorage()).toEqual({ coal: 0, iron: 0, timber: 0, water: 0, ingots: 0, plates: 0, parts: 0, passengers: 0, livestock: 0 });
  });

  it('creates initial milestones with progressive targets and unlocks', () => {
    const ms = createInitialMilestones();
    expect(ms).toHaveLength(4);
    expect(ms[0].unlocks).toBe('Steel Rails');
    expect(ms[1].unlocks).toBe('2-8-0 Mountain Freight');
    expect(ms.every((m) => !m.completed && m.targetAmount > 0)).toBe(true);
  });

  it('generates clean starter world with Millbrook, river, resources, storage yards, and pending villages', () => {
    const g1 = createNewGame(4207);
    const g2 = createNewGame(4207);
    const g3 = createNewGame(9999);

    expect(g1.cash).toBe(g2.cash);
    expect(Object.keys(g1.tiles).length).toBeGreaterThan(1000);
    expect(g1.buildings[g1.railworksId].hexKey).toBe('0,0');
    expect(g1.tiles['0,1'].elevation).toBe(0); // River adjacent to Central Railworks
    expect(g1.tiles['-1,1'].elevation).toBe(0);
    expect(g1.tiles['-3,-2'].resource).toBe('iron');
    expect(g1.tiles['4,-2'].resource).toBe('coal');
    expect(g1.tiles['2,-4'].resource).toBe('forest');

    // Entire starter valley (dist <= 5) is 100% deterministic and identical across seeds
    for (const tile of Object.values(g1.tiles)) {
      if (hexDistance(0, 0, tile.q, tile.r) <= 5) {
        const other = g3.tiles[tile.key];
        expect(other.elevation).toBe(tile.elevation);
        expect(other.resource).toBe(tile.resource);
        expect(other.buildingId).toBe(tile.buildingId);
      }
    }
    // Straight r=-1 mainline from -5..5 is flat clear land
    for (let q = -5; q <= 5; q++) {
      const m = g1.tiles[`${q},-1`];
      expect(m.elevation).toBe(1);
      expect(m.resource).toBe('none');
      expect(m.buildingId).toBeNull();
    }

    expect(g1.cash).toBe(420);
    expect(g1.buildings[g1.railworksId].storage.iron).toBe(60);
    expect(g1.buildings[g1.railworksId].storage.timber).toBe(60);
    expect(g1.buildings[g1.railworksId].storage.coal).toBe(60);
    expect(g1.buildings[g1.railworksId].storage.passengers).toBe(12);

    const yards = Object.values(g1.buildings).filter((b) => b.type === 'storage_yard');
    expect(yards.some((y) => y.name === 'Iron Rail Storage' && y.hexKey === '-1,-2')).toBe(true);
    expect(yards.some((y) => y.name === 'Railway Sleepers Yard' && y.hexKey === '1,0')).toBe(true);
    expect(g1.tiles['-2,-1'].buildingId).toBeNull();
    expect(g1.tiles['2,-1'].buildingId).toBeNull();

    const towns = Object.values(g1.buildings).filter((b) => b.type === 'town');
    expect(towns.length).toBeGreaterThanOrEqual(2);
    expect(g1.buildings[g1.railworksId].type).toBe('town');
    expect(g1.buildings[g1.railworksId].name).toBe('Millbrook');
    expect(towns.some((t) => t.name === 'Millbrook' && t.hexKey === '0,0')).toBe(true);
    expect(g1.pendingVillages.length).toBeGreaterThanOrEqual(4);
    for (const town of towns) {
      expect(g1.tiles[town.hexKey].elevation).toBeGreaterThanOrEqual(1);
      if (town.id !== g1.railworksId) {
        expect(hexDistance(0, 0, g1.tiles[town.hexKey].q, g1.tiles[town.hexKey].r)).toBeGreaterThanOrEqual(5);
      }
    }

    // Clean from-scratch start: permanent Millbrook Engine Works siding on (1,-2), 0 mainline rails, 0 lines, 0 trains, 0 extractors/stops
    expect(g1.buildings[g1.tiles[STARTER_WORKSHOP_HEX].buildingId ?? '']?.name).toBe('Millbrook Engine Works');
    const nonYardRails = Object.values(g1.tiles)
      .filter((t) => t.key !== STARTER_WORKSHOP_HEX)
      .reduce((acc, t) => acc + t.rails.length, 0);
    expect(nonYardRails).toBe(0);
    expect(Object.keys(g1.lines)).toHaveLength(0);
    expect(Object.keys(g1.trains)).toHaveLength(0);
    expect(Object.values(g1.buildings).some((b) => b.type === 'coal_mine' || b.type === 'train_stop')).toBe(false);

    // Different seed yields distinct procedural terrain & resource layout
    const mapSig = (g: typeof g1) => Object.values(g.tiles).map((t) => `${t.elevation}:${t.resource}`).join(',');
    expect(mapSig(g1)).not.toEqual(mapSig(g3));
  });
});
