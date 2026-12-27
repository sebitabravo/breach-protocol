/**
 * Composition root: arranca el núcleo WASM, el renderer y la UI, conduce el flujo
 * de pantallas y ejecuta el bucle de paso fijo.
 *
 * No reimplementa reglas de simulación: reenvía input, lee el snapshot y decide
 * qué pantalla está visible.
 */
import { Engine, type Snapshot, type WorldEvent } from '../wasm/bridge';
import { EVT, H, INPUT_LEN, N, NODE_BASE, NODE_STRIDE, PHASE, WEAPON } from '../wasm/protocol';
import type { Renderer } from '../render/renderer';
import { InputManager, type InputHooks } from '../input/input';
import type { AudioManager } from '../audio/audio';
import { Hud, type MatchView } from '../ui/hud';
import { ObjectiveMarker } from '../ui/objective-marker';
import { BootView, webgl2Supported } from '../ui/boot-view';
import { renderResult } from '../ui/results';
import { SettingsForm, type SettingsView } from '../ui/settings-form';
import { byId } from '../ui/dom';
import { trapModalTab } from '../ui/focus-trap';
import { LandscapeGate } from '../ui/landscape-gate';
import { Foley } from '../audio/foley';
import { recommendedSector, renderBriefing, renderMenu, renderSectorCards } from '../ui/campaign-view';
import { renderBoardLoading, renderBoardPanel, renderBoardRows, boardLabel, type BoardPanel } from '../ui/board-view';
import { renderTutorial, renderTutorialHandoff } from '../ui/tutorial-view';
import { QualityController } from './quality';
import { EngineeringMonitor, type EngineeringSources } from './engineering-monitor';
import { applySettings as applySettingsToRuntime, applyMotionPreference as applyMotionPreferenceToRuntime, type SettingsApplyContext } from './settings-apply';
import { ChannelRing } from './channel-ring';
import { presentEvents } from './event-feedback';
import {
  BOOT_MINIMUM_BROWSERS,
  bootSlowState,
  devEngineeringRequested,
  forcedBootState,
  missingCapabilities,
  probeBootRuntime,
  type BootCapability,
  type BootProbes,
} from './boot';
import { PLAYER } from './constants';
import { FIXED_DT, FixedStepLoop, FramePacer } from './loop';
import { zoomLookScale } from './optics';
import { enterLandscape, leaveLandscape } from './landscape';
import { ScreenWake } from './wake-lock';
import { loadSettings, resetSettings, saveSettings, type Settings } from './settings';
import { bestScore, saveScore, type RunResult } from './scores';
import { buildRunResult, buildStartOptions } from './match';
import { dailySeed, utcDateKey } from './daily';
import {
  ProgressStore,
  isSectorCleared,
  isSectorUnlocked,
  isShotgunUnlocked,
  markTutorialSeen,
  recordDailyPlay,
  recordMission,
  recordOverflow,
  setPlayerName,
  type ProgressState,
} from './progress';
import { SECTOR_IDS, SECTORS, sectorInfo, type SectorId } from './sectors';
import {
  continueTutorial,
  observeTutorial,
  skipTutorial,
  SkipConfirm,
  startTutorial,
  TUTORIAL_TERMINAL,
  TUTORIAL_TERMINAL_STEP,
  type TutorialOutcome,
  type TutorialState,
} from './tutorial';
import { boardFor, fetchBoard, sanitizeName, submitRun, type BoardKey, type RunMode } from '../net/leaderboard';
import { MUTATORS, type MapData, type Mutator } from '../world/map';
import { t, initI18n, onLocaleChange, formatNumber } from '../i18n/runtime';
import { type CatalogKey } from '../i18n/catalog';
import {
  INITIAL_FLOW,
  escapeAction,
  pauseSubtitle,
  pointerLockErrorAction,
  pointerLockLostAction,
  transition,
  type FlowEvent,
  type FlowState,
  type Mode,
  type PauseOrigin,
} from './screens';

const ENGINE_URL = `${import.meta.env.BASE_URL}bp_core.wasm`;

// Re-exports (P5): el gate y la resiliencia de boot viven en ./boot; la ruta
// pública `core/game` sigue siendo válida para sus consumidores (tests de boot,
// bandera de desarrollo).
export {
  BOOT_SLOW_MS,
  BOOT_STALLED_MS,
  BOOT_REQUIRED_RUNTIME_APIS,
  BOOT_MINIMUM_BROWSERS,
  probeBootRuntime,
  missingCapabilities,
  bootSlowState,
  forcedBootState,
  devEngineeringRequested,
  bootCopy,
} from './boot';
export type { BootCapability, BootProbes, BootSlowState, BootCopy } from './boot';
const LEADERBOARD_LIMIT = 20;
const DEFAULT_BOARD = 'mission:s01';

type TutorialExit = { type: 'tutorial-handoff'; outcome: TutorialOutcome; elapsedSeconds: number };
type GameEvent = FlowEvent | TutorialExit;
type GameFlow = FlowState | (Omit<FlowState, 'screen'> & {
  screen: 'tutorial-handoff';
  outcome: TutorialOutcome;
  elapsedSeconds: number;
});

function transitionGame(flow: GameFlow, event: GameEvent): GameFlow {
  if (event.type === 'tutorial-handoff') {
    if (flow.screen !== 'playing' || flow.mode !== 'practice') return flow;
    return { ...flow, screen: 'tutorial-handoff', outcome: event.outcome, elapsedSeconds: event.elapsedSeconds };
  }
  if (flow.screen !== 'tutorial-handoff') return transition(flow, event);
  // Esta pausa solo se puede resolver con una de las tres decisiones de la ficha.
  if (event.type === 'resume' || (event.type === 'start' && event.mode === 'run') ||
      (event.type === 'open' && event.screen === 'menu')) {
    return transition({ screen: 'pause', mode: flow.mode, mapId: flow.mapId, pauseOrigin: 'game' }, event);
  }
  return flow;
}

interface PendingRun {
  board: BoardKey | null;
  reason: string;
  log: Uint8Array;
  submitted: boolean;
}

function clampSector(id: number): SectorId {
  return SECTOR_IDS.find((sector) => sector === id) ?? 0;
}

function ineligibleReason(mode: Mode, won: boolean, shotgunEnabled: boolean): string {
  if (mode === 'practice') return t('board.ineligiblePractice');
  if (shotgunEnabled) return t('board.ineligibleShotgun');
  if (mode === 'run' && !won) return t('board.ineligibleLoss');
  return t('board.ineligibleOther');
}

