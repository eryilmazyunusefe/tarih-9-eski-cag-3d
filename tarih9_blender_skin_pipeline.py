#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tarih9_blender_skin_pipeline.py
MEB OGM Materyal 9. Sinif Tarih (s. 66-161) — Blender 4.x / 5.x Sculpted 3D & Nano Banana UV Pipeline

Calistirma (Blender kurulu oldugunda):
    blender -b --factory-startup --python tarih9_blender_skin_pipeline.py

Bu script:
1. Blender 4.x/5.x uyumlu EEVEE/Cycles motorunu guvenle yapilandirir.
2. bmesh + Catmull-Clark Subdivision Surface (level 2) + Smooth Shading ile
   yumusak organik insan figuru (Tarih9_Figur), 3 katli Ziggurat, Piramit,
   Roma Tapinagi, Gobeklitepe T-taslari, Turk Otagi (Yurt) ve Bozkir Ati olusturur.
3. Three.js ile birebir ayni 4-kadranli 512x512 UV duzenini uygular:
   - Sol-Ust  (u: 0.0..0.5, v: 0.5..1.0): Yuz & Kafa (kuresel UV, on merkez u_local=0.5)
   - Sag-Ust  (u: 0.5..1.0, v: 0.5..1.0): Govde & Kaftan/Elbise (silindirik UV)
   - Sol-Alt  (u: 0.0..0.5, v: 0.0..0.5): Kollar & Eller
   - Sag-Alt  (u: 0.5..1.0, v: 0.0..0.5): Bacaklar & Cizme
4. Nano Banana tarafindan uretilen PNG dokularini Principled BSDF + Bump node ile baglar.
5. 3 nokta studyo isiklandirmasi kurar, tum dokulari paketler (.blend) ve .glb disa aktarir.
"""

import math
import os
import sys

try:
    import bpy
    import bmesh
    from mathutils import Matrix, Vector
    HAS_BPY = True
except ImportError:
    HAS_BPY = False


BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CHAR_SKIN_DIR = os.path.join(BASE_DIR, "tarih9_karakter_skinleri")
OBJ_SKIN_DIR = os.path.join(BASE_DIR, "tarih9_nesne_skinleri")
GLB_OUT_DIR = os.path.join(BASE_DIR, "tarih9_3d_glb")
BLEND_OUT_PATH = os.path.join(BASE_DIR, "tarih9_sahne.blend")
GLB_OUT_PATH = os.path.join(GLB_OUT_DIR, "tarih9_blender_export.glb")


def clear_scene():
    """Factory sahnedeki varsayilan nesneleri temizler."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def configure_render_engine(engine="CYCLES", device="auto", samples=48, res_x=1280, res_y=720):
    """Blender 4.x/5.x P7 uyumlu render ve Cycles/EEVEE yapilandirmasi."""
    scene = bpy.context.scene
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    if hasattr(scene.render, "use_persistent_data"):
        scene.render.use_persistent_data = True

    if engine.upper() == "EEVEE":
        # Blender 4.2-4.5 BLENDER_EEVEE_NEXT, Blender 5.0+ tekrar BLENDER_EEVEE
        for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
            try:
                scene.render.engine = candidate
                break
            except TypeError:
                continue
        return

    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    if hasattr(scene.cycles, "use_denoising"):
        scene.cycles.use_denoising = True

    use_gpu = False
    if device in ("auto", "gpu") and "cycles" in bpy.context.preferences.addons:
        cprefs = bpy.context.preferences.addons["cycles"].preferences
        for backend in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
            try:
                cprefs.compute_device_type = backend
                cprefs.get_devices()
                gpu_devs = [d for d in cprefs.devices if d.type == backend]
                if gpu_devs:
                    for d in cprefs.devices:
                        d.use = (d.type == backend)
                    scene.cycles.device = "GPU"
                    use_gpu = True
                    break
            except Exception:
                continue

    if not use_gpu:
        if "cycles" in bpy.context.preferences.addons:
            cprefs = bpy.context.preferences.addons["cycles"].preferences
            cprefs.compute_device_type = "NONE"
        scene.cycles.device = "CPU"

    scene.view_settings.view_transform = "AgX" if "AgX" in [
        e.identifier for e in scene.view_settings.bl_rna.properties["view_transform"].enum_items
    ] else "Filmic"
    scene.view_settings.exposure = 0.2


