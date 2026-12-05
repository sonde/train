import { describe, expect, it } from 'vitest';
import {
  HEX_APOTHEM,
  canonicalPorts,
  edgeMidpointLocal,
  elevationToY,
  hexDistance,
  hexKey,
  hexNeighbors,
  hexToWorld,
  isStraightRailPair,
  isValidRailPair,
  oppositePort,
  parseHexKey,
  railSegmentLength,
  sampleRailBezier,
  worldToHex,
} from '../hex';

describe('hex math', () => {
  it('formats, parses, and computes neighbor and distance relationships', () => {
    expect(hexKey(3, -5)).toBe('3,-5');
    expect(parseHexKey('3,-5')).toEqual({ q: 3, r: -5 });
    expect(hexDistance(0, 0, 3, -2)).toBe(3);
    expect(hexDistance(-2, 4, -2, 4)).toBe(0);

    const nbs = hexNeighbors(0, 0);
    expect(nbs).toHaveLength(6);
    expect(nbs[0]).toEqual({ q: 1, r: 0, port: 0, key: '1,0' });
    expect(nbs[3]).toEqual({ q: -1, r: 0, port: 3, key: '-1,0' });
  });

  it('round-trips axial <-> world coordinates', () => {
    const coords: Array<[number, number]> = [
      [0, 0],
      [4, -1],
      [-5, 3],
      [11, -7],
      [-12, 10],
    ];
    for (const [q, r] of coords) {
      const w = hexToWorld(q, r);
      const back = worldToHex(w.x, w.z);
      expect(back.q).toBe(q);
      expect(back.r).toBe(r);
    }
  });

  it('matches neighbor edge midpoints within 1e-6', () => {
    const neighbors = hexNeighbors(2, -1);
    const c = hexToWorld(2, -1);
    for (const nb of neighbors) {
      const nc = hexToWorld(nb.q, nb.r);
      const m1 = edgeMidpointLocal(nb.port);
      const m2 = edgeMidpointLocal(oppositePort(nb.port));
      expect(Math.hypot(c.x + m1.x - (nc.x + m2.x), c.z + m1.z - (nc.z + m2.z))).toBeLessThan(1e-6);
      expect(Math.hypot(m1.x, m1.z)).toBeCloseTo(HEX_APOTHEM, 6);
    }
  });

  it('computes elevation heights, straight/valid pairs, and canonical ports', () => {
    expect(elevationToY(0)).toBe(0);
    expect(elevationToY(1)).toBeCloseTo(0.45, 5);
    expect(elevationToY(1.5)).toBeCloseTo(0.75, 5);
    expect(elevationToY(2)).toBeCloseTo(1.05, 5);
    expect(elevationToY(3)).toBeCloseTo(1.65, 5);

    expect(oppositePort(0)).toBe(3);
    expect(oppositePort(5)).toBe(2);
    expect(canonicalPorts(5, 2)).toEqual([2, 5]);
    expect(canonicalPorts(1, 4)).toEqual([1, 4]);

    expect(isStraightRailPair(0, 3)).toBe(true);
    expect(isStraightRailPair(1, 4)).toBe(true);
    expect(isStraightRailPair(0, 2)).toBe(false);

    expect(isValidRailPair(0, 3)).toBe(true);
    expect(isValidRailPair(0, 2)).toBe(true);
    expect(isValidRailPair(0, 4)).toBe(true);
    expect(isValidRailPair(0, 1)).toBe(false);
    expect(isValidRailPair(0, 5)).toBe(false);
    expect(isValidRailPair(0, 0)).toBe(false);
  });

  it('guarantees C1 tangent continuity and measures straight, curved, and sloped rail lengths', () => {
    const s1 = sampleRailBezier(0, 0, 3, 0, 1, 1, 1);
    const s2 = sampleRailBezier(1, 0, 3, 5, 1, 1, 0);
    expect(Math.hypot(s1.x - s2.x, s1.y - s2.y, s1.z - s2.z)).toBeLessThan(1e-6);
    expect(Math.hypot(s1.tx - s2.tx, s1.ty - s2.ty, s1.tz - s2.tz)).toBeLessThan(1e-5);

    const flatLen = railSegmentLength(3, 0, 1, 1);
    const curveLen = railSegmentLength(3, 5, 1, 1);
    const slopeLen = railSegmentLength(3, 0, 1, 2);
    expect(flatLen).toBeCloseTo(Math.sqrt(3), 4);
    expect(curveLen).toBeLessThan(flatLen);
    expect(slopeLen).toBeGreaterThan(flatLen);
  });
});