export class GameApp {
  private readonly canvas = byId<HTMLCanvasElement>('gl');
  private readonly app = byId('app');
  private readonly channelRing = new ChannelRing(byId('crosshair'));
  /** Un solo controlador: `dispose()` corta todos los listeners del shell de una vez. */
  private readonly abort = new AbortController();
  private readonly gate = new LandscapeGate(() => this.onPostureChange(), this.abort.signal);
  private readonly wake = new ScreenWake(this.abort.signal);
  private readonly foley = new Foley((name, options) => this.audio.play(name, options));
  private readonly settingsForm = new SettingsForm(this.app, {
    onPatch: (patch) => this.updateSettings(patch),
    onTelemetry: (visible) => {
      if (this.eng?.visible !== visible) this.toggleEngineering();
    },
    usingTouch: () => this.input?.usingTouch ?? false,
  });

  private engine: Engine | null = null;
  private renderer: Renderer | null = null;
  private input: InputManager | null = null;
  private hud: Hud | null = null;
  private objectiveMarker: ObjectiveMarker | null = null;
  private readonly motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  private map: MapData | null = null;
  private mutator: Mutator = 'none';
  private eng: EngineeringMonitor | null = null;

  private settings: Settings = loadSettings();
  private progress = ProgressStore.open({ legacyTutorialSeen: this.settings.tutorialSeen });
  private quality = new QualityController(this.settings.quality);
  private loop = new FixedStepLoop();
  private hooks = {
    reducedMotion: false,
    reduceFlashes: false,
    onContextLost: (): void => this.handleContextLost(),
    onContextRestored: (): void => this.handleContextRestored(),
  };

  private flow: GameFlow = INITIAL_FLOW;
  private matchDate = utcDateKey(new Date());
  /** El registro reclama el desbloqueo desde el arranque, incluso si nunca se equipa. */
  private matchShotgunEnabled = false;
  private tutorial: TutorialState | null = null;
  private tutorialTerminal = -1;
  private tutorialOrigin = { x: 0, z: 0 };
  private pending: PendingRun | null = null;
  private submitting = false;
  private readonly skipConfirm = new SkipConfirm();
  private readonly destructiveConfirm = new Map<string, SkipConfirm>();
  private boardToken = 0;
  private lastSeq = 0;
  private lastRendered: { run: RunResult; isRecord: boolean; truncated: boolean } | null = null;
  private offLocaleChange: (() => void) | null = null;
  private events: WorldEvent[] = [];
  private lastNow = 0;
  private rafId = 0;
  /** Tope de dibujo. No toca el acumulador de la simulación. */
  private readonly pacer = new FramePacer();
  private finished = false;
  private preparingMatch = false;
  private wasmKib = 0;
  private loadMs = 0;
  private bootAt = performance.now();

  constructor(private readonly audio: AudioManager) {}

  // ------------------------------------------------------------------ boot

  async boot(takeIntent: () => HTMLElement | undefined): Promise<void> {
    const view = new BootView();
    const forced = forcedBootState(window.location.search);
    // Un solo mecanismo de idioma: el runtime aplica el catálogo y repinta el
    // marcado estático antes de que el flujo pinte nada dinámico.
    initI18n(this.settings.locale);
    // La acción de recuperación vive en la pantalla de boot y recarga la página:
    // se ata acá porque bindGlobalUI solo corre si el arranque completa.
    byId('boot-retry').addEventListener('click', () => window.location.reload(), { signal: this.abort.signal });

    // Aviso y recuperación de un boot que no termina (T5c): un intervalo lee el
    // gate puro; superficie el aviso en el primer umbral y Reintentar en el segundo.
    const bootStartedAt = performance.now();
    const surfaceBootSlow = (kind: 'slow' | 'stalled'): void => {
      const note = byId('boot-slow');
      note.textContent = t('boot.slow');
      note.hidden = false;
      if (kind === 'stalled') byId('boot-retry').hidden = false;
    };
    if (forced === 'slow') surfaceBootSlow('slow');
    const watchId = window.setInterval(() => {
      const kind = bootSlowState(performance.now() - bootStartedAt);
      if (kind !== 'in-time') surfaceBootSlow(kind);
    }, 500);
    const stopBootWatch = (): void => {
      window.clearInterval(watchId);
      byId('boot-slow').hidden = true;
      byId('boot-retry').hidden = true;
    };

    try {
      const audioOk = 'AudioContext' in window || 'webkitAudioContext' in window;
      view.setCheck('audio', audioOk ? 'ok' : 'fail');
      view.setProgress(12);

      // Gate de capacidades antes de descargar nada pesado: una máquina que no
      // puede correr el juego no paga el núcleo ni Three.js.
      // `?boot=unsupported` fuerza el set completo para verificar la pantalla.
      const probes: BootProbes = {
        wasm:
          typeof WebAssembly === 'object' &&
          typeof WebAssembly.instantiate === 'function' &&
          typeof WebAssembly.Memory === 'function',
        webgl2: webgl2Supported(),
        runtime: probeBootRuntime(),
      };
      const missing = forced === 'unsupported'
        ? missingCapabilities({ wasm: false, webgl2: false, runtime: false })
        : missingCapabilities(probes);
      if (missing.length > 0) {
        for (const capability of missing) {
          if (capability !== 'runtime') view.setCheck(capability, 'fail');
        }
        stopBootWatch();
        this.renderBootUnsupported(missing);
        this.dispatch({ type: 'boot-failed' });
        return;
      }

      const startedAt = performance.now();
      const [engine, { Renderer }] = await Promise.all([
        Engine.load(ENGINE_URL).then((loaded) => {
          this.wasmKib = loaded.wasmBytes / 1024;
          view.setCheck('wasm', 'ok');
          view.setProgress(46);
          return loaded;
        }),
        import('../render/renderer'),
      ]);
      this.engine = engine;

      if (!webgl2Supported()) {
        view.setCheck('webgl2', 'fail');
        throw new Error('webgl2');
      }
      this.renderer = new Renderer(this.canvas, this.hooks);
      this.renderer.init();
      this.renderer.setQuality(this.quality.preset, this.dprCap());
      this.renderer.resize();
      view.setCheck('webgl2', 'ok');
      view.setProgress(72);

      this.map = this.engine.loadMap(0);
      if (this.map.solids.length === 0) throw new Error('arena vacía');
      this.renderer.setSector(this.map);
      view.setCheck('arena', 'ok');
      view.setProgress(92);

      this.input = new InputManager(this.canvas, this.inputHooks(), this.settings);
      this.input.attach();
      this.hud = new Hud();
      this.hud.setMap(this.map);
      this.objectiveMarker = new ObjectiveMarker();
      this.eng = new EngineeringMonitor();

      this.applySettings();
      // Si se gira durante la carga pasiva, startMatch preparará la arena
      // al jugar. Un toque recibido en horizontal conserva la ruta rápida.
      if (!this.gate.blocked || this.app.dataset.screen === 'boot') {
        const warmed = await this.renderer.warmArena();
        if (!warmed) throw new Error('webgl2');
      }
      if (this.abort.signal.aborted) { stopBootWatch(); return; }
      this.loadMs = performance.now() - startedAt;
      this.settingsForm.attach(this.abort.signal);
      this.syncSettingsUI();
      this.refreshMenu();
      this.wireDisplayEvents();
      // Un boot completo nunca debe dejar el aviso o el Reintento del gate visibles,
      // ni dejar su intervalo vivo.
      stopBootWatch();
      view.setProgress(100);
      view.setMeta(t('boot.metaReadyFmt', { kib: this.wasmKib.toFixed(1), ms: this.loadMs.toFixed(0) }));

      this.bindGlobalUI();
      this.offLocaleChange = onLocaleChange(() => this.relocalize());
      const intent = takeIntent();
      // P4: ningún boot completo pasa por calibración; el menú es la pantalla de aterrizaje.
      this.dispatch({ type: 'boot-complete' });
      if (intent) this.activateControl(intent);

      // Engineering Mode solo desarrollo: bandera de query o F3 en partida.
      if (devEngineeringRequested(window.location.search) && this.eng.toggle(true)) {
        this.eng.update(performance.now(), this.engine.state, this.engineeringSources(), true);
        this.syncSettingsUI();
      }

      this.lastNow = performance.now();
      this.rafId = requestAnimationFrame(this.frame);
    } catch (error) {
      stopBootWatch();
      this.resetFallbackToError();
      view.setFailure(error);
      this.dispatch({ type: 'boot-failed' });
    }
  }

