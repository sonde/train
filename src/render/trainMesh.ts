import * as THREE from 'three';
import { getTrainCarTransforms } from '../sim/trains';
import { GameState, TrainState, WagonState } from '../sim/types';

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
    const boilerColor = isHeavy ? '#24292e' : '#26593b';
    const boilerMat = new THREE.MeshStandardMaterial({ color: boilerColor, roughness: 0.45, metalness: 0.25 });
    const smokeboxMat = new THREE.MeshStandardMaterial({ color: '#1b1e22', roughness: 0.5, metalness: 0.4 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d4a644', metalness: 0.8, roughness: 0.25 });
    const chassisMat = new THREE.MeshStandardMaterial({ color: '#2b2522', roughness: 0.7 });
    const cabMat = new THREE.MeshStandardMaterial({ color: isHeavy ? '#332824' : '#2a4d36', roughness: 0.65 });

    const len = isHeavy ? 0.48 : 0.38;
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, len), chassisMat);
    chassis.position.set(0, 0.06, 0);
    chassis.castShadow = true;
    g.add(chassis);

    // Boiler
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, len * 0.64, 12), boilerMat);
    boiler.rotation.x = Math.PI / 2;
    boiler.position.set(0, 0.14, 0.05);
    boiler.castShadow = true;
    g.add(boiler);

    // Smokebox + chimney
    const smokebox = new THREE.Mesh(new THREE.CylinderGeometry(0.071, 0.071, 0.09, 12), smokeboxMat);
    smokebox.rotation.x = Math.PI / 2;
    smokebox.position.set(0, 0.14, len * 0.37);
    g.add(smokebox);

    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.019, 0.11, 8), smokeboxMat);
    stack.position.set(0, 0.23, len * 0.37);
    stack.castShadow = true;
    g.add(stack);

    const stackAnchor = new THREE.Object3D();
    stackAnchor.position.set(0, 0.3, len * 0.37);
    g.add(stackAnchor);

    // Brass steam dome
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), brassMat);
    dome.position.set(0, 0.21, 0.04);
    g.add(dome);

    // Cab
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.15, 0.12), cabMat);
    cab.position.set(0, 0.15, -len * 0.34);
    cab.castShadow = true;
    g.add(cab);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.022, 0.14), smokeboxMat);
    cabRoof.position.set(0, 0.235, -len * 0.34);
    g.add(cabRoof);

    // Tank Engine side water tanks vs Freight cowcatcher + headlamp
    if (!isHeavy) {
      for (const side of [-1, 1]) {
        const sideTank = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.17), boilerMat);
        sideTank.position.set(side * 0.068, 0.13, 0.02);
        g.add(sideTank);
      }
    } else {
      const cow = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.08, 4), smokeboxMat);
      cow.rotation.x = Math.PI / 2;
      cow.rotation.z = Math.PI / 4;
      cow.position.set(0, 0.06, len * 0.5 + 0.02);
      g.add(cow);

      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.032, 0.036, 0.032),
        new THREE.MeshStandardMaterial({ color: '#ffe58f', emissive: '#ffbe3d', emissiveIntensity: 0.9 })
      );
      lamp.position.set(0, 0.22, len * 0.43);
      g.add(lamp);
    }

    // Wheels & Side rods
    const wheelZ = isHeavy ? [-0.14, -0.04, 0.06, 0.16] : [-0.08, 0.08];
    for (const wz of wheelZ) {
      const { wheel } = this.createWheelSet(wz, 0.038);
      g.add(wheel);
      wheels.push(wheel);
    }
    for (const side of [-1, 1]) {
      const rod = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.014, isHeavy ? 0.32 : 0.18),
        new THREE.MeshStandardMaterial({ color: '#d0d7de', metalness: 0.8, roughness: 0.25 })
      );
      rod.position.set(side * 0.088, 0.038, 0.01);
      g.add(rod);
      rods.push(rod);
    }

    return { group3D: g, wheels, rods, stackAnchor };
  }

  private buildTender3D(): { group3D: THREE.Group; wheels: THREE.Object3D[] } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#24292e', roughness: 0.55 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.28), bodyMat);
    body.position.set(0, 0.1, 0);
    body.castShadow = true;
    g.add(body);

    const coal = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.045, 0.18),
      new THREE.MeshStandardMaterial({ color: '#1a1c1f', roughness: 0.9 })
    );
    coal.position.set(0, 0.17, 0.02);
    g.add(coal);

    for (const wz of [-0.08, 0.08]) {
      const { wheel } = this.createWheelSet(wz, 0.032);
      g.add(wheel);
      wheels.push(wheel);
    }
    return { group3D: g, wheels };
  }

  private buildWagon3D(wagon: WagonState): { group3D: THREE.Group; wheels: THREE.Object3D[]; cargoMesh: THREE.Mesh } {
    const g = new THREE.Group();
    const wheels: THREE.Object3D[] = [];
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
      const wallMat = new THREE.MeshStandardMaterial({ color: '#5c4134', roughness: 0.75 });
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
    } else if (wagon.type === 'flatbed') {
      const woodMat = new THREE.MeshStandardMaterial({ color: '#8f6239', roughness: 0.85 });
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.32), woodMat);
      deck.position.set(0, 0.075, 0);
      g.add(deck);

      cargoMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 0.28, 6),
        new THREE.MeshStandardMaterial({ color: '#6b4728', roughness: 0.88 })
      );
      cargoMesh.rotation.x = Math.PI / 2;
      cargoMesh.position.set(0, 0.125, 0);
      g.add(cargoMesh);
    } else {
      // Water tanker
      const tankMat = new THREE.MeshStandardMaterial({ color: '#8f9aa3', metalness: 0.45, roughness: 0.4 });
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

    // 2. Tender (2-8-0 only)
    if (train.locoType === 'freight_280') {
      const t3 = this.buildTender3D();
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
            if (wagon.cargo === 'ingots') {
              mat.color.set('#c0ccd6');
              mat.metalness = 0.65;
            } else {
              mat.color.set('#6b4728');
              mat.metalness = 0.05;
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
