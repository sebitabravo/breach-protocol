"""PB-01, AR-04 y SG-08, en el espacio de la cámara: apuntan a -Z, Y arriba, izquierda en -X.

Cuatro zonas rígidas por arma: cuerpo, corredera o cerrojo, boca (se calienta) y cargador. La boca,
la mira y el puerto de expulsión están donde los espera `src/render/viewmodel.ts`; un test lo compara.
"""

import math

from bake import surface
from breach_kit import Geo, Model, Patch, cut_rect, material, rect

ZONES = ("body", "action", "heat", "mag")
NAMES = ("PB-01", "AR-04", "SG-08")

ALLOY, POLY, RUBBER, STEEL = "gun.alloy", "gun.polymer", "gun.rubber", "gun.steel"
BLUED, BRASS, DARK, INK, TEAL, AMBER = "gun.blued", "gun.brass", "gun.dark", "gun.ink", "gun.teal", "gun.amber"
SCREW = "gun.screw"


def materials():
    material(ALLOY, 0x4C565C, 0.42, 0.45)
    material(POLY, 0x2B3135, 0.56, 0.0)
    material(RUBBER, 0x15181A, 0.88, 0.0)
    material(STEEL, 0x8D979C, 0.30, 0.95)
    material(BLUED, 0x363E44, 0.32, 0.80)
    material(BRASS, 0xB08A4A, 0.32, 0.95)
    material(DARK, 0x07090A, 0.90, 0.0)
    material(INK, 0xC9D0CF, 0.60, 0.0)
    material(TEAL, 0x4DE3C6, 0.40, 0.0)
    material(AMBER, 0xD39A61, 0.55, 0.0)
    material(SCREW, 0x5E676C, 0.34, 0.90)


def finishes():
    """Anodizado, polímero moldeado, pavonado y acero: cada uno se gasta distinto."""
    k = dict(scale=5.0, radius=0.0011)
    alloy = surface("bake.gun.alloy", 0x4C565C, 0.40, metal=0.45, wear=0.46, dirt=0.55, bare=0xB4BCC0, **k)
    poly = surface(
        "bake.gun.polymer", 0x2B3135, 0.54, wear=0.12, dirt=0.40, grain="rubber", bare=0x565E62, soil=0x38332C, **k)
    rubber = surface("bake.gun.rubber", 0x131618, 0.82, wear=0.0, dirt=0.35, grain="rubber", soil=0x2C2823, **k)
    steel = surface("bake.gun.steel", 0x8D979C, 0.28, metal=0.96, wear=0.0, dirt=0.60, grain="steel", **k)
    blued = surface(
        "bake.gun.blued", 0x363E44, 0.30, metal=0.80, wear=0.40, dirt=0.45, grain="steel", bare=0xC2C9CC, **k)
    return {
        ALLOY: alloy, POLY: poly, RUBBER: rubber, STEEL: steel, SCREW: steel, BLUED: blued,
        BRASS: surface("bake.gun.brass", 0xB48A44, 0.30, metal=0.96, wear=0.0, dirt=0.55, grain="steel", **k),
        DARK: surface("bake.gun.dark", 0x060708, 0.92, wear=0.0, dirt=0.0, grain="none", **k),
        INK: surface("bake.gun.ink", 0xC4CBCA, 0.55, wear=0.40, dirt=0.35, bare=0x39434A, **k),
        TEAL: surface("bake.gun.teal", 0x4DE3C6, 0.40, wear=0.0, dirt=0.10, grain="none", **k),
        AMBER: surface("bake.gun.amber", 0xC98A48, 0.50, wear=0.34, dirt=0.35, bare=0x39434A, **k),
    }


def _model(name, at):
    m = Model(name, at)
    for index, zone in enumerate(ZONES):
        m.joint(zone, index, (0, 0, 0))
    return m


def _rail(m, start, end, y, half=0.0135, pitch=0.0135):
    """Riel Picatinny: los dientes son geometría porque recortan la silueta."""
    geo = Geo().loft("z", [(start, cut_rect(-half * 0.74, half * 0.74, y, y + 0.0095, 0.0014)),
                           (end, cut_rect(-half * 0.74, half * 0.74, y, y + 0.0095, 0.0014))], ALLOY)
    count = int(abs(end - start) / pitch)
    for i in range(count):
        z = start + math.copysign((i + 0.5) * pitch, end - start)
        geo.loft("z", [(z - pitch * 0.29, cut_rect(-half, half, y + 0.0052, y + 0.0128, 0.0028)),
                       (z + pitch * 0.29, cut_rect(-half, half, y + 0.0052, y + 0.0128, 0.0028))], ALLOY)
    m.piece("rail", "body", geo, texels=0.8)


