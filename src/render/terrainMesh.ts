import * as THREE from 'three';
import { HEX_RADIUS, elevationToY, hexNeighbors, hexToWorld } from '../sim/hex';
import { GameState, HexTile } from '../sim/types';

export class TerrainRenderer {
  public readonly group = new THREE.Group();
  public readonly pickMesh: THREE.InstancedMesh;
  public readonly instanceToHexKey: string[] = [];
  private readonly hexKeyToInstance = new Map<string, number>();

  private waterMesh!: THREE.InstancedMesh;
  private waterTileIndices: Array<{ idx: number; q: number; r: number }> = [];
  private contourLines!: THREE.LineSegments;
  private contourMat!: THREE.LineBasicMaterial;
  private propGroup3D = new THREE.Group();
  private iconGroup2D = new THREE.Group();
  private hoverHexRing: THREE.LineLoop;

  private mat3DColors: Map<number, THREE.Color> = new Map([
    [0, new THREE.Color('#4a8fae')],
    [1, new THREE.Color('#7da964')],
    [2, new THREE.Color('#b6a564')],
    [3, new THREE.Color('#8e8b84')],
  ]);

  private mat2DColors: Map<number, THREE.Color> = new Map([
    [0, new THREE.Color('#7cb8cf')],
    [1, new THREE.Color('#cde0a8')],
    [2, new THREE.Color('#dfcca0')],
    [3, new THREE.Color('#cfc6b8')],
  ]);

  private cityTintMap = new Map<string, 'core' | 'urban' | 'fringe'>();
  private lastColorMorphT = -1;
  private lastRenderedMorphT = 0;

  private readonly cityCore3D = new THREE.Color('#b6ad8e');
  private readonly cityCore2D = new THREE.Color('#dcd2b0');
  private readonly cityUrban3D = new THREE.Color('#a3aa7e');
  private readonly cityUrban2D = new THREE.Color('#d4d6a8');
  private readonly cityFringe3D = new THREE.Color('#90ab71');
  private readonly cityFringe2D = new THREE.Color('#cee0a9');

  private hexMeshes: Array<{ elev: number; mesh: THREE.InstancedMesh; tiles: HexTile[]; mat: THREE.MeshStandardMaterial }> = [];

  constructor(state: GameState) {
    const tileList = Object.values(state.tiles);

    // 1. Stepped hex prisms grouped by elevation (0..3)
    const byElev: Record<number, HexTile[]> = { 0: [], 1: [], 2: [], 3: [] };
    for (const tile of tileList) {
      byElev[tile.elevation].push(tile);
    }

    const dummy = new THREE.Object3D();
    for (const elev of [0, 1, 2, 3]) {
      const list = byElev[elev];
      if (list.length === 0) continue;

      const h = elev === 0 ? 0.25 : elevationToY(elev) + 0.35;
      const geo = new THREE.CylinderGeometry(HEX_RADIUS * 0.992, HEX_RADIUS * 0.992, h, 6);
      // CylinderGeometry 6 sides has vertices at angles 0,60,... or offset 30deg depending on Three version.
      // For pointy-top hex, corners are at 30deg + k*60deg -> default CylinderGeometry(6) has corner at angle 0 (flat-top) or +Z?
      // Three's CylinderGeometry places vertex 0 at (0, y, radius) i.e. +Z (angle 90deg = 30 + 60)! Let's verify: sin(0)=0, cos(0)=1 -> (0, y, R) = pointy-top!
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#ffffff'),
        roughness: elev === 0 ? 0.35 : 0.88,
        metalness: elev === 0 ? 0.1 : 0.02,
      });

      const inst = new THREE.InstancedMesh(geo, mat, list.length);
      inst.receiveShadow = true;
      inst.castShadow = elev > 0;
      const initColor = this.mat3DColors.get(elev)!;

      list.forEach((tile, idx) => {
        const w = hexToWorld(tile.q, tile.r);
        const topY = elev === 0 ? 0.08 : elevationToY(elev);
        dummy.position.set(w.x, topY - h * 0.5, w.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
        inst.setColorAt(idx, initColor);

        if (elev === 0) {
          this.waterTileIndices.push({ idx, q: tile.q, r: tile.r });
        }
      });
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.group.add(inst);
      this.hexMeshes.push({ elev, mesh: inst, tiles: list, mat });
      if (elev === 0) this.waterMesh = inst;
    }

