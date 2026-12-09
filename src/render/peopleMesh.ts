import * as THREE from 'three';
import { elevationToY, hexNeighbors, hexToWorld, isStraightRailPair, worldToHex } from '../sim/hex';
import { getTrainCarTransforms } from '../sim/trains';
import { Building, GameState } from '../sim/types';

export interface TrainSafetyCar {
  x: number;
  z: number;
  tx: number;
  tz: number;
  speed?: number;
}

/**
 * Pure pedestrian collision-avoidance resolver:
 * Ensures a pedestrian stays outside `safeRadius` of every locomotive/wagon AND
 * steps laterally clear of moving trains' forward path so trains never hit people.
 */
export function avoidTrainsForPedestrian(
  px: number,
  pz: number,
  cars: TrainSafetyCar[],
  safeRadius = 0.52
): { x: number; z: number; yielded: boolean } {
  let x = px;
  let z = pz;
  let yielded = false;

  for (let pass = 0; pass < 2; pass++) {
    for (const car of cars) {
      const tLen = Math.hypot(car.tx, car.tz) || 1;
      const fdx = car.tx / tLen;
      const fdz = car.tz / tLen;

      // 1. Direct body exclusion zone around every train car
      const dx = x - car.x;
      const dz = z - car.z;
      const dist = Math.hypot(dx, dz);
      if (dist < safeRadius) {
        yielded = true;
        if (dist > 0.001) {
          const push = safeRadius - dist + 0.04;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        } else {
          // Exactly centered on rail: step perpendicular to rail tangent
          x += -fdz * (safeRadius + 0.04);
          z += fdx * (safeRadius + 0.04);
        }
      }

      // 2. Proactive look-ahead zone ahead of moving trains
      if ((car.speed ?? 0) > 0.05) {
        const ax = car.x + fdx * 0.65;
        const az = car.z + fdz * 0.65;
        const adx = x - ax;
        const adz = z - az;
        const adist = Math.hypot(adx, adz);
        if (adist < safeRadius) {
          yielded = true;
          const sideDot = -fdz * (x - car.x) + fdx * (z - car.z);
          const sign = sideDot >= 0 ? 1 : -1;
          const push = safeRadius - adist + 0.05;
          x += -fdz * sign * push;
          z += fdx * sign * push;
        }
      }
    }
  }

  return { x, z, yielded };
}

interface PedestrianAgent {
  id: string;
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  waypoints: Array<{ x: number; y: number; z: number }>;
  wpIdx: number;
  pauseTimer: number;
  walkSpeed: number;
  phase: number;
  onPlatform?: boolean;
}

const COAT_COLORS = ['#2e3440', '#4a3228', '#2f4538', '#5e2c2c', '#3c4a5c', '#5b4632'];
const SKIRT_OR_SHAWL_COLORS = ['#7c463d', '#495e57', '#6c5a46', '#3d4c63', '#8c6e4b'];

function getBuildingRotY(state: GameState, bld: Building): number {
  const tile = state.tiles[bld.hexKey];
  let rotY = bld.trackAxis !== undefined ? -(bld.trackAxis * Math.PI) / 3 : 0;
  if (tile && tile.rails.length > 0 && !isStraightRailPair(tile.rails[0].portA, tile.rails[0].portB)) {
    const r = tile.rails[0];
    const thetaA = (r.portA * Math.PI) / 3;
    const thetaB = (r.portB * Math.PI) / 3;
    const vx = Math.cos(thetaB) - Math.cos(thetaA);
    const vz = Math.sin(thetaB) - Math.sin(thetaA);
    rotY = -Math.atan2(vz, vx);
  }
  return rotY;
}

/**
 * Samples the exact walkable Y height (terrain + any raised building plaza, masonry plinth,
 * or station platform) at world coordinate (wx, wz) so pedestrians never sink into raised geometry.
 */
