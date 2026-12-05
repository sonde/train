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

  private orientCar(obj: THREE.Object3D, x: number, y: number, z: number, tx: number, ty: number, tz: number): void {
    obj.position.set(x, y + 0.025, z);
    const forward = new THREE.Vector3(tx, ty, tz).normalize();
    const target = new THREE.Vector3(x, y + 0.025, z).add(forward);
    obj.lookAt(target);
  }

  private createWheelSet(zPos: number, radius: number): { wheel: THREE.Group } {
    const wg = new THREE.Group();
    wg.position.set(0, radius, zPos);
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#a8332b', roughness: 0.5, metalness: 0.25 });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#cfd6dc', metalness: 0.7, roughness: 0.3 });

    for (const side of [-1, 1]) {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.024, 12), wheelMat);
      disc.rotation.z = Math.PI / 2;
      disc.position.x = side * 0.072;
      wg.add(disc);

      const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.008, 6, 12), rimMat);
      rim.rotation.y = Math.PI / 2;
      rim.position.x = side * 0.074;
      wg.add(rim);
    }
    return { wheel: wg };
  }

  private buildLoco3D(train: TrainState): {
    group3D: THREE.Group;
    wheels: THREE.Object3D[];
    rods: THREE.Object3D[];
    stackAnchor: THREE.Object3D;
  } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const rods: THREE.Object3D[] = [];

    const isHeavy = train.locoType === 'freight_280';
    const isAmerican = train.locoType === 'american_440';
    const isPacific = train.locoType === 'pacific_462';

    const boilerColor = isPacific
      ? '#1b385c'
      : isAmerican
        ? '#782525'
        : isHeavy
          ? '#22272c'
          : '#215438';
    const cabColor = isPacific
      ? '#213f66'
      : isAmerican
        ? '#6b2222'
        : isHeavy
          ? '#302723'
          : '#264b35';

    const boilerMat = new THREE.MeshStandardMaterial({ color: boilerColor, roughness: 0.42, metalness: 0.28 });
    const smokeboxMat = new THREE.MeshStandardMaterial({ color: '#1b1e22', roughness: 0.48, metalness: 0.42 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d8a942', metalness: 0.82, roughness: 0.24 });
    const chassisMat = new THREE.MeshStandardMaterial({ color: '#2b2522', roughness: 0.72 });
    const bufferBeamMat = new THREE.MeshStandardMaterial({ color: '#8f2c24', roughness: 0.65 });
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

    // Painted Victorian buffer beam + front buffers
    const bufferBeam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, 0.022), bufferBeamMat);
    bufferBeam.position.set(0, 0.062, len * 0.5 + 0.008);
    g.add(bufferBeam);
    for (const bx of [-0.058, 0.058]) {
      const buf = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.025, 8), brassMat);
      buf.rotation.x = Math.PI / 2;
      buf.position.set(bx, 0.062, len * 0.5 + 0.022);
      g.add(buf);
    }

    // Boiler
    const boilerR = isHeavy || isPacific ? 0.072 : 0.066;
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(boilerR, boilerR, len * 0.64, 14), boilerMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.14, 0.05);
    boiler.castShadow = true;
    g.add(boiler);

    // Gleaming brass boiler bands
    for (const bz of [-0.04, 0.04, 0.11]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(boilerR + 0.002, 0.005, 6, 16), brassMat);
      band.position.set(0, 0.14, bz);
      g.add(band);
    }

    // Smokebox + chimney (tall flared diamond stack on 1870s 4-4-0!)
    const smokebox = new THREE.Mesh(new THREE.CylinderGeometry(boilerR + 0.003, boilerR + 0.003, 0.095, 14), smokeboxMat);
    smokebox.rotation.x = Math.PI / 2;
    smokebox.position.set(0, 0.14, len * 0.37);
    g.add(smokebox);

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

    // Front brass headlamp on all 1800s engines
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.036, 0.032), fireboxMat);
    lamp.position.set(0, 0.22, len * 0.43);
    g.add(lamp);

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
      const { wheel } = this.createWheelSet(wz, isPacific || isAmerican ? 0.04 : 0.038);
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
    const tint = locoType === 'pacific_462' ? '#1b385c' : locoType === 'american_440' ? '#782525' : '#24292e';
    const bodyMat = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.52 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d8a942', metalness: 0.8, roughness: 0.25 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.125, 0.29), bodyMat);
    body.position.set(0, 0.1, 0);
    body.castShadow = true;
    g.add(body);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.016, 0.295), brassMat);
    trim.position.set(0, 0.162, 0);
    g.add(trim);

    const coal = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.045, 0.18),
      new THREE.MeshStandardMaterial({ color: '#1a1c1f', roughness: 0.9 })
    );
    coal.position.set(0, 0.172, 0.02);
    g.add(coal);

    for (const wz of [-0.085, 0.085]) {
      const { wheel } = this.createWheelSet(wz, 0.032);
      g.add(wheel);
      wheels.push(wheel);
    }
    return { group3D: g, wheels };
  }

  private buildWagon3D(wagon: WagonState): { group3D: THREE.Group; wheels: THREE.Object3D[]; cargoMesh: THREE.Mesh } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const woodTex = getWoodPlankTexture();
    const frameMat = new THREE.MeshStandardMaterial({ color: '#3b332d', roughness: 0.8 });
    const bed = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.34), frameMat);
    bed.position.set(0, 0.055, 0);
    bed.castShadow = true;
    g.add(bed);

    for (const wz of [-0.1, 0.1]) {
      const { wheel } = this.createWheelSet(wz, 0.03);
      g.add(wheel);
      wheels.push(wheel);
    }

    let cargoMesh: THREE.Mesh;
    if (wagon.type === 'hopper') {
      const wallMat = new THREE.MeshStandardMaterial({ color: '#6b4736', map: woodTex, roughness: 0.78 });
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
      const boxMat = new THREE.MeshStandardMaterial({ color: '#8f3f2d', map: woodTex, roughness: 0.82 });
      const roofMat = new THREE.MeshStandardMaterial({ color: '#3a4046', roughness: 0.7 });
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
      const woodMat = new THREE.MeshStandardMaterial({ color: '#9c6c41', map: woodTex, roughness: 0.85 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.32), woodMat);
      deck.position.set(0, 0.075, 0);
      g.add(deck);

      cargoMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.135, 0.075, 0.26),
        new THREE.MeshStandardMaterial({ color: '#6b4728', roughness: 0.85 })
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

  private buildTrainVisual(state: GameState, train: TrainState): TrainVisual {
    const lineColor = (train.lineId && state.lines[train.lineId]?.color) || '#69727a';
    const cars: CarVisual[] = [];

    // 1. Loco
    const loco3D = this.buildLoco3D(train);
    const loco2D = this.buildCar2D('loco', lineColor);
    const locoRoot = new THREE.Group();
    locoRoot.add(loco3D.group3D, loco2D.group2D);
    this.group.add(locoRoot);
    cars.push({
      root: locoRoot,
      group3D: loco3D.group3D,
      group2D: loco2D.group2D,
      wheels: loco3D.wheels,
      rods: loco3D.rods,
      stallRing: loco2D.stallRing,
      stackAnchor: loco3D.stackAnchor,
    });

    // 2. Tender for road locomotives (4-4-0, 2-8-0, 4-6-2)
    if (LOCO_SPECS[train.locoType].hasTender) {
      const t3 = this.buildTender3D(train.locoType);
      const t2 = this.buildCar2D('tender', lineColor);
      const tRoot = new THREE.Group();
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

    const sig = `${train.locoType}:${train.wagons.map((w) => w.type).join(',')}:${lineColor}`;
    return { cars, signature: sig };
  }

  sync(state: GameState, morphT: number, timeSec: number): LocoExhaustSource[] {
    const exhausts: LocoExhaustSource[] = [];
    const aliveIds = new Set(Object.keys(state.trains));

    for (const [id, vis] of this.visuals.entries()) {
      if (!aliveIds.has(id)) {
        for (const c of vis.cars) this.group.remove(c.root);
        this.visuals.delete(id);
      }
    }

    const tempVec = new THREE.Vector3();

    for (const train of Object.values(state.trains)) {
      const lineColor = (train.lineId && state.lines[train.lineId]?.color) || '#69727a';
      const sig = `${train.locoType}:${train.wagons.map((w) => w.type).join(',')}:${lineColor}`;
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

      transforms.forEach((tr, idx) => {
        const carVis = vis!.cars[idx];
        if (!carVis) return;

        this.orientCar(carVis.root, tr.x, tr.y, tr.z, tr.tx, tr.ty, tr.tz);

        carVis.group3D.visible = morphT < 0.96;
        carVis.group3D.scale.set(1, s3, 1);
        carVis.group2D.visible = morphT > 0.25;

        // Animate wheels & crank rods
        for (const w of carVis.wheels) {
          w.rotation.x = train.wheelAngle;
        }
        for (const rod of carVis.rods) {
          rod.position.y = 0.038 + Math.sin(train.wheelAngle) * 0.014;
          rod.position.z = 0.01 + Math.cos(train.wheelAngle) * 0.014;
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
