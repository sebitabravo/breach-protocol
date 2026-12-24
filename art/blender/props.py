"""Módulos de escenario: racks del sector 03 y torres de frío del sector 02.

Cada módulo viste una cara de una caja de colisión que ya existe. Su origen es el centro del borde
inferior de la cara: X a la derecha, Y arriba, Z hacia afuera. Nada sale más de 3 cm de la caja, para
que la cobertura y los impactos sigan donde el jugador los ve.
"""

import math

from bake import surface
from breach_kit import Geo, Model, Patch, bolt, cut_rect, material, slats

# Medidas que usa el juego para repetir los módulos (src/render/cladding.ts).
RACK = (0.59375, 2.60)
SIDE = (0.65, 2.60)
ROOF = (2.60, 1.1875)
TOWER = (1.50, 2.85)
KINDS = ("rack.a", "rack.b", "rack.c", "rack.d", "side.a", "side.b", "roof",
         "tower.louver", "tower.service", "tower.panel", "tower.fan")

FRAME, SHELL, BLACK, STEEL, RUBBER = "prop.frame", "prop.shell", "prop.black", "prop.steel", "prop.rubber"
MESH, INK, AMBER, TEAL, GREY, COPPER = "prop.mesh", "prop.ink", "prop.amber", "prop.teal", "prop.grey", "prop.copper"
CLAD, FOIL, DARK, DIAL, RED, SCREW = "prop.clad", "prop.foil", "prop.dark", "prop.dial", "prop.red", "prop.screw"


def materials():
    material(FRAME, 0x525E66, 0.50, 0.35)
    material(SHELL, 0x74818A, 0.48, 0.30)
    material(BLACK, 0x2B3237, 0.62, 0.10)
    material(STEEL, 0x8D979C, 0.34, 0.90)
    material(RUBBER, 0x14171A, 0.88, 0.0)
    material(MESH, 0x434D54, 0.58, 0.40)
    material(INK, 0xC9D0CF, 0.60, 0.0)
    material(AMBER, 0xC8873C, 0.52, 0.0)
    material(TEAL, 0x2E8F80, 0.50, 0.0)
    material(GREY, 0x727C82, 0.55, 0.0)
    material(COPPER, 0x9A6446, 0.36, 0.90)
    material(CLAD, 0x5F6E77, 0.50, 0.20)
    material(FOIL, 0x828D93, 0.40, 0.55)
    material(DARK, 0x07090B, 0.92, 0.0)
    material(DIAL, 0xD8DDDA, 0.40, 0.0)
    material(RED, 0xA8342C, 0.50, 0.0)
    material(SCREW, 0x6B757B, 0.36, 0.85)


def finishes():
    """La escarcha de las torres es la misma capa de mugre del horneado, pero blanca."""
    k = dict(scale=1.5, radius=0.0035)
    cold = dict(scale=1.0, radius=0.006, soil=0x9FB4BE)
    steel = surface("bake.prop.steel", 0x8D979C, 0.32, metal=0.95, wear=0.0, dirt=0.55, grain="steel", **k)
    return {
        FRAME: surface("bake.prop.frame", 0x525E66, 0.48, metal=0.30, wear=0.44, dirt=0.50, bare=0x9EA9AF, **k),
        SHELL: surface("bake.prop.shell", 0x74818A, 0.46, metal=0.25, wear=0.36, dirt=0.52, bare=0xAAB4B9, **k),
        BLACK: surface("bake.prop.black", 0x2B3237, 0.60, wear=0.22, dirt=0.34, bare=0x59636A, soil=0x3A352E, **k),
        STEEL: steel, SCREW: steel,
        RUBBER: surface("bake.prop.rubber", 0x121518, 0.86, wear=0.0, dirt=0.34, grain="rubber", soil=0x2D2923, **k),
        MESH: surface("bake.prop.mesh", 0x434D54, 0.54, metal=0.35, wear=0.18, dirt=0.30, holes=0.0125, **k),
        INK: surface("bake.prop.ink", 0xC4CBCA, 0.56, wear=0.46, dirt=0.40, bare=0x4A555C, **k),
        AMBER: surface("bake.prop.amber", 0xC98438, 0.52, wear=0.36, dirt=0.40, bare=0x59636A, **k),
        TEAL: surface("bake.prop.teal", 0x2F9484, 0.48, wear=0.0, dirt=0.25, grain="none", **k),
        GREY: surface("bake.prop.grey", 0x7A858B, 0.54, wear=0.0, dirt=0.40, grain="rubber", **k),
        COPPER: surface(
            "bake.prop.copper", 0x9A6446, 0.34, metal=0.92, wear=0.0, dirt=0.70, grain="steel", soil=0x39594E, **k),
        CLAD: surface("bake.prop.clad", 0x5C6B74, 0.50, metal=0.18, wear=0.34, dirt=0.50, bare=0xA7B2B8, **cold),
        FOIL: surface("bake.prop.foil", 0x7E8A90, 0.40, metal=0.55, wear=0.0, dirt=0.60, folds=0.0016, **cold),
        DARK: surface("bake.prop.dark", 0x06080A, 0.92, wear=0.0, dirt=0.0, grain="none", **k),
        DIAL: surface("bake.prop.dial", 0xD6DCDA, 0.36, wear=0.0, dirt=0.18, grain="none", **k),
        RED: surface("bake.prop.red", 0xA5362D, 0.46, wear=0.40, dirt=0.35, bare=0xB4BCC0, **k),
    }