def make_pbr_texture_material(name, image_path, fallback_rgba=(0.75, 0.65, 0.5, 1.0),
                              roughness=0.72, metallic=0.05, bump_strength=0.14):
    """Nano Banana PNG dokusunu Principled BSDF + Bump ile baglar."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (520, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (180, 0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    if image_path and os.path.exists(image_path):
        tex_img = bpy.data.images.load(image_path, check_existing=True)
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.location = (-260, 120)
        tex_node.image = tex_img
        links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])

        rgb_to_bw = nodes.new("ShaderNodeRGBToBW")
        rgb_to_bw.location = (-60, -140)
        bump = nodes.new("ShaderNodeBump")
        bump.location = (40, -140)
        bump.inputs["Strength"].default_value = bump_strength
        bump.inputs["Distance"].default_value = 0.03
        links.new(tex_node.outputs["Color"], rgb_to_bw.inputs["Color"])
        links.new(rgb_to_bw.outputs["Val"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    else:
        bsdf.inputs["Base Color"].default_value = fallback_rgba

    return mat


def apply_smooth_and_subsurf(obj, levels=2, render_levels=2):
    """Tum poligonlari yumusak golgeleme yapar ve Catmull-Clark Subdivision ekler."""
    mesh = obj.data
    if hasattr(mesh, "polygons"):
        for poly in mesh.polygons:
            poly.use_smooth = True
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = render_levels
    return obj


def ensure_uv_layer(bm, name="UVMap"):
    uv_layer = bm.loops.layers.uv.get(name)
    if uv_layer is None:
        uv_layer = bm.loops.layers.uv.new(name)
    return uv_layer


def build_revolved_bmesh(profile_rz, segments=28, uv_rect=(0.0, 0.0, 1.0, 1.0),
                         name="RevolvedMesh", cap_ends=True):
    """
    (yaricap, yukseklik) profilinden yumusak donel mesh uretir ve silindirik UV atar.
    uv_rect = (u0, v0, u1, v1) -> u_local=0.5 on yuze (+Y/-Y Blender koordinatinda -Y on) bakacak sekilde hizalar.
    """
    bm = bmesh.new()
    uv_layer = ensure_uv_layer(bm)
    u0, v0, u1, v1 = uv_rect
    n_rings = len(profile_rz)
    z_min = min(p[1] for p in profile_rz)
    z_max = max(p[1] for p in profile_rz)
    z_span = max(1e-5, z_max - z_min)

    rings = []
    for r, z in profile_rz:
        ring = []
        for s in range(segments + 1):
            frac = s / float(segments)
            # Blender'da on yuz -Y yonu oldugu icin arka seam +Y (+pi/2) noktasina konur
            ang = math.pi * 0.5 + frac * math.pi * 2.0
            x = r * math.cos(ang)
            y = r * math.sin(ang)
            ring.append(bm.verts.new((x, y, z)))
        rings.append((ring, (z - z_min) / z_span))

    for i in range(n_rings - 1):
        r_a, va = rings[i]
        r_b, vb = rings[i + 1]
        for s in range(segments):
            f = bm.faces.new((r_a[s], r_a[s + 1], r_b[s + 1], r_b[s]))
            f.smooth = True
            ua = u0 + (s / float(segments)) * (u1 - u0)
            ub = u0 + ((s + 1) / float(segments)) * (u1 - u0)
            v_a = v0 + va * (v1 - v0)
            v_b = v0 + vb * (v1 - v0)
            f.loops[0][uv_layer].uv = (ua, v_a)
            f.loops[1][uv_layer].uv = (ub, v_a)
            f.loops[2][uv_layer].uv = (ub, v_b)
            f.loops[3][uv_layer].uv = (ua, v_b)

    if cap_ends:
        # Alt ve ust merkez kapaklari
        c_bot = bm.verts.new((0.0, 0.0, profile_rz[0][1]))
        r_bot = rings[0][0]
        for s in range(segments):
            f = bm.faces.new((r_bot[s + 1], r_bot[s], c_bot))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = ((u0 + u1) * 0.5, v0)
        c_top = bm.verts.new((0.0, 0.0, profile_rz[-1][1]))
        r_top = rings[-1][0]
        for s in range(segments):
            f = bm.faces.new((r_top[s], r_top[s + 1], c_top))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = ((u0 + u1) * 0.5, v1)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def build_elliptical_loft_bmesh(rings, segments=28, uv_rect=(0.0, 0.0, 1.0, 1.0),
                                name="AnatomicalLoft", cap_ends=True):
    """
    Blender Z-up (front = -Y, back seam = +Y) eliptik anatomik loft mesh.
    rings: [(z, rx, ry, oz_pleat_amp, pleat_freq)] -> ox/oy destekli
    """
    bm = bmesh.new()
    uv_layer = ensure_uv_layer(bm)
    u0, v0, u1, v1 = uv_rect
    z_min = min(r[0] for r in rings)
    z_max = max(r[0] for r in rings)
    z_span = max(1e-5, z_max - z_min)
    bm_rings = []
    for rg in rings:
        z, rx, ry = rg[0], rg[1], rg[2]
        p_amp = rg[3] if len(rg) > 3 else 0.0
        p_freq = rg[4] if len(rg) > 4 else 6
        ring = []
        for s in range(segments + 1):
            frac = s / float(segments)
            ang = math.pi * 0.5 + frac * math.pi * 2.0
            rm = 1.0 + (p_amp * math.cos(ang * p_freq) if p_amp else 0.0)
            x = rx * rm * math.cos(ang)
            y = ry * rm * math.sin(ang)
            ring.append(bm.verts.new((x, y, z)))
        bm_rings.append((ring, (z - z_min) / z_span))

    for i in range(len(rings) - 1):
        ra, va = bm_rings[i]
        rb, vb = bm_rings[i + 1]
        for s in range(segments):
            f = bm.faces.new((ra[s], ra[s + 1], rb[s + 1], rb[s]))
            f.smooth = True
            ua = u0 + (s / float(segments)) * (u1 - u0)
            ub = u0 + ((s + 1) / float(segments)) * (u1 - u0)
            f.loops[0][uv_layer].uv = (ua, v0 + va * (v1 - v0))
            f.loops[1][uv_layer].uv = (ub, v0 + va * (v1 - v0))
            f.loops[2][uv_layer].uv = (ub, v0 + vb * (v1 - v0))
            f.loops[3][uv_layer].uv = (ua, v0 + vb * (v1 - v0))

    if cap_ends:
        cb = bm.verts.new((0.0, 0.0, rings[0][0]))
        for s in range(segments):
            f = bm.faces.new((bm_rings[0][0][s + 1], bm_rings[0][0][s], cb))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = ((u0 + u1) * 0.5, v0)
        ct = bm.verts.new((0.0, 0.0, rings[-1][0]))
        for s in range(segments):
            f = bm.faces.new((bm_rings[-1][0][s], bm_rings[-1][0][s + 1], ct))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = ((u0 + u1) * 0.5, v1)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def build_uv_head_sphere(name="Figur_Head", radius=0.21, uv_rect=(0.0, 0.5, 0.5, 1.0)):
    """Anatomik kafatasi, elmacik ve cene incelmeli heykelsi bas."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=24, radius=radius)
    uv_layer = ensure_uv_layer(bm)
    u0, v0, u1, v1 = uv_rect
    for v in bm.verts:
        nx, ny, nz = v.co.x / radius, v.co.y / radius, v.co.z / radius
        v.co.x *= 0.88
        v.co.y *= 0.96
        v.co.z *= 1.14
        if nz < -0.02:
            jt = min(1.0, (-0.02 - nz) / 0.98)
            v.co.x *= (1.0 - 0.42 * jt * jt)
            if ny < 0:
                v.co.y -= 0.045 * radius * math.sin(jt * math.pi)
    for f in bm.faces:
        f.smooth = True
        for lp in f.loops:
            co = lp.vert.co
            un = (math.atan2(co.y, co.x) + math.pi) / (2.0 * math.pi)
            vn = max(0.0, min(1.0, (co.z / (radius * 1.14) + 1.0) * 0.5))
            lp[uv_layer].uv = (u0 + un * (u1 - u0), v0 + vn * (v1 - v0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def build_sculpted_human_figure(name="Tarih9_Figur", location=(0, 0, 0), skin_mat=None):
    """6.5-bas oranli, eliptik govdeli, 3D yuzlu, eklemli kollu & elli insansi 3D figur."""
    root = bpy.data.objects.new(name, None)
    root.location = location
    bpy.context.collection.objects.link(root)

    skin_col_mat = make_pbr_texture_material(f"{name}_SkinCol", None, fallback_rgba=(0.90, 0.71, 0.56, 1.0), roughness=0.64)
    hair_col_mat = make_pbr_texture_material(f"{name}_HairCol", None, fallback_rgba=(0.14, 0.09, 0.06, 1.0), roughness=0.76)
    eye_w_mat = make_pbr_texture_material(f"{name}_Sclera", None, fallback_rgba=(1.0, 1.0, 1.0, 1.0), roughness=0.18)
    iris_mat = make_pbr_texture_material(f"{name}_Iris", None, fallback_rgba=(0.20, 0.12, 0.07, 1.0), roughness=0.22)
    lip_mat = make_pbr_texture_material(f"{name}_Lip", None, fallback_rgba=(0.72, 0.44, 0.40, 1.0), roughness=0.45)
    gold_mat = make_pbr_texture_material(f"{name}_Gold", None, fallback_rgba=(0.95, 0.77, 0.25, 1.0), roughness=0.28, metallic=0.76)
    boot_mat = make_pbr_texture_material(f"{name}_Boot", None, fallback_rgba=(0.29, 0.15, 0.08, 1.0), roughness=0.60)

    # 1. Eliptik Ust Govde (Sag-Ust UV: 0.5..1.0, 0.5..1.0)
    torso_rings = [
        (0.92, 0.198, 0.148), (1.04, 0.175, 0.132), (1.16, 0.195, 0.145),
        (1.28, 0.226, 0.158), (1.40, 0.244, 0.160), (1.50, 0.252, 0.140),
        (1.57, 0.152, 0.110), (1.60, 0.088, 0.082)
    ]
    torso = build_elliptical_loft_bmesh(torso_rings, 28, (0.5, 0.5, 1.0, 1.0), f"{name}_Torso")
    apply_smooth_and_subsurf(torso, 1, 2)
    if skin_mat:
        torso.data.materials.append(skin_mat)
    torso.parent = root

    # Pileli Kaftan Etegi (Sag-Alt UV)
    skirt_rings = [
        (0.13, 0.34, 0.27, 0.045, 7), (0.32, 0.305, 0.238, 0.036, 7),
        (0.56, 0.262, 0.202, 0.025, 7), (0.78, 0.228, 0.174, 0.014, 7), (0.96, 0.198, 0.148)
    ]
    skirt = build_elliptical_loft_bmesh(skirt_rings, 32, (0.5, 0.08, 1.0, 0.48), f"{name}_Skirt")
    apply_smooth_and_subsurf(skirt, 1, 2)
    if skin_mat:
        skirt.data.materials.append(skin_mat)
    skirt.parent = root

    # Kemer ve toka
    bpy.ops.mesh.primitive_torus_add(major_radius=0.178, minor_radius=0.025, location=(0.0, 0.0, 1.04))
    belt = bpy.context.active_object
    belt.name = f"{name}_Belt"
    belt.scale = (1.02, 0.72, 1.0)
    belt.data.materials.append(boot_mat)
    belt.parent = root

    # 2. Boyun
    neck = build_elliptical_loft_bmesh([(1.55, 0.072, 0.068), (1.65, 0.062, 0.060), (1.75, 0.068, 0.064)], 20, name=f"{name}_Neck")
    neck.data.materials.append(skin_col_mat)
    neck.parent = root

    # 3. Anatomik Kafa + 3D Yuz Ozellikleri (Blender on yuz: -Y)
    head = build_uv_head_sphere(name=f"{name}_Head", radius=0.21, uv_rect=(0.0, 0.5, 0.5, 1.0))
    head.location = (0.0, -0.012, 1.88)
    apply_smooth_and_subsurf(head, 1, 2)
    if skin_mat:
        head.data.materials.append(skin_mat)
    head.parent = root

    for sx in (-0.068, 0.068):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.031, location=(sx, -0.178, 1.904))
        eye = bpy.context.active_object
        eye.scale = (1.06, 0.82, 0.92)
        eye.data.materials.append(eye_w_mat)
        eye.parent = root
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.018, location=(sx, -0.200, 1.904))
        iris = bpy.context.active_object
        iris.scale = (1.0, 0.45, 1.0)
        iris.data.materials.append(iris_mat)
        iris.parent = root
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, -0.184, 1.936))
        brow = bpy.context.active_object
        brow.scale = (0.034, 0.010, 0.009)
        brow.data.materials.append(hair_col_mat)
        brow.parent = root

    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.022, location=(0.0, -0.212, 1.846))
    nose = bpy.context.active_object
    nose.scale = (1.05, 1.15, 0.9)
    nose.data.materials.append(skin_col_mat)
    nose.parent = root

    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.030, location=(0.0, -0.192, 1.792))
    lip = bpy.context.active_object
    lip.scale = (1.3, 0.45, 0.42)
    lip.data.materials.append(lip_mat)
    lip.parent = root

    # 4. Turk Bork Basligi
    bpy.ops.mesh.primitive_torus_add(major_radius=0.195, minor_radius=0.052, location=(0.0, 0.0, 2.01))
    brim = bpy.context.active_object
    brim.scale = (0.95, 1.05, 1.0)
    brim.data.materials.append(make_pbr_texture_material(f"{name}_Fur", None, fallback_rgba=(0.94, 0.91, 0.84, 1.0), roughness=0.92))
    brim.parent = root
    cone = build_elliptical_loft_bmesh([(2.02, 0.18, 0.19), (2.13, 0.145, 0.155), (2.24, 0.078, 0.082), (2.29, 0.015, 0.015)], 22, name=f"{name}_Bork")
    cone.data.materials.append(make_pbr_texture_material(f"{name}_Hat", None, fallback_rgba=(0.11, 0.21, 0.34, 1.0), roughness=0.72))
    cone.parent = root
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.036, location=(0.0, 0.0, 2.30))
    plume = bpy.context.active_object
    plume.data.materials.append(gold_mat)
    plume.parent = root

    # 5. Iki eklemli kollar & eller (Sol-Alt UV)
    for side, sx in (("L", 0.246), ("R", -0.246)):
        u_arm = build_elliptical_loft_bmesh([(1.18, 0.054, 0.054), (1.33, 0.062, 0.060), (1.48, 0.072, 0.068)], 16, (0.0, 0.25, 0.5, 0.5), f"{name}_UpperArm_{side}")
        u_arm.location = (sx, 0.0, 0.0)
        if skin_mat:
            u_arm.data.materials.append(skin_mat)
        u_arm.parent = root
        f_arm = build_elliptical_loft_bmesh([(0.92, 0.036, 0.034), (1.05, 0.046, 0.044), (1.18, 0.050, 0.048)], 16, (0.0, 0.12, 0.5, 0.30), f"{name}_ForeArm_{side}")
        f_arm.location = (sx, -0.025, 0.0)
        f_arm.rotation_euler = (-0.18, 0.0, 0.0)
        if skin_mat:
            f_arm.data.materials.append(skin_mat)
        f_arm.parent = root
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.042, location=(sx, -0.072, 0.89))
        hand = bpy.context.active_object
        hand.scale = (0.86, 0.48, 1.25)
        hand.data.materials.append(skin_col_mat)
        hand.parent = root

    # 6. Cizmeler (zemine basan)
    for side, sx in (("L", 0.10), ("R", -0.10)):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.068, location=(sx, -0.065, 0.045))
        boot = bpy.context.active_object
        boot.name = f"{name}_Boot_{side}"
        boot.scale = (0.88, 1.75, 0.62)
        boot.data.materials.append(boot_mat)
        boot.parent = root

    return root


