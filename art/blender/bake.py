"""Horneado PBR: del low-poly del juego a un atlas de color, normales y ORM.

Cada pieza se separa de sus vecinas (vista explotada) y Cycles proyecta sobre ella una copia con
cantos redondeados, tornillería, juntas y marcas. El desgaste sale del propio material: el nodo de
bisel encuentra los cantos y la oclusión encuentra los rincones donde se junta la suciedad.
"""

import math
import os

import bpy
from mathutils import Vector

from breach_kit import rgb

SPACING = 4.0


class Graph:
    """Atajos para armar nodos; los enchufes se buscan por identificador, que no se traduce."""

    def __init__(self, tree):
        self.tree = tree

    def node(self, kind, inputs=None, **props):
        node = self.tree.nodes.new(f"ShaderNode{kind}")
        for key, value in props.items():
            setattr(node, key, value)
        for key, value in (inputs or {}).items():
            socket = next(s for s in node.inputs if s.identifier == key)
            if isinstance(value, bpy.types.NodeSocket):
                self.tree.links.new(value, socket)
            else:
                socket.default_value = value
        return node

    @staticmethod
    def out(node, name):
        return next(s for s in node.outputs if s.identifier == name)

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        node = self.node("Math", {"Value": a, "Value_001": b, "Value_002": c}, operation=op, use_clamp=clamp)
        return node.outputs[0]

    def step(self, x, low, high):
        node = self.node("MapRange", {"Value": x, "From Min": low, "From Max": high}, interpolation_type="SMOOTHSTEP")
        return self.out(node, "Result")

    def noise(self, vector, scale, detail=5.0, rough=0.6):
        node = self.node("TexNoise", {"Vector": vector, "Scale": scale, "Detail": detail, "Roughness": rough})
        return self.out(node, "Fac")

    def stretch(self, vector, scale, turn=(0, 0, 0)):
        return self.node("Mapping", {"Vector": vector, "Scale": scale, "Rotation": turn}).outputs[0]

    def mix(self, factor, a, b):
        return self.math("ADD", a, self.math("MULTIPLY", factor, self.math("SUBTRACT", b, a)))

    def blend(self, factor, a, b):
        node = self.node("Mix", {"Factor_Float": factor, "A_Color": a, "B_Color": b}, data_type="RGBA")
        return self.out(node, "Result_Color")

    def shade(self, color, amount):
        """Multiplica un color por un escalar."""
        tint = self.node("CombineColor", {"Red": amount, "Green": amount, "Blue": amount}).outputs[0]
        node = self.node(
            "Mix", {"Factor_Float": 1.0, "A_Color": color, "B_Color": tint}, data_type="RGBA", blend_type="MULTIPLY")
        return self.out(node, "Result_Color")


