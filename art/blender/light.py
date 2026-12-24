"""Luz horneada de los sectores: una grilla de sondas con la irradiancia que llega por cada eje.

    bun art/blender/export-sectors.mjs /tmp/sectores
    blender --background --python art/blender/light.py -- /tmp/sectores [muestras]

Cycles ilumina la misma geometría que dibuja el juego, en dos pasadas: las luminarias (directa y rebotes)
y el sol (solo rebotes: su luz directa la calcula el juego, con sombras). Cada sonda guarda seis colores,
uno por sentido de cada eje, y el juego los mezcla según la normal. Lo lee src/render/light-volume.ts.
"""

import gzip
import json
import math
import os
import sys
import zlib

import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "public", "assets", "light")
INDEX = os.path.join(ROOT, "src", "render", "models", "light.json")

CELL = 1.0
# Sentidos en el orden que espera el juego: +X, -X, +Y, -Y, +Z, -Z.
AXES = np.array([(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)], dtype=float)
# El juego dibuja las luminarias con el brillo justo para el bloom, muy por debajo de un tubo real:
# techo, zócalo cálido y el resto (anillos, barandas).
GAINS = {"skirting": 2.6, "other": 5.0}
# Techo por sala: las lámparas del archivo son la mitad de grandes y mucho más cálidas.
CEILING = (11.0, 12.5, 72.0)
# Luminancia media que las luminarias dejan sobre el piso de cada sala, y cuánto de su color conservan:
# las tiras se dibujan más saturadas que la luz que da un tubo.
EXPOSURE = (1.05, 1.00, 1.35)
SATURATION = (0.50, 0.50, 0.24)
LUMA = np.array([0.2126, 0.7152, 0.0722])
# Por debajo de esto son luces de estado: no iluminan la sala.
MIN_AREA = 0.0015
# Bombillas del sector 01 (`practicals` en renderer.ts): posición, color e intensidad en candelas.
PRACTICALS = {0: [((-5.7, 1.04, 5.1), 0xFF994E, 19), ((5.7, 1.04, 5.1), 0xFF994E, 19), ((0.2, 3.4, 5.0), 0xA9E3FF, 31)]}


def to_blender(points):
    """(x, y, z) del juego a (x, -z, y)."""
    p = np.asarray(points, dtype=float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], axis=-1)


def linear(hex_color):
    channels = [((hex_color >> shift) & 255) / 255 for shift in (16, 8, 0)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]


def read(folder, sector):
    with open(os.path.join(folder, f"sector-{sector}.json"), encoding="utf-8") as fh:
        info = json.load(fh)
    raw = open(os.path.join(folder, f"sector-{sector}.bin"), "rb").read()
    meshes = {}
    for name, m in info["meshes"].items():
        take = lambda key, count, kind: np.frombuffer(raw, dtype=kind, count=count, offset=m[key])
        meshes[name] = {
            "position": take("position", m["vertices"] * 3, np.float32).reshape(-1, 3),
            "color": take("color", m["vertices"] * 3, np.float32).reshape(-1, 3),
            "surface": take("surface", m["vertices"], np.float32),
            "index": take("index", m["indices"], np.uint32).reshape(-1, 3),
        }
    return info, meshes