  /** Pantalla dedicada de navegador sin soporte: nombra lo que falta, el piso de
   *  versiones y la única acción útil (ir a un navegador actualizado; Reintentar
   *  no puede crear una capability). */
  private renderBootUnsupported(missing: readonly BootCapability[]): void {
    const section = byId('screen-fallback');
    section.dataset.boot = 'unsupported';
    byId('fallback-title').textContent = t('boot.unsupportedTitle');
    byId('fallback-detail').textContent = t('boot.unsupportedBody');
    const list = byId('fallback-missing');
    list.replaceChildren(...missing.map((id) => {
      const item = document.createElement('li');
      item.className = 'check';
      item.setAttribute('data-state', 'fail');
      const dot = document.createElement('span');
      dot.className = 'check__dot';
      item.append(dot, t(`boot.items${id[0].toUpperCase()}${id.slice(1)}` as CatalogKey));
      return item;
    }));
    list.hidden = false;
    byId('fallback-floor').textContent =
      `${t('boot.floor')}: ${BOOT_MINIMUM_BROWSERS.map((browser) => `${browser.name} ${browser.version}+`).join(' · ')}`;
    byId('fallback-floor').hidden = false;
    byId('fallback-retry').hidden = true;
  }

  /** El camino de error genérico conserva su forma original: la variante sin
   *  soporte y sus elementos extra solo existen mientras la pantalla lo dice. */
  private resetFallbackToError(): void {
    const section = byId('screen-fallback');
    section.dataset.boot = 'error';
    byId('fallback-missing').hidden = true;
    byId('fallback-floor').hidden = true;
    byId('fallback-retry').hidden = false;
  }

  private handleContextLost(): void {
    if (this.flow.screen === 'playing') this.pause('game');
    this.app.dataset.ctx = 'lost';
    byId('context-lost').hidden = false;
  }

  private handleContextRestored(): void {
    this.app.dataset.ctx = 'ok';
    byId('context-lost').hidden = true;
  }

  private dprCap(): number {
    const base = window.devicePixelRatio || 1;
    return Math.min(base, this.input?.usingTouch ? 1.75 : 2);
  }

  // --------------------------------------------------------------- screens

  /** Aplica el estado del flujo al DOM: pantalla visible, foco y puntero. */
  private apply(): void {
    this.syncFlashWarning();
    const flow = this.flow;
    const screen = flow.screen;
    if (screen === 'tutorial-handoff') renderTutorialHandoff(flow.outcome, flow.elapsedSeconds);
    this.app.dataset.screen = screen;
    if (screen === 'playing') this.wake.hold();
    else this.wake.release();
    this.objectiveMarker?.invalidate();
    if (screen === 'playing') {
      this.input?.reset();
      if (!this.gate.sync(true)) this.canvas.focus({ preventScroll: true });
      return;
    }
    this.objectiveMarker?.hide();
    this.input?.releasePointerLock();
    this.input?.reset();
    if (screen !== 'boot') {
      const section = this.app.querySelector(`#screen-${screen}`);
      if (!section?.contains(document.activeElement)) {
        const target = section?.querySelector<HTMLElement>('[data-autofocus]') ??
          section?.querySelector<HTMLElement>('[data-action], button, a');
        target?.focus({ preventScroll: true });
      }
    }
    this.gate.sync(this.inMatch);
  }

  /** Partida viva: jugando, en su pausa o cargando la arena. */
  private get inMatch(): boolean {
    const { screen, pauseOrigin } = this.flow;
    return screen === 'playing' || (screen === 'pause' && pauseOrigin === 'game') || this.preparingMatch;
  }

  /**
   * Girar a vertical en plena partida la pausa. Si todavía no corrió ningún tick, la simulación espera
   * detrás del aviso y arranca sola al girar: no hay nada que reanudar.
   */
  private onPostureChange(): void {
    if (this.flow.screen === 'playing') {
      if (!this.gate.blocked) this.restartClock();
      else if ((this.engine?.state.tick ?? 0) > 0) this.pause('game');
    }
    const visible = this.gate.sync(this.inMatch);
    if (visible) return;
    if (this.flow.screen === 'playing') this.canvas.focus({ preventScroll: true });
    else {
      this.app.querySelector<HTMLElement>('#screen-' + this.flow.screen + ' [data-autofocus]')?.focus({ preventScroll: true });
    }
  }

  /** El tiempo que pasó con la partida detenida no se simula. */
  private restartClock(): void {
    this.input?.reset();
    this.loop.reset();
    this.lastNow = performance.now();
  }

  /** Aplica un evento del flujo; devuelve falso si la transición no está permitida. */
  private dispatch(event: GameEvent): boolean {
    const next = transitionGame(this.flow, event);
    if (next === this.flow) return false;
    this.flow = next;
    this.apply();
    return true;
  }

  get currentScreen(): GameFlow['screen'] {
    return this.flow.screen;
  }

  /**
   * Gancho de automatización: avanza una partida en curso con entrada neutra hasta
   * que termina (muerte o tiempo). Se niega en práctica, que no tiene fin.
   */
  debugRunToEnd(maxTicks = 12_000): boolean {
    if (this.flow.screen !== 'playing' || this.flow.mode === 'practice' || !this.engine) return false;
    const neutral = new Float32Array(INPUT_LEN);
    for (let tick = 0; tick < maxTicks && this.engine.state.phase === PHASE.playing; tick += 1) {
      this.engine.tick(neutral);
    }
    return this.engine.state.phase === PHASE.win || this.engine.state.phase === PHASE.lose;
  }

