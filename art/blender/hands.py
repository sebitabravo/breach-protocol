"""Manos enguantadas del operador. Una derecha para las tres armas y una izquierda por apoyo.

Cada mano se modela como volumen: cápsulas que rodean la sección del agarre, unidas por voxel y
decimadas. Su espacio es el del agarre: el eje Y baja por la empuñadura y +Z es el dorso (hacia el
jugador). `src/render/viewmodel.ts` las coloca con `MOUNTS`.
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from bake import surface
from breach_kit import Geo, Model, groove, material, to_blender

HANDS = ("right", "fore", "pump", "pistol")
# Medio ancho, frente y dorso de lo que agarra cada mano, en metros.
GRIPS = {
    "right": (0.0200, 0.029, 0.033), "fore": (0.0165, 0.026, 0.026), "pump": (0.0370, 0.037, 0.037),
    "pistol": (0.0400, 0.050, 0.034)}


def _lean(pivot, degrees):
    return Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(-degrees), 4, "X")


# Del espacio de la mano al del arma. El de bombeo se abraza desde abajo: la empuñadura pasa a ser
# el eje del cañón y la muñeca queda abajo a la izquierda.
MOUNTS = {
    "PB-01": {"right": ("right", _lean((0, -0.004, 0.052), 16)), "left": ("pistol", _lean((0, -0.010, 0.046), 16))},
    "AR-04": {"right": ("right", _lean((0, -0.014, 0.058), 17)), "left": ("fore", _lean((0, 0.008, -0.366), 8))},
    "SG-08": {"right": ("right", _lean((0, -0.014, 0.062), 26)),
              "left": ("pump", Matrix.Translation((0, -0.008, -0.372)) @ Matrix.Rotation(math.radians(-52), 4, "Z")
                       @ Matrix(((-1, 0, 0, 0), (0, 0, -1, 0), (0, -1, 0, 0), (0, 0, 0, 1))))},
}

# Del puño al codo, en el espacio del arma. El codo viene hacia la cámara: visto en escorzo el
# antebrazo se lee como brazo y no como un tubo que cuelga.
ELBOWS = {
    "right": ("AR-04", "right", (0.170, -0.270, 0.440)), "fore": ("AR-04", "left", (-0.230, -0.230, 0.560)),
    "pump": ("SG-08", "left", (-0.240, -0.210, 0.580)), "pistol": ("PB-01", "left", (-0.200, -0.300, 0.420)),
}

FABRIC, LEATHER, SHELL, STRAP, SLEEVE, PIPING = (
    "hand.fabric", "hand.leather", "hand.shell", "hand.strap", "hand.sleeve", "hand.piping")

SCALE = 1.10
# (altura en la empuñadura, falanges, radio): índice, medio, anular y meñique.
FINGERS = (
    (-0.0135, (0.047, 0.029, 0.024), 0.0106), (-0.0365, (0.051, 0.032, 0.025), 0.0108),
    (-0.0590, (0.047, 0.030, 0.024), 0.0103), (-0.0800, (0.038, 0.023, 0.021), 0.0094),
)


def materials():
    material(FABRIC, 0x23272A, 0.86, 0.0)
    material(LEATHER, 0x2E2B28, 0.62, 0.0)
    material(SHELL, 0x33393D, 0.46, 0.05)
    material(STRAP, 0x141618, 0.74, 0.0)
    material(SLEEVE, 0x3E4644, 0.90, 0.0, texels=0.62)
    material(PIPING, 0x3F9C68, 0.60, 0.0)


def finishes():
    k = dict(scale=4.0, radius=0.0014)
    return {
        FABRIC: surface(
            "bake.hand.fabric", 0x202427, 0.88, wear=0.0, dirt=0.55, grain="cloth", soil=0x3A342C, folds=0.0011, **k),
        LEATHER: surface(
            "bake.hand.leather", 0x2E2B28, 0.58, wear=0.16, dirt=0.60, grain="rubber", bare=0x5C544A, soil=0x171411,
            folds=0.0008, **k),
        SHELL: surface("bake.hand.shell", 0x30363A, 0.42, wear=0.52, dirt=0.55, bare=0x7C868B, **k),
        STRAP: surface("bake.hand.strap", 0x131517, 0.72, wear=0.0, dirt=0.45, grain="cloth", soil=0x3A342C, **k),
        SLEEVE: surface(
            "bake.hand.sleeve", 0x39413F, 0.92, wear=0.0, dirt=0.70, grain="cloth", soil=0x2A251E, folds=0.0060, **k),
        PIPING: surface("bake.hand.piping", 0x3F9C68, 0.55, wear=0.0, dirt=0.40, grain="cloth", **k),
    }


def _ball(count=60):
    golden = math.pi * (3 - math.sqrt(5))
    out = []
    for i in range(count):
        y = 1 - 2 * (i + 0.5) / count
        r = math.sqrt(1 - y * y)
        out.append(Vector((math.cos(i * golden) * r, y, math.sin(i * golden) * r)))
    return out


BALL = _ball()


def _hull(bm, spheres):
    """Envolvente convexa de esferas: dos dan una falange, varias dan la palma."""
    verts = [bm.verts.new(to_blender(Vector(c) + d * r)) for c, r in spheres for d in BALL]
    made = bmesh.ops.convex_hull(bm, input=verts)
    keep = {g for g in made["geom"] if isinstance(g, bmesh.types.BMVert)}
    bmesh.ops.delete(bm, geom=[v for v in verts if v.is_valid and v not in keep], context="VERTS")


def _around(half, front, back, start):
    """Recorrido de los dedos alrededor del agarre: costado derecho, frente y costado izquierdo."""
    corner = min(half, front) * (0.96 if half > 0.030 and half == front else 0.62)
    legs = [("line", Vector((half, 0, start)), Vector((half, 0, -front + corner)))]
    legs.append(("arc", Vector((half - corner, 0, -front + corner)), corner, 0.0))
    legs.append(("line", Vector((half - corner, 0, -front)), Vector((-half + corner, 0, -front))))
    legs.append(("arc", Vector((-half + corner, 0, -front + corner)), corner, math.pi / 2))
    legs.append(("line", Vector((-half, 0, -front + corner)), Vector((-half, 0, back))))

    def at(distance):
        for leg in legs:
            size = (leg[2] - leg[1]).length if leg[0] == "line" else leg[2] * math.pi / 2
            if distance <= size or leg is legs[-1]:
                if leg[0] == "line":
                    return leg[1].lerp(leg[2], min(1.0, distance / max(size, 1e-6)))
                turn = leg[3] + distance / leg[2]
                return leg[1] + Vector((math.cos(turn), 0, -math.sin(turn))) * leg[2]
            distance -= size
        return legs[-1][2]
    return at


def _pose(name):
    """Articulaciones de cada dedo, pulgar y muñeca para un agarre."""
    half, front, back = GRIPS[name]
    fingers = []
    for i, (y, bones, radius) in enumerate(FINGERS):
        bones = [b * SCALE for b in bones]
        r = radius * SCALE
        track = _around(half + r, front + r, back + r, back * 0.42 + (0.004 if i == 3 else 0.0))
        if name == "right" and i == 0:
            # Índice sobre el gatillo, no cerrado en la empuñadura.
            joints = [Vector((half + r, y + 0.006, 0.004)), Vector((half + r + 0.001, y + 0.010, -0.044)),
                      Vector((half * 0.72, y - 0.001, -0.070)), Vector((0.003, y - 0.006, -0.077))]
        else:
            joints, run = [track(0.0) + Vector((0, y, 0))], 0.0
            for bone in bones:
                run += bone
                joints.append(track(run) + Vector((0, y - run * 0.05, 0)))
        fingers.append((joints, r))
    r = 0.0122 * SCALE
    thumb = ([Vector((-half * 0.30, -0.012, back + 0.016)), Vector((-half - r * 0.55, -0.004, back * 0.55)),
              Vector((-half - r, 0.002, -front * 0.30)), Vector((-half - r * 0.86, 0.000, -front * 0.30 - 0.027))], r)
    wrist = [Vector((half * 0.70, -0.026, back + 0.070)), Vector((half * 0.55, -0.058, back + 0.066))]
    return fingers, thumb, wrist


def _flesh(name, triangles):
    fingers, thumb, wrist = _pose(name)
    bm = bmesh.new()
    knuckles = [(joints[0], r * 1.30) for joints, r in fingers]
    _hull(bm, knuckles + [(wrist[0], 0.0215), (wrist[1], 0.0205)])
    for joints, r in fingers:
        for i in range(3):
            taper = (1.10, 1.02, 0.95, 0.84)
            _hull(bm, [(joints[i], r * taper[i]), (joints[i + 1], r * taper[i + 1])])
    joints, r = thumb
    _hull(bm, [(joints[0], r * 1.45), (wrist[0], 0.0200), (joints[1], r * 1.18)])
    for i in (1, 2):
        _hull(bm, [(joints[i], r * (1.14, 1.04)[i - 1]), (joints[i + 1], r * (1.04, 0.86)[i - 1])])
    # Puño del guante: cierra contra la manga.
    end = (wrist[0] + wrist[1]) / 2 + Vector((0.010, -0.014, 0.040))
    _hull(bm, [(wrist[0], 0.0215), (wrist[1], 0.0205), (end, 0.0290)])
    mesh = bpy.data.meshes.new(f"hands.{name}.flesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("volumen", mesh)
    bpy.context.scene.collection.objects.link(obj)
    remesh = obj.modifiers.new("Voxel", "REMESH")
    remesh.mode, remesh.voxel_size = "VOXEL", 0.0019
    smooth = obj.modifiers.new("Suave", "SMOOTH")
    smooth.factor, smooth.iterations = 0.5, 5
    graph = bpy.context.evaluated_depsgraph_get()
    dense = obj.evaluated_get(graph)
    count = sum(len(p.vertices) - 2 for p in dense.data.polygons)
    cut = obj.modifiers.new("Decimar", "DECIMATE")
    cut.ratio = triangles / count
    graph.update()
    final = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return final, fingers, thumb, wrist, end


def _sleeve_details(m, end, run):
    """Costura, correa y parche: se hornean una vez y los comparten las cuatro mangas."""
    ahead = run.normalized()
    side = ahead.orthogonal().normalized()
    up = ahead.cross(side)

    def on(t, turn, lift=0.0):
        out = side * math.cos(turn) + up * math.sin(turn)
        return end + run * t + out * (0.0385 + 0.0300 * min(1.0, t * 1.35) + 0.0012 + lift), out

    for turn in (0.6, 0.6 + math.pi):
        for i in range(24):
            a, out = on(0.04 + i * 0.038, turn)
            b, _ = on(0.04 + (i + 0.62) * 0.038, turn)
            m.detail("right.sleeve", groove([a, b], out, 0.0024, STRAP, lift=0.0012, depth=0.0008))
    for t in (0.30, 0.335):
        ring = [on(t, k * 2 * math.pi / 40, 0.0016)[0] for k in range(41)]
        m.detail("right.sleeve", Geo().tube(ring, 0.0042, STRAP, sides=6, caps=(False, False)))


def _hand(m, name, triangles, left):
    mesh, fingers, thumb, wrist, end = _flesh(name, triangles)
    half, front, back = GRIPS[name]
    geo = Geo()
    to_game = lambda v: Vector((v.x, v.z, -v.y))
    geo.verts = [to_game(v.co) for v in mesh.vertices]
    center = Vector((0, -0.045, 0))
    for polygon in mesh.polygons:
        middle, normal = to_game(polygon.center), to_game(polygon.normal)
        # El cuero va en lo que toca el agarre; el resto es tela.
        inward = normal.dot((center - middle).normalized()) > 0.25 and middle.z < back + 0.030
        geo.faces.append((tuple(polygon.vertices), LEATHER if inward else FABRIC))
    bpy.data.meshes.remove(mesh)

    def put(label, shape, **options):
        return m.piece(f"{name}.{label}", name, shape.mirrored() if left else shape, **options)

    flesh = put("glove", geo, smooth=80, weight=30)
    flesh["bp_smart"] = 1

    # Nudilleras y placas: rompen la silueta blanda del guante.
    guards = Geo()
    for i, (joints, r) in enumerate(fingers):
        root, ahead = joints[0], (joints[1] - joints[0]).normalized()
        out = Vector((1, 0, 0)) if name != "right" or i else Vector((1, 0.15, 0)).normalized()
        out = (out - ahead * out.dot(ahead)).normalized()
        across = ahead.cross(out).normalized()
        for at, size, lift in (
            (root - ahead * 0.001, 0.0125, r * 1.22), (root.lerp(joints[1], 0.56), 0.0105, r * 1.00)):
            base = at + out * lift
            a, b = ahead * size, across * r * 0.80
            guards.plate(
                [base - a - b, base + a - b * 0.86, base + a + b * 0.86, base - a + b][::-1], 0.0046, 0.0030, SHELL,
                base=-0.0020)
    put("guards", guards, smooth=40)
    axis = (end - (wrist[0] + wrist[1]) / 2).normalized()
    middle = (wrist[0] + wrist[1]) / 2 + axis * 0.012
    put(
        "strap",
        Geo().tube(
            [middle - axis * 0.011, middle - axis * 0.008, middle + axis * 0.008, middle + axis * 0.011],
            [0.0270, 0.0318, 0.0324, 0.0280], STRAP, sides=14, caps=(False, False)),
        smooth=60)

    # Manga hacia el codo: sale del cuadro por abajo.
    weapon, side, reach = ELBOWS[name]
    run = MOUNTS[weapon][side][1].to_3x3().inverted() @ Vector(reach)
    if left:
        run.x = -run.x
    steps = (0.02, 0.06, 0.10, 0.15, 0.20, 0.26, 0.32, 0.39, 0.46, 0.54, 0.62, 0.72, 0.84, 1.0)
    path = [end - axis * 0.010] + [end + run * t for t in steps]
    girth = [0.0330] + [0.0385 + 0.0300 * min(1.0, t * 1.35) + 0.0026 * math.sin(t * 34) * (1 - t) for t in steps]

    def crease(i, k):
        """Pliegues en diagonal: la tela sobra más cerca del puño y del codo."""
        angle = k * 2 * math.pi / 18
        slack = 0.045 if i < 8 else 0.030
        return 1 + slack * math.sin(
            angle * 2 + i * 1.9) * math.sin(i * 1.3 + angle) + 0.018 * math.sin(angle * 3 - i * 2.3)

    sleeve = put("sleeve", Geo().tube(path, girth, SLEEVE, sides=18, caps=(False, False), wobble=crease),
                 smooth=85, twin=None if name == "right" else "right.sleeve")
    if name == "right":
        _sleeve_details(m, end, run)
    ahead = run.normalized()
    put("cuff", Geo().tube([path[1] - ahead * 0.004, path[1], path[1] + ahead * 0.010, path[1] + ahead * 0.014],
                           [0.0380, 0.0420, 0.0432, 0.0402], STRAP, sides=14, caps=(False, False)), smooth=60)
    put(
        "piping",
        Geo().tube(
            [path[1] + ahead * 0.0145, path[1] + ahead * 0.0190], [0.0428, 0.0434], PIPING, sides=14,
            caps=(False, False)),
        smooth=60, texels=0.4)
    return sleeve


def pose_on(weapon, model):
    """Copias enlazadas de las manos sobre un arma, solo para revisar el agarre en Blender."""
    turn = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
    for hand, matrix in MOUNTS[weapon].values():
        for source in list(bpy.data.collections["hands"].objects):
            if source.type != "MESH" or not source.name.startswith(f"hands.{hand}."):
                continue
            copy = source.copy()
            copy["bp_host"] = "revisión"
            copy.parent = model.root
            copy.matrix_local = turn @ matrix @ turn.inverted()
            model.collection.objects.link(copy)


def build(at=(1.6, 1.0, 0)):
    materials()
    m = Model("hands", at)
    for index, name in enumerate(HANDS):
        m.joint(name, index, (index * 0.32, 0, 0))
        _hand(m, name, 1500, left=name != "right")
    return m
