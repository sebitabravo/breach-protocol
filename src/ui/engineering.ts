/**
 * Engineering Mode: real instrumentation, not decoration.
 * Values come from the renderer, the frame loop and the simulation itself.
 */
import type { DebugOverlays, OverlayKey } from '../render/renderer';
import { rgbOf, STATE_COLORS } from '../render/palette';
import { t, formatNumber, onLocaleChange, type CatalogKey } from '../i18n/runtime';

/** Colores de estado derivados del dueño único (src/render/palette.ts, espejo de
 * tokens.css); los `rgba()` se componen una vez, fuera del camino caliente. */
const [OK_R, OK_G, OK_B] = rgbOf(STATE_COLORS.ok);
const [DANGER_R, DANGER_G, DANGER_B] = rgbOf(STATE_COLORS.danger);
const MINT_GRID = `rgba(${OK_R},${OK_G},${OK_B},0.35)`;
const BAR_OK = `rgba(${OK_R},${OK_G},${OK_B},0.75)`;
const BAR_OVER = `rgba(${DANGER_R},${DANGER_G},${DANGER_B},0.85)`;

/** Los overlays de debug viven en el renderer; este host lo expone el mismo gancho que usan las pruebas/e2e. */
interface DebugHost {
  readonly debug: DebugOverlays;
  readonly postFxPlan: { bloom: boolean; composer: boolean; msaaSamples: number };
}

/** Claves de catálogo por overlay; los rótulos se resuelven con `t()`. */
const OVERLAY_KEYS: Record<OverlayKey, CatalogKey> = {
  bounds: 'eng.overlayBounds',
  collision: 'eng.overlayCollision',
  camera: 'eng.overlayCamera',
  passes: 'eng.overlayPasses',
};

export interface EngineeringData {
  fps: number;
  p50: number;
  p95: number;
  calls: number;
  triangles: number;
  ticks: number;
  dropped: number;
  quality: string;
  dpr: number;
  enemies: number;
  memory: string;
  wasmKib: number;
  loadMs: number;
  note: string;
}

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing engineering element #${id}`);
  return node;
}

export class Engineering {
  private root = el('engineering');
  private graph = el('eng-graph') as HTMLCanvasElement;
  private ctx = this.graph.getContext('2d');
  private samples: number[] = [];
  private readonly toggles = new Map<OverlayKey, HTMLButtonElement>();
  private readonly diagLabels: { node: HTMLElement; key: CatalogKey }[] = [];
  private readonly diag: Partial<Record<'pos' | 'look' | 'pfx' | 'passes', HTMLElement>> = {};
  private fields = {
    fps: el('eng-fps'),
    p50: el('eng-p50'),
    p95: el('eng-p95'),
    calls: el('eng-calls'),
    tris: el('eng-tris'),
    ticks: el('eng-ticks'),
    dropped: el('eng-dropped'),
    quality: el('eng-quality'),
    dpr: el('eng-dpr'),
    enemies: el('eng-enemies'),
    mem: el('eng-mem'),
    wasm: el('eng-wasm'),
    load: el('eng-load'),
    note: el('eng-note'),
  };

