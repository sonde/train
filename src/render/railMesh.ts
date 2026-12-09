import * as THREE from 'three';
import { elevationToY, hexNeighbors, hexToWorld, oppositePort, parseHexKey, sampleRailBezier } from '../sim/hex';
import {
  BlockOccupancy,
  SignalIndex,
  getHexParallelTracks,
  getRailParallelLayout,
  getStationLaneOffsets,
  stationRailLaneWeight,
} from '../sim/signaling';
import { TrackPlanResult, TrackReshapePlan } from '../sim/trackBuilder';
import { findTrainPath } from '../sim/trains';
import { GameState, PathStep } from '../sim/types';
import { getBallastTexture, getStoneMasonryTexture, getWoodPlankTexture } from './textures';

function pushQuad(
  positions: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number]
): void {
  positions.push(...a, ...b, ...c, ...a, ...c, ...d);
}

export class RailRenderer {
  public readonly group = new THREE.Group();
  private readonly layer3D = new THREE.Group();
  private readonly tracks2D = new THREE.Group();
  private readonly lineRibbons = new THREE.Group();
  private readonly signalGroup = new THREE.Group();
  private readonly previewGroup = new THREE.Group();

  private lastSignature = '';
  private signalEntries: Array<{
    hexKey: string;
    armMesh: THREE.Mesh;
    redLampMat: THREE.MeshStandardMaterial;
    greenLampMat: THREE.MeshStandardMaterial;
  }> = [];

  constructor() {
    this.group.add(this.layer3D);
    this.group.add(this.tracks2D);
    this.group.add(this.lineRibbons);
    this.group.add(this.signalGroup);
    this.group.add(this.previewGroup);
  }

  private computeSignature(state: GameState): string {
    let railCount = 0;
    let steelCount = 0;
    let parallelSig = '';
    for (const tile of Object.values(state.tiles)) {
      railCount += tile.rails.length;
      for (const r of tile.rails) {
        if (r.tier === 'steel') steelCount++;
      }
      if (tile.rails.length > 0) {
        const pt = getHexParallelTracks(state, tile.key);
        if (pt > 1 || tile.doubleTrack) parallelSig += `${tile.key}:${pt}${tile.doubleTrack ? 'D' : ''},`;
      }
    }
    const lineSig = Object.values(state.lines)
      .map((l) => `${l.id}:${l.color}:${l.stops.map((s) => s.hexKey).join(',')}`)
      .join('|');
    return `${railCount}:${steelCount}:${parallelSig}:${lineSig}`;
  }

  rebuildIfNeeded(state: GameState): void {
    const sig = this.computeSignature(state);
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;
    this.rebuild(state);
  }

  forceRebuild(state: GameState): void {
    this.lastSignature = '';
    this.rebuildIfNeeded(state);
  }