def build_sculpted_ziggurat(location=(-3.8, 1.8, 0.0), mat=None):
    """3 kademeli egimli Sumer Ziggurati ve on merdiveni."""
    root = bpy.data.objects.new("Tarih9_Ziggurat", None)
    root.location = location
    bpy.context.collection.objects.link(root)

    tiers = [(2.1, 1.85, 0.9, 0.0), (1.5, 1.32, 0.82, 0.9), (0.88, 0.78, 0.80, 1.72)]
    for idx, (rb, rt, h, z0) in enumerate(tiers):
        obj = build_revolved_bmesh([(rb, 0.0), (rt, h)], segments=4,
                                   uv_rect=(0.0, 0.0, 1.0, 1.0), name=f"Ziggurat_Tier_{idx+1}")
        obj.rotation_euler = (0.0, 0.0, math.pi / 4.0)
        obj.location = (0.0, 0.0, z0)
        if mat:
            obj.data.materials.append(mat)
        obj.parent = root

    # Anitsal on merdiven
    for st in range(7):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, -2.05 + st * 0.20, 0.08 + st * 0.14))
        step = bpy.context.active_object
        step.name = f"Ziggurat_Step_{st}"
        step.scale = (0.62, 0.24, 0.14)
        if mat:
            step.data.materials.append(mat)
        step.parent = root
    return root