def surface(name, color, rough, metal=0.0, bare=0x9AA7B0, wear=0.5, dirt=0.5, grain="paint", radius=0.004,
            scale=1.0, soil=0x15120F, folds=0.0, holes=0.0):
    """Material de horneado. `bare` es lo que aparece al saltar la capa; `scale` adapta el ruido al tamaño.

    `folds` es la altura en metros de las arrugas de una tela o un cuero. `holes` es el paso en metros
    de una chapa perforada que mira a +Z del juego.
    """
    mat = bpy.data.materials.get(name)
    if mat:
        bpy.data.materials.remove(mat)
    mat = bpy.data.materials.new(name)
    tree = mat.node_tree
    tree.nodes.clear()
    g = Graph(tree)
    p = g.out(g.node("TexCoord"), "Object")
    geometry = g.node("NewGeometry")
    rounded = g.node("Bevel", {"Radius": radius}, samples=12).outputs[0]
    turn = g.node(
        "VectorMath", {"Vector": rounded, "Vector_001": g.out(geometry, "True Normal")}, operation="DOT_PRODUCT")
    edge = g.math("SUBTRACT", 1.0, g.out(turn, "Value"), clamp=True)
    cavity = g.out(g.node("AmbientOcclusion", {"Distance": 0.05 / scale}, samples=12), "AO")
    wide = g.noise(p, 3.4 * scale, 4.0, 0.55)
    grit = g.noise(p, 17 * scale, 8.0, 0.66)
    fine = g.noise(p, 84 * scale, 5.0, 0.6)

    # Desgaste: cantos convexos a parches (hay cantos sanos), más saltos sueltos en las caras anchas.
    exposed = g.math(
        "MULTIPLY", g.math("MULTIPLY", g.step(edge, 0.012, 0.11), g.step(cavity, 0.45, 0.85)), g.step(wide, 0.34, 0.66))
    broken = g.math("ADD", exposed, g.math("MULTIPLY", g.math("SUBTRACT", grit, 0.5), 3.4))
    broken = g.math("ADD", broken, g.math("MULTIPLY", g.math("SUBTRACT", fine, 0.5), 1.4))
    limit = 1.55 - 1.0 * wear
    primer, chip = g.step(broken, limit - 0.10, limit), g.step(broken, limit + 0.04, limit + 0.10)
    line = g.noise(g.stretch(p, (5 * scale, 190 * scale, 6 * scale), (0.5, 0.3, 0.9)), 1.0, 2.0, 0.5)
    scratch = g.math(
        "MULTIPLY", g.math("MULTIPLY", g.step(line, 0.69, 0.73), g.step(wide, 0.48, 0.60)), 0.8 * min(1.0, wear * 1.4))
    # Mugre: rincones, chorreras verticales y un velo general desparejo.
    drips = g.noise(g.stretch(p, (46 * scale, 46 * scale, 2.6 * scale)), 1.0, 4.0, 0.6)
    corners = g.step(
        g.math("ADD", g.math("SUBTRACT", 1.0, cavity), g.math("MULTIPLY", g.math("SUBTRACT", grit, 0.5), 0.8)), 0.08,
        0.55)
    veil = g.math(
        "MULTIPLY", g.step(g.math("ADD", drips, g.math("MULTIPLY", g.math("SUBTRACT", wide, 0.5), 0.9)), 0.46, 0.80),
        0.55)
    soiled = g.math("MULTIPLY", g.math("MAXIMUM", corners, veil), dirt)

    base = g.shade(
        (*rgb(color), 1),
        g.math(
            "ADD", 1.0,
            g.math(
                "ADD", g.math("MULTIPLY", g.math("SUBTRACT", wide, 0.5), 0.42),
                g.math("MULTIPLY", g.math("SUBTRACT", fine, 0.5), 0.14))))
    level = g.math("ADD", rough, g.math("ADD", g.math("MULTIPLY", g.math("SUBTRACT", wide, 0.5), 0.34),
                                        g.math("MULTIPLY", g.math("SUBTRACT", grit, 0.5), 0.20)))
    shine = g.math("ADD", metal, 0.0)
    if wear > 0:
        dark = tuple(c * 0.30 for c in rgb(color))
        base = g.blend(primer, base, (*dark, 1))
        base = g.blend(scratch, base, (*rgb(bare), 1))
        base = g.blend(chip, base, (*rgb(bare), 1))
        level = g.mix(chip, level, 0.40)
        shine = g.mix(g.math("MAXIMUM", chip, scratch), shine, 0.95)
    base = g.blend(soiled, base, (*rgb(soil), 1))
    level = g.math("ADD", level, g.math("MULTIPLY", soiled, 0.30), clamp=True)
    shine = g.math("MULTIPLY", shine, g.math("SUBTRACT", 1.0, g.math("MULTIPLY", soiled, 0.75)), clamp=True)

    # Microrrelieve según el acabado, en metros.
    if grain == "steel":
        height = g.math(
            "MULTIPLY", g.noise(g.stretch(p, (14 * scale, 14 * scale, 460 * scale)), 1.0, 3.0, 0.6), 0.00008)
    elif grain == "rubber":
        height = g.math("MULTIPLY", g.noise(p, 520 * scale, 2.0, 0.5), 0.00026 / scale)
    elif grain == "cloth":
        rows = g.noise(g.stretch(p, (900 * scale, 160 * scale, 900 * scale)), 1.0, 1.0, 0.4)
        cols = g.noise(g.stretch(p, (160 * scale, 900 * scale, 160 * scale)), 1.0, 1.0, 0.4)
        height = g.math("MULTIPLY", g.math("MAXIMUM", rows, cols), 0.0007 / scale)
    elif grain == "none":
        height = g.math("MULTIPLY", 0.0, 0.0)
    else:
        height = g.math("MULTIPLY", g.noise(p, 300 * scale, 3.0, 0.55), 0.00010 / scale)
    if folds > 0:
        waves = g.noise(g.stretch(p, (11 * scale, 5 * scale, 17 * scale), (0.6, 0.2, 0.4)), 1.0, 3.0, 0.45)
        ridge = g.math(
            "SUBTRACT", 1.0, g.math("MULTIPLY", g.math("ABSOLUTE", g.math("SUBTRACT", waves, 0.5)), 4.0), clamp=True)
        height = g.math("ADD", height, g.math("MULTIPLY", ridge, folds))
    if wear > 0:
        height = g.math("SUBTRACT", height, g.math("MULTIPLY", g.math("MAXIMUM", chip, scratch), 0.00022 / scale))
    if holes > 0:
        # Tresbolillo: dos rejillas corridas medio paso, y se queda con el agujero más cercano.
        axes = g.node("SeparateXYZ", {"Vector": p})
        u, v = (g.math("DIVIDE", g.out(axes, axis), holes) for axis in ("X", "Z"))
        near = []
        for shift in (0.0, 0.5):
            du = g.math("SUBTRACT", g.math("FRACT", g.math("ADD", u, shift)), 0.5)
            dv = g.math(
                "MULTIPLY", g.math("SUBTRACT", g.math("FRACT", g.math("ADD", g.math("DIVIDE", v, 1.732), shift)), 0.5),
                1.732)
            near.append(g.math("SQRT", g.math("ADD", g.math("MULTIPLY", du, du), g.math("MULTIPLY", dv, dv))))
        solid = g.step(g.math("MINIMUM", *near), 0.27, 0.36)
        base = g.shade(base, g.mix(solid, 0.05, 1.0))
        shine = g.math("MULTIPLY", shine, solid)
        height = g.math("ADD", height, g.math("MULTIPLY", solid, 0.0012))
    bumped = g.node("Bump", {"Strength": 1.0, "Distance": 1.0, "Height": height, "Normal": rounded}).outputs[0]

    shader = g.node("BsdfPrincipled", {"Base Color": base, "Roughness": level, "Metallic": shine, "Normal": bumped})
    pack = g.node("CombineColor", {"Red": cavity, "Green": level, "Blue": shine}).outputs[0]
    g.node("OutputMaterial", {"Surface": shader.outputs[0]})
    mat["bp_base"], mat["bp_orm"] = _tag(g, base, "color"), _tag(g, pack, "orm")
    mat["bp_shader"] = shader.name
    mat.diffuse_color = (*rgb(color), 1)
    return mat


