import * as THREE from 'three';
import { CameraController } from './camera';

const SKY_3D = new THREE.Color('#d7e2da');
const SKY_2D = new THREE.Color('#ece2ca');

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
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.scene.background = this.bgColor;
    this.fog = new THREE.Fog('#cfe0d7', 26, 78);
    this.scene.fog = this.fog;

    this.cameraCtrl = new CameraController(window.innerWidth / window.innerHeight);

    this.hemiLight = new THREE.HemisphereLight('#fffaf0', '#8f9478', 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff4dc', 1.75);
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

    const fillLight = new THREE.DirectionalLight('#dde9f8', 0.48);
    fillLight.position.set(-16, 15, -12);
    this.scene.add(fillLight);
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
    this.sunLight.intensity = THREE.MathUtils.lerp(1.75, 0.85, m);
    this.hemiLight.intensity = THREE.MathUtils.lerp(1.15, 1.45, m);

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