# ------------------------------------------------------------------ racks

HALF = RACK[0] / 2
POST = 0.034
DEEP = 0.075
BASE, HEAD = 0.10, 2.25


def _chassis(content):
    """Bastidor común: zócalo, montantes, dintel y bandeja de cables. `content` agrega el frente."""
    y, tall = (BASE + HEAD) / 2, HEAD - BASE
    geo = Geo()
    geo.box((0, BASE / 2, -0.035), (RACK[0], BASE, 0.03), RUBBER, skip="LRKB")
    for side, hidden in ((-1, "LKTB"), (1, "RKTB")):
        geo.box((side * (HALF - POST / 2), y, -DEEP / 2), (POST, tall, DEEP), FRAME, skip=hidden)
    geo.box((0, HEAD + 0.035, -0.031), (RACK[0], 0.07, 0.078), FRAME, skip="LRK")
    geo.box((0, 2.59, -0.035), (RACK[0], 0.02, 0.07), FRAME, skip="LRKT")
    # Mazo de cables de la bandeja: la misma sección en los dos bordes, para que siga en el módulo vecino.
    bundle = [
        (-0.10, 2.325), (-0.028, 2.330), (-0.010, 2.372), (-0.030, 2.415), (-0.018, 2.462), (-0.052, 2.505),
        (-0.10, 2.520)]
    geo.loft("x", [(-HALF, bundle), (HALF, bundle)], RUBBER, caps=(False, False))
    geo.box((0, 2.45, -0.105), (RACK[0], 0.28, 0.01), DARK, skip="LRKTB")
    content(geo)
    return geo


def _back(m, kind):
    """Fondo casi tapado por los equipos: pieza aparte para no gastar atlas en él."""
    m.piece(
        "back", kind,
        Geo().box((0, (BASE + HEAD) / 2, -DEEP), (RACK[0] - 2 * POST, HEAD - BASE, 0.002), DARK, skip="LRKTB"),
        texels=0.10)


def _unit(geo, y0, y1, front, mat=BLACK):
    """Bloque de equipos: sobresale del fondo hasta `front`."""
    geo.box(
        (0, (y0 + y1) / 2, (front - DEEP) / 2), (RACK[0] - 2 * POST - 0.004, y1 - y0, front + DEEP), mat, skip="KLR")


def _loom(m, host):
    """Cables sueltos sobre el mazo, montantes numerados y tornillería del bastidor."""
    geo = Geo()
    for i, (mat, r) in enumerate(
        (
            (GREY, 0.0085), (AMBER, 0.0065), (GREY, 0.0085), (TEAL, 0.0060), (RUBBER, 0.0100), (GREY, 0.0070),
            (AMBER, 0.0060))):
        y = 2.335 + i * 0.026
        z = -0.012 - 0.016 * abs(math.sin(i * 1.9)) - i * 0.003
        geo.tube(
            [(-HALF, y, z), (-0.13, y - 0.010 * math.cos(i), z + 0.004), (0.12, y - 0.014, z + 0.003), (HALF, y, z)], r,
            mat, sides=8, caps=(False, False))
    for x in (-0.18, 0.18):
        geo.box((x, 2.42, -0.012), (0.016, 0.19, 0.026), BLACK, skip="K")
    m.detail(host, geo, smooth=60)
    screws = Geo()
    for side in (-1, 1):
        for y in (0.16, 0.62, 1.18, 1.74, 2.20):
            screws.merge(bolt((side * (HALF - POST / 2), y, 0), (0, 0, 1), 0.0062, SCREW, DARK))
        for i in range(46):
            screws.box(
                (side * (HALF - POST + 0.006), 0.125 + i * 0.0457, 0.0002), (0.005, 0.009, 0.0006), DARK, skip="K")
    screws.merge(slats((0, BASE / 2, -0.0195), (0, 0, 1), (1, 0, 0), RACK[0] * 0.8, 0.055, 4, DARK, BLACK))
    m.detail(host, screws)


def _server(geo, y, tall, z, bays, seed):
    """Frente de un servidor: orejas, bahías de disco, malla y asas."""
    wide = RACK[0] / 2 - POST - 0.006
    geo.plate(
        [(-wide, y + 0.002, z), (wide, y + 0.002, z), (wide, y + tall - 0.002, z), (-wide, y + tall - 0.002, z)],
        0.0045, 0.0022, BLACK)
    face = z + 0.0045
    for side in (-1, 1):
        x = side * (wide - 0.012)
        geo.plate(
            [
                (x - 0.009, y + 0.005, face), (x + 0.009, y + 0.005, face), (x + 0.009, y + tall - 0.005, face),
                (x - 0.009, y + tall - 0.005, face)],
            0.003, 0.0012, SHELL)
        geo.rod((x, y + 0.010, face + 0.010), (x, y + tall - 0.010, face + 0.010), 0.0026, STEEL, sides=6)
    left, right = -wide + 0.028, wide - 0.028
    split = left + (right - left) * (0.36 if bays else 0.0)
    if bays:
        cell = (split - left) / bays
        rows = max(1, round(tall / 0.044))
        for i in range(bays):
            for row in range(rows):
                h = (tall - 0.008) / rows
                a, b = left + i * cell + 0.001, left + (i + 1) * cell - 0.001
                c = y + 0.004 + row * h
                geo.plate(
                    [(a, c + 0.001, face), (b, c + 0.001, face), (b, c + h - 0.001, face), (a, c + h - 0.001, face)],
                    0.0035, 0.0010, SHELL)
                geo.box(((a + b) / 2, c + h * 0.30, face + 0.0045), ((b - a) * 0.66, h * 0.16, 0.0016), DARK, skip="K")
    geo.merge(
        slats(
            ((split + right) / 2, y + tall / 2, face), (0, 0, 1), (1, 0, 0), right - split - 0.008, tall - 0.012,
            max(3, round(tall / 0.011)), DARK, FRAME))
    if seed % 3 == 0:
        geo.box((right - 0.030, y + tall / 2, face + 0.002), (0.036, min(0.014, tall * 0.4), 0.002), INK, skip="K")


