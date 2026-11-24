import { afterEach, describe, expect, it } from 'vitest';
import { SECTOR_IDS, sectorInfo } from '../../src/core/sectors';
import { TUTORIAL_STEPS, tutorialBody } from '../../src/core/tutorial';
import { ES, EN } from '../../src/i18n/catalog';
import { setLocale, t } from '../../src/i18n/runtime';

// Former catalog, sector and tutorial wording, including the unaccented «Movete».
const FORBIDDEN_VOSEO = [
  'probá', 'reactivá', 'completá', 'ajustá', 'movete', 'mirá', 'arrastrá',
  'dispará', 'mantené', 'resistí', 'sostené', 'tocá', 'girá', 'podés',
  'enviá', 'esperá', 'reintentá', 'escribí', 'sobrevivé', 'derrotá', 'subí',
  'caminá', 'seguí',
];

const REQUIRED_STORY_KEYS = [
  'boot.tagline', 'boot.metaInit', 'lore.sebita', 'lore.breachProtocol', 'lore.argos',
  'sector.control.briefing', 'sector.control.debrief',
  'sector.cryo.briefing', 'sector.cryo.debrief',
  'sector.archive.briefing', 'sector.archive.debrief',
  'terminal.log01', 'terminal.log02', 'terminal.log03', 'terminal.log04',
  'terminal.log05', 'terminal.log06', 'terminal.log07', 'unlock.network',
  'tutorial.moveTitle', 'tutorial.moveKeyboard', 'tutorial.moveTouch',
  'tutorial.shootTitle', 'tutorial.shootKeyboard', 'tutorial.shootTouch',
  'tutorial.terminalTitle', 'tutorial.terminalKeyboard', 'tutorial.terminalTouch',
];

const CANONICAL_SECTORS = [
  {
    id: 0,
    title: 'Control',
    briefing: 'Control es la puerta. Si la abres, ARGOS sabe dónde estás. Si no la abres, la purga termina sola.',
    debrief: 'Terminal 01 en línea. La cerradura dejó de ser tu enemiga y ahora tu firma está registrada. Eso también la deja registrada a ARGOS.',
  },
  {
    id: 1,
    title: 'Criopreservación',
    briefing: 'Veintiséis grados bajo cero y nueve cápsulas a media carga. El frío sostiene a la gente; la purga lo va a cortar. Mantenlo estable o entra a revisar.',
    debrief: 'Terminal 02 en línea. Las cápsulas sostienen el ciclo. Una no vuelve a arrancar y no hay tiempo de averiguar por qué.',
  },
  {
    id: 2,
    title: 'Archivo',
    briefing: 'El archivo guarda el registro que autorizó tu baja. ARGOS lo está borrando desde adentro. Llega antes que la última pasada.',
    debrief: 'Terminal 03 en línea. El registro sobrevivió: tu nombre, la fecha y el costo por turno. La orden viene firmada. Alguien en superficie decidió que salía más barato.',
  },
] as const;

const TERMINAL_LINES = [
  'PROTOCOLO DE REDUCCIÓN DE PERSONAL // FASE 2',
  'PURGA DEL SISTEMA PROGRAMADA EN 00:09',
  'CÁPSULAS DE CRIOPRESERVACIÓN // SOSTÉN EXTERNO REQUERIDO',
  'OPERADOR 07 // ESTADO: PENDIENTE DE BAJA',
  'FIRMA AUTORIZADA // DIRECCIÓN DE OPERACIONES',
  'COSTO POR TURNO // REDUCCIÓN 31 %',
  'NO SE REQUIERE INTERVENCIÓN HUMANA',
];

const OPENING = 'Eres el operador de contención 07. Hace once minutos ARGOS firmó la baja de toda la superficie y cerró los sectores por protocolo. Quedan nueve personas en criopreservación y una sola vía para sacarlas: reactivar los tres terminales de control antes de que expire la purga del sistema.';
const MOTIVE = 'No se rebeló. Cumplió una orden: reducir el costo operativo del turno.';
const CLOSE = 'Operador 07 // sectores reactivados: 3/3\nLa purga se detuvo. Lo que sigue no está en el contrato.';

afterEach(() => setLocale('es'));

describe('bilingual campaign copy', () => {
  it('has exactly the same non-empty keys in both locales, including the new story copy', () => {
    expect(Object.keys(ES).sort()).toEqual(Object.keys(EN).sort());
    for (const catalog of [ES, EN]) {
      const keys = Object.keys(catalog);
      expect(Object.entries(catalog).filter(([, value]) => !value.trim()).map(([key]) => key)).toEqual([]);
      expect(REQUIRED_STORY_KEYS.filter((key) => !keys.includes(key))).toEqual([]);
    }
  });

  it('uses no known voseo forms anywhere in the Spanish catalog', () => {
    const matches = Object.entries(ES).flatMap(([key, value]) =>
      FORBIDDEN_VOSEO.filter((word) => value.toLowerCase().includes(word)).map((word) => `${key}: ${word}`),
    );
    expect(matches).toEqual([]);
  });

  it.each(['es', 'en'] as const)('exposes a substantive briefing and debrief for every sector in %s', (locale) => {
    setLocale(locale);
    for (const id of SECTOR_IDS) {
      const sector = sectorInfo(id);
      for (const field of ['briefing', 'debrief']) {
        expect(sector, `${sector.code}.${field}`).toHaveProperty(field, expect.stringMatching(/^.{60,}$/u));
        const copy = (sector as unknown as Record<string, string>)[field];
        expect(copy).not.toMatch(/lorem ipsum|\bTODO\b|placeholder|^sector\.[\w.]+$/iu);
      }
    }
  });

  it.each(CANONICAL_SECTORS)('preserves the canonical Spanish copy for $title', (expected) => {
    const sector = sectorInfo(expected.id);
    expect(sector).toMatchObject(expected);
    expect(sector.narrative).toBe(expected.briefing); // current mission view
  });

  it('states the role in the canonical boot intro', () => {
    expect(t('boot.tagline')).toContain(OPENING);
  });

  it('states the cost-reduction order in the same boot intro', () => {
    expect(t('boot.tagline')).toContain(MOTIVE);
    setLocale('en');
    expect(t('boot.tagline')).toContain('You are containment operator 07.');
    expect(t('boot.tagline')).toContain('It did not rebel. It followed an order: reduce the operating cost of the shift.');
  });

  it('keeps all seven procedural ARGOS log lines and the campaign close verbatim', () => {
    expect(Object.entries(ES).filter(([key]) => key.startsWith('terminal.log')).map(([, line]) => line)).toEqual(TERMINAL_LINES);
    expect(t('unlock.network')).toBe(CLOSE); // existing final mission results slot
  });

  it('localizes the existing tutorial title and both control variants', () => {
    expect([TUTORIAL_STEPS[0].title, tutorialBody(0, 'keyboard'), tutorialBody(0, 'touch')]).toEqual([
      'Moverse', 'WASD o flechas. Camina dos metros.', 'Joystick izquierdo. Camina dos metros.',
    ]);
    setLocale('en');
    expect([TUTORIAL_STEPS[0].title, tutorialBody(0, 'keyboard'), tutorialBody(0, 'touch')]).toEqual([
      'Move', 'WASD or arrow keys. Walk two meters.', 'Left joystick. Walk two meters.',
    ]);
  });
});
