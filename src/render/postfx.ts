/**
 * RenderPass → bloom (optional) → grade (medium/high) → OutputPass.
 * The grade works in linear HDR; OutputPass alone applies tone mapping and
 * sRGB. Low draws directly unless bloom is forced on, and never gets a grade.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { QualityName } from './presets';
import { PALETTE } from './themes';
import type { GfxOverride } from '../core/settings';

export interface PostPlan {
  /** Pase de bloom; en low, false también implica render directo al canvas. */
  bloom: boolean;
  /** MSAA del target del composer (el canvas nunca tiene antialiasing). Del preset: los overrides no lo tocan. */
  msaaSamples: number;
}

/**
 * Derivación de postprocesado por preset. `bloom` acepta el override del
 * jugador (auto = derivación del preset: medium y high con bloom, low sin
 * composer). El MSAA es del preset y se mantiene aunque se apague el bloom:
 * medium/high conservan el composer (RenderPass → grade → OutputPass con 4× MSAA) y
 * solo se retira el pase de bloom; `on` en low crea composer con 0 muestras.
 */
export function postPlan(name: QualityName, bloom: GfxOverride = 'auto'): PostPlan {
  return {
    bloom: bloom === 'auto' ? name !== 'low' : bloom === 'on',
    msaaSamples: name === 'low' ? 0 : 4,
  };
}

/** HDR soft knee picks up cyan tubes and the less luminous orange strips. */
export const BLOOM = { strength: 0.39, radius: 0.39, threshold: 0.65 } as const;

/**
 * Niveles de desenfoque que se usan: 3 de los 5 que trae UnrealBloomPass. Cada
 * nivel cuesta dos pases de pantalla completa; los dos más anchos no aportan lo
 * suficiente frente a su costo en el presupuesto de draw calls (ver ADR 0004).
 */
const BLOOM_MIPS = 3;

/** Recorta la cadena de desenfoque sin tocar el shader: los pesos de los niveles sobrantes van a cero. */
function trimBloomMips(pass: UnrealBloomPass, preset: QualityName): void {
  // Medium retains the tight highlight halo, without four wider blur draws.
  const levels = preset === 'medium' ? 1 : BLOOM_MIPS;
  pass.nMips = levels;
  const factors = pass.compositeMaterial.uniforms.bloomFactors.value as number[];
  for (let i = levels; i < factors.length; i += 1) factors[i] = 0;
}