def _rack_a(m):
    """Cómputo: servidores de 1U y 2U con tapas ciegas entre medio."""
    blocks = [(0.125, 0.480, -0.020), (0.500, 0.625, -0.052), (0.640, 1.170, -0.014), (1.185, 1.275, -0.055),
              (1.290, 1.735, -0.024), (1.750, 2.230, -0.016)]

    def fill(geo):
        for y0, y1, z in blocks:
            _unit(geo, y0, y1, z, MESH if z < -0.05 else BLACK)
    m.piece("body", "rack.a", _chassis(fill), texels=1.0)
    _back(m, "rack.a")
    geo, seed = Geo(), 0
    for y0, y1, z in blocks:
        if z < -0.05:
            geo.merge(slats((0, (y0 + y1) / 2, z), (0, 0, 1), (1, 0, 0), 0.44, (y1 - y0) * 0.62, 5, DARK, FRAME))
            continue
        count = round((y1 - y0) / 0.0889) if seed % 2 else round((y1 - y0) / 0.0445)
        tall = (y1 - y0) / count
        for i in range(count):
            _server(geo, y0 + i * tall, tall, z, 4 if (seed + i) % 4 else 0, seed + i)
        seed += 1
    m.detail("body", geo)
    _loom(m, "body")


def _rack_b(m):
    """Almacenamiento: tres cabinas de discos y su controladora."""
    arrays = [(0.130, 0.560), (0.690, 1.120), (1.360, 1.790)]
    heads = [(0.575, 0.675), (1.135, 1.235), (1.805, 1.905)]

    def fill(geo):
        for y0, y1 in arrays:
            _unit(geo, y0, y1, -0.012, FRAME)
        for y0, y1 in heads:
            _unit(geo, y0, y1, -0.030)
        _unit(geo, 1.250, 1.345, -0.050, MESH)
        _unit(geo, 1.925, 2.230, -0.048, MESH)
    m.piece("body", "rack.b", _chassis(fill), texels=1.0)
    _back(m, "rack.b")
    geo = Geo()
    wide = RACK[0] / 2 - POST - 0.010
    for y0, y1 in arrays:
        cell = 2 * wide / 12
        for i in range(12):
            a, b = -wide + i * cell + 0.0015, -wide + (i + 1) * cell - 0.0015
            for low, high in ((y0 + 0.008, (y0 + y1) / 2 - 0.003), ((y0 + y1) / 2 + 0.003, y1 - 0.008)):
                geo.plate(
                    [(a, low, -0.012), (b, low, -0.012), (b, high, -0.012), (a, high, -0.012)], 0.007, 0.0016, BLACK)
                mid = (a + b) / 2
                geo.merge(
                    slats((mid, high - 0.062, -0.005), (0, 0, 1), (1, 0, 0), (b - a) * 0.62, 0.086, 9, DARK, FRAME))
                geo.plate(
                    [
                        (a + 0.005, low + 0.010, -0.005), (b - 0.005, low + 0.010, -0.005),
                        (b - 0.005, low + 0.062, -0.005), (a + 0.005, low + 0.062, -0.005)],
                    0.006, 0.0030, SHELL)
                geo.box((mid, low + 0.048, 0.0015), ((b - a) * 0.42, 0.010, 0.0016), DARK, skip="K")
    for y0, y1 in heads:
        for i in range(8):
            x = -wide + 0.030 + i * 0.030
            geo.box((x, (y0 + y1) / 2 - 0.012, -0.0295), (0.020, 0.016, 0.001), DARK, skip="K")
            geo.box((x, (y0 + y1) / 2 + 0.016, -0.0295), (0.020, 0.016, 0.001), DARK, skip="K")
        geo.merge(slats((0.120, (y0 + y1) / 2, -0.030), (0, 0, 1), (1, 0, 0), 0.20, 0.070, 6, DARK, FRAME))
        geo.rod((wide - 0.012, y0 + 0.018, -0.016), (wide - 0.012, y1 - 0.018, -0.016), 0.0040, STEEL, sides=8)
    m.detail("body", geo)
    _loom(m, "body")


