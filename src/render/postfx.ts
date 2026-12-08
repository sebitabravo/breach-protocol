/**
 * RenderPass → bloom (optional) → grade (medium/high).
 * The grade works in linear HDR, then runs three.js OutputShader tone mapping
 * and sRGB and renders to the screen. Low draws directly unless bloom is
 * forced on; that path still ends on OutputPass and never gets a grade.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js';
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
 * medium conserva 4× MSAA. high baja a 2×: el resolve de 4 muestras en HalfFloat
 * era el relleno que hacía perder un vsync al subir el presupuesto de píxeles.
 * `on` en low crea composer con 0 muestras.
 */
export function postPlan(name: QualityName, bloom: GfxOverride = 'auto'): PostPlan {
  return {
    bloom: bloom === 'auto' ? name !== 'low' : bloom === 'on',
    msaaSamples: name === 'low' ? 0 : name === 'high' ? 2 : 4,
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

const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

/** High keeps the stock bloom kernels/composite, but never writes back into the MSAA scene. */
class BloomTexturePass extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad();

  constructor(size: THREE.Vector2) {
    super(size, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
    trimBloomMips(this, 'high');
    // These are full-target overwrites. No clear, depth attachment or MSAA resolve needed.
    for (const target of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) {
      target.depthBuffer = false;
    }
    for (const material of [this.materialHighPassFilter, ...this.separableBlurMaterials, this.compositeMaterial]) {
      material.depthTest = false;
      material.depthWrite = false;
      material.blending = THREE.NoBlending;
    }
  }

  get texture(): THREE.Texture { return this.renderTargetsHorizontal[0].texture; }

  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    const extract = this.materialHighPassFilter;
    extract.uniforms.tDiffuse.value = read.texture;
    this.draw(renderer, this.renderTargetBright, extract);
    let input = this.renderTargetBright.texture;
    for (let i = 0; i < this.nMips; i += 1) {
      const blur = this.separableBlurMaterials[i];
      const horizontal = this.renderTargetsHorizontal[i];
      const vertical = this.renderTargetsVertical[i];
      blur.uniforms.colorTexture.value = input;
      blur.uniforms.direction.value = BLUR_X;
      this.draw(renderer, horizontal, blur);
      blur.uniforms.colorTexture.value = horizontal.texture;
      blur.uniforms.direction.value = BLUR_Y;
      this.draw(renderer, vertical, blur);
      input = vertical.texture;
    }
    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
    this.draw(renderer, this.renderTargetsHorizontal[0], this.compositeMaterial);
  }

  private draw(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, material: THREE.ShaderMaterial): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.materialHighPassFilter.dispose();
    this.quad.dispose();
    super.dispose();
  }
}

/** OutputShader's tone-map and transfer tail. The chunks hold the maths. */
const OUTPUT_TAIL = OutputShader.fragmentShader.slice(OutputShader.fragmentShader.indexOf('// tone mapping'));

/**
 * Grade in linear HDR, then the same tone map and sRGB transfer as OutputPass.
 * It is the last pass: it draws to the screen and does not swap, so the MSAA
 * scene target stays the composer's read buffer.
 */
class CinematicGradePass extends ShaderPass {
  private outputColorSpace: string | null = null;
  private toneMapping: THREE.ToneMapping | null = null;

