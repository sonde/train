import * as THREE from 'three';
import { LocoExhaustSource } from './trainMesh';
import {
  getBallastTexture,
  getBrickTexture,
  getSlateRoofTexture,
  getStoneMasonryTexture,
  getWarmWindowTexture,
  getWoodPlankTexture,
} from './textures';
import { LOCO_SPECS, LocoType, TrainState } from '../sim/types';

export interface StandaloneShowcaseModel {
  root: THREE.Group;
  animate: (wheelAngle: number) => void;
  stackWorldPos: (out: THREE.Vector3) => void;
}

export interface RolloutUpdateResult {
  active: boolean;
  finished: boolean;
  settled: boolean;
  isStandalone: boolean;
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
 * Renders a detailed 1800s brick & timber Engine Construction Hall around a newly unveiled or launched
 * locomotive, swings open its oak double doors, rolls the locomotive onto open track, and guides the camera.
 */
export class RolloutShowcase {
  public readonly group = new THREE.Group();
  private hallRoot: THREE.Group;
  private standaloneTrackGroup: THREE.Group;
  private showcaseModelSlot: THREE.Group;
  private leftDoorPivot: THREE.Group;
  private rightDoorPivot: THREE.Group;
  private doorLamp: THREE.PointLight;

  private active = false;
  private standaloneMode = false;
  private hasTender = false;
  private standaloneModel: StandaloneShowcaseModel | null = null;
  private trainId = '';
  private elapsed = 0;
  private readonly duration = 6.2;

  private anchorX = 0;
  private anchorY = 0;
  private anchorZ = 0;
  private fwdX = 1;
  private fwdY = 0;
  private fwdZ = 0;
  private baseYaw = 0;
  private openSideSign = 1;
  private tempStackPos = new THREE.Vector3();

