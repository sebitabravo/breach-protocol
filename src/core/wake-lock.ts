/** Evita que la pantalla se apague en plena partida. Si el navegador no lo ofrece, no pasa nada. */
export class ScreenWake {
  private lock: WakeLockSentinel | null = null;
  private wanted = false;

  constructor(signal: AbortSignal) {
    // El sistema suelta el bloqueo al ocultar la pestaña; se pide de nuevo al volver si la partida sigue.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.wanted) void this.request();
    }, { signal });
  }

  hold(): void {
    this.wanted = true;
    void this.request();
  }

  release(): void {
    this.wanted = false;
    void this.lock?.release().catch(() => {});
    this.lock = null;
  }

  private async request(): Promise<void> {
    if (this.lock && !this.lock.released) return;
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (!lock) return;
      if (this.wanted) this.lock = lock;
      else void lock.release();
    } catch {
      // Batería baja o permiso denegado: la partida sigue igual.
    }
  }
}
