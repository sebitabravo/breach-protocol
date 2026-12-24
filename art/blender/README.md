# Modelos y luz del juego, hechos en Blender

Todo lo que se ve modelado en la partida (robots, armas, guantes, racks y torres de frío) y la luz de los
tres sectores salen de estos scripts. El juego no pide modelos por red: la geometría va incrustada en el
JavaScript y por red solo viajan los atlas WebP y los tres volúmenes de luz.

Blender 5.3. Los scripts usan solo lo que trae Blender (`bpy`, `bmesh`, `numpy`).

## Reconstruir

```sh
blender --background --python art/blender/build.py -- robots weapons props   # calidad final
blender --background --python art/blender/build.py -- robots --draft         # atlas a 512, para iterar
```

En macOS el ejecutable es `/Applications/Blender.app/Contents/MacOS/Blender`. Desde un Blender abierto:
`import build; build.run(["weapons"])`, y la escena queda lista para revisar con `stage.py`.

La luz se hornea aparte y solo hace falta si cambia la geometría, las luminarias o el color de una sala:

```sh
bun art/blender/export-sectors.mjs /tmp/sectores                          # la geometría que dibuja el juego
blender --background --python art/blender/light.py -- /tmp/sectores       # unos 70 s en un M3
```

## Qué escribe

| Salida | Contenido | Lo lee |
| --- | --- | --- |
| `src/render/models/{robots,weapons,props}.bin` y `.json` | Mallas cuantizadas, incrustadas en el bundle | `model-pack.ts` |
| `src/render/models/robots.pieces.json` | Pivotes y cajas de cada pieza | `robot-rig.ts` |
| `public/assets/textures/models/*_{color,normal,orm}.webp` | Atlas PBR horneado por familia | `model-material.ts` |
| `public/assets/light/sector-{0,1,2}.lv` | Irradiancia por sentido de cada eje, comprimida con gzip | `light-volume.ts` |
| `src/render/models/{atlas,light}.json` | Versión de cada archivo, para la URL | los dos de arriba |

`/assets/` se sirve con caché de un año. La versión en la URL evita que un horneado nuevo se mezcle con la
geometría vieja: no renombres los archivos a mano, deja que los scripts la escriban.

## Archivos

| Script | Qué hace |
| --- | --- |
| `breach_kit.py` | Kit de modelado en el espacio del juego: X a la derecha, Y arriba |
| `robots.py`, `weapons.py`, `hands.py`, `props.py` | Un archivo por familia: el low-poly del juego y el detalle que se hornea encima |
| `bake.py` | Proyecta cantos, tornillos, juntas, marcas y desgaste sobre el low-poly |
| `export.py` | Cuantiza y escribe los binarios |
| `stage.py` | Luces, cámara y orden de la escena que se guarda |
| `light.py`, `export-sectors.mjs` | Luz horneada de los sectores |
| `breach-models.blend` | Resultado de la última construcción, para abrir y mirar. No es la fuente: la pisa el próximo build |

## Reglas al cambiar un modelo

- **Los contratos están en tests.** Pivotes y partes del robot, boca del arma, medidas de los módulos y topes de
  triángulos se comparan con el código del juego: `bun run test:unit` avisa si algo se corrió.
- **La colisión no se toca.** Los módulos visten cajas que ya existen en el núcleo y no salen más de 3 cm de ellas.
- **El detalle tiene un alcance.** El horneado captura lo que está a menos de 12 mm del low-poly en robots, 4 mm en
  armas y 34 mm en módulos. Lo que sobresale más tiene que ser geometría.
- **Frente del modelo.** Los robots miran a +Z y las armas a -Z. El núcleo mide el yaw con el frente en -Z:
  `enemies.ts` suma el medio giro.