  // ------------------------------------------------------------- match flow

  async startMatch(mode: Mode, mapId = 0, options: { tutorial?: boolean } = {}): Promise<void> {
    if (this.preparingMatch || !this.engine || !this.renderer || !this.input || this.renderer.isContextLost) return;
    if (transitionGame(this.flow, { type: 'start', mode, mapId }) === this.flow) return;

    this.audio.unlock();
    this.audio.resume();
    if (this.input.usingTouch && this.gate.phone) void enterLandscape(this.app);
    this.matchDate = utcDateKey(new Date());
    const seed = mode === 'daily' ? dailySeed(new Date()) : (Math.random() * 0xffffffff) >>> 0;
    const shotgunEnabled = isShotgunUnlocked(this.progress.state);
    const started = this.engine.start(
      buildStartOptions({
        mode,
        mapId,
        seed,
        aimAssist: this.settings.aimAssistTouch && this.input.usingTouch,
        autoReload: this.settings.autoReload,
        shotgun: shotgunEnabled,
      }),
    );
    if (!started) throw new Error(`no se pudo iniciar el sector ${mapId}`);
    this.matchShotgunEnabled = shotgunEnabled;

    this.syncMap();
    this.renderer.setQuality(this.quality.preset, this.dprCap());
    if (!this.renderer.arenaProgramsReady) {
      // New sector, quality or streamed material variant. The cover is its own
      // state: data-screen stays the flow screen. Reusing boot made a match
      // load look like a different flow to CSS, tests and embedders.
      this.preparingMatch = true;
      const view = new BootView();
      view.setProgress(92);
      view.setMeta(t('boot.metaInit'));
      this.app.dataset.loading = 'match';
      this.gate.sync(this.inMatch);
      let warmed = false;
      try {
        // Give the cover a paint before starting a potentially synchronous GL batch.
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        if (!this.abort.signal.aborted) warmed = await this.renderer.warmArena();
      } finally {
        this.preparingMatch = false;
        delete this.app.dataset.loading;
        if (!warmed && !this.abort.signal.aborted) this.apply();
      }
      if (!warmed || this.abort.signal.aborted) return;
    }
    this.finished = false;
    this.pending = null;
    this.submitting = false;
    this.renderer.resetFeedback();
    this.lastSeq = 0;
    this.events.length = 0;
    this.loop.reset();
    this.hud?.reset();
    this.hud?.setMatch(this.matchView(mode));
    this.lastNow = performance.now();

    this.tutorial = mode === 'practice' && options.tutorial !== false
      ? startTutorial(this.progress.state.tutorialSeen, options.tutorial === true) : null;
    this.tutorialTerminal = -1;
    this.objectiveMarker?.hide();
    this.tutorialOrigin = { x: this.engine.state.px, z: this.engine.state.pz };
    this.renderTutorialNow();

    this.dispatch({ type: 'start', mode, mapId });
    this.foley.reset();
    if (this.map) this.audio.enterRoom(this.map.theme);
    this.audio.play('wave');
    void this.input.requestPointerLock();
  }

  /** Toma el mapa que la simulación cargó: en Protocolo Diario lo decide la semilla, no el menú. */
  private syncMap(): void {
    if (!this.engine || !this.renderer) return;
    const data = this.engine.mapData();
    // El núcleo publica el mutador en el snapshot (H.mutator), no en la tabla del mapa.
    this.mutator = MUTATORS[this.engine.state.at(H.mutator)] ?? 'none';
    if (this.map?.id === data.id) return;
    this.map = data;
    this.renderer.setSector(data);
    this.hud?.setMap(data);
  }

  private matchView(mode: Mode): MatchView {
    const unlocked = this.unlockedWeapons();
    const sector = sectorInfo(clampSector(this.map?.id ?? 0));
    const labels: Record<Mode, { code: string; name: string }> = {
      run: { code: sector.code.replace('_', ' '), name: sector.title },
      overflow: { code: t('hud.overflowCode'), name: sector.title },
      daily: { code: t('hud.dailyCode'), name: sector.title },
      practice: { code: t('hud.practiceCode'), name: t('hud.practiceName') },
    };
    return {
      mode,
      sectorCode: labels[mode].code,
      sectorName: labels[mode].name,
      dateKey: this.matchDate,
      mutator: this.mutator,
      unlockedWeapons: unlocked,
    };
  }

  private unlockedWeapons(): number[] {
    return isShotgunUnlocked(this.progress.state)
      ? [WEAPON.sidearm, WEAPON.carbine, WEAPON.shotgun]
      : [WEAPON.sidearm, WEAPON.carbine];
  }

  private pauseSubtitleFor(): string {
    return this.flow.pauseOrigin === 'menu' ? t('pause.settingsSub') : pauseSubtitle(this.flow.mode, this.flow.mapId);
  }

  private pause(origin: PauseOrigin = this.flow.pauseOrigin): void {
    if (!this.dispatch({ type: 'pause', origin })) return;
    byId('pause-sub').textContent = this.pauseSubtitleFor();
    this.syncPauseLabels();
    this.audio.suspend();
  }

  private syncPauseLabels(): void {
    const resume = this.app.querySelector<HTMLElement>('#screen-pause [data-action="resume"]');
    if (resume) resume.textContent = this.flow.pauseOrigin === 'menu' ? t('pause.resumeBack') : t('pause.resume');
  }

  private resume(): void {
    if (!this.engine || this.renderer?.isContextLost || (this.gate.blocked && this.inMatch)) return;
    if (this.input?.usingTouch && this.gate.phone) void enterLandscape(this.app);
    if (!this.dispatch({ type: 'resume' })) return;
    this.loop.reset();
    this.lastNow = performance.now();
    this.audio.resume();
    void this.input?.requestPointerLock();
  }

  private openSettingsFromMenu(): void {
    if (!this.dispatch({ type: 'settings' })) return;
    byId('pause-sub').textContent = t('pause.settingsSub');
    this.syncPauseLabels();
  }

  private goToMenu(): void {
    // Volver desde la calibración de una pausa en curso regresa a la pausa: no hay
    // partida que abandonar. El menú es el destino solo sin partida viva detrás.
    if (this.flow.screen === 'calibrate' && this.flow.pauseOrigin === 'game') {
      if (this.dispatch({ type: 'open', screen: 'pause' })) {
        byId('pause-sub').textContent = this.pauseSubtitleFor();
        this.syncPauseLabels();
      }
      return;
    }
    if (!this.dispatch({ type: 'open', screen: 'menu' })) return;
    if (this.input?.usingTouch) leaveLandscape();
    this.audio.leaveRoom();
    this.audio.suspend();
    this.refreshMenu();
  }