export function samplePedestrianSurfaceY(state: GameState, wx: number, wz: number): number {
  const centerHex = worldToHex(wx, wz);
  const centerTile = state.tiles[centerHex.key];
  let bestY = centerTile ? elevationToY(centerTile.elevation) : 0.45;

  const checkKeys = [centerHex.key, ...hexNeighbors(centerHex.q, centerHex.r).map((n) => n.key)];
  for (const key of checkKeys) {
    const tile = state.tiles[key];
    if (!tile || !tile.buildingId) continue;
    const bld = state.buildings[tile.buildingId];
    if (!bld) continue;

    const tileY = elevationToY(tile.elevation);
    const c = hexToWorld(tile.q, tile.r);
    const dx = wx - c.x;
    const dz = wz - c.z;
    const rotY = getBuildingRotY(state, bld);
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const lx = dx * cosR - dz * sinR;
    const lz = dx * sinR + dz * cosR;

    let candidateY = bestY;
    switch (bld.type) {
      case 'train_stop':
        if (Math.abs(lx) <= 0.38 && lz >= 0.24 && lz <= 0.49) {
          candidateY = tileY + 0.066;
        } else if (Math.abs(lx) <= 0.41 && lz >= 0.22 && lz <= 0.51) {
          candidateY = tileY + 0.032;
        }
        break;
      case 'town':
        if (Math.hypot(lx, lz) <= 0.54) {
          candidateY = tileY + 0.032;
        }
        break;
      case 'storage_yard':
        if (Math.abs(lx) <= 0.36 && Math.abs(lz) <= 0.33) {
          candidateY = tileY + 0.052;
        }
        break;
      case 'smelter':
        if (Math.abs(lx) <= 0.37 && Math.abs(lz) <= 0.33) {
          candidateY = tileY + 0.082;
        }
        break;
      case 'rolling_mill':
        if (Math.abs(lx) <= 0.39 && Math.abs(lz) <= 0.35) {
          candidateY = tileY + 0.072;
        }
        break;
      case 'machine_works':
        if (Math.abs(lx) <= 0.40 && Math.abs(lz) <= 0.36) {
          candidateY = tileY + 0.072;
        }
        break;
      case 'coal_mine':
      case 'iron_mine':
        if (Math.abs(lx) <= 0.32 && Math.abs(lz) <= 0.30) {
          candidateY = tileY + 0.122;
        }
        break;
      default:
        break;
    }
    if (candidateY > bestY) {
      bestY = candidateY;
    }
  }

  return bestY;
}

function seededRand(seed: number): () => number {
  let s = seed | 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 10000) / 10000;
  };
}

export class PeopleRenderer {
  public readonly group = new THREE.Group();
  private agents: PedestrianAgent[] = [];
  private lastBuildSig = '';

  public clear(): void {
    this.group.clear();
    this.agents = [];
    this.lastBuildSig = '';
  }