def _grip(m, pivot, lean, tall, wide=0.0185, deep=0.030):
    """Empuñadura con vientre, dorso y talón; la textura antideslizante va en el horneado."""
    x, back, front = wide, deep * 1.05, -deep * 0.92
    geo = Geo().loft("y", [
        (0.004, cut_rect(-x * 0.86, x * 0.86, front * 0.80, back * 0.86, x * 0.52)),
        (-tall * 0.10, cut_rect(-x * 0.96, x * 0.96, front * 0.98, back * 0.92, x * 0.60)),
        (-tall * 0.34, cut_rect(-x * 1.06, x * 1.06, front * 0.90, back * 1.04, x * 0.66)),
        (-tall * 0.62, cut_rect(-x * 1.02, x * 1.02, front * 0.98, back * 1.08, x * 0.64)),
        (-tall * 0.90, cut_rect(-x * 1.05, x * 1.05, front * 1.02, back * 1.16, x * 0.60)),
        (-tall * 0.965, cut_rect(-x * 1.10, x * 1.10, front * 1.08, back * 1.22, x * 0.60)),
        (-tall, cut_rect(-x * 0.96, x * 0.96, front * 0.96, back * 1.08, x * 0.52)),
    ], POLY, caps=(False, True)).turn(-lean, "x").move(*pivot)
    m.piece("grip", "body", geo, smooth=70, texels=1.2)
    for side in (-1, 1):
        panel = Geo()
        for row in range(9):
            for col in range(4):
                z = front * 0.42 + col * deep * 0.34 + (row % 2) * deep * 0.17
                panel.disc(
                    (side * x * 1.068, -tall * 0.20 - row * tall * 0.074, z), (side, 0, 0), 0.0032, 6, 0.0010, 0.0008,
                    RUBBER)
        m.detail("grip", panel.turn(-lean, "x").move(*pivot))


def _guard(m, points, trigger):
    m.piece("guard", "body", Geo().tube(points, 0.0040, POLY, sides=6), smooth=70)
    x, y, z = trigger
    m.piece("trigger", "body", Geo().loft("y", [
        (y, rect(-0.0040, 0.0040, z - 0.004, z + 0.006)), (y - 0.014, rect(-0.0040, 0.0040, z - 0.001, z + 0.007)),
        (y - 0.026, rect(-0.0036, 0.0036, z - 0.007, z - 0.001)),
    ], STEEL, caps=(False, True)))


def _screws(m, host, spots, normal, radius):
    from breach_kit import bolt
    geo = Geo()
    for spot in spots:
        geo.merge(bolt(spot, normal, radius, SCREW, DARK))
    m.detail(host, geo)


# ------------------------------------------------------------------ AR-04


