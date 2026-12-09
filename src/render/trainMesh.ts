import * as THREE from 'three';
import { getTrainCarTransforms } from '../sim/trains';
import { GameState, LOCO_SPECS, LocoType, TrainState, WagonState } from '../sim/types';
import { getWoodPlankTexture } from './textures';

interface CarVisual {
  root: THREE.Group;
  group3D: THREE.Group;
  group2D: THREE.Group;
  wheels: THREE.Object3D[];
  rods: THREE.Object3D[];
  flywheels?: THREE.Object3D[];
  gears?: Array<{ obj: THREE.Object3D; dir: number }>;
  verticalYokes?: Array<{ obj: THREE.Object3D; baseY: number; phase: number; amp: number }>;
  diagonalRods?: Array<{ obj: THREE.Object3D; baseY: number; baseZ: number; phase: number; amp: number }>;
  cargoMesh?: THREE.Mesh;
  stallRing?: THREE.Mesh;
  stackAnchor?: THREE.Object3D;
}

interface TrainVisual {
  cars: CarVisual[];
  signature: string;
}

export interface LocoExhaustSource {
  trainId: string;
  x: number;
  y: number;
  z: number;
  speed: number;
  effort: number;
}

export class TrainRenderer {
  public readonly group = new THREE.Group();
  private visuals = new Map<string, TrainVisual>();

  public clear(): void {
    for (const vis of this.visuals.values()) {
      for (const c of vis.cars) {
        this.group.remove(c.root);
      }
    }
    this.visuals.clear();
  }

  private orientCar(obj: THREE.Object3D, x: number, y: number, z: number, tx: number, ty: number, tz: number): void {
    obj.position.set(x, y + 0.025, z);
    const forward = new THREE.Vector3(tx, ty, tz).normalize();
    const target = new THREE.Vector3(x, y + 0.025, z).add(forward);
    obj.lookAt(target);
  }

