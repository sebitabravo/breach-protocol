import * as THREE from 'three';
import { wallHeight, type ArenaBox, type Material } from '../world/layout';
import { SOLID_KIND, type MapData } from '../world/map';
import { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, MAX_ENEMIES } from '../wasm/protocol';
import { cargo, controlCore, controlFloor, fixture, floorPaint, services, STENCIL_UV, tint, wallDecal, type Tint } from './architecture';
import { addModules, rackModules, TOWER_HEIGHT, TOWER_ROWS, towerModules } from './cladding';
import { catwalkRail, industrialStaging, serverPanels, towerRings, type DressBox } from './dressing';
import { CONTACT_FALLOFF, CONTACT_MODE, CONTACT_UV, contactShadow } from './feedback-fx';
import { FACE, floorCardCorners, MeshBuilder } from './geometry';
import { INK_ORDER, inkMaterial } from './ink';
import { wantsCompactAtlas } from './models/model-material';
import type { QualityName } from './presets';
import { mulberry32 } from './random';
import { BAY_X, serviceBay, serviceNotes } from './service-bay';
import { ArenaSurfaces, groupSurfaces, interiorDepth, SURFACE, TILE } from './surfaces';
import {
  CONTROL_DECAL_SCALE, domCanvas, lettersPending, paintDecalAtlas, toCanvasTexture, type SurfaceFactory,
} from './textures';
import { TerminalConsoles } from './terminals';
import { MATERIAL_COLORS, type ThemeLook } from './themes';
import { perimeterFaces } from './walls';

const TILE_M = 4;
const ROBOT_SHADOW_FADE = 1.1; // Match the visible collapse window in EnemyPool.
const ROBOT_HALF_SIZE = [[0.52, 0.44], [0.67, 0.57], [0.68, 0.47]] as const;

/** Four static batches: PBR, emissives, atmosphere/streaks, printed decals. */
export class ArenaBuild {
  readonly group = new THREE.Group();
  readonly terminals: TerminalConsoles | null;
  private readonly time = { value: 0 };
  private readonly glossy = { value: 0 };
  private readonly mistEnabled = { value: 1 };
  private readonly cards: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly staticCardVertices: number;
  private readonly robotContacts = Array.from({ length: MAX_ENEMIES }, () => ({ x: 0, y: 0, z: 0, yaw: 0, kind: 0, life: 0 }));
  private readonly disposables: { dispose(): void }[] = [];

