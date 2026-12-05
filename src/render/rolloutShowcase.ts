import * as THREE from 'three';
import { LocoExhaustSource } from './trainMesh';
import {
  getBrickTexture,
  getSlateRoofTexture,
  getStoneMasonryTexture,
  getWarmWindowTexture,
  getWoodPlankTexture,
} from './textures';
import { TrainState } from '../sim/types';

export interface RolloutUpdateResult {
  active: boolean;
  finished: boolean;
  trainId: string;
  offsetAlongTrack: number;
  extraWheelAngle: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  cameraYaw: number;
  extraSteamSource?: LocoExhaustSource;
}

/**
 * Renders a detailed 1800s brick & timber Engine Construction Hall around a newly launched locomotive,
 * swings open its oak double doors, rolls the locomotive out onto the main line, and guides the camera.
 */
export class RolloutShowcase {
  public readonly group = new THREE.Group();
  private hallRoot: THREE.Group;
  private leftDoorPivot: THREE.Group;
  private rightDoorPivot: THREE.Group;
  private doorLamp: THREE.PointLight;

  private active = false;
  private trainId = '';
  private elapsed = 0;
  private readonly duration = 5.6;

  private anchorX = 0;
  private anchorY = 0;
  private anchorZ = 0;
  private fwdX = 1;
  private fwdY = 0;
  private fwdZ = 0;
  private baseYaw = 0;

