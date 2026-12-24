"""Los tres robots de ARGOS: Explorador, Centinela e Interceptor.

Once partes rígidas por robot, cada una en el espacio de su articulación. Los pivotes, el orden
de las partes y la boca del rifle son los de `src/render/robot-rig.ts`; un test los compara.
"""

import math

from bake import surface
from breach_kit import Geo, Model, Patch, cut_rect, material, ngon, rect

PARTS = ("pelvis", "torso", "head", "upperArmL", "foreArmL", "upperArmR", "foreArmR",
         "thighL", "shinL", "thighR", "shinR")
PARENT = {"torso": "pelvis", "head": "torso", "upperArmL": "torso", "foreArmL": "upperArmL",
          "upperArmR": "torso", "foreArmR": "upperArmR", "thighL": "pelvis", "shinL": "thighL",
          "thighR": "pelvis", "shinR": "thighR"}

RIGS = {
    "scout": dict(hipY=0.88, hipX=0.11, thigh=0.42, shin=0.42, torso=0.46, shoulderX=0.25, upper=0.30, fore=0.30),
    "sentinel": dict(hipY=0.96, hipX=0.15, thigh=0.46, shin=0.46, torso=0.56, shoulderX=0.36, upper=0.34, fore=0.32),
    "interceptor": dict(hipY=0.92, hipX=0.11, thigh=0.45, shin=0.45, torso=0.50, shoulderX=0.24, upper=0.34, fore=0.36),
}
KINDS = tuple(RIGS)

ARMOR, ARMOR_EDGE = "robot.armor", "robot.armor.edge"
PLATE, PLATE_EDGE = "robot.plate", "robot.plate.edge"
JOINT, STEEL, GLASS = "robot.joint", "robot.steel", "robot.glass"
ACCENT, ACCENT_EDGE, EYE = "robot.accent", "robot.accent.edge", "robot.eye"
BOLT, SEAM, STENCIL = "robot.bolt", "robot.seam", "robot.stencil"


def materials():
    """Tres valores bien separados: la silueta se lee por placas claras sobre juntas negras."""
    material(ARMOR, 0x4F575C, 0.55, 0.30)
    material(ARMOR_EDGE, 0x8A959B, 0.40, 0.55)
    material(PLATE, 0x969A97, 0.52, 0.12)
    material(PLATE_EDGE, 0xC6CAC8, 0.40, 0.35)
    material(JOINT, 0x141A20, 0.82, 0.10, texels=0.5)
    material(STEEL, 0x8FA2AE, 0.34, 0.80, texels=0.7)
    material(GLASS, 0x05080B, 0.14, 0.10, texels=0.35)
    material(ACCENT, 0x9C2B2C, 0.50, 0.15)
    material(ACCENT_EDGE, 0xD4615B, 0.42, 0.30)
    material(EYE, 0xFF3B4A, 0.40, 0.0, glow=4.0, texels=0.25)
    material(BOLT, 0x6F7C85, 0.35, 0.90)
    material(SEAM, 0x0B0E11, 0.90, 0.0)
    material(STENCIL, 0xDDE3E2, 0.60, 0.0)


def finishes():
    """Material de horneado para cada material del modelo."""
    armor = surface("bake.robot.armor", 0x4A5358, 0.42, wear=0.60, dirt=0.85, bare=0xA3ABAE)
    plate = surface("bake.robot.plate", 0xA2A5A0, 0.46, wear=0.55, dirt=0.95, bare=0x5E666A, soil=0x2A241C)
    accent = surface("bake.robot.accent", 0x8A2420, 0.50, wear=0.72, dirt=0.70, bare=0xA2A5A0)
    joint = surface("bake.robot.joint", 0x191C1F, 0.66, wear=0.0, dirt=0.60, grain="rubber", soil=0x3A332B)
    steel = surface("bake.robot.steel", 0x8E9599, 0.30, metal=0.96, wear=0.0, dirt=0.95, grain="steel")
    return {
        ARMOR: armor, ARMOR_EDGE: armor, PLATE: plate, PLATE_EDGE: plate, ACCENT: accent, ACCENT_EDGE: accent,
        JOINT: joint, STEEL: steel, BOLT: steel,
        GLASS: surface("bake.robot.glass", 0x07090C, 0.10, wear=0.0, dirt=0.25, grain="none"),
        EYE: surface("bake.robot.eye", 0xFF3B4A, 0.30, wear=0.0, dirt=0.0, grain="none"),
        SEAM: surface("bake.robot.seam", 0x0B0E11, 0.90, wear=0.0, dirt=0.0, grain="none"),
        STENCIL: surface("bake.robot.stencil", 0xC9CDC8, 0.55, wear=0.72, dirt=0.70, bare=0x4A5358),
    }


def skeleton(kind, at):
    rig = RIGS[kind]
    m = Model(kind, at)
    pivots = {
        "pelvis": (0, rig["hipY"], 0), "torso": (0, 0.08, 0), "head": (0, rig["torso"] + 0.02, 0.01),
        "upperArmL": (-rig["shoulderX"], rig["torso"] - 0.08, 0), "foreArmL": (0, -rig["upper"], 0),
        "upperArmR": (rig["shoulderX"], rig["torso"] - 0.08, 0), "foreArmR": (0, -rig["upper"], 0),
        "thighL": (-rig["hipX"], -0.02, 0), "shinL": (0, -rig["thigh"], 0),
        "thighR": (rig["hipX"], -0.02, 0), "shinR": (0, -rig["thigh"], 0),
    }
    for index, part in enumerate(PARTS):
        m.joint(part, index, pivots[part], PARENT.get(part))
    return m


def both(m, name, joint, geo, **options):
    """Pieza derecha y su espejo izquierdo, en la articulación de cada lado."""
    m.piece(f"{name}.R", f"{joint}R", geo, **options)
    m.piece(f"{name}.L", f"{joint}L", geo.mirrored(), twin=f"{name}.R", **options)


def pair(m, name, joint, geo, **options):
    """Como `both`, para piezas simétricas que cuelgan de una sola articulación."""
    m.piece(f"{name}.R", joint, geo, **options)
    m.piece(f"{name}.L", joint, geo.mirrored(), twin=f"{name}.R", **options)


# ------------------------------------------------------------------ piernas