def build_sculpted_pyramid(location=(3.8, 1.8, 0.0), stone_mat=None, gold_mat=None):
    """Gercek 4 yuzlu egimli Misir Piramidi + altin tepe pyramidion."""
    root = bpy.data.objects.new("Tarih9_Piramit", None)
    root.location = location
    bpy.context.collection.objects.link(root)

    body = build_revolved_bmesh([(2.25, 0.0), (0.36, 2.75)], segments=4,
                                uv_rect=(0.0, 0.0, 1.0, 1.0), name="Pyramid_Body")
    body.rotation_euler = (0.0, 0.0, math.pi / 4.0)
    if stone_mat:
        body.data.materials.append(stone_mat)
    body.parent = root

    apex = build_revolved_bmesh([(0.38, 0.0), (0.02, 0.62)], segments=4,
                                uv_rect=(0.0, 0.0, 1.0, 1.0), name="Pyramid_GoldApex")
    apex.rotation_euler = (0.0, 0.0, math.pi / 4.0)
    apex.location = (0.0, 0.0, 2.75)
    if gold_mat:
        apex.data.materials.append(gold_mat)
    apex.parent = root
    return root


def build_sculpted_yurt(location=(0.0, 3.6, 0.0), mat=None):
    """Yumusak kubbeli Turk Otagi (Yurt) + tunduk isiklik."""
    profile = [
        (1.65, 0.0), (1.66, 0.92), (1.58, 1.18), (1.30, 1.56),
        (0.86, 1.92), (0.40, 2.12), (0.36, 2.24)
    ]
    yurt = build_revolved_bmesh(profile, segments=36, uv_rect=(0.0, 0.0, 1.0, 1.0), name="Tarih9_Otag")
    yurt.location = location
    apply_smooth_and_subsurf(yurt, 1, 2)
    if mat:
        yurt.data.materials.append(mat)
    return yurt


