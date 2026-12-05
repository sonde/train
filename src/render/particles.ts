import * as THREE from 'three';
import { LocoExhaustSource } from './trainMesh';

interface Puff {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  baseScale: number;
}

const MAX_PUFFS = 220;

export class SteamParticleSystem {
  public readonly mesh: THREE.InstancedMesh;
  private puffs: Puff[] = [];
  private emitTimers = new Map<string, number>();
  private dummy = new THREE.Object3D();
  private cursor = 0;

  constructor() {
    const geo = new THREE.IcosahedronGeometry(0.055, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: '#f2f4f5',
      roughness: 1,
      transparent: true,
      opacity: 0.72,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PUFFS);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < MAX_PUFFS; i++) {
      this.puffs.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        baseScale: 1,
      });
      this.dummy.position.set(0, -50, 0);
      this.dummy.scale.set(0.001, 0.001, 0.001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private spawnPuff(src: LocoExhaustSource): void {
    const p = this.puffs[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PUFFS;
    p.active = true;
    p.x = src.x + (Math.random() - 0.5) * 0.02;
    p.y = src.y;
    p.z = src.z + (Math.random() - 0.5) * 0.02;
    p.vx = (Math.random() - 0.5) * 0.14;
    p.vy = 0.42 + src.effort * 0.35 + Math.random() * 0.15;
    p.vz = (Math.random() - 0.5) * 0.14;
    p.age = 0;
    p.life = 1.1 + src.effort * 0.5;
    p.baseScale = 0.7 + src.effort * 0.65;
  }

  update(dt: number, morphT: number, sources: LocoExhaustSource[], speedMult: number): void {
    const mat = this.mesh.material as THREE.MeshStandardMaterial;
    mat.opacity = Math.max(0, 0.74 * (1 - morphT));
    this.mesh.visible = morphT < 0.9;

    const simDt = dt * Math.max(0.25, speedMult);

    for (const src of sources) {
      const rate = src.speed > 0.1 ? 3.2 + src.speed * 4.5 * src.effort : 1.1;
      const interval = 1 / rate;
      const t = (this.emitTimers.get(src.trainId) ?? 0) + (speedMult > 0 ? simDt : 0);
      if (t >= interval) {
        this.emitTimers.set(src.trainId, 0);
        if (morphT < 0.88) this.spawnPuff(src);
      } else {
        this.emitTimers.set(src.trainId, t);
      }
    }

    for (let i = 0; i < MAX_PUFFS; i++) {
      const p = this.puffs[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.position.set(0, -50, 0);
        this.dummy.scale.set(0.001, 0.001, 0.001);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const progress = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt * (1 - progress * 0.4);
      p.z += p.vz * dt;

      const s = p.baseScale * (0.7 + progress * 1.9) * (1 - Math.pow(progress, 3));
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(Math.max(0.001, s));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
