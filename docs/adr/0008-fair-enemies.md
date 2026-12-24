# ADR 0008 — Lo que el jugador puede hacer contra cada enemigo

- Estado: aceptado
- Fecha: 2026-12-24
- Sube `SCORE_VERSION`, `OVERFLOW_SCORE_VERSION` y `LOG_VERSION` a 6

## Contexto

Con la IA v5, tres amenazas no tenían respuesta. Medido con el núcleo:

- El centinela acertaba el 100 % a 11 m, su distancia preferida, aunque el jugador corriera.
- La embestida del interceptor daba entre el 97 y el 100 % de las veces aunque el jugador se corriera de lado 0,15 s
  después del aviso. Fijaba el rumbo al terminar el aviso y además anticipaba el movimiento.
- Todos los enemigos entraban por el mismo punto del mapa si el jugador no se movía, y en el sector 02 también si se movía.

Además, el interceptor carga siempre a más de 60° del frente del jugador, y en 16:9 la cámara muestra 54° por lado: su
aviso visual casi nunca estaba en pantalla cuando empezaba.

## Qué hacen otros juegos

| Tema | Referencia | Regla |
| --- | --- | --- |
| Puntería | Half-Life 2, [`ai_basenpc.cpp`](https://github.com/ValveSoftware/source-sdk-2013/blob/master/src/game/server/ai_basenpc.cpp) (`GetActualShootTrajectory`) | El NPC apunta por delante de un blanco que cruza. Como la bala es instantánea, eso lo hace fallar: premia moverse de lado y castiga moverse por la línea de tiro |
| Embestida | DOOM, [`p_enemy.c`](https://github.com/id-Software/DOOM/blob/master/linuxdoom-1.10/p_enemy.c) (`A_SkullAttack`) | El rumbo queda fijo al lanzarse |
| Embestida | Half-Life 2: Episode Two, [`npc_hunter.cpp`](https://github.com/ValveSoftware/source-sdk-2013/blob/master/src/game/server/episodic/npc_hunter.cpp) | La carga se corta apenas pasa de largo |
| Aparición | Quake III, [`g_client.c`](https://github.com/id-Software/Quake-III-Arena/blob/master/code/game/g_client.c) (`SelectRandomFurthestSpawnPoint`) | Al azar entre la mitad más lejana |
| Aparición | Left 4 Dead, [presentación de Mike Booth](https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf) | Los infectados especiales aparecen donde los jugadores no ven |
| Aviso fuera de cuadro | [Witchfire](https://www.theastronauts.com/2022/07/what-is-the-warning-system-and-how-it-works-in-witchfire/) | Una flecha, solo cuando el enemigo que no se ve está por atacar |
| Señales por dos canales | [XAG 103](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/103) | Lo que se avisa con sonido se avisa también con imagen |

El tiempo de reacción de referencia es 0,28 s ante un sonido y 0,33 s ante una luz
([Shelton y Kumar, 2010](https://coachsci.sdsu.edu/csa/vol191/shelton.htm), 14 personas).

Ninguna fuente da porcentajes de acierto. Los de abajo son decisión de este juego.

## Decisión

- **Centinela.** Cada bala se adelanta al jugador entre 0 y 0,16 s de su velocidad lateral. Quieto o corriendo hacia él,
  acierta; cruzando, falla más cuanto más rápido, igual de cerca que de lejos.
- **Interceptor.** El rumbo se fija junto con el aviso, hacia donde el jugador estará si no cambia de movimiento. El aviso
  dura 0,60 s (antes 0,45). La embestida termina al llegar a su punto, no 0,9 s después.
- **Apariciones.** Donde no se ven ni la cabeza ni los hombros del robot, a 9 m o más, nunca dos seguidas por el mismo punto, y al azar (con la
  semilla de la partida) entre la mitad más lejana de los puntos que quedan. Si no queda ninguno, cede primero la
  repetición y al final la vista.
- **Lo que se ve.** El núcleo emite `ENEMY_MISS` con el punto donde terminó la bala, para que el trazo no llegue al
  jugador cuando falló. El HUD señala con un galón ámbar la embestida que viene de fuera de cuadro.

## Resultado

| Medida | v5 | v6 |
| --- | --- | --- |
| Centinela a 11 m: quieto / cruzando a pie / cruzando a la carrera | 100 / 100 / 100 % | 100 / 62 / 48 % |
| Embestida contra quien se corre de lado caminando, 0,15 a 0,40 s después del aviso | 98 a 100 % | 0 % |
| La misma, corriendo, hasta 0,45 s | 97 a 98 % | 0 % |
| Embestida contra quien está quieto / se mueve sin reaccionar | 98 / 99 % | 98 / 95 a 98 % |
| Puntos de entrada usados, jugador quieto / en movimiento (de 8) | 1 / 1 a 4 | 4 a 5 / 8 |
| Entradas con alguna parte del robot a la vista, jugador en movimiento, peor sector | 37 % | 0 % |

La dificultad queda en la banda acordada; el detalle está en `GAMEPLAY_SPEC.md`. Las reglas las sostiene
`core/src/fairness.rs`, que falla con la IA v5.

## Consecuencias

- Los replays de la v5 se rechazan y sus puntajes no son comparables. La API no se ha desplegado
  (`docs/deploy.md`); si para entonces lo está, el tablero se vacía antes de publicar esta versión.
- Frenar o invertir la marcha no esquiva si el jugador se mueve sobre la misma línea por la que viene el robot: hay que
  salir de ella.
- Dos interceptores pueden embestir a la vez desde lados distintos. No se limitó cuántos atacan juntos.