function createGrade(full: boolean): ShaderPass {
  const pass = new ShaderPass({
    name: 'CinematicGrade',
    defines: full ? { FULL_GRADE: 1 } : {},
    uniforms: {
      tDiffuse: { value: null },
      uBase: { value: new THREE.Color(PALETTE.bg) },
      ...(full ? { uGrainPhase: { value: 0 } } : {}),
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tDiffuse;
      uniform vec3 uBase;
      #ifdef FULL_GRADE
        uniform float uGrainPhase;
        const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
      #endif
      void main() {
        vec4 source = texture2D(tDiffuse, vUv);
        vec3 rgb = source.rgb;
        float peak = max(max(rgb.r, rgb.g), rgb.b);

        // Lift the toe toward the blue-black token, without moving the token.
        rgb += 0.56 * uBase * (1.0 - smoothstep(0.0, uBase.b, peak));
        vec2 p = 2.0 * vUv - 1.0;
        float edge = smoothstep(0.18, 1.75, dot(p, p));
        rgb *= 1.0 - 0.125 * edge * smoothstep(uBase.b, 0.05, peak);

        #ifdef FULL_GRADE
          float luma = dot(source.rgb, LUMA);
          float chroma = peak - min(min(source.r, source.g), source.b);
          float neutral = 1.0 - smoothstep(0.015, 0.06, chroma);
          // Use only the base chroma. Leave the toe, highlights and state accents alone.
          float shadows = smoothstep(0.009, 0.022, luma) * (1.0 - smoothstep(0.028, 0.12, luma));
          rgb += 1.35 * neutral * shadows * (uBase - vec3(dot(uBase, LUMA)));

          // Monochrome grain: roughly one output code value in the midtones.
          float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)) + uGrainPhase));
          float midtones = smoothstep(0.035, 0.10, luma) * (1.0 - smoothstep(0.26, 0.65, luma));
          rgb *= 1.0 + 0.025 * neutral * midtones * (noise - 0.5);
        #endif
        gl_FragColor = vec4(rgb, source.a);
      }
    `,
  });
  pass.material.toneMapped = false;
  pass.material.depthTest = false;
  pass.material.depthWrite = false;
  pass.material.blending = THREE.NoBlending;
  return pass;
}

export class PostFx {
  private composer: EffectComposer | null = null;
  private grainPhase: { value: number } | undefined;
  private quality: QualityName = 'medium';
  private plan: PostPlan = postPlan('medium');
  private bloomOverride: GfxOverride = 'auto';
  private width = 1;
  private height = 1;
  private pixelRatio = 1;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly grainSeed = 0x5790643d,
  ) {}

  /** Applies a quality plan, the bloom override and the current drawing-buffer geometry. */
  configure(name: QualityName, pixelRatio: number, width: number, height: number, bloom: GfxOverride = 'auto'): void {
    const plan = postPlan(name, bloom);
    // Rebuild cuando cambia preset o el estado de bloom: el target y sus
    // pases no se pueden reconfigurar en caliente.
    if (this.quality !== name || this.plan.bloom !== plan.bloom) this.disposeComposer();
    this.quality = name;
    this.bloomOverride = bloom;
    this.plan = plan;
    this.pixelRatio = pixelRatio;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    // Composer solo cuando el preset lo trae (medium/high) o el bloom forced
    // on lo pide en low: el MSAA del preset nunca se pierde con el bloom off,
    // solo se retira el pase de bloom. Low en auto sigue directo al canvas.
    if (!this.plan.bloom && this.plan.msaaSamples === 0) {
      this.disposeComposer();
      return;
    }
    if (!this.composer) this.createComposer();
    this.sizeComposer();
  }

  private sizeComposer(): void {
    // Keep the fullscreen pass budget stable on wide screens. High has no cap.
    const mediumDpr = Math.min(this.pixelRatio * 0.76, Math.sqrt(420_000 / (this.width * this.height)));
    this.composer?.setPixelRatio(this.quality === 'medium' ? mediumDpr : this.pixelRatio);
    this.composer?.setSize(this.width, this.height);
  }

  /** Compile world materials against the same HDR/SDR target as the real pass. */
  compileWorld(parallel: boolean): Promise<THREE.Object3D> | void {
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.composer?.readBuffer ?? null);
    try {
      if (parallel) return this.renderer.compileAsync(this.scene, this.camera);
      this.renderer.compile(this.scene, this.camera);
    } finally {
      // Three queues compilation synchronously; its promise only polls readiness.
      this.renderer.setRenderTarget(target);
    }
  }

  /** Prime the real shadow/composer passes at a tiny size, behind the loading UI. */
  warmPasses(): void {
    if (this.composer) {
      this.composer.setPixelRatio(1);
      this.composer.setSize(32, 32);
    }
    try {
      this.render();
    } finally {
      this.sizeComposer();
    }
  }

  /** Renders the world. The render-frame index is the grain clock, not wall time. */
  render(frameIndex = 0, reducedMotion = true): void {
    if (this.grainPhase) {
      const frame = reducedMotion ? 0 : frameIndex;
      this.grainPhase.value = (Math.imul(this.grainSeed + frame, 0x9e3779b1) >>> 0) / 0x100000000;
    }
    if (this.composer) this.composer.render();
    else {
      this.renderer.setRenderTarget(null);
      // A solid-color Scene.background forces the color/depth clear even when
      // autoClear is disabled for the foreground pass.
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Drops GPU targets so the next configure allocates fresh ones (context restore). */
  rebuild(): void {
    this.disposeComposer();
    this.configure(this.quality, this.pixelRatio, this.width, this.height, this.bloomOverride);
  }

  dispose(): void {
    this.disposeComposer();
  }

  get usesComposer(): boolean {
    return this.composer !== null;
  }

  private createComposer(): void {
    const target = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.HalfFloatType,
      samples: this.plan.msaaSamples,
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.plan.bloom) {
      const bloom = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
      trimBloomMips(bloom, this.quality);
      composer.addPass(bloom);
    }
    const output = new OutputPass();
    if (this.quality !== 'low') {
      const grade = createGrade(this.quality === 'high');
      this.grainPhase = grade.uniforms.uGrainPhase;
      // Grade and OutputPass swap once each, so RenderPass always starts in
      // renderTarget2 (MSAA). The fullscreen intermediate needs no MSAA resolve.
      composer.writeBuffer.samples = 0;
      composer.addPass(grade);
    }
    composer.addPass(output);
    this.composer = composer;
  }

  private disposeComposer(): void {
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.composer = null;
    this.grainPhase = undefined;
  }
}
