import * as THREE from 'three';
import type { PlayerStat } from '../data/players';
import { AmbientSoundEngine } from './audio';
import {
  ATLAS_COLS,
  ATLAS_ROWS,
  buildDotShadowTexture,
  buildJettyTexture,
  buildKoiTextures,
  buildLilyTextures,
  createPlayerTextureManager,
  type PlayerTextureManager,
} from './textures';

const POND_RADIUS = 6.4;
const POND_BED_IMG = '/src/assets/images/pond_bed_oasis_1798297784300.jpg';
const WALL_PER_TURN = 17;
const WALL_RISE_PER_TURN = 1.2;
const WALL_COUNT = 544; // 32 full turns — densely packed spiral wall

const HOME_WIDE: Array<[number, number]> = [
  [1.7, -0.1],
  [-1.9, -4.3],
  [0.95, -3.5],
  [3.5, -2.75],
  [4.2, 0.35],
  [3.4, 3.25],
  [0.75, 3.0],
  [-1.9, 3.75],
  [-4.1, -3.1],
];

const HOME_PORTRAIT: Array<[number, number]> = [
  [0.9, 0.4],
  [-1.7, -4.7],
  [0.9, -4.2],
  [2.3, -2.3],
  [-0.9, -2.5],
  [2.2, 2.4],
  [-0.9, 2.5],
  [1.2, 4.5],
  [-1.7, 4.5],
];

export interface SceneCallbacks {
  onLoadProgress: (loaded: number, total: number) => void;
  onReady: () => void;
  onScrollState: (progress: number, isDown: boolean, isPond: boolean) => void;
  onTipChange: (tip: string) => void;
  onFocusChange: (player: PlayerStat | null, shown: boolean, isKept: boolean) => void;
  onStillnessChange: (seconds: number, longest: number) => void;
  onKeptChange: (keptIds: string[]) => void;
  onPortraitReady: (id: string, url: string) => void;
  onForceTimeOfDay?: (value: number) => void;
}

interface FloatingCard {
  index: number;
  player: PlayerStat;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  shadow: THREE.Mesh;
  home: THREE.Vector2;
  pos: THREE.Vector2;
  vel: THREE.Vector2;
  rotY: number;
  targetLift: number;
  lift: number;
  hover: number;
  kept: boolean;
}

interface FallingPrint {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  swayPhase: number;
  landed: boolean;
  age: number;
  splashed: boolean;
}

interface KoiEntity {
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  material: THREE.ShaderMaterial;
  pos: THREE.Vector2;
  vel: THREE.Vector2;
  angle: number;
  speed: number;
  targetSpeed: number;
  wobblePhase: number;
  length: number;
  baseGeo: THREE.PlaneGeometry;
}

interface LilyEntity {
  pad: THREE.Mesh;
  flower: THREE.Mesh | null;
  shadow: THREE.Mesh;
  home: THREE.Vector2;
  pos: THREE.Vector2;
  vel: THREE.Vector2;
  radius: number;
  phase: number;
}

interface Pellet {
  mesh: THREE.Mesh;
  pos: THREE.Vector2;
  age: number;
  alive: boolean;
}

function smoothstep(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function sampleLightColor(t: number, out: THREE.Color): THREE.Color {
  const stops: Array<[number, number, number, number]> = [
    [0.0, 1.06, 0.97, 0.82],
    [0.35, 1.08, 1.08, 1.02],
    [0.66, 1.06, 0.62, 0.42],
    [0.85, 0.22, 0.3, 0.48],
    [1.0, 0.16, 0.24, 0.42],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const f = (t - a[0]) / (b[0] - a[0]);
      out.setRGB(
        THREE.MathUtils.lerp(a[1], b[1], f),
        THREE.MathUtils.lerp(a[2], b[2], f),
        THREE.MathUtils.lerp(a[3], b[3], f),
      );
      return out;
    }
  }
  out.setRGB(0.16, 0.24, 0.42);
  return out;
}

const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _quatA = new THREE.Quaternion();
const _quatB = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _dummy = new THREE.Object3D();

export class StillwaterScene {
  private container: HTMLElement;
  private callbacks: SceneCallbacks;
  private players: PlayerStat[];
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private underScene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orthoCam: THREE.OrthographicCamera;
  private isSoftwareGl: boolean;
  private reducedMotion: boolean;
  private sound = new AmbientSoundEngine();
  private texManager: PlayerTextureManager;

  // Render targets for water simulation and underwater refraction
  private simSize = 256;
  private simTargetA: THREE.WebGLRenderTarget;
  private simTargetB: THREE.WebGLRenderTarget;
  private simScene: THREE.Scene;
  private simCam: THREE.OrthographicCamera;
  private simMaterial: THREE.ShaderMaterial;
  private simQuad: THREE.Mesh;
  private underTarget: THREE.WebGLRenderTarget;
  private dropsQueue: THREE.Vector4[] = [];

  // Shared lighting uniforms
  private sharedUniforms = {
    uTime: { value: 0 },
    uLightColor: { value: new THREE.Color(1.06, 0.97, 0.82) },
    uNight: { value: 0 },
    uDusk: { value: 0 },
    uDim: { value: 1 },
    uClarity: { value: 0 },
    uRain: { value: 0 },
  };

  // Scene objects
  private wallMesh!: THREE.InstancedMesh;
  private wallMaterial!: THREE.ShaderMaterial;
  private wallCells: number[] = [];
  private wallBaseMatrices: THREE.Matrix4[] = [];
  private wallHoverAttr!: THREE.InstancedBufferAttribute;
  private wallHiddenAttr!: THREE.InstancedBufferAttribute;
  private wallHoverValues!: Float32Array;
  private wallHiddenValues!: Float32Array;
  private fallingPrints: FallingPrint[] = [];

  private waterMesh!: THREE.Mesh;
  private waterMaterial!: THREE.ShaderMaterial;
  private floatingCards: FloatingCard[] = [];
  private spotlightMesh!: THREE.Mesh;
  private spotlightMaterial!: THREE.ShaderMaterial;
  private spotlightActive = false;
  private spotlightPlayer: PlayerStat | null = null;
  private spotlightProgress = 0; // 0..1
  private spotlightTarget = 0; // 0 or 1
  private spotlightFromPos = new THREE.Vector3();
  private spotlightFromQuat = new THREE.Quaternion();
  private spotlightFromScale = 1;
  private spotlightShownFired = false;
  private spotlightIsFromBasket = false;
  private spotlightCardIndex = -1;
  private spotlightWetUv = new THREE.Vector2(0.5, 0.5);
  private spotlightWetStrength = 0;

  private koiList: KoiEntity[] = [];
  private lilyList: LilyEntity[] = [];
  private pellets: Pellet[] = [];
  private pelletGeo = new THREE.CircleGeometry(0.065, 10);
  private pelletMat = new THREE.MeshBasicMaterial({ color: 0xc9a978 });
  private fireflies!: THREE.Points;
  private fireflyMat!: THREE.ShaderMaterial;

  // Jetty, fishing rod, line & float
  private rodMesh!: THREE.Mesh;
  private lineMesh!: THREE.Line;
  private floatGroup!: THREE.Group;
  private floatPos = new THREE.Vector3(1.2, 0.04, 0.8);
  private floatTarget = new THREE.Vector3(1.2, 0.04, 0.8);
  private rodTipWorld = new THREE.Vector3(-1.3, 0.82, 0.25);

  // Interactive state
  private scrollTarget = 0;
  private scrollSmooth = 0;
  private todTarget = 0.12;
  private todSmooth = 0.12;
  private rainOn = false;
  private rainAccum = 0;
  private pointerNdc = new THREE.Vector2(0, 0);
  private pointerParallax = new THREE.Vector2(0, 0);
  private pointerPond = new THREE.Vector3(99, 0, 99);
  private lastPointerPond = new THREE.Vector3(99, 0, 99);
  private pointerSpeed = 0;
  private pointerOverPond = false;
  private pointerOverWall = false;
  private hoveredCardIndex = -1;
  private draggingCardIndex = -1;
  private dragOffset = new THREE.Vector2();
  private pointerDownPos = new THREE.Vector2();
  private pointerDownTime = 0;
  private isPointerDown = false;
  private lastActivityTime = performance.now();
  private stillSeconds = 0;
  private longestStill = 0;
  private stillTipShown = false;
  private keptIds = new Set<string>();
  private hasKeptFirst = false;

  private raycaster = new THREE.Raycaster();
  private pondPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private frameId = 0;
  private lastFrameTime = performance.now();
  private smoothDt = 16;
  private frameCount = 0;
  private currentPixelRatio = 1;
  private disposed = false;

  private boundResize: () => void;
  private boundScroll: () => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundKeyDown: (e: KeyboardEvent) => void;

