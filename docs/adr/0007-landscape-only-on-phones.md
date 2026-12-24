# ADR 0007 — En teléfono se juega solo en horizontal

- Estado: aceptado
- Fecha: 2026-12-24

## Contexto

El juego corría en vertical con una pista que decía «gira el teléfono». A 390 px de ancho el campo de visión
horizontal quedaba en la mitad, los dos pulgares tapaban la acción y el HUD se solapaba en los teléfonos chicos (límite
anotado en `GAME_AUDIT.md`). Nadie debería perder una partida por eso.

## Decisión

- En un teléfono de pie, la partida **no avanza**: un aviso a pantalla completa pide girar y el tick queda en
  cero. Si se gira a mitad de partida, el juego se pausa y no se puede continuar hasta volver a horizontal.
- Los menús, el briefing y los resultados siguen funcionando en vertical.
- Donde el navegador lo permite (Android, app instalada) se pide pantalla completa y el bloqueo de orientación, solo en
  teléfonos: en una tableta con teclado, Safari usa Escape para salir de pantalla completa y la partida no se pausaba.
  En iOS no existe esa API: ahí el aviso es la única vía.
- «Teléfono» es puntero táctil, pantalla en vertical y lado corto menor a 600 px. Una ventana angosta de escritorio y
  una tableta no se bloquean: tienen espacio.

## Consecuencias

- **WCAG 2.2, criterio 1.3.4** pide no restringir la orientación salvo que sea esencial. Se toma la excepción por la
  misma razón que la da la norma: con dos sticks y campo de visión horizontal, la función no existe en vertical. Quien
  tenga el teléfono fijo en vertical puede usar los menús, no la partida; está anotado en `ACCESSIBILITY_CHECKLIST.md`.
- El aviso es un diálogo con foco atrapado y nombre accesible, no una imagen.
- Los specs móviles en vertical giran la pantalla antes de jugar (`turnSideways` en `tests/e2e/support.ts`).