def carbine(at=(0, 0, 0)):
    m = _model("AR-04", at)

    # Cajón superior en cuatro tramos: la ventana de expulsión es un hueco de verdad.
    shell = cut_rect(-0.031, 0.031, 0.022, 0.087, 0.012)
    m.piece("upper.rear", "body", Geo().loft("z", [
        (0.152, cut_rect(-0.024, 0.024, 0.030, 0.080, 0.009)), (0.143, shell, "edge"), (-0.030, shell),
    ], ALLOY), texels=1.3)
    m.piece("upper.front", "body", Geo().loft("z", [
        (-0.118, shell), (-0.200, shell), (-0.208, cut_rect(-0.027, 0.027, 0.026, 0.084, 0.010), "edge"),
    ], ALLOY), texels=1.3)
    m.piece("upper.spine", "body", Geo()
            .loft("z", [(-0.030, cut_rect(-0.012, 0.031, 0.022, 0.087, (0.001, 0.012, 0.012, 0.001))),
                        (-0.118, cut_rect(-0.012, 0.031, 0.022, 0.087, (0.001, 0.012, 0.012, 0.001)))], ALLOY,
                        caps=(False, False))
            .loft("z", [(-0.030, cut_rect(-0.031, -0.010, 0.072, 0.087, (0.001, 0.001, 0.001, 0.012))),
                        (-0.118, cut_rect(-0.031, -0.010, 0.072, 0.087, (0.001, 0.001, 0.001, 0.012)))], ALLOY,
                        caps=(False, False))
            .loft("z", [(-0.030, cut_rect(-0.031, -0.010, 0.022, 0.042, (0.012, 0.001, 0.001, 0.001))),
                        (-0.118, cut_rect(-0.031, -0.010, 0.022, 0.042, (0.012, 0.001, 0.001, 0.001)))], ALLOY,
                        caps=(False, False)))
    m.piece("deflector", "body", Geo().loft("z", [
        (-0.030, rect(-0.041, -0.029, 0.044, 0.072)), (-0.012, rect(-0.034, -0.029, 0.048, 0.068)),
    ], ALLOY))
    m.piece("bolt", "action", Geo()
            .loft(
                "z",
                [
                    (-0.020, cut_rect(-0.028, -0.011, 0.045, 0.069, 0.004)),
                    (-0.196, cut_rect(-0.028, -0.011, 0.045, 0.069, 0.004))],
                STEEL)
            .loft("z", [(0.158, rect(-0.036, 0.036, 0.066, 0.076)), (0.170, rect(-0.030, 0.030, 0.067, 0.075))], ALLOY))
    m.piece("chamber", "body", Geo().box((-0.0115, 0.057, -0.074), (0.001, 0.030, 0.088), DARK, skip="RBTKF"))

    # Cajón inferior, brocal del cargador y mandos.
    m.piece("lower", "body", Geo().loft("z", [
        (0.124, cut_rect(-0.020, 0.020, -0.002, 0.022, 0.006)),
        (0.112, cut_rect(-0.027, 0.027, -0.012, 0.025, 0.008), "edge"),
        (0.030, cut_rect(-0.028, 0.028, -0.026, 0.025, 0.009)), (-0.074, cut_rect(-0.028, 0.028, -0.026, 0.025, 0.009)),
        (-0.206, cut_rect(-0.029, 0.029, -0.030, 0.025, 0.009)),
    ], ALLOY), texels=1.2)
    m.piece("magwell", "body", Geo().loft("y", [
        (-0.020, cut_rect(-0.029, 0.029, -0.207, -0.074, 0.009)),
        (-0.066, cut_rect(-0.030, 0.030, -0.212, -0.076, 0.009)),
        (-0.078, cut_rect(-0.034, 0.034, -0.217, -0.074, 0.010), "edge"),
        (-0.084, cut_rect(-0.031, 0.031, -0.214, -0.077, 0.009), "edge"),
    ], ALLOY, caps=(False, True)))
    m.piece("controls", "body", Geo()
            .rod((-0.027, 0.004, 0.060), (-0.034, 0.004, 0.060), 0.0085, STEEL, sides=10, caps=(False, True))
            .box((-0.0345, 0.0065, 0.046), (0.004, 0.007, 0.030), STEEL, skip="R")
            .box((-0.0315, 0.004, -0.052), (0.006, 0.022, 0.010), STEEL, skip="R")
            .rod((-0.028, -0.012, -0.066), (-0.0335, -0.012, -0.066), 0.0062, STEEL, sides=8, caps=(False, True)))

    # Guardamanos octogonal con ranuras; el cañón asoma por delante.
    barrel_y = 0.050
    skin = cut_rect(-0.0335, 0.0335, 0.015, 0.086, 0.018)
    m.piece("handguard", "body", Geo().loft("z", [
        (-0.206, cut_rect(-0.029, 0.029, 0.020, 0.084, 0.015)), (-0.212, skin, "edge"), (-0.494, skin),
        (-0.505, cut_rect(-0.0295, 0.0295, 0.019, 0.082, 0.015), "edge"),
    ], ALLOY), texels=1.25)
    m.piece(
        "barrel", "body",
        Geo().rod((0, barrel_y, -0.500), (0, barrel_y, -0.590), 0.0135, BLUED, sides=14, caps=(False, False)))
    # Linterna táctica al costado: rompe la línea del guardamanos.
    m.piece("light", "body", Geo()
            .lathe(
                (-0.0490, 0.0500, -0.4000), "z",
                [
                    (0.0090, 0.0), (0.0115, -0.003, "edge"), (0.0115, -0.052), (0.0140, -0.060), (0.0150, -0.086),
                    (0.0135, -0.090, "edge")],
                BLUED, sides=14, edge=BLUED)
            .box((-0.0370, 0.0500, -0.4260), (0.0090, 0.0190, 0.0300), ALLOY, skip="LR"))
    m.detail("light", Geo().disc((-0.0490, 0.0500, -0.4902), (0, 0, -1), 0.0112, 16, 0.0002, 0.0004, INK))
    m.piece("gasblock", "body", Geo().loft("z", [
        (-0.505, cut_rect(-0.017, 0.017, 0.030, 0.078, 0.007)), (-0.540, cut_rect(-0.016, 0.016, 0.032, 0.074, 0.007)),
        (-0.546, cut_rect(-0.013, 0.013, 0.036, 0.068, 0.005), "edge"),
    ], BLUED, caps=(False, True)))
    r = 0.0205
    m.piece("brake", "heat", Geo().lathe((0, barrel_y, -0.580), "z", [
        (0.0100, 0.0), (0.0165, 0.0), (r, -0.005), (r, -0.018), (0.0158, -0.021), (0.0158, -0.028), (r, -0.031),
        (r, -0.041),
        (0.0158, -0.044), (0.0158, -0.051), (r, -0.054), (r, -0.065), (0.0180, -0.070), (0.0100, -0.070),
        (0.0100, -0.004),
    ], BLUED, sides=14, caps=(False, False)))

    _rail(m, 0.144, -0.494, 0.0855)
    for name, z in (("front", -0.462), ("rear", 0.112)):
        m.piece(f"sight.{name}", "body", Geo().loft("z", [
            (z + 0.020, cut_rect(-0.0150, 0.0150, 0.0975, 0.1090, 0.0030)),
            (z - 0.020, cut_rect(-0.0150, 0.0150, 0.0975, 0.1090, 0.0030)),
        ], BLUED).box((0, 0.1125, z + 0.004), (0.0120, 0.0080, 0.0260), BLUED, skip="B"))

    # Mira holográfica: base, cuerpo y capucha con la ventana abierta. Vidrio y punto los pone el juego.
    m.piece("optic.base", "body", Geo().loft("y", [
        (0.0965, cut_rect(-0.0200, 0.0200, -0.166, -0.060, 0.004)),
        (0.1120, cut_rect(-0.0270, 0.0270, -0.170, -0.056, 0.006)),
        (0.1230, cut_rect(-0.0290, 0.0290, -0.170, -0.054, 0.007)),
        (0.1280, cut_rect(-0.0260, 0.0260, -0.166, -0.058, 0.006), "edge"),
    ], POLY), texels=1.4)
    wall = [(-0.0345, 0.1230), (-0.0275, 0.1230), (-0.0275, 0.1800), (-0.0300, 0.1890), (-0.0345, 0.1810)]
    for name, ring in (("left", wall), ("right", [(-x, y) for x, y in reversed(wall)])):
        m.piece(f"optic.{name}", "body", Geo().block("z", -0.168, -0.112, ring, POLY, POLY, bevel=0.003), texels=1.4)
    m.piece("optic.top", "body", Geo().loft("z", [
        (-0.1130, cut_rect(-0.0290, 0.0290, 0.1800, 0.1880, 0.0024)),
        (-0.1160, cut_rect(-0.0310, 0.0310, 0.1790, 0.1915, 0.0030), "edge"),
        (-0.1660, cut_rect(-0.0310, 0.0310, 0.1790, 0.1935, 0.0030)),
        (-0.1700, cut_rect(-0.0285, 0.0285, 0.1805, 0.1905, 0.0024), "edge"),
    ], POLY), texels=1.4)
    m.piece("optic.knobs", "body", Geo()
            .rod(
                (-0.0285, 0.1135, -0.084), (-0.0390, 0.1135, -0.084), 0.0095, BLUED, sides=12, caps=(False, True),
                edge=BLUED, bevel=0.0016)
            .rod((-0.0285, 0.1135, -0.112), (-0.0360, 0.1135, -0.112), 0.0060, BLUED, sides=10, caps=(False, True)))

    # Culata: tubo, viga, puntal y cantonera de goma.
    m.piece(
        "tube", "body", Geo().rod((0, 0.048, 0.146), (0, 0.048, 0.290), 0.0165, BLUED, sides=14, caps=(False, False)))
    beam = [(0.196, 0.026), (0.196, 0.070), (0.330, 0.068), (0.330, 0.010), (0.300, 0.020)]
    strut = [(0.218, 0.022), (0.262, 0.022), (0.332, -0.050), (0.332, -0.090), (0.300, -0.088)]
    for name, ring, half in (("beam", beam, 0.0215), ("strut", strut, 0.0145)):
        m.piece(f"stock.{name}", "body", Geo().block("x", -half, half, ring, POLY, POLY, bevel=0.004))
    m.piece("stock.butt", "body", Geo().loft("z", [
        (0.322, cut_rect(-0.0180, 0.0180, -0.090, 0.070, 0.007)),
        (0.340, cut_rect(-0.0220, 0.0220, -0.096, 0.074, 0.009)),
        (0.348, cut_rect(-0.0220, 0.0220, -0.096, 0.074, 0.009)),
    ], POLY))
    pad = Geo().loft("z", [
        (0.346, cut_rect(-0.0235, 0.0235, -0.100, 0.077, 0.010)),
        (0.362, cut_rect(-0.0235, 0.0235, -0.099, 0.076, 0.010)),
        (0.368, cut_rect(-0.0190, 0.0190, -0.093, 0.070, 0.008), "edge"),
    ], RUBBER)
    m.piece("stock.pad", "body", pad)
    ring = [
        (
            -0.024 + 0.010 * math.cos(a), 0.020 + 0.012 * math.sin(a),
            0.196) for a in (i * math.pi / 5 for i in range(11))]
    m.piece("sling", "body", Geo().tube(ring, 0.0024, STEEL, sides=5, caps=(False, False)))

    _grip(m, (0, -0.014, 0.058), 17, 0.150)
    _guard(
        m, [(0, -0.026, -0.074), (0, -0.054, -0.068), (0, -0.060, -0.040), (0, -0.058, -0.004), (0, -0.046, 0.030)],
        (0, -0.024, -0.018))
    m.piece("foregrip", "body", Geo().loft("y", [
        (0.018, cut_rect(-0.0170, 0.0170, -0.420, -0.318, 0.007)),
        (0.004, cut_rect(-0.0170, 0.0170, -0.416, -0.322, 0.008)),
        (-0.030, cut_rect(-0.0165, 0.0165, -0.392, -0.336, 0.010)),
        (-0.062, cut_rect(-0.0165, 0.0165, -0.374, -0.332, 0.011)),
        (-0.070, cut_rect(-0.0140, 0.0140, -0.370, -0.336, 0.009), "edge"),
    ], POLY, caps=(False, True)), smooth=70)

    # Cargador curvo, con base; baja en la recarga.
    def bend(y):
        return -0.30 * (y + 0.03) ** 2 * 6.0 + (y + 0.03) * 0.16

    m.piece("mag", "mag", Geo().loft("y", [
        (y, cut_rect(-0.0175 * k, 0.0175 * k, -0.200 + bend(y), -0.088 + bend(y), 0.006))
        for y, k in ((-0.040, 0.98), (-0.090, 1.0), (-0.130, 1.0), (-0.170, 1.0), (-0.202, 1.0))
    ], POLY, caps=(True, False)), smooth=70, texels=1.1)
    m.piece("mag.base", "mag", Geo().loft("y", [
        (-0.198, cut_rect(-0.0205, 0.0205, -0.206 + bend(-0.2), -0.082 + bend(-0.2), 0.007)),
        (-0.214, cut_rect(-0.0215, 0.0215, -0.210 + bend(-0.21), -0.080 + bend(-0.21), 0.007)),
        (-0.221, cut_rect(-0.0180, 0.0180, -0.204 + bend(-0.21), -0.086 + bend(-0.21), 0.006), "edge"),
    ], RUBBER))

    # ---- horneado: ranuras, tornillos, juntas y marcas
    # Ranuras de tres caras del octógono: costado y los dos cortes de arriba y abajo.
    for side in (-1, 1):
        for low, high in (
            ((0.0336, 0.0425), (0.0336, 0.0585)), ((0.0290, 0.0726), (0.0208, 0.0808)),
            ((0.0208, 0.0202), (0.0290, 0.0284))):
            for i in range(6):
                z = -0.236 - i * 0.043
                corners = [
                    (side * low[0], low[1], z - 0.031), (side * low[0], low[1], z), (side * high[0], high[1], z),
                    (side * high[0], high[1], z - 0.031)]
                quad = Patch(corners if side < 0 else [corners[k] for k in (1, 0, 3, 2)])
                m.detail(
                    "handguard",
                    quad.paint([(0.06, 0.0), (0.94, 0.0), (1.0, 0.5), (0.94, 1.0), (0.06, 1.0), (0.0, 0.5)], DARK))
                m.detail(
                    "handguard",
                    quad.seam(
                        [(0.04, 0), (0.96, 0), (1, 0.5), (0.96, 1), (0.04, 1), (0, 0.5), (0.04, 0)], 0.0028, BLUED))
    _screws(
        m, "lower", [(-0.0282, 0.014, 0.092), (-0.0290, 0.014, -0.184), (-0.0286, -0.008, 0.014)], (-1, 0, 0), 0.0052)
    _screws(m, "upper.rear", [(-0.0311, 0.036, 0.120)], (-1, 0, 0), 0.0040)
    _screws(
        m, "handguard",
        [(-0.0336, 0.030, -0.222), (-0.0336, 0.070, -0.222), (-0.0336, 0.030, -0.482), (-0.0336, 0.070, -0.482)],
        (-1, 0, 0), 0.0036)
    _screws(
        m, "optic.left", [(-0.0346, 0.132, -0.122), (-0.0346, 0.132, -0.158), (-0.0346, 0.172, -0.158)], (-1, 0, 0),
        0.0030)
    left = Patch([(-0.0311, 0.034, -0.030), (-0.0311, 0.034, 0.143), (-0.0311, 0.075, 0.143), (-0.0311, 0.075, -0.030)])
    m.detail("upper.rear", left.seam([(0.0, 0.10), (1.0, 0.10)], 0.0022, DARK))
    m.detail("upper.rear", left.seam([(0.62, 0.10), (0.70, 0.62), (1.0, 0.62)], 0.0020, DARK))
    m.label("upper.rear", "AR-04", (-0.0312, 0.0600, 0.052), (0, 0, 1), (0, 1, 0), 0.0135, INK)
    m.label("upper.rear", "CAL 5.8  S/N 2407", (-0.0312, 0.0465, 0.058), (0, 0, 1), (0, 1, 0), 0.0045, INK)
    m.label("lower", "SAFE", (-0.0282, 0.0165, 0.0790), (0, 0, 1), (0, 1, 0), 0.0038, INK)
    m.label("lower", "AUTO", (-0.0282, -0.0080, 0.0560), (0, 0, 1), (0, 1, 0), 0.0038, AMBER)
    m.label("magwell", "ARGOS", (-0.0302, -0.0480, -0.142), (0, 0, 1), (0, 1, 0), 0.0100, INK)
    strip = Patch(
        [(-0.0311, 0.0765, -0.030), (-0.0311, 0.0765, 0.140), (-0.0311, 0.0785, 0.140), (-0.0311, 0.0785, -0.030)])
    m.detail("upper.rear", strip.paint([(0.02, 0), (0.98, 0), (0.98, 1), (0.02, 1)], TEAL))
    for i in range(5):
        y = -0.092 - i * 0.021
        z = -0.144 + bend(y)
        m.detail("mag", Geo().plate([(-0.0176, y - 0.0065, z - 0.040), (-0.0176, y - 0.0065, z + 0.040),
                                     (-0.0176, y + 0.0045, z + 0.040), (-0.0176, y + 0.0045, z - 0.040)], 0.0012,
                                     0.0022, POLY, base=0.0002))
        m.detail(
            "mag",
            Geo().disc((-0.0180, y - 0.001, z + 0.030), (-1, 0, 0), 0.0030, 10, 0.0001, 0.0001, BRASS, base=0.0012))
    return m