def legs(m, rig, w, blade=0.0):
    """`w` escala el grosor. `blade` alarga la pantorrilla hacia atrás (Interceptor)."""
    t, s = rig["thigh"], rig["shin"]
    a = 0.062 * w

    both(m, "hip", "thigh", Geo().rod((-a * 0.8, -0.005, 0), (a * 1.15, -0.005, 0), 0.046 * w, STEEL))
    both(m, "thigh.core", "thigh", Geo()
         .rod((0, -0.03, -0.004), (0, -t + 0.02, -0.004), 0.040 * w, JOINT, r1=0.033 * w, sides=6, caps=(False, False)))
    both(m, "thigh.armor", "thigh", Geo().loft("y", [
        (-0.050, cut_rect(-a * 0.80, a * 0.90, -a * 0.74, a * 0.80, a * 0.30)),
        (-0.066, cut_rect(-a, a * 1.12, -a * 0.94, a * 1.04, a * 0.38), "edge"),
        (-t * 0.46, cut_rect(-a * 1.02, a * 1.18, -a * 0.98, a * 1.20, a * 0.42)),
        (-t * 0.80, cut_rect(-a * 0.76, a * 0.88, -a * 0.74, a * 0.90, a * 0.32)),
        (-t * 0.835, cut_rect(-a * 0.60, a * 0.70, -a * 0.58, a * 0.72, a * 0.26), "edge"),
    ], ARMOR, ARMOR_EDGE, caps=(False, True)))
    both(m, "thigh.plate", "thigh", Geo().plate([
        (-a * 0.52, -t * 0.70, a * 1.00), (a * 0.62, -t * 0.70, a * 1.00),
        (a * 0.74, -t * 0.24, a * 1.11), (-a * 0.60, -t * 0.24, a * 1.11),
    ], 0.014 * w, 0.011 * w, PLATE, PLATE_EDGE, base=-0.002))
    both(m, "thigh.piston", "thigh", Geo()
         .rod((0, -t * 0.20, -a * 1.22), (0, -t * 0.55, -a * 1.18), 0.020 * w, JOINT, sides=6)
         .rod((0, -t * 0.52, -a * 1.18), (0, -t * 0.90, -a * 0.62), 0.011 * w, STEEL, sides=5, caps=(False, False)))

    both(m, "knee", "shin", Geo().rod((-a * 0.98, 0, 0), (a * 0.98, 0, 0), 0.040 * w, STEEL))
    both(m, "knee.cap", "shin", Geo().plate([
        (-a * 0.50, -0.058 * w, a * 0.74), (a * 0.50, -0.058 * w, a * 0.74), (a * 0.72, 0.004, a * 0.80),
        (a * 0.44, 0.052 * w, a * 0.66), (-a * 0.44, 0.052 * w, a * 0.66), (-a * 0.72, 0.004, a * 0.80),
    ], 0.018 * w, 0.013 * w, PLATE, PLATE_EDGE, base=-0.004))
    calf = -a * (1.22 + blade)
    both(m, "shin.armor", "shin", Geo().loft("y", [
        (-0.044, cut_rect(-a * 0.62, a * 0.62, -a * 0.60, a * 0.62, a * 0.24)),
        (-0.060, cut_rect(-a * 0.80, a * 0.80, -a * 0.80, a * 0.80, a * 0.32), "edge"),
        (-s * 0.36, cut_rect(-a * 0.90, a * 0.90, calf, a * 0.90, a * 0.38)),
        (-s * 0.72, cut_rect(-a * 0.62, a * 0.62, -a * 0.74, a * 0.74, a * 0.28)),
        (-s * 0.79, cut_rect(-a * 0.50, a * 0.50, -a * 0.56, a * 0.60, a * 0.22), "edge"),
    ], ARMOR, ARMOR_EDGE))
    both(m, "shin.plate", "shin", Geo().plate([
        (-a * 0.34, -s * 0.70, a * 0.74), (a * 0.34, -s * 0.70, a * 0.74),
        (a * 0.54, -s * 0.24, a * 0.86), (-a * 0.54, -s * 0.24, a * 0.86),
    ], 0.014 * w, 0.010 * w, PLATE, PLATE_EDGE, base=-0.002))

    both(m, "ankle", "shin", Geo().rod((-a * 0.70, -s + 0.066, -0.004), (a * 0.70, -s + 0.066, -0.004),
                                       0.030 * w, JOINT, sides=6))
    foot = 0.86 + 0.14 * w
    both(m, "foot", "shin", Geo().loft("z", [
        (-0.080 * foot, cut_rect(-a * 0.62, a * 0.62, -s, -s + 0.046, 0.010)),
        (-0.020 * foot, cut_rect(-a * 0.84, a * 0.84, -s, -s + 0.074, 0.018)),
        (0.085 * foot, cut_rect(-a * 0.92, a * 0.92, -s, -s + 0.048, 0.014)),
        (0.172 * foot, cut_rect(-a * 0.70, a * 0.70, -s, -s + 0.018, 0.006)),
    ], JOINT, JOINT))
    both(m, "foot.plate", "shin", Geo().plate([
        (-a * 0.56, -s + 0.022, 0.166 * foot), (a * 0.56, -s + 0.022, 0.166 * foot),
        (a * 0.70, -s + 0.054, 0.066 * foot), (-a * 0.70, -s + 0.054, 0.066 * foot),
    ], 0.012, 0.010, PLATE, PLATE_EDGE, base=-0.003))