  private rebuild(state: GameState): void {
    this.layer3D.clear();
    this.tracks2D.clear();
    this.lineRibbons.clear();
    this.signalGroup.clear();
    this.signalEntries = [];

    const sleeperGeo = new THREE.BoxGeometry(0.25, 0.026, 0.058);
    const woodTex = getWoodPlankTexture();
    const stoneTex = getStoneMasonryTexture();
    const ballastTex = getBallastTexture();

    const sleeperMat = new THREE.MeshStandardMaterial({
      color: '#e6d3bd',
      map: woodTex,
      roughness: 0.88,
    });

    const railBarGeo = new THREE.BoxGeometry(0.026, 0.024, 1);
    const ironRailMat = new THREE.MeshStandardMaterial({ color: '#78828c', metalness: 0.55, roughness: 0.35 });
    const steelRailMat = new THREE.MeshStandardMaterial({ color: '#d4e2ef', metalness: 0.8, roughness: 0.22 });

    const timberBridgeMat = new THREE.MeshStandardMaterial({
      color: '#f2dec6',
      map: woodTex,
      roughness: 0.86,
    });
    const stonePortalMat = new THREE.MeshStandardMaterial({
      color: '#f0ece4',
      map: stoneTex,
      roughness: 0.9,
    });
    const darkArchMat = new THREE.MeshStandardMaterial({ color: '#272a30', roughness: 0.92 });
    const ballastMat = new THREE.MeshStandardMaterial({
      color: '#ece6db',
      map: ballastTex,
      roughness: 0.92,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const rampBankMat = new THREE.MeshStandardMaterial({
      color: '#dfd0b8',
      map: ballastTex,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });

    const sleeperMatrices: THREE.Matrix4[] = [];
    const ironRailMatrices: THREE.Matrix4[] = [];
    const steelRailMatrices: THREE.Matrix4[] = [];
    const bridgeMatrices: THREE.Matrix4[] = [];
    const bridgeDeckMatrices: THREE.Matrix4[] = [];
    const tunnelMatrices: THREE.Matrix4[] = [];
    const archMatrices: THREE.Matrix4[] = [];
    const ballastPositions: number[] = [];
    const ballastUvs: number[] = [];
    const rampPositions: number[] = [];
    const map2DRailMatrices: THREE.Matrix4[] = [];

    const dummy = new THREE.Object3D();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const dirVec = new THREE.Vector3();

    for (const tile of Object.values(state.tiles)) {
      if (tile.rails.length === 0) continue;
      const tileGroundY = tile.elevation === 0 ? 0.08 : elevationToY(tile.elevation);

      for (const r of tile.rails) {
        const layout = getRailParallelLayout(state, tile.key, r.portA, r.portB);
        const laneOffsets = getStationLaneOffsets(layout.parallelTracks);
        const steps = layout.parallelTracks > 1 ? 14 : 10;
        const gauge = 0.072;
        const activeLaneOffsets = r.kind === 'flat' ? laneOffsets : [0];

        const sampleLane = (t: number, laneOff: number) => {
          const base = sampleRailBezier(tile.q, tile.r, r.portA, r.portB, r.elevA, r.elevB, t);
          if (Math.abs(laneOff) < 1e-4) return base;
          const evalAt = (u: number) => {
            const s = sampleRailBezier(tile.q, tile.r, r.portA, r.portB, r.elevA, r.elevB, u);
            const off = laneOff * layout.laneSign * stationRailLaneWeight(u, layout.fullAtA, layout.fullAtB);
            return { x: s.x - s.tz * off, y: s.y, z: s.z + s.tx * off };
          };
          const p = evalAt(t);
          const eps = 0.02;
          const p0 = evalAt(Math.max(0, t - eps));
          const p1 = evalAt(Math.min(1, t + eps));
          const dtx = p1.x - p0.x;
          const dty = p1.y - p0.y;
          const dtz = p1.z - p0.z;
          const dLen = Math.hypot(dtx, dty, dtz) || 1;
          return { x: p.x, y: p.y, z: p.z, tx: dtx / dLen, ty: dty / dLen, tz: dtz / dLen };
        };

        // Continuous sloped trapezoidal embankment for ramps
        if (r.kind === 'ramp') {
          const s0 = sampleRailBezier(tile.q, tile.r, r.portA, r.portB, r.elevA, r.elevB, 0);
          const s1 = sampleRailBezier(tile.q, tile.r, r.portA, r.portB, r.elevA, r.elevB, 1);
          const dx = s1.x - s0.x;
          const dz = s1.z - s0.z;
          const len = Math.hypot(dx, dz) || 1;
          const rx = -dz / len;
          const rz = dx / len;
          const tw = 0.19;
          const bw = 0.34;
          const baseY = tileGroundY - 0.02;

          const tl0: [number, number, number] = [s0.x - rx * tw, s0.y + 0.004, s0.z - rz * tw];
          const tr0: [number, number, number] = [s0.x + rx * tw, s0.y + 0.004, s0.z + rz * tw];
          const tl1: [number, number, number] = [s1.x - rx * tw, s1.y + 0.004, s1.z - rz * tw];
          const tr1: [number, number, number] = [s1.x + rx * tw, s1.y + 0.004, s1.z + rz * tw];

          const bl0: [number, number, number] = [s0.x - rx * bw, baseY, s0.z - rz * bw];
          const br0: [number, number, number] = [s0.x + rx * bw, baseY, s0.z + rz * bw];
          const bl1: [number, number, number] = [s1.x - rx * bw, baseY, s1.z - rz * bw];
          const br1: [number, number, number] = [s1.x + rx * bw, baseY, s1.z + rz * bw];

          // Top deck
          pushQuad(rampPositions, tl0, tr0, tr1, tl1);
          // Left & right sloped faces
          pushQuad(rampPositions, bl0, tl0, tl1, bl1);
          pushQuad(rampPositions, tr0, br0, br1, tr1);
          // End caps
          pushQuad(rampPositions, bl0, br0, tr0, tl0);
          pushQuad(rampPositions, br1, bl1, tl1, tr1);
        }

        for (const laneOff of activeLaneOffsets) {
          let prevSample = sampleLane(0, laneOff);
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const curSample = sampleLane(t, laneOff);

            const pRightX = -prevSample.tz;
            const pRightZ = prevSample.tx;
            const cRightX = -curSample.tz;
            const cRightZ = curSample.tx;

            const targetList = r.tier === 'steel' ? steelRailMatrices : ironRailMatrices;
            for (const side of [-1, 1]) {
              const x0 = prevSample.x + pRightX * gauge * side;
              const y0 = prevSample.y + 0.036;
              const z0 = prevSample.z + pRightZ * gauge * side;
              const x1 = curSample.x + cRightX * gauge * side;
              const y1 = curSample.y + 0.036;
              const z1 = curSample.z + cRightZ * gauge * side;

              dirVec.set(x1 - x0, y1 - y0, z1 - z0);
              const segLen = dirVec.length();
              if (segLen > 1e-4) {
                dirVec.normalize();
                dummy.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
                dummy.quaternion.setFromUnitVectors(zAxis, dirVec);
                dummy.scale.set(1, 1, segLen * 1.06);
                dummy.updateMatrix();
                targetList.push(dummy.matrix.clone());
              }
            }

            // Bold 2D schematic dark track segments elevated cleanly above tile top
            const y2d0 = Math.max(prevSample.y, tileGroundY) + 0.085;
            const y2d1 = Math.max(curSample.y, tileGroundY) + 0.085;
            dirVec.set(curSample.x - prevSample.x, y2d1 - y2d0, curSample.z - prevSample.z);
            const len2d = dirVec.length();
            if (len2d > 1e-4) {
              dirVec.normalize();
              dummy.position.set((prevSample.x + curSample.x) * 0.5, (y2d0 + y2d1) * 0.5, (prevSample.z + curSample.z) * 0.5);
              dummy.quaternion.setFromUnitVectors(zAxis, dirVec);
              dummy.scale.set(1, 1, len2d * 1.08);
              dummy.updateMatrix();
              map2DRailMatrices.push(dummy.matrix.clone());
            }

            // Continuous crushed-stone ballast bed under flat track
            if (r.kind === 'flat') {
              const bwTop = activeLaneOffsets.length > 1 ? 0.135 : 0.145;
              const bwBot = activeLaneOffsets.length > 1 ? 0.175 : 0.19;
              const yTop = prevSample.y + 0.008;
              const yTopNext = curSample.y + 0.008;
              const yBot = prevSample.y + 0.001;
              const yBotNext = curSample.y + 0.001;

              const tL0: [number, number, number] = [prevSample.x - pRightX * bwTop, yTop, prevSample.z - pRightZ * bwTop];
              const tR0: [number, number, number] = [prevSample.x + pRightX * bwTop, yTop, prevSample.z + pRightZ * bwTop];
              const tL1: [number, number, number] = [curSample.x - cRightX * bwTop, yTopNext, curSample.z - cRightZ * bwTop];
              const tR1: [number, number, number] = [curSample.x + cRightX * bwTop, yTopNext, curSample.z + cRightZ * bwTop];

              const bL0: [number, number, number] = [prevSample.x - pRightX * bwBot, yBot, prevSample.z - pRightZ * bwBot];
              const bR0: [number, number, number] = [prevSample.x + pRightX * bwBot, yBot, prevSample.z + pRightZ * bwBot];
              const bL1: [number, number, number] = [curSample.x - cRightX * bwBot, yBotNext, curSample.z - cRightZ * bwBot];
              const bR1: [number, number, number] = [curSample.x + cRightX * bwBot, yBotNext, curSample.z + cRightZ * bwBot];

              pushQuad(ballastPositions, tL0, tR0, tR1, tL1);
              pushQuad(ballastPositions, bL0, tL0, tL1, bL1);
              pushQuad(ballastPositions, tR0, bR0, bR1, tR1);
              const u0 = (i - 1) / steps;
              const u1 = i / steps;
              for (let f = 0; f < 3; f++) {
                ballastUvs.push(0, u0, 1, u0, 1, u1, 0, u0, 1, u1, 0, u1);
              }
            }

            prevSample = curSample;
          }

          // Sleepers along curve for this lane
          const sleeperCount = 6;
          for (let s = 0; s < sleeperCount; s++) {
            const t = (s + 0.5) / sleeperCount;
            const smp = sampleLane(t, laneOff);
            dummy.position.set(smp.x, smp.y + 0.016, smp.z);
            dirVec.set(smp.tx, smp.ty, smp.tz).normalize();
            dummy.quaternion.setFromUnitVectors(zAxis, dirVec);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            sleeperMatrices.push(dummy.matrix.clone());

            // Bridge deck & trestle pilings (supports both flat and sloped trestle bridges)
            if (r.kind === 'bridge') {
              const isSlopedBridge = Math.abs(r.elevA - r.elevB) > 0.01;
              dummy.position.set(smp.x, smp.y - 0.015, smp.z);
              dummy.quaternion.setFromUnitVectors(
                zAxis,
                isSlopedBridge ? dirVec : new THREE.Vector3(smp.tx, 0, smp.tz).normalize()
              );
              dummy.scale.set(1, 1, isSlopedBridge ? 1.18 : 1);
              dummy.updateMatrix();
              bridgeDeckMatrices.push(dummy.matrix.clone());

              if (s === 1 || s === 4) {
                const groundY = tile.elevation === 0 ? 0.02 : elevationToY(tile.elevation);
                const h = Math.max(0.15, smp.y - groundY);
                dummy.position.set(smp.x, groundY + h * 0.5, smp.z);
                dummy.quaternion.setFromUnitVectors(zAxis, new THREE.Vector3(smp.tx, 0, smp.tz).normalize());
                dummy.scale.set(1, h, 1);
                dummy.updateMatrix();
                bridgeMatrices.push(dummy.matrix.clone());
              }
            }
          }
        }

        // Tunnel stone portals flush with cliff entrance & exit
        if (r.kind === 'tunnel') {
          for (const tEnd of [0.04, 0.96]) {
            const smp = sampleRailBezier(tile.q, tile.r, r.portA, r.portB, r.elevA, r.elevB, tEnd);
            const qFlat = new THREE.Quaternion().setFromUnitVectors(
              zAxis,
              new THREE.Vector3(smp.tx, 0, smp.tz).normalize()
            );
            dummy.position.set(smp.x, smp.y + 0.14, smp.z);
            dummy.quaternion.copy(qFlat);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            tunnelMatrices.push(dummy.matrix.clone());

            dummy.position.set(smp.x, smp.y + 0.1, smp.z);
            dummy.updateMatrix();
            archMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    if (ballastPositions.length > 0) {
      const ballastGeo = new THREE.BufferGeometry();
      ballastGeo.setAttribute('position', new THREE.Float32BufferAttribute(ballastPositions, 3));
      ballastGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ballastUvs, 2));
      ballastGeo.computeVertexNormals();
      const ballastMesh = new THREE.Mesh(ballastGeo, ballastMat);
      ballastMesh.receiveShadow = true;
      this.layer3D.add(ballastMesh);
    }

    if (rampPositions.length > 0) {
      const rampGeo = new THREE.BufferGeometry();
      rampGeo.setAttribute('position', new THREE.Float32BufferAttribute(rampPositions, 3));
      rampGeo.computeVertexNormals();
      const rampMesh = new THREE.Mesh(rampGeo, rampBankMat);
      rampMesh.castShadow = true;
      rampMesh.receiveShadow = true;
      this.layer3D.add(rampMesh);
    }

    if (sleeperMatrices.length > 0) {
      const sleeperInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperMatrices.length);
      sleeperInst.receiveShadow = true;
      sleeperMatrices.forEach((m, i) => sleeperInst.setMatrixAt(i, m));
      this.layer3D.add(sleeperInst);
    }

    if (ironRailMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(railBarGeo, ironRailMat, ironRailMatrices.length);
      inst.castShadow = true;
      ironRailMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.layer3D.add(inst);
    }

    if (steelRailMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(railBarGeo, steelRailMat, steelRailMatrices.length);
      inst.castShadow = true;
      steelRailMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.layer3D.add(inst);
    }

    if (bridgeDeckMatrices.length > 0) {
      const deckGeo = new THREE.BoxGeometry(0.32, 0.04, 0.34);
      const inst = new THREE.InstancedMesh(deckGeo, timberBridgeMat, bridgeDeckMatrices.length);
      inst.castShadow = true;
      bridgeDeckMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.layer3D.add(inst);
    }

    if (bridgeMatrices.length > 0) {
      const trestleGeo = new THREE.BoxGeometry(0.28, 1, 0.12);
      const inst = new THREE.InstancedMesh(trestleGeo, timberBridgeMat, bridgeMatrices.length);
      inst.castShadow = true;
      bridgeMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.layer3D.add(inst);
    }

    if (tunnelMatrices.length > 0) {
      const portalGeo = new THREE.BoxGeometry(0.4, 0.3, 0.14);
      const inst = new THREE.InstancedMesh(portalGeo, stonePortalMat, tunnelMatrices.length);
      inst.castShadow = true;
      tunnelMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.layer3D.add(inst);

      const archGeo = new THREE.BoxGeometry(0.22, 0.2, 0.16);
      const archInst = new THREE.InstancedMesh(archGeo, darkArchMat, archMatrices.length);
      archMatrices.forEach((m, i) => archInst.setMatrixAt(i, m));
      this.layer3D.add(archInst);
    }

    // 1800s Circular Railway Turntables at every dead-end track terminus
    const ttCurbGeo = new THREE.CylinderGeometry(0.23, 0.24, 0.026, 18);
    const ttPitGeo = new THREE.CylinderGeometry(0.195, 0.195, 0.028, 18);
    const ttDeckGeo = new THREE.BoxGeometry(0.165, 0.02, 0.39);
    const ttRailGeo = new THREE.BoxGeometry(0.022, 0.02, 0.39);
    const ttPostGeo = new THREE.CylinderGeometry(0.011, 0.014, 0.1, 8);
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.8, roughness: 0.25 });

    const deadEndKeys = new Set<string>();
    for (const tile of Object.values(state.tiles)) {
      if (tile.elevation < 1 || tile.rails.length === 0) continue;
      for (const r of tile.rails) {
        const ends: Array<[number, number, number, number]> = [
          [r.portB, r.portA, r.elevB, r.elevA],
          [r.portA, r.portB, r.elevA, r.elevB],
        ];
        for (const [fromP, endP, eFrom, eEnd] of ends) {
          const dedup = `${tile.key}:${endP}`;
          if (deadEndKeys.has(dedup)) continue;
          const nb = hexNeighbors(tile.q, tile.r)[endP];
          const nbTile = nb ? state.tiles[nb.key] : undefined;
          const opp = oppositePort(endP);
          const isConnected = Boolean(nbTile && nbTile.rails.some((nr) => nr.portA === opp || nr.portB === opp));
          if (isConnected) continue;
          deadEndKeys.add(dedup);

          const canStraddle = Boolean(nbTile && nbTile.elevation === tile.elevation && !nbTile.buildingId);
          const tSample = canStraddle ? 1.0 : 0.78;
          const smp = sampleRailBezier(tile.q, tile.r, fromP, endP, eFrom, eEnd, tSample);

          const tt = new THREE.Group();
          tt.position.set(smp.x, smp.y + 0.008, smp.z);
          const flatDir = new THREE.Vector3(smp.tx, 0, smp.tz);
          if (flatDir.lengthSq() > 1e-5) {
            tt.quaternion.setFromUnitVectors(zAxis, flatDir.normalize());
          }

          const curb = new THREE.Mesh(ttCurbGeo, stonePortalMat);
          curb.position.y = 0.006;
          curb.receiveShadow = true;
          tt.add(curb);

          const pit = new THREE.Mesh(ttPitGeo, sleeperMat);
          pit.position.y = 0.008;
          pit.receiveShadow = true;
          tt.add(pit);

          const deck = new THREE.Mesh(ttDeckGeo, ironRailMat);
          deck.position.y = 0.018;
          deck.castShadow = true;
          tt.add(deck);

          for (const sx of [-0.072, 0.072]) {
            const tr = new THREE.Mesh(ttRailGeo, steelRailMat);
            tr.position.set(sx, 0.032, 0);
            tt.add(tr);
          }

          const post = new THREE.Mesh(ttPostGeo, brassMat);
          post.position.set(0.11, 0.065, 0.14);
          tt.add(post);

          this.layer3D.add(tt);
        }
      }
    }

    // 2D Schematic dark rails
    if (map2DRailMatrices.length > 0) {
      const rail2DGeo = new THREE.BoxGeometry(0.08, 0.02, 1);
      const rail2DMat = new THREE.MeshBasicMaterial({ color: '#2b2824' });
      const inst = new THREE.InstancedMesh(rail2DGeo, rail2DMat, map2DRailMatrices.length);
      map2DRailMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.tracks2D.add(inst);
    }

    // Bold Colored Shared Line Transit Ribbons (shown in 2D Atlas AND when Lines overlay is active in 3D)
    const hexLineCounts = new Map<string, number>();
    const ribbonBarGeo = new THREE.BoxGeometry(0.11, 0.022, 1);
    const lines = Object.values(state.lines);
    lines.forEach((line) => {
      if (line.stops.length < 2) return;
      const ribbonMatrices: THREE.Matrix4[] = [];

      for (let i = 0; i < line.stops.length; i++) {
        const a = line.stops[i];
        const b = line.stops[(i + 1) % line.stops.length];
        const tileA = state.tiles[a.hexKey];
        if (!tileA || tileA.rails.length === 0) continue;
        let path: PathStep[] | null = null;
        for (const rA of tileA.rails) {
          path =
            findTrainPath(state, a.hexKey, rA.portA, rA.elevA, b.hexKey) ??
            findTrainPath(state, a.hexKey, rA.portB, rA.elevB, b.hexKey);
          if (path && path.length > 0) break;
        }
        if (!path || path.length === 0) continue;

        for (const step of path) {
          const t = state.tiles[step.hexKey];
          if (!t) continue;
          const seenIdx = hexLineCounts.get(step.hexKey) ?? 0;
          hexLineCounts.set(step.hexKey, seenIdx + 1);
          const lateral = (seenIdx - 0.5) * 0.1;
          const groundY = t.elevation === 0 ? 0.08 : elevationToY(t.elevation);

          let prev = sampleRailBezier(t.q, t.r, step.inPort, step.outPort, step.elevIn, step.elevOut, 0);
          for (let k = 1; k <= 6; k++) {
            const cur = sampleRailBezier(t.q, t.r, step.inPort, step.outPort, step.elevIn, step.elevOut, k / 6);
            const pX = prev.x - prev.tz * lateral;
            const pY = Math.max(prev.y, groundY) + 0.115;
            const pZ = prev.z + prev.tx * lateral;
            const cX = cur.x - cur.tz * lateral;
            const cY = Math.max(cur.y, groundY) + 0.115;
            const cZ = cur.z + cur.tx * lateral;

            dirVec.set(cX - pX, cY - pY, cZ - pZ);
            const segLen = dirVec.length();
            if (segLen > 1e-4) {
              dirVec.normalize();
              dummy.position.set((pX + cX) * 0.5, (pY + cY) * 0.5, (pZ + cZ) * 0.5);
              dummy.quaternion.setFromUnitVectors(zAxis, dirVec);
              dummy.scale.set(1, 1, segLen * 1.12);
              dummy.updateMatrix();
              ribbonMatrices.push(dummy.matrix.clone());
            }
            prev = cur;
          }
        }
      }

      if (ribbonMatrices.length > 0) {
        const mat = new THREE.MeshBasicMaterial({ color: line.color, transparent: true, opacity: 0.92 });
        const inst = new THREE.InstancedMesh(ribbonBarGeo, mat, ribbonMatrices.length);
        ribbonMatrices.forEach((m, idx) => inst.setMatrixAt(idx, m));
        this.lineRibbons.add(inst);
      }
    });

    // Victorian Harp Switch Stands & Live Red/Green Semaphore Signal Posts on junctions & signal boxes
    const standBaseGeo = new THREE.BoxGeometry(0.11, 0.028, 0.11);
    const harpSideGeo = new THREE.CylinderGeometry(0.011, 0.014, 0.17, 6);
    const vaneGeo = new THREE.BoxGeometry(0.065, 0.065, 0.014);
    const sigBaseGeo = new THREE.BoxGeometry(0.09, 0.032, 0.09);
    const sigMastGeo = new THREE.CylinderGeometry(0.013, 0.018, 0.38, 6);
    const sigArmGeo = new THREE.BoxGeometry(0.145, 0.032, 0.016);
    const lampHousingGeo = new THREE.BoxGeometry(0.044, 0.095, 0.046);
    const lampLensGeo = new THREE.SphereGeometry(0.019, 8, 6);

    const castIronMat = new THREE.MeshStandardMaterial({ color: '#272a2e', metalness: 0.7, roughness: 0.4 });
    const postWhiteMat = new THREE.MeshStandardMaterial({ color: '#f2eee4', roughness: 0.65 });
    const vaneMat = new THREE.MeshStandardMaterial({ color: '#d43c2e', roughness: 0.5 });
    const armMat = new THREE.MeshStandardMaterial({ color: '#cf382c', roughness: 0.5 });

    for (const tile of Object.values(state.tiles)) {
      if (tile.elevation < 1 || tile.rails.length === 0) continue;
      const bld = tile.buildingId ? state.buildings[tile.buildingId] : null;
      const isJunction = tile.rails.length > 1;
      const isSignalBox = bld?.type === 'signal_box';
      if (!isJunction && !isSignalBox) continue;

      const worldPos = hexToWorld(tile.q, tile.r);
      const baseY = elevationToY(tile.elevation);

      if (isJunction) {
        const harp = new THREE.Group();
        harp.position.set(worldPos.x + 0.34, baseY, worldPos.z + 0.28);
        const sBase = new THREE.Mesh(standBaseGeo, castIronMat);
        sBase.position.y = 0.014;
        harp.add(sBase);

        for (const ox of [-0.028, 0.028]) {
          const rib = new THREE.Mesh(harpSideGeo, castIronMat);
          rib.position.set(ox, 0.1, 0);
          harp.add(rib);
        }
        const vane = new THREE.Mesh(vaneGeo, vaneMat);
        vane.position.set(0, 0.19, 0);
        vane.rotation.z = Math.PI / 4;
        harp.add(vane);
        this.signalGroup.add(harp);
      }

      const sigPost = new THREE.Group();
      sigPost.position.set(
        worldPos.x + (isSignalBox ? 0.26 : -0.34),
        baseY,
        worldPos.z + (isSignalBox ? -0.32 : -0.24)
      );

      const postBase = new THREE.Mesh(sigBaseGeo, castIronMat);
      postBase.position.y = 0.016;
      sigPost.add(postBase);

      const mast = new THREE.Mesh(sigMastGeo, postWhiteMat);
      mast.position.y = 0.206;
      mast.castShadow = true;
      sigPost.add(mast);

      const housing = new THREE.Mesh(lampHousingGeo, castIronMat);
      housing.position.set(0, 0.32, 0.016);
      sigPost.add(housing);

      const redLampMat = new THREE.MeshStandardMaterial({
        color: '#ff3b30',
        emissive: '#ff1e14',
        emissiveIntensity: 0.08,
        roughness: 0.25,
      });
      const greenLampMat = new THREE.MeshStandardMaterial({
        color: '#2dd462',
        emissive: '#19c94e',
        emissiveIntensity: 2.2,
        roughness: 0.25,
      });

      const redLens = new THREE.Mesh(lampLensGeo, redLampMat);
      redLens.position.set(0, 0.345, 0.038);
      sigPost.add(redLens);

      const greenLens = new THREE.Mesh(lampLensGeo, greenLampMat);
      greenLens.position.set(0, 0.295, 0.038);
      sigPost.add(greenLens);

      const armPivot = new THREE.Group();
      armPivot.position.set(0, 0.37, 0.02);
      const armMesh = new THREE.Mesh(sigArmGeo, armMat);
      armMesh.position.set(0.068, 0, 0);
      armMesh.castShadow = true;
      armPivot.add(armMesh);
      armPivot.rotation.z = -0.68;
      sigPost.add(armPivot);

      this.signalGroup.add(sigPost);
      this.signalEntries.push({
        hexKey: tile.key,
        armMesh: armPivot as unknown as THREE.Mesh,
        redLampMat,
        greenLampMat,
      });
    }
  }