  private openSectors(): void {
    if (!this.dispatch({ type: 'open', screen: 'sectors' })) return;
    renderSectorCards(this.progress.state);
  }

  private brief(mapId: number): void {
    if (!isSectorUnlocked(this.progress.state, clampSector(mapId))) return;
    if (!this.dispatch({ type: 'brief', mapId })) return;
    renderBriefing(clampSector(mapId));
  }

  private finish(won: boolean): void {
    if (this.finished || !this.engine) return;
    this.finished = true;
    const mode = this.flow.mode;
    const run = buildRunResult(this.engine.state, {
      mode,
      input: this.input?.usingTouch ? 'touch' : 'mouse',
      won,
      at: Date.now(),
    });
    const previousBest = bestScore(run.mode);
    saveScore(run);
    const before = this.progress.state;
    const after = this.recordOutcome(run);
    const truncated = this.engine.logTruncated;
    this.pending = this.capturePending(mode, won, truncated);
    renderResult(run, run.score > 0 && run.score > (previousBest ?? 0), truncated);
    this.lastRendered = { run, isRecord: run.score > 0 && run.score > (previousBest ?? 0), truncated };
    this.renderUnlocks(before, after, won);
    byId<HTMLInputElement>('board-name').value = this.progress.state.playerName;
    renderBoardPanel(this.boardPanel());
    this.dispatch({ type: 'finish' });
    this.audio.play(won ? 'win' : 'lose');
  }

  /** Actualiza el progreso con el resultado; el progreso es la fuente de unlocks y records. */
  private recordOutcome(run: RunResult): ProgressState {
    const state = this.progress.state;
    let next = state;
    if (this.flow.mode === 'run') {
      next = recordMission(state, {
        sector: clampSector(this.flow.mapId),
        won: run.won,
        score: run.score,
        timeMs: run.durationMs,
      });
    } else if (this.flow.mode === 'overflow') {
      next = recordOverflow(state, { wave: this.engine?.state.wave ?? 0, score: run.score });
    } else if (this.flow.mode === 'daily') {
      next = recordDailyPlay(state, this.matchDate);
    }
    return this.progress.update(next);
  }

  /** Conserva el registro elegible antes de que la siguiente partida reinicie el grabador. */
  private capturePending(mode: Mode, won: boolean, truncated: boolean): PendingRun {
    const runMode: RunMode = mode === 'run' ? 'mission' : mode;
    const board = boardFor({
      mode: runMode,
      mapId: this.flow.mapId,
      won,
      dateKey: this.matchDate,
      logTruncated: truncated,
      shotgunEnabled: this.matchShotgunEnabled,
    });
    const log = board === null ? new Uint8Array() : this.engine?.encodeLog() ?? new Uint8Array();
    return { board, reason: ineligibleReason(mode, won, this.matchShotgunEnabled), log, submitted: false };
  }

  private boardPanel(): BoardPanel {
    const pending = this.pending;
    if (!pending) return { kind: 'ineligible', reason: t('board.noPending') };
    if (pending.board === null) return { kind: 'ineligible', reason: pending.reason };
    return { kind: 'idle', where: boardLabel(pending.board) };
  }

  private renderUnlocks(before: ProgressState, after: ProgressState, won: boolean): void {
    const sector = clampSector(this.flow.mapId);
    const nextSector: SectorId | null = sector < 2 ? ((sector + 1) as SectorId) : null;
    const runWon = this.flow.mode === 'run' && won;
    const lines: string[] = [];
    if (runWon && nextSector !== null && isSectorUnlocked(after, nextSector) && !isSectorUnlocked(before, nextSector)) {
      lines.push(t('unlock.sectorFmt', { code: SECTORS[nextSector].code }));
    }
    if (runWon && sector === 1 && isShotgunUnlocked(after) && !isShotgunUnlocked(before)) {
      lines.push(t('unlock.shotgun'));
    }
    if (runWon && sector === 2 && isSectorCleared(after, sector) && !isSectorCleared(before, sector)) {
      lines.push(t('unlock.network'));
    }
    byId('result-unlock').textContent = lines.length ? t('unlock.fmt', { items: lines.join(' · ') }) : '';
    byId('result-unlock').hidden = lines.length === 0;
    byId('result-next').hidden = !(runWon && nextSector !== null);
  }

  private async submitBoard(): Promise<void> {
    const pending = this.pending;
    if (!pending || pending.board === null || pending.submitted || this.submitting) return;
    this.submitting = true;
    const input = byId<HTMLInputElement>('board-name');
    const name = sanitizeName(input.value);
    if (name !== null) this.progress.update(setPlayerName(this.progress.state, name));
    renderBoardPanel({ kind: 'sending' });

    const result = await submitRun({ name: input.value, log: pending.log });
    this.submitting = false;
    // La partida terminó o empezó otra mientras tanto: el panel ya pertenece a otra corrida.
    if (this.pending !== pending) return;
    if (result.status === 'ranked') {
      pending.submitted = true;
      renderBoardPanel({ kind: 'ranked', rank: result.rank, total: result.total, where: boardLabel(result.board) });
    } else if (result.status === 'rate-limited') {
      renderBoardPanel({ kind: 'rate-limited' });
    } else if (result.status === 'rejected') {
      renderBoardPanel({ kind: 'rejected', code: result.code });
    } else {
      renderBoardPanel({ kind: 'offline' });
    }
  }

  private refreshMenu(): void {
    const best = bestScore('run');
    byId('menu-record').textContent = t('menu.recordFmt', { score: best === null ? '—' : formatNumber(best) });
    renderMenu(this.progress.state);
  }

  // ----------------------------------------------------------- leaderboard

  private openLeaderboard(): void {
    if (!this.dispatch({ type: 'open', screen: 'leaderboard' })) return;
    void this.loadBoard(DEFAULT_BOARD);
  }