def _rack_c(m):
    """Red: conmutadores con parcheo a la vista y organizadores laterales."""
    decks = [0.30, 0.56, 0.86, 1.12, 1.44, 1.70, 1.98]

    # Fondo cerca del frente: el horneado proyecta desde 34 mm y tiene que alcanzar los cables que cuelgan.
    def fill(geo):
        geo.box((0, (BASE + HEAD) / 2, -0.050), (RACK[0] - 2 * POST, HEAD - BASE, 0.002), MESH, skip="LRKTB")
        for y in decks:
            _unit(geo, y, y + 0.090, -0.026)
        for side in (-1, 1):
            geo.loft("y", [(0.13, cut_rect(side * 0.232 - 0.024, side * 0.232 + 0.024, -DEEP, -0.010, 0.012)),
                           (2.22, cut_rect(side * 0.232 - 0.024, side * 0.232 + 0.024, -DEEP, -0.010, 0.012))], RUBBER,
                           caps=(False, False))
        _unit(geo, 0.125, 0.270, -0.016, FRAME)
    m.piece("body", "rack.c", _chassis(fill), texels=1.0)
    geo = Geo()
    for k, y in enumerate(decks):
        for row in (0, 1):
            for i in range(12):
                x = -0.180 + i * 0.0312
                geo.box((x, y + 0.026 + row * 0.036, -0.0255), (0.022, 0.024, 0.001), DARK, skip="K")
                geo.box(
                    (x, y + 0.017 + row * 0.036, -0.0245), (0.012, 0.004, 0.001), AMBER if (i + k) % 5 == 0 else GREY,
                    skip="K")
        for i in range(12):
            if (i * 7 + k * 3) % 4 == 0:
                continue
            x = -0.180 + i * 0.0312
            side = -1 if i < 6 else 1
            mat = (GREY, TEAL, GREY, AMBER, RUBBER)[(i + k * 2) % 5]
            sag = 0.045 + 0.020 * ((i * 5 + k) % 4)
            low = y - sag
            geo.tube(
                [
                    (x, y + 0.026, -0.026), (x, y + 0.020, -0.012), (x, y - 0.006, -0.018),
                    (x + side * 0.018, low + 0.018, -0.026), (x + side * 0.060, low, -0.028),
                    (side * 0.224, low + 0.012, -0.024)],
                0.0042, mat, sides=6)
    for side in (-1, 1):
        for i, mat in enumerate((GREY, TEAL, RUBBER, AMBER, GREY)):
            x = side * (0.214 + i * 0.009)
            geo.tube(
                [
                    (x, 0.14, -0.010), (x + 0.003 * math.sin(i), 0.80, -0.006 - 0.002 * (i % 2)),
                    (x - 0.003, 1.50, -0.008), (x, 2.21, -0.010)],
                0.0052, mat, sides=6)
        for i in range(9):
            geo.box((side * 0.232, 0.26 + i * 0.225, -0.006), (0.052, 0.012, 0.014), BLACK, skip="K")
    _server(geo, 0.130, 0.135, -0.016, 0, 3)
    m.detail("body", geo, smooth=60)
    _loom(m, "body")


def _rack_d(m):
    """Puerta cerrada de malla, con manija, visor de estado y rótulo."""
    def fill(geo):
        geo.block(
            "z", -0.040, -0.006, cut_rect(-0.258, 0.258, 0.125, 2.235, 0.020), FRAME, FRAME, 0.006, caps=(False, True))
    m.piece("body", "rack.d", _chassis(fill), texels=1.0)
    _back(m, "rack.d")
    geo = Geo()
    geo.plate(
        [(-0.214, 0.42, -0.006), (0.176, 0.42, -0.006), (0.176, 2.150, -0.006), (-0.214, 2.150, -0.006)], 0.0005,
        0.0003, MESH)
    for x0, y0, x1, y1 in (
        (-0.226, 0.408, -0.214, 2.162), (0.176, 0.408, 0.188, 2.162), (-0.214, 0.408, 0.176, 0.420),
        (-0.214, 2.150, 0.176, 2.162)):
        geo.plate([(x0, y0, -0.006), (x1, y0, -0.006), (x1, y1, -0.006), (x0, y1, -0.006)], 0.004, 0.002, FRAME)
    geo.merge(slats((-0.016, 0.265, -0.006), (0, 0, 1), (1, 0, 0), 0.40, 0.170, 8, DARK, SHELL))
    # Manija giratoria con cerradura.
    geo.plate(
        [(0.196, 1.04, -0.006), (0.244, 1.04, -0.006), (0.244, 1.30, -0.006), (0.196, 1.30, -0.006)], 0.008, 0.004,
        BLACK)
    geo.rod((0.220, 1.09, 0.010), (0.220, 1.24, 0.010), 0.0085, STEEL, sides=10, edge=STEEL, bevel=0.003)
    geo.disc((0.220, 1.265, 0.002), (0, 0, 1), 0.011, 14, 0.006, 0.002, STEEL)
    for y in (0.36, 1.18, 2.00):
        geo.rod((-0.255, y - 0.045, -0.004), (-0.255, y + 0.045, -0.004), 0.009, STEEL, sides=10)
    geo.plate(
        [(-0.14, 1.70, -0.0015), (0.11, 1.70, -0.0015), (0.11, 1.90, -0.0015), (-0.14, 1.90, -0.0015)], 0.003, 0.002,
        BLACK)
    m.detail("body", geo)
    m.label("body", "A-07", (-0.015, 1.825, 0.0018), (1, 0, 0), (0, 1, 0), 0.075, INK)
    m.label("body", "ARCHIVO", (-0.015, 1.745, 0.0018), (1, 0, 0), (0, 1, 0), 0.026, INK)
    _loom(m, "body")