def _tag(g, socket, label):
    """Emisor que saca un canal suelto; el horneado conecta el que necesita."""
    node = g.node("Emission", {"Color": socket})
    node.label = label
    return node.name


def _route(materials, key):
    for mat in materials:
        tree = mat.node_tree
        target = next(n for n in tree.nodes if n.bl_idname == "ShaderNodeOutputMaterial")
        tree.links.new(tree.nodes[mat[key]].outputs[0], target.inputs[0])


# ------------------------------------------------------------------ atlas


def _mesh_of(obj, graph):
    """Copia evaluada de una pieza, con normales de esquina y sin modificadores."""
    evaluated = obj.evaluated_get(graph)
    mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=graph)
    normals = [tuple(n.vector) for n in mesh.corner_normals]
    return mesh, normals


def _assemble(name, parts, finishes=None):
    """Une mallas desplazadas en un solo objeto. `parts` es [(malla, normales, matriz, clave)]."""
    verts, faces, normals, mats, seams, owner = [], [], [], [], [], []
    joined = bpy.data.meshes.new(name)
    slots = {}
    for mesh, corner, matrix, key in parts:
        base = len(verts)
        spin = matrix.to_3x3()
        verts.extend(matrix @ v.co for v in mesh.vertices)
        for polygon in mesh.polygons:
            faces.append(tuple(base + i for i in polygon.vertices))
            source = mesh.materials[polygon.material_index]
            target = finishes[source.name] if finishes else source
            if target.name not in slots:
                slots[target.name] = len(slots)
                joined.materials.append(target)
            mats.append(slots[target.name])
            owner.append(key)
            normals.extend(tuple((spin @ Vector(corner[i])).normalized()) for i in polygon.loop_indices)
        seams.extend(frozenset(base + i for i in e.vertices) for e in mesh.edges if e.use_seam)
    joined.from_pydata(verts, [], faces)
    for polygon, slot in zip(joined.polygons, mats):
        polygon.material_index = slot
    cuts = set(seams)
    for edge in joined.edges:
        edge.use_seam = frozenset(edge.vertices) in cuts
    joined.shade_smooth()
    joined.normals_split_custom_set(normals)
    obj = bpy.data.objects.new(name, joined)
    bpy.context.scene.collection.objects.link(obj)
    return obj, owner


def _only(active, *others):
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    for obj in (*others, active):
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


def _unwrap(obj, owner, density, margin, organic=()):
    """Desenvuelve por costuras, empareja la densidad, sube la de las piezas pedidas y empaqueta.

    Las piezas de `organic` no traen costuras: van por proyección automática.
    """
    obj.data.uv_layers.new(name="Atlas")
    _only(obj)
    for soft in (False, True):
        chosen = [owner[p.index] in organic for p in obj.data.polygons]
        if soft not in chosen:
            continue
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_mode(type="FACE")
        bpy.ops.mesh.select_all(action="DESELECT")
        bpy.ops.object.mode_set(mode="OBJECT")
        obj.data.polygons.foreach_set("select", [c == soft for c in chosen])
        bpy.ops.object.mode_set(mode="EDIT")
        if soft:
            bpy.ops.uv.smart_project(angle_limit=math.radians(72), island_margin=0.0, area_weight=0.2)
        else:
            bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.0)
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    layer = obj.data.uv_layers["Atlas"].uv
    for polygon in obj.data.polygons:
        factor = density.get(owner[polygon.index], 1.0)
        if factor != 1.0:
            for loop in polygon.loop_indices:
                layer[loop].vector = layer[loop].vector * factor
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def _image(name, size, linear):
    old = bpy.data.images.get(name)
    if old:
        bpy.data.images.remove(old)
    image = bpy.data.images.new(name, size, size, alpha=False, float_buffer=False)
    image.colorspace_settings.name = "Non-Color" if linear else "sRGB"
    return image