  private createSpokedWheelSet(
    zPos: number,
    radius: number,
    spokeColor = '#40454c',
    rimColor = '#d4dce3',
    spokeCount = 8,
    withCrankPin = true
  ): { wheel: THREE.Group } {
    const wg = new THREE.Group();
    wg.position.set(0, radius, zPos);

    const ironMat = new THREE.MeshStandardMaterial({ color: spokeColor, roughness: 0.55, metalness: 0.4 });
    const rimMat = new THREE.MeshStandardMaterial({ color: rimColor, metalness: 0.78, roughness: 0.25 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.82, roughness: 0.24 });

    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.15, 8), ironMat);
    axle.rotation.z = Math.PI / 2;
    wg.add(axle);

    const spokeGeo = new THREE.BoxGeometry(0.011, radius * 1.82, 0.008);
    for (const side of [-1, 1]) {
      const wheelFace = new THREE.Group();
      wheelFace.position.x = side * 0.072;

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.26, radius * 0.26, 0.024, 10), ironMat);
      hub.rotation.z = Math.PI / 2;
      wheelFace.add(hub);

      const pairs = Math.max(3, Math.floor(spokeCount / 2));
      for (let i = 0; i < pairs; i++) {
        const spoke = new THREE.Mesh(spokeGeo, ironMat);
        spoke.rotation.x = (i * Math.PI) / pairs;
        wheelFace.add(spoke);
      }

      const tire = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.0075, 7, 18), rimMat);
      tire.rotation.y = Math.PI / 2;
      wheelFace.add(tire);

      const flange = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.0045, 0.0035, 6, 18), rimMat);
      flange.rotation.y = Math.PI / 2;
      flange.position.x = -side * 0.006;
      wheelFace.add(flange);

      if (withCrankPin) {
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.016, 8), brassMat);
        pin.rotation.z = Math.PI / 2;
        pin.position.set(side * 0.009, -radius * 0.52, 0);
        wheelFace.add(pin);
      }

      wg.add(wheelFace);
    }

    return { wheel: wg };
  }

  private addBrassHeadlamp(parent: THREE.Group, y: number, z: number, scale = 1): void {
    const hg = new THREE.Group();
    hg.position.set(0, y, z);
    hg.scale.setScalar(scale);
    const ironMat = new THREE.MeshStandardMaterial({ color: '#2b3036', roughness: 0.52, metalness: 0.5 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.85, roughness: 0.22 });
    const lensMat = new THREE.MeshStandardMaterial({
      color: '#fff4c4',
      emissive: '#ffd56a',
      emissiveIntensity: 1.25,
      roughness: 0.15,
    });
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.028), ironMat);
    bracket.position.set(0, -0.012, 0);
    const casing = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.034, 0.032), brassMat);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.015, 0.014, 10), brassMat);
    cap.position.set(0, 0.022, 0);
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.008, 12), brassMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.set(0, 0, 0.017);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.006, 12), lensMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, 0.019);
    hg.add(bracket, casing, cap, bezel, lens);
    parent.add(hg);
  }

  private addBufferBeamDetails(parent: THREE.Group, y: number, z: number, spacing = 0.056, forwardDir = 1): void {
    const ironMat = new THREE.MeshStandardMaterial({ color: '#2b3036', roughness: 0.45, metalness: 0.6 });
    const steelMat = new THREE.MeshStandardMaterial({ color: '#cfd8e0', metalness: 0.85, roughness: 0.22 });
    for (const bx of [-spacing, spacing]) {
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.022, 8), ironMat);
      sleeve.rotation.x = Math.PI / 2;
      sleeve.position.set(bx, y, z + forwardDir * 0.012);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 10), steelMat);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(bx, y, z + forwardDir * 0.024);
      parent.add(sleeve, disc);
    }
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.01, 0.0032, 6, 10), ironMat);
    hook.position.set(0, y - 0.004, z + forwardDir * 0.018);
    parent.add(hook);
  }

  private addBoilerHandrails(parent: THREE.Group, radius: number, y: number, zStart: number, zEnd: number): void {
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.85, roughness: 0.22 });
    const copperMat = new THREE.MeshStandardMaterial({ color: '#cf7d46', metalness: 0.78, roughness: 0.26 });
    const length = Math.abs(zEnd - zStart);
    const midZ = (zStart + zEnd) * 0.5;
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, length, 6), brassMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(side * (radius + 0.011), y + 0.018, midZ);
      parent.add(rail);
      for (const sz of [zStart + 0.02, midZ, zEnd - 0.02]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.014, 6), brassMat);
        post.rotation.z = Math.PI / 2;
        post.position.set(side * (radius + 0.005), y + 0.018, sz);
        parent.add(post);
      }
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, length * 0.85, 6), copperMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(side * (radius + 0.006), y - 0.036, midZ - 0.01);
      parent.add(pipe);
    }
  }

  private addSmokeboxDoor(parent: THREE.Group, radius: number, y: number, z: number): void {
    const doorMat = new THREE.MeshStandardMaterial({ color: '#272b30', roughness: 0.45, metalness: 0.52 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.85, roughness: 0.22 });
    const door = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.76, radius * 0.82, 0.014, 16), doorMat);
    door.rotation.x = Math.PI / 2;
    door.position.set(0, y, z + 0.005);
    const dartRing = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0028, 6, 12), brassMat);
    dartRing.position.set(0, y, z + 0.013);
    const dartBar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.005, 0.006), brassMat);
    dartBar.rotation.z = 0.45;
    dartBar.position.set(0, y, z + 0.014);
    for (const hy of [-0.022, 0.022]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.006, 0.006), doorMat);
      hinge.position.set(-0.024, y + hy, z + 0.012);
      parent.add(hinge);
    }
    parent.add(door, dartRing, dartBar);
  }

  private addCoalMound(parent: THREE.Group, x: number, y: number, z: number, w: number, h: number, l: number): void {
    const coalMat = new THREE.MeshStandardMaterial({ color: '#1d2024', roughness: 0.92, metalness: 0.12 });
    const sheenCoalMat = new THREE.MeshStandardMaterial({ color: '#2a2e34', roughness: 0.78, metalness: 0.22 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.55, l), coalMat);
    base.position.set(x, y, z);
    parent.add(base);
    const offsets: Array<[number, number, number, number]> = [
      [-w * 0.24, h * 0.26, -l * 0.22, w * 0.24],
      [w * 0.22, h * 0.24, -l * 0.18, w * 0.22],
      [0, h * 0.42, 0, w * 0.28],
      [-w * 0.18, h * 0.28, l * 0.22, w * 0.23],
      [w * 0.24, h * 0.25, l * 0.2, w * 0.21],
      [0, h * 0.22, -l * 0.34, w * 0.2],
    ];
    offsets.forEach(([ox, oy, oz, r], idx) => {
      const lump = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), idx % 2 === 0 ? coalMat : sheenCoalMat);
      lump.scale.set(1.15, 0.75, 1.1);
      lump.position.set(x + ox, y + oy, z + oz);
      lump.rotation.set(idx * 0.7, idx * 1.1, idx * 0.5);
      parent.add(lump);
    });
  }

  private buildPenydarren3D(): {
    group3D: THREE.Group;
    wheels: THREE.Object3D[];
    rods: THREE.Object3D[];
    flywheels: THREE.Object3D[];
    gears: Array<{ obj: THREE.Object3D; dir: number }>;
    stackAnchor: THREE.Object3D;
  } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const rods: THREE.Object3D[] = [];
    const flywheels: THREE.Object3D[] = [];
    const gears: Array<{ obj: THREE.Object3D; dir: number }> = [];

    const woodTex = getWoodPlankTexture();
    const castIronMat = new THREE.MeshStandardMaterial({ color: '#4d5661', roughness: 0.58, metalness: 0.42 });
    const darkIronMat = new THREE.MeshStandardMaterial({ color: '#39414a', roughness: 0.48, metalness: 0.46 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.82, roughness: 0.24 });
    const copperMat = new THREE.MeshStandardMaterial({ color: '#c47744', metalness: 0.72, roughness: 0.3 });
    const oakMat = new THREE.MeshStandardMaterial({ color: '#e8d0b5', map: woodTex, roughness: 0.85 });
    const fireboxMat = new THREE.MeshStandardMaterial({
      color: '#ffcf6e',
      emissive: '#ff7a18',
      emissiveIntensity: 0.95,
      roughness: 0.3,
    });

    // Heavy oak side-sill frame & cast-iron cradle (no enclosed cab!)
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.162, 0.03, 0.37), oakMat);
    frame.position.set(0, 0.056, 0);
    frame.castShadow = true;
    g.add(frame);

    for (const side of [-1, 1]) {
      const railBeam = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.036, 0.35), darkIronMat);
      railBeam.position.set(side * 0.072, 0.068, 0);
      g.add(railBeam);
    }

    // Horizontal single-flue riveted cast-iron boiler barrel
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.265, 16), castIronMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.132, 0.015);
    boiler.castShadow = true;
    g.add(boiler);

    // Front riveted boiler endplate & glowing return-flue firebox door
    const frontPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.071, 0.071, 0.016, 16), darkIronMat);
    frontPlate.rotation.x = Math.PI / 2;
    frontPlate.position.set(0, 0.132, 0.148);
    g.add(frontPlate);

    const fireDoor = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.042, 0.012), fireboxMat);
    fireDoor.position.set(0, 0.122, 0.155);
    g.add(fireDoor);

    for (const bz of [-0.08, -0.01, 0.06, 0.12]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.0045, 6, 16), brassMat);
      band.position.set(0, 0.132, bz);
      g.add(band);
    }

    // Tall upright wrought-iron chimney + curved blast pipe from cylinder
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.022, 0.22, 10), darkIronMat);
    chimney.position.set(-0.022, 0.245, 0.12);
    chimney.castShadow = true;
    g.add(chimney);

    const chimCrown = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.004, 6, 12), brassMat);
    chimCrown.rotation.x = Math.PI / 2;
    chimCrown.position.set(-0.022, 0.355, 0.12);
    g.add(chimCrown);

    const exhaustPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.095, 8), copperMat);
    exhaustPipe.rotation.z = 0.65;
    exhaustPipe.position.set(0.01, 0.175, 0.115);
    g.add(exhaustPipe);

    const stackAnchor = new THREE.Object3D();
    stackAnchor.position.set(-0.022, 0.365, 0.12);
    g.add(stackAnchor);

    // Embedded horizontal high-pressure cylinder + piston crosshead
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.105, 10), brassMat);
    cyl.rotation.x = Math.PI / 2;
    cyl.position.set(0.036, 0.152, 0.095);
    g.add(cyl);

    const crossheadGuide = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.014, 0.15), darkIronMat);
    crossheadGuide.position.set(0.055, 0.148, 0.01);
    g.add(crossheadGuide);

    // SIGNATURE MASSIVE SPOKED CAST-IRON FLYWHEEL on the right flank (x = +0.096)
    const flywheelGroup = new THREE.Group();
    flywheelGroup.position.set(0.098, 0.138, -0.045);
    const fwRim = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.013, 8, 22), castIronMat);
    fwRim.rotation.y = Math.PI / 2;
    fwRim.castShadow = true;
    flywheelGroup.add(fwRim);
    const fwHub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.026, 10), brassMat);
    fwHub.rotation.z = Math.PI / 2;
    flywheelGroup.add(fwHub);
    for (let i = 0; i < 3; i++) {
      const fSpoke = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.215, 0.014), castIronMat);
      fSpoke.rotation.x = (i * Math.PI) / 3;
      flywheelGroup.add(fSpoke);
    }
    g.add(flywheelGroup);
    flywheels.push(flywheelGroup);

    // LEFT-SIDE MESHING SPUR GEARS linking central drive shaft & axles
    const gearSpecs: Array<{ z: number; y: number; r: number; dir: number }> = [
      { z: -0.092, y: 0.046, r: 0.038, dir: 1 },
      { z: -0.018, y: 0.088, r: 0.044, dir: -1 },
      { z: 0.092, y: 0.046, r: 0.038, dir: 1 },
    ];
    for (const gs of gearSpecs) {
      const gearGroup = new THREE.Group();
      gearGroup.position.set(-0.092, gs.y, gs.z);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(gs.r, gs.r, 0.012, 14), darkIronMat);
      disc.rotation.z = Math.PI / 2;
      gearGroup.add(disc);
      const gHub = new THREE.Mesh(new THREE.CylinderGeometry(gs.r * 0.35, gs.r * 0.35, 0.018, 8), brassMat);
      gHub.rotation.z = Math.PI / 2;
      gearGroup.add(gHub);
      for (let i = 0; i < 2; i++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.015, gs.r * 2.15, 0.007), brassMat);
        bar.rotation.x = (i * Math.PI) / 2;
        gearGroup.add(bar);
      }
      g.add(gearGroup);
      gears.push({ obj: gearGroup, dir: gs.dir });
    }

    // Lever safety valve + open driver footplate & brass regulator handle at rear
    const valve = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.01, 0.08), brassMat);
    valve.position.set(0.02, 0.21, -0.02);
    g.add(valve);

    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.085, 8), brassMat);
    stand.position.set(0, 0.11, -0.145);
    g.add(stand);

    // Front & rear oak beam buffers, copper feed pipe, pressure dial, and brass builder's plates
    this.addBufferBeamDetails(g, 0.056, 0.184, 0.054, 1);
    this.addBufferBeamDetails(g, 0.056, -0.184, 0.054, -1);
    const feedPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.22, 6), copperMat);
    feedPipe.rotation.x = Math.PI / 2;
    feedPipe.position.set(-0.073, 0.102, 0.02);
    g.add(feedPipe);
    const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.008, 12), brassMat);
    gauge.rotation.x = Math.PI / 2;
    gauge.position.set(0.018, 0.158, -0.142);
    g.add(gauge);
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.018, 0.068), brassMat);
      plate.position.set(side * 0.081, 0.068, 0.015);
      g.add(plate);
    }

    // 4 spoked tramroad wheels (4ft 4in plateway pioneers)
    for (const wz of [-0.092, 0.092]) {
      const { wheel } = this.createSpokedWheelSet(wz, 0.044, '#3a3f46', '#cdd5dc', 8, true);
      g.add(wheel);
      wheels.push(wheel);
    }

    // Horizontal reciprocating connecting rod on right side
    const conRod = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.012, 0.19), brassMat);
    conRod.position.set(0.072, 0.044, 0.02);
    g.add(conRod);
    rods.push(conRod);

    return { group3D: g, wheels, rods, flywheels, gears, stackAnchor };
  }

  private buildLocomotion1825_3D(): {
    group3D: THREE.Group;
    wheels: THREE.Object3D[];
    rods: THREE.Object3D[];
    verticalYokes: Array<{ obj: THREE.Object3D; baseY: number; phase: number; amp: number }>;
    stackAnchor: THREE.Object3D;
  } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const rods: THREE.Object3D[] = [];
    const verticalYokes: Array<{ obj: THREE.Object3D; baseY: number; phase: number; amp: number }> = [];

    const woodTex = getWoodPlankTexture();
    const boilerMat = new THREE.MeshStandardMaterial({ color: '#4d5661', roughness: 0.52, metalness: 0.4 });
    const darkIronMat = new THREE.MeshStandardMaterial({ color: '#39414a', roughness: 0.48, metalness: 0.46 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.82, roughness: 0.24 });
    const oakMat = new THREE.MeshStandardMaterial({ color: '#e5ccb0', map: woodTex, roughness: 0.85 });
    const beamMat = new THREE.MeshStandardMaterial({ color: '#b23b31', roughness: 0.62 });
    const steelRodMat = new THREE.MeshStandardMaterial({ color: '#dce4ec', metalness: 0.84, roughness: 0.2 });

    // Timber + wrought-iron underframe & front buffer beam (open footplate, no cab!)
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.166, 0.032, 0.43), oakMat);
    frame.position.set(0, 0.062, 0);
    frame.castShadow = true;
    g.add(frame);

    const frontBeam = new THREE.Mesh(new THREE.BoxGeometry(0.184, 0.034, 0.024), beamMat);
    frontBeam.position.set(0, 0.064, 0.222);
    g.add(frontBeam);
    this.addBufferBeamDetails(g, 0.064, 0.224, 0.058, 1);

    // Horizontal boiler barrel
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.34, 16), boilerMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.145, 0.02);
    boiler.castShadow = true;
    g.add(boiler);
    this.addSmokeboxDoor(g, 0.066, 0.145, 0.19);
    this.addBrassHeadlamp(g, 0.215, 0.205, 0.88);
    this.addBoilerHandrails(g, 0.066, 0.145, -0.12, 0.16);
    for (const side of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.02, 0.085), brassMat);
      plate.position.set(side * 0.069, 0.145, 0.0);
      g.add(plate);
    }

    for (const bz of [-0.11, -0.02, 0.07, 0.15]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.0045, 6, 16), brassMat);
      band.position.set(0, 0.145, bz);
      g.add(band);
    }

    // Tall flared wrought-iron front chimney
    const chim = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.021, 0.175, 12), darkIronMat);
    chim.position.set(0, 0.265, 0.155);
    chim.castShadow = true;
    g.add(chim);

    const chimRim = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.005, 6, 14), brassMat);
    chimRim.rotation.x = Math.PI / 2;
    chimRim.position.set(0, 0.352, 0.155);
    g.add(chimRim);

    const stackAnchor = new THREE.Object3D();
    stackAnchor.position.set(0, 0.365, 0.155);
    g.add(stackAnchor);

    // TWO SIGNATURE HALF-BURIED VERTICAL CYLINDERS + OVERHEAD CROSSHEAD BEAMS ("knitting needles")
    const cylPositions: Array<{ z: number; wheelZ: number; phase: number }> = [
      { z: -0.065, wheelZ: -0.105, phase: 0 },
      { z: 0.065, wheelZ: 0.105, phase: Math.PI * 0.5 },
    ];
    for (const cp of cylPositions) {
      const vertCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.034, 0.095, 12), darkIronMat);
      vertCyl.position.set(0, 0.215, cp.z);
      vertCyl.castShadow = true;
      g.add(vertCyl);

      const cylCap = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 12), brassMat);
      cylCap.position.set(0, 0.262, cp.z);
      g.add(cylCap);

      // Fixed parallel vertical guide posts flanking each cylinder
      for (const side of [-1, 1]) {
        const guide = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.09, 0.008), darkIronMat);
        guide.position.set(side * 0.042, 0.265, cp.z);
        g.add(guide);
      }

      // Animated overhead crosshead beam (yoke) + twin plunging connecting rods
      const yoke = new THREE.Group();
      yoke.position.set(0, 0.295, cp.z);

      const pistonRod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.075, 8), steelRodMat);
      pistonRod.position.set(0, -0.025, 0);
      yoke.add(pistonRod);

      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(0.198, 0.013, 0.014), steelRodMat);
      yoke.add(crossBeam);

      for (const side of [-1, 1]) {
        const dropRod = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.23, 0.011), steelRodMat);
        dropRod.position.set(side * 0.094, -0.115, (cp.wheelZ - cp.z) * 0.5);
        dropRod.rotation.x = (cp.wheelZ - cp.z) * 0.45;
        yoke.add(dropRod);
      }

      g.add(yoke);
      verticalYokes.push({ obj: yoke, baseY: 0.295, phase: cp.phase, amp: 0.026 });
    }

    // 0-4-0 large spoked driving wheels & historic external coupling rods!
    for (const wz of [-0.105, 0.105]) {
      const { wheel } = this.createSpokedWheelSet(wz, 0.046, '#434950', '#d8e0e8', 10, true);
      g.add(wheel);
      wheels.push(wheel);
    }
    for (const side of [-1, 1]) {
      const couplingRod = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.013, 0.23), steelRodMat);
      couplingRod.position.set(side * 0.088, 0.04, 0);
      g.add(couplingRod);
      rods.push(couplingRod);
    }

    return { group3D: g, wheels, rods, verticalYokes, stackAnchor };
  }

  private buildRocket1829_3D(): {
    group3D: THREE.Group;
    wheels: THREE.Object3D[];
    rods: THREE.Object3D[];
    diagonalRods: Array<{ obj: THREE.Object3D; baseY: number; baseZ: number; phase: number; amp: number }>;
    stackAnchor: THREE.Object3D;
  } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const rods: THREE.Object3D[] = [];
    const diagonalRods: Array<{ obj: THREE.Object3D; baseY: number; baseZ: number; phase: number; amp: number }> = [];

    const canaryMat = new THREE.MeshStandardMaterial({ color: '#ebc334', roughness: 0.44, metalness: 0.12 });
    const whiteChimMat = new THREE.MeshStandardMaterial({ color: '#f3f1ea', roughness: 0.45 });
    const blackTrimMat = new THREE.MeshStandardMaterial({ color: '#24272c', roughness: 0.58, metalness: 0.35 });
    const copperMat = new THREE.MeshStandardMaterial({ color: '#cf7d46', metalness: 0.72, roughness: 0.28 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.82, roughness: 0.24 });
    const steelRodMat = new THREE.MeshStandardMaterial({ color: '#e0e7ef', metalness: 0.84, roughness: 0.2 });
    const fireboxGlowMat = new THREE.MeshStandardMaterial({
      color: '#ffd275',
      emissive: '#ff7a18',
      emissiveIntensity: 0.95,
      roughness: 0.3,
    });

    // Black wrought-iron chassis + stagecoach yellow buffer frame
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.156, 0.028, 0.38), blackTrimMat);
    chassis.position.set(0, 0.06, 0);
    chassis.castShadow = true;
    g.add(chassis);

    const frontBeam = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.032, 0.022), canaryMat);
    frontBeam.position.set(0, 0.062, 0.195);
    g.add(frontBeam);
    this.addBufferBeamDetails(g, 0.062, 0.196, 0.054, 1);

    // Canary-yellow multi-tube boiler barrel
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.063, 0.063, 0.23, 16), canaryMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.145, 0.045);
    boiler.castShadow = true;
    g.add(boiler);
    this.addBoilerHandrails(g, 0.063, 0.145, -0.05, 0.15);
    for (const side of [-1, 1]) {
      const nameplate = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.022, 0.09), brassMat);
      nameplate.position.set(side * 0.066, 0.145, 0.05);
      g.add(nameplate);
    }

    for (const bz of [-0.055, 0.02, 0.095, 0.145]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.0045, 6, 16), blackTrimMat);
      band.position.set(0, 0.145, bz);
      g.add(band);
    }

    // Front smokebox collar & iconic TALL WHITE CHIMNEY!
    const smokebox = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.055, 16), blackTrimMat);
    smokebox.rotation.x = Math.PI / 2;
    smokebox.position.set(0, 0.145, 0.165);
    g.add(smokebox);
    this.addSmokeboxDoor(g, 0.064, 0.145, 0.192);
    this.addBrassHeadlamp(g, 0.214, 0.19, 0.85);

    const whiteChimney = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.024, 0.195, 12), whiteChimMat);
    whiteChimney.position.set(0, 0.275, 0.165);
    whiteChimney.castShadow = true;
    g.add(whiteChimney);

    const chimCrown = new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.005, 6, 12), brassMat);
    chimCrown.rotation.x = Math.PI / 2;
    chimCrown.position.set(0, 0.372, 0.165);
    g.add(chimCrown);

    const stackAnchor = new THREE.Object3D();
    stackAnchor.position.set(0, 0.382, 0.165);
    g.add(stackAnchor);

    // Polished copper steam dome + tall brass whistle/safety stack
    const copperDome = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), copperMat);
    copperDome.position.set(0, 0.21, 0.045);
    g.add(copperDome);

    const safetyPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.07, 8), brassMat);
    safetyPipe.position.set(0, 0.235, -0.055);
    g.add(safetyPipe);

    // Square rear copper/iron water-jacketed firebox (no roofed cab!)
    const firebox = new THREE.Mesh(new THREE.BoxGeometry(0.142, 0.132, 0.105), blackTrimMat);
    firebox.position.set(0, 0.132, -0.108);
    firebox.castShadow = true;
    g.add(firebox);

    const fireTrim = new THREE.Mesh(new THREE.BoxGeometry(0.146, 0.018, 0.109), canaryMat);
    fireTrim.position.set(0, 0.192, -0.108);
    g.add(fireTrim);

    const glowGate = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.048, 0.012), fireboxGlowMat);
    glowGate.position.set(0, 0.112, -0.162);
    g.add(glowGate);

    // 0-2-2 stagecoach-style wheels: HUGE canary-yellow front drivers + smaller rear trailers!
    const { wheel: frontDrivers } = this.createSpokedWheelSet(0.085, 0.056, '#ebc334', '#d8e0e8', 12, true);
    g.add(frontDrivers);
    wheels.push(frontDrivers);

    const { wheel: rearTrailers } = this.createSpokedWheelSet(-0.105, 0.036, '#d9b22d', '#cfd6dc', 8, false);
    g.add(rearTrailers);
    wheels.push(rearTrailers);

    // SIGNATURE ~36° DIAGONALLY INCLINED OUTSIDE CYLINDERS + ANIMATED PISTON RODS
    const diagAngle = 0.63; // ~36 deg downward-forward slope
    for (const side of [-1, 1]) {
      const diagCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.095, 10), blackTrimMat);
      diagCyl.rotation.x = Math.PI / 2 + diagAngle;
      diagCyl.position.set(side * 0.084, 0.155, -0.075);
      diagCyl.castShadow = true;
      g.add(diagCyl);

      const cylCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.014, 10), brassMat);
      cylCap.rotation.x = Math.PI / 2 + diagAngle;
      cylCap.position.set(side * 0.084, 0.184, -0.114);
      g.add(cylCap);

      // Reciprocating diagonal piston & connecting rod aimed at front driving crank pin
      const diagRod = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.011, 0.19), steelRodMat);
      diagRod.rotation.x = diagAngle;
      diagRod.position.set(side * 0.084, 0.106, -0.002);
      g.add(diagRod);
      diagonalRods.push({
        obj: diagRod,
        baseY: 0.106,
        baseZ: -0.002,
        phase: side === 1 ? 0 : Math.PI * 0.5,
        amp: 0.022,
      });
    }

    return { group3D: g, wheels, rods, diagonalRods, stackAnchor };
  }

  private buildLoco3D(train: TrainState): {
    group3D: THREE.Group;
    wheels: THREE.Object3D[];
    rods: THREE.Object3D[];
    flywheels?: THREE.Object3D[];
    gears?: Array<{ obj: THREE.Object3D; dir: number }>;
    verticalYokes?: Array<{ obj: THREE.Object3D; baseY: number; phase: number; amp: number }>;
    diagonalRods?: Array<{ obj: THREE.Object3D; baseY: number; baseZ: number; phase: number; amp: number }>;
    stackAnchor: THREE.Object3D;
  } {
    if (train.locoType === 'penydarren_1804') {
      return this.buildPenydarren3D();
    }
    if (train.locoType === 'locomotion_1825') {
      return this.buildLocomotion1825_3D();
    }
    if (train.locoType === 'rocket_1829') {
      return this.buildRocket1829_3D();
    }

    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const rods: THREE.Object3D[] = [];

    const isHeavy = train.locoType === 'freight_280';
    const isAmerican = train.locoType === 'american_440';
    const isPacific = train.locoType === 'pacific_462';

    const boilerColor = isPacific
      ? '#2b588e'
      : isAmerican
        ? '#9e3836'
        : isHeavy
          ? '#3b424a'
          : '#2f734e';
    const cabColor = isPacific
      ? '#34639c'
      : isAmerican
        ? '#8c3434'
        : isHeavy
          ? '#4b4039'
          : '#386a4c';

    const boilerMat = new THREE.MeshStandardMaterial({ color: boilerColor, roughness: 0.4, metalness: 0.28 });
    const smokeboxMat = new THREE.MeshStandardMaterial({ color: '#353a42', roughness: 0.45, metalness: 0.42 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.8, roughness: 0.24 });
    const chassisMat = new THREE.MeshStandardMaterial({ color: '#483f3a', roughness: 0.68 });
    const bufferBeamMat = new THREE.MeshStandardMaterial({ color: '#b23b31', roughness: 0.6 });
    const cabMat = new THREE.MeshStandardMaterial({ color: cabColor, roughness: 0.62 });
    const fireboxMat = new THREE.MeshStandardMaterial({
      color: '#ffd275',
      emissive: '#ff8a1e',
      emissiveIntensity: 0.95,
      roughness: 0.3,
    });

    const len = isPacific ? 0.52 : isHeavy ? 0.48 : isAmerican ? 0.44 : 0.38;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, len), chassisMat);
    chassis.position.set(0, 0.06, 0);
    chassis.castShadow = true;
    g.add(chassis);

    // Painted Victorian buffer beam + front spring buffers & coupling hook
    const bufferBeam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, 0.022), bufferBeamMat);
    bufferBeam.position.set(0, 0.062, len * 0.5 + 0.008);
    g.add(bufferBeam);
    this.addBufferBeamDetails(g, 0.062, len * 0.5 + 0.01, 0.058, 1);

    // Boiler
    const boilerR = isHeavy || isPacific ? 0.072 : 0.066;
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(boilerR, boilerR, len * 0.64, 14), boilerMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.14, 0.05);
    boiler.castShadow = true;
    g.add(boiler);
    this.addBoilerHandrails(g, boilerR, 0.14, 0.05 - len * 0.28, 0.05 + len * 0.28);

    // Gleaming brass boiler bands
    for (const bz of [-0.04, 0.04, 0.11]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(boilerR + 0.002, 0.005, 6, 16), brassMat);
      band.position.set(0, 0.14, bz);
      g.add(band);
    }

    // Smokebox + riveted door + chimney (tall flared diamond stack on 1870s 4-4-0!)
    const smokebox = new THREE.Mesh(new THREE.CylinderGeometry(boilerR + 0.003, boilerR + 0.003, 0.095, 14), smokeboxMat);
    smokebox.rotation.x = Math.PI / 2;
    smokebox.position.set(0, 0.14, len * 0.37);
    g.add(smokebox);
    this.addSmokeboxDoor(g, boilerR + 0.002, 0.14, len * 0.37 + 0.047);

    const stack = new THREE.Mesh(
      new THREE.CylinderGeometry(isAmerican ? 0.038 : 0.025, 0.019, isAmerican ? 0.13 : 0.11, 10),
      smokeboxMat
    );
    stack.position.set(0, isAmerican ? 0.24 : 0.23, len * 0.37);
    stack.castShadow = true;
    g.add(stack);

    const stackCap = new THREE.Mesh(new THREE.TorusGeometry(isAmerican ? 0.036 : 0.024, 0.005, 6, 12), brassMat);
    stackCap.rotation.x = Math.PI / 2;
    stackCap.position.set(0, isAmerican ? 0.305 : 0.285, len * 0.37);
    g.add(stackCap);

    const stackAnchor = new THREE.Object3D();
    stackAnchor.position.set(0, 0.32, len * 0.37);
    g.add(stackAnchor);

    // Brass steam dome & sand dome
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), brassMat);
    dome.position.set(0, 0.212, 0.03);
    g.add(dome);
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.026, 8), brassMat);
    bell.position.set(0, 0.215, 0.12);
    g.add(bell);

    // Cab + warm glowing cab window/firebox
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.15, 0.12), cabMat);
    cab.position.set(0, 0.15, -len * 0.34);
    cab.castShadow = true;
    g.add(cab);

    const cabWin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.045, 0.06), fireboxMat);
    cabWin.position.set(0, 0.185, -len * 0.34);
    g.add(cabWin);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.198, 0.022, 0.145), isPacific ? brassMat : smokeboxMat);
    cabRoof.position.set(0, 0.235, -len * 0.34);
    g.add(cabRoof);

    const whistle = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.032, 8), brassMat);
    whistle.position.set(0.028, 0.256, -len * 0.28);
    g.add(whistle);
    for (const side of [-1, 1]) {
      const builderPlate = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.022, 0.068), brassMat);
      builderPlate.position.set(side * 0.091, 0.148, -len * 0.34);
      g.add(builderPlate);
    }

    // Front brass headlamp on all 1800s engines
    this.addBrassHeadlamp(g, 0.228, len * 0.43, 1.0);

    // Tank Engine side water tanks vs Cowcatchers on Road Engines
    if (!isHeavy && !isAmerican && !isPacific) {
      for (const side of [-1, 1]) {
        const sideTank = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.17), boilerMat);
        sideTank.position.set(side * 0.068, 0.13, 0.02);
        g.add(sideTank);
      }
    } else {
      const cow = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.085, 4), isAmerican ? bufferBeamMat : smokeboxMat);
      cow.rotation.x = Math.PI / 2;
      cow.rotation.z = Math.PI / 4;
      cow.position.set(0, 0.058, len * 0.5 + 0.025);
      g.add(cow);
    }

    // Exterior steam piston cylinders
    for (const side of [-1, 1]) {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.08, 8), smokeboxMat);
      cyl.rotation.x = Math.PI / 2;
      cyl.position.set(side * 0.082, 0.06, len * 0.3);
      g.add(cyl);
    }

    // Wheels & Side rods
    const wheelZ = isPacific
      ? [-0.17, -0.06, 0.05, 0.16]
      : isHeavy
        ? [-0.14, -0.04, 0.06, 0.16]
        : isAmerican
          ? [-0.12, 0.01, 0.13]
          : [-0.08, 0.08];
    for (const wz of wheelZ) {
      const { wheel } = this.createSpokedWheelSet(wz, isPacific || isAmerican ? 0.04 : 0.038, '#a8332b', '#d4dce3', 10, true);
      g.add(wheel);
      wheels.push(wheel);
    }
    for (const side of [-1, 1]) {
      const rod = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.014, isHeavy || isPacific ? 0.34 : 0.2),
        new THREE.MeshStandardMaterial({ color: '#d0d7de', metalness: 0.8, roughness: 0.25 })
      );
      rod.position.set(side * 0.088, 0.038, 0.01);
      g.add(rod);
      rods.push(rod);
    }

    return { group3D: g, wheels, rods, stackAnchor };
  }

  private buildTender3D(locoType: LocoType): { group3D: THREE.Group; wheels: THREE.Object3D[] } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const woodTex = getWoodPlankTexture();

    if (locoType === 'rocket_1829') {
      // Historic 1829 yellow stagecoach-styled wooden tender with hooped oak water barrel & coke heap
      const yellowMat = new THREE.MeshStandardMaterial({ color: '#ebc334', roughness: 0.48 });
      const blackMat = new THREE.MeshStandardMaterial({ color: '#24272c', roughness: 0.62 });
      const barrelMat = new THREE.MeshStandardMaterial({ color: '#f2dec6', map: woodTex, roughness: 0.8 });

      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.035, 0.25), blackMat);
      frame.position.set(0, 0.06, 0);
      frame.castShadow = true;
      g.add(frame);

      const sides = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.05, 0.24), yellowMat);
      sides.position.set(0, 0.095, 0);
      sides.castShadow = true;
      g.add(sides);

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.145, 14), barrelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.145, -0.025);
      barrel.castShadow = true;
      g.add(barrel);

      for (const bz of [-0.07, -0.025, 0.02]) {
        const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.057, 0.004, 6, 14), blackMat);
        hoop.position.set(0, 0.145, bz);
        g.add(hoop);
      }

      this.addCoalMound(g, 0, 0.128, 0.072, 0.115, 0.038, 0.075);
      const tap = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.022, 8), new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.85, roughness: 0.22 }));
      tap.position.set(0, 0.205, -0.025);
      g.add(tap);
      this.addBufferBeamDetails(g, 0.06, -0.125, 0.052, -1);

      for (const wz of [-0.072, 0.072]) {
        const { wheel } = this.createSpokedWheelSet(wz, 0.034, '#ebc334', '#d4dce3', 8, false);
        g.add(wheel);
        wheels.push(wheel);
      }
      return { group3D: g, wheels };
    }

    if (locoType === 'locomotion_1825') {
      // Primitive 1825 open-frame cart carrying iron rectangular water tank + piled coke
      const oakMat = new THREE.MeshStandardMaterial({ color: '#e5ccb0', map: woodTex, roughness: 0.85 });
      const tankMat = new THREE.MeshStandardMaterial({ color: '#393e44', roughness: 0.56, metalness: 0.42 });

      const bed = new THREE.Mesh(new THREE.BoxGeometry(0.156, 0.032, 0.26), oakMat);
      bed.position.set(0, 0.06, 0);
      bed.castShadow = true;
      g.add(bed);

      const cistern = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.082, 0.13), tankMat);
      cistern.position.set(0, 0.115, -0.045);
      cistern.castShadow = true;
      g.add(cistern);

      this.addCoalMound(g, 0, 0.092, 0.068, 0.122, 0.04, 0.092);
      const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.02, 8), new THREE.MeshStandardMaterial({ color: '#e5b852', metalness: 0.85, roughness: 0.22 }));
      valve.position.set(0, 0.165, -0.045);
      g.add(valve);
      this.addBufferBeamDetails(g, 0.06, -0.13, 0.054, -1);

      for (const wz of [-0.075, 0.075]) {
        const { wheel } = this.createSpokedWheelSet(wz, 0.034, '#3a3f46', '#d4dce3', 8, false);
        g.add(wheel);
        wheels.push(wheel);
      }
      return { group3D: g, wheels };
    }

    const tint = locoType === 'pacific_462' ? '#2b588e' : locoType === 'american_440' ? '#9e3836' : '#3d454d';
    const bodyMat = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.52 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d8a942', metalness: 0.8, roughness: 0.25 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.125, 0.29), bodyMat);
    body.position.set(0, 0.1, 0);
    body.castShadow = true;
    g.add(body);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.016, 0.295), brassMat);
    trim.position.set(0, 0.162, 0);
    g.add(trim);

    this.addCoalMound(g, 0, 0.168, 0.02, 0.13, 0.042, 0.18);
    const rearBeam = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.028, 0.018), new THREE.MeshStandardMaterial({ color: '#b23b31', roughness: 0.6 }));
    rearBeam.position.set(0, 0.058, -0.146);
    g.add(rearBeam);
    this.addBufferBeamDetails(g, 0.058, -0.148, 0.054, -1);
    const brakeWheel = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.003, 6, 10), new THREE.MeshStandardMaterial({ color: '#2b3036', metalness: 0.6 }));
    brakeWheel.rotation.x = Math.PI / 2;
    brakeWheel.position.set(0.045, 0.172, 0.115);
    g.add(brakeWheel);

    for (const wz of [-0.085, 0.085]) {
      const { wheel } = this.createSpokedWheelSet(wz, 0.032, tint, '#d4dce3', 8, false);
      g.add(wheel);
      wheels.push(wheel);
    }
    return { group3D: g, wheels };
  }

  private buildWagon3D(wagon: WagonState): { group3D: THREE.Group; wheels: THREE.Object3D[]; cargoMesh: THREE.Mesh } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const woodTex = getWoodPlankTexture();
    const frameMat = new THREE.MeshStandardMaterial({ color: '#584c43', roughness: 0.75 });
    const bed = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.34), frameMat);
    bed.position.set(0, 0.055, 0);
    bed.castShadow = true;
    g.add(bed);

    for (const wz of [-0.1, 0.1]) {
      const { wheel } = this.createSpokedWheelSet(wz, 0.03, '#443a33', '#cfd6dc', 8, false);
      g.add(wheel);
      wheels.push(wheel);
    }

    let cargoMesh: THREE.Mesh;
    if (wagon.type === 'hopper') {
      const wallMat = new THREE.MeshStandardMaterial({ color: '#c48d68', map: woodTex, roughness: 0.78 });
      const walls = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.3), wallMat);
      walls.position.set(0, 0.11, 0);
      walls.castShadow = true;
      g.add(walls);

      cargoMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.13, 0.06, 0.26),
        new THREE.MeshStandardMaterial({ color: '#1d2024', roughness: 0.9 })
      );
      cargoMesh.position.set(0, 0.155, 0);
      g.add(cargoMesh);
    } else if (wagon.type === 'boxcar') {
      const boxMat = new THREE.MeshStandardMaterial({ color: '#de785c', map: woodTex, roughness: 0.8 });
      const roofMat = new THREE.MeshStandardMaterial({ color: '#555e67', roughness: 0.68 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.135, 0.32), boxMat);
      body.position.set(0, 0.132, 0);
      body.castShadow = true;
      g.add(body);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.02, 0.335), roofMat);
      roof.position.set(0, 0.205, 0);
      roof.castShadow = true;
      g.add(roof);

      cargoMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.172, 0.075, 0.11),
        new THREE.MeshStandardMaterial({ color: '#d4a644', roughness: 0.6, metalness: 0.35 })
      );
      cargoMesh.position.set(0, 0.13, 0);
      g.add(cargoMesh);
    } else if (wagon.type === 'flatbed') {
      const woodMat = new THREE.MeshStandardMaterial({ color: '#f2dec6', map: woodTex, roughness: 0.82 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.32), woodMat);
      deck.position.set(0, 0.075, 0);
      g.add(deck);

      cargoMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.135, 0.075, 0.26),
        new THREE.MeshStandardMaterial({ color: '#6b4728', roughness: 0.85 })
      );
      cargoMesh.position.set(0, 0.125, 0);
      g.add(cargoMesh);
    } else if (wagon.type === 'coach') {
      // Victorian mahogany & cream passenger coach with clerestory roof
      const bodyMat = new THREE.MeshStandardMaterial({ color: '#7d2522', roughness: 0.55 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.125, 0.34), bodyMat);
      body.position.set(0, 0.128, 0);
      body.castShadow = true;
      g.add(body);

      const creamMat = new THREE.MeshStandardMaterial({ color: '#efe2c4', roughness: 0.65 });
      const windowBand = new THREE.Mesh(new THREE.BoxGeometry(0.164, 0.052, 0.31), creamMat);
      windowBand.position.set(0, 0.145, 0);
      g.add(windowBand);

      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(0.172, 0.02, 0.36),
        new THREE.MeshStandardMaterial({ color: '#3b3f46', roughness: 0.72 })
      );
      roof.position.set(0, 0.198, 0);
      roof.castShadow = true;
      g.add(roof);

      const clerestory = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.018, 0.26),
        new THREE.MeshStandardMaterial({ color: '#4f545c', roughness: 0.68 })
      );
      clerestory.position.set(0, 0.215, 0);
      g.add(clerestory);

      cargoMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.168, 0.036, 0.28),
        new THREE.MeshStandardMaterial({ color: '#ffd97d', emissive: '#e09b2d', emissiveIntensity: 0.65, roughness: 0.35 })
      );
      cargoMesh.position.set(0, 0.146, 0);
      g.add(cargoMesh);
    } else if (wagon.type === 'livestock') {
      // Slatted wooden Cattle Car with vents & livestock silhouettes inside
      const slatMat = new THREE.MeshStandardMaterial({ color: '#9c5633', map: woodTex, roughness: 0.78 });
      const darkRoof = new THREE.MeshStandardMaterial({ color: '#3b3f46', roughness: 0.72 });
      const framePosts = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.32), darkRoof);
      framePosts.position.set(0, 0.125, 0);
      g.add(framePosts);

      for (const py of [0.09, 0.135, 0.175]) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.022, 0.31), slatMat);
        slat.position.set(0, py, 0);
        slat.castShadow = true;
        g.add(slat);
      }

      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.174, 0.02, 0.335), darkRoof);
      roof.position.set(0, 0.198, 0);
      roof.castShadow = true;
      g.add(roof);

      cargoMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.171, 0.055, 0.24),
        new THREE.MeshStandardMaterial({ color: '#f0e7d5', roughness: 0.8 })
      );
      cargoMesh.position.set(0, 0.125, 0);
      g.add(cargoMesh);
    } else {
      // Water tanker
      const tankMat = new THREE.MeshStandardMaterial({ color: '#798691', metalness: 0.45, roughness: 0.4 });
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.3, 12), tankMat);
      tank.rotation.x = Math.PI / 2;
      tank.position.set(0, 0.135, 0);
      tank.castShadow = true;
      g.add(tank);

      cargoMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.071, 0.071, 0.12, 12),
        new THREE.MeshStandardMaterial({ color: '#2b95d6', roughness: 0.35 })
      );
      cargoMesh.rotation.x = Math.PI / 2;
      cargoMesh.position.set(0, 0.135, 0);
      g.add(cargoMesh);
    }

    return { group3D: g, wheels, cargoMesh };
  }

  private buildCar2D(kind: 'loco' | 'tender' | 'wagon', lineColor: string): {
    group2D: THREE.Group;
    stallRing?: THREE.Mesh;
  } {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: lineColor });
    let stallRing: THREE.Mesh | undefined;

    if (kind === 'loco') {
      // Bold directional chevron/diamond pointing +Z
      const shape = new THREE.ConeGeometry(0.22, 0.44, 4);
      shape.rotateX(Math.PI / 2);
      shape.scale(1, 0.2, 1);
      const chevron = new THREE.Mesh(shape, mat);
      chevron.position.y = 0.22;
      g.add(chevron);

      const outline = new THREE.Mesh(
        new THREE.RingGeometry(0.28, 0.35, 16),
        new THREE.MeshBasicMaterial({ color: '#ef3f38', side: THREE.DoubleSide })
      );
      outline.rotation.x = -Math.PI / 2;
      outline.position.y = 0.24;
      outline.visible = false;
      g.add(outline);
      stallRing = outline;
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.26), mat);
      box.position.y = 0.21;
      g.add(box);
    }

    return { group2D: g, stallRing };
  }

  public createShowcaseModel(locoType: LocoType): {
    root: THREE.Group;
    animate: (wheelAngle: number) => void;
    stackWorldPos: (out: THREE.Vector3) => void;
  } {
    const dummyTrain = {
      id: 'showcase',
      name: LOCO_SPECS[locoType].label,
      locoType,
    } as TrainState;
    const loco3D = this.buildLoco3D(dummyTrain);
    const root = new THREE.Group();
    root.add(loco3D.group3D);
    const animTargets: Array<{
      wheels: THREE.Object3D[];
      rods: THREE.Object3D[];
      flywheels?: THREE.Object3D[];
      gears?: Array<{ obj: THREE.Object3D; dir: number }>;
      verticalYokes?: Array<{ obj: THREE.Object3D; baseY: number; phase: number; amp: number }>;
      diagonalRods?: Array<{ obj: THREE.Object3D; baseY: number; baseZ: number; phase: number; amp: number }>;
    }> = [loco3D];

    if (LOCO_SPECS[locoType].hasTender) {
      const t3 = this.buildTender3D(locoType);
      t3.group3D.position.set(0, 0, -0.34);
      root.add(t3.group3D);
      animTargets.push({ wheels: t3.wheels, rods: [] });
    }

    return {
      root,
      animate: (wheelAngle: number) => {
        for (const part of animTargets) {
          for (const w of part.wheels) w.rotation.x = wheelAngle;
          for (const rod of part.rods) {
            rod.position.y = 0.04 + Math.sin(wheelAngle) * 0.013;
            rod.position.z = Math.cos(wheelAngle) * 0.013;
          }
          if (part.flywheels) {
            for (const fw of part.flywheels) fw.rotation.x = wheelAngle * 1.4;
          }
          if (part.gears) {
            for (const gr of part.gears) gr.obj.rotation.x = wheelAngle * gr.dir;
          }
          if (part.verticalYokes) {
            for (const vk of part.verticalYokes) {
              vk.obj.position.y = vk.baseY + Math.sin(wheelAngle + vk.phase) * vk.amp;
            }
          }
          if (part.diagonalRods) {
            for (const dr of part.diagonalRods) {
              const stroke = Math.sin(wheelAngle + dr.phase) * dr.amp;
              dr.obj.position.y = dr.baseY + Math.sin(0.63) * stroke;
              dr.obj.position.z = dr.baseZ - Math.cos(0.63) * stroke;
            }
          }
        }
      },
      stackWorldPos: (out: THREE.Vector3) => {
        root.updateMatrixWorld(true);
        loco3D.stackAnchor.getWorldPosition(out);
      },
    };
  }

  private applyLiveryAndFinish(
    root: THREE.Group,
    liveryColor: string | undefined,
    polished: boolean,
    condition: number
  ): void {
    if (!liveryColor && !polished && condition >= 45) return;
    const liveryThree = liveryColor ? new THREE.Color(liveryColor) : null;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (!mat.isMeshStandardMaterial) return;
      // Preserve glowing firebox/headlamp, wood decks, bright rim/brass accents
      if (mat.emissive && mat.emissiveIntensity > 0.2) return;
      if (mat.map) return;

      const hsl = { h: 0, s: 0, l: 0 };
      mat.color.getHSL(hsl);
      const isDarkBodyOrTrim = hsl.l < 0.45 && hsl.s < 0.38;
      if (liveryThree && isDarkBodyOrTrim && mat.metalness < 0.72) {
        mat.color.lerp(liveryThree, 0.78);
      }

      if (polished) {
        mat.roughness = Math.max(0.14, mat.roughness * 0.62);
        mat.metalness = Math.min(0.92, mat.metalness + 0.18);
      } else if (condition < 45) {
        mat.roughness = Math.min(0.95, mat.roughness + 0.22);
        mat.metalness = Math.max(0.05, mat.metalness * 0.65);
        mat.color.lerp(new THREE.Color('#2a2420'), 0.22);
      }
    });
  }

  private buildTrainVisual(state: GameState, train: TrainState): TrainVisual {
    const lineColor = (train.lineId && state.lines[train.lineId]?.color) || '#69727a';
    const livery = train.liveryColor ?? '';
    const polished = Boolean(train.polished);
    const condBucket = (train.condition ?? 100) < 45 ? 0 : 1;
    const cars: CarVisual[] = [];

    // 1. Loco
    const loco3D = this.buildLoco3D(train);
    this.applyLiveryAndFinish(loco3D.group3D, train.liveryColor, polished, train.condition ?? 100);
    const loco2D = this.buildCar2D('loco', lineColor);
    const locoRoot = new THREE.Group();
    locoRoot.userData.trainId = train.id;
    locoRoot.add(loco3D.group3D, loco2D.group2D);
    this.group.add(locoRoot);
    cars.push({
      root: locoRoot,
      group3D: loco3D.group3D,
      group2D: loco2D.group2D,
      wheels: loco3D.wheels,
      rods: loco3D.rods,
      flywheels: loco3D.flywheels,
      gears: loco3D.gears,
      verticalYokes: loco3D.verticalYokes,
      diagonalRods: loco3D.diagonalRods,
      stallRing: loco2D.stallRing,
      stackAnchor: loco3D.stackAnchor,
    });

    // 2. Tender for road locomotives (4-4-0, 2-8-0, 4-6-2)
    if (LOCO_SPECS[train.locoType].hasTender) {
      const t3 = this.buildTender3D(train.locoType);
      this.applyLiveryAndFinish(t3.group3D, train.liveryColor, polished, train.condition ?? 100);
      const t2 = this.buildCar2D('tender', lineColor);
      const tRoot = new THREE.Group();
      tRoot.userData.trainId = train.id;
      tRoot.add(t3.group3D, t2.group2D);
      this.group.add(tRoot);
      cars.push({
        root: tRoot,
        group3D: t3.group3D,
        group2D: t2.group2D,
        wheels: t3.wheels,
        rods: [],
      });
    }

    // 3. Wagons
    for (const w of train.wagons) {
      const w3 = this.buildWagon3D(w);
      const w2 = this.buildCar2D('wagon', lineColor);
      const wRoot = new THREE.Group();
      wRoot.userData.trainId = train.id;
      wRoot.add(w3.group3D, w2.group2D);
      this.group.add(wRoot);
      cars.push({
        root: wRoot,
        group3D: w3.group3D,
        group2D: w2.group2D,
        wheels: w3.wheels,
        rods: [],
        cargoMesh: w3.cargoMesh,
      });
    }

    const sig = `${train.locoType}:${train.wagons.map((w) => w.type).join(',')}:${lineColor}:${livery}:${polished ? 1 : 0}:${condBucket}`;
    return { cars, signature: sig };
  }

  public pickTrainAt(raycaster: THREE.Raycaster): string | null {
    const hits = raycaster.intersectObjects(this.group.children, true);
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        if (typeof cur.userData?.trainId === 'string') {
          return cur.userData.trainId;
        }
        cur = cur.parent;
      }
    }
    return null;
  }

  public pickTrainNearScreen(
    clientX: number,
    clientY: number,
    camera: THREE.Camera,
    maxPx = 28
  ): string | null {
    const tmp = new THREE.Vector3();
    let bestTrainId: string | null = null;
    let bestDist = maxPx;
    for (const [trainId, vis] of this.visuals.entries()) {
      for (const car of vis.cars) {
        tmp.copy(car.root.position);
        tmp.y += 0.12;
        tmp.project(camera);
        if (tmp.z <= -1 || tmp.z >= 1) continue;
        const sx = (tmp.x * 0.5 + 0.5) * window.innerWidth;
        const sy = (-tmp.y * 0.5 + 0.5) * window.innerHeight;
        const d = Math.hypot(sx - clientX, sy - clientY);
        if (d < bestDist) {
          bestDist = d;
          bestTrainId = trainId;
        }
      }
    }
    return bestTrainId;
  }

  sync(
    state: GameState,
    morphT: number,
    timeSec: number,
    rolloutOverride?: { trainId: string; offsetAlongTrack: number; extraWheelAngle: number } | null
  ): LocoExhaustSource[] {
    const exhausts: LocoExhaustSource[] = [];
    const aliveIds = new Set(
      Object.values(state.trains)
        .filter((t) => !t.parkedInYard)
        .map((t) => t.id)
    );

    for (const [id, vis] of this.visuals.entries()) {
      if (!aliveIds.has(id)) {
        for (const c of vis.cars) this.group.remove(c.root);
        this.visuals.delete(id);
      }
    }

    const tempVec = new THREE.Vector3();

    for (const train of Object.values(state.trains)) {
      if (train.parkedInYard) continue;
      const lineColor = (train.lineId && state.lines[train.lineId]?.color) || '#69727a';
      const condBucket = (train.condition ?? 100) < 45 ? 0 : 1;
      const sig = `${train.locoType}:${train.wagons.map((w) => w.type).join(',')}:${lineColor}:${train.liveryColor ?? ''}:${train.polished ? 1 : 0}:${condBucket}`;
      let vis = this.visuals.get(train.id);

      if (!vis || vis.signature !== sig) {
        if (vis) {
          for (const c of vis.cars) this.group.remove(c.root);
        }
        vis = this.buildTrainVisual(state, train);
        this.visuals.set(train.id, vis);
      }

      const transforms = getTrainCarTransforms(state, train);
      const s3 = Math.max(0.001, 1 - morphT);
      const isStalled = train.status === 'stalled_coal' || train.status === 'stalled_water';
      const isRollout = rolloutOverride && rolloutOverride.trainId === train.id;
      const wheelAngle = train.wheelAngle + (isRollout ? rolloutOverride.extraWheelAngle : 0);

      transforms.forEach((tr, idx) => {
        const carVis = vis!.cars[idx];
        if (!carVis) return;

        let cx = tr.x;
        let cy = tr.y;
        let cz = tr.z;
        if (isRollout && rolloutOverride.offsetAlongTrack !== 0) {
          const fl = Math.hypot(tr.tx, tr.ty, tr.tz) || 1;
          cx += (tr.tx / fl) * rolloutOverride.offsetAlongTrack;
          cy += (tr.ty / fl) * rolloutOverride.offsetAlongTrack;
          cz += (tr.tz / fl) * rolloutOverride.offsetAlongTrack;
        }
        this.orientCar(carVis.root, cx, cy, cz, tr.tx, tr.ty, tr.tz);

        carVis.group3D.visible = morphT < 0.96;
        carVis.group3D.scale.set(1, s3, 1);
        carVis.group2D.visible = morphT > 0.25;

        // Animate wheels, crank rods, flywheels, gears & historical linkages
        for (const w of carVis.wheels) {
          w.rotation.x = wheelAngle;
        }
        for (const rod of carVis.rods) {
          rod.position.y = 0.04 + Math.sin(wheelAngle) * 0.013;
          rod.position.z = Math.cos(wheelAngle) * 0.013;
        }
        if (carVis.flywheels) {
          for (const fw of carVis.flywheels) {
            fw.rotation.x = wheelAngle * 1.4;
          }
        }
        if (carVis.gears) {
          for (const gr of carVis.gears) {
            gr.obj.rotation.x = wheelAngle * gr.dir;
          }
        }
        if (carVis.verticalYokes) {
          for (const vk of carVis.verticalYokes) {
            vk.obj.position.y = vk.baseY + Math.sin(wheelAngle + vk.phase) * vk.amp;
          }
        }
        if (carVis.diagonalRods) {
          for (const dr of carVis.diagonalRods) {
            const stroke = Math.sin(wheelAngle + dr.phase) * dr.amp;
            dr.obj.position.y = dr.baseY + Math.sin(0.63) * stroke;
            dr.obj.position.z = dr.baseZ - Math.cos(0.63) * stroke;
          }
        }

        // Dynamic cargo fill visualization
        if (carVis.cargoMesh && tr.kind === 'wagon' && tr.wagonIndex !== undefined) {
          const wagon = train.wagons[tr.wagonIndex];
          const fill = wagon ? wagon.amount / Math.max(1, wagon.capacity) : 0;
          carVis.cargoMesh.visible = fill > 0.04;
          if (wagon?.type === 'hopper') {
            const mat = carVis.cargoMesh.material as THREE.MeshStandardMaterial;
            mat.color.set(wagon.cargo === 'iron' ? '#a64930' : '#1b1e22');
            carVis.cargoMesh.scale.set(1, Math.max(0.25, fill), 1);
          } else if (wagon?.type === 'flatbed') {
            const mat = carVis.cargoMesh.material as THREE.MeshStandardMaterial;
            if (wagon.cargo === 'plates') {
              mat.color.set('#d2dde6');
              mat.metalness = 0.78;
            } else if (wagon.cargo === 'ingots') {
              mat.color.set('#9ab0c2');
              mat.metalness = 0.65;
            } else {
              mat.color.set('#6b4728');
              mat.metalness = 0.05;
            }
          } else if (wagon?.type === 'boxcar') {
            const mat = carVis.cargoMesh.material as THREE.MeshStandardMaterial;
            if (wagon.cargo === 'parts') {
              mat.color.set('#e0ad42');
            } else if (wagon.cargo === 'plates') {
              mat.color.set('#b9cade');
            } else {
              mat.color.set('#8aa0b5');
            }
          } else if (wagon?.type === 'tanker') {
            carVis.cargoMesh.scale.set(1, Math.max(0.2, fill), 1);
          } else if (wagon?.type === 'coach') {
            carVis.cargoMesh.scale.set(1, 1, Math.max(0.25, fill));
          } else if (wagon?.type === 'livestock') {
            carVis.cargoMesh.scale.set(1, 1, Math.max(0.25, fill));
          }
        }

        // Stall pulse ring in 2D view
        if (carVis.stallRing) {
          carVis.stallRing.visible = isStalled && Math.sin(timeSec * 6) > 0;
        }

        // Exhaust source from locomotive smokestack
        if (idx === 0 && carVis.stackAnchor && !isStalled) {
          carVis.root.updateMatrixWorld(true);
          carVis.stackAnchor.getWorldPosition(tempVec);
          exhausts.push({
            trainId: train.id,
            x: tempVec.x,
            y: tempVec.y,
            z: tempVec.z,
            speed: train.speed,
            effort: train.effort,
          });
        }
      });
    }

    return exhausts;
  }
}