def _object(name, position, triangles, color, emits):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(to_blender(position).tolist(), [], triangles.tolist())
    layer = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    layer.data.foreach_set(
        "color", np.concatenate([color, np.ones((len(color), 1))], axis=1).astype(np.float32).ravel())
    mat = bpy.data.materials.new(name)
    tree = mat.node_tree
    tree.nodes.clear()
    paint = tree.nodes.new("ShaderNodeVertexColor")
    paint.layer_name = "Color"
    shader = tree.nodes.new("ShaderNodeEmission" if emits else "ShaderNodeBsdfDiffuse")
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(paint.outputs[0], shader.inputs[0])
    tree.links.new(shader.outputs[0], out.inputs[0])
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _emitters(mesh, ceiling):
    """Descarta las luces de estado y sube cada familia a un brillo físico."""
    position, triangles = mesh["position"], mesh["index"]
    a, b, c = (position[triangles[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
    kept = triangles[area * 2 >= MIN_AREA]
    height = position[:, 1]
    warm = mesh["color"][:, 0] > mesh["color"][:, 2] * 3
    gain = np.where(height > 5, ceiling, np.where((height < 1) & warm, GAINS["skirting"], GAINS["other"]))
    return kept, mesh["color"] * gain[:, None]


def _probes(origin, cells):
    """Seis cuadraditos por sonda, uno por sentido; cada uno ocupa un texel de la imagen."""
    grid = np.stack(np.meshgrid(*(np.arange(n) for n in cells[::-1]), indexing="ij"), axis=-1).reshape(-1, 3)[:, ::-1]
    centers = np.asarray(origin) + (grid + 0.5) * CELL
    count = len(centers) * 6
    wide = 512
    tall = math.ceil(count / wide)
    normal = np.tile(AXES, (len(centers), 1))
    at = np.repeat(centers, 6, axis=0) + normal * 0.002
    side = np.roll(normal, 1, axis=1)
    up = np.cross(normal, side)
    half = 0.001
    corners = np.stack(
        [
            at - side * half - up * half, at + side * half - up * half, at + side * half + up * half,
            at - side * half + up * half],
        axis=1)
    mesh = bpy.data.meshes.new("Sondas")
    mesh.from_pydata(to_blender(corners.reshape(-1, 3)).tolist(), [], np.arange(count * 4).reshape(-1, 4).tolist())
    texel = np.stack([np.arange(count) % wide, np.arange(count) // wide], axis=1).astype(float)
    box = np.array([(0, 0), (1, 0), (1, 1), (0, 1)], dtype=float)
    uv = (texel[:, None, :] + box[None]) / np.array([wide, tall])
    mesh.uv_layers.new(name="Sondas").data.foreach_set("uv", uv.astype(np.float32).ravel())
    image = bpy.data.images.new("Sondas", wide, tall, float_buffer=True)
    image.colorspace_settings.name = "Non-Color"
    mat = bpy.data.materials.new("Sondas")
    tree = mat.node_tree
    tree.nodes.clear()
    white = tree.nodes.new("ShaderNodeBsdfDiffuse")
    white.inputs[0].default_value = (1, 1, 1, 1)
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(white.outputs[0], out.inputs[0])
    target = tree.nodes.new("ShaderNodeTexImage")
    target.image = image
    tree.nodes.active = target
    mesh.materials.append(mat)
    obj = bpy.data.objects.new("Sondas", mesh)
    bpy.context.scene.collection.objects.link(obj)
    # Las sondas miden: no tapan ni rebotan luz.
    obj.visible_diffuse = obj.visible_glossy = obj.visible_shadow = False
    return obj, image, centers


def _bake(probes, image, passes):
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    probes.select_set(True)
    bpy.context.view_layer.objects.active = probes
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=passes, margin=0, use_clear=True)
    pixels = np.empty(image.size[0] * image.size[1] * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    # El pase difuso sin color es radiancia de un blanco; por pi, irradiancia.
    return pixels.reshape(-1, 4)[:len(probes.data.polygons), :3].reshape(-1, 6, 3) * math.pi


def _around(values, known):
    """Suma y cantidad de vecinas conocidas de cada sonda, sin dar la vuelta por los bordes."""
    total, weight = np.zeros_like(values), np.zeros(known.shape)
    for axis in range(3):
        for step in (-1, 1):
            moved, seen = np.roll(values, step, axis), np.roll(known, step, axis)
            edge = [slice(None)] * 3
            edge[axis] = 0 if step == 1 else -1
            seen[tuple(edge)] = False
            total += moved * seen[..., None]
            weight += seen
    return total, weight


def _settle(light, centers, cells, solids):
    """Rellena las sondas que caen dentro de algo y alisa el ruido del muestreo sin cruzar sólidos."""
    inside = np.zeros(len(centers), dtype=bool)
    for box in np.asarray(solids):
        inside |= np.all((centers > box[:3] - 0.02) & (centers < box[3:] + 0.02), axis=1)
    shape = tuple(cells[::-1])
    values, known = light.reshape(*shape, 18).copy(), ~inside.reshape(shape)
    # Dentro de una consola o de la esclusa no hay sólido declarado: se nota porque quedan a oscuras.
    total, weight = _around(values, known)
    known &= values.sum(axis=-1) > 0.25 * (total / np.maximum(weight, 1)[..., None]).sum(axis=-1)
    free = known.copy()
    while not known.all():
        total, weight = _around(values, known)
        ready = ~known & (weight > 0)
        values[ready] = total[ready] / weight[ready][:, None]
        known |= ready
    for _ in range(2):
        total, weight = _around(values, free)
        soft = (values * 6 + total) / (6 + weight)[..., None]
        values = np.where(free[..., None], soft, values)
    return values.reshape(-1, 6, 3)


def sector(folder, number, samples):
    bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("Negro")
    info, meshes = read(folder, number)
    lit = meshes["lit"]
    shell = (lit["surface"] >= 3) & (lit["surface"] < 6)
    closed = shell[lit["index"][:, 0]]
    albedo = np.clip(lit["color"], 0, 0.8)
    _object("Muebles", lit["position"], lit["index"][~closed], albedo, False)
    walls = _object("Cáscara", lit["position"], lit["index"][closed], albedo, False)
    triangles, color = _emitters(meshes["emit"], CEILING[number])
    lamps = _object("Luminarias", meshes["emit"]["position"], triangles, color, True)

    sun_data = bpy.data.lights.new("Sol", "SUN")
    sun_data.energy, sun_data.color, sun_data.angle = info["sun"]["strength"], linear(info["sun"]["color"]), 0.03
    sun = bpy.data.objects.new("Sol", sun_data)
    toward = -Vector(to_blender(info["sun"]["from"]))
    sun.rotation_euler = toward.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(sun)
    bulbs = []
    for at, tone, candela in PRACTICALS.get(number, []):
        data = bpy.data.lights.new("Bombilla", "POINT")
        data.energy, data.color, data.shadow_soft_size = candela * 4 * math.pi, linear(tone), 0.08
        bulb = bpy.data.objects.new("Bombilla", data)
        bulb.location = to_blender(at)
        scene.collection.objects.link(bulb)
        bulbs.append(bulb)

    origin = (-info["halfX"] + 1, 0.0, -info["halfZ"] + 1)
    cells = [round(2 * info["halfX"] - 2), round(info["height"]), round(2 * info["halfZ"] - 2)]
    probes, image, centers = _probes(origin, cells)

    scene.render.engine = "CYCLES"
    preferences = bpy.context.preferences.addons["cycles"].preferences
    preferences.compute_device_type = "METAL" if sys.platform == "darwin" else preferences.compute_device_type
    preferences.get_devices()
    for device in preferences.devices:
        device.use = True
    cycles = scene.cycles
    cycles.device = "GPU"
    cycles.samples = samples
    cycles.use_denoising = False
    cycles.max_bounces, cycles.diffuse_bounces = 8, 6
    cycles.use_light_tree = True

    sun.hide_render = True
    for bulb in bulbs:
        bulb.hide_render = True
    light = _settle(_bake(probes, image, {"DIRECT", "INDIRECT"}), centers, cells, info["solids"])
    floor = light.reshape(*cells[::-1], 6, 3)[:, 0, :, 2]
    light *= EXPOSURE[number] / float((floor @ LUMA).mean())
    light = (light @ LUMA)[..., None] * (1 - SATURATION[number]) + light * SATURATION[number]
    # El sol del juego entra por techo y muros: solo hacen sombra los muebles.
    sun.hide_render, lamps.hide_render, walls.visible_shadow = False, True, False
    for bulb in bulbs:
        bulb.hide_render = False
    light += _settle(_bake(probes, image, {"INDIRECT"}), centers, cells, info["solids"])

    peak = float(np.percentile(light, 99.8))
    codes = np.round(np.sqrt(np.clip(light / peak, 0, 1)) * 255).astype(np.uint8)
    # Un bloque por sentido: así el archivo se carga directo como textura 3D de seis tramos.
    body = codes.transpose(1, 0, 2).tobytes()
    os.makedirs(OUT, exist_ok=True)
    packed = gzip.compress(body, 9, mtime=0)
    with open(os.path.join(OUT, f"sector-{number}.lv"), "wb") as fh:
        fh.write(packed)
    np.save(os.path.join(folder, f"light-{number}.npy"), light.reshape(*cells[::-1], 6, 3))
    # La versión va en la URL: el servidor deja estos archivos en caché por un año.
    return {
        "cells": cells, "min": list(origin), "cell": CELL, "peak": round(peak, 4),
        "version": f"{zlib.crc32(packed):08x}"}


if __name__ == "__main__":
    asked = sys.argv[sys.argv.index("--") + 1:]
    count = int(asked[1]) if len(asked) > 1 else 3072
    index = [sector(asked[0], number, count) for number in range(3)]
    with open(INDEX, "w", encoding="utf-8") as fh:
        json.dump(index, fh, indent=1)
        fh.write("\n")
    for number, entry in enumerate(index):
        print("LUZ", number, entry, os.path.getsize(os.path.join(OUT, f"sector-{number}.lv")))