  constructor(full: boolean, bloomTexture?: THREE.Texture) {
    const material = new THREE.RawShaderMaterial({
      name: 'CinematicGrade',
      defines: { ...(full ? { FULL_GRADE: 1 } : {}), ...(bloomTexture ? { ADD_BLOOM: 1 } : {}) },
      uniforms: {
        tDiffuse: { value: null },
        toneMappingExposure: { value: 1 },
        uBase: { value: new THREE.Color(PALETTE.bg) },
        uGrade: { value: 1 },
        ...(bloomTexture ? { tBloom: { value: null } } : {}),
        ...(full ? { uGrainPhase: { value: 0 } } : {}),
      },
      vertexShader: /* glsl */ `
        precision highp float;
        attribute vec3 position;
        attribute vec2 uv;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D tDiffuse;
        uniform vec3 uBase;
        uniform float uGrade;
        #ifdef ADD_BLOOM
          uniform sampler2D tBloom;
        #endif
        #ifdef FULL_GRADE
          uniform float uGrainPhase;
          const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
        #endif
        #include <tonemapping_pars_fragment>
        #include <colorspace_pars_fragment>
        void main() {
          vec4 source = texture2D(tDiffuse, vUv);
          vec3 rgb = source.rgb;
          if (uGrade > 0.5) {
            #ifdef ADD_BLOOM
              // Three's non-premultiplied additive blend, before the linear grade.
              vec4 bloom = texture2D(tBloom, vUv);
              source += vec4(bloom.rgb * bloom.a, bloom.a);
              rgb = source.rgb;
            #endif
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
          }
          gl_FragColor = vec4(rgb, source.a);
          ${OUTPUT_TAIL}
      `,
    });
    super(material);
    this.needsSwap = false;
    // The raw shader applies OutputShader itself. A non-raw prefix must not
    // tone-map a second time.
    material.toneMapped = false;
    material.depthTest = false;
    material.depthWrite = false;
    material.blending = THREE.NoBlending;
    if (bloomTexture) this.uniforms.tBloom.value = bloomTexture;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    this.syncOutput(renderer);
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }

  /** Same define selection as OutputPass, without dropping the grade defines. */
  private syncOutput(renderer: THREE.WebGLRenderer): void {
    if (this.outputColorSpace === renderer.outputColorSpace && this.toneMapping === renderer.toneMapping) return;
    this.outputColorSpace = renderer.outputColorSpace;
    this.toneMapping = renderer.toneMapping;
    const material = this.material;
    const defines: Record<string, string | number> = {};
    if (material.defines.FULL_GRADE !== undefined) defines.FULL_GRADE = material.defines.FULL_GRADE;
    if (material.defines.ADD_BLOOM !== undefined) defines.ADD_BLOOM = material.defines.ADD_BLOOM;
    if (THREE.ColorManagement.getTransfer(this.outputColorSpace) === THREE.SRGBTransfer) defines.SRGB_TRANSFER = '';
    const tone = this.toneMapping;
    if (tone === THREE.LinearToneMapping) defines.LINEAR_TONE_MAPPING = '';
    else if (tone === THREE.ReinhardToneMapping) defines.REINHARD_TONE_MAPPING = '';
    else if (tone === THREE.CineonToneMapping) defines.CINEON_TONE_MAPPING = '';
    else if (tone === THREE.ACESFilmicToneMapping) defines.ACES_FILMIC_TONE_MAPPING = '';
    else if (tone === THREE.AgXToneMapping) defines.AGX_TONE_MAPPING = '';
    else if (tone === THREE.NeutralToneMapping) defines.NEUTRAL_TONE_MAPPING = '';
    else if (tone === THREE.CustomToneMapping) defines.CUSTOM_TONE_MAPPING = '';
    material.defines = defines;
    material.needsUpdate = true;
  }
}

function createGrade(full: boolean, bloomTexture?: THREE.Texture): CinematicGradePass {
  return new CinematicGradePass(full, bloomTexture);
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
      // High's bloom and grade sample only the resolved color. Keep depth for
      // 4× scene rasterization, but don't copy it to the single-sample buffer.
      resolveDepthBuffer: this.quality !== 'high',
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(this.scene, this.camera));
    let bloomTexture: THREE.Texture | undefined;
    if (this.plan.bloom) {
      const size = new THREE.Vector2(this.width, this.height);
      if (this.quality === 'high') {
        const bloom = new BloomTexturePass(size);
        bloomTexture = bloom.texture;
        composer.addPass(bloom);
      } else {
        const bloom = new UnrealBloomPass(size, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
        trimBloomMips(bloom, this.quality);
        composer.addPass(bloom);
      }
    }
    if (this.quality !== 'low') {
      const grade = createGrade(this.quality === 'high', bloomTexture);
      this.grainPhase = grade.uniforms.uGrainPhase;
      // Grade renders to the screen and does not swap, so RenderPass keeps
      // writing renderTarget2 (MSAA). The other buffer is unused.
      composer.writeBuffer.samples = 0;
      if (this.quality === 'high') composer.writeBuffer.depthBuffer = false;
      composer.addPass(grade);
    } else {
      // Forced bloom on low has no grade to fold into.
      composer.addPass(new OutputPass());
    }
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