    // 2. Invisible exact top-cap InstancedMesh for pixel-accurate raycasting on stepped cliffs
    const pickGeo = new THREE.CylinderGeometry(HEX_RADIUS * 0.995, HEX_RADIUS * 0.995, 0.06, 6);
    const pickMat = new THREE.MeshBasicMaterial({ visible: false });
    this.pickMesh = new THREE.InstancedMesh(pickGeo, pickMat, tileList.length);
    tileList.forEach((tile, i) => {
      this.instanceToHexKey.push(tile.key);
      this.hexKeyToInstance.set(tile.key, i);
      const w = hexToWorld(tile.q, tile.r);
      const topY = tile.elevation === 0 ? 0.08 : elevationToY(tile.elevation);
      dummy.position.set(w.x, topY - 0.02, w.z);
      dummy.updateMatrix();
      this.pickMesh.setMatrixAt(i, dummy.matrix);
    });
    this.pickMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.pickMesh);

    // 3. Topographic contour lines along elevation boundaries (fade in with morphT)
    this.buildContours(state);
    this.group.add(this.contourLines);

    // 4. Resource props (3D trees/rocks + 2D mineral icons)
    this.buildResourceProps(state);
    this.group.add(this.propGroup3D);
    this.group.add(this.iconGroup2D);

    // 5. Hover highlight ring
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3;
      ringPts.push(new THREE.Vector3(Math.cos(a) * HEX_RADIUS * 0.97, 0.03, Math.sin(a) * HEX_RADIUS * 0.97));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const ringMat = new THREE.LineBasicMaterial({ color: '#fff3a1', transparent: true, opacity: 0.95 });
    this.hoverHexRing = new THREE.LineLoop(ringGeo, ringMat);
    this.hoverHexRing.visible = false;
    this.group.add(this.hoverHexRing);

    this.refreshCityZones(state);
  }

  private buildContours(state: GameState): void {
    const positions: number[] = [];
    for (const tile of Object.values(state.tiles)) {
      const c = hexToWorld(tile.q, tile.r);
      const y = (tile.elevation === 0 ? 0.09 : elevationToY(tile.elevation)) + 0.015;
      const neighbors = hexNeighbors(tile.q, tile.r);
      for (let p = 0; p < 6; p++) {
        const nb = state.tiles[neighbors[p].key];
        if (!nb || nb.elevation < tile.elevation) {
          // Port p edge sits between corner (p*60 - 30) and (p*60 + 30)
          const a1 = (p * Math.PI) / 3 - Math.PI / 6;
          const a2 = (p * Math.PI) / 3 + Math.PI / 6;
          positions.push(
            c.x + Math.cos(a1) * HEX_RADIUS * 0.99,
            y,
            c.z + Math.sin(a1) * HEX_RADIUS * 0.99,
            c.x + Math.cos(a2) * HEX_RADIUS * 0.99,
            y,
            c.z + Math.sin(a2) * HEX_RADIUS * 0.99
          );
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.contourMat = new THREE.LineBasicMaterial({
      color: '#4e4332',
      transparent: true,
      opacity: 0.12,
    });
    this.contourLines = new THREE.LineSegments(geo, this.contourMat);
  }

  private buildResourceProps(state: GameState): void {
    const forests: HexTile[] = [];
    const coals: HexTile[] = [];
    const irons: HexTile[] = [];

    for (const tile of Object.values(state.tiles)) {
      if (tile.buildingId) continue;
      if (tile.resource === 'forest') forests.push(tile);
      else if (tile.resource === 'coal') coals.push(tile);
      else if (tile.resource === 'iron') irons.push(tile);
    }

    const dummy = new THREE.Object3D();

    // 3D Pines (3 per forest hex)
    if (forests.length > 0) {
      const coneGeo = new THREE.ConeGeometry(0.14, 0.38, 6);
      const coneMat = new THREE.MeshStandardMaterial({ color: '#3b6d41', roughness: 0.85 });
      const trunkGeo = new THREE.CylinderGeometry(0.03, 0.035, 0.12, 5);
      const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b492c', roughness: 0.9 });

      const treeMesh = new THREE.InstancedMesh(coneGeo, coneMat, forests.length * 3);
      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, forests.length * 3);
      treeMesh.castShadow = true;

      const offsets = [
        [-0.25, -0.18],
        [0.24, -0.12],
        [0.02, 0.25],
      ];
      let idx = 0;
      for (const t of forests) {
        const w = hexToWorld(t.q, t.r);
        const y = elevationToY(t.elevation);
        for (const [ox, oz] of offsets) {
          const s = 0.85 + ((Math.abs(t.q * 7 + t.r * 13 + idx) % 5) * 0.08);
          dummy.position.set(w.x + ox, y + 0.06, w.z + oz);
          dummy.scale.set(s, s, s);
          dummy.updateMatrix();
          trunkMesh.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(w.x + ox, y + 0.26 * s, w.z + oz);
          dummy.updateMatrix();
          treeMesh.setMatrixAt(idx, dummy.matrix);
          idx++;
        }
      }
      this.propGroup3D.add(trunkMesh, treeMesh);

      // 2D Forest icon discs
      const discGeo = new THREE.CircleGeometry(0.32, 8);
      discGeo.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({ color: '#3d7c47' });
      const discInst = new THREE.InstancedMesh(discGeo, discMat, forests.length);
      forests.forEach((t, i) => {
        const w = hexToWorld(t.q, t.r);
        dummy.position.set(w.x, elevationToY(t.elevation) + 0.03, w.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        discInst.setMatrixAt(i, dummy.matrix);
      });
      this.iconGroup2D.add(discInst);
    }

    // 3D Coal seams
    if (coals.length > 0) {
      const rockGeo = new THREE.DodecahedronGeometry(0.16, 0);
      const rockMat = new THREE.MeshStandardMaterial({ color: '#22262b', roughness: 0.7 });
      const coalInst = new THREE.InstancedMesh(rockGeo, rockMat, coals.length * 2);
      coalInst.castShadow = true;

      const discGeo = new THREE.CircleGeometry(0.3, 6);
      discGeo.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({ color: '#1f2328' });
      const discInst = new THREE.InstancedMesh(discGeo, discMat, coals.length);

      coals.forEach((t, i) => {
        const w = hexToWorld(t.q, t.r);
        const y = elevationToY(t.elevation);
        dummy.position.set(w.x - 0.12, y + 0.08, w.z - 0.08);
        dummy.scale.set(1.1, 0.85, 1.0);
        dummy.updateMatrix();
        coalInst.setMatrixAt(i * 2, dummy.matrix);

        dummy.position.set(w.x + 0.14, y + 0.06, w.z + 0.12);
        dummy.scale.set(0.8, 0.7, 0.8);
        dummy.updateMatrix();
        coalInst.setMatrixAt(i * 2 + 1, dummy.matrix);

        dummy.position.set(w.x, y + 0.03, w.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        discInst.setMatrixAt(i, dummy.matrix);
      });
      this.propGroup3D.add(coalInst);
      this.iconGroup2D.add(discInst);
    }

    // 3D Iron ore veins
    if (irons.length > 0) {
      const oreGeo = new THREE.DodecahedronGeometry(0.17, 0);
      const oreMat = new THREE.MeshStandardMaterial({ color: '#9c4b34', roughness: 0.65, metalness: 0.2 });
      const ironInst = new THREE.InstancedMesh(oreGeo, oreMat, irons.length * 2);
      ironInst.castShadow = true;

      const discGeo = new THREE.CircleGeometry(0.3, 6);
      discGeo.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({ color: '#a84a2f' });
      const discInst = new THREE.InstancedMesh(discGeo, discMat, irons.length);

      irons.forEach((t, i) => {
        const w = hexToWorld(t.q, t.r);
        const y = elevationToY(t.elevation);
        dummy.position.set(w.x - 0.1, y + 0.09, w.z + 0.1);
        dummy.scale.set(1.05, 0.9, 1.0);
        dummy.updateMatrix();
        ironInst.setMatrixAt(i * 2, dummy.matrix);

        dummy.position.set(w.x + 0.15, y + 0.07, w.z - 0.08);
        dummy.scale.set(0.8, 0.7, 0.8);
        dummy.updateMatrix();
        ironInst.setMatrixAt(i * 2 + 1, dummy.matrix);

        dummy.position.set(w.x, y + 0.03, w.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        discInst.setMatrixAt(i, dummy.matrix);
      });
      this.propGroup3D.add(ironInst);
      this.iconGroup2D.add(discInst);
    }
  }

  refreshResources(state: GameState): void {
    this.propGroup3D.clear();
    this.iconGroup2D.clear();
    this.buildResourceProps(state);
    this.refreshCityZones(state);
  }

  refreshCityZones(state: GameState): void {
    this.cityTintMap.clear();
    const setTint = (key: string, tier: 'core' | 'urban' | 'fringe') => {
      const prev = this.cityTintMap.get(key);
      if (prev === 'core') return;
      if (prev === 'urban' && tier === 'fringe') return;
      this.cityTintMap.set(key, tier);
    };

    for (const bld of Object.values(state.buildings)) {
      if (bld.type !== 'town') continue;
      setTint(bld.hexKey, 'core');
      const tTile = state.tiles[bld.hexKey];
      if (!tTile) continue;

      for (const nb of hexNeighbors(tTile.q, tTile.r)) {
        const nbTile = state.tiles[nb.key];
        if (!nbTile || nbTile.elevation < 1) continue;
        if (nbTile.buildingId || nbTile.rails.length > 0) {
          setTint(nbTile.key, 'urban');
          const nbBld = nbTile.buildingId ? state.buildings[nbTile.buildingId] : null;
          if (nbBld?.type === 'train_stop') {
            for (const snb of hexNeighbors(nbTile.q, nbTile.r)) {
              const sTile = state.tiles[snb.key];
              const sBld = sTile?.buildingId ? state.buildings[sTile.buildingId] : null;
              if (
                sTile &&
                sTile.elevation >= 1 &&
                sBld &&
                (sBld.type === 'storage_yard' ||
                  sBld.type === 'smelter' ||
                  sBld.type === 'rolling_mill' ||
                  sBld.type === 'machine_works')
              ) {
                setTint(sTile.key, 'urban');
              }
            }
          }
        } else if (bld.level >= 2) {
          setTint(nbTile.key, 'fringe');
        }
      }
    }

    this.lastColorMorphT = -1;
    this.applyTileColors(this.lastRenderedMorphT);
  }

  private applyTileColors(morphT: number): void {
    const baseColor = new THREE.Color();
    const tintColor = new THREE.Color();
    for (const h of this.hexMeshes) {
      const c3 = this.mat3DColors.get(h.elev)!;
      const c2 = this.mat2DColors.get(h.elev)!;
      baseColor.copy(c3).lerp(c2, morphT);

      h.tiles.forEach((tile, idx) => {
        const tier = h.elev >= 1 ? this.cityTintMap.get(tile.key) : undefined;
        if (tier === 'core') {
          tintColor.copy(this.cityCore3D).lerp(this.cityCore2D, morphT);
          h.mesh.setColorAt(idx, tintColor);
        } else if (tier === 'urban') {
          tintColor.copy(this.cityUrban3D).lerp(this.cityUrban2D, morphT);
          h.mesh.setColorAt(idx, tintColor);
        } else if (tier === 'fringe') {
          tintColor.copy(this.cityFringe3D).lerp(this.cityFringe2D, morphT);
          h.mesh.setColorAt(idx, tintColor);
        } else {
          h.mesh.setColorAt(idx, baseColor);
        }
      });
      if (h.mesh.instanceColor) {
        h.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  setHoveredHex(tile: HexTile | null, status: 'default' | 'valid' | 'invalid' = 'default'): void {
    if (!tile) {
      this.hoverHexRing.visible = false;
      return;
    }
    const w = hexToWorld(tile.q, tile.r);
    const y = tile.elevation === 0 ? 0.09 : elevationToY(tile.elevation);
    this.hoverHexRing.position.set(w.x, y, w.z);
    const mat = this.hoverHexRing.material as THREE.LineBasicMaterial;
    mat.color.set(status === 'valid' ? '#4be078' : status === 'invalid' ? '#ef5350' : '#fff3a1');
    this.hoverHexRing.visible = true;
  }

  update(morphT: number, timeSec: number): void {
    this.lastRenderedMorphT = morphT;
    // Morph terrain colors from warm 3D diorama -> crisp 2D vintage topo atlas
    if (Math.abs(morphT - this.lastColorMorphT) > 0.006) {
      this.applyTileColors(morphT);
      this.lastColorMorphT = morphT;
    }

    // Contour lines brighten in 2D map view
    this.contourMat.opacity = THREE.MathUtils.lerp(0.14, 0.65, morphT);

    // Cross-fade 3D resource props vs 2D schematic icons
    const s3 = Math.max(0.001, 1 - morphT);
    this.propGroup3D.visible = morphT < 0.97;
    this.propGroup3D.scale.set(1, s3, 1);
    this.iconGroup2D.visible = morphT > 0.15;

    // Gentle water shimmer in 3D view
    if (this.waterMesh && morphT < 0.85) {
      const dummy = new THREE.Object3D();
      const h = 0.25;
      for (const wt of this.waterTileIndices) {
        const w = hexToWorld(wt.q, wt.r);
        const ripple = Math.sin(timeSec * 1.8 + wt.q * 0.8 + wt.r * 0.6) * 0.015 * (1 - morphT);
        dummy.position.set(w.x, 0.08 + ripple - h * 0.5, w.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.waterMesh.setMatrixAt(wt.idx, dummy.matrix);
      }
      this.waterMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