# ------------------------------------------------------------------ PB-01


def sidearm(at=(0, 0, 0)):
    m = _model("PB-01", at)
    y = 0.059

    m.piece("frame", "body", Geo().loft("z", [
        (0.128, cut_rect(-0.0200, 0.0200, 0.010, 0.032, 0.005)),
        (0.112, cut_rect(-0.0265, 0.0265, -0.008, 0.036, 0.008), "edge"),
        (0.020, cut_rect(-0.0270, 0.0270, -0.016, 0.036, 0.009)),
        (-0.150, cut_rect(-0.0270, 0.0270, -0.014, 0.036, 0.009)),
        (-0.226, cut_rect(-0.0255, 0.0255, 0.002, 0.036, 0.008)),
        (-0.234, cut_rect(-0.0220, 0.0220, 0.007, 0.033, 0.006), "edge"),
    ], POLY), texels=1.3)
    m.piece("dustrail", "body", Geo().loft("z", [
        (-0.118, cut_rect(-0.0150, 0.0150, -0.024, -0.010, 0.004)),
        (-0.206, cut_rect(-0.0150, 0.0150, -0.018, 0.002, 0.004)),
    ], POLY))

    # Corredera: facetas, estrías y ventana; todo el bloque retrocede.
    slide = cut_rect(-0.0290, 0.0290, 0.038, 0.098, (0.004, 0.004, 0.014, 0.014))
    m.piece("slide", "action", Geo().loft("z", [
        (0.146, cut_rect(-0.0235, 0.0235, 0.043, 0.090, (0.003, 0.003, 0.012, 0.012))), (0.136, slide, "edge"),
        (-0.206, slide), (-0.222, cut_rect(-0.0225, 0.0225, 0.040, 0.090, (0.003, 0.003, 0.011, 0.011)), "edge"),
    ], BLUED), texels=1.4)
    m.piece("slide.rib", "action", Geo().loft("z", [
        (0.124, cut_rect(-0.0120, 0.0120, 0.096, 0.1030, 0.002)),
        (-0.196, cut_rect(-0.0120, 0.0120, 0.096, 0.1030, 0.002)),
    ], BLUED))
    m.piece("sights", "action", Geo()
            .box(
                (-0.0135, 0.1130, 0.108), (0.0110, 0.0220, 0.0170), BLUED,
                skip="B").box((0.0135, 0.1130, 0.108), (0.0110, 0.0220, 0.0170), BLUED, skip="B")
            .box((0, 0.1055, 0.108), (0.0380, 0.0070, 0.0170), BLUED, skip="B")
            .loft(
                "z",
                [
                    (-0.178, rect(-0.0036, 0.0036, 0.101, 0.1060)), (-0.190, rect(-0.0036, 0.0036, 0.101, 0.1240)),
                    (-0.198, rect(-0.0036, 0.0036, 0.101, 0.1230))],
                BLUED))
    m.piece("chamber", "action", Geo().loft("z", [
        (-0.092, cut_rect(-0.0296, 0.0100, 0.066, 0.0990, (0.002, 0.002, 0.002, 0.012))),
        (-0.150, cut_rect(-0.0296, 0.0100, 0.066, 0.0990, (0.002, 0.002, 0.002, 0.012))),
    ], STEEL))

    # Compensador ventilado hasta la boca.
    m.piece("shroud", "body", Geo().loft("z", [
        (-0.226, cut_rect(-0.0210, 0.0210, 0.036, 0.086, 0.009)),
        (-0.234, cut_rect(-0.0245, 0.0245, 0.032, 0.090, 0.011), "edge"),
        (-0.314, cut_rect(-0.0245, 0.0245, 0.032, 0.090, 0.011)),
        (-0.322, cut_rect(-0.0210, 0.0210, 0.036, 0.084, 0.009), "edge"),
    ], ALLOY), texels=1.2)
    m.piece("crown", "heat", Geo().lathe((0, y, -0.316), "z", [
        (0.0105, 0.0), (0.0175, 0.0), (0.0195, -0.004), (0.0195, -0.016), (0.0165, -0.019), (0.0165, -0.025),
        (0.0195, -0.028),
        (0.0195, -0.035), (0.0175, -0.039), (0.0105, -0.039), (0.0105, -0.004),
    ], BLUED, sides=14, caps=(False, False)))

    _grip(m, (0, -0.004, 0.052), 16, 0.158, wide=0.0225, deep=0.036)
    _guard(
        m, [(0, -0.014, -0.108), (0, -0.046, -0.100), (0, -0.058, -0.066), (0, -0.056, -0.022), (0, -0.040, 0.010)],
        (0, -0.014, -0.044))
    m.piece("tang", "body", Geo().loft("z", [
        (0.092, cut_rect(-0.0180, 0.0180, 0.000, 0.034, 0.006)),
        (0.142, cut_rect(-0.0130, 0.0130, 0.012, 0.030, 0.005)),
    ], POLY))
    m.piece("levers", "body", Geo()
            .box((-0.0295, 0.0220, 0.050), (0.0050, 0.0080, 0.0460), BLUED, skip="R").box(
                (-0.0290, 0.0180, -0.030), (0.0040, 0.0070, 0.0380), BLUED, skip="R")
            .rod((-0.0260, 0.0040, 0.014), (-0.0315, 0.0040, 0.014), 0.0065, BLUED, sides=10, caps=(False, True)))
    m.piece("mag.base", "mag", Geo().loft("y", [
        (-0.150, cut_rect(-0.0200, 0.0200, -0.030, 0.040, 0.010)),
        (-0.164, cut_rect(-0.0260, 0.0260, -0.042, 0.050, 0.012)),
        (-0.176, cut_rect(-0.0260, 0.0260, -0.044, 0.052, 0.012)),
        (-0.183, cut_rect(-0.0215, 0.0215, -0.038, 0.046, 0.010), "edge"),
    ], RUBBER).turn(-16, "x").move(0, -0.004, 0.052))
    m.piece("mag", "mag", Geo().block("y", -0.020, -0.152, cut_rect(-0.0150, 0.0150, -0.024, 0.030, 0.006), STEEL)
            .turn(-16, "x").move(0, -0.004, 0.052))

    # ---- horneado
    from breach_kit import groove
    for side in (-1, 1):
        for start in (0.070, -0.168):
            for i in range(7 if start > 0 else 5):
                z = start + i * 0.0085
                m.detail(
                    "slide",
                    groove(
                        [(side * 0.0291, 0.044, z), (side * 0.0291, 0.082, z + 0.007)], (side, 0, 0), 0.0050, BLUED,
                        depth=0.0018))
        for i in range(4):
            z = -0.246 - i * 0.018
            corners = [
                (side * 0.0246, 0.052, z - 0.011), (side * 0.0246, 0.052, z), (side * 0.0246, 0.072, z),
                (side * 0.0246, 0.072, z - 0.011)]
            quad = Patch(corners if side < 0 else [corners[k] for k in (1, 0, 3, 2)])
            m.detail("shroud", quad.paint([(0.1, 0.0), (0.9, 0.0), (0.9, 1.0), (0.1, 1.0)], DARK))
            m.detail("shroud", quad.seam([(0, 0), (1, 0), (1, 1), (0, 1), (0, 0)], 0.0026, BLUED))
    # Placa trasera: es lo que se mira al apuntar.
    back = Patch(
        [(-0.0200, 0.0460, 0.1462), (0.0200, 0.0460, 0.1462), (0.0200, 0.0860, 0.1462), (-0.0200, 0.0860, 0.1462)])
    m.detail(
        "slide",
        back.seam(
            [(0.12, 0.10), (0.88, 0.10), (0.88, 0.62), (0.70, 0.90), (0.30, 0.90), (0.12, 0.62), (0.12, 0.10)], 0.0022,
            DARK))
    m.detail("slide", back.bolts([(0.5, 0.34)], 0.0060, SCREW, DARK))
    m.detail("slide", back.vent(0.5, 0.70, 0.0170, 0.0110, 3, DARK, STEEL))
    m.label("slide", "PB-01", (-0.0291, 0.0580, 0.020), (0, 0, 1), (0, 1, 0), 0.0150, INK)
    m.label("slide", "ARGOS SIDEARM  017", (-0.0291, 0.0460, 0.020), (0, 0, 1), (0, 1, 0), 0.0044, INK)
    _screws(
        m, "frame", [(-0.0271, 0.0240, 0.096), (-0.0271, 0.0240, -0.086), (-0.0271, 0.0050, -0.132)], (-1, 0, 0),
        0.0046)
    lane = Patch(
        [(-0.0271, 0.0290, -0.140), (-0.0271, 0.0290, -0.060), (-0.0271, 0.0315, -0.060), (-0.0271, 0.0315, -0.140)])
    m.detail("frame", lane.paint([(0, 0), (1, 0), (1, 1), (0, 1)], TEAL))
    return m