  updateSignalLights(state: GameState, signalIndex: SignalIndex | null, occupancy: BlockOccupancy): void {
    if (this.signalEntries.length === 0) return;

    const trainHexes = new Set<string>();
    for (const tr of Object.values(state.trains)) {
      if (tr.parkedInYard) continue;
      if (tr.status === 'running' || tr.status === 'waiting_signal') {
        trainHexes.add(tr.lastHexKey);
      }
    }

    for (const entry of this.signalEntries) {
      let occupied = trainHexes.has(entry.hexKey);
      if (!occupied && signalIndex) {
        const blkId = signalIndex.hexToBlock.get(entry.hexKey);
        if (blkId && (occupancy.blockTrains.get(blkId)?.length ?? 0) > 0) {
          occupied = true;
        }
        if (!occupied) {
          const tile = state.tiles[entry.hexKey];
          if (tile) {
            for (const nb of hexNeighbors(tile.q, tile.r)) {
              if (trainHexes.has(nb.key)) {
                occupied = true;
                break;
              }
              const nbBlk = signalIndex.hexToBlock.get(nb.key);
              if (nbBlk && nbBlk !== blkId && (occupancy.blockTrains.get(nbBlk)?.length ?? 0) > 0) {
                occupied = true;
                break;
              }
            }
          }
        }
      }

      if (occupied) {
        entry.armMesh.rotation.z = 0; // horizontal STOP blade
        entry.redLampMat.emissiveIntensity = 2.6;
        entry.greenLampMat.emissiveIntensity = 0.08;
      } else {
        entry.armMesh.rotation.z = -0.68; // lowered/angled CLEAR blade
        entry.redLampMat.emissiveIntensity = 0.08;
        entry.greenLampMat.emissiveIntensity = 2.4;
      }
    }
  }

