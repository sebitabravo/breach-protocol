/**
 * Three.js renderer for SECTOR_01: instanced arena, pooled enemy meshes, a
 * first-person viewmodel, an FX pool and camera smoothing. The simulation
 * (S8) owns all game truth; this module only visualises snapshots and events.
 * It is a thin facade: arena, viewmodel, camera rig, textures and themes live
 * in their own modules.
 *
 * Note on MSAA: the browser fixes the canvas `antialias` flag at context
 * creation, before the first `setQuality`, so it is on for every preset. It
 * smooths whatever is drawn straight to the canvas: the whole frame on `low`,
 * and the weapon pass on medium and high, whose world gets its samples from the
 * composer target (docs/adr/0004-bloom-postprocessing.md).
 *
 * Draw calls: `info.autoReset` is off and the facade resets it once per frame,
 * so `calls` covers every pass (shadow map, scene, bloom, grade). Medium and
 * high fold tone mapping into the grade; there is no separate output quad.
 */
import * as THREE from 'three';
import { arenaBoxes } from '../world/layout';
import { SOLID_KIND, type MapData } from '../world/map';
import type { Snapshot, WorldEvent } from '../wasm/bridge';
import { EVT, WEAPON } from '../wasm/protocol';
import { ArenaBuild } from './arena';
import { CameraRig } from './camera';
import { IndustrialEnvironment } from './environment';
import { ArenaSurfaces, SURFACE } from './surfaces';
import { EnemyPool } from './enemies';
import { FxPool, impactColour, impactFace, MuzzleFlash } from './fx';
import { FeedbackFx } from './feedback-fx';
import { LightVolume, SIDE } from './light-volume';
import { disposeModelMaps, loadModelMaps, type ModelFamily, type ModelMaps } from './models/model-material';
import { MuzzleLight } from './muzzle-light';
import { PoseInterpolator, type Pose } from './interp';
import { ObjectiveBeacon, objectiveOccluded } from './objective-beacon';
import type { ObjectiveClip } from './objective-projection';
import { PRESETS, MIN_RENDER_SCALE, playPixelRatio, resolveGfxPlan, type QualityName, type QualityPreset } from './presets';
import { sharedResolutionPolicy, type ResolutionDecision, type ResolutionPolicy } from '../core/resolution-policy';
import { postPlan, PostFx } from './postfx';
import { DebugOverlays } from './debug-overlays';

// Compatibilidad de import (P5): DebugOverlays y sus tipos viven en
// ./debug-overlays. Los consumidores existentes (ui/engineering, tests) siguen
// importando desde este módulo facade.
export { DebugOverlays } from './debug-overlays';
export type { OverlayKey, OverlayPlan, CameraReadout, PassCounts } from './debug-overlays';
import type { GfxOverrides } from '../core/settings';
import { lookFor, PALETTE, SUN_FROM, type ThemeLook } from './themes';
import { PLAYER } from '../core/constants';
import { aimFov, CAMERA_FOV } from '../core/optics';
import { VIEW_FOV, VIEW_NEAR, Viewmodel } from './viewmodel';
import { weaponObstruction } from './weapon-clearance';
import type { ViewMotion } from './weapon-motion';

export type { QualityName, QualityPreset } from './presets';

export interface Hooks {
  reducedMotion?: boolean;
  /** Sin destellos sobre la sala al disparar. */
  reduceFlashes?: boolean;
  /** Set false to use the licensed Kenney viewmodel fallback. */
  authoredViewmodel?: boolean;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

const ORBIT_INTERVAL = 1 / 8;
const FILL = 0.61;
const WEAPON_GLINT = 0.45;
/** Largo de la trazadora cuando el tiro no pega en nada: hacia el techo, que el núcleo no tiene como sólido. */
const MISS_RANGE = 40;
/** Cuánto queda de las luces en vivo cuando el sector ya tiene su luz horneada: la clave solo dibuja sombras. */
const KEY_SHARE = 0.34;
const FILL_SHARE = 0.05;
/** Escala de la luz horneada sobre el arma: su exposición se ajustó con las luces en vivo. */
const WEAPON_AMBIENT = 0.62;
const WEAPON_SIDE = 0.9;
/** Correr abre un poco la lente del mundo. La del arma no cambia: su encuadre está fijado. */
const RUN_WIDEN = 4;

/** Firma de renderBufferDirect; el probe de pases la envuelve (solo con el overlay `passes`). */
type RenderBufferDirectFn = THREE.WebGLRenderer['renderBufferDirect'];

export class Renderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly screenRoot: HTMLElement | null;
  private readonly compactTouch = globalThis.matchMedia?.('(pointer: coarse) and (max-width: 959px)');
  private readonly hooks: Hooks;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly viewScene = new THREE.Scene();
  private readonly viewCamera = new THREE.PerspectiveCamera(VIEW_FOV, 1, VIEW_NEAR, 12);
  private readonly viewFlash = new MuzzleFlash(this.viewScene, true);
  private readonly viewHemi = new THREE.HemisphereLight();
  private readonly viewKey = new THREE.DirectionalLight();
  private readonly viewFill = new THREE.DirectionalLight();
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly practicals = new THREE.Group();
  /** Fogonazo sobre la sala y sobre el arma. Fija en la escena: cambiar su intensidad no recompila. */
  private readonly shotLight = new THREE.PointLight(0xffb070, 0, 7.5, 2);
  private readonly weaponLight = new THREE.PointLight(0xb9dfff, WEAPON_GLINT, 2.2, 2);
  private readonly shotTone = { cold: new THREE.Color(0xb9dfff), hot: new THREE.Color(0xffb070) };
  private readonly blaze = new MuzzleLight();
  private readonly fog = new THREE.FogExp2(PALETTE.bg, 0);
  private readonly fx: FxPool;
  private readonly feedback = new FeedbackFx(this.scene);
  private readonly rig = new CameraRig();
  private readonly viewmodel: Viewmodel;
  private sector: ArenaBuild | null = null;
  private solids: MapData['solids'] = [];
  private elapsed = 0;
  private orbitDirty = true;
  private orbitTime = 0;
  private drawingOrbit = false;

