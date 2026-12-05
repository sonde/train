import * as THREE from 'three';
import { getAdjacentBuildings } from '../sim/economy';
import { elevationToY, hexToWorld, isStraightRailPair } from '../sim/hex';
import { Building, BuildingType, GameState } from '../sim/types';

interface BuildingVisual {
  root: THREE.Group;
  group3D: THREE.Group;
  group2D: THREE.Group;
  waterwheel?: THREE.Object3D;
  waterRing?: THREE.Mesh;
  level: number;
}

const ICON_COLORS: Record<BuildingType, string> = {
  railworks: '#c44234',
  coal_mine: '#2b2d30',
  iron_mine: '#9e472c',
  lumber_camp: '#5f4328',
  water_pump: '#2d8ac8',
  train_stop: '#d99a3b',
  coaling_tower: '#3f3b37',
  water_tower: '#3887b8',
  depot: '#8c4b39',
  storage_yard: '#7a6345',
  smelter: '#d95e28',
  town: '#d9b573',
};

export class BuildingRenderer {
  public readonly group = new THREE.Group();
  private visuals = new Map<string, BuildingVisual>();
  private linksGroup = new THREE.Group();
  private lastLinkSig = '';

  constructor() {
    this.group.add(this.linksGroup);
  }

  private build3DModel(state: GameState, bld: Building): { group: THREE.Group; waterwheel?: THREE.Object3D; waterRing?: THREE.Mesh } {
    const g = new THREE.Group();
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
    g.rotation.y = rotY;

    const brickMat = new THREE.MeshStandardMaterial({ color: '#9c4334', roughness: 0.8 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#7c5534', roughness: 0.85 });
    const darkTimberMat = new THREE.MeshStandardMaterial({ color: '#453428', roughness: 0.85 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#86837c', roughness: 0.9 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#434b54', roughness: 0.75 });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#393e44', metalness: 0.45, roughness: 0.5 });
    const waterMat = new THREE.MeshStandardMaterial({ color: '#3da2df', roughness: 0.25 });

    let waterwheel: THREE.Object3D | undefined;
    let waterRing: THREE.Mesh | undefined;

    if (bld.type === 'railworks') {
      const shed = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.34, 0.64), brickMat);
      shed.position.set(0, 0.17, -0.28);
      shed.castShadow = true;
      g.add(shed);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.68), roofMat);
      roof.position.set(0, 0.37, -0.28);
      roof.castShadow = true;
      g.add(roof);

      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 0.62, 8), brickMat);
      stack.position.set(0.32, 0.31, -0.45);
      stack.castShadow = true;
      g.add(stack);

      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.22, 10), woodMat);
      tank.position.set(-0.34, 0.3, 0.32);
      tank.castShadow = true;
      g.add(tank);

      const stand = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.16), darkTimberMat);
      stand.position.set(-0.34, 0.1, 0.32);
      g.add(stand);

      if (bld.level >= 2) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.35), brickMat);
        wing.position.set(0.1, 0.13, 0.36);
        wing.castShadow = true;
        g.add(wing);
      }
    } else if (bld.type === 'coal_mine' || bld.type === 'iron_mine') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.55), stoneMat);
      base.position.set(0, 0.06, 0);
      base.receiveShadow = true;
      g.add(base);

      // Headframe derrick
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.2, 0.55, 4), darkTimberMat);
      tower.position.set(-0.1, 0.34, -0.05);
      tower.castShadow = true;
      g.add(tower);

      const shed = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.3), woodMat);
      shed.position.set(0.16, 0.18, 0.1);
      shed.castShadow = true;
      g.add(shed);

      const pileColor = bld.type === 'coal_mine' ? '#202428' : '#a34930';
      const pile = new THREE.Mesh(
        new THREE.ConeGeometry(0.19, 0.16, 6),
        new THREE.MeshStandardMaterial({ color: pileColor, roughness: 0.85 })
      );
      pile.position.set(0.14, 0.14, -0.18);
      g.add(pile);

      if (bld.level >= 2) {
        const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.36, 8), ironMat);
        silo.position.set(-0.22, 0.24, 0.18);
        silo.castShadow = true;
        g.add(silo);
      }
      if (bld.level >= 3) {
        const secondDerrick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 0.45, 4), ironMat);
        secondDerrick.position.set(0.22, 0.28, -0.18);
        g.add(secondDerrick);
      }
    } else if (bld.type === 'lumber_camp') {
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.32), woodMat);
      cabin.position.set(-0.12, 0.11, -0.08);
      cabin.castShadow = true;
      g.add(cabin);

      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.16, 4), roofMat);
      roof.position.set(-0.12, 0.29, -0.08);
      roof.rotation.y = Math.PI / 4;
      g.add(roof);

      for (let i = 0; i < 3; i++) {
        const log = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.36, 6), woodMat);
        log.rotation.z = Math.PI / 2;
        log.position.set(0.18, 0.05 + (i === 2 ? 0.07 : 0), 0.1 + (i % 2) * 0.09);
        log.castShadow = true;
        g.add(log);
      }

      if (bld.level >= 2) {
        const crane = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.08), darkTimberMat);
        crane.position.set(0.24, 0.18, -0.18);
        g.add(crane);
      }
    } else if (bld.type === 'water_pump') {
      const house = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.26, 0.36), stoneMat);
      house.position.set(0, 0.13, 0);
      house.castShadow = true;
      g.add(house);

      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 6, 10), woodMat);
      wheel.position.set(0.24, 0.15, 0);
      wheel.rotation.y = Math.PI / 2;
      wheel.castShadow = true;
      g.add(wheel);
      waterwheel = wheel;

      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 6), ironMat);
      pipe.position.set(-0.15, 0.28, 0);
      g.add(pipe);
    } else if (bld.type === 'train_stop') {
      const plat = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.06, 0.26), woodMat);
      plat.position.set(0, 0.03, 0.25);
      plat.receiveShadow = true;
      g.add(plat);

      const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.04, 0.24), roofMat);
      canopy.position.set(0, 0.24, 0.25);
      canopy.castShadow = true;
      g.add(canopy);

      for (const px of [-0.25, 0.25]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.04), darkTimberMat);
        post.position.set(px, 0.13, 0.25);
        g.add(post);
      }
      if (bld.level >= 2) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.14), woodMat);
        crate.position.set(-0.15, 0.12, -0.25);
        g.add(crate);
      }
    } else if (bld.type === 'coaling_tower') {
      const legs = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.26, 0.12), darkTimberMat);
      legs.position.set(0, 0.13, -0.26);
      g.add(legs);

      const bunker = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.26, 0.34), ironMat);
      bunker.position.set(0, 0.36, -0.14);
      bunker.castShadow = true;
      g.add(bunker);
    } else if (bld.type === 'water_tower') {
      for (const [lx, lz] of [
        [-0.1, 0.16],
        [0.1, 0.16],
        [-0.1, 0.34],
        [0.1, 0.34],
      ]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.04), darkTimberMat);
        leg.position.set(lx, 0.14, lz);
        g.add(leg);
      }
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.24, 10), woodMat);
      barrel.position.set(0, 0.38, 0.25);
      barrel.castShadow = true;
      g.add(barrel);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.1, 10), roofMat);
      cap.position.set(0, 0.55, 0.25);
      g.add(cap);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.018, 6, 14), waterMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.38, 0.25);
      g.add(ring);
      waterRing = ring;
    } else if (bld.type === 'depot') {
      const shed = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.28, 0.34), brickMat);
      shed.position.set(0, 0.14, -0.26);
      shed.castShadow = true;
      g.add(shed);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.06, 0.38), roofMat);
      roof.position.set(0, 0.3, -0.26);
      g.add(roof);
    } else if (bld.type === 'storage_yard') {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.05, 0.62), stoneMat);
      deck.position.set(0, 0.025, 0);
      deck.receiveShadow = true;
      g.add(deck);

      // Stacked iron rails
      for (let i = 0; i < 3; i++) {
        const railBar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.05), ironMat);
        railBar.position.set(-0.1, 0.07 + (i === 2 ? 0.04 : 0), -0.14 + (i % 2) * 0.08);
        railBar.castShadow = true;
        g.add(railBar);
      }

      // Stacked wooden sleepers
      for (let i = 0; i < 3; i++) {
        const sleeper = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.045, 0.06), woodMat);
        sleeper.position.set(-0.08, 0.07 + (i === 2 ? 0.045 : 0), 0.12 + (i % 2) * 0.08);
        sleeper.castShadow = true;
        g.add(sleeper);
      }

      // Yard office shed
      const shed = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), darkTimberMat);
      shed.position.set(0.2, 0.14, -0.15);
      shed.castShadow = true;
      g.add(shed);

      if (bld.level >= 2) {
        const crateStack = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), woodMat);
        crateStack.position.set(0.2, 0.14, 0.15);
        crateStack.castShadow = true;
        g.add(crateStack);
      }
    } else if (bld.type === 'smelter') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.62), stoneMat);
      base.position.set(0, 0.04, 0);
      base.receiveShadow = true;
      g.add(base);

      const hall = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.32, 0.42), brickMat);
      hall.position.set(-0.06, 0.22, 0);
      hall.castShadow = true;
      g.add(hall);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.46), roofMat);
      roof.position.set(-0.06, 0.41, 0);
      roof.castShadow = true;
      g.add(roof);

      const hearth = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.12, 0.12),
        new THREE.MeshStandardMaterial({ color: '#ff6a1a', emissive: '#ff4800', emissiveIntensity: 1.2, roughness: 0.4 })
      );
      hearth.position.set(0.21, 0.14, 0.06);
      g.add(hearth);

      const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.11, 0.68, 8), ironMat);
      chimney.position.set(0.18, 0.38, -0.14);
      chimney.castShadow = true;
      g.add(chimney);

      if (bld.level >= 2) {
        const chimney2 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 0.56, 8), ironMat);
        chimney2.position.set(-0.2, 0.36, -0.16);
        chimney2.castShadow = true;
        g.add(chimney2);
      }
    } else if (bld.type === 'town') {
      // Town plaza pad: earthy village square at Lv1 -> paved cobblestone plaza at Lv2+
      const plazaMat = new THREE.MeshStandardMaterial({
        color: bld.level === 1 ? '#a89878' : '#7f7c76',
        roughness: 0.92,
      });
      const plaza = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.03, 6), plazaMat);
      plaza.position.set(0, 0.015, 0);
      plaza.receiveShadow = true;
      g.add(plaza);

      // Modest nondescript cottages & timber shed at Lv1; taller brick town blocks at Lv2+
      const cottageRoofMat = new THREE.MeshStandardMaterial({ color: '#7e6f5c', roughness: 0.85 });
      const starterHouses: Array<[number, number, number, number, string, boolean]> = [
        [-0.24, -0.18, 0.92, 0.16, '#d8cab2', false],
        [0.22, -0.15, 0.86, 0.15, '#cbbba0', false],
        [-0.14, 0.24, 1.0, 0.17, '#c4b49a', false],
        [0.24, 0.21, 0.9, 0.14, '#8d6b47', true], // small wooden shed / barn
      ];
      for (const [hx, hz, s, h, col, isBarn] of starterHouses) {
        const bodyMat =
          bld.level >= 3 && !isBarn
            ? brickMat
            : new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 });
        const bh = h * (bld.level >= 2 ? 1.25 : 1.0);
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.2 * s, bh, 0.18 * s), bodyMat);
        body.position.set(hx, bh * 0.5 + 0.03, hz);
        body.castShadow = true;
        g.add(body);

        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(0.165 * s, 0.11 * s, 4),
          bld.level >= 2 ? brickMat : isBarn ? woodMat : cottageRoofMat
        );
        roof.position.set(hx, bh + 0.03 + 0.055 * s, hz);
        roof.rotation.y = Math.PI / 4;
        roof.castShadow = true;
        g.add(roof);
      }

      if (bld.level === 1) {
        // Simple courtyard well & low wooden fence posts showing modest rural start
        const well = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.06, 8), stoneMat);
        well.position.set(0.02, 0.06, 0.02);
        g.add(well);
        for (const [fx, fz] of [
          [-0.08, -0.34],
          [0.08, -0.34],
          [-0.36, 0.04],
          [0.36, 0.06],
        ]) {
          const bush = new THREE.Mesh(
            new THREE.SphereGeometry(0.042, 6, 5),
            new THREE.MeshStandardMaterial({ color: '#4c7742', roughness: 0.9 })
          );
          bush.position.set(fx, 0.05, fz);
          g.add(bush);
        }
      }

      if (bld.level >= 2) {
        const hall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.22), stoneMat);
        hall.position.set(0.02, 0.19, -0.02);
        hall.castShadow = true;
        g.add(hall);
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 4), roofMat);
        spire.position.set(0.02, 0.47, -0.02);
        spire.rotation.y = Math.PI / 4;
        g.add(spire);
      }

      if (bld.level >= 3) {
        // Warm glowing factory/exchange annex & streetlamps for industrialized City View
        const winMat = new THREE.MeshStandardMaterial({
          color: '#ffd078',
          emissive: '#ffa830',
          emissiveIntensity: 0.95,
          roughness: 0.3,
        });
        const annex = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.16), brickMat);
        annex.position.set(-0.02, 0.15, -0.26);
        annex.castShadow = true;
        g.add(annex);
        const glowWin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.17), winMat);
        glowWin.position.set(-0.02, 0.16, -0.26);
        g.add(glowWin);
        for (const [lx, lz] of [
          [-0.14, 0.05],
          [0.16, 0.05],
        ]) {
          const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), winMat);
          lamp.position.set(lx, 0.14, lz);
          g.add(lamp);
        }
      }
    }

    return { group: g, waterwheel, waterRing };
  }

  private build2DIcon(bld: Building): THREE.Group {
    const g = new THREE.Group();
    const color = ICON_COLORS[bld.type] ?? '#666666';
    const geo =
      bld.type === 'town' || bld.type === 'railworks'
        ? new THREE.CircleGeometry(0.42, 8)
        : new THREE.BoxGeometry(0.46, 0.05, 0.46);
    if (bld.type === 'town' || bld.type === 'railworks') {
      geo.rotateX(-Math.PI / 2);
    }
    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.08;
    g.add(mesh);

    const ringGeo = new THREE.RingGeometry(0.36, 0.44, 12);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    if (bld.type === 'railworks' || bld.type === 'town') {
      const rMesh = new THREE.Mesh(ringGeo, ringMat);
      rMesh.position.y = 0.085;
      g.add(rMesh);
    }
    return g;
  }

  sync(state: GameState, morphT: number, dt: number): void {
    const aliveIds = new Set(Object.keys(state.buildings));
    for (const [id, vis] of this.visuals.entries()) {
      if (!aliveIds.has(id)) {
        this.group.remove(vis.root);
        this.visuals.delete(id);
      }
    }

    for (const bld of Object.values(state.buildings)) {
      let vis = this.visuals.get(bld.id);
      if (!vis || vis.level !== bld.level) {
        if (vis) this.group.remove(vis.root);
        const root = new THREE.Group();
        const tile = state.tiles[bld.hexKey];
        if (tile) {
          const w = hexToWorld(tile.q, tile.r);
          root.position.set(w.x, elevationToY(tile.elevation), w.z);
        }
        const m3 = this.build3DModel(state, bld);
        const m2 = this.build2DIcon(bld);
        root.add(m3.group);
        root.add(m2);
        this.group.add(root);
        vis = {
          root,
          group3D: m3.group,
          group2D: m2,
          waterwheel: m3.waterwheel,
          waterRing: m3.waterRing,
          level: bld.level,
        };
        this.visuals.set(bld.id, vis);
      }

      // Morph 3D -> 2D icon
      const s3 = Math.max(0.001, 1 - morphT);
      vis.group3D.visible = morphT < 0.96;
      vis.group3D.scale.set(1, s3, 1);
      vis.group2D.visible = morphT > 0.25;

      if (vis.waterwheel) {
        vis.waterwheel.rotation.x += dt * 1.9;
      }
      if (vis.waterRing) {
        const pct = bld.storage.water / Math.max(1, bld.capacity);
        const mat = vis.waterRing.material as THREE.MeshStandardMaterial;
        mat.color.set(pct < 0.15 ? '#e0533c' : '#3da2df');
      }
    }

    // Visual cargo link beams between Train Stops and adjacent Mines/Camps/Pumps/Towns
    const linkSig = Object.keys(state.buildings).sort().join(',');
    if (linkSig !== this.lastLinkSig) {
      this.lastLinkSig = linkSig;
      this.rebuildLinks(state);
    }
    this.linksGroup.visible = morphT < 0.94;
  }

  private rebuildLinks(state: GameState): void {
    for (const child of this.linksGroup.children) {
      const m = child as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    }
    this.linksGroup.clear();

    const townRoadMat = new THREE.MeshStandardMaterial({
      color: '#b9aa8b',
      roughness: 0.94,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const serviceRoadMat = new THREE.MeshStandardMaterial({
      color: '#9d8c6c',
      roughness: 0.94,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const seenPairs = new Set<string>();
    const hashKeys = (a: string, b: string): number => {
      const s = a < b ? `${a}|${b}` : `${b}|${a}`;
      let h = 0;
      for (let i = 0; i < s.length; i++) {
        h = (h * 31 + s.charCodeAt(i)) | 0;
      }
      return h;
    };

    for (const bld of Object.values(state.buildings)) {
      const isStopSource = bld.type === 'train_stop' || bld.type === 'water_tower';
      const isTownSource = bld.type === 'town';
      if (!isStopSource && !isTownSource) continue;

      const tA = state.tiles[bld.hexKey];
      if (!tA) continue;
      const wA = hexToWorld(tA.q, tA.r);
      const yA = elevationToY(tA.elevation) + 0.014;

      for (const adj of getAdjacentBuildings(state, bld.hexKey)) {
        const validTarget = isStopSource
          ? adj.type === 'coal_mine' ||
            adj.type === 'iron_mine' ||
            adj.type === 'lumber_camp' ||
            adj.type === 'water_pump' ||
            adj.type === 'storage_yard' ||
            adj.type === 'smelter' ||
            adj.type === 'town'
          : adj.type === 'storage_yard' || adj.type === 'smelter';
        if (!validTarget) continue;

        const pairKey = bld.id < adj.id ? `${bld.id}:${adj.id}` : `${adj.id}:${bld.id}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const tB = state.tiles[adj.hexKey];
        if (!tB) continue;
        const wB = hexToWorld(tB.q, tB.r);
        const yB = elevationToY(tB.elevation) + 0.014;

        const dx = wB.x - wA.x;
        const dz = wB.z - wA.z;
        const horizLen = Math.hypot(dx, dz);
        if (horizLen < 0.1) continue;

        const perpX = -dz / horizLen;
        const perpZ = dx / horizLen;
        const sign = hashKeys(tA.key, tB.key) % 2 === 0 ? 1 : -1;
        const curveOffset = sign * 0.15;

        const p0 = new THREE.Vector3(wA.x + dx * 0.18, yA, wA.z + dz * 0.18);
        const p2 = new THREE.Vector3(wA.x + dx * 0.78, yB, wA.z + dz * 0.78);
        const p1 = new THREE.Vector3(
          wA.x + dx * 0.48 + perpX * curveOffset,
          (yA + yB) * 0.5,
          wA.z + dz * 0.48 + perpZ * curveOffset
        );

        const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
        const segments = 9;
        const pts = curve.getPoints(segments);
        const isTownRoad = bld.type === 'town' || adj.type === 'town';
        const halfWidth = isTownRoad ? 0.075 : 0.055;

        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];

        for (let i = 0; i < pts.length; i++) {
          const prev = pts[Math.max(0, i - 1)];
          const next = pts[Math.min(pts.length - 1, i + 1)];
          const tx = next.x - prev.x;
          const tz = next.z - prev.z;
          const tLen = Math.hypot(tx, tz) || 1;
          const nx = -tz / tLen;
          const nz = tx / tLen;
          const p = pts[i];

          positions.push(p.x - nx * halfWidth, p.y, p.z - nz * halfWidth);
          positions.push(p.x + nx * halfWidth, p.y, p.z + nz * halfWidth);
          uvs.push(0, i / segments, 1, i / segments);

          if (i < pts.length - 1) {
            const base = i * 2;
            indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
          }
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();

        const roadMesh = new THREE.Mesh(geo, isTownRoad ? townRoadMat : serviceRoadMat);
        roadMesh.receiveShadow = true;
        this.linksGroup.add(roadMesh);
      }
    }
  }
}
