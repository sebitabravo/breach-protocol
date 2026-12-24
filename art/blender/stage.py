"""Escenario de revisión: luz parecida a la de la arena y cámara para comparar modelos."""

import bpy

from breach_kit import rgb, to_blender


def _light(name, kind, at, target, energy, color, size=2.0):
    data = bpy.data.lights.get(name) or bpy.data.lights.new(name, kind)
    data.energy = energy
    data.color = rgb(color)
    if kind == "AREA":
        data.size = size
    obj = bpy.data.objects.get(name) or bpy.data.objects.new(name, data)
    if obj.name not in bpy.context.scene.collection.objects:
        bpy.context.scene.collection.objects.link(obj)
    obj.location = to_blender(at)
    obj.rotation_euler = (to_blender(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    return obj


def setup(floor=True):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    world = scene.world or bpy.data.worlds.new("Arena")
    scene.world = world
    background = next(n for n in world.node_tree.nodes if n.bl_idname == "ShaderNodeBackground")
    background.inputs["Color"].default_value = (*rgb(0x1B2A36), 1)
    background.inputs["Strength"].default_value = 0.9
    _light("Clave", "AREA", (-3.0, 4.2, 4.0), (0, 1, 0), 420, 0xDCEBFF, 2.2)
    _light("Relleno", "AREA", (4.2, 1.8, 3.2), (0, 1, 0), 90, 0xFFB071, 2.0)
    _light("Contraluz", "AREA", (1.5, 3.6, -4.0), (0, 1, 0), 360, 0x7FD8FF, 2.4)
    ground = bpy.data.objects.get("Piso")
    if floor and not ground:
        mesh = bpy.data.meshes.new("Piso")
        mesh.from_pydata([(-12, -12, 0), (12, -12, 0), (12, 12, 0), (-12, 12, 0)], [], [(0, 1, 2, 3)])
        mat = bpy.data.materials.new("stage.floor")
        shader = next(n for n in mat.node_tree.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled")
        shader.inputs["Base Color"].default_value = (*rgb(0x26323A), 1)
        shader.inputs["Roughness"].default_value = 0.7
        mesh.materials.append(mat)
        ground = bpy.data.objects.new("Piso", mesh)
        scene.collection.objects.link(ground)
    if ground:
        ground.hide_render = ground.hide_viewport = not floor


def aim(eye, target, lens=50):
    """Cámara de revisión; `eye` y `target` van en el espacio del juego."""
    scene = bpy.context.scene
    camera = bpy.data.objects.get("Revisión")
    if not camera:
        camera = bpy.data.objects.new("Revisión", bpy.data.cameras.new("Revisión"))
        scene.collection.objects.link(camera)
    camera.data.lens = lens
    camera.data.clip_start = 0.01
    camera.location = to_blender(eye)
    camera.rotation_euler = (to_blender(target) - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera


def shoot(path, eye, target, lens=50, size=(1600, 900), samples=32):
    aim(eye, target, lens)
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = samples
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


# Al hornear, las armas comparten el origen con el centinela. Se apartan recién al guardar, con todo ya exportado.
SHELF = {"PB-01": -3.4, "AR-04": -3.4, "SG-08": -3.4, "hands": -7.2}


def lay_out():
    """Deja la escena lista para abrir y mirar: familias separadas, luces y una cámara sobre robots y armas."""
    for name, shift in SHELF.items():
        collection = bpy.data.collections.get(name)
        for obj in collection.objects if collection else ():
            if obj.parent is None:
                obj.location.x += shift
    setup()
    aim(eye=(-1.4, 1.9, 7.4), target=(-1.4, 0.95, 0), lens=42)