  constructor(container: HTMLElement, players: PlayerStat[], callbacks: SceneCallbacks) {
    this.container = container;
    this.players = players;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    try {
      const saved = Number(localStorage.getItem('asateer_longest_still') || '0');
      if (Number.isFinite(saved) && saved > 0) this.longestStill = saved;
    } catch {
      // Ignore
    }

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x071c18, 1);
    this.currentPixelRatio = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.domElement.id = 'gl';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'pan-y';
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.renderer.domElement);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    // Context loss handler
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    // Scenes & Cameras
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x071c18);
    this.underScene = new THREE.Scene();
    this.underScene.background = new THREE.Color(0x051812);

    this.camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 100);
    this.orthoCam = new THREE.OrthographicCamera(
      -POND_RADIUS,
      POND_RADIUS,
      POND_RADIUS,
      -POND_RADIUS,
      0.1,
      20,
    );
    this.orthoCam.position.set(0, 10, 0);
    this.orthoCam.lookAt(0, 0, 0);

    // Water height-field simulation setup
    const rtType = this.renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const rtOpts: THREE.RenderTargetOptions = {
      type: rtType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.simTargetA = new THREE.WebGLRenderTarget(this.simSize, this.simSize, rtOpts);
    this.simTargetB = new THREE.WebGLRenderTarget(this.simSize, this.simSize, rtOpts);

    const underSize = window.innerWidth < 820 || this.isSoftwareGl ? 512 : 1024;
    this.underTarget = new THREE.WebGLRenderTarget(underSize, underSize, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.simScene = new THREE.Scene();
    this.simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const dropArr = Array.from({ length: 12 }, () => new THREE.Vector4(0, 0, 0, 0));
    this.simMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uPrev: { value: null },
        uTexel: { value: 1 / this.simSize },
        uDropCount: { value: 0 },
        uDrops: { value: dropArr },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uPrev;
        uniform float uTexel;
        uniform int uDropCount;
        uniform vec4 uDrops[12];
        varying vec2 vUv;

        void main() {
          vec2 c = vUv - 0.5;
          float r = length(c) * 2.0;
          if (r > 0.995) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
          }
          vec2 info = texture2D(uPrev, vUv).rg;
          float h = info.r;
          float v = info.g;
          float avg = (
            texture2D(uPrev, vUv + vec2(uTexel, 0.0)).r +
            texture2D(uPrev, vUv - vec2(uTexel, 0.0)).r +
            texture2D(uPrev, vUv + vec2(0.0, uTexel)).r +
            texture2D(uPrev, vUv - vec2(0.0, uTexel)).r
          ) * 0.25;
          v += (avg - h) * 1.6;
          v *= 0.986;
          h += v;
          h *= 0.997;

          for (int i = 0; i < 12; i++) {
            if (i >= uDropCount) break;
            vec4 d = uDrops[i];
            float dist = length(vUv - d.xy);
            float rad = max(d.z, 0.002);
            h += d.w * exp(-(dist * dist) / (rad * rad));
          }
          h = clamp(h, -0.65, 0.65);
          gl_FragColor = vec4(h, v, 0.0, 1.0);
        }
      `,
    });
    this.simQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.simMaterial);
    this.simScene.add(this.simQuad);

    // Texture Manager for all 40 unique players
    this.texManager = createPlayerTextureManager(players, maxAniso);

    // Build all scene components
    this.buildWellWall();
    this.buildPondBedAndWater();
    this.buildKoi(maxAniso);
    this.buildLilies(maxAniso);
    this.buildFloatingCards();
    this.buildJettyAndRod(maxAniso);
    this.buildSpotlightCard();
    this.buildFireflies();

    // Events
    this.boundResize = () => this.onResize();
    this.boundScroll = () => this.onScroll();
    this.boundPointerMove = (e) => this.onPointerMove(e);
    this.boundPointerDown = (e) => this.onPointerDown(e);
    this.boundPointerUp = (e) => this.onPointerUp(e);
    this.boundKeyDown = (e) => this.onKeyDown(e);

    window.addEventListener('resize', this.boundResize);
    window.addEventListener('scroll', this.boundScroll, { passive: true });
    window.addEventListener('pointermove', this.boundPointerMove, { passive: true });
    this.renderer.domElement.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    window.addEventListener('keydown', this.boundKeyDown);

    this.onScroll();

    // Start streaming real Wikipedia portraits into the atlas & pond cards!
    this.callbacks.onLoadProgress(0, players.length);
    // Mark ready promptly so the 3D scene appears immediately with styled Ruq'ah cards
    window.setTimeout(() => {
      if (!this.disposed) this.callbacks.onReady();
    }, 300);

    this.texManager.startLoadingPortraits(
      players,
      (loaded, total) => this.callbacks.onLoadProgress(loaded, total),
      (id, url) => this.callbacks.onPortraitReady(id, url),
    );

    // Start main render loop
    this.lastFrameTime = performance.now();
    this.tick();
  }

  private buildWellWall() {
    // Dark outer well backing cylinder
    const backGeo = new THREE.CylinderGeometry(POND_RADIUS + 4.8, POND_RADIUS + 0.25, 42, 48, 1, true);
    const backMat = new THREE.MeshBasicMaterial({ color: 0x03100d, side: THREE.BackSide });
    const backCyl = new THREE.Mesh(backGeo, backMat);
    backCyl.position.y = 20.5;
    this.scene.add(backCyl);

    // Pick 40-cell indices avoiding neighbor duplicates on spiral AND above/below turns
    const totalCells = Math.min(this.players.length, ATLAS_COLS * ATLAS_ROWS);
    this.wallCells = new Array(WALL_COUNT).fill(0);
    for (let i = 0; i < WALL_COUNT; i++) {
      const forbidden = new Set<number>();
      for (let d = 1; d <= 3; d++) {
        if (i - d >= 0) forbidden.add(this.wallCells[i - d]);
      }
      if (i - WALL_PER_TURN >= 0) {
        forbidden.add(this.wallCells[i - WALL_PER_TURN]);
        if (i - WALL_PER_TURN - 1 >= 0) forbidden.add(this.wallCells[i - WALL_PER_TURN - 1]);
        if (i - WALL_PER_TURN + 1 >= 0) forbidden.add(this.wallCells[i - WALL_PER_TURN + 1]);
      }
      let pick = Math.floor(Math.random() * totalCells);
      for (let attempt = 0; attempt < 24; attempt++) {
        if (!forbidden.has(pick)) break;
        pick = (pick + 1 + Math.floor(Math.random() * 5)) % totalCells;
      }
      this.wallCells[i] = pick;
    }

    const planeGeo = new THREE.PlaneGeometry(1, 9 / 16, 1, 1);
    const cellAttr = new Float32Array(WALL_COUNT);
    const phaseAttr = new Float32Array(WALL_COUNT);
    this.wallHoverValues = new Float32Array(WALL_COUNT);
    this.wallHiddenValues = new Float32Array(WALL_COUNT);

    for (let i = 0; i < WALL_COUNT; i++) {
      cellAttr[i] = this.wallCells[i];
      phaseAttr[i] = Math.random() * Math.PI * 2;
    }

    planeGeo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cellAttr, 1));
    planeGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseAttr, 1));
    this.wallHoverAttr = new THREE.InstancedBufferAttribute(this.wallHoverValues, 1);
    this.wallHiddenAttr = new THREE.InstancedBufferAttribute(this.wallHiddenValues, 1);
    planeGeo.setAttribute('aHover', this.wallHoverAttr);
    planeGeo.setAttribute('aHidden', this.wallHiddenAttr);

    this.wallMaterial = new THREE.ShaderMaterial({
      uniforms: {
        ...this.sharedUniforms,
        uAtlas: { value: this.texManager.atlasTexture },
        uCols: { value: ATLAS_COLS },
        uRows: { value: ATLAS_ROWS },
      },
      vertexShader: `
        attribute float aCell;
        attribute float aPhase;
        attribute float aHover;
        attribute float aHidden;
        uniform float uTime;
        varying vec2 vUv;
        varying vec2 vLocalUv;
        varying float vWorldY;
        varying vec3 vWorldPos;
        varying float vHover;
        varying float vHidden;
        uniform float uCols;
        uniform float uRows;

        void main() {
          vLocalUv = uv;
          vHover = aHover;
          vHidden = aHidden;
          float col = mod(aCell, uCols);
          float row = floor(aCell / uCols);
          vec2 padUv = (uv - 0.5) * vec2(1.06, 1.1) + 0.5;
          vUv = vec2(
            (col + clamp(padUv.x, 0.0, 1.0)) / uCols,
            1.0 - (row + 1.0 - clamp(padUv.y, 0.0, 1.0)) / uRows
          );

          vec3 pos = position;
          // Slight living sway + lean out toward camera on hover
          float sway = sin(uTime * 0.55 + aPhase) * 0.015;
          pos.z += sway + aHover * 0.72;
          if (aHidden > 0.5) {
            pos *= 0.0;
          }

          vec4 worldPos = modelMatrix * instanceMatrix * vec4(pos, 1.0);
          vWorldY = worldPos.y;
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uAtlas;
        uniform float uTime;
        uniform vec3 uLightColor;
        uniform float uNight;
        uniform float uDim;
        varying vec2 vUv;
        varying vec2 vLocalUv;
        varying float vWorldY;
        varying vec3 vWorldPos;
        varying float vHover;
        varying float vHidden;

        void main() {
          if (vHidden > 0.5) discard;

          float bx = step(0.028, vLocalUv.x) * step(vLocalUv.x, 0.972);
          float by = step(0.05, vLocalUv.y) * step(vLocalUv.y, 0.95);
          float inside = bx * by;

          vec3 imgCol = texture2D(uAtlas, vUv).rgb;
          // Cream archival border with subtle paper grain
          float grain = fract(sin(dot(vLocalUv * 240.0, vec2(12.9898, 78.233))) * 43758.5453) * 0.035;
          vec3 borderCol = vec3(0.79, 0.77, 0.65) + grain;
          vec3 col = mix(borderCol, imgCol, inside);

          // Depth shading: darker near water, brighter at top of well
          float heightFade = mix(0.36, 1.0, clamp(vWorldY / 22.0, 0.0, 1.0));
          float edgeFade = mix(0.78, 1.0, vLocalUv.y);
          col *= heightFade * edgeFade * uLightColor;

          // Green bounce tint near water surface
          float waterTint = (1.0 - smoothstep(0.0, 6.5, vWorldY));
          col = mix(col, col * vec3(0.65, 1.05, 0.85), waterTint * 0.42);

          // Moving caustic shimmer on lowest prints
          float caust = sin(vWorldPos.x * 2.2 + uTime * 1.4) * cos(vWorldPos.z * 2.0 - uTime * 1.1);
          col += vec3(0.14, 0.3, 0.24) * max(0.0, caust) * (1.0 - smoothstep(0.2, 3.8, vWorldY)) * 0.55;

          // Warm stadium lamp glow on lower side at night
          float lampDir = smoothstep(-0.2, 0.9, dot(normalize(vWorldPos.xz + 0.001), normalize(vec2(-0.7, -0.5))));
          col += vec3(1.0, 0.68, 0.32) * lampDir * waterTint * uNight * 0.5;

          // Hover highlight
          col *= mix(1.0, 1.38, vHover);
          col *= uDim;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.DoubleSide,
    });

    this.wallMesh = new THREE.InstancedMesh(planeGeo, this.wallMaterial, WALL_COUNT);
    this.wallMesh.frustumCulled = false;

    for (let i = 0; i < WALL_COUNT; i++) {
      const turn = i / WALL_PER_TURN;
      const y = 0.34 + turn * WALL_RISE_PER_TURN;
      const angle = i * ((Math.PI * 2) / WALL_PER_TURN) + (i % 2 === 0 ? 0.02 : -0.02);
      const r = POND_RADIUS + 0.14 + y * 0.1 + (i % 2 === 0 ? -0.05 : 0.03);
      const circ = (Math.PI * 2 * r) / WALL_PER_TURN;
      const w = circ * (1.04 + ((i * 7) % 5) * 0.02);

      _dummy.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
      _dummy.lookAt(0, y + 0.5, 0);
      _dummy.rotateX(-0.46 + ((i * 13) % 10 - 5) * 0.012);
      _dummy.rotateZ(((i * 17) % 10 - 5) * 0.01);
      _dummy.scale.set(w, w, 1);
      _dummy.updateMatrix();
      this.wallMesh.setMatrixAt(i, _dummy.matrix);
      this.wallBaseMatrices.push(_dummy.matrix.clone());
    }
    this.wallMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.wallMesh);
  }

  private buildPondBedAndWater() {
    const loader = new THREE.TextureLoader();
    const bedTex = loader.load(POND_BED_IMG);
    bedTex.colorSpace = THREE.SRGBColorSpace;
    bedTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    const bedGeo = new THREE.CircleGeometry(POND_RADIUS + 0.4, 64);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new THREE.MeshBasicMaterial({ map: bedTex, color: 0xb8ccb8 });
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.position.y = -0.3;
    this.underScene.add(bedMesh);

    const waterGeo = new THREE.CircleGeometry(POND_RADIUS + 0.05, 96);
    waterGeo.rotateX(-Math.PI / 2);

    this.waterMaterial = new THREE.ShaderMaterial({
      uniforms: {
        ...this.sharedUniforms,
        uHeightMap: { value: this.simTargetA.texture },
        uUnderTex: { value: this.underTarget.texture },
        uSimTexel: { value: 1 / this.simSize },
        uRadius: { value: POND_RADIUS },
      },
      vertexShader: `
        varying vec2 vPondUv;
        varying vec3 vWorldPos;
        uniform float uRadius;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vPondUv = vec2(wp.x / (uRadius * 2.0) + 0.5, 0.5 - wp.z / (uRadius * 2.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uHeightMap;
        uniform sampler2D uUnderTex;
        uniform float uSimTexel;
        uniform float uTime;
        uniform vec3 uLightColor;
        uniform float uNight;
        uniform float uDusk;
        uniform float uDim;
        uniform float uClarity;
        uniform float uRadius;
        varying vec2 vPondUv;
        varying vec3 vWorldPos;

        float caustic(vec2 p, float t) {
          float c1 = sin(p.x * 3.1 + t) * cos(p.y * 2.9 - t * 0.8);
          float c2 = sin((p.x + p.y) * 2.4 - t * 1.1) * cos((p.x - p.y) * 2.7 + t * 0.9);
          return pow(max(0.0, 0.5 + 0.5 * (c1 * 0.6 + c2 * 0.4)), 3.2);
        }

        void main() {
          vec2 p = vPondUv;
          float h = texture2D(uHeightMap, p).r;
          float hx = texture2D(uHeightMap, p + vec2(uSimTexel * 2.0, 0.0)).r -
                     texture2D(uHeightMap, p - vec2(uSimTexel * 2.0, 0.0)).r;
          float hy = texture2D(uHeightMap, p + vec2(0.0, uSimTexel * 2.0)).r -
                     texture2D(uHeightMap, p - vec2(0.0, uSimTexel * 2.0)).r;

          vec2 slope = vec2(hx, hy);
          // Refract underwater scene (bed, koi, shadows) by water slope!
          vec2 underUv = vec2(p.x, 1.0 - p.y) + slope * 0.11;
          underUv = clamp(underUv, 0.002, 0.998);
          vec3 underCol = texture2D(uUnderTex, underUv).rgb;

          // Animated dual caustics
          vec2 cp = vWorldPos.xz * 0.85 + slope * 1.2;
          float ca = caustic(cp, uTime * 0.7) + caustic(cp * 1.37 + 3.1, -uTime * 0.55);
          underCol += vec3(0.18, 0.34, 0.25) * ca * (0.28 + uClarity * 0.35) * (1.0 - uNight * 0.65);

          // Murk clears when pointer is still
          float murkAlpha = mix(0.56, 0.12, uClarity);
          vec3 murkCol = mix(vec3(0.04, 0.16, 0.13), vec3(0.03, 0.08, 0.14), uNight);
          vec3 col = mix(underCol, murkCol, murkAlpha);

          // Wave crest lensing highlight
          vec3 n = normalize(vec3(-hx * 5.2, 1.0, hy * 5.2));
          vec3 v = normalize(cameraPosition - vWorldPos);
          vec3 sunDir = normalize(vec3(0.35, 0.82, -0.45));
          vec3 halfV = normalize(sunDir + v);
          float spec = pow(max(0.0, dot(n, halfV)), 56.0);
          float fres = pow(1.0 - max(0.0, dot(n, v)), 3.0);

          vec3 skyRefl = mix(vec3(0.36, 0.52, 0.48), vec3(0.95, 0.48, 0.28), uDusk);
          skyRefl = mix(skyRefl, vec3(0.08, 0.15, 0.32), uNight);
          col = mix(col, skyRefl, fres * 0.42);
          col += vec3(1.0, 0.96, 0.88) * spec * (0.55 + h * 0.6);

          // Subtle moon reflection at night
          float moon = smoothstep(0.96, 0.995, dot(reflect(-v, n), normalize(vec3(-0.35, 0.78, -0.5))));
          col += vec3(0.8, 0.88, 1.0) * moon * uNight * 0.9;

          // Warm stadium lamp glint at night
          float lamp = smoothstep(0.86, 0.99, dot(reflect(-v, n), normalize(vec3(-0.7, 0.45, -0.45))));
          col += vec3(1.0, 0.68, 0.3) * lamp * uNight * 0.55;

          // Dark rim near well bank
          float dist = length(vWorldPos.xz) / uRadius;
          float bank = smoothstep(0.76, 1.02, dist);
          col *= mix(1.0, 0.28, bank);

          col *= uLightColor * uDim;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMaterial);
    this.waterMesh.position.y = 0;
    this.scene.add(this.waterMesh);
  }

  private buildKoi(maxAniso: number) {
    const koiTextures = buildKoiTextures(maxAniso);
    const shadowTex = buildDotShadowTexture();
    const count = 11;

    for (let i = 0; i < count; i++) {
      const length = 1.25 + (i % 4) * 0.2 + Math.random() * 0.08;
      const width = length * 0.5;
      const baseGeo = new THREE.PlaneGeometry(length, width, 10, 1);
      baseGeo.rotateX(-Math.PI / 2);

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: koiTextures[i % koiTextures.length] },
          uTime: { value: 0 },
          uSpeed: { value: 0.7 },
          uPhase: { value: Math.random() * Math.PI * 2 },
        },
        vertexShader: `
          uniform float uTime;
          uniform float uSpeed;
          uniform float uPhase;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 pos = position;
            // Bend more toward tail (uv.x -> 0) and faster when swimming faster
            float tailWeight = pow(1.0 - uv.x, 1.65);
            pos.z += sin(uv.x * 5.8 - uTime * (4.0 + uSpeed * 3.8) + uPhase) * 0.14 * tailWeight;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uMap;
          varying vec2 vUv;
          void main() {
            vec4 tex = texture2D(uMap, vUv);
            if (tex.a < 0.05) discard;
            gl_FragColor = tex;
          }
        `,
        transparent: true,
        depthWrite: false,
      });

      const mesh = new THREE.Mesh(baseGeo, mat);
      const angle = (i / count) * Math.PI * 2;
      const r = 1.2 + Math.random() * 3.1;
      mesh.position.set(Math.cos(angle) * r, -0.06, Math.sin(angle) * r);
      mesh.rotation.y = angle + Math.PI * 0.5;
      this.underScene.add(mesh);

      const shadowGeo = new THREE.PlaneGeometry(length * 1.15, width * 0.9);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      });
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.set(mesh.position.x + 0.14, -0.24, mesh.position.z + 0.14);
      this.underScene.add(shadow);

      this.koiList.push({
        mesh,
        shadow,
        material: mat,
        pos: new THREE.Vector2(mesh.position.x, mesh.position.z),
        vel: new THREE.Vector2(Math.cos(angle + 1.5), Math.sin(angle + 1.5)).multiplyScalar(0.7),
        angle: angle + 1.5,
        speed: 0.7,
        targetSpeed: 0.75 + Math.random() * 0.35,
        wobblePhase: Math.random() * Math.PI * 2,
        length,
        baseGeo,
      });
    }
  }

  private buildLilies(maxAniso: number) {
    const lilyTextures = buildLilyTextures(maxAniso);
    const shadowTex = buildDotShadowTexture();
    const clusters: Array<[number, number]> = [
      [-4.6, -2.5],
      [-3.8, 3.6],
      [2.6, 4.6],
      [4.9, -1.8],
      [-0.6, -5.0],
    ];

    for (let i = 0; i < 16; i++) {
      const c = clusters[i % clusters.length];
      const angle = Math.random() * Math.PI * 2;
      const spread = 0.25 + Math.random() * 1.1;
      const x = THREE.MathUtils.clamp(c[0] + Math.cos(angle) * spread, -5.4, 5.4);
      const z = THREE.MathUtils.clamp(c[1] + Math.sin(angle) * spread, -5.4, 5.4);
      const dist = Math.hypot(x, z);
      const px = dist > POND_RADIUS - 0.8 ? (x / dist) * (POND_RADIUS - 0.8) : x;
      const pz = dist > POND_RADIUS - 0.8 ? (z / dist) * (POND_RADIUS - 0.8) : z;
      const radius = 0.55 + Math.random() * 0.55;

      const padGeo = new THREE.PlaneGeometry(radius * 2, radius * 2);
      padGeo.rotateX(-Math.PI / 2);
      const padMat = new THREE.MeshBasicMaterial({
        map: lilyTextures[i % 3],
        transparent: true,
        alphaTest: 0.08,
      });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.set(px, 0.025 + (i % 4) * 0.004, pz);
      pad.rotation.y = Math.random() * Math.PI * 2;
      this.scene.add(pad);

      let flower: THREE.Mesh | null = null;
      if (i % 3 === 0) {
        const fGeo = new THREE.PlaneGeometry(radius * 1.15, radius * 1.15);
        fGeo.rotateX(-Math.PI / 2);
        const fMat = new THREE.MeshBasicMaterial({
          map: lilyTextures[3 + (i % 3)],
          transparent: true,
          alphaTest: 0.08,
        });
        flower = new THREE.Mesh(fGeo, fMat);
        flower.position.set(px, 0.055 + (i % 3) * 0.005, pz);
        flower.rotation.y = Math.random() * Math.PI * 2;
        this.scene.add(flower);
      }

      const shGeo = new THREE.PlaneGeometry(radius * 2.1, radius * 2.1);
      shGeo.rotateX(-Math.PI / 2);
      const shMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
      });
      const shadow = new THREE.Mesh(shGeo, shMat);
      shadow.position.set(px + 0.14, -0.22, pz + 0.14);
      this.underScene.add(shadow);

      this.lilyList.push({
        pad,
        flower,
        shadow,
        home: new THREE.Vector2(px, pz),
        pos: new THREE.Vector2(px, pz),
        vel: new THREE.Vector2(0, 0),
        radius,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private buildFloatingCards() {
    const isPortrait = window.innerWidth < window.innerHeight || window.innerWidth <= 820;
    const homes = isPortrait ? HOME_PORTRAIT : HOME_WIDE;
    const shadowTex = buildDotShadowTexture();
    const cardW = 1.95;
    const cardH = cardW * (9 / 16);

    const flagship = this.players.slice(0, 9);
    flagship.forEach((player, i) => {
      const geo = new THREE.PlaneGeometry(cardW, cardH, 1, 1);
      geo.rotateX(-Math.PI / 2);

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          ...this.sharedUniforms,
          uMap: { value: this.texManager.getPlayerTexture(player) },
          uHover: { value: 0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uMap;
          uniform vec3 uLightColor;
          uniform float uDim;
          uniform float uHover;
          varying vec2 vUv;
          void main() {
            float bx = step(0.026, vUv.x) * step(vUv.x, 0.974);
            float by = step(0.046, vUv.y) * step(vUv.y, 0.954);
            float inside = bx * by;
            vec2 iu = (vUv - vec2(0.026, 0.046)) / vec2(0.948, 0.908);
            vec3 pic = texture2D(uMap, clamp(iu, 0.0, 1.0)).rgb;
            vec3 border = vec3(0.84, 0.82, 0.71);
            vec3 col = mix(border, pic, inside);
            col *= uLightColor * mix(1.0, 1.24, uHover) * uDim;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      });

      const [hx, hz] = homes[i] || [0, 0];
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(hx, 0.06, hz);
      const rotY = ((i * 29) % 10 - 5) * 0.08;
      mesh.rotation.y = rotY;
      this.scene.add(mesh);

      const sGeo = new THREE.PlaneGeometry(cardW * 1.12, cardH * 1.16);
      sGeo.rotateX(-Math.PI / 2);
      const sMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      });
      const shadow = new THREE.Mesh(sGeo, sMat);
      shadow.position.set(hx + 0.12, -0.2, hz + 0.12);
      shadow.rotation.y = rotY;
      this.underScene.add(shadow);

      this.floatingCards.push({
        index: i,
        player,
        mesh,
        material: mat,
        shadow,
        home: new THREE.Vector2(hx, hz),
        pos: new THREE.Vector2(hx, hz),
        vel: new THREE.Vector2(0, 0),
        rotY,
        targetLift: 0,
        lift: 0,
        hover: 0,
        kept: false,
      });
    });
  }

  private buildJettyAndRod(maxAniso: number) {
    const jettyTex = buildJettyTexture(maxAniso);
    const jGeo = new THREE.PlaneGeometry(6.8, 2.55);
    jGeo.rotateX(-Math.PI / 2);
    const jMat = new THREE.MeshBasicMaterial({
      map: jettyTex,
      transparent: true,
      alphaTest: 0.05,
    });
    const jetty = new THREE.Mesh(jGeo, jMat);
    jetty.position.set(-4.35, 0.24, 0.2);
    this.scene.add(jetty);

    // Jetty shadow on bed
    const jsGeo = new THREE.PlaneGeometry(6.8, 2.3);
    jsGeo.rotateX(-Math.PI / 2);
    const jsMat = new THREE.MeshBasicMaterial({
      color: 0x030e0a,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const jShadow = new THREE.Mesh(jsGeo, jsMat);
    jShadow.position.set(-4.15, -0.22, 0.42);
    this.underScene.add(jShadow);

    // Fishing rod (curved brown tube updated per frame)
    const rodMat = new THREE.MeshBasicMaterial({ color: 0x7c5a2c });
    const dummyCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-1.35, 0.45, 0.2),
      new THREE.Vector3(-0.3, 1.05, 0.25),
      new THREE.Vector3(0.9, 0.72, 0.4),
    );
    this.rodMesh = new THREE.Mesh(new THREE.TubeGeometry(dummyCurve, 14, 0.026, 6, false), rodMat);
    this.scene.add(this.rodMesh);

    // Fishing line
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.9, 0.72, 0.4),
      new THREE.Vector3(1.1, 0.3, 0.6),
      new THREE.Vector3(1.2, 0.05, 0.8),
    ]);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xe9e6d4, transparent: true, opacity: 0.7 });
    this.lineMesh = new THREE.Line(lineGeo, lineMat);
    this.scene.add(this.lineMesh);

    // 4-disc fishing float cursor
    this.floatGroup = new THREE.Group();
    const layers = [
      { r: 0.15, h: 0.02, y: 0.0, c: 0x071c18 },
      { r: 0.125, h: 0.022, y: 0.012, c: 0xe9e6d4 },
      { r: 0.085, h: 0.024, y: 0.024, c: 0xe8602c },
      { r: 0.032, h: 0.026, y: 0.036, c: 0xfff8ea },
    ];
    layers.forEach((l) => {
      const m = new THREE.Mesh(
        new THREE.CylinderGeometry(l.r, l.r, l.h, 20),
        new THREE.MeshBasicMaterial({ color: l.c }),
      );
      m.position.y = l.y;
      this.floatGroup.add(m);
    });
    this.floatGroup.position.copy(this.floatPos);
    this.scene.add(this.floatGroup);
  }

  private buildSpotlightCard() {
    const geo = new THREE.PlaneGeometry(1, 9 / 16, 16, 12);
    this.spotlightMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.texManager.getPlayerTexture(this.players[0]) },
        uTime: { value: 0 },
        uBend: { value: 0 },
        uEffect: { value: 0 },
        uEffectStrength: { value: 0 },
        uWetUv: { value: new THREE.Vector2(0.5, 0.5) },
        uWetStrength: { value: 0 },
      },
      vertexShader: `
        uniform float uBend;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 pos = position;
          // Paper-like arch bend peeking mid-lift
          pos.z += sin(uv.x * 3.14159) * uBend * 0.22;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uMap;
        uniform float uTime;
        uniform float uEffect;
        uniform float uEffectStrength;
        uniform vec2 uWetUv;
        uniform float uWetStrength;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          float bx = step(0.022, vUv.x) * step(vUv.x, 0.978);
          float by = step(0.038, vUv.y) * step(vUv.y, 0.962);
          float inside = bx * by;
          vec2 iu = (vUv - vec2(0.022, 0.038)) / vec2(0.956, 0.924);

          // Wet surface ripple following pointer
          vec2 d = iu - uWetUv;
          float dl = length(d);
          float wave = sin(dl * 38.0 - uTime * 9.0) * exp(-dl * 7.5) * 0.012 * uWetStrength;
          vec2 sampUv = iu + normalize(d + 0.0001) * wave;

          // Effect 4: gentle wind sway
          if (abs(uEffect - 4.0) < 0.2) {
            sampUv.x += sin(uTime * 1.4 + iu.y * 5.0) * 0.005 * iu.y * uEffectStrength;
          }
          // Effect 3: shimmering water
          if (abs(uEffect - 3.0) < 0.2 && iu.y < 0.55) {
            sampUv.x += sin(iu.y * 55.0 + uTime * 4.5) * 0.004 * (1.0 - iu.y) * uEffectStrength;
          }

          vec3 pic = texture2D(uMap, clamp(sampUv, 0.0, 1.0)).rgb;

          // Live inside-picture ambient effects
          if (uEffectStrength > 0.01) {
            // 0: rising soft steam / mist
            if (abs(uEffect - 0.0) < 0.2) {
              float s = sin(iu.x * 14.0 + uTime * 0.9) * cos((iu.y - uTime * 0.2) * 8.0);
              pic += vec3(0.18, 0.2, 0.19) * max(0.0, s) * (1.0 - iu.y) * 0.35 * uEffectStrength;
            }
            // 1: running raindrops
            else if (abs(uEffect - 1.0) < 0.2) {
              float colId = floor(iu.x * 26.0);
              float speed = 0.25 + hash(vec2(colId, 1.0)) * 0.35;
              float dropY = fract(iu.y + uTime * speed + hash(vec2(colId, 3.0)));
              float dropX = fract(iu.x * 26.0) - 0.5;
              float drop = smoothstep(0.16, 0.0, length(vec2(dropX * 1.8, (dropY - 0.5) * 0.55)));
              pic += vec3(0.65, 0.78, 0.85) * drop * 0.45 * uEffectStrength;
            }
            // 2: golden floating dust motes
            else if (abs(uEffect - 2.0) < 0.2) {
              for (int i = 0; i < 10; i++) {
                float fi = float(i);
                vec2 mp = vec2(
                  fract(hash(vec2(fi, 2.0)) + sin(uTime * 0.22 + fi) * 0.08),
                  fract(hash(vec2(fi, 7.0)) + uTime * (0.02 + fi * 0.004))
                );
                float md = length(iu - mp);
                pic += vec3(1.0, 0.86, 0.58) * smoothstep(0.025, 0.0, md) * 0.55 * uEffectStrength;
              }
            }
            // 5: sliding dawn mist band
            else if (abs(uEffect - 5.0) < 0.2) {
              float mist = sin(iu.x * 3.5 - uTime * 0.45) * 0.5 + 0.5;
              float band = exp(-pow((iu.y - 0.48) * 3.5, 2.0));
              pic = mix(pic, vec3(0.84, 0.88, 0.86), mist * band * 0.3 * uEffectStrength);
            }
            // 6: gentle falling snow
            else if (abs(uEffect - 6.0) < 0.2) {
              for (int i = 0; i < 14; i++) {
                float fi = float(i);
                vec2 sp = vec2(
                  fract(hash(vec2(fi, 5.0)) + sin(uTime * 0.7 + fi * 2.0) * 0.04),
                  fract(hash(vec2(fi, 11.0)) - uTime * (0.14 + mod(fi, 3.0) * 0.04))
                );
                float sd = length((iu - sp) * vec2(1.77, 1.0));
                pic += vec3(0.95, 0.97, 1.0) * smoothstep(0.018, 0.0, sd) * 0.75 * uEffectStrength;
              }
            }
          }

          vec3 border = vec3(0.9, 0.88, 0.78);
          vec3 finalCol = mix(border, pic, inside);
          gl_FragColor = vec4(finalCol, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.spotlightMesh = new THREE.Mesh(geo, this.spotlightMaterial);
    this.spotlightMesh.visible = false;
    this.spotlightMesh.renderOrder = 99;
    this.scene.add(this.spotlightMesh);
  }

  private buildFireflies() {
    const count = 70;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.6 + Math.random() * (POND_RADIUS - 0.5);
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = 0.35 + Math.random() * 4.5;
      positions[i * 3 + 2] = Math.sin(a) * r;
      phases[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.fireflyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: 0 },
      },
      vertexShader: `
        attribute float aPhase;
        uniform float uTime;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.4 + aPhase) * 0.35;
          p.y += cos(uTime * 0.6 + aPhase * 1.3) * 0.25;
          p.z += sin(uTime * 0.35 + aPhase * 0.8) * 0.35;
          vAlpha = 0.35 + 0.65 * pow(max(0.0, sin(uTime * 1.8 + aPhase * 2.1)), 2.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(24.0 / max(1.0, -mv.z), 3.0, 12.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform float uNight;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          float glow = pow(1.0 - d * 2.0, 2.2);
          gl_FragColor = vec4(vec3(1.0, 0.88, 0.42), glow * vAlpha * uNight);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.fireflies = new THREE.Points(geo, this.fireflyMat);
    this.scene.add(this.fireflies);
  }

  public addRipple(worldX: number, worldZ: number, radius = 0.032, strength = 0.08) {
    const u = worldX / (POND_RADIUS * 2) + 0.5;
    const v = 0.5 - worldZ / (POND_RADIUS * 2);
    if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) return;
    if (this.dropsQueue.length < 12) {
      this.dropsQueue.push(new THREE.Vector4(u, v, radius, strength));
    }
  }

  public setRain(on: boolean) {
    this.rainOn = on;
    this.sharedUniforms.uRain.value = on ? 1 : 0;
  }

  public setSoundEnabled(on: boolean) {
    this.sound.setEnabled(on);
  }

  public setTimeOfDay(val: number) {
    this.todTarget = THREE.MathUtils.clamp(val, 0, 1);
  }

  public updatePlayersData(updated: PlayerStat[]) {
    this.players = updated;
    this.texManager.updatePlayers(updated);
    // Refresh floating cards player refs
    this.floatingCards.forEach((c) => {
      const fresh = updated.find((p) => p.id === c.player.id);
      if (fresh) {
        c.player = fresh;
        c.material.uniforms.uMap.value = this.texManager.getPlayerTexture(fresh);
      }
    });
    if (this.spotlightPlayer) {
      const fresh = updated.find((p) => p.id === this.spotlightPlayer!.id);
      if (fresh) {
        this.spotlightPlayer = fresh;
        this.spotlightMaterial.uniforms.uMap.value = this.texManager.getPlayerTexture(fresh);
      }
    }
  }

  public openPlayerSpotlight(player: PlayerStat, fromBasketIndex = -1) {
    this.resetActivity();
    const fc = fromBasketIndex >= 0
      ? this.floatingCards[fromBasketIndex]
      : this.floatingCards.find((c) => c.player.id === player.id);

    this.spotlightActive = true;
    this.spotlightPlayer = player;
    this.spotlightCardIndex = fc ? fc.index : -1;
    this.spotlightIsFromBasket = Boolean(fc?.kept) || !fc;
    this.spotlightProgress = this.reducedMotion ? 0.95 : 0;
    this.spotlightTarget = 1;
    this.spotlightShownFired = false;

    this.spotlightMaterial.uniforms.uMap.value = this.texManager.getPlayerTexture(player);
    this.spotlightMaterial.uniforms.uEffect.value = player.effectType;
    this.spotlightMaterial.uniforms.uEffectStrength.value = 0;

    if (fc) {
      this.spotlightFromPos.copy(fc.mesh.position);
      this.spotlightFromQuat.copy(fc.mesh.quaternion);
      this.spotlightFromScale = 1.95;
      fc.mesh.visible = false;
      fc.shadow.visible = false;
    } else {
      this.spotlightFromPos.set(0, 0.2, 0);
      this.spotlightFromQuat.copy(this.camera.quaternion);
      this.spotlightFromScale = 0.8;
    }

    this.spotlightMesh.visible = true;
    this.sound.playWhoosh(1.0);
    // Splash ripples around pickup spot
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      this.addRipple(
        this.spotlightFromPos.x + Math.cos(a) * 0.45,
        this.spotlightFromPos.z + Math.sin(a) * 0.45,
        0.045,
        0.13,
      );
    }
    this.sound.playPlop(0.95);
    document.body.style.overflow = 'hidden';
    this.callbacks.onFocusChange(player, false, this.keptIds.has(player.id));
  }

  public keepFocusedPlayer() {
    if (!this.spotlightPlayer) return;
    const p = this.spotlightPlayer;
    this.keptIds.add(p.id);
    this.callbacks.onKeptChange(Array.from(this.keptIds));

    if (this.spotlightCardIndex >= 0) {
      this.floatingCards[this.spotlightCardIndex].kept = true;
    }

    if (!this.hasKeptFirst) {
      this.hasKeptFirst = true;
      this.callbacks.onTipChange('حُفظت في سلتك. اضغط عليها لمراجعتها مجدداً.');
    } else if (this.keptIds.size >= 9) {
      this.callbacks.onTipChange('اكتملت التسع! لم يبق إلا التأمل في هدوء الليل.');
      this.todTarget = 0.94;
      this.callbacks.onForceTimeOfDay?.(0.94);
    } else {
      const left = Math.max(0, 9 - this.keptIds.size);
      this.callbacks.onTipChange(`تبقّت ${left} بطاقات تطفو على سطح الماء.`);
    }

    this.closeSpotlight(false);
  }

  public closeSpotlight(returnToWater = true) {
    if (!this.spotlightActive) return;
    this.spotlightTarget = 0;
    document.body.style.overflow = '';

    if (returnToWater && this.spotlightCardIndex >= 0) {
      const fc = this.floatingCards[this.spotlightCardIndex];
      fc.kept = false;
      if (this.keptIds.has(fc.player.id)) {
        this.keptIds.delete(fc.player.id);
        this.callbacks.onKeptChange(Array.from(this.keptIds));
      }
      this.callbacks.onTipChange('عادت البطاقة إلى سطح الماء.');
      for (let k = 0; k < 4; k++) {
        this.addRipple(
          fc.pos.x + (Math.random() - 0.5) * 0.6,
          fc.pos.y + (Math.random() - 0.5) * 0.6,
          0.04,
          0.11,
        );
      }
      this.sound.playPlop(0.88);
    }

    this.callbacks.onFocusChange(null, false, false);
    this.spotlightActive = false;
    this.spotlightMesh.visible = false;
    if (this.spotlightCardIndex >= 0) {
      const fc = this.floatingCards[this.spotlightCardIndex];
      fc.mesh.visible = !fc.kept;
      fc.shadow.visible = !fc.kept;
    }
    this.spotlightPlayer = null;
    this.spotlightCardIndex = -1;
  }

  private resetActivity() {
    if (this.stillSeconds > 3 && this.stillSeconds > this.longestStill) {
      this.longestStill = Math.floor(this.stillSeconds);
      try {
        localStorage.setItem('asateer_longest_still', String(this.longestStill));
      } catch {
        // Ignore
      }
      this.callbacks.onStillnessChange(0, this.longestStill);
    }
    this.lastActivityTime = performance.now();
    this.stillSeconds = 0;
    this.stillTipShown = false;
  }

  private onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private onScroll() {
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    this.scrollTarget = THREE.MathUtils.clamp(window.scrollY / maxScroll, 0, 1);
  }

  private updatePointer(clientX: number, clientY: number) {
    this.pointerNdc.x = (clientX / window.innerWidth) * 2 - 1;
    this.pointerNdc.y = -(clientY / window.innerHeight) * 2 + 1;
  }

  private onPointerMove(e: PointerEvent) {
    this.updatePointer(e.clientX, e.clientY);
    this.resetActivity();

    if (this.spotlightActive) {
      this.spotlightWetUv.set(
        THREE.MathUtils.clamp(e.clientX / window.innerWidth, 0, 1),
        THREE.MathUtils.clamp(1 - e.clientY / window.innerHeight, 0, 1),
      );
      this.spotlightWetStrength = Math.min(1, this.spotlightWetStrength + 0.45);
      return;
    }

    const pondness = THREE.MathUtils.clamp((this.scrollSmooth - 0.8) / 0.18, 0, 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // Check pond intersection
    if (pondness > 0.7) {
      const hit = this.raycaster.ray.intersectPlane(this.pondPlane, _vec3A);
      if (hit && Math.hypot(hit.x, hit.z) < POND_RADIUS) {
        this.pointerOverPond = true;
        this.pointerOverWall = false;
        this.pointerPond.copy(hit);
        const speed = hit.distanceTo(this.lastPointerPond);
        this.pointerSpeed = THREE.MathUtils.clamp(speed * 18, 0, 6);
        if (speed > 0.04) {
          this.addRipple(hit.x, hit.z, 0.025, Math.min(0.09, speed * 0.15));
        }
        this.lastPointerPond.copy(hit);

        if (this.draggingCardIndex >= 0) {
          const fc = this.floatingCards[this.draggingCardIndex];
          fc.pos.set(hit.x + this.dragOffset.x, hit.z + this.dragOffset.y);
          const d = fc.pos.length();
          if (d > POND_RADIUS - 1.05) {
            fc.pos.multiplyScalar((POND_RADIUS - 1.05) / d);
          }
          this.addRipple(fc.pos.x, fc.pos.y, 0.038, 0.08);
          return;
        }

        // Check hover on floating cards
        const visibleMeshes = this.floatingCards.filter((c) => !c.kept && c.mesh.visible).map((c) => c.mesh);
        const cardHits = this.raycaster.intersectObjects(visibleMeshes, false);
        const nextHover = cardHits.length
          ? this.floatingCards.findIndex((c) => c.mesh === cardHits[0].object)
          : -1;
        if (nextHover !== this.hoveredCardIndex) {
          this.hoveredCardIndex = nextHover;
          if (nextHover >= 0) {
            this.callbacks.onTipChange(`اضغط لعرض ${this.floatingCards[nextHover].player.nameAr} أو اسحب البطاقة.`);
            this.renderer.domElement.style.cursor = 'none';
          } else {
            this.renderer.domElement.style.cursor = 'none';
          }
        }
        return;
      }
    }

    this.pointerOverPond = false;
    this.hoveredCardIndex = -1;
    this.renderer.domElement.style.cursor = 'default';

    // Wall hover check
    const wallHits = this.raycaster.intersectObject(this.wallMesh, false);
    if (wallHits.length > 0 && wallHits[0].instanceId !== undefined) {
      this.pointerOverWall = true;
      this.renderer.domElement.style.cursor = 'pointer';
      const hitPt = wallHits[0].point;
      for (let i = 0; i < WALL_COUNT; i++) {
        if (this.wallHiddenValues[i] > 0.5) continue;
        _vec3B.setFromMatrixPosition(this.wallBaseMatrices[i]);
        const dist = _vec3B.distanceTo(hitPt);
        const target = dist < 3.4 ? Math.pow(1 - dist / 3.4, 1.5) : 0;
        this.wallHoverValues[i] = Math.max(this.wallHoverValues[i], target);
      }
    } else {
      this.pointerOverWall = false;
    }
  }

  private onPointerDown(e: PointerEvent) {
    this.resetActivity();
    this.updatePointer(e.clientX, e.clientY);
    this.pointerDownPos.set(e.clientX, e.clientY);
    this.pointerDownTime = performance.now();
    this.isPointerDown = true;

    if (this.spotlightActive) return;

    const pondness = THREE.MathUtils.clamp((this.scrollSmooth - 0.8) / 0.18, 0, 1);
    if (pondness > 0.85) {
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const visibleMeshes = this.floatingCards.filter((c) => !c.kept && c.mesh.visible).map((c) => c.mesh);
      const hits = this.raycaster.intersectObjects(visibleMeshes, false);
      if (hits.length > 0) {
        const idx = this.floatingCards.findIndex((c) => c.mesh === hits[0].object);
        if (idx >= 0) {
          this.draggingCardIndex = idx;
          const hitPt = this.raycaster.ray.intersectPlane(this.pondPlane, _vec3A);
          if (hitPt) {
            this.dragOffset.set(
              this.floatingCards[idx].pos.x - hitPt.x,
              this.floatingCards[idx].pos.y - hitPt.z,
            );
          }
          // Prevent scroll when grabbing a floating card on mobile
          e.preventDefault();
        }
      }
    }
  }

  private onPointerUp(e: PointerEvent) {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    const heldMs = performance.now() - this.pointerDownTime;
    const wasClick = dist < 10 && heldMs < 450;

    if (this.draggingCardIndex >= 0) {
      const idx = this.draggingCardIndex;
      this.draggingCardIndex = -1;
      if (wasClick) {
        this.openPlayerSpotlight(this.floatingCards[idx].player, idx);
      }
      return;
    }

    if (!wasClick || this.spotlightActive) return;

    this.updatePointer(e.clientX, e.clientY);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const pondness = THREE.MathUtils.clamp((this.scrollSmooth - 0.8) / 0.18, 0, 1);

    // 1. Clicking open water feeds the koi!
    if (pondness > 0.85) {
      const hit = this.raycaster.ray.intersectPlane(this.pondPlane, _vec3A);
      if (hit && Math.hypot(hit.x, hit.z) < POND_RADIUS - 0.3) {
        this.feedKoi(hit.x, hit.z);
        return;
      }
    }

    // 2. Clicking a wall print knocks it tumbling into the water!
    const wallHits = this.raycaster.intersectObject(this.wallMesh, false);
    if (wallHits.length > 0 && wallHits[0].instanceId !== undefined) {
      this.knockOffWallPrint(wallHits[0].instanceId);
    }
  }

  private onKeyDown(e: KeyboardEvent) {
    this.resetActivity();
    if (e.key === 'Escape' && this.spotlightActive) {
      this.closeSpotlight(true);
    }
  }

  private feedKoi(x: number, z: number) {
    for (let i = 0; i < 6; i++) {
      const px = x + (Math.random() - 0.5) * 0.65;
      const pz = z + (Math.random() - 0.5) * 0.65;
      const m = new THREE.Mesh(this.pelletGeo, this.pelletMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(px, 0.03, pz);
      this.scene.add(m);
      this.pellets.push({ mesh: m, pos: new THREE.Vector2(px, pz), age: 0, alive: true });
    }
    this.addRipple(x, z, 0.045, 0.14);
    this.sound.playPlop(1.1);
    this.callbacks.onTipChange('الأسماك جائعة! اضغط في أي مكان بالماء لإطعامها مجدداً.');
  }

  private knockOffWallPrint(instanceId: number) {
    if (this.wallHiddenValues[instanceId] > 0.5) return;
    this.wallHiddenValues[instanceId] = 1.0;
    this.wallHiddenAttr.needsUpdate = true;
    this.sound.playWhoosh(0.75);

    const playerIdx = this.wallCells[instanceId] % this.players.length;
    const player = this.players[playerIdx];

    const geo = new THREE.PlaneGeometry(1.5, 1.5 * (9 / 16));
    const mat = new THREE.MeshBasicMaterial({
      map: this.texManager.getPlayerTexture(player),
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    _mat4.copy(this.wallBaseMatrices[instanceId]);
    _mat4.decompose(_vec3A, _quatA, _vec3B);
    mesh.position.copy(_vec3A);
    mesh.quaternion.copy(_quatA);
    this.scene.add(mesh);

    const toCenter = new THREE.Vector3(-_vec3A.x, 0, -_vec3A.z).normalize();
    this.fallingPrints.push({
      mesh,
      material: mat,
      pos: _vec3A.clone(),
      vel: toCenter.multiplyScalar(1.3 + Math.random() * 1.1).add(new THREE.Vector3(0, 1.2, 0)),
      rot: new THREE.Euler().setFromQuaternion(_quatA),
      rotVel: new THREE.Vector3(1.6, 0.9, 1.2),
      swayPhase: Math.random() * Math.PI * 2,
      landed: false,
      age: 0,
      splashed: false,
    });
  }

  private stepSimulation() {
    const gl = this.renderer;
    const prevTarget = gl.getRenderTarget();

    // Two height-field steps per frame for crisp travelling ripples
    for (let s = 0; s < 2; s++) {
      const count = s === 0 ? Math.min(12, this.dropsQueue.length) : 0;
      this.simMaterial.uniforms.uPrev.value = this.simTargetA.texture;
      this.simMaterial.uniforms.uDropCount.value = count;
      for (let i = 0; i < count; i++) {
        (this.simMaterial.uniforms.uDrops.value as THREE.Vector4[])[i].copy(this.dropsQueue[i]);
      }
      gl.setRenderTarget(this.simTargetB);
      gl.render(this.simScene, this.simCam);
      const tmp = this.simTargetA;
      this.simTargetA = this.simTargetB;
      this.simTargetB = tmp;
    }
    this.dropsQueue.length = 0;

    // Render underwater scene into refraction texture
    gl.setRenderTarget(this.underTarget);
    gl.clear();
    gl.render(this.underScene, this.orthoCam);
    gl.setRenderTarget(prevTarget);

    this.waterMaterial.uniforms.uHeightMap.value = this.simTargetA.texture;
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = Math.min(50, Math.max(4, now - this.lastFrameTime));
    this.lastFrameTime = now;
    const dt = rawDt / 1000;

    // Adaptive pixel ratio guard for sluggish GPUs
    this.smoothDt = this.smoothDt * 0.94 + rawDt * 0.06;
    this.frameCount++;
    if (!this.isSoftwareGl && this.frameCount % 90 === 0 && this.smoothDt > 26 && this.currentPixelRatio > 1) {
      this.currentPixelRatio = Math.max(1, this.currentPixelRatio - 0.4);
      this.renderer.setPixelRatio(this.currentPixelRatio);
    }

    // Time progression
    this.sharedUniforms.uTime.value += dt;
    const t = this.sharedUniforms.uTime.value;

    // Ease scroll & time-of-day
    this.scrollSmooth = this.reducedMotion
      ? this.scrollTarget
      : THREE.MathUtils.damp(this.scrollSmooth, this.scrollTarget, 5, dt);
    this.todSmooth = THREE.MathUtils.damp(this.todSmooth, this.todTarget, 2.2, dt);

    const night = THREE.MathUtils.clamp((this.todSmooth - 0.66) / 0.2, 0, 1);
    const dusk = THREE.MathUtils.clamp(1 - Math.abs(this.todSmooth - 0.66) / 0.24, 0, 1);
    sampleLightColor(this.todSmooth, this.sharedUniforms.uLightColor.value);
    this.sharedUniforms.uNight.value = night;
    this.sharedUniforms.uDusk.value = dusk;
    this.fireflyMat.uniforms.uTime.value = t;
    this.fireflyMat.uniforms.uNight.value = night;

    // Dim factor while spotlight open
    const targetDim = this.spotlightActive ? 0.3 : 1.0;
    this.sharedUniforms.uDim.value = THREE.MathUtils.damp(this.sharedUniforms.uDim.value, targetDim, 6, dt);

    const isDown = this.scrollSmooth > 0.05;
    const isPond = this.scrollSmooth > 0.93;
    const pondness = THREE.MathUtils.clamp((this.scrollSmooth - 0.8) / 0.18, 0, 1);
    this.callbacks.onScrollState(this.scrollSmooth, isDown, isPond);

    // Stillness tracking
    if (isPond && !this.spotlightActive) {
      this.stillSeconds = (now - this.lastActivityTime) / 1000;
      const targetClarity = THREE.MathUtils.clamp((this.stillSeconds - 0.8) / 3.0, 0, 1);
      this.sharedUniforms.uClarity.value = THREE.MathUtils.damp(this.sharedUniforms.uClarity.value, targetClarity, 2.4, dt);
      if (this.frameCount % 12 === 0) {
        this.callbacks.onStillnessChange(Math.floor(this.stillSeconds), this.longestStill);
      }
      if (this.stillSeconds > 6 && !this.stillTipShown) {
        this.stillTipShown = true;
        this.callbacks.onTipChange('رائع. يصفو الماء وتقترب الأسماك عندما تهدأ.');
      }
    } else {
      this.sharedUniforms.uClarity.value = THREE.MathUtils.damp(this.sharedUniforms.uClarity.value, 0, 2, dt);
    }

    // Audio sync
    this.sound.setState(
      this.rainOn,
      night,
      pondness,
      this.spotlightActive && this.spotlightPlayer ? this.spotlightPlayer.soundLayer : null,
    );

    // Rain drops (~38/sec)
    if (this.rainOn) {
      this.rainAccum += dt * 38;
      while (this.rainAccum >= 1) {
        this.rainAccum -= 1;
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * (POND_RADIUS - 0.3);
        this.addRipple(Math.cos(a) * r, Math.sin(a) * r, 0.02 + Math.random() * 0.015, 0.065);
      }
    }

    // Corkscrew camera descent
    const k = smoothstep(this.scrollSmooth);
    const open = 1 - k;
    const isPortrait = window.innerWidth < window.innerHeight || window.innerWidth <= 820;
    const restHeight = isPortrait ? THREE.MathUtils.clamp(16.5 - (window.innerWidth / window.innerHeight) * 2.5, 12.5, 18.5) : 12.0;
    const camY = THREE.MathUtils.lerp(restHeight, 33.0, open);

    this.pointerParallax.x = THREE.MathUtils.damp(this.pointerParallax.x, this.pointerNdc.x * 0.45, 3, dt);
    this.pointerParallax.y = THREE.MathUtils.damp(this.pointerParallax.y, this.pointerNdc.y * 0.35, 3, dt);

    if (this.reducedMotion) {
      this.camera.position.set(0, camY, 0.6);
      this.camera.up.set(0, 0, -1);
      this.camera.lookAt(0, 0, 0);
    } else {
      const horizR = open * 3.4;
      const horizA = open * 5.2 * 0.8 + 2.2;
      this.camera.position.set(
        Math.cos(horizA) * horizR + this.pointerParallax.x,
        camY,
        Math.sin(horizA) * horizR + 0.55 - this.pointerParallax.y,
      );
      const roll = open * 5.2;
      this.camera.up.set(Math.sin(roll), 0, -Math.cos(roll)).normalize();
      this.camera.lookAt(Math.cos(horizA + 1.2) * open * 0.9, 0, Math.sin(horizA + 1.2) * open * 0.9);
    }

    // Update wall hover spring decay
    let hoverDirty = false;
    for (let i = 0; i < WALL_COUNT; i++) {
      if (this.wallHoverValues[i] > 0.002) {
        this.wallHoverValues[i] = Math.max(0, this.wallHoverValues[i] - dt * 2.4);
        hoverDirty = true;
      }
    }
    if (hoverDirty) this.wallHoverAttr.needsUpdate = true;

    // Update falling wall prints
    for (let i = this.fallingPrints.length - 1; i >= 0; i--) {
      const fp = this.fallingPrints[i];
      fp.age += dt;
      if (!fp.landed) {
        fp.vel.y -= 7.2 * dt;
        fp.vel.x += Math.sin(t * 4.5 + fp.swayPhase) * 0.5 * dt;
        fp.pos.addScaledVector(fp.vel, dt);
        fp.rot.x += fp.rotVel.x * dt;
        fp.rot.y += fp.rotVel.y * dt;
        fp.rot.z += fp.rotVel.z * dt;
        if (fp.pos.y <= 0.06) {
          fp.pos.y = 0.06;
          fp.landed = true;
          fp.age = 0;
          fp.rot.x = -Math.PI / 2;
          fp.rot.z = 0;
          if (!fp.splashed) {
            fp.splashed = true;
            this.addRipple(fp.pos.x, fp.pos.z, 0.05, 0.16);
            this.sound.playPlop(0.8);
          }
        }
      } else {
        fp.pos.y = 0.05 + Math.sin(t * 1.4 + fp.swayPhase) * 0.015;
        if (fp.age > 5) {
          const fade = 1 - Math.min(1, (fp.age - 5) / 2);
          fp.material.opacity = fade;
          fp.pos.y -= dt * 0.08;
          if (fp.age > 7) {
            this.scene.remove(fp.mesh);
            fp.mesh.geometry.dispose();
            fp.material.dispose();
            this.fallingPrints.splice(i, 1);
            continue;
          }
        }
      }
      fp.mesh.position.copy(fp.pos);
      fp.mesh.rotation.copy(fp.rot);
    }

    // Update koi AI
    this.pointerSpeed *= Math.pow(0.08, dt);
    this.koiList.forEach((k, idx) => {
      k.wobblePhase += dt * (1.2 + idx * 0.06);
      let steerX = Math.cos(k.angle + Math.sin(k.wobblePhase) * 0.55) * 0.5;
      let steerZ = Math.sin(k.angle + Math.sin(k.wobblePhase) * 0.55) * 0.5;
      k.targetSpeed = 0.72 + (idx % 3) * 0.12;

      // Stay inside pond circle
      const dCenter = k.pos.length();
      if (dCenter > 4.4) {
        steerX -= (k.pos.x / dCenter) * 1.8;
        steerZ -= (k.pos.y / dCenter) * 1.8;
      }

      // Separate from peers
      for (const other of this.koiList) {
        if (other === k) continue;
        const dx = k.pos.x - other.pos.x;
        const dz = k.pos.y - other.pos.y;
        const dd = Math.hypot(dx, dz);
        if (dd < 1.1 && dd > 0.001) {
          steerX += (dx / dd) * (1.1 - dd) * 1.6;
          steerZ += (dz / dd) * (1.1 - dd) * 1.6;
        }
      }

      // Chase nearest food pellet
      let nearestPellet: Pellet | null = null;
      let minPd = 99;
      for (const p of this.pellets) {
        if (!p.alive) continue;
        const pd = k.pos.distanceTo(p.pos);
        if (pd < minPd) {
          minPd = pd;
          nearestPellet = p;
        }
      }
      if (nearestPellet) {
        const dx = nearestPellet.pos.x - k.pos.x;
        const dz = nearestPellet.pos.y - k.pos.y;
        steerX += (dx / Math.max(0.05, minPd)) * 3.8;
        steerZ += (dz / Math.max(0.05, minPd)) * 3.8;
        k.targetSpeed = 2.05;
        if (minPd < 0.35) {
          nearestPellet.alive = false;
          this.scene.remove(nearestPellet.mesh);
          this.addRipple(nearestPellet.pos.x, nearestPellet.pos.y, 0.025, 0.09);
          this.sound.playPlop(1.55);
        }
      } else if (this.pointerOverPond) {
        const dx = k.pos.x - this.pointerPond.x;
        const dz = k.pos.y - this.pointerPond.z;
        const dp = Math.hypot(dx, dz);
        if (this.pointerSpeed > 0.7 && dp < 2.0 && dp > 0.001) {
          // Dart away from fast pointer
          steerX += (dx / dp) * 4.2;
          steerZ += (dz / dp) * 4.2;
          k.targetSpeed = 2.3;
        } else if (this.stillSeconds > 2.5 && dp > 0.45) {
          // Drift calmly toward still pointer
          steerX -= (dx / dp) * 1.6;
          steerZ -= (dz / dp) * 1.6;
          k.targetSpeed = 0.85;
        }
      }

      const desiredAngle = Math.atan2(steerZ, steerX);
      let diff = desiredAngle - k.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      k.angle += diff * Math.min(1, dt * 3.4);
      k.speed = THREE.MathUtils.damp(k.speed, k.targetSpeed, 3.0, dt);

      k.pos.x += Math.cos(k.angle) * k.speed * dt;
      k.pos.y += Math.sin(k.angle) * k.speed * dt;
      k.mesh.position.set(k.pos.x, -0.06, k.pos.y);
      k.mesh.rotation.y = -k.angle;
      k.shadow.position.set(k.pos.x + 0.14, -0.24, k.pos.y + 0.14);
      k.shadow.rotation.y = -k.angle;

      k.material.uniforms.uTime.value = t;
      k.material.uniforms.uSpeed.value = k.speed;
    });

    // Clean eaten pellets
    for (let i = this.pellets.length - 1; i >= 0; i--) {
      if (!this.pellets[i].alive) this.pellets.splice(i, 1);
    }

    // Update lilies
    for (const l of this.lilyList) {
      // Soft spring to anchor home
      l.vel.x += (l.home.x - l.pos.x) * 1.2 * dt;
      l.vel.y += (l.home.y - l.pos.y) * 1.2 * dt;
      if (this.pointerOverPond) {
        const dx = l.pos.x - this.pointerPond.x;
        const dz = l.pos.y - this.pointerPond.z;
        const dd = Math.hypot(dx, dz);
        if (dd < l.radius + 0.5 && dd > 0.001) {
          l.vel.x += (dx / dd) * 1.6 * dt;
          l.vel.y += (dz / dd) * 1.6 * dt;
        }
      }
      l.vel.multiplyScalar(Math.pow(0.25, dt));
      l.pos.addScaledVector(l.vel, dt);
      const bob = Math.sin(t * 1.1 + l.phase) * 0.01;
      l.pad.position.set(l.pos.x, 0.025 + bob, l.pos.y);
      l.shadow.position.set(l.pos.x + 0.14, -0.22, l.pos.y + 0.14);
      if (l.flower) {
        l.flower.position.set(l.pos.x, 0.055 + bob, l.pos.y);
      }
    }

    // Update floating flagship player cards
    for (let i = 0; i < this.floatingCards.length; i++) {
      const fc = this.floatingCards[i];
      if (fc.kept || (this.spotlightActive && this.spotlightCardIndex === i)) continue;

      if (this.draggingCardIndex !== i) {
        fc.vel.x += (fc.home.x - fc.pos.x) * 0.55 * dt;
        fc.vel.y += (fc.home.y - fc.pos.y) * 0.55 * dt;

        // Repel from neighboring floating cards
        for (let j = 0; j < this.floatingCards.length; j++) {
          if (i === j || this.floatingCards[j].kept) continue;
          const other = this.floatingCards[j];
          const dx = fc.pos.x - other.pos.x;
          const dz = fc.pos.y - other.pos.y;
          const dd = Math.hypot(dx, dz);
          if (dd < 2.1 && dd > 0.001) {
            fc.vel.x += (dx / dd) * (2.1 - dd) * 1.4 * dt;
            fc.vel.y += (dz / dd) * (2.1 - dd) * 1.4 * dt;
          }
        }

        // Fast pointer gently nudges floating cards
        if (this.pointerOverPond && this.pointerSpeed > 0.6) {
          const dx = fc.pos.x - this.pointerPond.x;
          const dz = fc.pos.y - this.pointerPond.z;
          const dd = Math.hypot(dx, dz);
          if (dd < 1.6 && dd > 0.001) {
            fc.vel.x += (dx / dd) * 2.2 * dt;
            fc.vel.y += (dz / dd) * 2.2 * dt;
          }
        }

        fc.vel.multiplyScalar(Math.pow(0.18, dt));
        fc.pos.addScaledVector(fc.vel, dt);
        const dc = fc.pos.length();
        if (dc > POND_RADIUS - 1.05) {
          fc.pos.multiplyScalar((POND_RADIUS - 1.05) / dc);
        }
      }

      const targetHover = this.hoveredCardIndex === i ? 1 : 0;
      fc.hover = THREE.MathUtils.damp(fc.hover, targetHover, 8, dt);
      fc.material.uniforms.uHover.value = fc.hover;
      const scale = 1 + fc.hover * 0.06;
      const bob = Math.sin(t * 0.9 + i * 1.3) * 0.015;
      fc.mesh.position.set(fc.pos.x, 0.06 + bob + fc.hover * 0.12, fc.pos.y);
      fc.mesh.scale.set(scale, 1, scale);
      fc.shadow.position.set(fc.pos.x + 0.12, -0.2, fc.pos.y + 0.12);
    }

    // Update float cursor, curved rod & fishing line
    if (this.pointerOverPond && pondness > 0.7 && !this.spotlightActive) {
      this.floatTarget.set(this.pointerPond.x, 0.04, this.pointerPond.z);
    } else {
      this.floatTarget.set(1.2 + Math.cos(t * 0.55) * 0.45, 0.04, 0.65 + Math.sin(t * 0.42) * 0.32);
    }
    this.floatPos.lerp(this.floatTarget, Math.min(1, dt * 11));
    this.floatGroup.position.set(this.floatPos.x, 0.04 + Math.sin(t * 3.0) * 0.012, this.floatPos.z);
    const fScale = this.hoveredCardIndex >= 0 ? 1.48 : 1.0;
    this.floatGroup.scale.setScalar(THREE.MathUtils.damp(this.floatGroup.scale.x, fScale, 9, dt));

    // Update rod curve & line
    const rodEndX = THREE.MathUtils.clamp(-0.2 + this.floatPos.x * 0.28, -0.8, 1.4);
    const rodEndZ = THREE.MathUtils.clamp(0.2 + this.floatPos.z * 0.22, -1.2, 1.5);
    const rodEndY = this.spotlightActive ? 0.42 : 0.85;
    this.rodTipWorld.set(rodEndX, rodEndY, rodEndZ);

    const newCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-1.35, 0.45, 0.2),
      new THREE.Vector3((rodEndX - 1.35) * 0.45, 1.25, rodEndZ * 0.4),
      this.rodTipWorld,
    );
    const oldGeo = this.rodMesh.geometry;
    this.rodMesh.geometry = new THREE.TubeGeometry(newCurve, 12, 0.025, 5, false);
    oldGeo.dispose();

    const linePts = [
      this.rodTipWorld,
      new THREE.Vector3(
        (this.rodTipWorld.x + this.floatPos.x) * 0.5,
        Math.min(this.rodTipWorld.y, this.floatPos.y) + 0.14,
        (this.rodTipWorld.z + this.floatPos.z) * 0.5,
      ),
      this.spotlightActive ? this.spotlightMesh.position : this.floatPos,
    ];
    this.lineMesh.geometry.setFromPoints(linePts);

    // Update spotlight card animation when held
    if (this.spotlightActive) {
      this.spotlightProgress = this.reducedMotion
        ? 1
        : Math.min(1, this.spotlightProgress + dt * 0.9);
      const ease = 1 - Math.pow(1 - this.spotlightProgress, 3);
      const distFront = 5.0;
      const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
      const visH = 2 * Math.tan(fovRad * 0.5) * distFront;
      const visW = visH * this.camera.aspect;

      const isPort = window.innerWidth <= 820 || window.innerWidth < window.innerHeight;
      let targetW: number;
      let offsetX: number;
      let offsetY: number;
      if (isPort) {
        targetW = visW * 0.88;
        offsetX = 0;
        offsetY = visH * 0.19;
      } else {
        targetW = Math.min(visW * 0.54, (visH * 0.72) / (9 / 16));
        // On RTL Arabic layout, place the big photo card on the RIGHT so the text panel sits cleanly on the LEFT
        offsetX = visW * 0.19;
        offsetY = visH * 0.03;
      }

      _vec3A.set(0, 0, -distFront).applyQuaternion(this.camera.quaternion).add(this.camera.position);
      _vec3B.set(offsetX, offsetY, 0).applyQuaternion(this.camera.quaternion);
      _vec3C.copy(_vec3A).add(_vec3B);

      this.spotlightMesh.position.lerpVectors(this.spotlightFromPos, _vec3C, ease);
      _quatB.copy(this.camera.quaternion);
      this.spotlightMesh.quaternion.slerpQuaternions(this.spotlightFromQuat, _quatB, ease);

      // Gentle tilt following pointer once up
      if (ease > 0.85) {
        this.spotlightMesh.rotateY(this.pointerNdc.x * 0.09);
        this.spotlightMesh.rotateX(-this.pointerNdc.y * 0.06);
      }

      const s = THREE.MathUtils.lerp(this.spotlightFromScale, targetW, ease);
      this.spotlightMesh.scale.set(s, s, 1);

      this.spotlightMaterial.uniforms.uTime.value = t;
      this.spotlightMaterial.uniforms.uBend.value = Math.sin(ease * Math.PI);
      this.spotlightMaterial.uniforms.uEffectStrength.value = THREE.MathUtils.clamp((ease - 0.3) / 0.7, 0, 1);
      this.spotlightWetStrength = Math.max(0, this.spotlightWetStrength - dt * 1.1);
      this.spotlightMaterial.uniforms.uWetUv.value.copy(this.spotlightWetUv);
      this.spotlightMaterial.uniforms.uWetStrength.value = this.spotlightWetStrength;

      if (ease >= 0.65 && !this.spotlightShownFired && this.spotlightPlayer) {
        this.spotlightShownFired = true;
        this.callbacks.onFocusChange(this.spotlightPlayer, true, this.keptIds.has(this.spotlightPlayer.id));
      }
    }

    // Step height-field & render underwater texture
    this.stepSimulation();

    // Render main frame
    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) return;
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(this.tick, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('scroll', this.boundScroll);
    window.removeEventListener('pointermove', this.boundPointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    window.removeEventListener('keydown', this.boundKeyDown);

    this.sound.dispose();
    this.texManager.dispose();
    this.simTargetA.dispose();
    this.simTargetB.dispose();
    this.underTarget.dispose();
    this.pelletGeo.dispose();
    this.pelletMat.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