def _side(m, name, extra):
    """Costado de una fila de racks: chapa con marco, zócalo y cantonera."""
    w, h = SIDE
    a = w / 2
    geo = Geo()
    geo.box((0, 0.07, -0.014), (w, 0.14, 0.012), RUBBER, skip="LRKB")
    geo.box((0, 2.555, -0.020), (w, 0.09, 0.040), FRAME, skip="LRKT")
    for side, hidden in ((-1, "LKTB"), (1, "RKTB")):
        geo.box((side * (a - 0.016), 1.325, -0.020), (0.032, 2.37, 0.040), FRAME, skip=hidden)
    geo.box((0, 1.325, -0.032), (w - 0.064, 2.37, 0.004), SHELL, skip="LRKTB")
    m.piece("body", name, geo, texels=0.72)
    panel = Patch(
        [(-a + 0.032, 0.14, -0.030), (a - 0.032, 0.14, -0.030), (a - 0.032, 2.51, -0.030), (-a + 0.032, 2.51, -0.030)])
    m.detail("body", panel.seam([(0.0, 0.52), (1.0, 0.52)], 0.007, DARK))
    m.detail(
        "body",
        panel.bolts([(u, v) for u in (0.05, 0.95) for v in (0.03, 0.24, 0.49, 0.55, 0.76, 0.97)], 0.008, SCREW, DARK))
    m.detail("body", slats((0, 0.07, -0.008), (0, 0, 1), (1, 0, 0), w * 0.7, 0.07, 4, DARK, BLACK))
    extra(m, panel)


def _side_a(m, panel):
    for v in (0.20, 0.36):
        m.detail("body", panel.vent(0.5, v, 0.42, 0.26, 11, DARK, FRAME))
    geo = Geo()
    for x in (-0.12, 0.12):
        geo.box((x, 1.62, -0.024), (0.022, 0.040, 0.012), FRAME, skip="K")
    geo.rod((-0.125, 1.62, -0.012), (0.125, 1.62, -0.012), 0.009, STEEL, sides=12, edge=STEEL, bevel=0.003)
    m.detail("body", geo)
    m.label("body", "03", (0, 2.14, -0.0298), (1, 0, 0), (0, 1, 0), 0.30, INK)
    m.label("body", "ARGOS // ARCHIVO", (0, 1.90, -0.0298), (1, 0, 0), (0, 1, 0), 0.034, INK)


def _side_b(m, panel):
    geo = Geo()
    # Tablero de distribución con canalización que sube a la bandeja.
    geo.block("z", -0.030, 0.012, cut_rect(-0.19, 0.19, 1.30, 1.92, 0.016), FRAME, FRAME, 0.005, caps=(False, True))
    for x, r in ((-0.10, 0.018), (0.02, 0.013)):
        geo.rod((x, 1.92, -0.022), (x, 2.51, -0.022), r, STEEL, sides=14, caps=(False, False))
        for y in (1.935, 2.23):
            geo.rod((x, y - 0.014, -0.022), (x, y + 0.014, -0.022), r + 0.005, FRAME, sides=14)
    for i in range(6):
        for x in (-0.085, 0.085):
            geo.box((x, 1.40 + i * 0.066, 0.014), (0.110, 0.050, 0.004), BLACK, skip="K")
            geo.box(
                (x + (0.022 if (i + (x > 0)) % 3 else -0.022), 1.40 + i * 0.066, 0.019), (0.022, 0.026, 0.008), GREY,
                skip="K")
    geo.box((0, 1.845, 0.0135), (0.30, 0.050, 0.002), AMBER, skip="K")
    m.detail("body", geo)
    m.detail("body", panel.vent(0.5, 0.22, 0.42, 0.34, 14, DARK, FRAME))
    m.label("body", "ALTA TENSIÓN", (0, 1.845, 0.0148), (1, 0, 0), (0, 1, 0), 0.028, DARK)
    stripes = Geo()
    for i in range(9):
        x = -0.27 + i * 0.060
        stripes.merge(
            panel.paint(
                [
                    ((x + 0.293) / 0.586, 0.010), ((x + 0.323) / 0.586, 0.010), ((x + 0.353) / 0.586, 0.040),
                    ((x + 0.323) / 0.586, 0.040)],
                AMBER))
    m.detail("body", stripes)


def _roof(m):
    """Techo de la fila: se ve desde la pasarela."""
    w, d = ROOF
    geo = Geo().box((0, 0, -0.004), (w, d, 0.008), FRAME, skip="LRKTB")
    geo.box((0, 0, 0.022), (0.34, d, 0.044), RUBBER, skip="KTB")
    m.piece("body", "roof", geo, texels=0.36)
    top = Patch([(-w / 2, -d / 2, 0), (w / 2, -d / 2, 0), (w / 2, d / 2, 0), (-w / 2, d / 2, 0)])
    detail = Geo()
    for x in (-0.76, 0.76):
        for y in (-0.29, 0.29):
            detail.disc((x, y, 0), (0, 0, 1), 0.23, 28, 0.010, 0.012, FRAME)
            detail.disc((x, y, 0.0102), (0, 0, 1), 0.195, 28, 0.0005, 0.0005, DARK)
            for r in (0.06, 0.105, 0.150):
                ring = [
                    (x + r * math.cos(t * math.pi / 12), y + r * math.sin(t * math.pi / 12), 0.014) for t in range(25)]
                detail.tube(ring, 0.0050, STEEL, sides=5, caps=(False, False))
            for t in range(4):
                c, s = math.cos(t * math.pi / 4), math.sin(t * math.pi / 4)
                detail.rod(
                    (x - 0.20 * c, y - 0.20 * s, 0.013), (x + 0.20 * c, y + 0.20 * s, 0.013), 0.0050, STEEL, sides=5)
    for i, mat in enumerate((GREY, RUBBER, AMBER, GREY, TEAL, RUBBER, GREY, RUBBER)):
        x = -0.125 + i * 0.036
        detail.tube(
            [(x, -d / 2, 0.050), (x + 0.008 * math.sin(i * 2), 0, 0.054), (x, d / 2, 0.050)], 0.0150, mat, sides=8,
            caps=(False, False))
    m.detail("body", detail, smooth=60)
    m.detail(
        "body",
        top.seam([(0.0, 0.5), (0.43, 0.5)], 0.008, DARK).merge(top.seam([(0.57, 0.5), (1.0, 0.5)], 0.008, DARK)))
    m.detail(
        "body",
        top.bolts([(u, v) for u in (0.02, 0.40, 0.60, 0.98) for v in (0.04, 0.46, 0.54, 0.96)], 0.009, SCREW, DARK))


