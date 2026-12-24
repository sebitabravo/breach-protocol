"""Kit de modelado low-poly de BREACH PROTOCOL para Blender 5.x.

Las piezas se escriben en el espacio del juego: X a la derecha, Y arriba, Z hacia el frente
del robot (las armas apuntan a -Z). `to_blender` las lleva a (X, -Z, Y), un giro puro: el
modelo queda de pie en el viewport y el sentido de las caras no cambia.
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

TO_BLENDER = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
TO_GAME = TO_BLENDER.transposed()

# Ejes del plano de sección para cada eje de extrusión.
_PLANE = {"x": (2, 1), "y": (0, 2), "z": (0, 1)}
_AXIS = {"x": 0, "y": 1, "z": 2}


def to_blender(point):
    return TO_BLENDER @ Vector(point)


# ------------------------------------------------------------------ secciones


def cut_rect(u0, u1, v0, v1, cut):
    """Rectángulo con las cuatro esquinas cortadas: las aristas impares son los cortes."""
    a, b, c, d = cut if isinstance(cut, tuple) else (cut,) * 4
    return [
        (u0 + a, v0), (u1 - b, v0), (u1, v0 + b), (u1, v1 - c),
        (u1 - c, v1), (u0 + d, v1), (u0, v1 - d), (u0, v0 + a),
    ]


def rect(u0, u1, v0, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def ngon(n, radius, u=0.0, v=0.0, turn=0.0, su=1.0, sv=1.0):
    step = 2 * math.pi / n
    return [
        (u + radius * su * math.cos(turn + i * step), v + radius * sv * math.sin(turn + i * step))
        for i in range(n)
    ]


def scaled(ring, factor, about=None):
    """Sección encogida hacia su centro: sirve para el bisel de una tapa."""
    if about is None:
        about = (sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring))
    return [(about[0] + (u - about[0]) * factor, about[1] + (v - about[1]) * factor) for u, v in ring]


# ------------------------------------------------------------------ geometría


class Geo:
    """Malla en construcción: vértices en el espacio del juego y un material por cara."""

    def __init__(self):
        self.verts = []
        self.faces = []
        self.seams = []

    def _push(self, points):
        base = len(self.verts)
        self.verts.extend(Vector(p) for p in points)
        return base

    def _outward(self, first):
        """Orienta hacia afuera las caras agregadas desde `first`, estén o no cerradas.

        `recalc_face_normals` no sirve acá: en una pieza abierta puede elegir el lado de adentro,
        y Blender dibuja las dos caras, así que el error recién se ve en el juego.
        """
        added = self.faces[first:]
        used = [self.verts[i] for loop, _ in added for i in loop]
        center = sum(used, Vector()) / len(used)
        flux = 0.0
        for loop, _ in added:
            points = [self.verts[i] for i in loop]
            middle = sum(points, Vector()) / len(points)
            area = sum(
                ((points[i] - middle).cross(points[(i + 1) % len(points)] - middle) for i in range(len(points))),
                Vector())
            flux += (middle - center).dot(area)
        if flux < 0:
            self.faces[first:] = [(tuple(reversed(loop)), mat) for loop, mat in added]
        return self

    def merge(self, other):
        base = self._push(other.verts)
        self.faces.extend((tuple(base + i for i in loop), mat) for loop, mat in other.faces)
        self.seams.extend((base + a, base + b) for a, b in other.seams)
        return self

    def transform(self, matrix):
        self.verts = [matrix @ v for v in self.verts]
        return self

    def move(self, x=0.0, y=0.0, z=0.0):
        return self.transform(Matrix.Translation((x, y, z)))

    def turn(self, degrees, axis, pivot=(0, 0, 0)):
        p = Vector(pivot)
        spin = Matrix.Rotation(math.radians(degrees), 4, axis.upper())
        return self.transform(Matrix.Translation(p) @ spin @ Matrix.Translation(-p))

    def mirrored(self):
        out = Geo()
        out.verts = [Vector((-v.x, v.y, v.z)) for v in self.verts]
        out.faces = [(tuple(reversed(loop)), mat) for loop, mat in self.faces]
        out.seams = list(self.seams)
        return out

    def _cut(self, rings, sides):
        """Costuras de un tubo: una arista a lo largo y los bordes de las dos tapas. UV en tres islas."""
        self.seams.extend((rings[j - 1], rings[j]) for j in range(1, len(rings)))
        for ring in (rings[0], rings[-1]):
            self.seams.extend((ring + i, ring + (i + 1) % sides) for i in range(sides))

    def loft(self, axis, stations, mat, edge=None, caps=(True, True)):
        """Une secciones a lo largo de un eje. Cada estación es (t, sección[, 'edge']).

        'edge' marca el tramo que llega a esa estación como bisel. Con `edge`, los cortes
        de `cut_rect` también toman ese material.
        """
        first = len(self.faces)
        w = _AXIS[axis]
        u, v = _PLANE[axis]
        rings = []
        for station in stations:
            t, ring = station[0], station[1]
            points = []
            for a, b in ring:
                p = [0.0, 0.0, 0.0]
                p[w], p[u], p[v] = t, a, b
                points.append(p)
            rings.append(self._push(points))
        n = len(stations[0][1])
        for i in range(1, len(stations)):
            bevel = len(stations[i]) > 2 and stations[i][2] == "edge"
            for k in range(n):
                m = (k + 1) % n
                cut = edge is not None and n == 8 and k % 2 == 1
                loop = (rings[i - 1] + k, rings[i - 1] + m, rings[i] + m, rings[i] + k)
                self.faces.append((loop, edge if edge and (bevel or cut) else mat))
        self._cut(rings, n)
        if caps[0]:
            self.faces.append((tuple(range(rings[0] + n - 1, rings[0] - 1, -1)), mat))
        if caps[1]:
            self.faces.append((tuple(range(rings[-1], rings[-1] + n)), mat))
        return self._outward(first)

    def block(self, axis, t0, t1, ring, mat, edge=None, bevel=0.0, caps=(True, True)):
        """Extrusión recta con bisel opcional en las dos tapas."""
        if bevel <= 0:
            return self.loft(axis, [(t0, ring), (t1, ring)], mat, edge, caps)
        us = [p[0] for p in ring]
        vs = [p[1] for p in ring]
        span = min(max(us) - min(us), max(vs) - min(vs))
        inner = scaled(ring, max(0.2, 1 - 2 * bevel / span))
        s = 1 if t1 > t0 else -1
        return self.loft(axis, [
            (t0, inner), (t0 + s * bevel, ring, "edge"), (t1 - s * bevel, ring), (t1, inner, "edge"),
        ], mat, edge, caps)

    def box(self, center, size, mat, skip=""):
        """Caja plana. `skip` omite caras que nadie ve: combinación de L R B T K F."""
        first = len(self.faces)
        x, y, z = center
        a, b, c = size[0] / 2, size[1] / 2, size[2] / 2
        base = self._push([(x + i * a, y + j * b, z + k * c) for k in (-1, 1) for j in (-1, 1) for i in (-1, 1)])
        sides = {
            "L": (0, 4, 6, 2), "R": (1, 3, 7, 5), "B": (0, 1, 5, 4),
            "T": (2, 6, 7, 3), "K": (0, 2, 3, 1), "F": (4, 5, 7, 6),
        }
        self.faces.extend((tuple(base + i for i in loop), mat) for key, loop in sides.items() if key not in skip)
        rims = ((0, 1), (1, 5), (5, 4), (4, 0), (2, 3), (3, 7), (7, 6), (6, 2), (0, 2))
        self.seams.extend((base + i, base + j) for i, j in rims)
        return self._outward(first)

    def rod(self, start, end, r0, mat, r1=None, sides=8, caps=(True, True), edge=None, bevel=0.0, turn=0.0):
        """Cilindro o cono entre dos puntos, con bisel opcional en las puntas."""
        first = len(self.faces)
        a, b = Vector(start), Vector(end)
        along = (b - a).normalized()
        side = along.orthogonal().normalized()
        up = along.cross(side)
        r1 = r0 if r1 is None else r1
        length = (b - a).length
        cuts = [(0.0, r0), (length, r1)] if bevel <= 0 else [
            (0.0, r0 - bevel), (bevel, r0), (length - bevel, r1), (length, r1 - bevel)]
        rings = []
        for t, r in cuts:
            rings.append(self._push(
                a + along * t + (side * math.cos(turn + i * 2 * math.pi / sides)
                                 + up * math.sin(turn + i * 2 * math.pi / sides)) * r
                for i in range(sides)))
        for j in range(1, len(rings)):
            slope = bevel > 0 and j != 2
            for i in range(sides):
                k = (i + 1) % sides
                self.faces.append(((rings[j - 1] + i, rings[j - 1] + k, rings[j] + k, rings[j] + i),
                                   edge if edge and slope else mat))
        self._cut(rings, sides)
        if caps[0]:
            self.faces.append((tuple(range(rings[0] + sides - 1, rings[0] - 1, -1)), mat))
        if caps[1]:
            self.faces.append((tuple(range(rings[-1], rings[-1] + sides)), mat))
        return self._outward(first)

    def lathe(self, center, axis, profile, mat, sides=12, edge=None, caps=(True, True)):
        """Revolución: perfil de (radio, avance[, 'edge']) sobre un eje del juego."""
        first = len(self.faces)
        w = _AXIS[axis]
        u, v = _PLANE[axis]
        rings = []
        for step in profile:
            points = []
            for a, b in ngon(sides, step[0], turn=math.pi / sides):
                p = list(center)
                p[w] += step[1]
                p[u] += a
                p[v] += b
                points.append(p)
            rings.append(self._push(points))
        for j in range(1, len(rings)):
            bevel = len(profile[j]) > 2 and edge
            for i in range(sides):
                k = (i + 1) % sides
                self.faces.append(
                    ((rings[j - 1] + i, rings[j - 1] + k, rings[j] + k, rings[j] + i), edge if bevel else mat))
        self._cut(rings, sides)
        if caps[0]:
            self.faces.append((tuple(range(rings[0] + sides - 1, rings[0] - 1, -1)), mat))
        if caps[1]:
            self.faces.append((tuple(range(rings[-1], rings[-1] + sides)), mat))
        return self._outward(first)

    def tube(self, points, radius, mat, sides=6, caps=(True, True), wobble=None):
        """Sección redonda que sigue una polilínea. `radius` puede ser una lista: cables, mangas.

        `wobble(anillo, lado)` multiplica el radio de cada vértice: arrugas y holguras.
        """
        first = len(self.faces)
        path = [Vector(p) for p in points]
        thick = radius if isinstance(radius, (list, tuple)) else [radius] * len(path)
        rings = []
        normal = None
        for i, p in enumerate(path):
            ahead = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
            ahead.normalize()
            normal = ahead.orthogonal() if normal is None else normal - ahead * normal.dot(ahead)
            normal.normalize()
            other = ahead.cross(normal)
            rings.append(self._push(
                p + (normal * math.cos(k * 2 * math.pi / sides) + other * math.sin(k * 2 * math.pi / sides)) * thick[i]
                * (wobble(i, k) if wobble else 1.0) for k in range(sides)))
        for j in range(1, len(rings)):
            for i in range(sides):
                k = (i + 1) % sides
                self.faces.append(((rings[j - 1] + i, rings[j - 1] + k, rings[j] + k, rings[j] + i), mat))
        self._cut(rings, sides)
        if caps[0]:
            self.faces.append((tuple(range(rings[0] + sides - 1, rings[0] - 1, -1)), mat))
        if caps[1]:
            self.faces.append((tuple(range(rings[-1], rings[-1] + sides)), mat))
        return self._outward(first)

    def plate(self, points, height, inset, mat, edge=None, base=0.0):
        """Placa con bisel apoyada sobre una superficie: sin cara trasera, que nunca se ve.

        `points` va en sentido antihorario mirando desde afuera.
        """
        loop = [Vector(p) for p in points]
        n = len(loop)
        center = sum(loop, Vector()) / n
        normal = sum(((loop[i] - center).cross(loop[(i + 1) % n] - center) for i in range(n)), Vector()).normalized()
        low = [p + normal * base for p in loop]
        high = []
        for i, p in enumerate(loop):
            back = (loop[i - 1] - p).normalized()
            ahead = (loop[(i + 1) % n] - p).normalized()
            half = math.acos(max(-1.0, min(1.0, back.dot(ahead)))) / 2
            inward = (back + ahead).normalized() if half < math.pi / 2 - 1e-3 else normal.cross(ahead)
            high.append(p + inward * (inset / max(0.2, math.sin(half))) + normal * (base + height))
        a, b = self._push(low), self._push(high)
        for i in range(n):
            k = (i + 1) % n
            self.faces.append(((a + i, a + k, b + k, b + i), edge or mat))
        self.faces.append((tuple(range(b, b + n)), mat))
        return self

    def disc(self, center, normal, radius, sides, height, inset, mat, edge=None, turn=0.0, base=0.0):
        """Placa de polígono regular: tornillos, lentes, tapas."""
        n = Vector(normal).normalized()
        side = n.orthogonal().normalized()
        up = n.cross(side)
        c = Vector(center)
        return self.plate([
            c + (
                side * math.cos(
                    turn + i * 2 * math.pi / sides) + up * math.sin(turn + i * 2 * math.pi / sides)) * radius
            for i in range(sides)
        ], height, inset, mat, edge, base)


class Patch:
    """Cuadrilátero de una superficie: ubica detalles con (u, v) de 0 a 1 en vez de coordenadas sueltas.

    Las esquinas van abajo-izquierda, abajo-derecha, arriba-derecha, arriba-izquierda, vistas desde afuera.
    """

    def __init__(self, corners, lift=0.0):
        self.corners = [Vector(c) for c in corners]
        a, b, c, d = self.corners
        self.normal = (c - a).cross(d - b).normalized()
        self.right = ((b - a) + (c - d)).normalized()
        self.up = self.normal.cross(self.right)
        self.lift = lift

    def at(self, u, v):
        a, b, c, d = self.corners
        return a.lerp(b, u).lerp(d.lerp(c, u), v) + self.normal * self.lift

    def bolts(self, spots, radius, mat, hollow):
        geo = Geo()
        for u, v in spots:
            geo.merge(bolt(self.at(u, v), self.normal, radius, mat, hollow))
        return geo

    def seam(self, spots, width, mat):
        return groove([self.at(u, v) for u, v in spots], self.normal, width, mat)

    def vent(self, u, v, width, height, count, dark, light):
        return slats(self.at(u, v), self.normal, self.right, width, height, count, dark, light)

    def paint(self, spots, mat):
        """Mancha plana de pintura: solo cambia el color del horneado."""
        geo = Geo()
        base = geo._push(self.at(u, v) + self.normal * 0.0004 for u, v in spots)
        geo.faces.append((tuple(range(base, base + len(spots))), mat))
        return geo


def groove(points, normal, width, mat, lift=0.0006, depth=0.0014):
    """Junta entre placas. Flota sobre la superficie: al hornear solo importan sus normales."""
    geo = Geo()
    up = Vector(normal).normalized()
    path = [Vector(p) for p in points]
    for a, b in zip(path, path[1:]):
        side = (b - a).cross(up).normalized() * width / 2
        base = geo._push([a - side + up * (lift + depth), b - side + up * (lift + depth), b + up * lift,
                          a + up * lift, a + side + up * (lift + depth), b + side + up * (lift + depth)])
        geo.faces.append(((base, base + 3, base + 2, base + 1), mat))
        geo.faces.append(((base + 3, base + 4, base + 5, base + 2), mat))
    for i, (loop, name) in enumerate(geo.faces):
        a, b, c = (geo.verts[k] for k in loop[:3])
        if (b - a).cross(c - a).dot(up) < 0:
            geo.faces[i] = (tuple(reversed(loop)), name)
    return geo


def bolt(center, normal, radius, mat, hollow):
    """Tornillo avellanado con hueco hexagonal."""
    n = Vector(normal).normalized()
    geo = Geo().disc(center, n, radius, 14, radius * 0.34, radius * 0.22, mat, base=0.0002)
    return geo.merge(Geo().disc(Vector(center) + n * radius * 0.345, n, radius * 0.50, 6, 0.0001, 0.0001, hollow))


def slats(center, normal, along, width, height, count, dark, light):
    """Rejilla: ranuras oscuras con su labio iluminado."""
    n, u = Vector(normal).normalized(), Vector(along).normalized()
    v = n.cross(u)
    c = Vector(center)
    geo = Geo()
    step = height / count
    for i in range(count):
        mid = c + v * ((i + 0.5) * step - height / 2)
        half, low = u * width / 2, v * step * 0.30
        geo.plate(
            [mid - half - low, mid + half - low, mid + half + low, mid - half + low], 0.0004, 0.0003, dark, base=0.0003)
        lip = mid - low * 1.7
        geo.plate([lip - half - low * 0.35, lip + half - low * 0.35, lip + half + low * 0.35, lip - half + low * 0.35],
                  0.0012, 0.0008, light, base=0.0003)
    return geo


# ------------------------------------------------------------------ materiales


def linear(channel):
    return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4


def rgb(hex_color):
    return tuple(linear(((hex_color >> shift) & 255) / 255) for shift in (16, 8, 0))


def material(name, color, roughness, metalness, glow=0.0, texels=1.0):
    """Material PBR cuyo color, rugosidad y metalicidad lee el exportador por vértice.

    `texels` es la densidad relativa que merecen sus piezas en el atlas.
    """
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    # El nombre del nodo cambia con el idioma de la interfaz; el tipo no.
    shader = next(n for n in mat.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
    shader.inputs["Base Color"].default_value = (*rgb(color), 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metalness
    shader.inputs["Emission Color"].default_value = (*rgb(color), 1)
    shader.inputs["Emission Strength"].default_value = glow
    mat.diffuse_color = (*rgb(color), 1)
    mat.metallic = metalness
    mat.roughness = roughness
    mat["bp_color"] = color
    mat["bp_glow"] = 1 if glow > 0 else 0
    mat["bp_texels"] = texels
    return mat


# ------------------------------------------------------------------ escena


def fresh_collection(name):
    """Colección vacía: rehacer un modelo no deja copias del anterior."""
    old = bpy.data.collections.get(name)
    if old:
        for obj in list(old.all_objects):
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if data and data.users == 0 and isinstance(data, bpy.types.Mesh):
                bpy.data.meshes.remove(data)
        bpy.data.collections.remove(old)
    made = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(made)
    return made


class Model:
    """Colección con articulaciones (empties) y piezas colgadas de ellas."""

    def __init__(self, name, at=(0, 0, 0)):
        self.name = name
        self.collection = fresh_collection(name)
        self.root = self._empty(name, at, None, 0.12)
        self.joints = {}

    def _empty(self, name, at, parent, size):
        obj = bpy.data.objects.new(name, None)
        obj.empty_display_type = "ARROWS"
        obj.empty_display_size = size
        obj.location = to_blender(at)
        obj.parent = parent
        self.collection.objects.link(obj)
        return obj

    def joint(self, key, index, pivot, parent=None):
        obj = self._empty(f"{self.name}.{key}", pivot, self.joints[parent] if parent else self.root, 0.05)
        obj["bp_part"] = index
        self.joints[key] = obj
        return obj

    def piece(self, name, joint, geo, smooth=50, weight=60, modifiers=(), twin=None, texels=1.0):
        """Crea el objeto de una pieza. Devuelve el objeto para ajustes puntuales.

        `twin` nombra la pieza de la que esta es espejo: comparten textura. `texels` sube la
        densidad de las zonas que se miran de cerca.
        """
        mesh = bpy.data.meshes.new(f"{self.name}.{name}")
        mesh.from_pydata([to_blender(v) for v in geo.verts], [], [loop for loop, _ in geo.faces])
        names = list(dict.fromkeys(mat for _, mat in geo.faces))
        for mat in names:
            mesh.materials.append(bpy.data.materials[mat])
        for polygon, (_, mat) in zip(mesh.polygons, geo.faces):
            polygon.material_index = names.index(mat)
        cuts = {frozenset(pair) for pair in geo.seams}
        for edge in mesh.edges:
            edge.use_seam = frozenset(edge.vertices) in cuts
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bm.to_mesh(mesh)
        bm.free()
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=math.radians(smooth))
        obj = bpy.data.objects.new(f"{self.name}.{name}", mesh)
        obj.parent = self.joints[joint] if joint else self.root
        main = max(names, key=lambda mat: sum(p.area for p in mesh.polygons if names[p.material_index] == mat))
        obj["bp_texels"] = texels * bpy.data.materials[main].get("bp_texels", 1.0)
        if twin:
            obj["bp_twin"] = f"{self.name}.{twin}"
        self.collection.objects.link(obj)
        for kind, settings in modifiers:
            mod = obj.modifiers.new(kind.title(), kind)
            for key, value in settings.items():
                setattr(mod, key, value)
        normals = obj.modifiers.new("Normales", "WEIGHTED_NORMAL")
        normals.keep_sharp = True
        normals.weight = weight
        return obj

    def detail(self, host, geo, smooth=40):
        """Geometría que solo se hornea sobre `host`: tornillos, juntas, marcas. No llega al juego."""
        owner = bpy.data.objects[f"{self.name}.{host}"]
        index = sum(1 for o in self.collection.objects if o.get("bp_host") == owner.name)
        obj = self.piece(f"{host}.detail{index}", None, geo, smooth=smooth)
        obj.parent = owner.parent
        obj["bp_host"] = owner.name
        return obj

    def label(self, host, text, origin, right, up, height, mat, font=None):
        """Texto estarcido sobre una pieza; se hornea en el color."""
        curve = bpy.data.curves.new("rótulo", "FONT")
        curve.body = text
        curve.size = 1.0
        curve.align_x, curve.align_y = "CENTER", "CENTER"
        if font:
            curve.font = font
        temp = bpy.data.objects.new("rótulo", curve)
        flat = bpy.data.meshes.new_from_object(temp)
        bpy.data.objects.remove(temp)
        bpy.data.curves.remove(curve)
        tall = max(v.co.y for v in flat.vertices) - min(v.co.y for v in flat.vertices)
        u, v = Vector(right).normalized(), Vector(up).normalized()
        n, k = u.cross(v), height / tall
        geo = Geo()
        geo._push(Vector(origin) + u * p.co.x * k + v * p.co.y * k + n * 0.0005 for p in flat.vertices)
        geo.faces.extend((tuple(poly.vertices), mat) for poly in flat.polygons)
        bpy.data.meshes.remove(flat)
        for i, (loop, name) in enumerate(geo.faces):
            a, b, c = (geo.verts[q] for q in loop[:3])
            if (b - a).cross(c - a).dot(n) < 0:
                geo.faces[i] = (tuple(reversed(loop)), name)
        return self.detail(host, geo)