  private buildPersonMesh(role: 'citizen' | 'worker' | 'passenger', rng: () => number): THREE.Group {
    const g = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: '#e6c2a2', roughness: 0.78 });
    const coatColor =
      role === 'worker'
        ? '#4d3b2b'
        : rng() > 0.55
          ? SKIRT_OR_SHAWL_COLORS[Math.floor(rng() * SKIRT_OR_SHAWL_COLORS.length)]
          : COAT_COLORS[Math.floor(rng() * COAT_COLORS.length)];
    const coatMat = new THREE.MeshStandardMaterial({ color: coatColor, roughness: 0.85 });
    const trouserMat = new THREE.MeshStandardMaterial({ color: '#2b2824', roughness: 0.9 });
    const hatMat = new THREE.MeshStandardMaterial({
      color: role === 'worker' ? '#70583c' : '#23201e',
      roughness: 0.8,
    });

    // Legs / lower garment
    const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.055, 6), trouserMat);
    lower.position.y = 0.028;
    g.add(lower);

    // Coat / torso
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.062, 7), coatMat);
    torso.position.y = 0.072;
    torso.castShadow = true;
    g.add(torso);

    // Head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.018, 7, 6), skinMat);
    head.position.y = 0.118;
    head.castShadow = true;
    g.add(head);

    // 1800s Top Hat / Cap
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.005, 8), hatMat);
    brim.position.y = 0.133;
    g.add(brim);

    if (role !== 'worker') {
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.017, 0.022, 8), hatMat);
      crown.position.y = 0.145;
      g.add(crown);
    }

    return g;
  }

  private rebuildPopulation(state: GameState): void {
    this.group.clear();
    this.agents = [];

    for (const bld of Object.values(state.buildings)) {
      const tile = state.tiles[bld.hexKey];
      if (!tile) continue;
      const w = hexToWorld(tile.q, tile.r);
      const baseY = elevationToY(tile.elevation);
      const rng = seededRand(bld.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7));

      if (bld.type === 'town' || bld.type === 'railworks') {
        // Townspeople wandering safe non-rail plazas and open neighboring ground
        const count = Math.min(12, 4 + bld.level * 2);
        const safeAnchors: Array<{ x: number; y: number; z: number }> = [];

        // Town hex perimeter points (avoiding any rail corridors if tile happens to have rails)
        for (let k = 0; k < 6; k++) {
          const ang = (k * Math.PI) / 3 + 0.3;
          const r = 0.34 + rng() * 0.18;
          safeAnchors.push({ x: w.x + Math.cos(ang) * r, y: baseY, z: w.z + Math.sin(ang) * r });
        }

        // Open adjacent non-rail hex fringes
        for (const nb of hexNeighbors(tile.q, tile.r)) {
          const nbTile = state.tiles[nb.key];
          if (!nbTile || nbTile.elevation === 0 || nbTile.rails.length > 0) continue;
          const nw = hexToWorld(nbTile.q, nbTile.r);
          const ny = elevationToY(nbTile.elevation);
          safeAnchors.push({
            x: (w.x + nw.x) * 0.5 + (rng() - 0.5) * 0.25,
            y: Math.min(baseY, ny),
            z: (w.z + nw.z) * 0.5 + (rng() - 0.5) * 0.25,
          });
        }

        for (let i = 0; i < count; i++) {
          const start = safeAnchors[i % safeAnchors.length];
          const wps: Array<{ x: number; y: number; z: number }> = [];
          for (let j = 0; j < 3; j++) {
            const pick = safeAnchors[Math.floor(rng() * safeAnchors.length)];
            wps.push({
              x: pick.x + (rng() - 0.5) * 0.2,
              y: pick.y,
              z: pick.z + (rng() - 0.5) * 0.2,
            });
          }
          const sx = start.x;
          const sz = start.z;
          const sy = samplePedestrianSurfaceY(state, sx, sz);
          const mesh = this.buildPersonMesh('citizen', rng);
          mesh.position.set(sx, sy, sz);
          this.group.add(mesh);
          this.agents.push({
            id: `${bld.id}_cit_${i}`,
            mesh,
            x: sx,
            y: sy,
            z: sz,
            waypoints: wps,
            wpIdx: 0,
            pauseTimer: rng() * 1.5,
            walkSpeed: 0.22 + rng() * 0.14,
            phase: rng() * Math.PI * 2,
          });
        }
      } else if (bld.type === 'train_stop') {
        // Passengers & porter strolling cleanly along the wooden promenade in front of the ticket kiosk
        const rotY = getBuildingRotY(state, bld);
        const cosR = Math.cos(rotY);
        const sinR = Math.sin(rotY);
        const toWorld = (lx: number, lz: number) => {
          const wx = w.x + lx * cosR + lz * sinR;
          const wz = w.z - lx * sinR + lz * cosR;
          return {
            x: wx,
            y: samplePedestrianSurfaceY(state, wx, wz),
            z: wz,
          };
        };

        for (let i = 0; i < 2; i++) {
          const lz = i === 0 ? 0.325 : 0.405;
          const pA = toWorld(-0.29 + rng() * 0.08, lz);
          const pB = toWorld(0.29 - rng() * 0.08, lz);
          const mesh = this.buildPersonMesh(i === 0 ? 'passenger' : 'worker', rng);
          mesh.position.set(pA.x, pA.y, pA.z);
          this.group.add(mesh);
          this.agents.push({
            id: `${bld.id}_pax_${i}`,
            mesh,
            x: pA.x,
            y: pA.y,
            z: pA.z,
            waypoints: [pA, pB],
            wpIdx: 1,
            pauseTimer: 0.4 + rng() * 1.4,
            walkSpeed: 0.16 + rng() * 0.08,
            phase: rng() * Math.PI * 2,
            onPlatform: true,
          });
        }
      } else if (
        bld.type === 'smelter' ||
        bld.type === 'rolling_mill' ||
        bld.type === 'machine_works' ||
        bld.type === 'iron_mine' ||
        bld.type === 'coal_mine' ||
        bld.type === 'lumber_camp' ||
        bld.type === 'storage_yard'
      ) {
        for (let i = 0; i < 2; i++) {
          const ang1 = rng() * Math.PI * 2;
          const ang2 = ang1 + 1.4 + rng();
          const r = 0.42 + rng() * 0.14;
          const xA = w.x + Math.cos(ang1) * r;
          const zA = w.z + Math.sin(ang1) * r;
          const xB = w.x + Math.cos(ang2) * r;
          const zB = w.z + Math.sin(ang2) * r;
          const pA = { x: xA, y: samplePedestrianSurfaceY(state, xA, zA), z: zA };
          const pB = { x: xB, y: samplePedestrianSurfaceY(state, xB, zB), z: zB };
          const mesh = this.buildPersonMesh('worker', rng);
          mesh.position.set(pA.x, pA.y, pA.z);
          this.group.add(mesh);
          this.agents.push({
            id: `${bld.id}_wrk_${i}`,
            mesh,
            x: pA.x,
            y: pA.y,
            z: pA.z,
            waypoints: [pA, pB],
            wpIdx: 1,
            pauseTimer: rng() * 1.4,
            walkSpeed: 0.2 + rng() * 0.1,
            phase: rng() * Math.PI * 2,
          });
        }
      }
    }
  }

  update(state: GameState, dt: number, morphT: number, timeSec: number): void {
    const buildSig = Object.values(state.buildings)
      .map((b) => `${b.id}:${b.level}:${b.trackAxis ?? ''}`)
      .sort()
      .join('|');
    if (buildSig !== this.lastBuildSig) {
      this.lastBuildSig = buildSig;
      this.rebuildPopulation(state);
    }

    if (morphT > 0.65) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const scaleY = Math.max(0.01, 1 - morphT);

    // Gather all active train cars so every pedestrian strictly steps clear of them
    const safetyCars: TrainSafetyCar[] = [];
    for (const train of Object.values(state.trains)) {
      const cars = getTrainCarTransforms(state, train);
      for (const c of cars) {
        safetyCars.push({ x: c.x, z: c.z, tx: c.tx, tz: c.tz, speed: train.speed });
      }
    }

    const stepDt = Math.min(dt, 0.08) * Math.max(0.5, state.speedMultiplier || 1);

    for (const ag of this.agents) {
      const safeRadius = ag.onPlatform ? 0.21 : 0.52;
      let moving = false;
      if (ag.pauseTimer > 0) {
        ag.pauseTimer -= stepDt;
      } else if (ag.waypoints.length > 0) {
        const target = ag.waypoints[ag.wpIdx % ag.waypoints.length];
        const dx = target.x - ag.x;
        const dz = target.z - ag.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.03) {
          ag.wpIdx = (ag.wpIdx + 1) % ag.waypoints.length;
          ag.pauseTimer = 0.8 + ((ag.phase * 10) % 1.4);
        } else {
          const moveStep = Math.min(dist, ag.walkSpeed * stepDt);
          const nx = ag.x + (dx / dist) * moveStep;
          const nz = ag.z + (dz / dist) * moveStep;
          const safe = avoidTrainsForPedestrian(nx, nz, safetyCars, safeRadius);
          ag.x = safe.x;
          ag.z = safe.z;
          if (!safe.yielded) {
            moving = true;
            ag.mesh.rotation.y = Math.atan2(dx, dz);
          } else {
            if (!ag.onPlatform && safetyCars.some((c) => Math.hypot(target.x - c.x, target.z - c.z) < 0.56)) {
              ag.wpIdx = (ag.wpIdx + 1) % ag.waypoints.length;
            }
            ag.pauseTimer = Math.max(ag.pauseTimer, 0.35);
          }
        }
      }

      // Always verify safety even while paused (in case an approaching train passes nearby)
      const guard = avoidTrainsForPedestrian(ag.x, ag.z, safetyCars, safeRadius);
      ag.x = guard.x;
      ag.z = guard.z;

      // Track the true surface height under current world (x, z) so pedestrians step smoothly up onto platforms & pads
      const surfY = samplePedestrianSurfaceY(state, ag.x, ag.z);
      ag.y += (surfY - ag.y) * Math.min(1, stepDt * 16);

      const bob = moving ? Math.abs(Math.sin(timeSec * 8 + ag.phase)) * 0.014 : 0;
      ag.mesh.position.set(ag.x, ag.y + bob, ag.z);
      ag.mesh.scale.set(1, scaleY, 1);
    }
  }
}
