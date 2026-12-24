# ADR 0006 — Modelos de Blender y luz horneada

- Estado: aceptado
- Fecha: 2026-12-24
- Cambia: las armas y los robots modelados en TypeScript (T-15 conserva el esqueleto y el dibujo instanciado) y el
  descarte de los guantes que registraba `art-direction.md`

## Contexto

Los robots, las armas y los racks se armaban con cajas y cilindros en TypeScript. El techo de esa técnica se veía en
pantalla: cantos sin bisel, un solo material por pieza, luz plana lejos del sol direccional. El objetivo era subir el
realismo sin romper tres cosas: el presupuesto de draw calls, el arranque sin pedir modelos y el determinismo del
núcleo, del que depende la clasificación por replay.

## Decisión

- **Los modelos se escriben en Python para Blender** (`art/blender/`) y se hornean a un atlas PBR por familia. El
  repositorio guarda el código que los genera, no solo el resultado.
- **La geometría va incrustada en el JavaScript**, cuantizada. Los contratos previos siguen: ningún pedido `.glb`,
  mismas articulaciones, misma boca de arma, mismas cajas de colisión.
- **La luz fija se hornea con Cycles** en una grilla de sondas de un metro con seis colores por sonda, uno por
  sentido de cada eje. Los materiales la muestrean por píxel desde una textura 3D y el arma la muestrea en la CPU. Las
  luces en vivo quedan para lo que se mueve: sol con sombras, fogonazo y activación de terminales.
- **El núcleo no cambia.** Todo esto es presentación: los replays anteriores siguen verificando.

## Alternativas

| Opción | Por qué no |
| --- | --- |
| GLB por red | Rompe el contrato de arranque y suma un estado de carga por modelo |
| Mapas de luz por superficie | Exigen un segundo juego de UV sin solapes en geometría que se genera al vuelo |
| Oclusión en espacio de pantalla | Cuesta por píxel en cada cuadro y no aporta rebotes ni color |
| Más luces en vivo | Cada luz puntual se paga en todos los materiales, y no rebota |

## Consecuencias

- Cambiar una sala o sus luminarias obliga a volver a hornear su luz (unos 70 s).
- El primer cuadro de una partida puede salir con la luz de reserva: la horneada entra en 0,8 s cuando llega.
- Sin WebGL 2 o sin `DecompressionStream` se juega con las luces en vivo de antes.
- En teléfonos los atlas se achican a 1024 al cargarlos: las tres familias bajan de unos 120 MB de video a 40.
- El costo por cuadro sube. Medido en `docs/PERFORMANCE_REPORT.md`.
