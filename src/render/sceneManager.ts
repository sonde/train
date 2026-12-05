import * as THREE from 'three';
import { CameraController } from './camera';

const SKY_3D = new THREE.Color('#cfe0d7');
const SKY_2D = new THREE.Color('#e8dfc8');

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly cameraCtrl: CameraController;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  private readonly bgColor = new THREE.Color('#cfe0d7');
  private readonly fog: THREE.Fog;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.background = this.bgColor;
    this.fog = new THREE.Fog('#cfe0d7', 26, 78);
    this.scene.fog = this.fog;

    this.cameraCtrl = new CameraController(window.innerWidth / window.innerHeight);

    this.hemiLight = new THREE.HemisphereLight('#f8f4e8', '#687860', 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff5de', 1.45);
    this.sunLight.position.set(18, 28, 14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 80;
    const d = 28;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.cameraCtrl.setAspect(w / h);
  }

  updateEnvironment(): void {
    const m = this.cameraCtrl.morphT;
    this.bgColor.copy(SKY_3D).lerp(SKY_2D, m);
    this.fog.color.copy(this.bgColor);
    this.fog.near = THREE.MathUtils.lerp(24, 95, m);
    this.fog.far = THREE.MathUtils.lerp(72, 175, m);

    // Soften shadows in 2D topographic mode so flat map colors stay crisp
    this.sunLight.intensity = THREE.MathUtils.lerp(1.45, 0.72, m);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.85, 1.38, m);

    // Keep shadow frustum centered near camera target
    this.sunLight.position.set(
      this.cameraCtrl.target.x + 18,
      28,
      this.cameraCtrl.target.z + 14
    );
    this.sunLight.target.position.copy(this.cameraCtrl.target);
  }

  render(): void {
    this.renderer.render(this.scene, this.cameraCtrl.camera);
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