# ------------------------------------------------------------------ SG-08


def shotgun(at=(0, 0, 0)):
    m = _model("SG-08", at)
    y = 0.054

    shell = cut_rect(-0.0330, 0.0330, -0.026, 0.092, 0.014)
    m.piece("receiver", "body", Geo().loft("z", [
        (0.112, cut_rect(-0.0230, 0.0230, 0.000, 0.066, 0.010)),
        (0.086, cut_rect(-0.0310, 0.0310, -0.018, 0.084, 0.013)),
        (0.050, shell), (-0.196, shell), (-0.206, cut_rect(-0.0285, 0.0285, -0.021, 0.088, 0.011), "edge"),
    ], ALLOY), texels=1.4)
    m.piece("receiver.rail", "body", Geo().loft("z", [
        (0.040, cut_rect(-0.0120, 0.0120, 0.090, 0.0990, 0.002)),
        (-0.196, cut_rect(-0.0120, 0.0120, 0.090, 0.0990, 0.002)),
    ], BLUED))
    m.piece("port", "body", Geo().loft("z", [
        (-0.036, rect(-0.0338, -0.0300, 0.040, 0.0740)), (-0.120, rect(-0.0338, -0.0300, 0.040, 0.0740)),
    ], DARK))
    m.piece("bolt", "action", Geo()
            .loft(
                "z",
                [
                    (-0.040, cut_rect(-0.0350, -0.0290, 0.044, 0.0700, 0.004)),
                    (-0.116, cut_rect(-0.0350, -0.0290, 0.044, 0.0700, 0.004))],
                STEEL)
            .rod((-0.0340, 0.057, -0.070), (-0.0560, 0.057, -0.066), 0.0060, BLUED, r1=0.0076, sides=10))

    m.piece(
        "barrel", "body", Geo().rod((0, y, -0.200), (0, y, -0.512), 0.0190, BLUED, sides=16, caps=(False, False)),
        texels=1.1)
    m.piece(
        "tube", "body",
        Geo().rod((0, y - 0.052, -0.200), (0, y - 0.052, -0.500), 0.0165, BLUED, sides=14, caps=(False, False)))
    m.piece(
        "tube.cap", "body",
        Geo().rod((0, y - 0.052, -0.496), (0, y - 0.052, -0.528), 0.0200, ALLOY, sides=14, edge=ALLOY, bevel=0.004))
    m.piece("clamp", "body", Geo().loft("z", [
        (-0.470, cut_rect(-0.0240, 0.0240, -0.022, 0.078, 0.012)),
        (-0.488, cut_rect(-0.0240, 0.0240, -0.022, 0.078, 0.012)),
    ], ALLOY, ALLOY))
    m.piece("choke", "heat", Geo().lathe((0, y, -0.504), "z", [
        (0.0135, 0.0), (0.0210, 0.0), (0.0245, -0.005), (0.0245, -0.018), (0.0205, -0.021), (0.0205, -0.028),
        (0.0245, -0.031),
        (0.0245, -0.046), (0.0215, -0.058), (0.0135, -0.058), (0.0135, -0.004),
    ], BLUED, sides=16, caps=(False, False)))
    m.piece(
        "bead", "body",
        Geo().box(
            (0, 0.0810, -0.484), (0.0070, 0.0180, 0.0200), BLUED,
            skip="B").disc((0, 0.0880, -0.474), (0, 0, 1), 0.0028, 8, 0.002, 0.001, AMBER))
    m.piece("ghost", "body", Geo().box((0, 0.1015, 0.024), (0.0300, 0.0070, 0.0240), BLUED, skip="B")
            .box(
                (-0.0120, 0.1130, 0.024), (0.0050, 0.0180, 0.0100), BLUED,
                skip="B").box((0.0120, 0.1130, 0.024), (0.0050, 0.0180, 0.0100), BLUED, skip="B")
            .box((0, 0.1240, 0.024), (0.0290, 0.0050, 0.0100), BLUED))

    # Guardamanos de bombeo: va con el cerrojo, así se mueve al disparar.
    ribs = [(-0.420, 0.84, "")]
    for i in range(7):
        z = -0.412 + i * 0.024
        ribs += [(z, 1.0, ""), (z + 0.013, 1.0, ""), (z + 0.016, 0.93, ""), (z + 0.021, 0.93, "")]
    ribs = [r for r in ribs if r[0] < -0.246] + [(-0.240, 0.84, "")]
    pump = cut_rect(-0.0330, 0.0330, -0.046, 0.030, 0.016)
    m.piece(
        "pump", "action",
        Geo().loft("z", [(z, [(u * k, -0.008 + (v + 0.008) * k) for u, v in pump]) for z, k, _ in ribs], POLY),
        smooth=40, texels=1.2)

    # Culata continua con empuñadura y cantonera.
    m.piece("stock", "body", Geo().loft("z", [
        (0.064, cut_rect(-0.0240, 0.0240, -0.020, 0.060, 0.012)),
        (0.110, cut_rect(-0.0215, 0.0215, -0.012, 0.054, 0.012)),
        (0.160, cut_rect(-0.0210, 0.0210, -0.046, 0.044, 0.012)),
        (0.236, cut_rect(-0.0225, 0.0225, -0.114, 0.032, 0.012)),
        (0.250, cut_rect(-0.0225, 0.0225, -0.120, 0.030, 0.012)),
    ], POLY), smooth=60, texels=1.1)
    m.piece("pad", "body", Geo().loft("z", [
        (0.248, cut_rect(-0.0245, 0.0245, -0.126, 0.034, 0.013)),
        (0.270, cut_rect(-0.0245, 0.0245, -0.126, 0.032, 0.013)),
        (0.277, cut_rect(-0.0200, 0.0200, -0.119, 0.026, 0.011), "edge"),
    ], RUBBER))
    _grip(m, (0, -0.014, 0.062), 26, 0.118, wide=0.0215, deep=0.031)
    _guard(
        m, [(0, -0.026, -0.066), (0, -0.054, -0.058), (0, -0.060, -0.030), (0, -0.056, 0.006), (0, -0.044, 0.034)],
        (0, -0.024, -0.010))
    m.piece("lifter", "mag", Geo().loft("z", [
        (-0.060, cut_rect(-0.0150, 0.0150, -0.032, -0.024, 0.002)),
        (-0.168, cut_rect(-0.0150, 0.0150, -0.032, -0.024, 0.002)),
    ], STEEL))
    m.piece("saddle", "body", Geo().box((0.0350, 0.036, -0.040), (0.0060, 0.0560, 0.1500), RUBBER, skip="L"))
    shells = Geo()
    for i in range(5):
        z = -0.100 + i * 0.030
        shells.rod((0.0470, 0.002, z), (0.0470, 0.056, z), 0.0100, AMBER, sides=10, caps=(True, True))
        shells.rod((0.0470, 0.054, z), (0.0470, 0.070, z), 0.0106, BRASS, sides=10, caps=(False, True))
    m.piece("shells", "body", shells)

    # ---- horneado
    m.label("receiver", "SG-08", (-0.0331, 0.0180, -0.010), (0, 0, 1), (0, 1, 0), 0.0200, INK)
    m.label("receiver", "ARGOS 12GA  LOT 238", (-0.0331, 0.0010, -0.010), (0, 0, 1), (0, 1, 0), 0.0052, INK)
    _screws(
        m, "receiver",
        [(-0.0331, 0.0060, 0.036), (-0.0331, 0.0060, -0.178), (-0.0331, 0.0720, -0.180), (-0.0331, 0.0720, 0.034)],
        (-1, 0, 0), 0.0054)
    face = Patch(
        [(-0.0331, -0.012, -0.196), (-0.0331, -0.012, 0.050), (-0.0331, 0.078, 0.050), (-0.0331, 0.078, -0.196)])
    m.detail(
        "receiver",
        face.seam([(0.0, 0.92), (0.30, 0.92), (0.34, 0.99), (0.70, 0.99), (0.74, 0.92), (1.0, 0.92)], 0.0022, DARK))
    m.detail("receiver", face.paint([(0.06, 0.20), (0.30, 0.20), (0.30, 0.225), (0.06, 0.225)], TEAL))
    for i in range(3):
        z = 0.146 + i * 0.016
        m.detail(
            "stock",
            Geo().plate(
                [
                    (-0.0213, -0.020, z), (-0.0213, -0.020, z + 0.008), (-0.0213, 0.012, z + 0.004),
                    (-0.0213, 0.012, z - 0.004)],
                0.0006, 0.0004, AMBER, base=0.0004))
    return m


BUILDERS = {"PB-01": sidearm, "AR-04": carbine, "SG-08": shotgun}


def build(spread=0.55):
    materials()
    return {name: BUILDERS[name]((0, 1.0 + (1 - i) * spread, 0)) for i, name in enumerate(NAMES)}