  private async loadBoard(tab: string): Promise<void> {
    const key = tab === 'daily' ? (`daily:${utcDateKey(new Date())}` as BoardKey) : (tab as BoardKey);
    const token = ++this.boardToken;
    this.app.querySelectorAll<HTMLElement>('[data-board]').forEach((node) => {
      const active = node.dataset.board === tab;
      node.classList.toggle('is-active', active);
      node.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    renderBoardLoading();
    const result = await fetchBoard(key, LEADERBOARD_LIMIT);
    if (token === this.boardToken) renderBoardRows(result);
  }

  // ------------------------------------------------------------------ tutorial

  private observeTutorialFrame(state: Snapshot): void {
    if (this.tutorial?.status !== 'active') return;
    const before = this.tutorial;
    this.setTutorialStep(observeTutorial(before, {
      metersMoved: Math.hypot(state.px - this.tutorialOrigin.x, state.pz - this.tutorialOrigin.z),
      shot: this.events.some((event) => event.type === EVT.shot),
      nodeActivated: before.step === TUTORIAL_TERMINAL_STEP &&
        (this.tutorialTerminal < 0 || this.terminalActive(state, this.tutorialTerminal)),
    }));
  }

  private setTutorialStep(next: TutorialState): void {
    if (next === this.tutorial) return;
    if (next.status !== 'active') {
      this.endTutorial(next);
      return;
    }
    const state = this.engine?.state;
    if (next.step === TUTORIAL_TERMINAL_STEP && state) {
      this.tutorialTerminal = this.map?.nodes[TUTORIAL_TERMINAL] && !this.terminalActive(state, TUTORIAL_TERMINAL)
        ? TUTORIAL_TERMINAL : this.nearestInactiveTerminal(state);
    }
    const advanced = this.tutorial?.status === 'active' && next.step > this.tutorial.step;
    this.tutorial = next;
    this.renderTutorialNow();
    if (advanced) this.celebrateTutorialStep();
    this.objectiveMarker?.invalidate();
  }

  private renderTutorialNow(): void {
    renderTutorial(this.tutorial, this.input?.usingTouch ? 'touch' : 'keyboard');
  }

  /** Avance no bloqueante: cue de audio y un destello breve del panel (apagado con reduceMotion). */
  private celebrateTutorialStep(): void {
    this.audio.play('step');
    if (this.settings.reduceMotion) return;
    const panel = byId('tutorial');
    panel.classList.remove('is-step-done');
    void panel.offsetWidth;
    panel.classList.add('is-step-done');
  }

  private endTutorial(outcome: TutorialOutcome): void {
    if (this.tutorial?.status !== 'active' || !this.engine) return;
    const elapsedSeconds = Math.floor(this.engine.state.tick * FIXED_DT);
    if (!this.dispatch({ type: 'tutorial-handoff', outcome, elapsedSeconds })) return;
    this.tutorial = null;
    renderTutorial(null);
    this.progress.update(markTutorialSeen(this.progress.state));
    this.settings = { ...this.settings, tutorialSeen: true };
    saveSettings(this.settings);
    this.audio.suspend();
  }

  private terminalActive(state: Snapshot, index: number): boolean {
    return state.at(NODE_BASE + index * NODE_STRIDE + N.active) > 0.5;
  }

  private nearestInactiveTerminal(state: Snapshot): number {
    const nodes = this.map?.nodes;
    if (!nodes) return -1;
    let target = -1, best = Infinity;
    for (let i = 0; i < nodes.length; i += 1) {
      if (this.terminalActive(state, i)) continue;
      const { x, y, z } = nodes[i];
      const distanceSquared = (x - state.px) ** 2 + (y - state.py) ** 2 + (z - state.pz) ** 2;
      if (distanceSquared < best) { best = distanceSquared; target = i; }
    }
    return target;
  }

  private trackedTerminal(state: Snapshot): number {
    if (state.phase !== PHASE.playing) return -1;
    if (this.tutorial?.status !== 'active') return this.nearestInactiveTerminal(state);
    return this.tutorial.step === TUTORIAL_TERMINAL_STEP ? this.tutorialTerminal : -1;
  }

  /** Mirror the existing node bar at the reticle while the switch is in reach: vive en core/channel-ring. */

  // ------------------------------------------------------------------ loop

  private frame = (now: number): void => {
    this.rafId = requestAnimationFrame(this.frame);
    const rawDt = this.lastNow === 0 ? 1 / 60 : (now - this.lastNow) / 1000;
    this.lastNow = now;
    const frameMs = rawDt * 1000;
    this.eng?.pushFrame(frameMs);

    if (!this.renderer) return;

    if (this.flow.screen === 'playing' && this.gate.blocked) return;
    if (this.flow.screen === 'playing' && this.renderer.isContextLost) {
      this.pause('game');
    } else if (this.flow.screen === 'playing' && this.engine && this.input) {
      const step = this.loop.advance(rawDt);
      if (step.dropped > 0) this.engine.noteDropped(step.dropped);
      if (step.steps > 0) {
        this.input.beginFrame();
        for (let i = 0; i < step.steps; i += 1) {
          this.input.writeTo(this.input.buffer, i === 0);
          this.engine.tick(this.input.buffer);
        }
      }

      // El tope salta el dibujo, no los ticks. La calidad ve el intervalo real
      // del monitor: un tope de 30 no debe parecer un equipo lento.
      if (!this.pacer.present(frameMs, this.settings.frameRate)) {
        this.maybeAdaptQuality(frameMs, now);
        return;
      }

      const state = this.engine.state;
      this.events.length = 0;
      state.readEvents(this.lastSeq, this.events);
      if (this.events.length > 0) {
        this.lastSeq = this.events[this.events.length - 1].seq;
      }
      const tracked = this.trackedTerminal(state);
      const renderStart = performance.now();
      this.renderer.renderGame(state, step.alpha, rawDt, this.events, tracked);
      const renderCpuMs = performance.now() - renderStart;
      this.consumeEvents(this.events, state.tick);
      this.hearWorld(state);
      this.hud?.update(state, this.input.usingTouch);
      this.channelRing.update(state);
      const node = this.map?.nodes[tracked];
      if (node) {
        const metres = Math.hypot(node.x - state.px, node.y - state.py, node.z - state.pz);
        this.objectiveMarker?.update(this.renderer.objectiveClip, tracked, metres, this.input.usingTouch,
          state.interacting === tracked, this.settings.hudScale);
      } else this.objectiveMarker?.hide();
      this.maybeAdaptQuality(frameMs, now, renderCpuMs);
      this.eng?.update(now, state, this.engineeringSources());
      this.observeTutorialFrame(state);
      if (state.phase === PHASE.win) this.finish(true);
      if (state.phase === PHASE.lose) this.finish(false);
    } else if (this.pacer.present(frameMs, this.settings.frameRate)) {
      // The match cover used to borrow data-screen=boot, which made renderOrbit
      // return early. Keep that: don't draw under the cover, so the first arena
      // frame still finds shaders already linked.
      if (!this.preparingMatch && !this.gate.blocked) this.renderer.renderOrbit(rawDt);
      this.eng?.update(now, this.engine?.state ?? null, this.engineeringSources());
    }
  };

  private maybeAdaptQuality(frameMs: number, now: number, renderCpuMs?: number): void {
    const change = this.quality.sample(frameMs, now, renderCpuMs);
    if (change.changed && this.renderer) {
      this.renderer.setQuality(change.preset, this.dprCap());
      this.renderer.resize();
    }
  }

  private hearWorld(state: Snapshot): void {
    this.audio.listen({ x: state.px, y: state.py + PLAYER.eyeHeight, z: state.pz }, state.yaw, state.pitch);
    this.audio.setHealth(state.hp / Math.max(1, state.hpMax));
    this.foley.update(state, this.renderer?.stride ?? 0);
  }

  private consumeEvents(events: readonly WorldEvent[], tick: number): void {
    presentEvents(events, tick, this.audio, this.hud);
  }

  /** Fuentes de solo lectura que el monitor de engineering necesita por refresco. */
  private engineeringSources(): EngineeringSources {
    return { renderer: this.renderer, wasmKib: this.wasmKib, loadMs: this.loadMs, bootAt: this.bootAt };
  }

  // ------------------------------------------------------------- UI wiring

  private inputHooks(): InputHooks {
    return {
      onPause: () => {
        if (this.preparingMatch) return;
        const action = this.flow.screen === 'tutorial-handoff' ? 'menu' : escapeAction(this.flow);
        if (action === 'pause') this.pause('game');
        else if (action === 'resume') this.resume();
        else if (action === 'menu') this.goToMenu();
        else if (action === 'sectors') this.openSectors();
      },
      onEngineering: () => this.toggleEngineering(),
      onTutorialKey: (action, repeat) => {
        if (this.flow.screen !== 'playing' || !this.tutorial) return false;
        if (repeat) return true;
        if (action === 'continue') this.setTutorialStep(continueTutorial(this.tutorial));
        else if (this.skipConfirm.press(performance.now()) === 'skip') this.setTutorialStep(skipTutorial(this.tutorial));
        else this.toast(t('toast.tutorialSkip'));
        return true;
      },
      onPointerLockLost: () => {
        if (this.flow.screen !== 'tutorial-handoff' && pointerLockLostAction(this.flow, this.input?.usingTouch ?? false) === 'pause') {
          this.pause('game');
        }
      },
      onPointerLockError: () => {
        if (this.flow.screen !== 'tutorial-handoff' && pointerLockErrorAction(this.flow) === 'hint') this.toast(t('toast.pointerLock'));
      },
      isPlaying: () => this.flow.screen === 'playing',
      onTouchDetected: () => {
        this.app.classList.add('is-touch');
        this.applySettings();
        this.renderTutorialNow();
      },
      onMouseDetected: () => {
        this.app.classList.remove('is-touch');
        this.applySettings();
        this.renderTutorialNow();
      },
      getWeapon: () => this.engine?.state.weapon ?? WEAPON.sidearm,
      canFire: () => !this.engine || (this.engine.state.at(H.fireCooldown) <= 0 && !this.engine.state.reloading),
      lookScale: () => (this.engine ? zoomLookScale(this.engine.state.ads) : 1),
      unlockedWeapons: () => this.unlockedWeapons(),
    };
  }

  private toggleEngineering(): void {
    if (!this.eng) return;
    const visible = this.eng.toggle();
    // Opening the panel must not depend on the next render or simulation tick.
    if (visible) this.eng.update(performance.now(), this.engine?.state ?? null, this.engineeringSources(), true);
    this.settings = { ...this.settings, telemetry: visible };
    saveSettings(this.settings);
    this.syncSettingsUI();
  }

  private bindGlobalUI(): void {
    const signal = this.abort.signal;
    this.app.addEventListener(
      'click',
      (event) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;

        const control = target.closest<HTMLElement>('[data-action], [data-goto]');
        if (control) {
          this.activateControl(control);
          return;
        }

        const boardEl = target.closest<HTMLElement>('[data-board]');
        if (boardEl) {
          this.audio.play('ui');
          void this.loadBoard(boardEl.dataset.board ?? DEFAULT_BOARD);
          return;
        }

        const tab = target.closest<HTMLElement>('[data-tab]');
        if (tab) {
          this.audio.play('ui');
          const name = tab.dataset.tab;
          this.app.querySelectorAll('[data-tab]').forEach((node) => {
            const active = node === tab;
            node.classList.toggle('is-active', active);
            node.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          this.app.querySelectorAll('[data-pane]').forEach((node) => {
            node.classList.toggle('is-active', (node as HTMLElement).dataset.pane === name);
          });
          this.app.querySelectorAll<HTMLElement>('#screen-pause [role="tab"]').forEach((node) => {
            node.tabIndex = node === tab ? 0 : -1;
          });
        }
      },
      { signal },
    );

    byId('board-name').addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        void this.submitBoard();
      },
      { signal },
    );

    this.app.addEventListener('pointerdown', () => this.audio.unlock(), { passive: true, signal });
    this.app.addEventListener('keydown', () => this.audio.unlock(), { passive: true, signal });
    this.app.addEventListener('keydown', (event) => {
      if (this.gate.blocked || this.flow.screen !== 'pause') return;
      const dialog = this.app.querySelector<HTMLElement>('#screen-pause');
      if (dialog) trapModalTab(event, dialog);
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const tabs = [...this.app.querySelectorAll<HTMLButtonElement>('#screen-pause [role="tab"]')];
      const current = tabs.findIndex((node) => node === document.activeElement);
      if (current < 0) return;
      event.preventDefault();
      const next = tabs[(current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      next?.click();
      next?.focus();
    }, { signal });
  }

  private activateControl(control: HTMLElement): void {
    this.audio.unlock();
    this.audio.play('ui');
    if (control.dataset.action !== undefined) void this.handleAction(control.dataset.action, control);
    else if (control.dataset.goto !== undefined) this.navigate(control.dataset.goto);
  }

  private navigate(goto: string): void {
    if (goto === 'menu') this.goToMenu();
    else if (goto === 'sectors') this.openSectors();
    else if (goto === 'leaderboard') this.openLeaderboard();
    else if (goto === 'calibrate' || goto === 'about') this.dispatch({ type: 'open', screen: goto });
  }

  /**
   * Reiniciar y Salir al menú desde la pausa de una partida en curso descartan el progreso: la
   * primera pulsación pide confirmar en el propio botón. Fuera de ese caso ejecutan de inmediato.
   */
  private confirmInPause(action: string, element: HTMLElement, label: string): boolean {
    if (this.flow.screen !== 'pause' || this.flow.pauseOrigin !== 'game') return true;
    let gate = this.destructiveConfirm.get(action);
    if (!gate) {
      gate = new SkipConfirm(3000);
      this.destructiveConfirm.set(action, gate);
    }
    if (gate.press(performance.now()) === 'skip') {
      element.textContent = label;
      return true;
    }
    element.textContent = t('pause.confirm');
    window.setTimeout(() => { element.textContent = label; }, 3000);
    return false;
  }

  private async handleAction(action: string, element: HTMLElement): Promise<void> {
    switch (action) {
      case 'mission':
        this.openSectors();
        break;
      case 'overflow':
        await this.startMatch('overflow', 0);
        break;
      case 'daily':
        await this.startMatch('daily', 0);
        break;
      case 'practice':
        await this.startMatch('practice', 0);
        break;
      case 'reduce-flashes':
        this.updateSettings({ reduceFlashes: true });
        this.syncFlashWarning();
        break;
      case 'play':
        // P4: Jugar entra directo a la arena del sector recomendado; el sector es
        // una línea no bloqueante del menú y la cadena de campaña queda para resultados.
        await this.startMatch('run', recommendedSector(this.progress.state));
        break;
      case 'tutorial-replay':
        await this.startMatch('practice', 0, { tutorial: true });
        break;
      case 'tutorial-continue':
        if (this.flow.screen === 'playing' && this.tutorial) this.setTutorialStep(continueTutorial(this.tutorial));
        break;
      case 'tutorial-skip':
        if (this.flow.screen === 'playing' && this.tutorial) this.setTutorialStep(skipTutorial(this.tutorial));
        break;
      case 'tutorial-start':
        if (this.flow.screen === 'tutorial-handoff') await this.startMatch('run', recommendedSector(this.progress.state));
        break;
      case 'tutorial-practice':
        if (this.flow.screen === 'tutorial-handoff') this.resume();
        break;
      case 'brief':
        this.brief(Number(element.dataset.sector));
        break;
      case 'start-mission':
        await this.startMatch('run', clampSector(this.flow.mapId));
        break;
      case 'next-sector':
        if (clampSector(this.flow.mapId) < 2) await this.startMatch('run', clampSector(this.flow.mapId) + 1);
        break;
      case 'submit-board':
        await this.submitBoard();
        break;
      case 'settings':
        this.openSettingsFromMenu();
        break;
      case 'resume':
        if (this.flow.pauseOrigin === 'menu') this.goToMenu();
        else this.resume();
        break;
      case 'restart':
        if (!this.confirmInPause(action, element, t('pause.restart'))) break;
        await this.startMatch(this.flow.mode, this.flow.mapId);
        break;
      case 'menu':
        if (!this.confirmInPause(action, element, t('pause.quit'))) break;
        this.goToMenu();
        break;
      case 'gate-menu':
        if (this.flow.screen === 'playing') this.pause('game');
        else if (!this.confirmInPause(action, element, t('gate.menu'))) break;
        this.goToMenu();
        break;
      case 'engineering':
        this.toggleEngineering();
        break;
      case 'reset-settings':
        this.settings = resetSettings();
        this.applySettings();
        this.syncSettingsUI();
        this.toast(t('toast.reset'));
        break;
      case 'retry':
        window.location.reload();
        break;
      default:
        break;
    }
  }

  private toastTimer = 0;

  private toast(message: string): void {
    const node = byId('toast');
    node.textContent = message;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      node.textContent = '';
    }, 2200);
  }

  private wireDisplayEvents(): void {
    const signal = this.abort.signal;
    const onResize = (): void => {
      this.renderer?.resize();
    };
    window.addEventListener('resize', onResize, { signal });
    window.addEventListener(
      'orientationchange',
      () => {
        this.input?.reset();
        window.setTimeout(onResize, 220);
      },
      { signal },
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          if (this.flow.screen === 'playing') this.pause('game');
          this.audio.suspend();
        }
      },
      { signal },
    );
    window.addEventListener(
      'blur',
      () => {
        if (this.flow.screen === 'playing') this.pause('game');
      },
      { signal },
    );
    window.addEventListener(
      'pagehide',
      () => {
        if (this.flow.screen === 'playing') this.pause('game');
      },
      { signal },
    );
    window.addEventListener('beforeunload', () => cancelAnimationFrame(this.rafId), { signal });
    byId('btn-pause-hud').addEventListener('click', () => this.pause('game'), { signal });