def limb_details(m, rig, w, arm):
    """Tornillería, juntas y rejillas de las extremidades. Solo en el lado derecho: el izquierdo comparte textura."""
    t, s, f = rig["thigh"], rig["shin"], rig["fore"]
    a, b = 0.062 * w, 0.044 * arm
    r = 0.0046 * w
    thigh = Patch(
        [
            (-a * 0.52, -t * 0.70, a), (a * 0.62, -t * 0.70, a), (a * 0.74, -t * 0.24, a * 1.11),
            (-a * 0.60, -t * 0.24, a * 1.11)],
        0.012 * w)
    m.detail("thigh.plate.R", thigh.bolts([(0.24, 0.10), (0.76, 0.10), (0.24, 0.91), (0.76, 0.91)], r, BOLT, SEAM))
    m.detail("thigh.plate.R", thigh.seam([(0.14, 0.30), (0.86, 0.30)], 0.0042 * w, SEAM))
    m.detail("thigh.plate.R", thigh.paint([(0.20, 0.35), (0.80, 0.35), (0.80, 0.41), (0.20, 0.41)], ACCENT))
    side = Patch(
        [
            (a * 1.02, -t * 0.62, a * 0.44), (a * 1.02, -t * 0.62, -a * 0.44), (a * 1.17, -t * 0.40, -a * 0.5),
            (a * 1.17, -t * 0.40, a * 0.5)])
    m.detail("thigh.armor.R", side.vent(0.5, 0.55, a * 0.66, t * 0.16, 5, SEAM, BOLT))
    shin = Patch(
        [
            (-a * 0.34, -s * 0.70, a * 0.74), (a * 0.34, -s * 0.70, a * 0.74), (a * 0.54, -s * 0.24, a * 0.86),
            (-a * 0.54, -s * 0.24, a * 0.86)],
        0.012 * w)
    m.detail("shin.plate.R", shin.bolts([(0.5, 0.09), (0.26, 0.92), (0.74, 0.92)], r, BOLT, SEAM))
    m.detail("shin.plate.R", shin.seam([(0.5, 0.17), (0.5, 0.74)], 0.0040 * w, SEAM))
    knee = Patch(
        [
            (-a * 0.5, -0.03 * w, a * 0.78), (a * 0.5, -0.03 * w, a * 0.78), (a * 0.5, 0.03 * w, a * 0.74),
            (-a * 0.5, 0.03 * w, a * 0.74)],
        0.0142 * w)
    m.detail("knee.cap.R", knee.bolts([(0.5, 0.5)], r * 1.7, BOLT, SEAM))
    toe = Patch(
        [
            (-a * 0.56, -s + 0.022, 0.166), (a * 0.56, -s + 0.022, 0.166), (a * 0.70, -s + 0.054, 0.066),
            (-a * 0.70, -s + 0.054, 0.066)],
        0.009)
    m.detail("foot.plate.R", toe.vent(0.5, 0.45, a * 0.80, 0.050, 4, SEAM, BOLT))
    guard = Patch(
        [
            (b * 0.86, -f * 0.72, b * 0.40), (b * 0.86, -f * 0.72, -b * 0.40), (b * 1.10, -f * 0.24, -b * 0.52),
            (b * 1.10, -f * 0.24, b * 0.52)],
        0.013 * arm)
    m.detail("fore.plate.R", guard.bolts([(0.5, 0.10), (0.5, 0.90)], r * 0.9, BOLT, SEAM))
    m.detail("fore.plate.R", guard.seam([(0.18, 0.62), (0.82, 0.62)], 0.0036 * arm, SEAM))
    m.detail("fore.plate.R", guard.paint([(0.22, 0.66), (0.78, 0.66), (0.78, 0.74), (0.22, 0.74)], ACCENT))


# ------------------------------------------------------------------ brazos


def upper_arms(m, rig, w):
    u = rig["upper"]
    a = 0.044 * w
    both(m, "shoulder", "upperArm", Geo().rod((-a * 1.05, 0, 0), (a * 1.20, 0, 0), 0.048 * w, STEEL))
    both(m, "arm.core", "upperArm", Geo().rod((0, -0.03, 0), (0, -u + 0.02, 0), 0.028 * w, JOINT,
                                              sides=6, caps=(False, False)))
    both(m, "arm.armor", "upperArm", Geo().loft("y", [
        (-u * 0.24, cut_rect(-a * 0.76, a * 0.82, -a * 0.80, a * 0.80, a * 0.30)),
        (-u * 0.29, cut_rect(-a * 0.94, a * 1.08, -a, a, a * 0.38), "edge"),
        (-u * 0.70, cut_rect(-a * 0.80, a * 0.90, -a * 0.86, a * 0.86, a * 0.34)),
        (-u * 0.76, cut_rect(-a * 0.62, a * 0.70, -a * 0.68, a * 0.68, a * 0.26), "edge"),
    ], ARMOR, ARMOR_EDGE))


def forearm(m, rig, w, side):
    """Antebrazo derecho o izquierdo; `side` es "R" o "L"."""
    f = rig["fore"]
    a = 0.044 * w
    joint = f"foreArm{side}"

    def put(name, geo):
        m.piece(
            f"{name}.{side}", joint, geo if side == "R" else geo.mirrored(), twin=None if side == "R" else f"{name}.R")

    put("elbow", Geo().rod((-a * 1.02, 0, 0), (a * 1.02, 0, 0), 0.036 * w, STEEL))
    put("fore.armor", Geo().loft("y", [
        (-f * 0.11, cut_rect(-a * 0.74, a * 0.76, -a * 0.76, a * 0.76, a * 0.28)),
        (-f * 0.16, cut_rect(-a * 0.96, a * 1.02, -a, a * 1.02, a * 0.36), "edge"),
        (-f * 0.48, cut_rect(-a * 0.98, a * 1.20, -a * 1.08, a * 1.22, a * 0.42)),
        (-f * 0.80, cut_rect(-a * 0.74, a * 0.84, -a * 0.82, a * 0.86, a * 0.30)),
        (-f * 0.85, cut_rect(-a * 0.58, a * 0.66, -a * 0.64, a * 0.68, a * 0.24), "edge"),
    ], ARMOR, ARMOR_EDGE))
    put("fore.plate", Geo().plate([
        (a * 0.86, -f * 0.72, a * 0.40), (a * 0.86, -f * 0.72, -a * 0.40),
        (a * 1.10, -f * 0.24, -a * 0.52), (a * 1.10, -f * 0.24, a * 0.52),
    ], 0.012 * w, 0.009 * w, PLATE, PLATE_EDGE, base=0.001))


def hand(m, rig, w, side):
    f = rig["fore"]
    geo = Geo().rod((0, -f * 0.82, 0), (0, -f * 0.94, 0), 0.024 * w, JOINT, sides=6, caps=(False, False))
    geo.box((0, -f - 0.004, 0.004), (0.050 * w, 0.046, 0.060 * w), STEEL)
    for x, z in ((-0.016, 0.022), (0.016, 0.022), (0.0, -0.022)):
        lean = 0.016 if z > 0 else 0.022
        geo.rod((x * w, -f - 0.020, z * w), (x * w, -f - 0.074, (z + math.copysign(lean, -z)) * w),
                0.012 * w, JOINT, r1=0.007 * w, sides=4, caps=(False, True))
    right = f"hand.R" if side == "L" and any(o.name.endswith(".hand.R") for o in m.collection.objects) else None
    m.piece(f"hand.{side}", f"foreArm{side}", geo if side == "R" else geo.mirrored(), twin=right)


def lapels(m, lower, upper, height, inset):
    """Solapas del pecho en dos planos: siguen el quiebre del casco sin hundirse en él."""
    geo = Geo().plate(lower, height, inset, PLATE, PLATE_EDGE, base=0.001)
    geo.plate(upper, height, inset, PLATE, PLATE_EDGE, base=0.001)
    pair(m, "chest.plate", "torso", geo, texels=1.25)
    for quad in (lower, upper):
        m.detail(
            "chest.plate.R",
            Patch(quad, height + 0.001).bolts(
                [(0.24, 0.14), (0.76, 0.14), (0.24, 0.86), (0.76, 0.86)], 0.0052, BOLT, SEAM))