  private renderer: THREE.WebGLRenderer | null = null;
  private postfx: PostFx | null = null;
  private readonly environment = new IndustrialEnvironment();
  private readonly surfaces = new ArenaSurfaces();
  private readonly modelMaps: ModelMaps[] = [];
  private readonly light = new LightVolume();
  /** Irradiancia donde está el jugador, para el arma. */
  private readonly ambient = new Float32Array(18);
  private readonly sunProbe = new THREE.Vector3();
  private sunBlockers: MapData['solids'] = [];
  private sunShare = 1;
  private readonly tone = new THREE.Color();
  private look: ThemeLook = lookFor('control');
  private assetsStarted = false;
  private claddingAsked = false;
  private programRevision = 0;
  private warmedRevision = -1;
  private passesNeedWarmup = true;
  private presetValue: QualityPreset = PRESETS.medium;
  /** Overrides por efecto del jugador (T5a); `syncSettingsUI` los emite vía setGfx. */
  private gfx: GfxOverrides = {
    gfxBloom: 'auto', gfxShadows: 'auto', gfxEnvironment: 'auto', gfxLights: 'auto', gfxMist: 'auto',
  };
  /** El HDRI termina de decodificar en async; sincroniza los intents de install/clear. */
  private hdriLoaded = false;
  private sectorId = -1;
  private dprValue = 1;
  private dprCap = Number.POSITIVE_INFINITY;
  private cssWidth = 1;
  private cssHeight = 1;
  /**
   * Dueño único de la decisión de resolución (P3): la política decide preset y
   * escala — y la razón — acá solo se aplica lo decidido. El renderer alimenta
   * su puerto con el intervalo real de rAF de cada frame de juego.
   */
  private readonly policy: ResolutionPolicy;
  /** performance.now() del draw anterior de juego; alimenta el controlador de escala. */
  private lastFrameAt = 0;
  /** Milisegundos entre dibujos que pide el tope de cuadros; 0 = sin tope. Lo fija `applySettings`. */
  drawIntervalMs = 0;
  private frameIndex = 0;
  private lastCalls = 0;
  private lastTriangles = 0;
  private lastWorldCalls = 0;
  private lastWorldTriangles = 0;
  private disposed = false;
  private contextLost = false;

  // --- camera interpolation state -----------------------------------------
  private readonly interp = new PoseInterpolator();
  private readonly poseIn: Pose = { px: 0, py: 0, pz: 0, yaw: 0, pitch: 0 };
  private readonly poseOut: Pose = { px: 0, py: 0, pz: 0, yaw: 0, pitch: 0 };

  private readonly enemies: EnemyPool;
  readonly objective = new ObjectiveBeacon(this.scene);
  readonly objectiveClip: ObjectiveClip = { x: 0, y: 0, z: 0, w: 0, occluded: false };
  private readonly markerClip = new THREE.Vector4();
  private nodes: MapData['nodes'] = [];
  /** Overlays de engineering (T5e): se construyen perezosos y no agregan nada hasta que se encienden. */
  readonly debug = new DebugOverlays(this.scene);
  private passProbeDirect: RenderBufferDirectFn | null = null;
  private readonly passProbe: RenderBufferDirectFn = (camera, scene, geometry, material, object, group) => {
    // Clasifica CADA draw call por su pase real: el target del mapa de sombras,
    // la escena del mundo, la escena del viewmodel o los quads del composer
    // (bloom/grade). Test de bajo costo: una comparación por pase sobre la
    // información que ya maneja el renderer; solo existe mientras el panel lee
    // `passes` (telemetry + overlay encendido).
    const counts = this.debug.passes;
    const target = this.renderer?.getRenderTarget();
    if (target !== null && target === this.dirLight.shadow.map) counts.shadow += 1;
    else if (scene === this.scene) counts.world += 1;
    else if (scene === this.viewScene) counts.viewmodel += 1;
    else counts.composer += 1;
    this.passProbeDirect?.(camera, scene, geometry, material, object, group);
  };

  // --- preallocated scratch (never allocate per frame) ---------------------
  private readonly tmpVec = new THREE.Vector3();
  private readonly impactPoint = new THREE.Vector3();
  private readonly impactNormal = new THREE.Vector3();
  private readonly shotOrigin = new THREE.Vector3();
  private readonly shotEnd = new THREE.Vector3();
  private readonly ejectPosition = new THREE.Vector3();
  private readonly ejectVelocity = new THREE.Vector3();
  private readonly muzzleWorld = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly viewToWorld = new THREE.Matrix4();
  private readonly lensCorrection = new THREE.Matrix4();
  private readonly motion: ViewMotion = {
    yaw: 0, pitch: 0, stride: 0, pace: 0, landing: 0, sprinting: false, reduced: false,
  };

