export const HEX_RADIUS = 1.0;
export const HEX_APOTHEM = Math.sqrt(3) / 2;

/**
 * Pointy-top axial directions in clockwise order starting East (+X).
 * Port 0: E (+1, 0), Port 1: SE (0, +1), Port 2: SW (-1, +1),
 * Port 3: W (-1, 0), Port 4: NW (0, -1), Port 5: NE (+1, -1).
 */
export const HEX_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];

export function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

export function parseHexKey(key: string): { q: number; r: number } {
  const comma = key.indexOf(',');
  return {
    q: Number(key.slice(0, comma)),
    r: Number(key.slice(comma + 1)),
  };
}

export function hexDistance(q1: number, r1: number, q2: number, r2: number): number {
  const dq = q1 - q2;
  const dr = r1 - r2;
  const ds = -q1 - r1 - (-q2 - r2);
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(ds)) / 2;
}

export function hexNeighbors(q: number, r: number): Array<{ q: number; r: number; port: number; key: string }> {
  const result: Array<{ q: number; r: number; port: number; key: string }> = [];
  for (let port = 0; port < 6; port++) {
    const [dq, dr] = HEX_DIRS[port];
    const nq = q + dq;
    const nr = r + dr;
    result.push({ q: nq, r: nr, port, key: hexKey(nq, nr) });
  }
  return result;
}

export function oppositePort(port: number): number {
  return (port + 3) % 6;
}

export function isValidRailPair(portA: number, portB: number): boolean {
  const diff = (portB - portA + 6) % 6;
  return diff === 2 || diff === 3 || diff === 4;
}

export function isStraightRailPair(portA: number, portB: number): boolean {
  return ((portB - portA + 6) % 6) === 3;
}

export function canonicalPorts(portA: number, portB: number): [number, number] {
  return portA < portB ? [portA, portB] : [portB, portA];
}

export function hexToWorld(q: number, r: number): { x: number; z: number } {
  return {
    x: Math.sqrt(3) * (q + r * 0.5) * HEX_RADIUS,
    z: 1.5 * r * HEX_RADIUS,
  };
}

export function worldToHex(x: number, z: number): { q: number; r: number; key: string } {
  const qf = ((Math.sqrt(3) / 3) * x - (1 / 3) * z) / HEX_RADIUS;
  const rf = ((2 / 3) * z) / HEX_RADIUS;
  const sf = -qf - rf;

  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);

  const qDiff = Math.abs(q - qf);
  const rDiff = Math.abs(r - rf);
  const sDiff = Math.abs(s - sf);

  if (qDiff > rDiff && qDiff > sDiff) {
    q = -r - s;
  } else if (rDiff > sDiff) {
    r = -q - s;
  }

  return { q, r, key: hexKey(q, r) };
}

export function elevationToY(elev: number): number {
  if (elev <= 0) return 0;
  return 0.45 + (elev - 1) * 0.6;
}

export function edgeMidpointLocal(port: number): { x: number; z: number } {
  const theta = (port * Math.PI) / 3;
  return {
    x: Math.cos(theta) * HEX_APOTHEM * HEX_RADIUS,
    z: Math.sin(theta) * HEX_APOTHEM * HEX_RADIUS,
  };
}

export interface RailSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  slope: number;
}

export function sampleRailBezier(
  q: number,
  r: number,
  inPort: number,
  outPort: number,
  elevIn: number,
  elevOut: number,
  t: number
): RailSample {
  const center = hexToWorld(q, r);
  const p0Local = edgeMidpointLocal(inPort);
  const p2Local = edgeMidpointLocal(outPort);

  const y0 = elevationToY(elevIn);
  const y2 = elevationToY(elevOut);
  const y1 = 0.5 * (y0 + y2);

  const x0 = center.x + p0Local.x;
  const z0 = center.z + p0Local.z;
  const x1 = center.x;
  const z1 = center.z;
  const x2 = center.x + p2Local.x;
  const z2 = center.z + p2Local.z;

  const u = 1 - t;
  const x = u * u * x0 + 2 * u * t * x1 + t * t * x2;
  const y = u * u * y0 + 2 * u * t * y1 + t * t * y2;
  const z = u * u * z0 + 2 * u * t * z1 + t * t * z2;

  const dx = 2 * u * (x1 - x0) + 2 * t * (x2 - x1);
  const dy = 2 * u * (y1 - y0) + 2 * t * (y2 - y1);
  const dz = 2 * u * (z1 - z0) + 2 * t * (z2 - z1);

  const horizLen = Math.hypot(dx, dz);
  const totalLen = Math.hypot(dx, dy, dz) || 1;

  return {
    x,
    y,
    z,
    tx: dx / totalLen,
    ty: dy / totalLen,
    tz: dz / totalLen,
    slope: horizLen > 1e-6 ? dy / horizLen : 0,
  };
}

const lengthCache = new Map<string, number>();

export function railSegmentLength(inPort: number, outPort: number, elevIn: number, elevOut: number): number {
  const diff = Math.min((outPort - inPort + 6) % 6, (inPort - outPort + 6) % 6);
  const cacheKey = `${diff}:${elevIn}:${elevOut}`;
  const cached = lengthCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const steps = 16;
  let prev = sampleRailBezier(0, 0, inPort, outPort, elevIn, elevOut, 0);
  let len = 0;
  for (let i = 1; i <= steps; i++) {
    const cur = sampleRailBezier(0, 0, inPort, outPort, elevIn, elevOut, i / steps);
    len += Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
    prev = cur;
  }
  lengthCache.set(cacheKey, len);
  return len;
}