# ------------------------------------------------------------------ torres de frío

TW, TH = TOWER
RIM = 0.070


def _tower_frame(geo, deep, mat=CLAD, rim=RIM):
    """Marco del módulo: dos montantes y dos travesaños con el canto visible hasta `deep`."""
    a = TW / 2
    for side, hidden in ((-1, "LK"), (1, "RK")):
        geo.box((side * (a - rim / 2), TH / 2, -deep / 2), (rim, TH, deep), mat, skip=hidden + "TB")
    for y, hidden in ((rim / 2, "BKLR"), (TH - rim / 2, "TKLR")):
        geo.box((0, y, -deep / 2), (TW - 2 * rim, rim, deep), mat, skip=hidden)


def _tower_bolts(m):
    rim = Patch([(-TW / 2, 0, 0), (TW / 2, 0, 0), (TW / 2, TH, 0), (-TW / 2, TH, 0)])
    m.detail("body", rim.bolts([(u, v) for u in (0.024, 0.976) for v in (0.03, 0.17, 0.33, 0.5, 0.67, 0.83, 0.97)]
                               + [(u, v) for u in (0.25, 0.5, 0.75) for v in (0.0125, 0.9875)], 0.012, SCREW, DARK))


def _tower_louver(m):
    """Toma de aire: persianas de verdad, porque su sombra cambia al caminar."""
    geo = Geo()
    _tower_frame(geo, 0.11)
    geo.box((0, TH / 2, -0.108), (TW - 2 * RIM, TH - 2 * RIM, 0.002), DARK, skip="LRKTB")
    count, inner = 13, TH - 2 * RIM
    step = inner / count
    for i in range(count):
        y = RIM + (i + 0.5) * step
        geo.loft(
            "x",
            [
                (
                    -TW / 2 + RIM,
                    [
                        (-0.012, y - step * 0.46), (-0.004, y - step * 0.42), (-0.088, y + step * 0.40),
                        (-0.096, y + step * 0.36)]),
                (
                    TW / 2 - RIM,
                    [
                        (-0.012, y - step * 0.46), (-0.004, y - step * 0.42), (-0.088, y + step * 0.40),
                        (-0.096, y + step * 0.36)])],
            CLAD, caps=(False, False))
    for x in (-0.23, 0.23):
        geo.box((x, TH / 2, -0.012), (0.026, inner, 0.018), FRAME, skip="KTB")
    m.piece("body", "tower.louver", geo, texels=0.62)
    _tower_bolts(m)


def _tower_service(m):
    """Servicio: cañerías con aislación, válvula, manómetros y tablero."""
    geo = Geo()
    _tower_frame(geo, 0.09)
    geo.box((0, TH / 2, -0.088), (TW - 2 * RIM, TH - 2 * RIM, 0.002), FRAME, skip="LRKTB")
    for x, r, mat in ((-0.44, 0.052, FOIL), (-0.27, 0.040, COPPER)):
        geo.rod((x, RIM, -0.034), (x, TH - RIM, -0.034), r, mat, sides=10, caps=(False, False))
    geo.block("z", -0.088, 0.004, cut_rect(0.02, 0.56, 1.20, 2.06, 0.030), CLAD, CLAD, 0.010, caps=(False, True))
    geo.rod((-0.44, 1.02, 0.000), (-0.44, 1.02, 0.026), 0.135, RED, sides=16, caps=(False, True))
    m.piece("body", "tower.service", geo, texels=0.66)
    _tower_bolts(m)
    detail = Geo()
    for x, r in ((-0.44, 0.070), (-0.27, 0.054)):
        for y in (0.42, 0.78, 1.62, 2.30):
            detail.rod((x, y - 0.012, -0.034), (x, y + 0.012, -0.034), r, STEEL, sides=16)
        for y in (0.60, 1.96):
            detail.box((x, y, -0.066), (r * 3.0, 0.045, 0.046), FRAME, skip="K")
    # Volante: aro y rayos; el disco del low solo sostiene la silueta.
    detail.disc((-0.44, 1.02, 0.0262), (0, 0, 1), 0.108, 20, 0.0004, 0.0004, DARK)
    for t in range(5):
        c, s = math.cos(t * math.tau / 5 + 0.3), math.sin(t * math.tau / 5 + 0.3)
        detail.rod((-0.44, 1.02, 0.027), (-0.44 + 0.115 * c, 1.02 + 0.115 * s, 0.027), 0.0085, RED, sides=8)
    detail.disc((-0.44, 1.02, 0.026), (0, 0, 1), 0.026, 12, 0.008, 0.004, STEEL)
    # Manómetros con zona roja y aguja.
    for x, turn in ((0.16, 0.6), (0.40, 2.2)):
        detail.disc((x, 1.86, 0.004), (0, 0, 1), 0.092, 28, 0.014, 0.004, STEEL)
        detail.disc((x, 1.86, 0.0182), (0, 0, 1), 0.076, 28, 0.0006, 0.0004, DIAL)
        for t in range(11):
            a = math.radians(225 - t * 27)
            c, s = math.cos(a), math.sin(a)
            detail.box(
                (x + 0.063 * c, 1.86 + 0.063 * s, 0.0192), (0.004, 0.004, 0.0006) if t % 5 else (0.010, 0.010, 0.0006),
                RED if t > 8 else DARK, skip="K")
        detail.rod((x - 0.014 * math.cos(turn), 1.86 - 0.014 * math.sin(turn), 0.0200),
                   (x + 0.054 * math.cos(turn), 1.86 + 0.054 * math.sin(turn), 0.0200), 0.0030, RED, sides=6)
    for i in range(3):
        for k in range(4):
            detail.disc(
                (0.115 + k * 0.116, 1.36 + i * 0.090, 0.004), (0, 0, 1), 0.017, 14, 0.010, 0.003,
                (GREY, AMBER, GREY, TEAL)[(i + k) % 4])
    detail.box((0.29, 1.655, 0.005), (0.44, 0.070, 0.002), DARK, skip="K")
    detail.merge(slats((0.29, 0.62, -0.087), (0, 0, 1), (1, 0, 0), 0.56, 0.72, 16, DARK, CLAD))
    detail.merge(slats((0.29, 2.42, -0.087), (0, 0, 1), (1, 0, 0), 0.56, 0.40, 9, DARK, CLAD))
    m.detail("body", detail)
    m.label("body", "-196 °C", (0.29, 1.655, 0.0064), (1, 0, 0), (0, 1, 0), 0.042, INK)
    m.label("body", "LN2", (0.29, 1.245, 0.0045), (1, 0, 0), (0, 1, 0), 0.036, DARK)