  constructor(map: MapData, boxes: ArenaBox[], look: ThemeLook, factory: SurfaceFactory<HTMLCanvasElement> = domCanvas, shared?: ArenaSurfaces) {
    const lit = new MeshBuilder(), emit = new MeshBuilder(), mist = new MeshBuilder(), decals = new MeshBuilder();
    const h = wallHeight(map);
    const rng = mulberry32(0x5eed11);
    let lampIndex = 0, crateIndex = 0;
    const clad = (material: Material): boolean => (map.theme === 'archive' && material === 'rack') || (
      map.theme === 'cryo' && material === 'pillar');
    for (const b of boxes) {
      if (b.solid && b.material !== 'floor' && b.material !== 'deck' && (b.material !== 'wall' || b.sy < h - 0.01)) {
        // The collision shell stays fixed; shadow also covers its floor-facing bevel.
        contactShadow(mist, b.x, b.y - b.sy / 2, b.z, b.sx, b.sz);
      }
      if (b.terminal || (b.solid && b.material === 'rack' && clad('rack'))) continue;
      const { x, y, z, sx, sy, sz, material } = b;
      if (material === 'glow') {
        const lamp = y > 5 && y < h;
        const hex = lamp ? (lampIndex++ % 2 === 0 ? look.strip : look.stripAlt) : look.accent;
        emit.addBox(x, y, z, sx, sy, sz, { rgb: tint(hex, lamp ? look.stripIntensity : look.accentIntensity) });
        if (lamp) fixture(lit, mist, b, tint(look.pool, look.poolIntensity));
        continue;
      }
      const rgb = litColour(material, look, rng);
      if (material === 'crate' || material === 'cover') {
        // Keep the visible, shootable shell at the exported AABB. Change colour
        // and panel proportions rather than shifting the player's cover away.
        const variant = crateIndex++;
        const k = [0.86, 1.0, 1.13, 0.92][variant % 4];
        cargo(lit, decals, b, [rgb[0] * k, rgb[1] * k, rgb[2] * k], variant);
        continue;
      }
      const surface = material === 'floor' ? SURFACE.floor
        : material === 'wall' || material === 'pillar' || material === 'ceiling' ? SURFACE.concrete : SURFACE.metal;
      const enclosure = material === 'floor' || material === 'beam' || material === 'ceiling'
        || (material === 'wall' && sy >= h - 0.01);
      const finish = {
        rgb, uvTile: surface === SURFACE.floor ? TILE.floor : surface === SURFACE.concrete ? TILE.wall : TILE.metal,
        surface: surface + (enclosure ? SURFACE.enclosure : 0), faces: material === 'ceiling' ? FACE.negY : material === 'floor' ? FACE.posY : undefined,
      };
      if (!clad(material)) lit.addBox(x, y, z, sx, sy, sz, finish);
      else for (
        const [from, to] of bareSpans(
          y - sy / 2, y + sy / 2)) lit.addBox(x, (from + to) / 2, z, sx, to - from, sz, finish);
    }

    for (const s of map.solids) {
      if (s.kind !== SOLID_KIND.plinth) continue;
      const cx = (s.min[0] + s.max[0]) / 2, cz = (s.min[2] + s.max[2]) / 2;
      const dx = (s.max[0] - s.min[0]) / 2, dz = (s.max[2] - s.min[2]) / 2;
      const onX = Math.abs(cx) > Math.abs(cz);
      floorPaint(decals, onX ? cx - Math.sign(cx) * (dx + 0.3) : cx,
        onX ? cz : cz - Math.sign(cz) * (dz + 0.3), onX ? 0.18 : 0.7, onX ? 0.7 : 0.18,
        0.015, [1, 1, 1], [0.008, 0.015, 0.992, 0.485]);
    }
    if (map.theme === 'cryo') {
      for (const d of towerRings(map, look)) route(d, lit, emit);
      map.solids.forEach((s, i) => { if (s.kind === SOLID_KIND.pillar) addModules(lit, towerModules(s, i + 1)); });
    }
    if (map.theme === 'archive') map.solids.forEach((s, i) => {
      if (s.kind === SOLID_KIND.rack) {
        addModules(lit, rackModules(s, i + 1));
        for (const d of serverPanels(s, look, i + 1)) route(d, lit, emit);
      }
      if (s.kind === SOLID_KIND.deck) for (const d of catwalkRail(s, look)) {
        route(d, lit, emit);
        const base = d.y - d.sy / 2;
        if (d.sy > 0.3 && d.sx <= 0.10 && d.sz <= 0.10) contactShadow(mist, d.x, base, d.z, d.sx, d.sz, 0, 0.12, 0.64);
      }
    });

    const stencil = tint(look.stencil);
    for (const f of perimeterFaces(map)) {
      services(lit, emit, mist, f, h);
      // Sector 01's core already identifies the room ahead; mark only the entry wall behind spawn.
      if (map.id === 0 && (f.axis !== 'z' || f.dir !== -1)) continue;
      const labelFace = map.id === 0 ? { ...f, centre: f.centre - 5.4 } : f;
      wallDecal(decals, labelFace, 2.45, 0.66, h * 0.54, STENCIL_UV, stencil);
    }
    if (map.id === 0) {
      controlCore(map, lit, decals, emit, mist, stencil);
      controlFloor(decals, mist, BAY_X);
      industrialStaging(map, lit, mist);
      serviceBay(lit, emit, decals, mist);
      serviceNotes(lit, emit, mist);
      contactShadow(mist, BAY_X - 4.73, 0, -15.04, 0.93, 0.88);
      contactShadow(mist, BAY_X, 0, -16.51, 6.18, 1.02);
      for (const x of [BAY_X - 4.04, BAY_X - 3.48]) contactShadow(mist, x, 0.065, -15.72, 0.08, 0.10, 0, 0.13);
    }

    this.terminals = map.nodes.length ? new TerminalConsoles(map, lit) : null;
    const surfaces = shared ?? new ArenaSurfaces();
    const geo = lit.build();
    groupSurfaces(geo);
    const caster = new THREE.Mesh(geo, surfaces.materials);
    caster.castShadow = caster.receiveShadow = true;
    caster.customDepthMaterial = interiorDepth();
    this.group.add(caster);
    this.disposables.push(geo, caster.customDepthMaterial);
    if (!shared) this.disposables.push(surfaces);
    this.add(emit, this.emissives());
    // Reserve moving cards at the tail of the static quad batch. Only the
    // live prefix is submitted; no per-robot scene objects or draw calls.
    this.staticCardVertices = mist.vertexCount;
    for (let i = 0; i < MAX_ENEMIES; i += 1) {
      mist.addQuad(Array(12).fill(0), [0, 1, 0], CONTACT_UV, [0, 0, 0], 0, CONTACT_MODE);
    }
    this.cards = this.add(mist, this.atmosphere(look.fogDensity));
    for (const name of ['position', 'color']) {
      (this.cards.geometry.getAttribute(name) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    }
    this.cards.geometry.setDrawRange(0, this.staticCardVertices / 4 * 6);
    this.cards.frustumCulled = false;
    const control = map.id === 0;
    const paint = () => paintDecalAtlas(factory, `SECTOR 0${map.id + 1}`, control, wantsCompactAtlas() ? 1 : 2);
    const decalCanvas = paint();
    const decalMap = decalCanvas ? toCanvasTexture(decalCanvas, { wrap: false }) : null;
    if (decalMap) {
      void lettersPending()?.then(() => {
        decalMap.image = paint() ?? decalMap.image;
        decalMap.needsUpdate = true;
      });
      if (control) decalMap.repeat.x = CONTROL_DECAL_SCALE;
      this.disposables.push(decalMap);
    }
    const printed = this.add(decals, inkMaterial(decalMap));
    printed.renderOrder = INK_ORDER;
    printed.visible = decalMap !== null;
    printed.receiveShadow = true;
    if (this.terminals) this.group.add(this.terminals.batch);
  }

  setTime(seconds: number): void { this.time.value = seconds; }
  setQuality(preset: QualityName): void {
    this.glossy.value = preset === 'low' ? 0 : 1;
  }

  setMist(enabled: boolean): void { this.mistEnabled.value = Number(enabled); }

  updateRobotContacts(snapshot: Float32Array | null, dt: number): void {
    const geo = this.cards.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    let vertex = this.staticCardVertices;
    for (let i = 0; i < MAX_ENEMIES; i += 1) {
      const robot = this.robotContacts[i], at = ENEMY_BASE + i * ENEMY_STRIDE;
      if (!snapshot) robot.life = 0;
      else if (snapshot[at + E.state] === ENEMY_STATE.dead) robot.life = Math.max(0, robot.life - dt);
      else {
        robot.x = snapshot[at + E.x]; robot.y = snapshot[at + E.y]; robot.z = snapshot[at + E.z];
        robot.yaw = snapshot[at + E.yaw]; robot.kind = snapshot[at + E.kind];
        robot.life = ROBOT_SHADOW_FADE;
      }
      if (robot.life <= 0) continue;
      const [dx, dz] = ROBOT_HALF_SIZE[robot.kind] ?? ROBOT_HALF_SIZE[ENEMY_KIND.scout];
      floorCardCorners(pos.array as Float32Array, vertex * 3, robot.x, robot.y + 0.027, robot.z, dx, dz, robot.yaw);
      const alpha = Math.min(0.72, robot.life * 1.8);
      for (let j = 0; j < 4; j += 1) col.setXYZ(vertex++, 0.10, 0.16, alpha);
    }
    if (vertex > this.staticCardVertices) for (const attribute of [pos, col]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(this.staticCardVertices * 3, (vertex - this.staticCardVertices) * 3);
      attribute.needsUpdate = true;
    }
    geo.setDrawRange(0, vertex / 4 * 6);
  }

  dispose(): void {
    this.terminals?.dispose();
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.group.removeFromParent();
  }

  private add<M extends THREE.Material>(builder: MeshBuilder, mat: M): THREE.Mesh<THREE.BufferGeometry, M> {
    const geo = builder.build();
    const mesh = new THREE.Mesh(geo, mat);
    this.group.add(mesh);
    this.disposables.push(geo, mat);
    return mesh;
  }

  private emissives(): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\nattribute float aBlink;\nvarying float vBlink;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvBlink = aBlink;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nuniform float uTime;\nvarying float vBlink;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nif (vBlink > 0.0) diffuseColor.rgb *= mix(0.18, 1.0, step(0.5, fract(uTime * 1.7 + vBlink)));');
    };
    mat.customProgramCacheKey = () => 'bp-unlit-blink';
    return mat;
  }

  private atmosphere(fogDensity: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: { uGlossy: this.glossy, uMist: this.mistEnabled, uContactFog: { value: fogDensity } },
      vertexColors: true,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      // Additive lights output alpha zero; premultiplied wear can also darken the floor.
      premultipliedAlpha: true,
      vertexShader: `
        uniform float uGlossy;
        uniform float uMist;
        attribute float aSurface;
        varying vec2 vCard;
        varying vec3 vLight;
        varying vec3 vWorld;
        flat varying float vMode;
        void main() {
          vCard = uv;
          vLight = color;
          vMode = aSurface;
          vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          bool hidden = aSurface < ${CONTACT_MODE}.0 && (uMist < 0.5 || (aSurface == 2.0 && uGlossy < 0.5));
          gl_Position = hidden ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float uContactFog;
        varying vec2 vCard;
        varying vec3 vLight;
        varying vec3 vWorld;
        flat varying float vMode;
        ${CONTACT_FALLOFF}
        void main() {
          vec2 xy = 2.0 * vCard - 1.0;
          if (vMode == ${CONTACT_MODE}.0) {
            float depth = length(cameraPosition - vWorld) * uContactFog;
            float shade = contactAlpha(xy, vLight) * exp(-depth * depth);
            gl_FragColor = vec4(0.0, 0.0, 0.0, shade);
            return;
          }
          float a;
          if (vMode < 0.5) {
            a = pow(max(0.0, 1.0 - dot(xy, xy)), 2.0) * 0.52;
          } else if (vMode < 1.5) {
            a = pow(max(0.0, 1.0 - xy.x * xy.x), 3.0) * smoothstep(0.06, 0.85, vCard.y)
              * (1.0 - smoothstep(0.94, 1.0, vCard.y)) * 0.18;
          } else if (vMode < 2.5) {
            float grazing = 1.0 - abs(normalize(cameraPosition - vWorld).y);
            float ripple = 0.50 + 0.50 * sin(vWorld.z * 34.0 + sin(vWorld.x * 28.0) * 2.5);
            a = pow(max(0.0, 1.0 - abs(xy.x)), 1.5) * pow(max(0.0, 1.0 - abs(xy.y)), 4.0)
              * (0.3 + 0.7 * ripple) * grazing * 0.83;
          } else {
            float grain = fract(sin(dot(floor(vWorld.xz * vec2(153.0, 181.0)), vec2(86.7, 231.9))) * 17251.3);
            float ellipse = dot(xy, xy);
            float edge = pow(max(0.0, 1.0 - ellipse * (0.96 + 0.14 * grain)), 1.8);
            a = edge * (vMode < 3.5 ? 0.77 : 0.29) * (0.54 + 0.46 * grain);
          }
          gl_FragColor = vec4(vLight, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb *= a;
          if (vMode < 2.5) gl_FragColor.a = 0.0;
        }`,
    });
  }
}