  constructor() {
    this.group.visible = false;
    this.hallRoot = new THREE.Group();
    this.standaloneTrackGroup = new THREE.Group();
    this.standaloneTrackGroup.visible = false;
    this.showcaseModelSlot = new THREE.Group();

    const brickTex = getBrickTexture();
    const woodTex = getWoodPlankTexture();
    const slateTex = getSlateRoofTexture();
    const stoneTex = getStoneMasonryTexture();
    const ballastTex = getBallastTexture();
    const winTex = getWarmWindowTexture();

    const brickMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: brickTex, roughness: 0.8 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: stoneTex, roughness: 0.88 });
    const oakMat = new THREE.MeshStandardMaterial({ color: '#eed7bd', map: woodTex, roughness: 0.84 });
    const slateMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: slateTex, roughness: 0.76 });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#505862', metalness: 0.5, roughness: 0.42 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.82, roughness: 0.24 });
    const ballastMat = new THREE.MeshStandardMaterial({ color: '#ece6db', map: ballastTex, roughness: 0.92 });
    const winMat = new THREE.MeshStandardMaterial({
      color: '#ffd88a',
      map: winTex,
      emissive: '#ffaa38',
      emissiveMap: winTex,
      emissiveIntensity: 0.95,
      roughness: 0.3,
    });

    // Cohesive stone & gravel Train Yard slab of land under the Engine Works Hall
    const yardSlab = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.028, 1.38), stoneMat);
    yardSlab.position.set(0, -0.002, -0.18);
    yardSlab.receiveShadow = true;
    this.standaloneTrackGroup.add(yardSlab);
    for (const cx of [-0.48, 0.48]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.038, 1.40), stoneMat);
      curb.position.set(cx, 0.004, -0.18);
      curb.receiveShadow = true;
      this.standaloneTrackGroup.add(curb);
    }
    for (const sx of [0.34, 0.41]) {
      const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 1.12), ironMat);
      sideRail.position.set(sx, 0.018, -0.20);
      this.standaloneTrackGroup.add(sideRail);
    }

    // Extended demo railway track bed for standalone historical unveilings (clears hall + tender)
    const ballast = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.018, 1.76), ballastMat);
    ballast.position.set(0, 0.004, 0.04);
    ballast.receiveShadow = true;
    this.standaloneTrackGroup.add(ballast);
    for (let z = -0.78; z <= 0.86; z += 0.1) {
      const sl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.022, 0.055), oakMat);
      sl.position.set(0, 0.012, z);
      this.standaloneTrackGroup.add(sl);
    }
    for (const rx of [-0.072, 0.072]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.024, 1.72), ironMat);
      rail.position.set(rx, 0.024, 0.04);
      this.standaloneTrackGroup.add(rail);
    }
    const stopMat = new THREE.MeshStandardMaterial({ color: '#a8332b', roughness: 0.65 });
    const bufferPost = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.045, 0.03), stopMat);
    bufferPost.position.set(0, 0.06, 0.89);
    this.standaloneTrackGroup.add(bufferPost);
    for (const bx of [-0.08, 0.08]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.06, 0.06), ironMat);
      leg.position.set(bx, 0.036, 0.88);
      this.standaloneTrackGroup.add(leg);
    }
    this.hallRoot.add(this.standaloneTrackGroup);
    this.hallRoot.add(this.showcaseModelSlot);

    // Roomy Engine Hall spanning local Z from z = -0.82 to z = +0.02 (doors open toward +Z!)
    const centerZ = -0.40;
    const hallLen = 0.84;
    const wallH = 0.34;
    const wallTopY = 0.37;

    // Stone plinth apron & brick pilasters on either side of track
    for (const side of [-1, 1]) {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.04, hallLen + 0.06), stoneMat);
      plinth.position.set(side * 0.24, 0.02, centerZ);
      plinth.receiveShadow = true;
      this.hallRoot.add(plinth);

      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.08, wallH, hallLen), brickMat);
      wall.position.set(side * 0.24, wallH * 0.5 + 0.03, centerZ);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.hallRoot.add(wall);

      for (const wz of [-0.66, -0.42, -0.18]) {
        const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.095, wallH + 0.02, 0.045), stoneMat);
        pilaster.position.set(side * 0.24, wallH * 0.5 + 0.03, wz);
        this.hallRoot.add(pilaster);
      }

      for (const wz of [-0.54, -0.30]) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.14), winMat);
        win.position.set(side * 0.283, 0.22, wz);
        win.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        this.hallRoot.add(win);
      }
    }

    // Back brick wall
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.56, wallH + 0.03, 0.06), brickMat);
    backWall.position.set(0, wallH * 0.5 + 0.03, -0.82);
    backWall.castShadow = true;
    this.hallRoot.add(backWall);

    // Front stone piers & lintel above double doors
    for (const side of [-1, 1]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.085, wallH, 0.075), stoneMat);
      pier.position.set(side * 0.23, wallH * 0.5 + 0.03, 0.0);
      this.hallRoot.add(pier);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.085, 0.075), stoneMat);
    lintel.position.set(0, 0.34, 0.0);
    lintel.castShadow = true;
    this.hallRoot.add(lintel);

    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.042, 0.085), brassMat);
    plaque.position.set(0, 0.345, 0.004);
    this.hallRoot.add(plaque);

    // Cleanly constructed pitched slate roof (two tilted panels + ridge + gable triangles — never sideways 3-cylinders!)
    const ridgeH = 0.16;
    const halfSpan = 0.295;
    const slopeLen = Math.hypot(halfSpan, ridgeH) + 0.03;
    const tilt = Math.atan2(ridgeH, halfSpan);
    for (const s of [-1, 1]) {
      const slope = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.026, hallLen + 0.08), slateMat);
      slope.position.set(s * halfSpan * 0.5, wallTopY + ridgeH * 0.5, centerZ);
      slope.rotation.z = -s * tilt;
      slope.castShadow = true;
      this.hallRoot.add(slope);
    }
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, hallLen + 0.09), ironMat);
    ridge.position.set(0, wallTopY + ridgeH, centerZ);
    this.hallRoot.add(ridge);

    const gableShape = new THREE.Shape();
    gableShape.moveTo(-halfSpan + 0.02, 0);
    gableShape.lineTo(halfSpan - 0.02, 0);
    gableShape.lineTo(0, ridgeH - 0.006);
    gableShape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 0.035, bevelEnabled: false });
    for (const gz of [-0.82, -0.015]) {
      const gable = new THREE.Mesh(gableGeo, brickMat);
      gable.position.set(0, wallTopY - 0.005, gz);
      this.hallRoot.add(gable);
    }

    const skylight = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.34), winMat);
    skylight.position.set(0, wallTopY + ridgeH - 0.01, centerZ);
    this.hallRoot.add(skylight);

    const roofVent = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.038, 0.14, 10), ironMat);
    roofVent.position.set(0, wallTopY + ridgeH + 0.06, -0.52);
    this.hallRoot.add(roofVent);

    // Hinged timber double doors opening outward around local X = ±0.185 at Z = +0.025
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
    this.doorLamp = new THREE.PointLight('#ffaa4a', 1.6, 2.5);
    this.doorLamp.position.set(0, 0.25, -0.2);
    this.hallRoot.add(this.doorLamp);

    this.group.add(this.hallRoot);
  }

  isActive(): boolean {
    return this.active;
  }

  private setupAnchor(
    spawnPos: { x: number; y: number; z: number; tx: number; ty: number; tz: number },
    openSideSign: 1 | -1
  ): { yaw: number; targetX: number; targetY: number; targetZ: number } {
    this.elapsed = 0;
    this.openSideSign = openSideSign;

    const fl = Math.hypot(spawnPos.tx, spawnPos.ty, spawnPos.tz) || 1;
    this.fwdX = spawnPos.tx / fl;
    this.fwdY = spawnPos.ty / fl;
    this.fwdZ = spawnPos.tz / fl;
    this.anchorX = spawnPos.x;
    this.anchorY = spawnPos.y;
    this.anchorZ = spawnPos.z;

    this.hallRoot.position.set(spawnPos.x, spawnPos.y + 0.01, spawnPos.z);
    const look = new THREE.Vector3(spawnPos.x + this.fwdX, spawnPos.y + 0.01 + this.fwdY, spawnPos.z + this.fwdZ);
    this.hallRoot.lookAt(look);
    this.leftDoorPivot.rotation.y = 0;
    this.rightDoorPivot.rotation.y = 0;
    this.group.visible = true;

    const fwdAngle = Math.atan2(this.fwdX, this.fwdZ);
    // Position camera cleanly on the OPEN side (avoiding any station structure on the opposite side)
    this.baseYaw = fwdAngle + openSideSign * 0.72;

    return {
      yaw: this.baseYaw,
      targetX: spawnPos.x + this.fwdX * 0.06,
      targetY: spawnPos.y + 0.15,
      targetZ: spawnPos.z + this.fwdZ * 0.06,
    };
  }

  startForTrain(
    train: TrainState,
    spawnPos: { x: number; y: number; z: number; tx: number; ty: number; tz: number },
    openSideSign: 1 | -1 = 1
  ): { yaw: number; targetX: number; targetY: number; targetZ: number } {
    this.stop();
    this.active = true;
    this.standaloneMode = false;
    this.trainId = train.id;
    this.standaloneTrackGroup.visible = false;
    return this.setupAnchor(spawnPos, openSideSign);
  }

  startStandalone(
    locoType: LocoType,
    model: StandaloneShowcaseModel,
    anchorPos: { x: number; y: number; z: number; tx: number; ty: number; tz: number }
  ): { yaw: number; targetX: number; targetY: number; targetZ: number } {
    this.stop();
    this.active = true;
    this.standaloneMode = true;
    this.hasTender = LOCO_SPECS[locoType].hasTender;
    this.trainId = 'standalone_unveiling';
    this.standaloneModel = model;
    this.standaloneTrackGroup.visible = true;
    this.showcaseModelSlot.clear();
    model.root.position.set(0, 0.024, this.hasTender ? -0.30 : -0.40);
    this.showcaseModelSlot.add(model.root);
    return this.setupAnchor(anchorPos, -1);
  }

  stop(): void {
    this.active = false;
    this.standaloneMode = false;
    this.hasTender = false;
    this.trainId = '';
    this.standaloneModel = null;
    this.standaloneTrackGroup.visible = false;
    this.showcaseModelSlot.clear();
    this.group.visible = false;
  }

  update(dt: number): RolloutUpdateResult | null {
    if (!this.active) return null;
    this.elapsed += dt;
    if (!this.standaloneMode && this.elapsed >= this.duration) {
      const finishedTrainId = this.trainId;
      this.stop();
      return {
        active: false,
        finished: true,
        settled: false,
        isStandalone: false,
        trainId: finishedTrainId,
        offsetAlongTrack: 0,
        extraWheelAngle: 0,
        targetX: this.anchorX,
        targetY: this.anchorY + 0.14,
        targetZ: this.anchorZ,
        cameraYaw: this.baseYaw,
      };
    }

    // 1. Swing oak double doors wide open (0.1s..1.15s)
    const doorT = Math.max(0, Math.min(1, (this.elapsed - 0.1) / 1.05));
    const doorSmooth = doorT * doorT * (3 - 2 * doorT);
    const openAngle = doorSmooth * (Math.PI * 0.6);
    this.leftDoorPivot.rotation.y = -openAngle;
    this.rightDoorPivot.rotation.y = openAngle;

    // 2. Roll locomotive completely out past hall portal onto open track (0.65s..4.55s)
    const rollDur = this.standaloneMode ? 3.9 : 4.2;
    const rollT = Math.max(0, Math.min(1, (this.elapsed - 0.65) / rollDur));
    const rollSmooth = rollT * rollT * (3 - 2 * rollT);
    const startOffset = this.standaloneMode ? (this.hasTender ? -0.30 : -0.40) : -0.45;
    const endOffset = this.standaloneMode ? (this.hasTender ? 0.56 : 0.36) : 0.14;
    const offset = startOffset + (endOffset - startOffset) * rollSmooth;
    const extraWheelAngle = rollSmooth * 22;

    if (this.standaloneMode && this.standaloneModel) {
      this.standaloneModel.root.position.set(0, 0.024, offset);
      this.standaloneModel.animate(extraWheelAngle);
      this.standaloneModel.stackWorldPos(this.tempStackPos);
    }

    const focusOffset = this.standaloneMode
      ? this.hasTender
        ? offset - 0.14
        : offset - 0.03
      : offset * 0.78;
    const curX = this.anchorX + this.fwdX * focusOffset;
    const curY = this.anchorY + 0.14 + this.fwdY * focusOffset;
    const curZ = this.anchorZ + this.fwdZ * focusOffset;
    const cameraYaw = this.baseYaw - this.openSideSign * rollSmooth * 0.26;

    const heldAtRest = this.standaloneMode && rollT >= 0.99;
    const steamSource: LocoExhaustSource | undefined = heldAtRest
      ? this.standaloneModel
        ? {
            trainId: this.trainId,
            x: this.tempStackPos.x,
            y: this.tempStackPos.y,
            z: this.tempStackPos.z,
            speed: 0.25,
            effort: 0.2,
          }
        : undefined
      : rollT > 0.04 && rollT < 0.99
        ? this.standaloneMode && this.standaloneModel
          ? {
              trainId: this.trainId,
              x: this.tempStackPos.x,
              y: this.tempStackPos.y,
              z: this.tempStackPos.z,
              speed: 0.85,
              effort: 0.72,
            }
          : {
              trainId: this.trainId,
              x: this.anchorX + this.fwdX * (offset + 0.12),
              y: this.anchorY + 0.36,
              z: this.anchorZ + this.fwdZ * (offset + 0.12),
              speed: 0.75,
              effort: 0.65,
            }
        : undefined;

    return {
      active: true,
      finished: false,
      settled: heldAtRest,
      isStandalone: this.standaloneMode,
      trainId: this.trainId,
      offsetAlongTrack: offset,
      extraWheelAngle,
      targetX: curX,
      targetY: curY,
      targetZ: curZ,
      cameraYaw,
      extraSteamSource: steamSource,
    };
  }
}