def spine(m, low, high, rx, rz):
    """Fuelle abdominal: se ve el corte entre pelvis y pecho."""
    steps = 5
    ring = [((high - low) * i / steps + low, 1.0 if i % 2 else 0.82) for i in range(steps + 1)]
    m.piece("spine", "torso", Geo().loft("y", [(y, ngon(6, 1, su=rx * k, sv=rz * k)) for y, k in ring],
                                         JOINT, caps=(False, False)), smooth=30)


# ------------------------------------------------------------------ Explorador


def scout(at=(0, 0, 0)):
    rig = RIGS["scout"]
    m = skeleton("scout", at)
    T = rig["torso"]

    m.piece(
        "pelvis.core", "pelvis", Geo().block("x", -0.098, 0.098, cut_rect(-0.062, 0.066, -0.058, 0.056, 0.026), JOINT))
    m.piece("pelvis.plate", "pelvis", Geo().loft("y", [
        (-0.108, cut_rect(-0.030, 0.030, 0.052, 0.078, 0.008)),
        (-0.030, cut_rect(-0.062, 0.062, 0.050, 0.104, 0.016)),
        (0.048, cut_rect(-0.074, 0.074, 0.046, 0.086, 0.014)),
    ], PLATE, PLATE_EDGE))
    m.piece("pelvis.rear", "pelvis", Geo().plate([
        (0.070, 0.046, -0.060), (-0.070, 0.046, -0.060), (-0.048, -0.074, -0.064), (0.048, -0.074, -0.064),
    ], 0.020, 0.014, ARMOR, ARMOR_EDGE))
    spine(m, -0.03, 0.20, 0.074, 0.062)

    m.piece("chest", "torso", Geo().loft("y", [
        (0.158, cut_rect(-0.080, 0.080, -0.070, 0.066, 0.026)),
        (0.186, cut_rect(-0.112, 0.112, -0.088, 0.096, 0.034), "edge"),
        (0.330, cut_rect(-0.168, 0.168, -0.108, 0.128, 0.044)),
        (0.428, cut_rect(-0.156, 0.156, -0.098, 0.086, 0.042)),
        (0.456, cut_rect(-0.122, 0.122, -0.076, 0.054, 0.034), "edge"),
    ], ARMOR, ARMOR_EDGE))
    lapels(m, [(0.040, 0.206, 0.1005), (0.076, 0.206, 0.1005), (0.118, 0.318, 0.1254), (0.046, 0.318, 0.1254)],
           [(0.046, 0.340, 0.1237), (0.120, 0.340, 0.1237), (0.108, 0.420, 0.0894), (0.036, 0.420, 0.0894)], 0.016,
           0.010)
    m.piece(
        "core.bezel", "torso", Geo().disc((0, 0.300, 0.122), (0, 0.17, 1), 0.040, 6, 0.012, 0.010, STEEL, base=0.001))
    m.piece("core", "torso", Geo().disc((0, 0.300, 0.122), (0, 0.17, 1), 0.026, 6, 0.018, 0.006, EYE, base=0.004))
    m.piece("collar", "torso", Geo().loft("y", [
        (0.444, ngon(8, 0.078, sv=0.84)), (0.478, ngon(8, 0.070, sv=0.84)), (0.484, ngon(8, 0.046, sv=0.84)),
    ], JOINT, caps=(False, False)))
    belly = Patch([(-0.034, 0.192, 0.0974), (0.034, 0.192, 0.0974), (0.034, 0.262, 0.1129), (-0.034, 0.262, 0.1129)])
    m.detail("chest", belly.vent(0.5, 0.5, 0.054, 0.052, 5, SEAM, BOLT))
    brow = Patch([(-0.110, 0.330, 0.128), (0.110, 0.330, 0.128), (0.110, 0.420, 0.0894), (-0.110, 0.420, 0.0894)])
    m.detail("chest", brow.seam([(0.0, 0.03), (1.0, 0.03)], 0.005, SEAM))
    m.label("chest", "07", brow.at(0.5, 0.60), brow.right, brow.up, 0.026, STENCIL)
    flank = Patch([(0.112, 0.196, 0.050), (0.112, 0.196, -0.044), (0.166, 0.326, -0.058), (0.166, 0.326, 0.076)])
    m.detail("chest", flank.vent(0.5, 0.45, 0.066, 0.070, 5, SEAM, BOLT))
    m.detail(
        "chest",
        Patch(
            [
                (-c.x, c.y, c.z) for c in (
                    flank.corners[1], flank.corners[0], flank.corners[3],
                    flank.corners[2])]) .vent(0.5, 0.45, 0.066, 0.070, 5, SEAM, BOLT))

    m.piece("pack", "torso", Geo().loft("y", [
        (0.150, cut_rect(-0.072, 0.072, -0.140, -0.070, 0.020)),
        (0.172, cut_rect(-0.096, 0.096, -0.168, -0.070, 0.028), "edge"),
        (0.360, cut_rect(-0.104, 0.104, -0.182, -0.070, 0.030)),
        (0.392, cut_rect(-0.078, 0.078, -0.150, -0.070, 0.022), "edge"),
    ], ARMOR, ARMOR_EDGE))
    m.piece("pack.tanks", "torso", Geo()
            .rod((-0.052, 0.176, -0.194), (-0.052, 0.372, -0.200), 0.034, JOINT, sides=6, edge=STEEL, bevel=0.012)
            .rod((0.052, 0.176, -0.194), (0.052, 0.372, -0.200), 0.034, JOINT, sides=6, edge=STEEL, bevel=0.012))
    m.piece("pack.core", "torso", Geo().box((0, 0.270, -0.186), (0.020, 0.120, 0.016), EYE, skip="F"))

    # Asimetría que identifica la clase: escudo izquierdo grande, hombro derecho casi desnudo.
    shield = [(-0.158, 0.350), (-0.158, 0.462), (-0.216, 0.524), (-0.330, 0.500), (-0.386, 0.420), (-0.372, 0.322)]
    m.piece("pauldron.L", "torso", Geo().block("z", -0.130, 0.130, shield, PLATE, PLATE_EDGE, bevel=0.024))
    face = Patch([(-0.372, 0.340, 0.130), (-0.172, 0.340, 0.130), (-0.172, 0.500, 0.130), (-0.372, 0.500, 0.130)])
    for u in (0.44, 0.62):
        m.detail("pauldron.L", face.paint([(u - 0.10, 0.18), (u + 0.02, 0.18), (u + 0.12, 0.82), (u, 0.82)], ACCENT))
    m.detail("pauldron.L", face.bolts([(0.20, 0.30), (0.88, 0.22), (0.88, 0.74)], 0.006, BOLT, SEAM))
    crown = Patch(
        [(-0.330, 0.500, 0.106), (-0.330, 0.500, -0.106), (-0.216, 0.524, -0.106), (-0.216, 0.524, 0.106)][::-1])
    m.label("pauldron.L", "ARGOS", crown.at(0.5, 0.5), (0, 0, -1), (0.98, 0.2, 0), 0.036, STENCIL)
    outer = Patch([(-0.386, 0.420, -0.106), (-0.386, 0.420, 0.106), (-0.330, 0.500, 0.106), (-0.330, 0.500, -0.106)])
    m.label("pauldron.L", "S-03", outer.at(0.5, 0.5), outer.right, outer.up, 0.040, ACCENT)
    m.piece("pauldron.R", "torso", Geo().block("z", -0.052, 0.052,
                                               [
                                                   (0.170, 0.400), (0.286, 0.410), (0.276, 0.448), (0.206, 0.468),
                                                   (0.170, 0.452)],
                                               ARMOR, ARMOR_EDGE, bevel=0.012))

    # Casco alargado hacia el visor; nada que se lea como cara.
    m.piece(
        "neck", "head", Geo().rod((0, -0.036, -0.012), (0, 0.075, -0.012), 0.042, JOINT, sides=8, caps=(False, False)))
    m.piece("helmet", "head", Geo().loft("z", [
        (-0.122, cut_rect(-0.052, 0.052, 0.104, 0.196, 0.024)),
        (-0.092, cut_rect(-0.086, 0.086, 0.076, 0.236, 0.036), "edge"),
        (0.026, cut_rect(-0.100, 0.100, 0.066, 0.250, 0.040)),
        (0.104, cut_rect(-0.088, 0.088, 0.082, 0.226, 0.032)),
    ], ARMOR, ARMOR_EDGE))
    m.piece("brow", "head", Geo().plate([
        (-0.076, 0.186, 0.108), (0.076, 0.186, 0.108), (0.086, 0.246, 0.030), (0.050, 0.254, -0.050),
        (-0.050, 0.254, -0.050), (-0.086, 0.246, 0.030),
    ], 0.014, 0.012, PLATE, PLATE_EDGE, base=0.001))
    m.piece("visor", "head", Geo().loft("z", [
        (0.090, rect(-0.094, 0.094, 0.120, 0.190)), (0.120, rect(-0.080, 0.080, 0.126, 0.184)),
    ], GLASS, caps=(False, True)))
    m.piece("eye", "head", Geo().box((0, 0.156, 0.122), (0.142, 0.026, 0.010), EYE, skip="K"))
    m.piece("jaw", "head", Geo().loft("z", [
        (0.010, rect(-0.070, 0.070, 0.050, 0.100)), (0.112, rect(-0.056, 0.056, 0.066, 0.116)),
        (0.130, rect(-0.036, 0.036, 0.080, 0.108)),
    ], PLATE, caps=(False, True)))
    m.piece("ears", "head", Geo()
            .rod((0.092, 0.156, -0.024), (0.118, 0.156, -0.024), 0.034, STEEL, sides=8, caps=(False, True))
            .rod((-0.092, 0.156, -0.024), (-0.118, 0.156, -0.024), 0.034, STEEL, sides=8, caps=(False, True)))
    m.piece("antenna", "head", Geo().rod((0.108, 0.176, -0.036), (0.108, 0.390, -0.066), 0.0085, STEEL,
                                         r1=0.005, sides=4, turn=math.pi / 4))
    m.piece("antenna.tip", "head", Geo().box((0.108, 0.396, -0.067), (0.024, 0.024, 0.024), ACCENT))

    legs(m, rig, 1.0)
    upper_arms(m, rig, 1.0)
    for side in "RL":
        forearm(m, rig, 1.0, side)
        hand(m, rig, 1.0, side)
    limb_details(m, rig, 1.0, 1.0)
    side = Patch([(0.100, 0.110, 0.020), (0.0885, 0.110, -0.090), (0.0885, 0.206, -0.090), (0.100, 0.206, 0.020)])
    m.detail("helmet", side.seam([(0.08, 0.96), (0.92, 0.96)], 0.0036, SEAM))
    m.detail("helmet", side.seam([(0.08, 0.10), (0.92, 0.10)], 0.0036, SEAM))
    m.detail(
        "pelvis.plate",
        Patch(
            [
                (-0.040, -0.080, 0.084), (0.040, -0.080, 0.084), (0.062, -0.030, 0.104),
                (-0.062, -0.030, 0.104)]) .bolts([(0.5, 0.35)], 0.0058, BOLT, SEAM))
    back = Patch([(0.070, 0.190, -0.170), (-0.070, 0.190, -0.170), (-0.074, 0.350, -0.181), (0.074, 0.350, -0.181)])
    m.detail("pack", back.seam([(0.0, 0.94), (1.0, 0.94)], 0.0044, SEAM))
    return m


