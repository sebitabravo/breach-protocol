"""Exporta modelos a los binarios que el juego incrusta. La geometría nunca se pide por red.

Cada atributo va en su propio bloque y con diferencias entre vértices vecinos: así gzip lo reduce
a menos de la mitad. Orden por malla: posición (3 × u16), UV (2 × u16), normal (3 × i8), material,
oclusión, etiqueta (u8) e índices (u16). Los u16 se guardan como byte bajo y byte alto separados.
Lo lee `src/render/models/model-pack.ts`.
"""

import json
import math
import os
import zlib

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from breach_kit import TO_GAME

RAYS = 96
SKIN = 0.0008


def _hemisphere(count):
    """Direcciones con peso coseno, repartidas por ángulo áureo: siempre las mismas."""
    golden = math.pi * (3 - math.sqrt(5))
    out = []
    for i in range(count):
        r = math.sqrt((i + 0.5) / count)
        out.append((r * math.cos(i * golden), r * math.sin(i * golden), math.sqrt(1 - r * r)))
    return out


DIRECTIONS = _hemisphere(RAYS)


class Piece:
    """Malla evaluada de un objeto (con modificadores), en el espacio de su articulación y en el mundo."""

    def __init__(self, obj, joint, graph):
        self.key = obj.name
        self.name = obj.name.split(".", 1)[1]
        self.tag = int(obj.get("bp_tag", joint.get("bp_part", 0) if joint else 0))
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        local = (joint.matrix_world.inverted() if joint else obj.matrix_world.inverted()) @ obj.matrix_world
        spin = local.to_3x3()
        world_spin = obj.matrix_world.to_3x3()
        self.local = [local @ v.co for v in mesh.vertices]
        self.world = [obj.matrix_world @ v.co for v in mesh.vertices]
        mesh.calc_loop_triangles()
        normals = mesh.corner_normals
        slots = [slot.material for slot in obj.material_slots]
        self.corners = []
        self.triangles = []
        self.polygons = [tuple(p.vertices) for p in mesh.polygons]
        for triangle in mesh.loop_triangles:
            corners = []
            for vertex, loop in zip(triangle.vertices, triangle.loops):
                n = normals[loop].vector
                corners.append((vertex, (spin @ n).normalized(), (world_spin @ n).normalized(), loop))
            self.triangles.append(
                (triangle.polygon_index, slots[mesh.polygons[triangle.polygon_index].material_index], corners))
        self.polygon_normals = [(world_spin @ p.normal).normalized() for p in mesh.polygons]
        probe = bmesh.new()
        probe.from_mesh(mesh)
        self.closed = all(edge.is_manifold for edge in probe.edges)
        probe.free()
        evaluated.to_mesh_clear()
        self.tree = BVHTree.FromPolygons(self.world, self.polygons)
        # Variación mínima por pieza: placas del mismo color no quedan idénticas.
        self.tone = 0.93 + 0.07 * (zlib.crc32(self.name.split(".R")[0].split(".L")[0].encode()) % 997) / 996


def _inside(point, tree):
    """Paridad de cruces con dos rayos: evita falsos positivos al rozar una arista."""
    for direction in (Vector((0.31, 0.87, 0.38)).normalized(), Vector((-0.72, 0.21, 0.66)).normalized()):
        hits, origin = 0, point.copy()
        for _ in range(24):
            hit = tree.ray_cast(origin, direction)
            if hit[0] is None:
                break
            hits += 1
            origin = hit[0] + direction * 1e-5
        if hits % 2 == 0:
            return False
    return True


def _hidden_polygons(piece, neighbours):
    """Caras enterradas en otra pieza rígida con la misma etiqueta: nunca se llegan a ver."""
    hidden = set()
    for index, loop in enumerate(piece.polygons):
        points = [piece.world[v] for v in loop]
        center = sum(points, Vector()) / len(points)
        lift = piece.polygon_normals[index] * SKIN
        samples = [center + lift] + [p.lerp(center, 0.06) + lift for p in points]
        samples += [
            (points[i] + points[(i + 1) % len(points)]) * 0.5 * 0.94 + center * 0.06 + lift for i in range(len(points))]
        if any(all(_inside(s, other.tree) for s in samples) for other in neighbours):
            hidden.add(index)
    return hidden


def _occlusion(point, normal, tree, reach):
    side = normal.orthogonal().normalized()
    up = normal.cross(side)
    origin = point + normal * SKIN * 2
    blocked = 0.0
    for x, y, z in DIRECTIONS:
        hit = tree.ray_cast(origin, side * x + up * y + normal * z, reach)
        if hit[0] is not None:
            blocked += 1 - hit[3] / reach
    return 1 - blocked / len(DIRECTIONS)