  constructor() {
    this.buildOverlays();
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  toggle(force?: boolean): boolean {
    this.root.hidden = force === undefined ? !this.root.hidden : !force;
    // El estado del panel ES el gate de telemetry: abrirlo habilita los overlays
    // bajo su control, cerrarlo ES apagar el telemetry (ningún overlay sobrevive
    // detrás de un panel cerrado). Cada camino de apertura/cierre pasa por acá.
    this.host()?.debug.setTelemetry(!this.root.hidden);
    return !this.root.hidden;
  }

  pushFrame(frameMs: number): void {
    this.samples.push(frameMs);
    if (this.samples.length > 120) this.samples.shift();
  }

  update(data: EngineeringData): void {
    if (this.root.hidden) return;
    this.fields.fps.textContent = data.fps.toFixed(0);
    this.fields.p50.textContent = data.p50.toFixed(1);
    this.fields.p95.textContent = data.p95.toFixed(1);
    this.fields.calls.textContent = String(data.calls);
    this.fields.tris.textContent = formatNumber(data.triangles);
    this.fields.ticks.textContent = String(data.ticks);
    this.fields.dropped.textContent = String(data.dropped);
    this.fields.quality.textContent = data.quality;
    this.fields.dpr.textContent = `dpr ${data.dpr.toFixed(2)}`;
    this.fields.enemies.textContent = String(data.enemies);
    this.fields.mem.textContent = data.memory;
    this.fields.wasm.textContent = data.wasmKib.toFixed(1);
    this.fields.load.textContent = data.loadMs.toFixed(0);
    this.fields.note.textContent = data.note;
    this.updateDiag();
    this.draw();
  }

  private host(): DebugHost | null {
    return (window as unknown as { __BREACH__?: { renderer?: DebugHost } }).__BREACH__?.renderer ?? null;
  }

  /**
 * Extiende el panel sin tocar index.astro ni restylear: los toggles viven en una
   * fila propia y las cuatro métricas nuevas se agregan a la grilla existente
   * con la misma estructura .eng__metric (12 celdas + 4 = 4 filas de 4).
   */
  private buildOverlays(): void {
    const grid = this.root.querySelector<HTMLElement>('.eng__grid');
    const toggles = document.createElement('div');
    toggles.className = 'eng__overlays-row';
    for (const key of Object.keys(OVERLAY_KEYS) as OverlayKey[]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'eng__toggle';
      button.dataset.overlay = key;
      button.setAttribute('aria-pressed', 'false');
      button.textContent = t(OVERLAY_KEYS[key]);
      toggles.append(button);
      this.toggles.set(key, button);
    }
    toggles.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-overlay]');
      if (!target) return;
      const key = target.dataset.overlay as OverlayKey | undefined;
      if (!key) return;
      const next = target.getAttribute('aria-pressed') !== 'true';
      this.host()?.debug.setOverlay(key, next);
      target.setAttribute('aria-pressed', String(next));
    });
    if (grid) {
      grid.after(toggles);
      this.diag.pos = this.metric(grid, 'eng.metricCamera', 'x · z · y');
      this.diag.look = this.metric(grid, 'eng.metricOrientation', 'yaw · pitch · fov');
      this.diag.pfx = this.metric(grid, 'eng.metricPostfx', t('eng.metaPlan'));
      this.diag.passes = this.metric(grid, 'eng.metricPasses', t('eng.metaPassesList'));
    }
    // El panel es dev-only, pero si el locale cambia con él abierto, los rótulos siguen al idioma.
    this.offLocaleChange = onLocaleChange(() => this.relocalize());
  }

  private offLocaleChange: (() => void) | null = null;

  /** Corta la suscripción de cambio de idioma (simétrico con `onLocaleChange`). */
  dispose(): void {
    this.offLocaleChange?.();
  }

  /** Re-aplica los rótulos construidos por script con el idioma activo. */
  relocalize(): void {
    for (const [key, button] of this.toggles) button.textContent = t(OVERLAY_KEYS[key]);
    for (const { node, key } of this.diagLabels) node.textContent = t(key);
  }

  private metric(grid: HTMLElement, key: CatalogKey, meta: string): HTMLElement {
    const cell = document.createElement('div');
    cell.className = 'eng__metric eng__metric--data';
    const span = document.createElement('span');
    span.textContent = t(key);
    this.diagLabels.push({ node: span, key });
    const value = document.createElement('b');
    const metaNode = document.createElement('i');
    metaNode.textContent = meta;
    cell.append(span, value, metaNode);
    grid.append(cell);
    return value;
  }

  /** Se ejecuta solo con el panel abierto (4 Hz); los datos vienen del renderer. */
  private updateDiag(): void {
    const host = this.host();
    if (!host) return;
    // Se reassert en cada refresco: si el panel se abre por otro camino, el
    // gate de telemetry queda alineado con la visibilidad real.
    host.debug.setTelemetry(true);
    const { debug, postFxPlan } = host;
    for (const [key, node] of this.toggles) {
      const on = String(debug.plan[key]);
      if (node.getAttribute('aria-pressed') !== on) node.setAttribute('aria-pressed', on);
    }
    if (this.diag.pos && this.diag.look) {
      if (debug.plan.camera) {
        const cam = debug.camera;
        const deg = (radians: number): string => ((radians * 180) / Math.PI).toFixed(0);
        this.diag.pos.textContent = `${cam.px.toFixed(1)} · ${cam.pz.toFixed(1)} · ${cam.py.toFixed(1)}`;
        this.diag.look.textContent = `${deg(cam.yaw)}° · ${deg(cam.pitch)}° · ${cam.fov.toFixed(0)}`;
      } else {
        this.diag.pos.textContent = '—';
        this.diag.look.textContent = '—';
      }
    }
    if (this.diag.pfx) {
      this.diag.pfx.textContent = `${postFxPlan.composer ? `composer ${postFxPlan.msaaSamples}x` : 'directo'} · bloom ${postFxPlan.bloom ? 'on' : 'off'}`;
    }
    if (this.diag.passes) {
      this.diag.passes.textContent = debug.plan.passes
        ? `${debug.passes.world} · ${debug.passes.shadow} · ${debug.passes.viewmodel} · ${debug.passes.composer}`
        : '—';
    }
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height } = this.graph;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(8,15,20,0.9)';
    ctx.fillRect(0, 0, width, height);
    // 16.7 ms budget line
    const budgetY = height - (16.7 / 40) * height;
    ctx.strokeStyle = MINT_GRID;
    ctx.beginPath();
    ctx.moveTo(0, budgetY);
    ctx.lineTo(width, budgetY);
    ctx.stroke();

    const n = this.samples.length;
    ctx.fillStyle = STATE_COLORS.ok;
    for (let i = 0; i < n; i += 1) {
      const v = Math.min(40, this.samples[i]);
      const h = (v / 40) * height;
      const x = (i / 120) * width;
      ctx.fillStyle = v > 16.7 ? BAR_OVER : BAR_OK;
      ctx.fillRect(x, height - h, Math.max(1, width / 120 - 1), h);
    }
  }
}