def _tower_panel(m):
    """Aislación en paneles acanalados, con flejes y rótulo de caudal."""
    ribs, a = 9, TW / 2 - RIM
    geo = Geo()
    _tower_frame(geo, 0.060)
    pitch = 2 * a / ribs
    ring = []
    for i in range(ribs):
        x = -a + i * pitch
        ring += [
            (x + pitch * 0.10, -0.050), (x + pitch * 0.24, -0.018), (x + pitch * 0.76, -0.018),
            (x + pitch * 0.90, -0.050)]
    points = [(-a, -0.050), *ring, (a, -0.050)]
    base = geo._push([(x, y, z) for y in (RIM, TH - RIM) for x, z in points])
    n = len(points)
    for i in range(n - 1):
        geo.faces.append(((base + i, base + i + 1, base + n + i + 1, base + n + i), CLAD))
    geo.seams.append((base, base + n))
    # Los flejes cruzan el aire sobre cada canal: horneados se cortarían en los valles.
    for y in (0.62, 1.42, 2.22):
        geo.box((0, y, -0.0115), (2 * a, 0.055, 0.013), STEEL, skip="KLR")
    for y, w, h in ((1.82, 0.84, 0.42), (1.02, 0.62, 0.15)):
        geo.box((0, y, -0.010), (w, h, 0.016), FRAME, skip="K")
    m.piece("body", "tower.panel", geo, texels=0.60)
    _tower_bolts(m)
    detail = Geo()
    for y in (0.62, 1.42, 2.22):
        for x in (-0.42, 0.0, 0.42):
            detail.box((x, y, -0.002), (0.060, 0.078, 0.012), FRAME, skip="K")
    for i in range(ribs):
        x = -a + (i + 0.5) * pitch
        for y in (0.16, 0.90, 1.14, 1.72, 1.94, 2.68):
            detail.merge(bolt((x, y, -0.018), (0, 0, 1), 0.010, SCREW, DARK))
    m.detail("body", detail)
    m.label("body", "LN2", (0, 1.82, -0.0018), (1, 0, 0), (0, 1, 0), 0.25, INK)
    m.label("body", "RETORNO", (0, 1.02, -0.0018), (1, 0, 0), (0, 1, 0), 0.066, INK)