def _shader(material):
    node = next(n for n in material.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
    return (tuple(node.inputs["Base Color"].default_value)[:3], node.inputs["Roughness"].default_value,
            node.inputs["Metallic"].default_value, bool(material.get("bp_glow", 0)))


def _planes(values):
    """u16 en dos bloques: primero los bytes bajos y después los altos."""
    return bytes(v & 255 for v in values) + bytes(v >> 8 for v in values)


def _deltas(values):
    """Diferencia con el anterior, en zigzag: los valores chicos quedan con el byte alto en cero."""
    out, last = [], 0
    for value in values:
        step = value - last
        out.append((step << 1) if step >= 0 else ((-step << 1) - 1))
        last = value
    return out


def _watermark(index):
    """Cada índice como distancia al mayor visto hasta ahí."""
    out, top = [], 0
    for value in index:
        out.append(top - value)
        if value == top:
            top += 1
    return out


def pack(name, objects, reach, grid, palette, uvs=None, joint_of=lambda obj: obj.parent, moving=False):
    """Une objetos en una malla lista para el juego. Devuelve (metadatos, bytes, piezas).

    `reach` es el alcance de la oclusión y `grid` el paso de cuantización, ambos en metros.
    `palette` acumula los materiales de la familia. `uvs` viene de `bake.atlas`.
    `moving`: las partes se separan al animar, así que la sombra entre ellas pesa menos.
    """
    graph = bpy.context.evaluated_depsgraph_get()
    pieces = [Piece(obj, joint_of(obj), graph) for obj in sorted(objects, key=lambda o: o.name)]
    verts, polys, owners = [], [], {}
    for piece in pieces:
        base = len(verts)
        verts.extend(piece.world)
        polys.extend(tuple(base + i for i in loop) for loop in piece.polygons)
        own = owners.setdefault(piece.tag, ([], []))
        start = len(own[0])
        own[0].extend(piece.world)
        own[1].extend(tuple(start + i for i in loop) for loop in piece.polygons)
    whole = BVHTree.FromPolygons(verts, polys)
    own_trees = {tag: BVHTree.FromPolygons(*data) for tag, data in owners.items()} if moving else {}

    low = [min((TO_GAME @ p)[i] for piece in pieces for p in piece.local) for i in range(3)]
    corners, index, lookup, shade, boxes = [], [], {}, {}, []
    for piece in pieces:
        hidden = _hidden_polygons(piece, [p for p in pieces if p is not piece and p.closed and p.tag == piece.tag])
        used, tint, glows = [], None, False
        layer = uvs.get(piece.key) if uvs else None
        for polygon, material, triangle in piece.triangles:
            if material.name not in palette:
                palette[material.name] = (len(palette), _shader(material))
            slot, (_, _, _, glow) = palette[material.name]
            if tint is None or not material.name.endswith(".edge") and tint[1].endswith(".edge"):
                tint = (int(material["bp_color"]), material.name)
            glows = glows or glow
            used.extend(TO_GAME @ piece.local[corner[0]] for corner in triangle)
            if polygon in hidden:
                continue
            for vertex, normal, world_normal, loop in triangle:
                key = (piece.name, vertex, tuple(round(c, 3) for c in world_normal))
                if key not in shade:
                    point = piece.world[vertex]
                    value = 1.0 if glow else _occlusion(point, world_normal, whole, reach)
                    if moving and not glow:
                        value = 0.55 * value + 0.45 * _occlusion(point, world_normal, own_trees[piece.tag], reach)
                    shade[key] = value if glow else value * piece.tone
                n = TO_GAME @ normal
                u, v = layer[loop] if layer else (0.0, 0.0)
                corner = (
                    tuple(round((c - low[i]) / grid) for i, c in enumerate(TO_GAME @ piece.local[vertex])),
                    (round(u * 8191), round(v * 8191)), tuple(round(c * 127) & 255 for c in n),
                    slot, round(max(0.0, min(1.0, shade[key])) * 255), piece.tag)
                if corner not in lookup:
                    lookup[corner] = len(corners)
                    corners.append(corner)
                index.append(lookup[corner])
        near = [min(p[i] for p in used) for i in range(3)]
        far = [max(p[i] for p in used) for i in range(3)]
        boxes.append({
            "name": piece.name, "part": piece.tag, "color": tint[0], "glow": glows,
            "center": [round((a + b) / 2, 4) for a, b in zip(near, far)],
            "size": [round(b - a, 4) for a, b in zip(near, far)],
        })

    if len(corners) > 65535 or max(max(c[0]) for c in corners) > 32767:
        raise ValueError(f"{name}: no entra en 16 bits ({len(corners)} vértices, paso {grid})")
    data = bytearray()
    for axis in range(3):
        data += _planes(_deltas([c[0][axis] for c in corners]))
    for axis in range(2):
        data += _planes(_deltas([c[1][axis] for c in corners]))
    for axis in range(3):
        data += bytes(c[2][axis] for c in corners)
    for channel in (3, 4, 5):
        data += bytes(c[channel] for c in corners)
    data += _planes(_watermark(index))
    meta = {
        "name": name, "vertices": len(corners), "indices": len(index), "min": [round(v, 6) for v in low], "grid": grid}
    return meta, bytes(data), boxes


def save(folder, family, packed, palette, extra=None, runtime=None):
    """Escribe `<familia>.bin` y su índice; con `extra`, también las piezas que usa `robot-rig.ts`.

    `runtime` viaja en el índice (montajes de las manos, medidas de los módulos).
    """
    os.makedirs(folder, exist_ok=True)
    blob, meshes, pieces = bytearray(), [], {}
    for meta, data, boxes in packed:
        meshes.append({**meta, "offset": len(blob)})
        blob += data
        pieces[meta["name"]] = boxes
    materials = [{"name": name, "color": [round(c, 4) for c in color], "roughness": round(rough, 3),
                  "metalness": round(metal, 3), "glow": glow}
                 for name, (_, (color, rough, metal, glow)) in sorted(palette.items(), key=lambda item: item[1][0])]
    with open(os.path.join(folder, f"{family}.bin"), "wb") as out:
        out.write(blob)
    files = {".json": {
        "blender": bpy.app.version_string, **(runtime or {}), "materials": materials, "meshes": meshes}}
    if extra:
        files[".pieces.json"] = {**extra, "pieces": pieces}
    for suffix, body in files.items():
        with open(os.path.join(folder, family + suffix), "w", encoding="utf-8") as out:
            json.dump(body, out, indent=1, ensure_ascii=False)
            out.write("\n")
    return {"bytes": len(blob), "meshes": {m["name"]: [m["vertices"], m["indices"] // 3] for m in meshes}}