  setTrackPreview(state: GameState, plan: TrackPlanResult | null, affordable: boolean, invalidHexKey?: string | null): void {
    this.previewGroup.clear();
    if (!plan) return;

    const color = plan.valid && affordable ? '#45d46e' : '#ef5350';
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 });
    const dotGeo = new THREE.BoxGeometry(0.16, 0.055, 0.24);
    const dummy = new THREE.Object3D();

    if (plan.valid && plan.segmentsToAdd.length > 0) {
      const matrices: THREE.Matrix4[] = [];
      for (const seg of plan.segmentsToAdd) {
        const tile = state.tiles[seg.hexKey];
        if (!tile) continue;
        const groundY = tile.elevation === 0 ? 0.08 : elevationToY(tile.elevation);
        for (let i = 0; i < 4; i++) {
          const smp = sampleRailBezier(tile.q, tile.r, seg.portA, seg.portB, seg.elevA, seg.elevB, (i + 0.5) / 4);
          dummy.position.set(smp.x, Math.max(smp.y, groundY) + 0.075, smp.z);
          dummy.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(smp.tx, smp.ty, smp.tz).normalize()
          );
          dummy.updateMatrix();
          matrices.push(dummy.matrix.clone());
        }
      }
      if (matrices.length > 0) {
        const inst = new THREE.InstancedMesh(dotGeo, mat, matrices.length);
        matrices.forEach((m, i) => inst.setMatrixAt(i, m));
        this.previewGroup.add(inst);
      }
    } else if (invalidHexKey && state.tiles[invalidHexKey]) {
      const t = state.tiles[invalidHexKey];
      const c = hexToWorld(t.q, t.r);
      const y = (t.elevation === 0 ? 0.08 : elevationToY(t.elevation)) + 0.07;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.58, 6), mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(c.x, y, c.z);
      this.previewGroup.add(ring);
      void parseHexKey;
    }
  }

  setReshapePreview(state: GameState, reshape: TrackReshapePlan | null, affordable: boolean): void {
    this.previewGroup.clear();
    if (!reshape) return;

    const dotGeo = new THREE.BoxGeometry(0.16, 0.055, 0.24);
    const dummy = new THREE.Object3D();

    // Show old segments being replaced in amber
    if (reshape.oldSegments.length > 0) {
      const oldMat = new THREE.MeshBasicMaterial({ color: '#f5a623', transparent: true, opacity: 0.72 });
      const oldMats: THREE.Matrix4[] = [];
      for (const old of reshape.oldSegments) {
        const tile = state.tiles[old.hexKey];
        if (!tile) continue;
        const groundY = tile.elevation === 0 ? 0.08 : elevationToY(tile.elevation);
        for (let i = 0; i < 4; i++) {
          const smp = sampleRailBezier(
            tile.q,
            tile.r,
            old.rail.portA,
            old.rail.portB,
            old.rail.elevA,
            old.rail.elevB,
            (i + 0.5) / 4
          );
          dummy.position.set(smp.x, Math.max(smp.y, groundY) + 0.065, smp.z);
          dummy.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(smp.tx, smp.ty, smp.tz).normalize()
          );
          dummy.updateMatrix();
          oldMats.push(dummy.matrix.clone());
        }
      }
      if (oldMats.length > 0) {
        const inst = new THREE.InstancedMesh(dotGeo, oldMat, oldMats.length);
        oldMats.forEach((m, i) => inst.setMatrixAt(i, m));
        this.previewGroup.add(inst);
      }
    }

    // Show new reshaped curve in green or red
    if (reshape.valid && reshape.newPlan) {
      const color = affordable ? '#45d46e' : '#ef5350';
      const newMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.88 });
      const newMats: THREE.Matrix4[] = [];
      for (const seg of reshape.newPlan.segmentsToAdd) {
        const tile = state.tiles[seg.hexKey];
        if (!tile) continue;
        const groundY = tile.elevation === 0 ? 0.08 : elevationToY(tile.elevation);
        for (let i = 0; i < 4; i++) {
          const smp = sampleRailBezier(tile.q, tile.r, seg.portA, seg.portB, seg.elevA, seg.elevB, (i + 0.5) / 4);
          dummy.position.set(smp.x, Math.max(smp.y, groundY) + 0.095, smp.z);
          dummy.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(smp.tx, smp.ty, smp.tz).normalize()
          );
          dummy.updateMatrix();
          newMats.push(dummy.matrix.clone());
        }
      }
      if (newMats.length > 0) {
        const inst = new THREE.InstancedMesh(dotGeo, newMat, newMats.length);
        newMats.forEach((m, i) => inst.setMatrixAt(i, m));
        this.previewGroup.add(inst);
      }
    }
  }

  update(morphT: number, showLinesOverlay = false): void {
    this.layer3D.visible = morphT < 0.92;
    this.tracks2D.visible = morphT > 0.2;
    this.lineRibbons.visible = morphT > 0.2 || showLinesOverlay;
  }
}
