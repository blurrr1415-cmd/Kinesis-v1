# Exports the rigged athlete body used by the 3D view.
# Source: CC0 Blender Studio "Human Base Meshes" v1.4.1 (realistic male), rigged and auto-weighted by
# tactical-channel/blender/mt_body.py (21 bones). Exported bare (no kit) as a smooth anatomical mannequin.
# Run: /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python tools/export_body.py
import bpy, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
TC = os.path.expanduser('~/AI/Claude/tactical-channel/blender')
sys.path.insert(0, TC)
import mt_body

LEVEL = int(os.environ.get('KINESIS_LEVEL', '1'))
OUT = os.path.join(HERE, '..', 'public', 'models', 'athlete.glb')

for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob, do_unlink=True)

body = mt_body.Body(level=LEVEL)
arm = bpy.data.objects.new('Athlete', body.rig.data)
bpy.context.scene.collection.objects.link(arm)
ob = bpy.data.objects.new('AthleteBody', body.mesh)
bpy.context.scene.collection.objects.link(ob)
ob.parent = arm
md = ob.modifiers.new('rig', 'ARMATURE'); md.object = arm
mat = bpy.data.materials.new('Skin')
body.mesh.materials.clear(); body.mesh.materials.append(mat)
for p in body.mesh.polygons: p.material_index = 0
for s in body.shells.values():
    pass  # the kit shells are not exported: only the bare body is used
for o in list(bpy.data.objects):
    if o not in (arm, ob):
        bpy.data.objects.remove(o, do_unlink=True)

for o in bpy.context.selected_objects: o.select_set(False)
arm.select_set(True); ob.select_set(True)
bpy.context.view_layer.objects.active = arm
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_skins=True,
                          export_animations=False, export_apply=False, export_normals=True,
                          export_texcoords=False, export_materials='NONE', export_yup=True)
print('EXPORTED', OUT, len(body.mesh.vertices), 'verts; joints', {k: tuple(round(c, 3) for c in v) for k, v in body.J.items() if hasattr(v, 'x')})