# ------------------------------------------------------------------ Centinela


def sentinel(at=(0, 0, 0)):
    rig = RIGS["sentinel"]
    m = skeleton("sentinel", at)
    f = rig["fore"]

    m.piece(
        "pelvis.core", "pelvis", Geo().block("x", -0.150, 0.150, cut_rect(-0.086, 0.090, -0.082, 0.078, 0.036), JOINT))
    m.piece("pelvis.plate", "pelvis", Geo().loft("y", [
        (-0.176, cut_rect(-0.044, 0.044, 0.070, 0.104, 0.010)),
        (-0.060, cut_rect(-0.092, 0.092, 0.068, 0.140, 0.022)),
        (0.066, cut_rect(-0.110, 0.110, 0.062, 0.114, 0.018)),
    ], PLATE, PLATE_EDGE))
    skirt = Geo().loft("y", [
        (-0.150, cut_rect(0.176, 0.206, -0.070, 0.064, 0.012)),
        (0.020, cut_rect(0.150, 0.206, -0.100, 0.092, 0.018)),
        (0.052, cut_rect(0.140, 0.178, -0.084, 0.078, 0.014), "edge"),
    ], ARMOR, ARMOR_EDGE)
    pair(m, "skirt", "pelvis", skirt)
    m.detail(
        "skirt.R",
        Patch(
            [
                (0.206, -0.130, 0.056), (0.206, -0.130, -0.058), (0.206, 0.000, -0.080),
                (0.206, 0.000, 0.074)]) .vent(0.5, 0.42, 0.070, 0.064, 5, SEAM, BOLT))
    spine(m, -0.03, 0.22, 0.118, 0.096)

    m.piece("chest", "torso", Geo().loft("y", [
        (0.166, cut_rect(-0.130, 0.130, -0.104, 0.104, 0.036)),
        (0.204, cut_rect(-0.182, 0.182, -0.134, 0.146, 0.050), "edge"),
        (0.382, cut_rect(-0.256, 0.256, -0.160, 0.190, 0.064)),
        (0.512, cut_rect(-0.236, 0.236, -0.146, 0.122, 0.058)),
        (0.556, cut_rect(-0.176, 0.176, -0.110, 0.074, 0.046), "edge"),
    ], ARMOR, ARMOR_EDGE))
    lapels(m, [(0.062, 0.226, 0.1514), (0.118, 0.226, 0.1514), (0.184, 0.368, 0.1865), (0.074, 0.368, 0.1865)],
           [(0.074, 0.396, 0.1827), (0.188, 0.396, 0.1827), (0.172, 0.502, 0.1272), (0.060, 0.502, 0.1272)], 0.026,
           0.016)
    m.piece(
        "core.bezel", "torso", Geo().disc((0, 0.366, 0.185), (0, 0.16, 1), 0.060, 6, 0.018, 0.014, STEEL, base=0.001))
    m.piece("core", "torso", Geo().disc((0, 0.366, 0.185), (0, 0.16, 1), 0.040, 6, 0.026, 0.009, EYE, base=0.004))
    m.piece("belly", "torso", Geo().loft("y", [
        (0.040, cut_rect(-0.076, 0.076, 0.050, 0.116, 0.016)),
        (0.190, cut_rect(-0.108, 0.108, 0.050, 0.152, 0.022)),
    ], PLATE, PLATE_EDGE))
    m.piece("collar", "torso", Geo().loft("y", [
        (0.540, ngon(8, 0.128, sv=0.80)), (0.588, ngon(8, 0.112, sv=0.80)), (0.594, ngon(8, 0.064, sv=0.80)),
    ], JOINT, caps=(False, False)))

    # Hombreras: la masa dominante. Van sobre el brazo, inclinadas hacia afuera.
    guard = [(0.246, 0.400), (0.250, 0.548), (0.318, 0.628), (0.452, 0.598), (0.516, 0.492), (0.494, 0.368)]
    pair(m, "pauldron", "torso", Geo().block("z", -0.182, 0.182, guard, PLATE, PLATE_EDGE, bevel=0.034), texels=1.2)
    face = Patch([(0.262, 0.400, 0.182), (0.480, 0.400, 0.182), (0.480, 0.596, 0.182), (0.262, 0.596, 0.182)])
    for u in (0.30, 0.52):
        m.detail(
            "pauldron.R", face.paint([(u - 0.09, 0.16), (u + 0.04, 0.16), (u + 0.25, 0.78), (u + 0.12, 0.78)], ACCENT))
    m.detail("pauldron.R", face.bolts([(0.12, 0.10), (0.88, 0.10), (0.12, 0.70), (0.90, 0.52)], 0.009, BOLT, SEAM))
    m.detail(
        "pauldron.R",
        Patch(
            [
                (0.516, 0.492, 0.148), (0.516, 0.492, -0.148), (0.452, 0.598, -0.148),
                (0.452, 0.598, 0.148)]) .seam([(0.04, 0.5), (0.96, 0.5)], 0.007, SEAM))

    # Reactor dorsal entre los hombros.
    m.piece("reactor", "torso", Geo().loft("y", [
        (0.180, cut_rect(-0.110, 0.110, -0.206, -0.110, 0.030)),
        (0.214, cut_rect(-0.146, 0.146, -0.248, -0.110, 0.042), "edge"),
        (0.450, cut_rect(-0.158, 0.158, -0.272, -0.110, 0.046)),
        (0.500, cut_rect(-0.112, 0.112, -0.222, -0.110, 0.034), "edge"),
    ], JOINT, STEEL))
    m.piece("reactor.stacks", "torso", Geo()
            .rod((-0.098, 0.440, -0.206), (-0.112, 0.640, -0.236), 0.036, STEEL, r1=0.030, sides=6)
            .rod((0.098, 0.440, -0.206), (0.112, 0.640, -0.236), 0.036, STEEL, r1=0.030, sides=6))
    m.piece("reactor.core", "torso", Geo().box((0, 0.338, -0.264), (0.076, 0.156, 0.020), EYE, skip="F"))

    m.piece(
        "neck", "head", Geo().rod((0, -0.046, -0.012), (0, 0.070, -0.012), 0.062, JOINT, sides=8, caps=(False, False)))
    m.piece("helmet", "head", Geo().loft("z", [
        (-0.128, cut_rect(-0.076, 0.076, 0.082, 0.182, 0.028)),
        (-0.094, cut_rect(-0.116, 0.116, 0.050, 0.222, 0.044), "edge"),
        (0.040, cut_rect(-0.126, 0.126, 0.044, 0.234, 0.046)),
        (0.122, cut_rect(-0.106, 0.106, 0.060, 0.204, 0.036)),
    ], ARMOR, ARMOR_EDGE))
    m.piece("crest", "head", Geo().loft("z", [
        (-0.136, rect(-0.016, 0.016, 0.190, 0.226)), (-0.050, rect(-0.026, 0.026, 0.220, 0.286)),
        (0.104, rect(-0.018, 0.018, 0.206, 0.240)),
    ], PLATE))
    m.piece("visor", "head", Geo().loft("z", [
        (0.104, rect(-0.114, 0.114, 0.104, 0.180)), (0.142, rect(-0.096, 0.096, 0.112, 0.172)),
    ], GLASS, caps=(False, True)))
    m.piece("eye", "head", Geo().box((0, 0.142, 0.144), (0.168, 0.030, 0.012), EYE, skip="K"))
    m.piece("jaw", "head", Geo().loft("z", [
        (0.000, cut_rect(-0.104, 0.104, 0.018, 0.090, 0.020)), (0.118, cut_rect(-0.088, 0.088, 0.034, 0.104, 0.018)),
        (0.146, cut_rect(-0.060, 0.060, 0.050, 0.096, 0.012)),
    ], PLATE, PLATE_EDGE, caps=(False, True)))

    legs(m, rig, 1.44)
    upper_arms(m, rig, 1.5)
    for side in "RL":
        forearm(m, rig, 1.5, side)
    hand(m, rig, 1.4, "L")

    # Escudo de antebrazo: compensa el rifle y cierra la silueta por la izquierda.
    shield = [
        (-0.128, -0.020), (-0.090, 0.090), (0.090, 0.090), (0.128, -0.020), (0.090, -f - 0.060), (-0.090, -f - 0.060)]
    m.piece("shield", "foreArmL", Geo().block("x", -0.094, -0.066, shield, ARMOR, ARMOR_EDGE, bevel=0.009))

    # Rifle: la boca queda en (0, -fore - 0.36, 0.1), donde nace la mira láser.
    m.piece("rifle.body", "foreArmR", Geo().loft("y", [
        (0.044, cut_rect(-0.036, 0.036, 0.074, 0.136, 0.014)),
        (0.022, cut_rect(-0.050, 0.050, 0.058, 0.156, 0.020), "edge"),
        (-f * 0.72, cut_rect(-0.054, 0.054, 0.056, 0.160, 0.022)),
        (-f - 0.020, cut_rect(-0.040, 0.040, 0.066, 0.140, 0.016)),
    ], JOINT, STEEL))
    m.piece("rifle.rail", "foreArmR", Geo().loft("y", [
        (-0.030, rect(-0.016, 0.016, 0.154, 0.184)), (-f * 0.80, rect(-0.016, 0.016, 0.154, 0.176)),
    ], STEEL))
    m.piece("rifle.shroud", "foreArmR", Geo().rod((0, -f - 0.010, 0.1), (0, -f - 0.190, 0.1), 0.036, ARMOR, sides=8,
                                                  edge=ARMOR_EDGE, bevel=0.009))
    m.piece("rifle.barrel", "foreArmR", Geo()
            .rod((0, -f - 0.180, 0.1), (0, -f - 0.300, 0.1), 0.017, STEEL, sides=8, caps=(False, False))
            .rod((0, -f - 0.292, 0.1), (0, -f - 0.360, 0.1), 0.027, JOINT, sides=8))
    m.piece("rifle.cell", "foreArmR", Geo().box((0.056, -f * 0.40, 0.108), (0.012, 0.110, 0.022), EYE, skip="L"))

    limb_details(m, rig, 1.44, 1.5)
    gate = Patch([(-0.060, 0.206, 0.1465), (0.060, 0.206, 0.1465), (0.060, 0.300, 0.1698), (-0.060, 0.300, 0.1698)])
    m.detail("chest", gate.vent(0.5, 0.5, 0.090, 0.072, 5, SEAM, BOLT))
    upper = Patch([(-0.170, 0.386, 0.188), (0.170, 0.386, 0.188), (0.170, 0.506, 0.1251), (-0.170, 0.506, 0.1251)])
    m.detail("chest", upper.seam([(0.0, 0.02), (1.0, 0.02)], 0.007, SEAM))
    m.label("chest", "S-07", upper.at(0.5, 0.62), upper.right, upper.up, 0.034, STENCIL)
    front = Patch([(-0.080, 0.050, 0.1184), (0.080, 0.050, 0.1184), (0.100, 0.180, 0.1496), (-0.100, 0.180, 0.1496)])
    m.label("belly", "ARGOS", front.at(0.5, 0.56), front.right, front.up, 0.030, ACCENT)
    m.detail("belly", front.bolts([(0.14, 0.14), (0.86, 0.14), (0.12, 0.90), (0.88, 0.90)], 0.0074, BOLT, SEAM))
    m.detail(
        "pelvis.plate",
        Patch(
            [
                (-0.060, -0.130, 0.116), (0.060, -0.130, 0.116), (0.088, -0.060, 0.140),
                (-0.088, -0.060, 0.140)]) .bolts([(0.3, 0.45), (0.7, 0.45)], 0.0078, BOLT, SEAM))
    outside = Patch(
        [(-0.094, -f - 0.040, -0.084), (-0.094, -f - 0.040, 0.084), (-0.094, 0.070, 0.084), (-0.094, 0.070, -0.084)])
    m.label("shield", "ARGOS", outside.at(0.5, 0.60), (0, -1, 0), (0, 0, 1), 0.054, STENCIL)
    for v in (0.13, 0.21):
        m.detail("shield", outside.paint([(0.06, v), (0.94, v), (0.94, v + 0.045), (0.06, v + 0.045)], ACCENT))
    m.detail("shield", outside.bolts([(0.08, 0.05), (0.92, 0.05), (0.02, 0.86), (0.98, 0.86)], 0.0070, BOLT, SEAM))
    back = Patch([(0.110, 0.220, -0.2487), (-0.110, 0.220, -0.2487), (-0.116, 0.444, -0.2714), (0.116, 0.444, -0.2714)])
    m.detail("reactor", back.vent(0.14, 0.5, 0.050, 0.170, 8, SEAM, BOLT))
    m.detail("reactor", back.vent(0.86, 0.5, 0.050, 0.170, 8, SEAM, BOLT))
    return m


