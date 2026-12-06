import * as THREE from 'three';

export interface ViewportInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public target = new THREE.Vector3(0, 0.45, 0);
  public desiredTarget = new THREE.Vector3(0, 0.45, 0);

  public zoomT = 0.24; // 0 = ultra-close Railfan view, 1 = zoomed-out 2D topo atlas
  public desiredZoomT = 0.24;

  public yaw = -Math.PI * 0.22;
  public desiredYaw = -Math.PI * 0.22;

  public followTrainId: string | null = null;
  public cityViewHexKey: string | null = null;
  private cityBlend = 0;

  private showcaseActive = false;
  private showcaseBlend = 0;

  private keys = new Set<string>();
  private isPanning = false;
  private leftCandidate = false;
  private leftDownX = 0;
  private leftDownY = 0;
  public didLeftPanDrag = false;
  private isRotating = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.06, 220);
    this.applyImmediate();
  }

  get morphT(): number {
    return smoothstep(0.42, 0.78, this.zoomT);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setZoomT(value: number): void {
    this.cityViewHexKey = null;
    this.showcaseActive = false;
    this.desiredZoomT = Math.max(0, Math.min(1, value));
  }

  isInCityView(): boolean {
    return Boolean(this.cityViewHexKey);
  }

  isShowcaseActive(): boolean {
    return this.showcaseActive;
  }

  startShowcase(x: number, y: number, z: number, yaw: number): void {
    this.followTrainId = null;
    this.cityViewHexKey = null;
    this.showcaseActive = true;
    this.desiredYaw = yaw;
    this.desiredTarget.set(x, y, z);
  }

  updateShowcaseTarget(x: number, y: number, z: number, yaw?: number): void {
    if (!this.showcaseActive) return;
    this.desiredTarget.set(x, y, z);
    if (yaw !== undefined) {
      this.desiredYaw = yaw;
    }
  }

  endShowcase(nextZoomT = 0.22): void {
    if (!this.showcaseActive) return;
    this.showcaseActive = false;
    this.desiredZoomT = nextZoomT;
    this.zoomT = nextZoomT;
  }

  followTrainCloseUp(trainId: string): void {
    this.showcaseActive = false;
    this.cityViewHexKey = null;
    this.followTrainId = trainId;
    this.desiredZoomT = 0.02;
  }

  private computeSafeTargetOffset(
    targetDist: number,
    targetPitchDeg: number,
    targetFov: number,
    insets?: ViewportInsets
  ): { dx: number; dz: number } {
    if (!insets || typeof window === 'undefined') return { dx: 0, dz: 0 };
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const ndcX = (insets.left - insets.right) / vw;
    const ndcY = (insets.bottom - insets.top) / vh;
    const halfH = targetDist * Math.tan(THREE.MathUtils.degToRad(targetFov) * 0.5);
    const halfW = halfH * this.camera.aspect;
    const sinPitch = Math.max(0.4, Math.sin(THREE.MathUtils.degToRad(targetPitchDeg)));
    const shiftRight = THREE.MathUtils.clamp(-ndcX * halfW, -3.5, 3.5);
    const shiftForward = THREE.MathUtils.clamp(-ndcY * (halfH / sinPitch), -3.5, 3.5);
    return {
      dx: Math.cos(this.desiredYaw) * shiftRight - Math.sin(this.desiredYaw) * shiftForward,
      dz: -Math.sin(this.desiredYaw) * shiftRight - Math.cos(this.desiredYaw) * shiftForward,
    };
  }

  enterCityView(hexKey: string, x: number, y: number, z: number, insets?: ViewportInsets): void {
    this.followTrainId = null;
    this.cityViewHexKey = hexKey;
    this.desiredZoomT = 0.11;
    const off = this.computeSafeTargetOffset(2.9, 24, 44, insets);
    this.desiredTarget.set(x + off.dx, y + 0.08, z + off.dz);
  }

  exitCityView(): void {
    if (!this.cityViewHexKey) return;
    this.cityViewHexKey = null;
    if (this.desiredZoomT < 0.18) {
      this.desiredZoomT = 0.20;
    }
  }

  private computeCameraPose(zoomT: number): { dist: number; pitchDeg: number; fov: number } {
    if (zoomT < 0.14) {
      const u = zoomT / 0.14;
      return {
        dist: THREE.MathUtils.lerp(1.12, 3.4, u),
        pitchDeg: THREE.MathUtils.lerp(15, 27, u),
        fov: THREE.MathUtils.lerp(38, 45, u),
      };
    }
    const v = (zoomT - 0.14) / 0.86;
    return {
      dist: THREE.MathUtils.lerp(3.4, 44, Math.pow(v, 1.35)),
      pitchDeg: THREE.MathUtils.lerp(27, 86, smoothstep(0.05, 0.92, v)),
      fov: THREE.MathUtils.lerp(45, 24, smoothstep(0.14, 0.95, v)),
    };
  }

  focusOn(x: number, y: number, z: number, closeZoom = false, insets?: ViewportInsets): void {
    this.followTrainId = null;
    this.cityViewHexKey = null;
    this.showcaseActive = false;
    let nextZoomT = this.desiredZoomT;
    if (closeZoom) {
      if (nextZoomT < 0.25 || nextZoomT > 0.36) {
        nextZoomT = 0.29;
      }
      this.desiredZoomT = nextZoomT;
    }
    const { dist, pitchDeg, fov } = this.computeCameraPose(nextZoomT);
    const off = this.computeSafeTargetOffset(dist, pitchDeg, fov, insets);
    this.desiredTarget.set(x + off.dx, y, z + off.dz);
  }

  frameWorldPoints(
    points: Array<{ x: number; y: number; z: number }>,
    insets?: ViewportInsets,
    minZoomT = 0.32,
    maxZoomT = 0.56
  ): void {
    if (points.length === 0) return;
    this.followTrainId = null;
    this.cityViewHexKey = null;
    this.showcaseActive = false;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let sumY = 0;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      sumY += p.y;
    }
    const midX = (minX + maxX) * 0.5;
    const midZ = (minZ + maxZ) * 0.5;
    const avgY = sumY / points.length;
    const span = Math.max(maxX - minX, maxZ - minZ);
    const computedZoom = THREE.MathUtils.clamp(0.28 + span * 0.026, minZoomT, maxZoomT);
    const nextZoomT = Math.max(this.desiredZoomT, computedZoom);
    this.desiredZoomT = nextZoomT;

    const { dist, pitchDeg, fov } = this.computeCameraPose(nextZoomT);
    const off = this.computeSafeTargetOffset(dist, pitchDeg, fov, insets);
    this.desiredTarget.set(midX + off.dx, avgY, midZ + off.dz);
  }

  attachEvents(dom: HTMLElement, options?: { canLeftDragPan?: (e: PointerEvent) => boolean }): () => void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      this.keys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 0.85) {
        // Horizontal two-finger trackpad swipe -> pan left/right/forward/back
        const panScale = 0.012 + this.zoomT * 0.045;
        const forwardX = -Math.sin(this.yaw);
        const forwardZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        this.followTrainId = null;
        this.cityViewHexKey = null;
        this.showcaseActive = false;
        this.desiredTarget.x += (rightX * e.deltaX - forwardX * e.deltaY) * panScale;
        this.desiredTarget.z += (rightZ * e.deltaX - forwardZ * e.deltaY) * panScale;
      } else {
        if (this.cityViewHexKey && e.deltaY > 12) {
          this.cityViewHexKey = null;
          this.desiredZoomT = 0.24;
        }
        this.showcaseActive = false;
        const mult = e.ctrlKey ? 0.004 : 0.00085;
        this.desiredZoomT = Math.max(0, Math.min(1, this.desiredZoomT + e.deltaY * mult));
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 2) {
        this.isPanning = true;
        this.followTrainId = null;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      } else if (e.button === 1) {
        this.isRotating = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      } else if (e.button === 0) {
        this.didLeftPanDrag = false;
        if (options?.canLeftDragPan?.(e)) {
          this.leftCandidate = true;
          this.leftDownX = e.clientX;
          this.leftDownY = e.clientY;
          this.lastPointerX = e.clientX;
          this.lastPointerY = e.clientY;
        }
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.leftCandidate && !this.isPanning) {
        if (Math.hypot(e.clientX - this.leftDownX, e.clientY - this.leftDownY) >= 6) {
          this.isPanning = true;
          this.didLeftPanDrag = true;
          this.followTrainId = null;
          this.cityViewHexKey = null;
          this.showcaseActive = false;
        }
      }

      if (this.isPanning) {
        this.cityViewHexKey = null;
        this.showcaseActive = false;
        const panScale = 0.015 + this.zoomT * 0.055;
        const forwardX = -Math.sin(this.yaw);
        const forwardZ = -Math.cos(this.yaw);
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        this.desiredTarget.x -= (rightX * dx - forwardX * dy) * panScale;
        this.desiredTarget.z -= (rightZ * dx - forwardZ * dy) * panScale;
      } else if (this.isRotating) {
        this.desiredYaw -= dx * 0.006;
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 2) this.isPanning = false;
      if (e.button === 0) {
        this.leftCandidate = false;
        this.isPanning = false;
      }
      if (e.button === 1) this.isRotating = false;
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('contextmenu', onContextMenu);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('contextmenu', onContextMenu);
    };
  }

  update(dt: number): void {
    const panSpeed = (7 + this.zoomT * 24) * dt;
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let moved = false;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      this.desiredTarget.x += forwardX * panSpeed;
      this.desiredTarget.z += forwardZ * panSpeed;
      moved = true;
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      this.desiredTarget.x -= forwardX * panSpeed;
      this.desiredTarget.z -= forwardZ * panSpeed;
      moved = true;
    }
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) {
      this.desiredTarget.x -= rightX * panSpeed;
      this.desiredTarget.z -= rightZ * panSpeed;
      moved = true;
    }
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) {
      this.desiredTarget.x += rightX * panSpeed;
      this.desiredTarget.z += rightZ * panSpeed;
      moved = true;
    }
    if (moved) {
      this.followTrainId = null;
      this.cityViewHexKey = null;
      this.showcaseActive = false;
    }

    if (this.keys.has('KeyQ')) {
      this.desiredYaw += 1.6 * dt;
    }
    if (this.keys.has('KeyE')) {
      this.desiredYaw -= 1.6 * dt;
    }

    // Clamp pan within map bounds
    const maxBound = 32;
    this.desiredTarget.x = Math.max(-maxBound, Math.min(maxBound, this.desiredTarget.x));
    this.desiredTarget.z = Math.max(-maxBound, Math.min(maxBound, this.desiredTarget.z));

    const damp = 1 - Math.exp(-10 * dt);
    this.target.lerp(this.desiredTarget, damp);
    this.zoomT += (this.desiredZoomT - this.zoomT) * damp;
    this.yaw += (this.desiredYaw - this.yaw) * damp;
    const cityTarget = this.cityViewHexKey ? 1 : 0;
    this.cityBlend += (cityTarget - this.cityBlend) * damp;
    const showcaseTarget = this.showcaseActive ? 1 : 0;
    this.showcaseBlend += (showcaseTarget - this.showcaseBlend) * damp;

    this.applyImmediate();
  }

  private applyImmediate(): void {
    const pose = this.computeCameraPose(this.zoomT);
    let dist = THREE.MathUtils.lerp(pose.dist, 4.3, this.cityBlend);
    let pitchDeg = THREE.MathUtils.lerp(pose.pitchDeg, 27, this.cityBlend);
    let fov = THREE.MathUtils.lerp(pose.fov, 45, this.cityBlend);

    if (this.showcaseBlend > 0.001) {
      dist = THREE.MathUtils.lerp(dist, 2.25, this.showcaseBlend);
      pitchDeg = THREE.MathUtils.lerp(pitchDeg, 20, this.showcaseBlend);
      fov = THREE.MathUtils.lerp(fov, 41, this.showcaseBlend);
    }
    const pitch = THREE.MathUtils.degToRad(pitchDeg);

    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    const horiz = Math.cos(pitch) * dist;
    const vert = Math.sin(pitch) * dist;

    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * horiz,
      this.target.y + vert,
      this.target.z + Math.cos(this.yaw) * horiz
    );
    this.camera.lookAt(this.target);
  }
}