/** Tramos de una torre que no cubre ningún módulo: ahí se sigue viendo la caja. */
function bareSpans(bottom: number, top: number): [number, number][] {
  const cuts = [bottom, ...TOWER_ROWS.flatMap((y) => [y, y + TOWER_HEIGHT]), top];
  return [0, 2, 4].map((i): [number, number] => [cuts[i], cuts[i + 1]]).filter(([from, to]) => to > from);
}

function route(d: DressBox, lit: MeshBuilder, emit: MeshBuilder): void {
  (d.role === 'lit' ? lit : emit).addBox(d.x, d.y, d.z, d.sx, d.sy, d.sz, {
    rgb: tint(d.hex, d.intensity), faces: d.faces, uvTile: TILE_M, surface: SURFACE.metal, blink: d.blink,
  });
}

export function litColour(material: Material, look: ThemeLook, rng: () => number): Tint {
  const hex = MATERIAL_COLORS[material];
  if (material !== 'wall' && material !== 'trim') return tint(hex);
  const clamp = (v: number): number => Math.max(0, Math.min(255, v + (rng() * 2 - 1) * 6)) / 255;
  const base = new THREE.Color().setRGB(clamp(hex >> 16), clamp((hex >> 8) & 255), clamp(hex & 255), THREE.SRGBColorSpace);
  base.multiply(new THREE.Color(look.wallTint));
  return [base.r, base.g, base.b];
}