    if (window.matchMedia('(pointer: coarse)').matches) {
      this.app.classList.add('is-touch');
    }
    this.motionPreference.addEventListener('change', () => this.applyMotionPreference(), { signal });
  }

  // ---------------------------------------------------------------- settings

  /** Aplica un parche de ajustes, lo persiste y resincroniza todos los controles. */
  private syncFlashWarning(): void {
    const note = this.app.querySelector<HTMLElement>('#menu-flash');
    if (note) note.hidden = this.settings.reduceFlashes;
  }

  private updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    if (patch.audioEnabled !== undefined) this.audio.unlock();
    this.applySettings();
    this.syncSettingsUI();
  }

  private applySettings(): void {
    applySettingsToRuntime(this.settingsContext(), this.settings);
  }

  private applyMotionPreference(): void {
    applyMotionPreferenceToRuntime(this.settingsContext(), this.settings);
  }

  /** Superficies que la aplicación de ajustes necesita; se arman por llamada. */
  private settingsContext(): SettingsApplyContext {
    return {
      app: this.app,
      motionPreference: this.motionPreference,
      hooks: this.hooks,
      audio: this.audio,
      input: this.input,
      quality: this.quality,
      renderer: this.renderer,
      hud: this.hud,
      objectiveMarker: this.objectiveMarker,
      dprCap: this.dprCap(),
    };
  }

  private syncSettingsUI(): void {
    const view: SettingsView = {
      settings: this.settings,
      telemetry: this.eng?.visible ?? this.settings.telemetry,
      usingTouch: this.input?.usingTouch ?? false,
      gfxDetail: t('pause.gfxDetailFmt', {
        preset: this.renderer?.preset.name ?? '—',
        dpr: (this.renderer?.dpr ?? 1).toFixed(2),
        assist: this.settings.aimAssistTouch ? t('pause.assistOn') : t('pause.assistOff'),
      }),
    };
    this.settingsForm.sync(view);
  }

  /** Re-render en vivo de lo que ya está en pantalla: el cambio de locale no recarga. */
  private relocalize(): void {
    this.refreshMenu();
    if (this.flow.screen === 'pause') {
      byId('pause-sub').textContent = this.pauseSubtitleFor();
      this.syncPauseLabels();
    }
    if (this.flow.screen === 'sectors') renderSectorCards(this.progress.state);
    if (this.flow.screen === 'briefing') renderBriefing(clampSector(this.flow.mapId));
    if (this.flow.screen === 'result') {
      if (this.lastRendered) renderResult(this.lastRendered.run, this.lastRendered.isRecord, this.lastRendered.truncated);
      renderBoardPanel(this.boardPanel());
    }
    if (this.flow.screen === 'tutorial-handoff') renderTutorialHandoff(this.flow.outcome, this.flow.elapsedSeconds);
    this.hud?.relocalize();
    this.eng?.relocalize();
    this.syncSettingsUI();
  }

  dispose(): void {
    this.offLocaleChange?.();
    this.abort.abort();
    cancelAnimationFrame(this.rafId);
    this.input?.detach();
    this.objectiveMarker?.dispose();
    this.renderer?.dispose();
    this.audio.dispose();
  }
}