def _tower_fan(m):
    """Dos ventiladores axiales. Aspas y rejilla van horneadas en el disco, a 30 mm: el alcance del horneado."""
    geo = Geo()
    radius, sides = 0.595, 28
    a, half = TW / 2, TH / 4
    for k in (0, 1):
        cy = half + k * 2 * half
        circle = [
            (
                radius * math.cos((i + 0.5) * math.tau / sides),
                cy + radius * math.sin((i + 0.5) * math.tau / sides)) for i in range(sides)]
        # Placa cuadrada con el hueco redondo: cada tramo del aro va al borde por el rayo que le toca.
        edge = []
        for x, y in circle:
            u, v = x, y - cy
            reach = min(a / max(abs(u), 1e-6), half / max(abs(v), 1e-6))
            edge.append((u * reach, cy + v * reach))
        first = len(geo.faces)
        rim = geo._push([(x, y, 0) for x, y in circle])
        out = geo._push([(x, y, 0) for x, y in edge])
        throat = geo._push([(x, y, 0) for x, y in circle])
        deep = geo._push([(x, y, -0.030) for x, y in circle])
        for i in range(sides):
            j = (i + 1) % sides
            geo.faces.append(((rim + i, out + i, out + j, rim + j), CLAD))
            geo.faces.append(((throat + j, deep + j, deep + i, throat + i), FRAME))
        for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
            corner = geo._push([(sx * a, cy + sy * half, 0)])
            near = sorted(
                range(sides), key=lambda i: (edge[i][0] - sx * a) ** 2 + (edge[i][1] - cy - sy * half) ** 2)[:2]
            i, j = sorted(near)
            if j - i > 1:
                i, j = j, i
            geo.faces.append(((out + i, corner, out + j), CLAD))
        geo.faces.append((tuple(deep + i for i in range(sides)), DARK))
        geo.seams.append((throat, deep))
        geo.seams.extend((deep + i, deep + (i + 1) % sides) for i in range(sides))
    m.piece("body", "tower.fan", geo, texels=0.62)
    detail = Geo()
    for k in (0, 1):
        cy = half + k * 2 * half
        for t in range(9):
            t0 = t * math.tau / 9 + k * 0.3
            blade = []
            for r, lead, width, tilt in (
                (0.13, 0.0, 0.40, 0.009), (0.34, 0.10, 0.34, 0.009), (0.565, 0.24, 0.30, 0.007)):
                for side in (-1, 1):
                    ang = t0 + lead + side * width / 2
                    blade.append((r * math.cos(ang), cy + r * math.sin(ang), -0.019 + side * tilt))
            base = detail._push(blade)
            for q in (0, 2):
                detail.faces.append(((base + q, base + q + 2, base + q + 3, base + q + 1), FOIL))
        detail.lathe(
            (0, cy, -0.029), "z", [(0.150, 0.0), (0.150, 0.010), (0.120, 0.016, "edge"), (0.0001, 0.018)], FRAME,
            sides=24, caps=(False, False))
        for r in (0.10, 0.19, 0.28, 0.37, 0.46, 0.55):
            ring = [(r * math.cos(t * math.tau / 40), cy + r * math.sin(t * math.tau / 40), -0.006) for t in range(41)]
            detail.tube(ring, 0.0052, STEEL, sides=6, caps=(False, False))
        for t in range(8):
            c, s = math.cos(t * math.pi / 8), math.sin(t * math.pi / 8)
            detail.rod(
                (-radius * c, cy - radius * s, -0.004), (radius * c, cy + radius * s, -0.004), 0.0056, STEEL, sides=6)
        detail.lathe(
            (0, cy, -0.004), "z",
            [(radius + 0.010, 0.0), (radius + 0.010, 0.012), (radius + 0.030, 0.012), (radius + 0.030, 0.0)], STEEL,
            sides=48, caps=(False, False))
        for t in range(12):
            ang = t * math.tau / 12
            detail.merge(
                bolt(
                    ((radius + 0.055) * math.cos(ang), cy + (radius + 0.055) * math.sin(ang), 0), (0, 0, 1), 0.011,
                    SCREW, DARK))
    m.detail("body", detail, smooth=60)
    rim = Patch([(-TW / 2, 0, 0), (TW / 2, 0, 0), (TW / 2, TH, 0), (-TW / 2, TH, 0)])
    m.detail("body", rim.seam([(0.0, 0.5), (1.0, 0.5)], 0.012, DARK))


BUILDERS = {
    "rack.a": _rack_a, "rack.b": _rack_b, "rack.c": _rack_c, "rack.d": _rack_d,
    "side.a": lambda m: _side(m, "side.a", _side_a), "side.b": lambda m: _side(m, "side.b", _side_b), "roof": _roof,
    "tower.louver": _tower_louver, "tower.service": _tower_service, "tower.panel": _tower_panel,
    "tower.fan": _tower_fan,
}

# Luces de estado por módulo: x, y, z y color ("a" acento, "s" tira del tema). El juego las hace parpadear.
LEDS = {
    "rack.a": [
        (0.236, y, -0.004, "a" if i % 3 else "s") for i,
        y in enumerate(
            (
                0.165, 0.255, 0.345, 0.435, 0.700, 0.790, 0.880, 0.970, 1.060, 1.335, 1.425, 1.515, 1.605, 1.800, 1.890,
                1.980, 2.070, 2.160))],
    "rack.b": [
        (-0.230 + i * 0.0418, y, 0.003, "a" if (i + k) % 4 else "s") for k,
        y in enumerate((0.150, 0.360, 0.710, 0.920, 1.380, 1.590)) for i in range(0, 12, 2)],
    "rack.c": [
        (-0.180 + i * 0.0624, y + 0.082, -0.031, "a" if (i + k) % 3 else "s") for k,
        y in enumerate((0.30, 0.56, 0.86, 1.12, 1.44, 1.70, 1.98)) for i in range(6)],
    "rack.d": [(0.220, 1.40, 0.001, "a"), (0.220, 1.44, 0.001, "a"), (0.220, 1.48, 0.001, "s")],
}


def build():
    """Un modelo por módulo, en fila para revisarlos juntos."""
    materials()
    out, x = {}, 8.0
    for kind in KINDS:
        wide = {"rack": RACK, "side": SIDE, "roof": ROOF, "tower": TOWER}[kind.split(".")[0]][0]
        x += wide / 2 + 0.18
        m = Model(kind, (x, 0 if kind != "roof" else 0.8, 0))
        m.joint(kind, 0, (0, 0, 0))
        BUILDERS[kind](m)
        out[kind] = m
        x += wide / 2 + 0.18
    return out
