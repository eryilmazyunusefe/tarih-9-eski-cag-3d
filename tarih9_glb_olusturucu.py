#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tarih9_glb_olusturucu.py
Uses trimesh + numpy + pillow (already installed in CAD venv) to generate real
smooth UV-textured .glb 3D models wrapped in Nano Banana textures.
Also synthesizes tarih9_karakter_skinleri/uv_sheet_mete_han.png (4-quadrant 512x512).
"""

import math
import os
import numpy as np
from PIL import Image, ImageDraw
import trimesh
from trimesh.visual import TextureVisuals
from trimesh.visual.material import PBRMaterial

BASE_DIR = "/home/Yunus/Downloads/lise ödev pdfleri"
AVATAR_DIR = os.path.join(BASE_DIR, "tarih9_avatarlar")
OBJ_TEX_DIR = os.path.join(BASE_DIR, "tarih9_nesne_skinleri")
CHAR_TEX_DIR = os.path.join(BASE_DIR, "tarih9_karakter_skinleri")
OUT_DIR = os.path.join(BASE_DIR, "tarih9_3d_glb")


def load_rgba(path, size=(512, 512), fallback=(195, 165, 120, 255)):
    if os.path.exists(path):
        return Image.open(path).convert("RGBA").resize(size, Image.LANCZOS)
    return Image.new("RGBA", size, fallback)


def build_uv_sheet_mete_han():
    """Synthesizes clean 512x512 4-quadrant anatomical UV skin & kaftan sheet (no pasted 2D sticker)."""
    kaftan = load_rgba(os.path.join(CHAR_TEX_DIR, "skin_turkic_kaftan.png"), (512, 512))
    skin_rgb = (232, 182, 142, 255)

    sheet = Image.new("RGBA", (512, 512), skin_rgb)
    # Soft painterly skin blush + forehead highlight in Top-Left (0..256, 0..256)
    px = np.array(sheet, dtype=np.float32)
    yy, xx = np.mgrid[0:256, 0:256]
    # Forehead & nose-bridge glow
    hi = np.exp(-((xx - 128.0) ** 2 / 4800.0 + (yy - 110.0) ** 2 / 5600.0))
    px[:256, :256, 0] = np.clip(px[:256, :256, 0] + hi * 22.0, 0, 255)
    px[:256, :256, 1] = np.clip(px[:256, :256, 1] + hi * 18.0, 0, 255)
    px[:256, :256, 2] = np.clip(px[:256, :256, 2] + hi * 14.0, 0, 255)
    # Subtle warm cheeks
    for cx in (100.0, 156.0):
        bl = np.exp(-((xx - cx) ** 2 + (yy - 148.0) ** 2) / 520.0)
        px[:256, :256, 0] = np.clip(px[:256, :256, 0] + bl * 10.0, 0, 255)
        px[:256, :256, 1] = np.clip(px[:256, :256, 1] - bl * 16.0, 0, 255)
        px[:256, :256, 2] = np.clip(px[:256, :256, 2] - bl * 14.0, 0, 255)
    # Gentle jaw ambient shade along bottom
    jaw = np.clip((yy - 180.0) / 76.0, 0.0, 1.0)
    px[:256, :256, :3] *= (1.0 - 0.16 * jaw[:, :, None])
    sheet = Image.fromarray(px.astype(np.uint8), "RGBA")

    draw = ImageDraw.Draw(sheet)

    # Top-Right (256..512, 0..256): Torso & Kaftan
    sheet.paste(kaftan.resize((256, 256), Image.LANCZOS), (256, 0))
    draw.rectangle([256, 0, 512, 12], fill=(242, 197, 65, 255))
    draw.rectangle([379, 12, 389, 256], fill=(55, 28, 12, 255))
    draw.rectangle([382, 12, 386, 256], fill=(242, 197, 65, 255))

    # Bottom-Left (0..256, 256..512): Arms & Hands
    arm_fabric = kaftan.crop((0, 0, 512, 368)).resize((256, 194), Image.LANCZOS)
    sheet.paste(arm_fabric, (0, 256))
    draw.rectangle([0, 440, 256, 450], fill=(229, 175, 58, 255))
    draw.rectangle([0, 450, 256, 512], fill=skin_rgb)

    # Bottom-Right (256..512, 256..512): Kaftan Skirt & Boots
    leg_fabric = kaftan.crop((0, 160, 512, 512)).resize((256, 178), Image.LANCZOS)
    sheet.paste(leg_fabric, (256, 256))
    draw.rectangle([256, 424, 512, 434], fill=(229, 175, 58, 255))
    draw.rectangle([256, 434, 512, 512], fill=(74, 38, 20, 255))

    out_path = os.path.join(CHAR_TEX_DIR, "uv_sheet_mete_han.png")
    sheet.save(out_path, "PNG")
    return sheet, out_path


def make_pbr_mat(name, pil_img=None, base_color=None, roughness=0.72, metallic=0.05):
    if pil_img is not None:
        return PBRMaterial(
            name=name,
            baseColorTexture=pil_img.convert("RGBA"),
            roughnessFactor=roughness,
            metallicFactor=metallic,
        )
    return PBRMaterial(
        name=name,
        baseColorFactor=base_color or [200, 165, 110, 255],
        roughnessFactor=roughness,
        metallicFactor=metallic,
    )


def revolved_mesh(profile_ry, segments=28, uv_rect=(0.0, 0.0, 1.0, 1.0),
                  mat=None, translate=(0.0, 0.0, 0.0), rot_y=0.0,
                  scale=(1.0, 1.0, 1.0), cap_ends=True):
    """
    Y-up (glTF standard!) revolved mesh with front face facing +Z and UV seam at -Z.
    uv_rect = (u0, v0, u1, v1) in standard glTF/OpenGL bottom-left UV origin.
    """
    u0, v0, u1, v1 = uv_rect
    ys = [p[1] for p in profile_ry]
    y_min, y_max = min(ys), max(ys)
    y_span = max(1e-5, y_max - y_min)

    verts = []
    uvs = []
    cols = segments + 1
    for r, y in profile_ry:
        v_norm = (y - y_min) / y_span
        for s in range(cols):
            u_norm = s / float(segments)
            # Seam at -Z (angle = -pi/2), center u=0.5 at +Z (angle = +pi/2)
            ang = -math.pi * 0.5 + u_norm * math.pi * 2.0
            x = r * math.cos(ang) * scale[0]
            z = r * math.sin(ang) * scale[2]
            yy = y * scale[1]
            # Optional rotate around Y
            xr = x * math.cos(rot_y) + z * math.sin(rot_y)
            zr = -x * math.sin(rot_y) + z * math.cos(rot_y)
            verts.append([xr + translate[0], yy + translate[1], zr + translate[2]])
            uvs.append([u0 + u_norm * (u1 - u0), v0 + v_norm * (v1 - v0)])

    faces = []
    for i in range(len(profile_ry) - 1):
        for s in range(segments):
            a = i * cols + s
            b = a + 1
            c = (i + 1) * cols + s + 1
            d = (i + 1) * cols + s
            faces.append([a, c, b])
            faces.append([a, d, c])

    if cap_ends:
        # Bottom center
        c_bot_idx = len(verts)
        verts.append([translate[0], profile_ry[0][1] * scale[1] + translate[1], translate[2]])
        uvs.append([(u0 + u1) * 0.5, v0])
        for s in range(segments):
            faces.append([s, s + 1, c_bot_idx])
        # Top center
        c_top_idx = len(verts)
        top_row = (len(profile_ry) - 1) * cols
        verts.append([translate[0], profile_ry[-1][1] * scale[1] + translate[1], translate[2]])
        uvs.append([(u0 + u1) * 0.5, v1])
        for s in range(segments):
            faces.append([top_row + s, c_top_idx, top_row + s + 1])

    mesh = trimesh.Trimesh(
        vertices=np.array(verts, dtype=np.float64),
        faces=np.array(faces, dtype=np.int64),
        process=False,
    )
    mesh.fix_normals()
    if mat is not None:
        mesh.visual = TextureVisuals(uv=np.array(uvs, dtype=np.float64), material=mat)
    return mesh


def uv_box_mesh(extents, translate=(0.0, 0.0, 0.0), mat=None, rot_y=0.0):
    box = trimesh.creation.box(extents=extents)
    # Planar/box UVs mapped [0..1]
    verts = box.vertices
    uvs = np.zeros((len(verts), 2), dtype=np.float64)
    for i, v in enumerate(verts):
        uvs[i, 0] = (v[0] / max(1e-5, extents[0])) + 0.5
        uvs[i, 1] = (v[1] / max(1e-5, extents[1])) + 0.5
    if rot_y != 0.0:
        tf = trimesh.transformations.rotation_matrix(rot_y, [0, 1, 0])
        box.apply_transform(tf)
    box.apply_translation(translate)
    if mat is not None:
        box.visual = TextureVisuals(uv=uvs, material=mat)
    return box


def elliptical_loft_mesh(rings, segs=28, uv_rect=(0.0, 0.0, 1.0, 1.0),
                         mat=None, translate=(0.0, 0.0, 0.0), rot_x=0.0, rot_z=0.0, cap_ends=True):
    """Y-up glTF elliptical anatomical loft (front = +Z, back seam = -Z)."""
    u0, v0, u1, v1 = uv_rect
    ys = [rg[0] for rg in rings]
    y_min, y_max = min(ys), max(ys)
    y_span = max(1e-5, y_max - y_min)
    cols = segs + 1
    verts, uvs, faces = [], [], []
    for rg in rings:
        y, rx, rz = rg[0], rg[1], rg[2]
        oz = rg[3] if len(rg) > 3 else 0.0
        p_amp = rg[4] if len(rg) > 4 else 0.0
        p_freq = rg[5] if len(rg) > 5 else 6
        vn = (y - y_min) / y_span
        for j in range(cols):
            un = j / float(segs)
            ang = math.pi + un * math.pi * 2.0
            rm = 1.0 + (p_amp * math.cos(ang * p_freq) if p_amp else 0.0)
            verts.append([rx * rm * math.sin(ang), y, oz + rz * rm * math.cos(ang)])
            uvs.append([u0 + un * (u1 - u0), v0 + vn * (v1 - v0)])
    for i in range(len(rings) - 1):
        for j in range(segs):
            a = i * cols + j
            b = a + 1
            c = (i + 1) * cols + j + 1
            d = (i + 1) * cols + j
            faces.append([a, b, c])
            faces.append([a, c, d])
    if cap_ends:
        cb = len(verts)
        verts.append([0.0, rings[0][0], rings[0][3] if len(rings[0]) > 3 else 0.0])
        uvs.append([(u0 + u1) * 0.5, v0])
        for j in range(segs):
            faces.append([j + 1, j, cb])
        top_row = (len(rings) - 1) * cols
        ct = len(verts)
        verts.append([0.0, rings[-1][0], rings[-1][3] if len(rings[-1]) > 3 else 0.0])
        uvs.append([(u0 + u1) * 0.5, v1])
        for j in range(segs):
            faces.append([top_row + j, top_row + j + 1, ct])
    mesh = trimesh.Trimesh(vertices=np.array(verts, dtype=np.float64), faces=np.array(faces, dtype=np.int64), process=False)
    if rot_x != 0.0:
        mesh.apply_transform(trimesh.transformations.rotation_matrix(rot_x, [1, 0, 0]))
    if rot_z != 0.0:
        mesh.apply_transform(trimesh.transformations.rotation_matrix(rot_z, [0, 0, 1]))
    mesh.apply_translation(translate)
    mesh.fix_normals()
    if mat is not None:
        mesh.visual = TextureVisuals(uv=np.array(uvs, dtype=np.float64), material=mat)
    return mesh


def uv_sphere_mesh(radius=0.1, scale=(1, 1, 1), translate=(0, 0, 0), mat=None, uv_rect=(0, 0, 1, 1), rot_x=0.0, rot_z=0.0):
    sp = trimesh.creation.uv_sphere(radius=radius, count=[16, 12])
    v = sp.vertices.copy()
    v[:, 0] *= scale[0]
    v[:, 1] *= scale[1]
    v[:, 2] *= scale[2]
    sp.vertices = v
    if rot_x != 0.0:
        sp.apply_transform(trimesh.transformations.rotation_matrix(rot_x, [1, 0, 0]))
    if rot_z != 0.0:
        sp.apply_transform(trimesh.transformations.rotation_matrix(rot_z, [0, 0, 1]))
    sp.apply_translation(translate)
    sp.fix_normals()
    u0, v0, u1, v1 = uv_rect
    uv = np.full((len(sp.vertices), 2), [(u0 + u1) * 0.5, (v0 + v1) * 0.5], dtype=np.float64)
    if mat is not None:
        sp.visual = TextureVisuals(uv=uv, material=mat)
    return sp


def sculpted_head_mesh(r=0.21, mat=None, translate=(0.0, 1.88, 0.012)):
    sp = trimesh.creation.uv_sphere(radius=r, count=[32, 24])
    verts = sp.vertices.copy()
    uvs = np.zeros((len(verts), 2), dtype=np.float64)
    for i, (x, y, z) in enumerate(verts):
        nx, ny, nz = x / r, y / r, z / r
        x *= 0.88
        y *= 1.14
        z *= 0.96
        if ny < -0.02:
            jt = min(1.0, (-0.02 - ny) / 0.98)
            x *= (1.0 - 0.42 * jt * jt)
            if nz > 0:
                z += 0.045 * r * math.sin(jt * math.pi)
            if nz < -0.15:
                z *= (1.0 - 0.16 * jt)
        if nz > 0.35 and -0.22 < ny < 0.08:
            cheek = math.exp(-((abs(nx) - 0.52) / 0.25) ** 2 - ((ny + 0.08) / 0.14) ** 2)
            z += 0.032 * r * cheek
            x += (1.0 if nx >= 0 else -1.0) * 0.025 * r * cheek
        if nz > 0.52 and -0.02 < ny < 0.26:
            sock = math.exp(-((abs(nx) - 0.34) / 0.18) ** 2 - ((ny - 0.10) / 0.13) ** 2)
            z -= 0.055 * r * sock
        verts[i] = [x + translate[0], y + translate[1], z + translate[2]]
        # Clean skin quadrant (Top-Left: u 0..0.5, v 0.5..1.0)
        un = (math.atan2(nx, -nz) + math.pi) / (2.0 * math.pi)
        vn = max(0.0, min(1.0, (ny + 1.0) * 0.5))
        uvs[i] = [un * 0.5, 0.5 + vn * 0.5]
    sp.vertices = verts
    sp.fix_normals()
    sp.visual = TextureVisuals(uv=uvs, material=mat)
    return sp


def build_mete_han_scene(mete_sheet):
    mat_mete = make_pbr_mat("Mat_MeteHan", pil_img=mete_sheet, roughness=0.70, metallic=0.04)
    mat_skin = make_pbr_mat("Mat_Skin", base_color=[232, 182, 142, 255], roughness=0.64, metallic=0.02)
    mat_hair = make_pbr_mat("Mat_Hair", base_color=[33, 22, 16, 255], roughness=0.76, metallic=0.04)
    mat_sclera = make_pbr_mat("Mat_Sclera", base_color=[255, 255, 255, 255], roughness=0.16, metallic=0.05)
    mat_iris = make_pbr_mat("Mat_Iris", base_color=[52, 34, 22, 255], roughness=0.20, metallic=0.10)
    mat_pupil = make_pbr_mat("Mat_Pupil", base_color=[16, 16, 16, 255], roughness=0.10)
    mat_lip = make_pbr_mat("Mat_Lip", base_color=[184, 111, 102, 255], roughness=0.45)
    mat_fur = make_pbr_mat("Mat_BorkFur", base_color=[241, 232, 214, 255], roughness=0.92)
    mat_hat = make_pbr_mat("Mat_BorkHat", base_color=[29, 53, 87, 255], roughness=0.72)
    mat_gold = make_pbr_mat("Mat_Gold", base_color=[242, 197, 65, 255], roughness=0.28, metallic=0.78)
    mat_boot = make_pbr_mat("Mat_Boots", base_color=[74, 38, 20, 255], roughness=0.60, metallic=0.08)

    scene = trimesh.Scene()

    # 1. Eliptik Ust Govde (Sag-Ust UV: 0.5..1.0, 0.5..1.0 — natural 3D depth)
    torso_rings = [
        (0.92, 0.198, 0.148, 0.0), (1.04, 0.175, 0.132, 0.0), (1.16, 0.195, 0.145, 0.005),
        (1.28, 0.226, 0.158, 0.010), (1.40, 0.244, 0.160, 0.010), (1.50, 0.252, 0.140, 0.0),
        (1.57, 0.152, 0.110, 0.0), (1.60, 0.088, 0.082, 0.0),
    ]
    scene.add_geometry(elliptical_loft_mesh(torso_rings, 28, (0.5, 0.5, 1.0, 1.0), mat_mete), node_name="Torso")

    # Pileli Kaftan Etegi (Sag-Alt UV, smooth intermediate rings)
    skirt_rings = [
        (0.13, 0.34, 0.27, 0.0, 0.045, 7), (0.28, 0.31, 0.245, 0.0, 0.038, 7),
        (0.45, 0.28, 0.218, 0.0, 0.030, 7), (0.64, 0.248, 0.190, 0.0, 0.022, 7),
        (0.82, 0.22, 0.168, 0.0, 0.012, 7), (0.96, 0.198, 0.148, 0.0, 0.0, 7),
    ]
    scene.add_geometry(elliptical_loft_mesh(skirt_rings, 32, (0.5, 0.08, 1.0, 0.48), mat_mete), node_name="Skirt")

    # Belt + Brass Buckle
    scene.add_geometry(elliptical_loft_mesh([(1.01, 0.184, 0.140), (1.065, 0.184, 0.140)], 28, mat=mat_boot), node_name="Belt")
    scene.add_geometry(uv_box_mesh((0.068, 0.056, 0.026), translate=(0, 1.038, 0.142), mat=mat_gold), node_name="Buckle")

    # 2. Slender Neck
    scene.add_geometry(elliptical_loft_mesh([(1.55, 0.076, 0.074), (1.65, 0.065, 0.064, 0.004), (1.75, 0.070, 0.068, 0.008)], 20, mat=mat_skin), node_name="Neck")

    # 3. Sculpted Anatomical Head & Layered 3D Face
    scene.add_geometry(sculpted_head_mesh(0.21, mat_mete, (0.0, 1.88, 0.012)), node_name="Head")
    for side, sx in (("L", 0.182), ("R", -0.182)):
        scene.add_geometry(uv_sphere_mesh(0.038, (0.45, 1.15, 0.72), (sx, 1.874, 0.002), mat_skin), node_name=f"Ear_{side}")
    scene.add_geometry(elliptical_loft_mesh([(1.85, 0.020, 0.018), (1.905, 0.011, 0.011)], 10, mat=mat_skin, translate=(0, 0, 0.200), rot_x=-0.16), node_name="NoseBridge")
    scene.add_geometry(uv_sphere_mesh(0.022, (1.08, 0.88, 1.12), (0, 1.846, 0.212), mat_skin), node_name="NoseTip")

    for side, sx in (("L", 0.068), ("R", -0.068)):
        scene.add_geometry(uv_sphere_mesh(0.031, (1.06, 0.92, 0.82), (sx, 1.904, 0.178), mat_sclera), node_name=f"Eye_{side}")
        scene.add_geometry(uv_sphere_mesh(0.019, (1.0, 1.0, 0.45), (sx, 1.904, 0.200), mat_iris), node_name=f"Iris_{side}")
        scene.add_geometry(uv_sphere_mesh(0.010, (1.0, 1.0, 0.42), (sx, 1.904, 0.206), mat_pupil), node_name=f"Pupil_{side}")
        scene.add_geometry(uv_sphere_mesh(0.0052, (1, 1, 1), (sx + 0.008, 1.912, 0.209), mat_sclera), node_name=f"Spec_{side}")
        scene.add_geometry(uv_sphere_mesh(0.024, (1.45, 0.30, 0.35), (sx, 1.946, 0.188), mat_hair, rot_z=(0.12 if sx > 0 else -0.12)), node_name=f"Brow_{side}")
        # Mustache wings
        scene.add_geometry(uv_sphere_mesh(0.028, (1.45, 0.42, 0.58), (sx * 0.56, 1.816, 0.196), mat_hair, rot_z=(-0.25 if sx > 0 else 0.25)), node_name=f"Stache_{side}")

    # Lips + Goatee (hugs jaw smoothly)
    scene.add_geometry(uv_sphere_mesh(0.031, (1.30, 0.36, 0.46), (0, 1.792, 0.192), mat_lip), node_name="UpperLip")
    scene.add_geometry(uv_sphere_mesh(0.029, (1.16, 0.38, 0.46), (0, 1.776, 0.190), mat_lip), node_name="LowerLip")
    scene.add_geometry(elliptical_loft_mesh([(1.65, 0.014, 0.012), (1.72, 0.044, 0.036), (1.768, 0.058, 0.044)], 14, mat=mat_hair, translate=(0, 0, 0.138)), node_name="Goatee")

    # Back Hair + Turkic Bork
    scene.add_geometry(uv_sphere_mesh(0.205, (0.94, 1.05, 0.98), (0, 1.92, -0.025), mat_hair), node_name="HairBack")
    brim_rings = [(1.98, 0.17, 0.18), (2.01, 0.238, 0.250), (2.06, 0.238, 0.250), (2.09, 0.17, 0.18)]
    scene.add_geometry(elliptical_loft_mesh(brim_rings, 28, mat=mat_fur, translate=(0, 0, 0.002)), node_name="BorkBrim")
    cone_rings = [(2.02, 0.18, 0.19), (2.13, 0.145, 0.155), (2.24, 0.078, 0.082), (2.29, 0.015, 0.015)]
    scene.add_geometry(elliptical_loft_mesh(cone_rings, 24, mat=mat_hat, translate=(0, 0, 0.002)), node_name="BorkCone")
    scene.add_geometry(uv_sphere_mesh(0.036, (1, 1, 1), (0, 2.31, 0.002), mat_gold), node_name="BorkPlume")

    # 4. Two-Joint Articulated Arms + Bent Elbows + Sculpted Hands (seamless shoulder blend)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        sx = sgn * 0.246
        scene.add_geometry(uv_sphere_mesh(0.074, (0.98, 1.04, 1.0), (sx, 1.48, 0), mat_mete, uv_rect=(0.12, 0.34, 0.38, 0.48)), node_name=f"Shoulder_{side}")
        scene.add_geometry(elliptical_loft_mesh([(-0.30, 0.054, 0.054), (-0.15, 0.062, 0.060), (0.0, 0.072, 0.068)], 16, (0.0, 0.25, 0.5, 0.5), mat_mete, translate=(sx, 1.48, 0), rot_z=sgn * 0.10), node_name=f"UpperArm_{side}")
        ex = sx + sgn * 0.030
        scene.add_geometry(uv_sphere_mesh(0.053, (1, 1, 1), (ex, 1.18, 0), mat_mete, uv_rect=(0.1, 0.2, 0.4, 0.4)), node_name=f"Elbow_{side}")
        scene.add_geometry(elliptical_loft_mesh([(-0.26, 0.040, 0.038), (-0.14, 0.049, 0.046), (0.0, 0.054, 0.052)], 16, (0.0, 0.12, 0.5, 0.30), mat_mete, translate=(ex, 1.18, 0), rot_x=-0.18), node_name=f"ForeArm_{side}")
        # Cuff & sculpted hand
        scene.add_geometry(elliptical_loft_mesh([(-0.015, 0.040, 0.038), (0.015, 0.040, 0.038)], 14, mat=mat_gold, translate=(ex, 0.93, 0.046), rot_x=-0.18), node_name=f"Cuff_{side}")
        scene.add_geometry(uv_sphere_mesh(0.042, (0.86, 1.15, 0.48), (ex, 0.89, 0.056), mat_skin), node_name=f"Hand_{side}")
        for fi, fx in enumerate((-0.020, -0.006, 0.008, 0.020)):
            scene.add_geometry(uv_sphere_mesh(0.010, (0.8, 2.4, 0.8), (ex + fx, 0.836, 0.068), mat_skin), node_name=f"Finger_{side}_{fi}")
        scene.add_geometry(uv_sphere_mesh(0.012, (0.9, 1.9, 0.9), (ex - sgn * 0.036, 0.875, 0.072), mat_skin, rot_z=sgn * -0.55), node_name=f"Thumb_{side}")

    # 5. Grounded Leather Boots peeking neatly under pleated kaftan skirt
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        bx = sgn * 0.10
        scene.add_geometry(elliptical_loft_mesh([(0.0, 0.066, 0.066), (0.14, 0.068, 0.068)], 16, mat=mat_boot, translate=(bx, 0, 0.01)), node_name=f"BootHeel_{side}")
        scene.add_geometry(uv_sphere_mesh(0.068, (0.88, 0.62, 1.75), (bx, 0.042, 0.085), mat_boot), node_name=f"BootToe_{side}")

    return scene


def build_yurt_scene(yurt_img, radius=1.6):
    mat_yurt = make_pbr_mat("Mat_OtagFelt", pil_img=yurt_img, roughness=0.84, metallic=0.03)
    mat_wood = make_pbr_mat("Mat_OtagWood", base_color=[124, 77, 37, 255], roughness=0.82)
    mat_door = make_pbr_mat("Mat_OtagDoor", base_color=[168, 45, 41, 255], roughness=0.65)
    mat_gold = make_pbr_mat("Mat_OtagGold", base_color=[242, 197, 65, 255], roughness=0.32, metallic=0.68)
    scene = trimesh.Scene()
    hW = radius * 0.62
    scene.add_geometry(revolved_mesh([(radius * 1.12, 0.0), (radius * 1.06, 0.14)], 36, mat=mat_wood), node_name="YurtFloor")
    dome_prof = [
        (radius * 0.98, 0.12), (radius * 1.00, hW * 0.55 + 0.12),
        (radius * 0.98, hW + 0.12), (radius * 0.86, hW + radius * 0.24),
        (radius * 0.60, hW + radius * 0.46), (radius * 0.28, hW + radius * 0.60),
    ]
    scene.add_geometry(revolved_mesh(dome_prof, 36, (0.0, 0.0, 1.0, 1.0), mat_yurt), node_name="YurtDome")
    scene.add_geometry(revolved_mesh([(radius * 0.29, hW + radius * 0.58), (radius * 0.29, hW + radius * 0.68)], 24, mat=mat_gold), node_name="YurtTunduk")
    scene.add_geometry(uv_box_mesh((radius * 0.46, hW * 0.86, 0.12), translate=(0, hW * 0.43 + 0.12, radius * 0.98), mat=mat_door), node_name="YurtDoor")
    return scene


def build_ziggurat_scene(zig_img, scale=1.0):
    mat = make_pbr_mat("Mat_Ziggurat", pil_img=zig_img, roughness=0.82)
    mat_blue = make_pbr_mat("Mat_ObsRing", base_color=[58, 134, 255, 255], roughness=0.35, metallic=0.35)
    scene = trimesh.Scene()
    tiers = [(3.1, 2.75, 0.0, 1.30), (2.25, 1.98, 1.30, 2.45), (1.32, 1.18, 2.45, 3.55)]
    for i, (rb, rt, y0, y1) in enumerate(tiers):
        scene.add_geometry(revolved_mesh([(rb * scale, y0 * scale), (rt * scale, y1 * scale)], 4, mat=mat, rot_y=math.pi / 4), node_name=f"ZigTier_{i+1}")
    for st in range(7):
        scene.add_geometry(uv_box_mesh((1.05 * scale, 0.22 * scale, 0.36 * scale), translate=(0, (0.11 + st * 0.20) * scale, (3.1 - st * 0.26) * scale), mat=mat), node_name=f"ZigStep_{st}")
    scene.add_geometry(revolved_mesh([(0.68 * scale, 3.55 * scale), (0.62 * scale, 3.68 * scale)], 24, mat=mat_blue), node_name="ZigObs")
    return scene


def build_pyramid_scene(pyr_img, scale=1.0):
    mat = make_pbr_mat("Mat_Pyramid", pil_img=pyr_img, roughness=0.78)
    mat_gold = make_pbr_mat("Mat_GoldApex", base_color=[255, 212, 59, 255], roughness=0.22, metallic=0.86)
    scene = trimesh.Scene()
    scene.add_geometry(revolved_mesh([(3.55 * scale, 0.0), (3.2 * scale, 0.36 * scale)], 4, mat=mat, rot_y=math.pi / 4), node_name="PyrBase")
    scene.add_geometry(revolved_mesh([(3.2 * scale, 0.36 * scale), (0.56 * scale, 3.66 * scale)], 4, mat=mat, rot_y=math.pi / 4), node_name="PyrBody")
    scene.add_geometry(revolved_mesh([(0.58 * scale, 3.66 * scale), (0.02 * scale, 4.44 * scale)], 4, mat=mat_gold, rot_y=math.pi / 4), node_name="PyrApex")
    return scene


def build_roman_scene(rom_img, scale=1.0):
    mat = make_pbr_mat("Mat_RomanMarble", pil_img=rom_img, roughness=0.48, metallic=0.06)
    scene = trimesh.Scene()
    for st in range(3):
        scene.add_geometry(uv_box_mesh(((7.1 - st * 0.34) * scale, 0.18 * scale, (3.6 - st * 0.28) * scale), translate=(0, (0.09 + st * 0.18) * scale, 0), mat=mat), node_name=f"RomStep_{st}")
    for i in range(5):
        cx = (-2.6 + i * 1.3) * scale
        scene.add_geometry(revolved_mesh([(0.26 * scale, 0.54 * scale), (0.20 * scale, 0.72 * scale), (0.18 * scale, 3.16 * scale), (0.29 * scale, 3.38 * scale)], 18, mat=mat, translate=(cx, 0, 0.6 * scale)), node_name=f"RomCol_{i+1}")
    scene.add_geometry(uv_box_mesh((6.8 * scale, 0.44 * scale, 2.25 * scale), translate=(0, 3.60 * scale, 0.35 * scale), mat=mat), node_name="RomEnt")
    # Triangular pediment
    s = scale
    verts = np.array([
        [-3.5 * s, 3.82 * s, -0.78 * s], [3.5 * s, 3.82 * s, -0.78 * s], [0.0, 5.08 * s, -0.78 * s],
        [-3.5 * s, 3.82 * s, 1.48 * s], [3.5 * s, 3.82 * s, 1.48 * s], [0.0, 5.08 * s, 1.48 * s],
    ], dtype=np.float64)
    faces = np.array([
        [0, 2, 1], [3, 4, 5],
        [0, 1, 4], [0, 4, 3],
        [1, 2, 5], [1, 5, 4],
        [2, 0, 3], [2, 3, 5],
    ], dtype=np.int64)
    ped = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
    ped.fix_normals()
    ped_uv = np.array([[0, 0], [1, 0], [0.5, 1], [0, 0], [1, 0], [0.5, 1]], dtype=np.float64)
    ped.visual = TextureVisuals(uv=ped_uv, material=mat)
    scene.add_geometry(ped, node_name="RomPediment")
    return scene


def add_scene_transformed(dst, src, translate=(0, 0, 0), scale=1.0, prefix="Sub"):
    tf = np.eye(4)
    tf[0, 0] = tf[1, 1] = tf[2, 2] = scale
    tf[0, 3], tf[1, 3], tf[2, 3] = translate
    for name, geom in src.geometry.items():
        g = geom.copy()
        g.apply_transform(tf)
        dst.add_geometry(g, node_name=f"{prefix}_{name}")


def main():
    os.makedirs(CHAR_TEX_DIR, exist_ok=True)
    os.makedirs(OUT_DIR, exist_ok=True)

    mete_sheet, mete_sheet_path = build_uv_sheet_mete_han()
    print(f"UV sheet saved: {mete_sheet_path}")

    map_img = load_rgba(os.path.join(OBJ_TEX_DIR, "tex_map_world.png"))
    zig_img = load_rgba(os.path.join(OBJ_TEX_DIR, "tex_ziggurat_brick.png"))
    pyr_img = load_rgba(os.path.join(OBJ_TEX_DIR, "tex_egypt_stone.png"))
    rom_img = load_rgba(os.path.join(OBJ_TEX_DIR, "tex_roman_marble.png"))
    yurt_img = load_rgba(os.path.join(OBJ_TEX_DIR, "tex_steppe_yurt.png"))

    s_mete = build_mete_han_scene(mete_sheet)
    s_yurt = build_yurt_scene(yurt_img, radius=1.55)
    s_zig = build_ziggurat_scene(zig_img, scale=0.68)
    s_pyr = build_pyramid_scene(pyr_img, scale=0.62)
    s_rom = build_roman_scene(rom_img, scale=0.58)

    exports = {
        "tarih9_figur_mete_han.glb": s_mete,
        "tarih9_otag_yurt.glb": s_yurt,
        "tarih9_ziggurat.glb": s_zig,
        "tarih9_piramit.glb": s_pyr,
        "tarih9_roma_tapinagi.glb": s_rom,
    }
    for fname, sc in exports.items():
        outp = os.path.join(OUT_DIR, fname)
        sc.export(outp)
        print(f"GLB exported: {outp} ({os.path.getsize(outp)} bytes)")

    # Combined showcase diorama
    diorama = trimesh.Scene()
    mat_map = make_pbr_mat("Mat_WorldMap", pil_img=map_img, roughness=0.65)
    mat_rim = make_pbr_mat("Mat_MapRim", base_color=[108, 62, 32, 255], roughness=0.72, metallic=0.1)
    # Map top deck (plane box with clean top UV)
    top_v = np.array([[-8.0, 0.0, 6.8], [8.0, 0.0, 6.8], [8.0, 0.0, -6.8], [-8.0, 0.0, -6.8]], dtype=np.float64)
    top_f = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.int64)
    top_uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], dtype=np.float64)
    deck = trimesh.Trimesh(vertices=top_v, faces=top_f, process=False)
    deck.visual = TextureVisuals(uv=top_uv, material=mat_map)
    diorama.add_geometry(deck, node_name="WorldMapDeck")
    diorama.add_geometry(uv_box_mesh((16.8, 0.55, 14.4), translate=(0, -0.32, 0), mat=mat_rim), node_name="WorldMapBase")

    add_scene_transformed(diorama, s_zig, translate=(-4.2, 0.0, -1.6), scale=0.82, prefix="Ziggurat")
    add_scene_transformed(diorama, s_pyr, translate=(4.2, 0.0, -1.6), scale=0.82, prefix="Pyramid")
    add_scene_transformed(diorama, s_rom, translate=(-4.2, 0.0, 2.8), scale=0.78, prefix="RomanTemple")
    add_scene_transformed(diorama, s_yurt, translate=(4.0, 0.0, 2.6), scale=0.95, prefix="Otag")
    add_scene_transformed(diorama, s_mete, translate=(0.0, 0.0, 1.8), scale=1.18, prefix="MeteHan")

    dio_path = os.path.join(OUT_DIR, "tarih9_diorama_sahne.glb")
    diorama.export(dio_path)
    print(f"GLB diorama exported: {dio_path} ({os.path.getsize(dio_path)} bytes)")


if __name__ == "__main__":
    main()