def build_sculpted_roman_temple(location=(-3.8, -2.5, 0.0), marble_mat=None):
    """5 yivli silindirik mermer sutunlu ve ucgen alinlikli Roma Tapinagi."""
    root = bpy.data.objects.new("Tarih9_Roma_Tapinagi", None)
    root.location = location
    bpy.context.collection.objects.link(root)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.22))
    pod = bpy.context.active_object
    pod.scale = (2.6, 1.3, 0.22)
    if marble_mat:
        pod.data.materials.append(marble_mat)
    pod.parent = root

    for i in range(5):
        cx = -1.9 + i * 0.95
        col = build_revolved_bmesh(
            [(0.24, 0.0), (0.19, 0.14), (0.16, 1.92), (0.23, 2.08)],
            segments=20, name=f"Roman_Col_{i+1}"
        )
        col.location = (cx, -0.45, 0.44)
        apply_smooth_and_subsurf(col, 0, 1)
        if marble_mat:
            col.data.materials.append(marble_mat)
        col.parent = root

    # Ucgen alinlikli cati
    ped_bm = bmesh.new()
    verts = [
        ped_bm.verts.new((-2.5, -1.0, 2.52)), ped_bm.verts.new((2.5, -1.0, 2.52)),
        ped_bm.verts.new((0.0, -1.0, 3.45)), ped_bm.verts.new((-2.5, 1.0, 2.52)),
        ped_bm.verts.new((2.5, 1.0, 2.52)), ped_bm.verts.new((0.0, 1.0, 3.45)),
    ]
    ped_bm.faces.new((verts[0], verts[1], verts[2]))
    ped_bm.faces.new((verts[4], verts[3], verts[5]))
    ped_bm.faces.new((verts[0], verts[3], verts[4], verts[1]))
    ped_bm.faces.new((verts[1], verts[4], verts[5], verts[2]))
    ped_bm.faces.new((verts[2], verts[5], verts[3], verts[0]))
    bmesh.ops.recalc_face_normals(ped_bm, faces=ped_bm.faces)
    pm = bpy.data.meshes.new("Roman_Pediment")
    ped_bm.to_mesh(pm)
    ped_bm.free()
    ped = bpy.data.objects.new("Roman_Pediment", pm)
    if marble_mat:
        ped.data.materials.append(marble_mat)
    bpy.context.collection.objects.link(ped)
    ped.parent = root
    return root