  constructor(canvas: HTMLCanvasElement, hooks?: Hooks) {
    this.canvas = canvas;
    this.screenRoot = canvas.closest<HTMLElement>('#app');
    this.hooks = hooks ?? {};

    this.scene.background = new THREE.Color(PALETTE.bg);
    // Theme fog separates the midground from the darker enclosure; cryo is denser.
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.05, 120);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // Cool ceiling key plus a soft bounce; practical reflection shapes come from IBL.
    this.hemiLight = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, 1.05);
    this.scene.add(this.hemiLight);
    this.dirLight = new THREE.DirectionalLight(PALETTE.sun, 2.3);
    this.dirLight.position.set(...SUN_FROM);
    this.dirLight.shadow.camera.left = -24;
    this.dirLight.shadow.camera.right = 24;
    this.dirLight.shadow.camera.top = 24;
    this.dirLight.shadow.camera.bottom = -24;
    this.dirLight.shadow.camera.near = 1;
    this.dirLight.shadow.camera.far = 60;
    this.dirLight.shadow.mapSize.set(2048, 2048);
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.035;
    this.dirLight.shadow.autoUpdate = false;
    this.dirLight.shadow.needsUpdate = true;
    this.scene.add(this.dirLight);
    this.fillLight = new THREE.DirectionalLight(PALETTE.fill, FILL);
    this.fillLight.position.set(10, 3.5, -9);
    this.scene.add(this.fillLight);
    // Low service accents and a soft key on the concrete riser (Control only).
    for (const x of [-5.7, 5.7]) {
      const practical = new THREE.PointLight(0xff994e, 19, 8.5, 2);
      practical.position.set(x, 1.04, 5.1);
      this.practicals.add(practical);
    }
    const riser = new THREE.PointLight(0xa9e3ff, 31, 9, 2);
    riser.position.set(0.2, 3.4, 5.0);
    this.practicals.add(riser);
    this.scene.add(this.practicals);
    // dedicated viewmodel light, parented to the camera so the gun is always
    // readable regardless of where the arena lights happen to be. Low
    // intensity + dark albedo: the gun must sit BELOW the HUD (~#232b33) and
    // never be the brightest object in the frame.
    this.weaponLight.position.set(-0.24, 0.25, -0.71);
    this.viewCamera.add(this.weaponLight);
    this.scene.add(this.shotLight);
    this.viewKey.position.copy(this.dirLight.position);
    this.viewFill.position.copy(this.fillLight.position);
    this.viewFill.intensity = this.fillLight.intensity;
    this.viewScene.add(this.viewCamera, this.viewHemi, this.viewKey, this.viewFill);
    this.applyViewLights(lookFor('control'));

    this.fx = new FxPool(this.scene, this.presetValue.particles);
    const useAuthored = this.hooks.authoredViewmodel ?? new URLSearchParams(window.location.search).get('viewmodel') !== 'kenney';
    this.viewmodel = new Viewmodel(this.viewCamera, useAuthored);
    this.enemies = new EnemyPool(this.scene);
    this.policy = sharedResolutionPolicy();

    this.resize();
  }

  /** Creates the WebGL context eagerly; throws if the browser refuses. */
  init(): void {
    this.ensureRenderer();
  }

  get isContextLost(): boolean {
    return this.contextLost;
  }

  /** Switch quality preset; `dprCap` clamps the device pixel ratio. */
  setQuality(preset: QualityName, dprCap?: number): void {
    const p = PRESETS[preset] ?? PRESETS.medium;
    if (this.presetValue !== p) this.invalidateArenaPasses();
    this.presetValue = p;
    const size = shadowMapSize(p.name);
    if (this.dirLight.shadow.mapSize.x !== size) {
      this.dirLight.shadow.mapSize.set(size, size);
      this.dirLight.shadow.dispose();
      this.dirLight.shadow.map = null;
      this.dirLight.shadow.mapPass = null;
    }
    // El tamaño del shadow map es del preset; el override solo activa/desactiva el pase.
    this.applyShadows(resolveGfxPlan(p, this.gfx).shadows);
    this.sector?.setQuality(p.name);
    this.dprCap = dprCap ?? Number.POSITIVE_INFINITY;
    this.fx.setBudget(p.particles);
    // Un preset (baja del controlador o cambio manual) ya es un cambio de costo:
    // la escala vuelve a su techo para no acumular doble castigo sobre el nuevo,
    // y el ciclo de recorte arranca limpio en el presupuesto del preset nuevo.
    this.setAdaptiveScale(1);
    this.resize();
  }

  /**
   * Fija el factor adaptativo desde afuera (driver externo, futuro toggle del jugador).
   * La escala se fija en la política: la decisión siguiente parte de ahí.
   */
  setAdaptiveScale(scale: number): void {
    const s = Number.isFinite(scale) ? Math.min(1, Math.max(MIN_RENDER_SCALE, scale)) : 1;
    this.policy.resetScale(s);
    this.applyAdaptiveScale();
  }

  /** Factor adaptativo vigente (1 = presupuesto completo): lo lee el panel de engineering. */
  get renderScale(): number {
    return this.policy.scale;
  }

  /** Última decisión del dueño único de resolución (preset + escala + razón): la lee el panel. */
  get resolution(): ResolutionDecision {
    return this.policy.decision;
  }

  /**
   * Parche de overrides gráficos por efecto (T5a). El formulario lo emite con
   * los cinco estados actuales tras cada ajuste; aplicar es idempotente.
   */
  setGfx(patch: Partial<GfxOverrides>): void {
    const next = { ...this.gfx, ...patch };
    if (next.gfxBloom === this.gfx.gfxBloom && next.gfxShadows === this.gfx.gfxShadows
      && next.gfxEnvironment === this.gfx.gfxEnvironment && next.gfxLights === this.gfx.gfxLights
      && next.gfxMist === this.gfx.gfxMist) return;
    this.gfx = next;
    this.invalidateArenaPasses();
    this.applyGfx();
  }

  /** Re-aplica el plan de efectos resuelto contra el preset vigente. Idempotente. */
  private applyGfx(): void {
    const plan = resolveGfxPlan(this.presetValue, this.gfx);
    this.applyShadows(plan.shadows);
    this.applyEnvironment();
    this.applyPracticals();
    this.applyMist();
    this.postfx?.configure(this.presetValue.name, this.dprValue, this.cssWidth, this.cssHeight, this.gfx.gfxBloom);
    this.orbitDirty = true;
  }

  get preset(): QualityPreset {
    return this.presetValue;
  }

  /** Plan de postprocesado resuelto del frame actual; lo lee el panel de engineering. */
  get postFxPlan(): { bloom: boolean; composer: boolean; msaaSamples: number } {
    return {
      ...postPlan(this.presetValue.name, this.gfx.gfxBloom),
      composer: this.postfx?.usesComposer ?? false,
    };
  }

  get dpr(): number {
    return this.dprValue;
  }

  /** renderer.info.render.calls of the last frame. */
  get calls(): number {
    return this.lastCalls;
  }

  /** renderer.info.render.triangles of the last frame. */
  get triangles(): number {
    return this.lastTriangles;
  }

  /** World plus its shadow/composer draws; foreground is reported separately. */
  get worldCalls(): number { return this.lastWorldCalls; }
  get worldTriangles(): number { return this.lastWorldTriangles; }
  get viewCalls(): number { return this.lastCalls - this.lastWorldCalls; }
  get viewTriangles(): number { return this.lastTriangles - this.lastWorldTriangles; }

  /** Honour devicePixelRatio + current CSS size; call on resize/orientation. */
  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w > 0 && h > 0) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.viewCamera.aspect = this.camera.aspect;
      this.viewCamera.updateProjectionMatrix();
      this.syncLens();
      this.viewmodel.setAspect(this.viewCamera.aspect);
      this.cssWidth = w;
      this.cssHeight = h;
    }
    this.orbitDirty = true;
    // Cap the canvas itself too: the output pass still writes every canvas pixel.
    this.dprValue = this.computeDpr();
    const r = this.renderer;
    if (r) {
      r.setPixelRatio(this.dprValue);
      if (w > 0 && h > 0) r.setSize(w, h, false);
      this.postfx?.configure(this.presetValue.name, this.dprValue, this.cssWidth, this.cssHeight, this.gfx.gfxBloom);
    }
  }

  /** At an equal eye depth the world lens needs a wider XY offset to hit the
   * exact pixel of the narrower foreground lens (tracers/casings). */
  private syncLens(): void {
    const ratio = this.viewCamera.projectionMatrix.elements[5] / this.camera.projectionMatrix.elements[5];
    this.lensCorrection.makeScale(ratio, ratio, 1);
  }

  private setWorldFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) < 0.005) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.syncLens();
  }

  /** DPR efectivo del preset vigente, incluido el recorte decidido por la política. */
  private computeDpr(): number {
    return playPixelRatio(this.presetValue, this.cssWidth, this.cssHeight, this.dprCap, window.devicePixelRatio || 1, this.policy.scale);
  }

  /** Re-aplica solo el DPR (y el target del composer) tras un cambio de escala, sin resize completo. */
  private applyAdaptiveScale(): void {
    const dpr = this.computeDpr();
    if (dpr === this.dprValue) return;
    this.dprValue = dpr;
    const r = this.renderer;
    if (r) {
      r.setPixelRatio(dpr);
      this.postfx?.configure(this.presetValue.name, dpr, this.cssWidth, this.cssHeight, this.gfx.gfxBloom);
    }
    this.orbitDirty = true;
  }

  get arenaProgramsReady(): boolean {
    return this.warmedRevision === this.programRevision;
  }

  private invalidateArenaPasses(): void {
    this.programRevision += 1;
    this.passesNeedWarmup = true;
  }

  /** Link the current world and foreground, including objects hidden in the orbit. */
  async warmArena(): Promise<boolean> {
    const r = this.ensureRenderer();
    const parallel = r.extensions.has('KHR_parallel_shader_compile');
    const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    while (!this.arenaProgramsReady && !this.disposed && !this.contextLost) {
      const revision = this.programRevision;
      await this.postfx?.compileWorld(parallel);
      if (!parallel) await yieldToBrowser();
      if (this.disposed || this.contextLost) break;
      // Three's compile walk includes hidden meshes: all weapons, flash and pooled variants.
      if (parallel) await r.compileAsync(this.viewScene, this.viewCamera);
      else {
        r.compile(this.viewScene, this.viewCamera);
        await yieldToBrowser();
      }
      if (this.disposed || this.contextLost) break;
      if (revision !== this.programRevision) continue;
      // Shadow and fullscreen-pass materials aren't part of Three's scene walk.
      // Streamed textures invalidate scene programs, not these passes.
      if (this.passesNeedWarmup) this.postfx?.warmPasses();
      this.passesNeedWarmup = false;
      this.warmedRevision = revision;
      this.orbitDirty = true;
    }
    return this.arenaProgramsReady && !this.disposed && !this.contextLost;
  }

  /** Menu/loading camera: slow orbit over the arena. */
  renderOrbit(dt: number): void {
    const screen = this.screenRoot?.dataset.screen;
    if (this.contextLost || screen === 'boot') return;
    const r = this.ensureRenderer();
    const animated = !this.hooks.reducedMotion && (screen === 'menu' || screen === 'calibrate' || !screen);
    this.orbitTime += dt;
    if (this.drawingOrbit && !this.orbitDirty && (!animated || this.orbitTime < ORBIT_INTERVAL)) return;
    this.drawingOrbit = true;
    this.orbitDirty = false;
    this.elapsed += this.orbitTime;
    this.setWorldFov(CAMERA_FOV);
    this.rig.orbit(this.camera, animated ? Math.min(this.orbitTime, 0.125) : 0);
    this.orbitTime = 0;
    this.viewmodel.hide();
    this.viewFlash.hide();
    this.enemies.hide();
    this.sector?.updateRobotContacts(null, 0);
    this.objective.hide();
    this.sector?.terminals?.update(this.camera, this.elapsed, dt, !!this.hooks.reducedMotion);
    this.fx.update(dt);
    this.feedback.update(dt, this.camera, !!this.hooks.reducedMotion);
    this.settleLight(dt);
    this.draw(r);
    // On a phone the live menu uses the base materials. The first arena frame
    // starts the full-resolution textures, models and HDR environment as usual.
    if (!this.assetsStarted && !this.compactTouch?.matches) {
      this.startAssets(r);
    }
  }

  private settleLight(dt: number): void {
    const before = this.light.amount;
    this.light.update(dt);
    if (this.light.amount !== before) this.applyAmbient();
  }

  /**
   * Combat frame: interpolate the camera between the previous and current
   * player transform by `alpha`, apply recoil + bob, drive enemies, viewmodel
   * and FX from `events`, then render.
   */
  renderGame(state: Snapshot, alpha: number, dt: number, events: readonly WorldEvent[], trackedTerminal = -1): void {
    if (this.contextLost) return;
    const r = this.ensureRenderer();
    this.drawingOrbit = false;
    this.elapsed += dt;

    // 1. camera interpolation (snap on reset / first frame)
    const input = this.poseIn;
    input.px = state.px;
    input.py = state.py;
    input.pz = state.pz;
    input.yaw = state.yaw;
    input.pitch = state.pitch;
    const pose = this.interp.sampleInto(input, state.tick, alpha, this.poseOut);

    // 2. camera: interpolated pose + recoil + grounded bob
    const reducedMotion = this.hooks.reducedMotion === true;
    const bobY = this.rig.firstPerson(this.camera, pose, state, dt, reducedMotion);
    const sprinting = state.grounded && state.speed > PLAYER.runSpeed * 0.84;
    const fov = aimFov(state.ads) + (sprinting && !reducedMotion ? RUN_WIDEN : 0);
    this.setWorldFov(THREE.MathUtils.damp(this.camera.fov, fov, state.ads > 0 ? 40 : 9, dt));
    Object.assign(this.motion, {
      yaw: pose.yaw, pitch: pose.pitch, stride: this.rig.stride, pace: this.rig.pace,
      landing: this.rig.landing, sprinting, reduced: reducedMotion,
    });
    this.updateObjective(trackedTerminal, reducedMotion);
    this.sector?.terminals?.update(this.camera, this.elapsed, dt, reducedMotion, state, trackedTerminal);

    // 3. enemies
    this.enemies.update(state, reducedMotion, this.camera, this.elapsed, alpha);
    this.sector?.updateRobotContacts(state.float, Math.min(dt, 1 / 12));
    this.settleLight(dt);

    // 4. Same eye transform and bob/recoil, independent lens and depth.
    this.viewCamera.position.copy(this.camera.position);
    this.viewCamera.quaternion.copy(this.camera.quaternion);
    this.viewCamera.updateMatrixWorld();
    this.viewToWorld.multiplyMatrices(this.camera.matrixWorld, this.lensCorrection).multiply(this.viewCamera.matrixWorldInverse);
    this.camera.getWorldDirection(this.aim);
    this.lightWeapon(dt);
    this.viewmodel.update(
      state, dt, bobY, weaponObstruction(this.solids, this.camera.position, this.aim), this.viewToWorld, this.motion);

    // Age only effects from earlier frames. A shot delivered after a long
    // frame must still render at least one frame at full strength.
    this.fx.update(Math.min(dt, 1 / 12));
    this.viewFlash.update(Math.min(dt, 1 / 12));
    this.feedback.update(Math.min(dt, 1 / 12), this.camera, reducedMotion);
    this.blaze.update(dt);
    this.handleEvents(events, state, reducedMotion);
    this.shotLight.intensity = this.blaze.intensity;
    const heat = Math.min(1, this.blaze.intensity / 6);
    this.weaponLight.intensity = WEAPON_GLINT + 0.9 * heat;
    this.weaponLight.color.lerpColors(this.shotTone.cold, this.shotTone.hot, heat);

    // 5.5 overlays de engineering: una sola comparación cuando todo está apagado.
    if (this.debug.active) this.debug.update(state, this.camera, this.nodes, trackedTerminal);

    // 6. render + metrics
    this.draw(r);
    this.startAssets(r);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.passProbeDirect && this.renderer) {
      this.renderer.renderBufferDirect = this.passProbeDirect;
      this.passProbeDirect = null;
    }
    this.fx.dispose();
    this.feedback.dispose();
    this.enemies.dispose();
    this.objective.dispose();
    this.disposeSector();
    this.dirLight.shadow.dispose();
    this.viewScene.environment = null; // Borrowed PMREM; the world owns its disposal.
    this.environment.dispose(this.scene);
    this.viewFlash.dispose();
    this.viewmodel.dispose();
    this.viewScene.clear();
    this.surfaces.dispose();
    this.light.dispose();
    for (const maps of this.modelMaps) disposeModelMaps(maps);
    this.modelMaps.length = 0;
    this.postfx?.dispose();
    this.postfx = null;
    const geoms = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geoms.add(mesh.geometry);
      const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
      if (Array.isArray(mat)) mat.forEach((m) => mats.add(m));
      else if (mat) mats.add(mat);
    });
    geoms.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer?.dispose();
    this.renderer = null;
  }

  /** Fase de paso de la cámara, para que las pisadas suenen cuando se ven. */
  get stride(): number {
    return this.rig.stride;
  }

  /** Limpia decals, casquillos y humo: una partida nueva en el mismo mapa no hereda los de la anterior. */
  resetFeedback(): void {
    this.feedback.reset();
  }

  /** Reemplaza la geometría y el look del sector (liberando los anteriores). */
  setSector(map: MapData): void {
    this.invalidateArenaPasses();
    this.disposeSector();
    this.feedback.reset();
    const look = lookFor(map.theme);
    this.applyLook(look);
    this.sectorId = map.id;
    this.applyPracticals();
    this.sector = new ArenaBuild(map, arenaBoxes(map), look, undefined, this.surfaces);
    this.sector.setQuality(this.presetValue.name);
    this.scene.add(this.sector.group);
    this.dirLight.shadow.needsUpdate = true;
    this.orbitDirty = true;
    this.solids = map.solids;
    this.nodes = map.nodes;
    this.objective.setMap(map);
    this.applyMist();
    this.loadCladding();
    // Los muros del recinto no hacen sombra: la clave entra como si no hubiera techo (ver interiorDepth).
    const top = Math.max(...map.solids.map((solid) => solid.max[1]));
    this.sunBlockers = map.solids.filter(
      (s) => s.kind !== SOLID_KIND.floor && !(s.kind === SOLID_KIND.wall && s.max[1] >= top - 0.01));
    this.light.setSector(map.id, this.assetsStarted ? (url) => fetch(url) : null);
    this.applyAmbient();
  }

  /** La luz horneada reemplaza a la mayor parte del relleno uniforme a medida que entra. */
  private applyAmbient(): void {
    const { amount } = this.light;
    this.dirLight.intensity = this.look.sunIntensity * THREE.MathUtils.lerp(1, KEY_SHARE, amount);
    this.hemiLight.intensity = this.look.hemiIntensity * THREE.MathUtils.lerp(1, FILL_SHARE, amount);
    this.fillLight.intensity = FILL * THREE.MathUtils.lerp(1, FILL_SHARE, amount);
  }

  /** El arma recibe la luz del lugar donde está el jugador, y pierde la clave cuando algo la tapa. */
  private lightWeapon(dt: number): void {
    const eye = this.camera.position, ease = 1 - Math.exp(-dt * 7);
    this.sunProbe.copy(this.dirLight.position).normalize().multiplyScalar(40).add(eye);
    const shaded = objectiveOccluded(this.sunBlockers, eye, this.sunProbe);
    this.sunShare += ((shaded ? 0.2 : 1) - this.sunShare) * ease;
    this.viewKey.intensity = this.look.sunIntensity * this.sunShare;
    if (!this.light.sample(eye, this.ambient)) return;
    const e = this.ambient, up = SIDE.posY * 3, down = SIDE.negY * 3;
    const k = this.light.amount * ease;
    this.viewHemi.color.lerp(this.tone.setRGB(e[up], e[up + 1], e[up + 2]), k);
    this.viewHemi.groundColor.lerp(this.tone.setRGB(e[down], e[down + 1], e[down + 2]), k);
    this.viewHemi.intensity += (WEAPON_AMBIENT - this.viewHemi.intensity) * k;
    // La diferencia entre lados opuestos da la dirección y el color de la luz lateral que domina.
    const strong = (a: number, b: number): number => (e[a * 3 + 1] >= e[b * 3 + 1] ? a : b);
    const sx = strong(SIDE.posX, SIDE.negX), sz = strong(SIDE.posZ, SIDE.negZ);
    const gap = (side: number, c: number): number => Math.max(0, e[side * 3 + c] - e[(side ^ 1) * 3 + c]);
    this.viewFill.color.lerp(
      this.tone.setRGB(gap(sx, 0) + gap(sz, 0), gap(sx, 1) + gap(sz, 1), gap(sx, 2) + gap(sz, 2)), k);
    this.viewFill.position.lerp(this.sunProbe.set(
      gap(sx, 1) * (sx === SIDE.posX ? 1 : -1), 0.12,
      gap(sz, 1) * (sz === SIDE.posZ ? 1 : -1)).normalize().multiplyScalar(10), k);
    this.viewFill.intensity += (WEAPON_SIDE - this.viewFill.intensity) * k;
  }

  /** El atlas de los módulos solo lo usan los sectores 02 y 03: se pide la primera vez que entra uno. */
  private loadCladding(): void {
    if (this.claddingAsked || !this.assetsStarted || !this.renderer || this.sectorId === 0) return;
    this.claddingAsked = true;
    this.loadModelAtlas(this.renderer, 'props', (maps) => this.surfaces.setPanelMaps(maps));
  }

  private updateObjective(index: number, reducedMotion: boolean): void {
    const node = this.nodes[index];
    if (!node) { this.objective.hide(); return; }
    this.objective.update(index, node, this.camera, this.elapsed, reducedMotion);
    const { x, y, z } = this.objective.position;
    const clip = this.markerClip.set(x, y, z, 1).applyMatrix4(this.camera.matrixWorldInverse).applyMatrix4(this.camera.projectionMatrix);
    this.objectiveClip.x = clip.x;
    this.objectiveClip.y = clip.y;
    this.objectiveClip.z = clip.z;
    this.objectiveClip.w = clip.w;
    this.objectiveClip.occluded = objectiveOccluded(this.solids, this.camera.position, this.objective.occlusionPoint);
    // The HUD can move clear of the reticle; suppress the world glyph if it would sit inside it.
    if (clip.w > 0 && Math.abs(clip.x / clip.w) * this.cssWidth < 130 && Math.abs(clip.y / clip.w) * this.cssHeight < 130) {
      this.objective.hideIcon();
    }
  }

  // --- internals -----------------------------------------------------------

  private ensureRenderer(): THREE.WebGLRenderer {
    if (this.renderer) return this.renderer;
    const r = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true, // El mundo trae su MSAA en el compositor; esto suaviza el arma, que va directo al canvas
      powerPreference: 'high-performance',
      alpha: false,
    });
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.08;
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.environmentIntensity = 0.41;
    this.scene.environmentRotation.y = 2.28;
    // El HDRI tiene su luz más fuerte arriba: con la intensidad de la arena, el riel se quema al apuntar.
    this.viewScene.environmentIntensity = 0.17;
    this.viewScene.environmentRotation.copy(this.scene.environmentRotation);
    r.shadowMap.enabled = resolveGfxPlan(this.presetValue, this.gfx).shadows;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.autoClear = false; // The world clears normally; the foreground clears depth only.
    r.info.autoReset = false; // draw() resets once per frame, not per pass
    this.renderer = r;
    this.postfx = new PostFx(r, this.scene, this.camera);
    // three.js ya hace preventDefault en 'webglcontextlost' y reinicia estado en
    // 'webglcontextrestored'; el shell solo necesita enterarse para pausar.
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.resize();
    // debugging/metrics hook: window.__BREACH__.renderer.{calls,triangles}.
    // Merge, never replace: main.ts exposes the GameApp shell here first and
    // the e2e/diagnostics handle must keep working once the renderer boots.
    const w = window as unknown as { __BREACH__?: Record<string, unknown> };
    w.__BREACH__ = Object.assign(w.__BREACH__ ?? {}, { renderer: this });
    return r;
  }

  /** Start streamed art only after rendering the first non-boot screen. */
  private startAssets(r: THREE.WebGLRenderer): void {
    if (this.assetsStarted || this.screenRoot?.dataset.screen === 'boot') return;
    this.assetsStarted = true;
    this.surfaces.load(r, () => {
      this.viewmodel.setMetalMaps(this.surfaces.materials[SURFACE.metal]);
      this.programRevision += 1;
      this.orbitDirty = true;
    });
    void this.viewmodel.load()?.then(() => { this.programRevision += 1; });
    this.loadModelAtlas(r, 'robots', (maps) => this.enemies.setMaps(maps));
    this.loadModelAtlas(r, 'weapons', (maps) => this.viewmodel.setMaps(maps));
    this.loadCladding();
    this.light.setSector(this.sectorId, (url) => fetch(url));
    void this.environment.load().then(() => {
      if (this.disposed || this.contextLost) return;
      this.hdriLoaded = true;
      this.installEnvironment(r);
      this.programRevision += 1;
      this.orbitDirty = true;
    }).catch((error: unknown) => {
      if (!this.disposed) console.warn('Industrial HDRI unavailable: using direct lights', error);
    });
  }

  /** Si el atlas no llega, la familia sigue con su material liso por vértice. */
  private loadModelAtlas(r: THREE.WebGLRenderer, family: ModelFamily, apply: (maps: ModelMaps) => void): void {
    void loadModelMaps(family, r).then((maps) => {
      if (this.disposed) {
        disposeModelMaps(maps);
        return;
      }
      this.modelMaps.push(maps);
      apply(maps);
      this.programRevision += 1;
      this.orbitDirty = true;
    }).catch((error: unknown) => {
      if (!this.disposed) console.warn(`Atlas ${family}: usando el material liso`, error);
    });
  }

  private installEnvironment(r: THREE.WebGLRenderer): void {
    // gfxEnvironment=off: sin PMREM en escena, viewmodel ni piso. El install
    // del HDRI tardío y el context restore pasan por el mismo guardia.
    if (!resolveGfxPlan(this.presetValue, this.gfx).environment) return;
    this.environment.install(r, this.scene);
    this.viewScene.environment = this.scene.environment;
    this.surfaces.setFloorEnvironment(this.scene.environment, this.scene.environmentRotation);
  }

  /** Apaga el IBL sin tocar el target del PMREM: el mundo es dueño de su disposal. */
  private clearEnvironment(): void {
    if (this.scene.environment === null && this.viewScene.environment === null) return;
    this.scene.environment = null;
    this.viewScene.environment = null; // Prestado; el mundo conserva su target.
    this.surfaces.setFloorEnvironment(null, this.scene.environmentRotation);
  }

  private applyEnvironment(): void {
    const want = resolveGfxPlan(this.presetValue, this.gfx).environment;
    if (!want) {
      this.clearEnvironment();
      return;
    }
    // Reactivar re-deriva el PMREM desde la fuente decodificada propia del
    // entorno; es no-op si el HDRI todavía no terminó de cargar.
    const r = this.renderer;
    if (r && this.hdriLoaded) this.installEnvironment(r);
  }

  /** Sombras: el pase de profundidad solo corre cuando el plan lo pide. */
  private applyShadows(want: boolean): void {
    this.dirLight.castShadow = want;
    // Static depth survives an override toggle or a same-preset reapply. A
    // sector/context change marks it dirty; a size change clears the target.
    // Preserve that dirty bit while disabled so a new sector cannot reuse old depth.
    if (want && this.dirLight.shadow.map === null) this.dirLight.shadow.needsUpdate = true;
    if (this.renderer) this.renderer.shadowMap.enabled = want;
  }

  /** Luces prácticas (solo el sector de control las trae) y fogonazo; el override puede apagarlas. */
  private applyPracticals(): void {
    const { lights } = resolveGfxPlan(this.presetValue, this.gfx);
    this.practicals.visible = this.sectorId === 0 && lights;
    this.shotLight.visible = lights;
  }

  /** Hide atmosphere and wear without removing grounding from their shared batch. */
  private applyMist(): void {
    this.sector?.setMist(resolveGfxPlan(this.presetValue, this.gfx).mist);
  }

  private onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.invalidateArenaPasses();
    this.hooks.onContextLost?.();
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    if (this.renderer) this.installEnvironment(this.renderer);
    this.dirLight.shadow.needsUpdate = true;
    this.postfx?.rebuild();
    this.resize();
    this.hooks.onContextRestored?.();
  };

  /** One frame: reset the counters once, render through the composer or directly, record metrics. */
  private draw(r: THREE.WebGLRenderer): void {
    // Alimentación del puerto de escala del dueño único (P3): intervalo real de rAF de juego
    // (los frames de órbita del menú no mueven la señal: no hace falta proteger el menú).
    // La decisión de un hitch/pausa (Δ > 250 ms) se ignora dentro de la política.
    const now = performance.now();
    if (!this.drawingOrbit && this.lastFrameAt > 0) {
      const decision = this.policy.sampleRenderSignal(now - this.lastFrameAt, this.drawIntervalMs);
      if (decision.changed) this.applyAdaptiveScale();
    }
    this.lastFrameAt = now;
    this.sector?.setTime(this.elapsed);
    // Atribución de draw calls (T5e): el probe se instala/desmonta en caliente y
    // solo mientras el panel lo lee; cuando está apagado estos dos guardias son
    // la única huella (dos comparaciones booleanas).
    const probeWanted = this.debug.probeWanted;
    if (probeWanted !== (this.passProbeDirect !== null)) this.syncPassProbe(r, probeWanted);
    if (probeWanted) {
      const counts = this.debug.passes;
      counts.world = 0;
      counts.shadow = 0;
      counts.viewmodel = 0;
      counts.composer = 0;
    }
    r.info.reset();
    if (this.postfx) this.postfx.render(this.frameIndex++, this.hooks.reducedMotion === true);
    else r.render(this.scene, this.camera);
    this.lastWorldCalls = r.info.render.calls;
    this.lastWorldTriangles = r.info.render.triangles;
    if (!this.drawingOrbit) {
      // The grade (or OutputPass, if low bloom is forced) already wrote the canvas.
      // Retain that color and give the gun fresh depth.
      // Direct-to-canvas Three materials still apply ACES/sRGB, but not bloom/MSAA.
      r.setRenderTarget(null);
      r.clearDepth();
      r.render(this.viewScene, this.viewCamera);
    }
    this.lastCalls = r.info.render.calls;
    this.lastTriangles = r.info.render.triangles;
  }

  private disposeSector(): void {
    this.sector?.dispose();
    this.sector = null;
  }

  /** Instala o retira el envoltorio de atribución; nunca reserva memoria por frame. */
  private syncPassProbe(r: THREE.WebGLRenderer, wanted: boolean): void {
    if (wanted && this.passProbeDirect === null) {
      this.passProbeDirect = r.renderBufferDirect.bind(r);
      r.renderBufferDirect = this.passProbe;
    } else if (!wanted && this.passProbeDirect !== null) {
      r.renderBufferDirect = this.passProbeDirect;
      this.passProbeDirect = null;
    }
  }

  /** Luces, niebla y fondo del tema. Los objetos se reusan: sin allocations por cambio. */
  private applyLook(look: ThemeLook): void {
    this.look = look;
    this.scene.background = new THREE.Color(look.background);
    this.fog.color.setHex(look.fogColor);
    this.fog.density = look.fogDensity;
    this.hemiLight.color.setHex(look.hemiSky);
    this.hemiLight.groundColor.setHex(look.hemiGround);
    this.hemiLight.intensity = look.hemiIntensity;
    this.dirLight.color.setHex(look.sun);
    this.dirLight.intensity = look.sunIntensity;
    this.fillLight.color.setHex(look.fill);
    this.applyViewLights(look);
  }

  private applyViewLights(look: ThemeLook): void {
    this.viewHemi.color.setHex(look.hemiSky);
    this.viewHemi.groundColor.setHex(look.hemiGround);
    this.viewHemi.intensity = look.hemiIntensity;
    this.viewKey.color.setHex(look.sun);
    this.viewKey.intensity = look.sunIntensity;
    this.viewFill.color.setHex(look.fill);
    this.viewFill.intensity = FILL;
    this.viewFill.position.copy(this.fillLight.position);
  }

  private casingFloor(): number {
    let floor = 0;
    const { x, y, z } = this.ejectPosition;
    for (const solid of this.solids) {
      if (x >= solid.min[0] && x <= solid.max[0] && z >= solid.min[2] && z <= solid.max[2]
        && solid.max[1] < y) floor = Math.max(floor, solid.max[1]);
    }
    return floor;
  }

  private trace(weapon: number, to: THREE.Vector3): void {
    if (this.presetValue.name === 'high') this.fx.tracer(
      this.muzzleWorld, to, this.viewmodel.worldMuzzleSocket(weapon));
    else this.feedback.trace(this.muzzleWorld, to, this.camera);
  }

  /** Chispas donde una bala dio en el mapa. */
  private wallSparks(hit: WorldEvent): void {
    this.tmpVec.set(hit.a, hit.b, hit.c);
    // Housings and paint can sit just ahead of the collision plane.
    this.tmpVec.lerp(this.camera.position, Math.min(1, 0.22 / Math.max(this.tmpVec.distanceTo(this.camera.position), 0.001)));
    this.fx.impact(this.tmpVec, impactColour(this.solids, hit.a, hit.b, hit.c));
  }

  /** El trazo termina donde terminó la bala: en el jugador, o donde dio al fallar (`next`). */
  private enemyShot(shot: WorldEvent, next: WorldEvent | undefined): void {
    const missed = next?.type === EVT.enemyMiss;
    this.shotOrigin.set(shot.a, shot.b, shot.c);
    this.shotEnd.copy(this.camera.position);
    if (missed) this.shotEnd.set(next.a, next.b, next.c);
    if (this.presetValue.name === 'high') {
      this.fx.muzzle(this.shotOrigin);
      this.fx.tracer(this.shotOrigin, this.shotEnd);
    } else {
      this.feedback.flash(this.shotOrigin, 0.24, this.camera);
      if (!missed) this.shotEnd.lerp(this.shotOrigin, 0.06);
      this.feedback.trace(this.shotOrigin, this.shotEnd, this.camera);
    }
    if (!missed || next.d !== 1) return;
    this.wallSparks(next);
    this.tmpVec.set(next.a, next.b, next.c);
    if (impactFace(this.solids, this.tmpVec, this.shotOrigin, this.impactPoint, this.impactNormal)) {
      this.feedback.mark(this.impactPoint, this.impactNormal);
    }
  }

  private handleEvents(events: readonly WorldEvent[], state: Snapshot, reduced: boolean): void {
    let first = 0;
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      switch (ev.type) {
        case EVT.shot: {
          // WASM emits pellet impacts before SHOT. Pair in the same event slice.
          const weapon = ev.a || state.weapon;
          this.viewmodel.fire(weapon);
          this.viewmodel.muzzleWorld(weapon, this.muzzleWorld);
          if (!this.hooks.reduceFlashes) this.blaze.fire(weapon);
          this.shotLight.position.copy(this.muzzleWorld);
          const socket = this.viewmodel.muzzleSocket(weapon);
          this.viewFlash.show(this.muzzleWorld, this.viewmodel.flashSize(weapon) * 1.18, socket);
          this.shotOrigin.set(ev.b, ev.c, ev.d);
          this.viewmodel.ejectFrame(weapon, this.ejectPosition, this.ejectVelocity);
          this.feedback.eject(this.ejectPosition, this.ejectVelocity, this.casingFloor(), weapon === WEAPON.shotgun);
          this.feedback.shot(this.muzzleWorld, this.camera, reduced);
          let traced = false;
          for (let j = first; j < i; j += 1) {
            const hit = events[j];
            if (hit.type !== EVT.wallHit && hit.type !== EVT.enemyHit) continue;
            this.tmpVec.set(hit.a, hit.b, hit.c);
            if (!traced) {
              this.trace(weapon, this.tmpVec);
              traced = true;
            }
            if (hit.type === EVT.wallHit && impactFace(this.solids, this.tmpVec, this.shotOrigin, this.impactPoint, this.impactNormal)) {
              this.feedback.mark(this.impactPoint, this.impactNormal);
            }
          }
          if (!traced) {
            this.camera.getWorldDirection(this.tmpVec).multiplyScalar(MISS_RANGE).add(this.camera.position);
            this.trace(weapon, this.tmpVec);
          }
          first = i + 1;
          break;
        }
        case EVT.wallHit:
          this.wallSparks(ev);
          break;
        case EVT.enemyHit: {
          this.tmpVec.set(ev.a, ev.b, ev.c);
          this.fx.impact(this.tmpVec, PALETTE.impactEnemy);
          break;
        }
        case EVT.enemyDied: {
          this.tmpVec.set(ev.a, ev.b, ev.c);
          this.fx.burst(this.tmpVec, 22, PALETTE.impactEnemy);
          this.fx.burst(this.tmpVec, 16, PALETTE.death);
          this.tmpVec.y += 0.42;
          this.fx.burst(this.tmpVec, 10, 0xffd29c);
          break;
        }
        case EVT.nodeActivated:
          this.feedback.pulse(ev.b, this.nodes[ev.a]?.y ?? 0, ev.c, reduced);
          break;
        case EVT.enemyShot:
          this.enemyShot(ev, events[i + 1]);
          break;
        default:
          break; // unknown event types are ignored, never thrown
      }
    }
  }
}

/** Shadow map resolution per preset (medium shares the same light, cheaper). */
function shadowMapSize(name: QualityName): number {
  return name === 'high' ? 2048 : 1024;
}