  constructor() {
    this.group.visible = false;
    this.hallRoot = new THREE.Group();

    const brickTex = getBrickTexture();
    const woodTex = getWoodPlankTexture();
    const slateTex = getSlateRoofTexture();
    const stoneTex = getStoneMasonryTexture();
    const winTex = getWarmWindowTexture();

    const brickMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: brickTex, roughness: 0.8 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: stoneTex, roughness: 0.88 });
    const oakMat = new THREE.MeshStandardMaterial({ color: '#eed7bd', map: woodTex, roughness: 0.84 });
    const slateMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: slateTex, roughness: 0.76 });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#454b52', metalness: 0.5, roughness: 0.44 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.82, roughness: 0.24 });
    const winMat = new THREE.MeshStandardMaterial({
      color: '#ffd88a',
      map: winTex,
      emissive: '#ffaa38',
      emissiveMap: winTex,
      emissiveIntensity: 0.95,
      roughness: 0.3,
    });

    // Hall spans along local Z from z = -0.68 to z = +0.02 (doors open toward +Z!)
    const centerZ = -0.34;
    const hallLen = 0.68;
    const wallH = 0.34;

    // Stone plinth apron either side of track
    for (const side of [-1, 1]) {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.04, hallLen + 0.06), stoneMat);
      plinth.position.set(side * 0.24, 0.02, centerZ);
      plinth.receiveShadow = true;
      this.hallRoot.add(plinth);

      // Brick side walls with recessed glowing arched windows & pilasters
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.08, wallH, hallLen), brickMat);
      wall.position.set(side * 0.24, wallH * 0.5 + 0.03, centerZ);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.hallRoot.add(wall);

      for (const wz of [-0.52, -0.34, -0.16]) {
        const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.095, wallH + 0.02, 0.045), stoneMat);
        pilaster.position.set(side * 0.24, wallH * 0.5 + 0.03, wz);
        this.hallRoot.add(pilaster);
      }

      for (const wz of [-0.43, -0.25]) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.14), winMat);
        win.position.set(side * 0.283, 0.22, wz);
        win.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        this.hallRoot.add(win);
      }
    }

    // Back brick wall closing the rear of the Construction Hall (z = -0.68)
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.56, wallH + 0.04, 0.07), brickMat);
    backWall.position.set(0, wallH * 0.5 + 0.03, -0.68);
    backWall.castShadow = true;
    this.hallRoot.add(backWall);

    // Front portal header & stone keystone beam above the double doors (z = 0.0)
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.085, wallH, 0.08), stoneMat);
      pier.position.set(side * 0.23, wallH * 0.5 + 0.03, 0.0);
      this.hallRoot.add(pier);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.095, 0.08), stoneMat);
    lintel.position.set(0, 0.34, 0.0);
    lintel.castShadow = true;
    this.hallRoot.add(lintel);

    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.042, 0.09), brassMat);
    plaque.position.set(0, 0.345, 0.004);
    this.hallRoot.add(plaque);

    // Gable roof + skylight lantern + wrought-iron smoke cupola
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, hallLen + 0.06, 3), slateMat);
    roof.rotation.x = Math.PI / 2;
    roof.scale.set(0.95, 0.56, 1);
    roof.position.set(0, 0.45, centerZ);
    roof.castShadow = true;
    this.hallRoot.add(roof);

    const skylight = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.34), winMat);
    skylight.position.set(0, 0.54, centerZ);
    this.hallRoot.add(skylight);

    const roofVent = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.04, 0.14, 10), ironMat);
    roofVent.position.set(0, 0.61, -0.45);
    this.hallRoot.add(roofVent);

    // Hinged timber double doors opening outward around local X = ±0.185 at Z = +0.02
    this.leftDoorPivot = new THREE.Group();
    this.leftDoorPivot.position.set(-0.182, 0.03, 0.025);
    const lDoor = new THREE.Mesh(new THREE.BoxGeometry(0.182, 0.27, 0.022), oakMat);
    lDoor.position.set(0.091, 0.135, 0);
    lDoor.castShadow = true;
    const lBrace = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.018, 0.028), ironMat);
    lBrace.position.set(0.091, 0.14, 0);
    this.leftDoorPivot.add(lDoor, lBrace);
    this.hallRoot.add(this.leftDoorPivot);

    this.rightDoorPivot = new THREE.Group();
    this.rightDoorPivot.position.set(0.182, 0.03, 0.025);
    const rDoor = new THREE.Mesh(new THREE.BoxGeometry(0.182, 0.27, 0.022), oakMat);
    rDoor.position.set(-0.091, 0.135, 0);
    rDoor.castShadow = true;
    const rBrace = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.018, 0.028), ironMat);
    rBrace.position.set(-0.091, 0.14, 0);
    this.rightDoorPivot.add(rDoor, rBrace);
    this.hallRoot.add(this.rightDoorPivot);

    // Warm foundry interior glow
    this.doorLamp = new THREE.PointLight('#ff9d3b', 1.4, 2.2);
    this.doorLamp.position.set(0, 0.25, -0.22);
    this.hallRoot.add(this.doorLamp);

    this.group.add(this.hallRoot);
  }

  isActive(): boolean {
    return this.active;
  }

  start(
    train: TrainState,
    spawnPos: { x: number; y: number; z: number; tx: number; ty: number; tz: number }
  ): { yaw: number; targetX: number; targetY: number; targetZ: number } {
    this.active = true;
    this.trainId = train.id;
    this.elapsed = 0;

    const fl = Math.hypot(spawnPos.tx, spawnPos.ty, spawnPos.tz) || 1;
    this.fwdX = spawnPos.tx / fl;
    this.fwdY = spawnPos.ty / fl;
    this.fwdZ = spawnPos.tz / fl;
    this.anchorX = spawnPos.x;
    this.anchorY = spawnPos.y;
    this.anchorZ = spawnPos.z;

    // Orient Construction Hall so local +Z points along track forward
    this.hallRoot.position.set(spawnPos.x, spawnPos.y + 0.01, spawnPos.z);
    const look = new THREE.Vector3(spawnPos.x + this.fwdX, spawnPos.y + 0.01 + this.fwdY, spawnPos.z + this.fwdZ);
    this.hallRoot.lookAt(look);
    this.leftDoorPivot.rotation.y = 0;
    this.rightDoorPivot.rotation.y = 0;
    this.group.visible = true;

    // Position camera at a flattering front-right 3/4 trackside angle (~38 deg off nose)
    const fwdAngle = Math.atan2(this.fwdX, this.fwdZ);
    this.baseYaw = fwdAngle + 0.68;

    return {
      yaw: this.baseYaw,
      targetX: spawnPos.x + this.fwdX * -0.1,
      targetY: spawnPos.y + 0.14,
      targetZ: spawnPos.z + this.fwdZ * -0.1,
    };
  }

  stop(): void {
    this.active = false;
    this.trainId = '';
    this.group.visible = false;
  }

  update(dt: number): RolloutUpdateResult | null {
    if (!this.active) return null;
    this.elapsed += dt;
    if (this.elapsed >= this.duration) {
      const finishedTrainId = this.trainId;
      this.stop();
      return {
        active: false,
        finished: true,
        trainId: finishedTrainId,
        offsetAlongTrack: 0,
        extraWheelAngle: 0,
        targetX: this.anchorX,
        targetY: this.anchorY + 0.14,
        targetZ: this.anchorZ,
        cameraYaw: this.baseYaw,
      };
    }

    // 1. Swing doors open smoothly between 0.1s and 1.15s
    const doorT = Math.max(0, Math.min(1, (this.elapsed - 0.1) / 1.05));
    const doorSmooth = doorT * doorT * (3 - 2 * doorT);
    const openAngle = doorSmooth * (Math.PI * 0.58);
    this.leftDoorPivot.rotation.y = -openAngle;
    this.rightDoorPivot.rotation.y = openAngle;

    // 2. Roll locomotive smoothly out from inside the hall (-0.42 -> 0) between 0.7s and 4.6s
    const rollT = Math.max(0, Math.min(1, (this.elapsed - 0.7) / 3.9));
    const rollSmooth = rollT * rollT * (3 - 2 * rollT);
    const offset = -0.42 * (1 - rollSmooth);
    const extraWheelAngle = rollSmooth * 18;

    const curX = this.anchorX + this.fwdX * offset * 0.6;
    const curY = this.anchorY + 0.14 + this.fwdY * offset * 0.6;
    const curZ = this.anchorZ + this.fwdZ * offset * 0.6;
    const cameraYaw = this.baseYaw - rollSmooth * 0.28;

    return {
      active: true,
      finished: false,
      trainId: this.trainId,
      offsetAlongTrack: offset,
      extraWheelAngle,
      targetX: curX,
      targetY: curY,
      targetZ: curZ,
      cameraYaw,
      extraSteamSource:
        rollT > 0.05 && rollT < 0.95
          ? {
              trainId: this.trainId,
              x: this.anchorX + this.fwdX * (offset + 0.12),
              y: this.anchorY + 0.36,
              z: this.anchorZ + this.fwdZ * (offset + 0.12),
              speed: 0.75,
              effort: 0.65,
            }
          : undefined,
    };
  }
}
