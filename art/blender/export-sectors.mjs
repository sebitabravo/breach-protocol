// Vuelca la geometría de cada sector, la misma que dibuja el juego, para hornear su luz en Blender.
//
//   bun art/blender/export-sectors.mjs <carpeta>
//
// Escribe sector-<id>.json (medidas, sol y sólidos) y sector-<id>.bin (mallas en float32 y uint32).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const folder = resolve(process.argv[2] ?? 'test-results/sectors');
const server = await createServer(
  { server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
try {
  const load = (path) => server.ssrLoadModule(path);
  const [{ Engine }, { arenaBoxes, wallHeight }, { ArenaBuild }, { lookFor, SUN_FROM }, { SOLID_KIND }] =
    await Promise.all([
      load('/src/wasm/bridge.ts'), load('/src/world/layout.ts'), load('/src/render/arena.ts'),
      load('/src/render/themes.ts'), load('/src/world/map.ts'),
    ]);
  const engine = await Engine.fromBytes(await readFile('public/bp_core.wasm'));
  await mkdir(folder, { recursive: true });
  for (const id of [0, 1, 2]) {
    const map = engine.loadMap(id), look = lookFor(map.theme);
    const arena = new ArenaBuild(map, arenaBoxes(map), look);
    const lit = arena.group.children.find((mesh) => mesh.castShadow);
    const emit = arena.group.children.find((mesh) => mesh.material.type === 'MeshBasicMaterial');
    const parts = [], meshes = {};
    let offset = 0;
    const push = (array) => {
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength), at = offset;
      parts.push(bytes);
      offset += bytes.length;
      return at;
    };
    for (const [name, mesh] of Object.entries({ lit, emit })) {
      const { position, color, aSurface } = mesh.geometry.attributes, index = mesh.geometry.getIndex();
      meshes[name] = {
        vertices: position.count, indices: index.count,
        position: push(Float32Array.from(position.array)), color: push(Float32Array.from(color.array)),
        surface: push(Float32Array.from(aSurface.array)), index: push(Uint32Array.from(index.array)),
      };
    }
    await writeFile(join(folder, `sector-${id}.bin`), Buffer.concat(parts));
    await writeFile(join(folder, `sector-${id}.json`), JSON.stringify({
      id, halfX: map.halfX, halfZ: map.halfZ, height: wallHeight(map), meshes,
      sun: { from: SUN_FROM, color: look.sun, strength: look.sunIntensity },
      solids: map.solids.filter((solid) => solid.kind !== SOLID_KIND.floor).map(({ min, max }) => [...min, ...max]),
    }));
    console.log(
      `sector ${id}: ${lit.geometry.getIndex().count / 3} triángulos, ${emit.geometry.getIndex().count / 3} emisivos`);
    arena.dispose();
  }
} finally {
  await server.close();
}
process.exit(0);
