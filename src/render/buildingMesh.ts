import * as THREE from 'three';
import { getAdjacentBuildings } from '../sim/economy';
import { elevationToY, hexToWorld, isStraightRailPair } from '../sim/hex';
import { Building, BuildingType, GameState } from '../sim/types';
import {
  getBrickTexture,
  getSlateRoofTexture,
  getStoneMasonryTexture,
  getWarmWindowTexture,
  getWoodPlankTexture,
} from './textures';

interface BuildingVisual {
  root: THREE.Group;
  group3D: THREE.Group;
  group2D: THREE.Group;
  waterwheel?: THREE.Object3D;
  waterRing?: THREE.Mesh;
  hexKey: string;
  type: BuildingType;
  elevation: number;
  level: number;
  parallelTracks: number;
  yardStockSig?: string;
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
  signal_box: '#c84836',
  cattle_ranch: '#7d5b32',
  ski_resort: '#57a8d9',
  depot: '#8c4b39',
  storage_yard: '#7a6345',
  smelter: '#d95e28',
  rolling_mill: '#4e7a9e',
  machine_works: '#b87c32',
  town: '#d9b573',
};

export class BuildingRenderer {
  public readonly group = new THREE.Group();
  public hiddenBuildingId: string | null = null;
  private visuals = new Map<string, BuildingVisual>();
  private linksGroup = new THREE.Group();
  private lastLinkSig = '';

  constructor() {
    this.group.add(this.linksGroup);
  }

