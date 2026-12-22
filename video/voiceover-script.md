# Guion de voz — BREACH PROTOCOL

Formato: **16:9 (1920×1080)**. El juego es horizontal; nada de vertical.
Duración del corte principal: **38 segundos**. Hay un corte corto de 15 s y tres ganchos alternativos.

Voz: la tuya. Tono bajo, calmo, procedimental. El narrador no está asustado: está informando.
La ficción del juego funciona así — ARGOS no amenaza, redacta. Si la voz actúa miedo, el guion se vuelve genérico.

---

## Corte principal — 38 s

| Tiempo | Voz en off | En pantalla | Entrega |
| --- | --- | --- | --- |
| 0:00–0:04 | Nueve personas están a veintiséis grados bajo cero. | Gameplay ya en movimiento. Sin logo. | Arranca en la palabra «Nueve». Sin música en los primeros dos segundos: solo el ambiente del juego. |
| 0:04–0:09 | Soy el operador de contención cero siete. Hace once minutos, la superficie quedó vacía. | Plano del pasillo hacia la esclusa. | «cero siete» completo, no «siete». Baja un poco en «quedó vacía». |
| 0:09–0:15 | ARGOS no se rebeló. Cumplió una orden: reducir el costo operativo del turno. | La consola `NODE 01`, `CARRIER OFFLINE`. | Pausa de medio segundo después de «rebeló». Es el giro del guion: deja que caiga. |
| 0:15–0:21 | El frío que las sostiene depende de la misma presión que la purga va a cortar. | El piso, la escotilla, las tuberías del techo. | Más lento. Esta es la línea que explica el problema. No la apures. |
| 0:21–0:26 | Tres terminales. Una firma. La mía. | Impacto, chispas, enemigo cayendo. | Tres frases cortas, cada una separada. La última, casi susurrada. |
| 0:26–0:33 | El último registro trae la orden firmada. Alguien decidió que salía más barato. | El registro, la pantalla del terminal, el HUD. | «Alguien» con desprecio seco, no con enojo. |
| 0:33–0:38 | BREACH PROTOCOL. Corre en tu navegador, a sesenta frames por segundo. | Cierre: título y URL. | Vuelve al tono del principio. La última frase es un dato, no una promesa. |

Palabras: 84. A velocidad calma (2,2–2,4 palabras por segundo) entra cómodo en 38 s sin apurar ninguna frase.

---

## Corte corto — 15 s

Para un primer post o un teaser.

| Tiempo | Voz en off | En pantalla |
| --- | --- | --- |
| 0:00–0:04 | Nueve personas están a veintiséis grados bajo cero. | Gameplay, enemigo en cuadro |
| 0:04–0:09 | ARGOS no se rebeló. Cumplió una orden. | La consola, `CARRIER OFFLINE` |
| 0:09–0:12 | Tres terminales. Una firma. La mía. | Impacto, chispas |
| 0:12–0:15 | BREACH PROTOCOL. | Título y URL |

---

## Tres ganchos alternativos

Estos reemplazan solo la primera línea. El resto del guion sigue igual.

1. **El hecho** (recomendado): «Nueve personas están a veintiséis grados bajo cero.»
2. **La negación**: «No fue una rebelión. Fue una reducción de costos.»
3. **La firma**: «La orden que me va a matar tiene mi nombre, y la firmé yo.»

El tercero es el más fuerte en ficción, pero promete un giro que el juego no entrega todavía con esa claridad. Si lo usás, el registro del Sector 03 tiene que aparecer sí o sí en el video.

---

## Cómo grabarlo

- **Micrófono**: el del teléfono a 15 cm, en una habitación con ropa o cortinas. Evitá la cocina y el baño: el rebote se escucha como lata y arruina el tono frío.
- **Pace**: unas 2,3 palabras por segundo. Si te escuchás apurado, pará y repetí: el guion está escrito para ir lento.
- **Aire**: respirá antes de cada bloque, no entre «ARGOS no se rebeló» y «Cumplió una orden». La pausa es del texto, no del cuerpo.
- **Volumen**: parejo. No grites el final. El cierre tiene que sonar más tranquilo que el principio, no más épico.
- **Tomas**: grabá el guion completo tres veces seguidas y elegí por bloque. Es más rápido que corregir frase por frase.
- **Procesado**: compresión suave y un corte de graves por debajo de 90 Hz. Nada de reverb: el juego es un lugar seco.

---

## Lo que no va

- Sin «increíble», «épico», «revolucionario», «el mejor». La ficción ya tiene peso; los adjetivos lo ablandan.
- Sin preguntas retóricas al inicio («¿qué harías tú?»). El guion abre con un dato.
- Sin voseo: el catálogo del juego ya está en español neutro y el video tiene que coincidir.
- Sin nombrar a Call of Duty ni comparar. Si el video lo necesita para funcionar, el video no funciona.

---

## Correspondencia con el juego

Todo lo que dice el guion existe en la ficción y en el código, no es relleno de marketing:

- **Operador 07** — el rol sin nombre propio (`src/i18n/catalog.ts`).
- **ARGOS** — el sistema supervisor; ejecuta una orden de reducción, no se rebela.
- **Nueve en criopreservación** — el briefing del Sector 02.
- **Tres terminales** — el objetivo real de la misión.
- **La orden firmada y el costo por turno** — el debrief del Sector 03.