def atlas(family, pieces, details, finishes, folder, size=1024, cage=0.012, samples=48, margin=0.004):
    """Hornea `<familia>_{color,normal,orm}.png` y devuelve las UV por pieza.

    `finishes` traduce el material de cada cara del low al material de horneado.
    """
    scene = bpy.context.scene
    graph = bpy.context.evaluated_depsgraph_get()
    unique = [o for o in pieces if not o.get("bp_twin")]
    grid = math.ceil(math.sqrt(len(unique)))
    low_parts, high_parts, temp = [], [], []
    ranges = {}
    at = 0
    for i, obj in enumerate(unique):
        shift = Vector(((i % grid) * SPACING, (i // grid) * SPACING, 0)) - obj.matrix_world.translation
        matrix = obj.matrix_world.copy()
        matrix.translation = matrix.translation + shift
        mesh, normals = _mesh_of(obj, graph)
        temp.append(mesh)
        low_parts.append((mesh, normals, matrix, obj.name))
        high_parts.append((mesh, normals, matrix, obj.name))
        ranges[obj.name] = (at, len(mesh.loops))
        at += len(mesh.loops)
        for extra in (d for d in details if d["bp_host"] == obj.name):
            extra_mesh, extra_normals = _mesh_of(extra, graph)
            temp.append(extra_mesh)
            moved = extra.matrix_world.copy()
            moved.translation = moved.translation + shift
            high_parts.append((extra_mesh, extra_normals, moved, obj.name))
    low, owner = _assemble(f"{family}.low", low_parts)
    high, _ = _assemble(f"{family}.high", high_parts, finishes)
    _unwrap(
        low, owner, {o.name: o.get("bp_texels", 1.0) for o in unique}, margin,
        {o.name for o in unique if o.get("bp_smart")})

    # Hornear exige una imagen activa en el material del destino.
    target = bpy.data.materials.new(f"{family}.target")
    node = target.node_tree.nodes.new("ShaderNodeTexImage")
    target.node_tree.nodes.active = node
    low.data.materials.clear()
    low.data.materials.append(target)
    for polygon in low.data.polygons:
        polygon.material_index = 0

    hidden = [o for o in scene.objects if not o.hide_render and o not in (low, high)]
    for obj in hidden:
        obj.hide_render = True
    engine = scene.render.engine
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.cage_extrusion = cage
    scene.render.bake.max_ray_distance = 0
    scene.render.bake.margin = max(4, size // 128)
    scene.render.bake.margin_type = "EXTEND"
    os.makedirs(folder, exist_ok=True)
    used = [m for m in high.data.materials if m]
    try:
        for suffix, kind, key, linear in (("color", "EMIT", "bp_base", False), ("orm", "EMIT", "bp_orm", True),
                                          ("normal", "NORMAL", "bp_shader", True)):
            _route(used, key)
            image = _image(f"{family}_{suffix}", size, linear)
            node.image = image
            _only(low, high)
            bpy.ops.object.bake(type=kind)
            image.filepath_raw = os.path.join(folder, f"{family}_{suffix}.png")
            image.file_format = "PNG"
            image.save()
    finally:
        _route(used, "bp_shader")
        scene.render.engine = engine
        for obj in hidden:
            obj.hide_render = False

    coords = [tuple(c.vector) for c in low.data.uv_layers["Atlas"].uv]
    uvs = {name: coords[start:start + count] for name, (start, count) in ranges.items()}
    for obj in pieces:
        twin = obj.get("bp_twin")
        if twin:
            uvs[obj.name] = _mirror_loops(obj, uvs[twin], graph)
    for obj in (low, high):
        data = obj.data
        bpy.data.objects.remove(obj)
        bpy.data.meshes.remove(data)
    for mesh in temp:
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)
    bpy.data.materials.remove(target)
    return uvs


def _mirror_loops(obj, source, graph):
    """El espejo tiene las mismas caras con las esquinas al revés: se leen de atrás para adelante."""
    evaluated = obj.evaluated_get(graph)
    mesh = evaluated.to_mesh()
    out = [None] * len(mesh.loops)
    for polygon in mesh.polygons:
        loops = list(polygon.loop_indices)
        for i, loop in enumerate(loops):
            out[loop] = source[loops[len(loops) - 1 - i]]
    evaluated.to_mesh_clear()
    return out
