"""Construye los modelos, hornea sus atlas y exporta todo lo que usa el juego.

    blender --background --python art/blender/build.py -- robots weapons props
    blender --background --python art/blender/build.py -- --draft      (atlas a 512, rápido)

Desde un Blender abierto: `import build; build.run(["robots"])`. Sin familias, las hace todas.
"""

import json
import os
import sys
import tempfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import bpy  # noqa: E402

import bake  # noqa: E402
import export  # noqa: E402
import hands  # noqa: E402
import props  # noqa: E402
import robots  # noqa: E402
import stage  # noqa: E402
import weapons  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(HERE))
MODELS = os.path.join(ROOT, "src", "render", "models")
TEXTURES = os.path.join(ROOT, "public", "assets", "textures", "models")
BLEND = os.path.join(HERE, "breach-models.blend")
# Los archivos de public/assets se sirven con caché de un año: la versión en la URL evita que un horneado
# nuevo se mezcle con UV viejas.
VERSIONS = os.path.join(MODELS, "atlas.json")
# Calidad WebP por canal: las normales pierden forma antes que el color.
QUALITY = {"color": 84, "orm": 86, "normal": 93}


def _meshes(models):
    objects = [o for m in models for o in m.collection.objects if o.type == "MESH"]
    return [o for o in objects if not o.get("bp_host")], [o for o in objects if o.get("bp_host")]


def _game_matrix(matrix):
    return [round(matrix[row][col], 6) for col in range(4) for row in range(4)]


def _stamp(family):
    """Anota la versión del atlas de una familia a partir de sus tres archivos."""
    versions = {}
    if os.path.exists(VERSIONS):
        with open(VERSIONS, encoding="utf-8") as fh:
            versions = json.load(fh)
    code = 0
    for kind in QUALITY:
        with open(os.path.join(TEXTURES, f"{family}_{kind}.webp"), "rb") as fh:
            code = zlib.crc32(fh.read(), code)
    versions[family] = f"{code:08x}"
    with open(VERSIONS, "w", encoding="utf-8") as fh:
        json.dump(dict(sorted(versions.items())), fh, indent=1)
        fh.write("\n")


def _textures(family, folder, orm_size=None):
    """PNG del horneado a WebP. El ORM puede ir a menos resolución: no lleva bordes finos."""
    os.makedirs(TEXTURES, exist_ok=True)
    sizes = {}
    for kind, quality in QUALITY.items():
        image = bpy.data.images[f"{family}_{kind}"]
        if kind == "orm" and orm_size and image.size[0] > orm_size:
            image.scale(orm_size, orm_size)
        path = os.path.join(TEXTURES, f"{family}_{kind}.webp")
        image.pixels[0]  # Sin la imagen en memoria, Blender ignora el formato y guarda un PNG con otro nombre.
        image.file_format = "WEBP"
        image.save(filepath=path, quality=quality)
        with open(path, "rb") as fh:
            if fh.read(12)[8:] != b"WEBP":
                raise RuntimeError(f"{path} no quedó en WebP")
        sizes[kind] = os.path.getsize(path)
    return sizes


def build_robots(folder, size, samples):
    models = robots.build()
    low, detail = _meshes(models.values())
    uvs = bake.atlas(
        "robots", low, detail, robots.finishes(), folder, size=min(size, 1024), cage=0.012, samples=samples)
    palette = {}
    packed = [
        export.pack(kind, _meshes([models[kind]])[0], 0.42, 0.0001, palette, uvs, moving=True) for kind in robots.KINDS]
    pivots = {
        kind: {
            part: [round(v, 4) for v in export.TO_GAME @ joint.location] for part,
            joint in model.joints.items()} for kind,
        model in models.items()}
    done = export.save(MODELS, "robots", packed, palette, {"parts": list(robots.PARTS), "pivots": pivots})
    return {**done, "textures": _textures("robots", folder)}


def build_weapons(folder, size, samples):
    gloves = hands.build()
    models = weapons.build()
    low, detail = _meshes([*models.values(), gloves])
    uvs = bake.atlas("weapons", low, detail, {**weapons.finishes(), **hands.finishes()}, folder,
                     size=size, cage=0.004, samples=samples, margin=0.0025)
    palette = {}
    packed = [export.pack(name, _meshes([model])[0], 0.05, 0.00004, palette, uvs) for name, model in models.items()]
    for name in hands.HANDS:
        own = [o for o in _meshes([gloves])[0] if o.parent == gloves.joints[name]]
        packed.append(export.pack(f"glove.{name}", own, 0.05, 0.00004, palette, uvs))
    mounts = {
        weapon: {
            side: {"mesh": f"glove.{hand}", "matrix": _game_matrix(matrix)} for side,
            (hand, matrix) in sides.items()} for weapon,
        sides in hands.MOUNTS.items()}
    done = export.save(
        MODELS, "weapons", packed, palette, None,
        {"mounts": mounts})
    return {**done, "textures": _textures("weapons", folder, orm_size=1024)}


def build_props(folder, size, samples):
    models = props.build()
    low, detail = _meshes(models.values())
    uvs = bake.atlas(
        "props", low, detail, props.finishes(), folder, size=size, cage=0.034, samples=samples, margin=0.0025)
    palette = {}
    packed = [export.pack(kind, _meshes([model])[0], 0.10, 0.0002, palette, uvs) for kind, model in models.items()]
    leds = {
        kind: [[round(x, 4), round(y, 4), round(z, 4), int(tone == "s")] for x, y, z, tone in spots] for kind,
        spots in props.LEDS.items()}
    sizes = {"rack": props.RACK, "side": props.SIDE, "roof": props.ROOF, "tower": props.TOWER}
    done = export.save(MODELS, "props", packed, palette, None, {"sizes": sizes, "leds": leds})
    return {**done, "textures": _textures("props", folder, orm_size=1024)}


FAMILIES = {"robots": build_robots, "weapons": build_weapons, "props": build_props}


def run(families=None, draft=False, save=True):
    size, samples = (512, 6) if draft else (2048, 24)
    with tempfile.TemporaryDirectory() as folder:
        report = {}
        for name in families or FAMILIES:
            report[name] = FAMILIES[name](folder, size, samples)
            _stamp(name)
    if save:
        stage.lay_out()
        bpy.ops.wm.save_as_mainfile(filepath=BLEND, compress=True, copy=not bpy.app.background)
    return report


if __name__ == "__main__":
    asked = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)
    print(run([a for a in asked if not a.startswith("--")] or None, draft="--draft" in asked))