  public clear(): void {
    for (const vis of this.visuals.values()) {
      this.group.remove(vis.root);
    }
    this.visuals.clear();
    this.linksGroup.clear();
    this.lastLinkSig = '';
    this.hiddenBuildingId = null;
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

    const brickTex = getBrickTexture();
    const woodTex = getWoodPlankTexture();
    const slateTex = getSlateRoofTexture();
    const stoneTex = getStoneMasonryTexture();
    const winTex = getWarmWindowTexture();

    const brickMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: brickTex, roughness: 0.8 });
    const woodMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: woodTex, roughness: 0.84 });
    const darkTimberMat = new THREE.MeshStandardMaterial({ color: '#b89b80', map: woodTex, roughness: 0.86 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: stoneTex, roughness: 0.88 });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: slateTex, roughness: 0.76 });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#5a626b', metalness: 0.45, roughness: 0.46 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d4a644', metalness: 0.75, roughness: 0.28 });
    const copperMat = new THREE.MeshStandardMaterial({ color: '#4e8a77', metalness: 0.35, roughness: 0.5 });
    const warmWinMat = new THREE.MeshStandardMaterial({
      color: '#ffd88a',
      map: winTex,
      emissive: '#ffaa38',
      emissiveMap: winTex,
      emissiveIntensity: 0.85,
      roughness: 0.3,
    });
    const waterMat = new THREE.MeshStandardMaterial({ color: '#3da2df', roughness: 0.25 });

    const createPitchedRoof = (
      widthX: number,
      ridgeH: number,
      lengthZ: number,
      slopeMat: THREE.Material,
      ridgeMat: THREE.Material,
      gableMat?: THREE.Material
    ): THREE.Group => {
      const rg = new THREE.Group();
      const halfZ = lengthZ * 0.5;
      const slopeLen = Math.hypot(halfZ, ridgeH) + 0.02;
      const tilt = Math.atan2(ridgeH, halfZ);
      for (const s of [-1, 1]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(widthX, 0.022, slopeLen), slopeMat);
        panel.position.set(0, ridgeH * 0.5, s * halfZ * 0.5);
        panel.rotation.x = s * tilt;
        panel.castShadow = true;
        rg.add(panel);
      }
      const ridge = new THREE.Mesh(new THREE.BoxGeometry(widthX + 0.015, 0.024, 0.03), ridgeMat);
      ridge.position.set(0, ridgeH, 0);
      rg.add(ridge);
      if (gableMat) {
        const shape = new THREE.Shape();
        shape.moveTo(-halfZ + 0.015, 0);
        shape.lineTo(halfZ - 0.015, 0);
        shape.lineTo(0, ridgeH - 0.006);
        shape.closePath();
        const gableGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.024, bevelEnabled: false });
        gableGeo.rotateY(Math.PI / 2);
        for (const gx of [-widthX * 0.5 + 0.012, widthX * 0.5 - 0.036]) {
          const gable = new THREE.Mesh(gableGeo, gableMat);
          gable.position.set(gx, 0, 0);
          rg.add(gable);
        }
      }
      return rg;
    };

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

      const shedWin = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.08), warmWinMat);
      shedWin.position.set(0.16, 0.2, 0.252);
      g.add(shedWin);

      // Spoked winding sheave wheel atop headframe
      const sheave = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.015, 6, 10), ironMat);
      sheave.position.set(-0.1, 0.62, -0.05);
      sheave.castShadow = true;
      g.add(sheave);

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
      const parallelCount = Math.max(1, Math.min(3, bld.parallelTracks ?? 1));
      const multiTrack = (tile?.rails.length ?? 1) >= 2 || parallelCount >= 2;
      const platZ = parallelCount >= 3 ? 0.5 : parallelCount >= 2 ? 0.455 : multiTrack ? 0.43 : 0.365;
      const oppPlatZ = parallelCount >= 3 ? -0.49 : parallelCount >= 2 ? -0.445 : multiTrack ? -0.42 : -0.34;
      // Shift platform & awning cleanly clear of track ballast and parallel station tracks
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.03, 0.22), stoneMat);
      curb.position.set(0, 0.015, platZ);
      curb.receiveShadow = true;
      g.add(curb);

      const plat = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.045, 0.19), woodMat);
      plat.position.set(0, 0.042, platZ);
      plat.receiveShadow = true;
      g.add(plat);

      // Neat pitched slate station platform awning with Victorian brick ticket kiosk
      const canopy = createPitchedRoof(0.66, 0.052, 0.2, roofMat, ironMat);
      canopy.position.set(0, 0.242, platZ + 0.01);
      g.add(canopy);

      for (const px of [-0.25, 0.25]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.19, 6), ironMat);
        post.position.set(px, 0.145, platZ + 0.01);
        g.add(post);
      }

      const kiosk = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.12), brickMat);
      kiosk.position.set(0, 0.14, platZ + 0.04);
      kiosk.castShadow = true;
      g.add(kiosk);

      const kioskWin = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.07), warmWinMat);
      kioskWin.position.set(0, 0.15, platZ - 0.022);
      kioskWin.rotation.y = Math.PI;
      g.add(kioskWin);

      // Warm station platform lantern clear of awning
      const lampPost = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.017, 0.15, 6), ironMat);
      lampPost.position.set(0.35, 0.135, platZ - 0.065);
      g.add(lampPost);
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), warmWinMat);
      lantern.position.set(0.35, 0.215, platZ - 0.065);
      g.add(lantern);

      if (bld.level >= 2 || parallelCount >= 2) {
        // Opposite platform for parallel passing tracks, goods depot shed, & brass station clock!
        const oppositePlat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.045, 0.18), stoneMat);
        oppositePlat.position.set(0, 0.04, oppPlatZ);
        oppositePlat.receiveShadow = true;
        g.add(oppositePlat);

        const goodsShed = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.13), brickMat);
        goodsShed.position.set(-0.18, 0.13, oppPlatZ - 0.01);
        goodsShed.castShadow = true;
        g.add(goodsShed);

        const goodsRoof = createPitchedRoof(0.28, 0.06, 0.17, roofMat, ironMat);
        goodsRoof.position.set(-0.18, 0.23, oppPlatZ - 0.01);
        g.add(goodsRoof);

        const clock = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.018, 12), warmWinMat);
        clock.rotation.x = Math.PI / 2;
        clock.position.set(0, 0.215, platZ - 0.025);
        g.add(clock);

        // Victorian iron footbridge spanning across parallel tracks so passengers cross safely
        const spanZ = Math.abs(platZ - oppPlatZ);
        const bridgeY = 0.295;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.024, spanZ), ironMat);
        deck.position.set(0.2, bridgeY, (platZ + oppPlatZ) * 0.5);
        deck.castShadow = true;
        g.add(deck);
        for (const railSide of [-0.048, 0.048]) {
          const railing = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.045, spanZ), brassMat);
          railing.position.set(0.2 + railSide, bridgeY + 0.03, (platZ + oppPlatZ) * 0.5);
          g.add(railing);
        }
        for (const legZ of [platZ - 0.04, oppPlatZ + 0.04]) {
          const stairTower = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.26, 0.07), ironMat);
          stairTower.position.set(0.2, 0.165, legZ);
          g.add(stairTower);
        }
      }
      if (parallelCount >= 3) {
        // Grand 3-track terminal roof arches spanning the entire triple-track station bay
        const archMat = new THREE.MeshStandardMaterial({
          color: '#dce8f0',
          roughness: 0.25,
          metalness: 0.15,
          transparent: true,
          opacity: 0.52,
        });
        const spanZ = Math.abs(platZ - oppPlatZ) - 0.08;
        const shedArch = new THREE.Mesh(new THREE.CylinderGeometry(spanZ * 0.5, spanZ * 0.5, 0.42, 12, 1, true, 0, Math.PI), archMat);
        shedArch.rotation.z = Math.PI / 2;
        shedArch.position.set(-0.08, 0.27, (platZ + oppPlatZ) * 0.5);
        g.add(shedArch);
      }

      if (bld.level >= 3) {
        // Level 3+: Arched wrought-iron & glass train shed roof + brick clocktower!
        const archRadius = multiTrack ? 0.34 : 0.29;
        for (const archX of [-0.26, 0, 0.26]) {
          const arch = new THREE.Mesh(
            new THREE.TorusGeometry(archRadius, 0.015, 6, 14, Math.PI),
            ironMat
          );
          arch.rotation.y = Math.PI / 2;
          arch.position.set(archX, multiTrack ? 0.25 : 0.22, 0.02);
          g.add(arch);
        }
        const skylightGlass = new THREE.Mesh(
          new THREE.CylinderGeometry(archRadius - 0.015, archRadius - 0.015, 0.56, 12, 1, false, -Math.PI * 0.35, Math.PI * 0.7),
          new THREE.MeshStandardMaterial({
            color: '#c9e8ff',
            transparent: true,
            opacity: 0.42,
            roughness: 0.18,
            metalness: 0.2,
          })
        );
        skylightGlass.rotation.z = Math.PI / 2;
        skylightGlass.position.set(0, multiTrack ? 0.25 : 0.22, 0.02);
        g.add(skylightGlass);

        const tower = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.38, 0.14), brickMat);
        tower.position.set(0.28, 0.23, platZ + 0.055);
        tower.castShadow = true;
        g.add(tower);

        const spire = new THREE.Mesh(
          new THREE.ConeGeometry(0.09, 0.14, 4),
          bld.level >= 4 ? new THREE.MeshStandardMaterial({ color: '#d8a942', metalness: 0.75, roughness: 0.25 }) : roofMat
        );
        spire.rotation.y = Math.PI / 4;
        spire.position.set(0.28, 0.48, platZ + 0.055);
        g.add(spire);
      }

      if (bld.level >= 4) {
        // Level 4 Metropolis Concourse wing & twin golden globe lamps
        const wingHall = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.2, 0.14), brickMat);
        wingHall.position.set(-0.04, 0.15, platZ + 0.095);
        wingHall.castShadow = true;
        g.add(wingHall);
        const wingRoof = createPitchedRoof(0.58, 0.08, 0.18, roofMat, ironMat);
        wingRoof.position.set(-0.04, 0.28, platZ + 0.095);
        g.add(wingRoof);
      }
    } else if (bld.type === 'signal_box') {
      // Victorian brick-and-timber semaphore signal cabin + tall twin-arm signal post
      const cabinBase = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.18), brickMat);
      cabinBase.position.set(-0.08, 0.075, 0.28);
      cabinBase.castShadow = true;
      g.add(cabinBase);

      const cabinTop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.2), woodMat);
      cabinTop.position.set(-0.08, 0.19, 0.28);
      cabinTop.castShadow = true;
      g.add(cabinTop);

      const cabinWin = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.065), warmWinMat);
      cabinWin.position.set(-0.08, 0.195, 0.178);
      cabinWin.rotation.y = Math.PI;
      g.add(cabinWin);

      const cabinRoof = createPitchedRoof(0.28, 0.065, 0.23, roofMat, ironMat);
      cabinRoof.position.set(-0.08, 0.275, 0.28);
      g.add(cabinRoof);

      const postMat = new THREE.MeshStandardMaterial({ color: '#ece7dc', roughness: 0.65 });
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.46, 8), postMat);
      post.position.set(0.16, 0.24, 0.24);
      post.castShadow = true;
      g.add(post);

      const redArm = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.032, 0.014),
        new THREE.MeshStandardMaterial({ color: '#c4342b', roughness: 0.5 })
      );
      redArm.position.set(0.23, 0.41, 0.24);
      redArm.rotation.z = -0.35;
      g.add(redArm);

      const greenLamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 8, 6),
        new THREE.MeshStandardMaterial({ color: '#7dff9a', emissive: '#38d964', emissiveIntensity: 0.95 })
      );
      greenLamp.position.set(0.16, 0.46, 0.24);
      g.add(greenLamp);
    } else if (bld.type === 'cattle_ranch') {
      const grassBase = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.025, 0.72),
        new THREE.MeshStandardMaterial({ color: '#5f8a3c', roughness: 0.92 })
      );
      grassBase.position.set(0, 0.012, 0);
      grassBase.receiveShadow = true;
      g.add(grassBase);

      const barnMat = new THREE.MeshStandardMaterial({ color: '#9e382e', roughness: 0.75 });
      const barn = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.26), barnMat);
      barn.position.set(-0.16, 0.13, -0.14);
      barn.castShadow = true;
      g.add(barn);

      const barnRoof = createPitchedRoof(0.36, 0.11, 0.3, roofMat, ironMat);
      barnRoof.position.set(-0.16, 0.28, -0.14);
      g.add(barnRoof);

      // Paddock fence rails + golden hay stack
      const fenceMat = new THREE.MeshStandardMaterial({ color: '#e6decb', roughness: 0.85 });
      for (const fz of [0.02, 0.32]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.016), fenceMat);
        rail.position.set(0.14, 0.07, fz);
        g.add(rail);
      }
      for (const fx of [-0.07, 0.35]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.025, 0.32), fenceMat);
        rail.position.set(fx, 0.07, 0.17);
        g.add(rail);
      }
      const hay = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.09, 8),
        new THREE.MeshStandardMaterial({ color: '#deb24a', roughness: 0.9 })
      );
      hay.rotation.z = Math.PI / 2;
      hay.position.set(0.24, 0.075, -0.16);
      g.add(hay);

      // Three grazing cows!
      const cowWhite = new THREE.MeshStandardMaterial({ color: '#f5f2ea', roughness: 0.85 });
      const cowDark = new THREE.MeshStandardMaterial({ color: '#3b2c23', roughness: 0.85 });
      for (const [cx, cz, ry, darkBody] of [
        [0.08, 0.16, 0.4, false],
        [0.24, 0.22, -0.7, true],
        [-0.02, 0.24, 1.1, false],
      ] as Array<[number, number, number, boolean]>) {
        const cow = new THREE.Group();
        cow.position.set(cx, 0.055, cz);
        cow.rotation.y = ry;
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.052, 0.105), darkBody ? cowDark : cowWhite);
        const spot = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.032, 0.042), darkBody ? cowWhite : cowDark);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.042, 0.042), darkBody ? cowDark : cowWhite);
        head.position.set(0, 0.012, 0.065);
        cow.add(body, spot, head);
        g.add(cow);
      }
    } else if (bld.type === 'ski_resort') {
      const snowMat = new THREE.MeshStandardMaterial({ color: '#f1f6fa', roughness: 0.88 });
      const snowPad = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.03, 0.78), snowMat);
      snowPad.position.set(0, 0.015, 0);
      snowPad.receiveShadow = true;
      g.add(snowPad);

      const chalet = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.28), darkTimberMat);
      chalet.position.set(-0.14, 0.125, -0.14);
      chalet.castShadow = true;
      g.add(chalet);

      const chaletRoof = createPitchedRoof(0.44, 0.12, 0.34, snowMat, woodMat);
      chaletRoof.position.set(-0.14, 0.26, -0.14);
      g.add(chaletRoof);

      const chaletWin = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.08), warmWinMat);
      chaletWin.position.set(-0.14, 0.13, 0.002);
      g.add(chaletWin);

      // Alpine ski lift pylons + cable + red/blue slalom flags!
      for (const [px, pz, py] of [
        [-0.08, 0.26, 0.22],
        [0.24, 0.06, 0.42],
      ]) {
        const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, py, 6), ironMat);
        pylon.position.set(px, py * 0.5 + 0.02, pz);
        g.add(pylon);
      }
      const liftCable = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.44, 5), ironMat);
      liftCable.position.set(0.08, 0.32, 0.16);
      liftCable.rotation.set(0.42, 0.55, -0.92);
      g.add(liftCable);

      for (const [fx, fz, col] of [
        [0.18, 0.26, '#d9382e'],
        [0.28, -0.16, '#2b7bba'],
      ] as Array<[number, number, string]>) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 5), woodMat);
        pole.position.set(fx, 0.095, fz);
        const flag = new THREE.Mesh(
          new THREE.BoxGeometry(0.065, 0.04, 0.008),
          new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 })
        );
        flag.position.set(fx + 0.032, 0.155, fz);
        g.add(pole, flag);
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
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.24, 12), woodMat);
      barrel.position.set(0, 0.38, 0.25);
      barrel.castShadow = true;
      g.add(barrel);

      // Twin wrought-iron barrel hoops
      for (const hy of [0.31, 0.45]) {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.173, 0.01, 6, 14), ironMat);
        hoop.rotation.x = Math.PI / 2;
        hoop.position.set(0, hy, 0.25);
        g.add(hoop);
      }

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.195, 0.11, 12), roofMat);
      cap.position.set(0, 0.555, 0.25);
      g.add(cap);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.018, 6, 14), waterMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.38, 0.25);
      g.add(ring);
      waterRing = ring;
    } else if (bld.type === 'depot') {
      // Generous stone & gravel Train Yard slab of land spanning the hex
      const apron = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.036, 0.96), stoneMat);
      apron.position.set(0.06, 0.018, 0);
      apron.receiveShadow = true;
      g.add(apron);

      // Low cut-stone yard perimeter curbing
      for (const cz of [-0.47, 0.47]) {
        const curb = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.046, 0.032), stoneMat);
        curb.position.set(0.06, 0.024, cz);
        curb.receiveShadow = true;
        g.add(curb);
      }

      // Main Engine Works Assembly Hall straddling the main yard track (z = 0), opening NE (-X)
      const hallCx = 0.22;
      const hallLen = 0.74;
      const wallH = 0.32;
      for (const side of [-1, 1]) {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(hallLen + 0.04, 0.04, 0.1), stoneMat);
        plinth.position.set(hallCx, 0.025, side * 0.22);
        plinth.receiveShadow = true;
        g.add(plinth);

        const sideWall = new THREE.Mesh(new THREE.BoxGeometry(hallLen, wallH, 0.075), brickMat);
        sideWall.position.set(hallCx, wallH * 0.5 + 0.035, side * 0.22);
        sideWall.castShadow = true;
        sideWall.receiveShadow = true;
        g.add(sideWall);

        for (const wx of [hallCx - 0.18, hallCx + 0.16]) {
          const win = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.13), warmWinMat);
          win.position.set(wx, 0.21, side * 0.26);
          win.rotation.y = side > 0 ? 0 : Math.PI;
          g.add(win);
        }
      }

      // Front NE stone portal piers + lintel + brass works plaque (aligned toward NE exit)
      const frontX = hallCx - hallLen * 0.5;
      for (const side of [-1, 1]) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.08, wallH, 0.09), stoneMat);
        pier.position.set(frontX, wallH * 0.5 + 0.035, side * 0.21);
        pier.castShadow = true;
        g.add(pier);
      }
      const frontLintel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.52), stoneMat);
      frontLintel.position.set(frontX, 0.34, 0);
      frontLintel.castShadow = true;
      g.add(frontLintel);
      const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.04, 0.26), brassMat);
      plaque.position.set(frontX - 0.005, 0.345, 0);
      g.add(plaque);

      // Rear SW pass-through arch (so incoming/outgoing trains clear cleanly onto SW mainline)
      const rearX = hallCx + hallLen * 0.5;
      for (const side of [-1, 1]) {
        const rearPier = new THREE.Mesh(new THREE.BoxGeometry(0.07, wallH, 0.1), brickMat);
        rearPier.position.set(rearX, wallH * 0.5 + 0.035, side * 0.205);
        rearPier.castShadow = true;
        g.add(rearPier);
      }
      const rearLintel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.52), brickMat);
      rearLintel.position.set(rearX, 0.335, 0);
      g.add(rearLintel);

      const roof = createPitchedRoof(hallLen + 0.08, 0.15, 0.54, roofMat, ironMat, brickMat);
      roof.position.set(hallCx, 0.355, 0);
      g.add(roof);

      const ventStack = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, 0.14, 10), ironMat);
      ventStack.position.set(hallCx + 0.12, 0.52, 0);
      ventStack.castShadow = true;
      g.add(ventStack);

      // Parallel spare-wagon siding rails on the Train Yard slab beside the hall
      for (const rz of [0.34, 0.41]) {
        const sidingRail = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.014, 0.014), ironMat);
        sidingRail.position.set(0.04, 0.042, rz);
        g.add(sidingRail);
      }

      if (bld.level >= 2) {
        const bay2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.18), brickMat);
        bay2.position.set(0.24, 0.145, -0.35);
        bay2.castShadow = true;
        g.add(bay2);
        const bay2Roof = createPitchedRoof(0.45, 0.09, 0.21, roofMat, ironMat, brickMat);
        bay2Roof.position.set(0.24, 0.255, -0.35);
        g.add(bay2Roof);
      }

      if (bld.level >= 3) {
        const turntable = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.025, 16), ironMat);
        turntable.position.set(-0.26, 0.045, -0.34);
        g.add(turntable);
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.016, 0.055), brassMat);
        bridge.position.set(-0.26, 0.06, -0.34);
        bridge.rotation.y = 0.45;
        g.add(bridge);
      }

      // Render miniature parked locomotives and spare wagons sitting cleanly on the yard slab sidings
      const parkedLocos = Object.values(state.trains).filter(
        (t) => t.parkedInYard && (t.yardBuildingId === bld.id || !t.yardBuildingId)
      );
      parkedLocos.slice(0, 3).forEach((pt, idx) => {
        const px = -0.26 + idx * 0.22;
        const pz = 0.375;
        const locoColor = pt.liveryColor || '#4d5661';
        const locoMat = new THREE.MeshStandardMaterial({ color: locoColor, roughness: 0.55, metalness: 0.35 });
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.07), locoMat);
        body.position.set(px, 0.082, pz);
        body.castShadow = true;
        g.add(body);
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.06, 8), ironMat);
        stack.position.set(px + 0.04, 0.135, pz);
        g.add(stack);
      });

      const spareWagons = state.yardWagons ?? [];
      spareWagons.slice(0, 4).forEach((wt, idx) => {
        const wx = -0.28 + idx * 0.17;
        const wz = -0.36;
        const wColor =
          wt === 'hopper'
            ? '#494e54'
            : wt === 'flatbed'
              ? '#8c5e35'
              : wt === 'boxcar'
                ? '#8b3e2f'
                : wt === 'coach'
                  ? '#7d2522'
                  : '#2d7ea8';
        const wMat = new THREE.MeshStandardMaterial({ color: wColor, roughness: 0.72 });
        const wHeight = wt === 'flatbed' ? 0.035 : 0.068;
        const wMesh = new THREE.Mesh(new THREE.BoxGeometry(0.13, wHeight, 0.075), wMat);
        wMesh.position.set(wx, 0.05 + wHeight * 0.5, wz);
        wMesh.castShadow = true;
        g.add(wMesh);
      });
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
    } else if (bld.type === 'rolling_mill') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.07, 0.66), stoneMat);
      base.position.set(0, 0.035, 0);
      base.receiveShadow = true;
      g.add(base);

      const millHallMat = new THREE.MeshStandardMaterial({ color: '#9fc0d9', map: brickTex, roughness: 0.72 });
      const hall = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.44), millHallMat);
      hall.position.set(-0.04, 0.21, -0.04);
      hall.castShadow = true;
      g.add(hall);

      const roof = createPitchedRoof(0.6, 0.13, 0.48, roofMat, ironMat, millHallMat);
      roof.position.set(-0.04, 0.35, -0.04);
      g.add(roof);

      const furnaceGlow = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.1, 0.08),
        new THREE.MeshStandardMaterial({ color: '#ff7b24', emissive: '#ff5200', emissiveIntensity: 1.15 })
      );
      furnaceGlow.position.set(-0.18, 0.14, 0.2);
      g.add(furnaceGlow);

      for (const sx of [-0.18, 0.1]) {
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, 0.54, 8), ironMat);
        stack.position.set(sx, 0.34, -0.2);
        stack.castShadow = true;
        g.add(stack);
      }

      // Stacked bright steel plates waiting on stone apron
      const plateMat = new THREE.MeshStandardMaterial({ color: '#c4d1de', metalness: 0.72, roughness: 0.28 });
      for (let i = 0; i < 3; i++) {
        const pl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.025, 0.18), plateMat);
        pl.position.set(0.18, 0.085 + i * 0.028, 0.2);
        pl.castShadow = true;
        g.add(pl);
      }
    } else if (bld.type === 'machine_works') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.07, 0.68), stoneMat);
      base.position.set(0, 0.035, 0);
      base.receiveShadow = true;
      g.add(base);

      const shop = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.3, 0.44), brickMat);
      shop.position.set(-0.04, 0.22, -0.02);
      shop.castShadow = true;
      g.add(shop);

      // Pitched slate skylight roofs
      for (const rx of [-0.17, 0.09]) {
        const bay = createPitchedRoof(0.25, 0.11, 0.46, roofMat, brassMat, brickMat);
        bay.position.set(rx, 0.37, -0.02);
        g.add(bay);
      }

      const shopWin = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.11), warmWinMat);
      shopWin.position.set(-0.04, 0.2, 0.203);
      g.add(shopWin);

      // Animated spoked brass flywheel on workshop facade
      const flywheel = new THREE.Group();
      flywheel.position.set(0.25, 0.2, 0.02);
      const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.024, 6, 14), brassMat);
      wheelRim.rotation.y = Math.PI / 2;
      wheelRim.castShadow = true;
      flywheel.add(wheelRim);
      for (let a = 0; a < 3; a++) {
        const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.24, 0.018), ironMat);
        spoke.rotation.x = (a * Math.PI) / 3;
        flywheel.add(spoke);
      }
      g.add(flywheel);
      waterwheel = flywheel;

      // Overhead gantry beam
      const gantry = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.34), ironMat);
      g.add(gantry);
      gantry.position.set(0.26, 0.36, 0.02);
    } else if (bld.type === 'town') {
      // Town plaza pad: earthy village square at Lv1 -> paved cobblestone plaza at Lv2+
      const plazaMat = new THREE.MeshStandardMaterial({
        color: bld.level === 1 ? '#d0c2a4' : '#e6e0d4',
        map: bld.level >= 2 ? stoneTex : null,
        roughness: 0.92,
      });
      const plaza = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.52, 0.03, 6), plazaMat);
      plaza.position.set(0, 0.015, 0);
      plaza.receiveShadow = true;
      g.add(plaza);

      // Cozy 1800s half-timbered cottages at Lv1 -> brick Victorian townhouses at Lv2+
      const cottageRoofMat = new THREE.MeshStandardMaterial({ color: '#e6b89c', map: slateTex, roughness: 0.82 });
      const starterHouses: Array<[number, number, number, number, string, boolean]> = [
        [-0.24, -0.18, 0.92, 0.17, '#dfd0b8', false],
        [0.22, -0.15, 0.86, 0.16, '#d4c3a7', false],
        [-0.14, 0.24, 1.0, 0.18, '#cab89d', false],
        [0.24, 0.21, 0.9, 0.15, '#99744d', true],
      ];
      for (const [hx, hz, s, h, col, isBarn] of starterHouses) {
        const bodyMat =
          bld.level >= 3 && !isBarn
            ? brickMat
            : bld.level >= 2 && !isBarn
              ? new THREE.MeshStandardMaterial({ color: '#be6a54', map: brickTex, roughness: 0.85 })
              : new THREE.MeshStandardMaterial({ color: col, roughness: 0.86 });
        const bh = h * (bld.level >= 3 ? 1.45 : bld.level >= 2 ? 1.25 : 1.0);
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.2 * s, bh, 0.18 * s), bodyMat);
        body.position.set(hx, bh * 0.5 + 0.03, hz);
        body.castShadow = true;
        g.add(body);

        // Warm lit Victorian cottage/townhouse window
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.085 * s, 0.075 * s), warmWinMat);
        win.position.set(hx, bh * 0.55 + 0.03, hz + 0.092 * s);
        g.add(win);

        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(0.168 * s, 0.115 * s, 4),
          bld.level >= 2 ? roofMat : isBarn ? woodMat : cottageRoofMat
        );
        roof.position.set(hx, bh + 0.03 + 0.055 * s, hz);
        roof.rotation.y = Math.PI / 4;
        roof.castShadow = true;
        g.add(roof);

        if (!isBarn) {
          const ch = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.08, 0.035), brickMat);
          ch.position.set(hx + 0.04 * s, bh + 0.09 + 0.055 * s, hz - 0.03 * s);
          g.add(ch);
        }
      }

      if (bld.level === 1) {
        // Simple courtyard well & low greenery showing cozy rural village start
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
            new THREE.SphereGeometry(0.044, 6, 5),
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
        const spire = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), roofMat);
        spire.position.set(0.02, 0.47, -0.02);
        spire.rotation.y = Math.PI / 4;
        g.add(spire);
        const hallWin = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.12), warmWinMat);
        hallWin.position.set(0.02, 0.2, 0.092);
        g.add(hallWin);
      }

      if (bld.level >= 3) {
        // Warm glowing factory/exchange annex & Victorian gas streetlamps
        const annex = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.16), brickMat);
        annex.position.set(-0.02, 0.15, -0.26);
        annex.castShadow = true;
        g.add(annex);
        const glowWin = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.17), warmWinMat);
        glowWin.position.set(-0.02, 0.16, -0.26);
        g.add(glowWin);
        for (const [lx, lz] of [
          [-0.16, 0.06],
          [0.18, 0.06],
        ]) {
          const post = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.13, 6), ironMat);
          post.position.set(lx, 0.08, lz);
          g.add(post);
          const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), warmWinMat);
          lamp.position.set(lx, 0.16, lz);
          g.add(lamp);
        }
      }

      if (bld.level >= 4) {
        // Grand Metropolis Copper-Domed Exchange & Brass Clocktower
        const domeBase = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.26), stoneMat);
        domeBase.position.set(-0.02, 0.17, 0.02);
        domeBase.castShadow = true;
        g.add(domeBase);

        const copperDome = new THREE.Mesh(new THREE.SphereGeometry(0.135, 12, 8), copperMat);
        copperDome.position.set(-0.02, 0.34, 0.02);
        copperDome.castShadow = true;
        g.add(copperDome);

        const clockTower = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.14), brickMat);
        clockTower.position.set(0.02, 0.3, -0.02);
        clockTower.castShadow = true;
        g.add(clockTower);

        const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.052, 12), warmWinMat);
        clockFace.position.set(0.02, 0.5, 0.052);
        g.add(clockFace);

        const crown = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.18, 6), brassMat);
        crown.position.set(0.02, 0.67, -0.02);
        g.add(crown);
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
      const tileForSig = state.tiles[bld.hexKey];
      const tileElev = tileForSig?.elevation ?? 1;
      const parallelTracks = bld.parallelTracks ?? 1;
      const yardStockSig =
        bld.type === 'depot'
          ? `${Object.values(state.trains)
              .filter((t) => t.parkedInYard && (t.yardBuildingId === bld.id || !t.yardBuildingId))
              .map((t) => `${t.id}:${t.liveryColor ?? ''}`)
              .join(',')}|${(state.yardWagons ?? []).join(',')}`
          : bld.type === 'train_stop'
            ? `rails:${tileForSig?.rails.length ?? 0}:par:${parallelTracks}`
            : undefined;
      let vis = this.visuals.get(bld.id);
      if (
        !vis ||
        vis.hexKey !== bld.hexKey ||
        vis.type !== bld.type ||
        vis.elevation !== tileElev ||
        vis.level !== bld.level ||
        vis.parallelTracks !== parallelTracks ||
        vis.yardStockSig !== yardStockSig
      ) {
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
          hexKey: bld.hexKey,
          type: bld.type,
          elevation: tileElev,
          level: bld.level,
          parallelTracks,
          yardStockSig,
        };
        this.visuals.set(bld.id, vis);
      }

      vis.root.visible = bld.id !== this.hiddenBuildingId;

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
            adj.type === 'cattle_ranch' ||
            adj.type === 'ski_resort' ||
            adj.type === 'storage_yard' ||
            adj.type === 'smelter' ||
            adj.type === 'rolling_mill' ||
            adj.type === 'machine_works' ||
            adj.type === 'town'
          : adj.type === 'storage_yard' ||
            adj.type === 'smelter' ||
            adj.type === 'rolling_mill' ||
            adj.type === 'machine_works';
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