# ------------------------------------------------------------------ Interceptor


def interceptor(at=(0, 0, 0)):
    rig = RIGS["interceptor"]
    m = skeleton("interceptor", at)
    f = rig["fore"]

    m.piece(
        "pelvis.core", "pelvis", Geo().block("x", -0.090, 0.090, cut_rect(-0.060, 0.064, -0.052, 0.050, 0.024), JOINT))
    m.piece("pelvis.plate", "pelvis", Geo().loft("y", [
        (-0.150, cut_rect(-0.012, 0.012, 0.050, 0.066, 0.004)),
        (-0.020, cut_rect(-0.054, 0.054, 0.046, 0.108, 0.016)),
        (0.050, cut_rect(-0.066, 0.066, 0.042, 0.082, 0.012)),
    ], PLATE, PLATE_EDGE))
    spine(m, -0.03, 0.20, 0.064, 0.058)

    # Pecho en cuña: angosto, profundo y con quilla al frente.
    m.piece("chest", "torso", Geo().loft("y", [
        (0.150, cut_rect(-0.066, 0.066, -0.064, 0.072, (0.020, 0.020, 0.040, 0.040))),
        (0.180, cut_rect(-0.092, 0.092, -0.084, 0.112, (0.028, 0.028, 0.060, 0.060)), "edge"),
        (0.350, cut_rect(-0.152, 0.152, -0.104, 0.176, (0.036, 0.036, 0.104, 0.104))),
        (0.460, cut_rect(-0.142, 0.142, -0.092, 0.096, (0.034, 0.034, 0.080, 0.080))),
        (0.494, cut_rect(-0.100, 0.100, -0.066, 0.050, (0.024, 0.024, 0.048, 0.048)), "edge"),
    ], ARMOR, None))
    # Las solapas van sobre los cortes a 45° de la quilla, no sobre el frente.
    lapels(m, [(0.044, 0.192, 0.1070), (0.080, 0.192, 0.0710), (0.140, 0.336, 0.0790), (0.062, 0.336, 0.1570)],
           [(0.062, 0.362, 0.1590), (0.140, 0.362, 0.0810), (0.130, 0.446, 0.0290), (0.070, 0.446, 0.0890)], 0.014,
           0.009)
    m.piece("core", "torso", Geo().box((0, 0.330, 0.174), (0.030, 0.086, 0.012), EYE, skip="K"))
    m.piece("collar", "torso", Geo().loft("y", [
        (0.480, ngon(8, 0.068, sv=0.84)), (0.518, ngon(8, 0.058, sv=0.84)), (0.522, ngon(8, 0.040, sv=0.84)),
    ], JOINT, caps=(False, False)))
    pair(m, "pauldron", "torso", Geo().loft("z", [
        (-0.196, [(0.196, 0.474), (0.232, 0.468), (0.236, 0.480), (0.200, 0.488)]),
        (-0.040, [(0.150, 0.424), (0.276, 0.414), (0.262, 0.500), (0.170, 0.524)]),
        (0.074, [(0.150, 0.426), (0.266, 0.418), (0.250, 0.478), (0.170, 0.496)]),
        (0.098, [(0.164, 0.438), (0.248, 0.432), (0.238, 0.464), (0.178, 0.476)], "edge"),
    ], PLATE, PLATE_EDGE))
    # Aletas dorsales gemelas: el rasgo que se reconoce de lejos.
    fin = [(-0.060, 0.190), (-0.140, 0.230), (-0.250, 0.640), (-0.210, 0.640), (-0.066, 0.470)]
    pair(m, "fin", "torso", Geo().loft("x", [(0.062, fin), (0.086, fin)], ARMOR).turn(-9, "z", (0.074, 0.2, 0)))
    m.piece("fin.core", "torso", Geo().box((0, 0.330, -0.106), (0.074, 0.030, 0.016), EYE, skip="F"))

    # Cabeza de cuña: el visor es la arista delantera.
    m.piece(
        "neck", "head", Geo().rod((0, -0.036, -0.010), (0, 0.075, -0.010), 0.036, JOINT, sides=6, caps=(False, False)))
    m.piece("helmet", "head", Geo().loft("z", [
        (-0.176, cut_rect(-0.024, 0.024, 0.150, 0.186, 0.010)),
        (-0.070, cut_rect(-0.078, 0.078, 0.078, 0.222, 0.036)),
        (0.036, cut_rect(-0.084, 0.084, 0.070, 0.216, 0.036)),
        (0.132, cut_rect(-0.066, 0.066, 0.090, 0.176, 0.022)),
    ], ARMOR, ARMOR_EDGE))
    m.piece("brow", "head", Geo().plate([
        (-0.058, 0.170, 0.138), (0.058, 0.170, 0.138), (0.050, 0.220, 0.030), (0.018, 0.216, -0.110),
        (-0.018, 0.216, -0.110), (-0.050, 0.220, 0.030),
    ], 0.014, 0.010, PLATE, PLATE_EDGE, base=0.001))
    m.piece("visor", "head", Geo().loft("z", [
        (0.110, rect(-0.074, 0.074, 0.106, 0.164)), (0.150, rect(-0.060, 0.060, 0.114, 0.158)),
    ], GLASS, caps=(False, True)))
    m.piece("eye", "head", Geo().box((0, 0.138, 0.152), (0.114, 0.022, 0.010), EYE, skip="K"))
    m.piece("jaw", "head", Geo().loft("z", [
        (0.000, rect(-0.056, 0.056, 0.050, 0.096)), (0.126, rect(-0.044, 0.044, 0.070, 0.104)),
        (0.170, rect(-0.014, 0.014, 0.086, 0.102)),
    ], PLATE, caps=(False, True)))

    legs(m, rig, 0.94, blade=0.55)
    upper_arms(m, rig, 0.92)
    for side in "RL":
        forearm(m, rig, 0.96, side)
        blade = Geo().loft("y", [
            (-f * 0.62, [(-0.012, 0.030), (0.0, -0.028), (0.012, 0.030), (0.0, 0.066)]),
            (-f - 0.060, [(-0.012, 0.030), (0.0, -0.044), (0.012, 0.030), (0.0, 0.078)]),
            (-f - 0.440, [(-0.008, 0.022), (0.0, -0.026), (0.008, 0.022), (0.0, 0.056)]),
            (-f - 0.600, [(-0.002, 0.050), (0.0, 0.044), (0.002, 0.050), (0.0, 0.054)]),
        ], STEEL)
        twin = None if side == "R" else "R"
        m.piece(f"blade.{side}", f"foreArm{side}", blade, smooth=12, twin=twin and "blade.R")
        m.piece(
            f"wrist.{side}", f"foreArm{side}",
            Geo().rod((0, -f * 0.80, 0.010), (0, -f - 0.020, 0.020), 0.030, JOINT, sides=6), twin=twin and "wrist.R")

    limb_details(m, rig, 0.94, 0.96)
    keel = Patch([(-0.030, 0.190, 0.1140), (0.030, 0.190, 0.1140), (0.046, 0.270, 0.1446), (-0.046, 0.270, 0.1446)])
    m.detail("chest", keel.vent(0.5, 0.5, 0.040, 0.058, 5, SEAM, BOLT))
    flank = Patch([(0.092, 0.190, 0.040), (0.092, 0.190, -0.050), (0.148, 0.336, -0.060), (0.148, 0.336, 0.062)])
    m.detail("chest", flank.vent(0.5, 0.42, 0.060, 0.080, 6, SEAM, BOLT))
    m.detail(
        "chest",
        Patch(
            [
                (-c.x, c.y, c.z) for c in (
                    flank.corners[1], flank.corners[0], flank.corners[3],
                    flank.corners[2])]) .vent(0.5, 0.42, 0.060, 0.080, 6, SEAM, BOLT))
    m.label("pelvis.plate", "I-05", (0, 0.012, 0.0992), (1, 0, 0), (0, 1, -0.37), 0.020, ACCENT)
    return m


def build(spread=1.3):
    materials()
    return {
        "scout": scout((-spread, 0, 0)),
        "sentinel": sentinel((0, 0, 0)),
        "interceptor": interceptor((spread, 0, 0)),
    }