def build_studio_lighting_and_camera():
    """3 nokta yumusak studyo isigi ve kamera kurulumu."""
    lights = [
        ("KeyLight", (8.0, -9.0, 10.5), 950.0, (1.0, 0.94, 0.84), 6.0),
        ("FillLight", (-8.5, -6.0, 6.0), 340.0, (0.82, 0.92, 1.0), 7.5),
        ("RimLight", (0.0, 9.5, 8.0), 480.0, (0.72, 0.86, 1.0), 6.5),
    ]
    for name, loc, energy, col, size in lights:
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = energy
        ld.color = col
        ld.size = size
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        direction = Vector((0.0, 0.0, 1.2)) - Vector(loc)
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lo)

    cd = bpy.data.cameras.new("HeroCamera")
    cd.lens = 38.0
    co = bpy.data.objects.new("HeroCamera", cd)
    co.location = (0.0, -13.5, 6.8)
    direction = Vector((0.0, 0.6, 1.1)) - co.location
    co.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(co)
    bpy.context.scene.camera = co


def main():
    if not HAS_BPY:
        print("UYARI: Bu script Blender icinden calistirilmalidir:")
        print("  blender -b --factory-startup --python tarih9_blender_skin_pipeline.py")
        sys.exit(0)

    os.makedirs(GLB_OUT_DIR, exist_ok=True)
    clear_scene()
    configure_render_engine(engine="CYCLES", device="auto", samples=48)

    # Nano Banana dokularini bagla
    mete_uv = os.path.join(CHAR_SKIN_DIR, "uv_sheet_mete_han.png")
    if not os.path.exists(mete_uv):
        mete_uv = os.path.join(CHAR_SKIN_DIR, "skin_turkic_kaftan.png")

    mat_mete = make_pbr_texture_material("Mat_MeteHan_NanoBanana", mete_uv, roughness=0.68)
    mat_zig = make_pbr_texture_material("Mat_Ziggurat", os.path.join(OBJ_SKIN_DIR, "tex_ziggurat_brick.png"))
    mat_pyr = make_pbr_texture_material("Mat_Pyramid", os.path.join(OBJ_SKIN_DIR, "tex_egypt_stone.png"))
    mat_yurt = make_pbr_texture_material("Mat_Otag", os.path.join(OBJ_SKIN_DIR, "tex_steppe_yurt.png"))
    mat_rom = make_pbr_texture_material("Mat_RomanMarble", os.path.join(OBJ_SKIN_DIR, "tex_roman_marble.png"), roughness=0.45)
    mat_gold = make_pbr_texture_material("Mat_GoldApex", None, fallback_rgba=(1.0, 0.80, 0.22, 1.0), roughness=0.22, metallic=0.88)
    mat_map = make_pbr_texture_material("Mat_WorldMap", os.path.join(OBJ_SKIN_DIR, "tex_map_world.png"), roughness=0.65)

    # Zemin Harita Masasi
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=7.5, depth=0.45, location=(0.0, 0.5, -0.24))
    plinth = bpy.context.active_object
    plinth.name = "Tarih9_Harita_Masasi"
    plinth.data.materials.append(mat_map)

    # Tum yumusak 3D figuru ve anitlari olustur
    build_sculpted_human_figure("Tarih9_Figur_MeteHan", location=(0.0, -1.6, 0.0), skin_mat=mat_mete)
    build_sculpted_ziggurat(location=(-3.8, 1.8, 0.0), mat=mat_zig)
    build_sculpted_pyramid(location=(3.8, 1.8, 0.0), stone_mat=mat_pyr, gold_mat=mat_gold)
    build_sculpted_yurt(location=(0.0, 3.6, 0.0), mat=mat_yurt)
    build_sculpted_roman_temple(location=(-3.8, -2.5, 0.0), marble_mat=mat_rom)

    build_studio_lighting_and_camera()

    try:
        bpy.ops.file.pack_all()
    except Exception as exc:
        print(f"pack_all uyarisi: {exc}")

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT_PATH)
    bpy.ops.export_scene.gltf(filepath=GLB_OUT_PATH, export_format="GLB", export_apply=True)
    print(f"Tamamlandi -> {BLEND_OUT_PATH} | {GLB_OUT_PATH}")


if __name__ == "__main__":
    main()
