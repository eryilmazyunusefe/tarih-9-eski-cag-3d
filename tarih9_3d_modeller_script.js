/**
 * tarih9_3d_modeller_script.js
 * MEB 9. Sinif Tarih (s. 66-161) — Blender Uyumlu Yumusak Heykelsi 3D Modeller & Nano Banana UV Motoru
 * Standalone UMD/ES5 module (Three.js r128 compatible) attaching to window.Tarih9Models
 */
(function (root) {
  'use strict';

  function hexStr(c) {
    if (typeof c === 'string') return c;
    return '#' + ('000000' + (c || 0).toString(16)).slice(-6);
  }

  /**
   * Remaps any smooth Three.js geometry UV attribute into a sub-rectangle [u0..u1] x [v0..v1].
   * Matches our unified Blender / Three.js 512x512 4-quadrant organic skin sheet layout:
   *   Top-Left     (0.0, 0.5, 0.5, 1.0): Yuz & Kafa (Face & Head, spherical UV)
   *   Top-Right    (0.5, 0.5, 1.0, 1.0): Govde & Kaftan (Torso & Robe, cylindrical UV)
   *   Bottom-Left  (0.0, 0.0, 0.5, 0.5): Kollar & Eller (Arms & Hands)
   *   Bottom-Right (0.5, 0.0, 1.0, 0.5): Bacaklar & Cizme (Legs & Boots)
   */
  function remapGeometryUV(geo, u0, v0, u1, v1) {
    var uv = geo.attributes.uv;
    if (!uv) return geo;
    var du = u1 - u0;
    var dv = v1 - v0;
    for (var i = 0; i < uv.count; i++) {
      uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
    }
    uv.needsUpdate = true;
    return geo;
  }

  /**
   * Builds a subtle grayscale bump texture from a color UV canvas for tactile cloth/stone shading.
   */
  function makeSculptedBumpTexture(THREE, sourceCanvas) {
    var c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    var ctx = c.getContext('2d');
    ctx.drawImage(sourceCanvas, 0, 0, 256, 256);
    var img = ctx.getImageData(0, 0, 256, 256);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var lum = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
      d[i] = lum;
      d[i + 1] = lum;
      d[i + 2] = lum;
    }
    ctx.putImageData(img, 0, 0);
    var tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Reusable elliptical anatomical loft geometry (outward-facing winding, UV seam hidden at -Z).
   * rings: [{ y, rx, rz, ox, oz, pleatAmp, pleatFreq }]
   */
  function buildAnatomicalLoftGeo(THREE, rings, segs, uvRect) {
    var u0 = uvRect ? uvRect[0] : 0, v0 = uvRect ? uvRect[1] : 0;
    var u1 = uvRect ? uvRect[2] : 1, v1 = uvRect ? uvRect[3] : 1;
    var cols = segs + 1;
    var yMin = rings[0].y, yMax = rings[0].y;
    for (var k = 1; k < rings.length; k++) {
      if (rings[k].y < yMin) yMin = rings[k].y;
      if (rings[k].y > yMax) yMax = rings[k].y;
    }
    var ySpan = Math.max(1e-5, yMax - yMin);
    var positions = [];
    var uvs = [];
    var indices = [];

    for (var i = 0; i < rings.length; i++) {
      var rg = rings[i];
      var ox = rg.ox || 0, oz = rg.oz || 0;
      var pAmp = rg.pleatAmp || 0, pFreq = rg.pleatFreq || 6;
      var vn = (rg.y - yMin) / ySpan;
      for (var j = 0; j < cols; j++) {
        var un = j / segs;
        var ang = Math.PI + un * Math.PI * 2; // seam at -Z, front center u=0.5 at +Z
        var rMul = pAmp ? (1 + pAmp * Math.cos(ang * pFreq)) : 1;
        positions.push(
          ox + rg.rx * rMul * Math.sin(ang),
          rg.y,
          oz + rg.rz * rMul * Math.cos(ang)
        );
        uvs.push(u0 + un * (u1 - u0), v0 + vn * (v1 - v0));
      }
    }

    for (var i2 = 0; i2 < rings.length - 1; i2++) {
      for (var j2 = 0; j2 < segs; j2++) {
        var a = i2 * cols + j2;
        var b = a + 1;
        var c = (i2 + 1) * cols + j2 + 1;
        var d = (i2 + 1) * cols + j2;
        indices.push(a, b, c, a, c, d); // outward normals
      }
    }

    // Bottom cap
    if (rings[0].rx > 0.005 || rings[0].rz > 0.005) {
      var cBot = positions.length / 3;
      positions.push(rings[0].ox || 0, rings[0].y, rings[0].oz || 0);
      uvs.push((u0 + u1) * 0.5, v0);
      for (var jb = 0; jb < segs; jb++) indices.push(jb + 1, jb, cBot);
    }
    // Top cap
    var last = rings[rings.length - 1];
    if (last.rx > 0.005 || last.rz > 0.005) {
      var topRow = (rings.length - 1) * cols;
      var cTop = positions.length / 3;
      positions.push(last.ox || 0, last.y, last.oz || 0);
      uvs.push((u0 + u1) * 0.5, v1);
      for (var jt = 0; jt < segs; jt++) indices.push(topRow + jt, topRow + jt + 1, cTop);
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sculpted anatomical human head geometry (cranium, cheekbones, eye recesses, jaw taper & chin).
   */
  function buildSculptedHeadGeo(THREE, r) {
    var geo = remapGeometryUV(
      new THREE.SphereGeometry(r, 32, 24, -Math.PI * 0.5, Math.PI * 2),
      0.0, 0.5, 0.5, 1.0
    );
    var pos = geo.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      var nx = x / r, ny = y / r, nz = z / r;
      // Natural human ovoid head proportions
      x *= 0.88;
      y *= 1.14;
      z *= 0.96;
      // Jaw taper & sculpted chin
      if (ny < -0.02) {
        var jt = Math.min(1, (-0.02 - ny) / 0.98);
        x *= (1.0 - 0.42 * jt * jt);
        if (nz > 0) z += 0.045 * r * Math.sin(jt * Math.PI);
        if (nz < -0.15) z *= (1.0 - 0.16 * jt);
      }
      // Subtle cheekbone fullness
      if (nz > 0.35 && ny > -0.22 && ny < 0.08) {
        var cheek = Math.exp(-Math.pow((Math.abs(nx) - 0.52) / 0.25, 2) - Math.pow((ny + 0.08) / 0.14, 2));
        z += 0.032 * r * cheek;
        x += (nx >= 0 ? 1 : -1) * 0.025 * r * cheek;
      }
      // Gentle eye-socket recesses
      if (nz > 0.52 && ny > -0.02 && ny < 0.26) {
        var sock = Math.exp(-Math.pow((Math.abs(nx) - 0.34) / 0.18, 2) - Math.pow((ny - 0.10) / 0.13, 2));
        z -= 0.055 * r * sock;
      }
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Synthesizes a clean painterly 512x512 4-quadrant Nano Banana UV skin & costume sheet.
   * Top-Left is pure smooth human skin tone + cheek blush + forehead highlight (NO pasted 2D sticker!).
   */
  function synthesizeOrganicAvatarSkin(spec, portraitImg, fabricImg) {
    var c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    var ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;

    var skin = hexStr(spec.skin || 0xf1c29f);
    var cloth = hexStr(spec.cloth || 0x2e6db4);
    var pants = hexStr(spec.pants || 0x2b3a55);
    var accent = hexStr(spec.accent || 0xe5a92e);
    var shoe = hexStr(spec.shoe || 0x4a2614);

    // Quadrant 1 (Top-Left 0..256, 0..256): CLEAN HUMAN SKIN TONE & BLUSH
    ctx.fillStyle = skin;
    ctx.fillRect(0, 0, 256, 256);
    // Warm sunlit forehead / nose-bridge highlight
    var hi = ctx.createRadialGradient(128, 108, 10, 128, 118, 92);
    hi.addColorStop(0, 'rgba(255, 240, 224, 0.36)');
    hi.addColorStop(1, 'rgba(255, 240, 224, 0)');
    ctx.fillStyle = hi;
    ctx.fillRect(0, 0, 256, 256);
    // Soft rosy cheek blush centered at left/right cheeks (u_local ~ 0.40, 0.60)
    [102, 154].forEach(function (cx) {
      var blush = ctx.createRadialGradient(cx, 146, 2, cx, 146, 24);
      blush.addColorStop(0, 'rgba(218, 110, 102, 0.28)');
      blush.addColorStop(1, 'rgba(218, 110, 102, 0)');
      ctx.fillStyle = blush;
      ctx.beginPath(); ctx.arc(cx, 146, 24, 0, Math.PI * 2); ctx.fill();
    });
    // Gentle jaw / neck ambient occlusion shading along bottom
    var jawShade = ctx.createLinearGradient(0, 175, 0, 256);
    jawShade.addColorStop(0, 'rgba(90, 42, 22, 0)');
    jawShade.addColorStop(1, 'rgba(90, 42, 22, 0.22)');
    ctx.fillStyle = jawShade;
    ctx.fillRect(0, 175, 256, 81);
    // Soft brow-bone warmth
    ctx.fillStyle = 'rgba(130, 68, 42, 0.12)';
    ctx.fillRect(88, 98, 80, 14);

    // Quadrant 2 (Top-Right 256..512, 0..256): GOVDE & KAFTAN / KIYAFET
    ctx.save();
    ctx.fillStyle = cloth;
    ctx.fillRect(256, 0, 256, 256);
    if (fabricImg && (fabricImg.naturalWidth || fabricImg.width)) {
      ctx.globalAlpha = 0.42;
      ctx.drawImage(fabricImg, 256, 0, 256, 256);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.30;
      ctx.fillStyle = cloth;
      ctx.fillRect(256, 0, 256, 256);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1.0;
    }
    // Collar embroidery & center lapel placket
    ctx.fillStyle = accent;
    ctx.fillRect(256, 0, 256, 16);
    ctx.fillStyle = 'rgba(35, 18, 8, 0.22)';
    ctx.fillRect(378, 16, 12, 240);
    ctx.fillStyle = accent;
    ctx.fillRect(382, 16, 4, 240);
    // Subtle waist seam shadow & hem trim
    ctx.fillStyle = 'rgba(28, 14, 6, 0.28)';
    ctx.fillRect(256, 212, 256, 24);
    ctx.fillStyle = accent;
    ctx.fillRect(256, 242, 256, 10);
    ctx.restore();

    // Quadrant 3 (Bottom-Left 0..256, 256..512): KOLLAR & ELLER
    ctx.save();
    ctx.fillStyle = cloth;
    ctx.fillRect(0, 256, 256, 194);
    if (fabricImg && (fabricImg.naturalWidth || fabricImg.width)) {
      var fw = fabricImg.naturalWidth || fabricImg.width;
      var fh = fabricImg.naturalHeight || fabricImg.height;
      ctx.globalAlpha = 0.38;
      ctx.drawImage(fabricImg, 0, 0, fw, fh * 0.72, 0, 256, 256, 194);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = cloth;
      ctx.fillRect(0, 256, 256, 194);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1.0;
    }
    ctx.fillStyle = accent;
    ctx.fillRect(0, 440, 256, 10);
    ctx.fillStyle = skin;
    ctx.fillRect(0, 450, 256, 62);
    ctx.restore();

    // Quadrant 4 (Bottom-Right 256..512, 256..512): ETEK / PANTOLON & CIZME
    ctx.save();
    var legCol = spec.robe ? cloth : pants;
    ctx.fillStyle = legCol;
    ctx.fillRect(256, 256, 256, 178);
    if (fabricImg && (fabricImg.naturalWidth || fabricImg.width) && spec.robe) {
      var rw = fabricImg.naturalWidth || fabricImg.width;
      var rh = fabricImg.naturalHeight || fabricImg.height;
      ctx.drawImage(fabricImg, 0, rh * 0.30, rw, rh * 0.70, 256, 256, 256, 178);
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = legCol;
      ctx.fillRect(256, 256, 256, 178);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1.0;
    }
    ctx.fillStyle = accent;
    ctx.fillRect(256, 424, 256, 10);
    ctx.fillStyle = shoe;
    ctx.fillRect(256, 434, 256, 78);
    ctx.restore();

    return c;
  }

  /**
   * Builds a smooth sculpted organic 3D monument/object UV sheet (512x512).
   */
  function synthesizeSculptedMonumentSheet(slotKey, nanoImg) {
    var c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    var ctx = c.getContext('2d');
    var fallbacks = {
      world_map: '#589448', ziggurat: '#c58a4c', pyramid: '#e3c378',
      anatolia: '#cbb898', roman: '#eaedf1', yurt: '#f2ead7', horse: '#7b4924'
    };
    ctx.fillStyle = fallbacks[slotKey] || '#c89b5d';
    ctx.fillRect(0, 0, 512, 512);
    if (nanoImg && (nanoImg.naturalWidth || nanoImg.width)) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(nanoImg, 0, 0, 512, 512);
    }
    return c;
  }

  /**
   * True Anatomical Stylized 3D Human Figure (~6.5-head Pixar/storybook proportions).
   * Elliptical loft torso/skirt, sculpted cranium/jaw head, layered 3D eyes/eyelids/brows/nose/lips,
   * multi-lock hairstyles, 2-joint articulated arms + sculpted hands/thumbs, pelvis/thigh/knee/calf/boots.
   */
  function buildSculptedAvatarModel(THREE, skinTexture, spec, scale) {
    var s = scale || 1.0;
    var cfg = spec || {};
    var isFem = (cfg.gender === 'f');
    var root = new THREE.Group();

    var mat = new THREE.MeshStandardMaterial({ map: skinTexture, roughness: 0.72, metalness: 0.04 });
    var skinMat = new THREE.MeshStandardMaterial({ color: cfg.skin || 0xf1c29f, roughness: 0.64, metalness: 0.02 });
    var hairMat = new THREE.MeshStandardMaterial({ color: cfg.hair || 0x3b2416, roughness: 0.76, metalness: 0.05 });
    var lipMat = new THREE.MeshStandardMaterial({ color: isFem ? 0xc96b6b : 0xb86f66, roughness: 0.45, metalness: 0.04 });
    var goldMat = new THREE.MeshStandardMaterial({ color: cfg.accent || 0xe5a92e, roughness: 0.30, metalness: 0.74 });
    var leatherMat = new THREE.MeshStandardMaterial({ color: cfg.shoe || 0x4a2614, roughness: 0.60, metalness: 0.08 });
    var clothSolid = new THREE.MeshStandardMaterial({ color: cfg.cloth || 0x2e6db4, roughness: 0.74, metalness: 0.04 });

    // ---------- 1. UPPER TORSO (elliptical human cross-section, UV Top-Right) ----------
    var shW = (isFem ? 0.215 : 0.252) * s;
    var waistW = (isFem ? 0.145 : 0.175) * s;
    var hipW = (isFem ? 0.205 : 0.198) * s;
    var torsoRings = [
      { y: 0.92 * s, rx: hipW,         rz: 0.148 * s },
      { y: 1.04 * s, rx: waistW,       rz: 0.132 * s },
      { y: 1.16 * s, rx: (isFem ? 0.168 : 0.195) * s, rz: 0.145 * s, oz: 0.005 * s },
      { y: 1.28 * s, rx: (isFem ? 0.196 : 0.226) * s, rz: 0.158 * s, oz: 0.010 * s },
      { y: 1.40 * s, rx: (isFem ? 0.210 : 0.244) * s, rz: (isFem ? 0.166 : 0.160) * s, oz: 0.010 * s },
      { y: 1.50 * s, rx: shW,          rz: 0.140 * s },
      { y: 1.57 * s, rx: 0.152 * s,    rz: 0.110 * s },
      { y: 1.60 * s, rx: 0.088 * s,    rz: 0.082 * s }
    ];
    var torso = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, torsoRings, 28, [0.5, 0.5, 1.0, 1.0]), mat);
    torso.castShadow = true; torso.receiveShadow = true;
    root.add(torso);

    // Sculpted 3D Collar Trim & Waist Belt with Brass Buckle
    var collar = new THREE.Mesh(new THREE.TorusGeometry(0.104 * s, 0.020 * s, 10, 24), goldMat);
    collar.scale.set(1.08, 0.92, 1.0);
    collar.rotation.x = Math.PI * 0.5 + 0.12;
    collar.position.set(0, 1.56 * s, 0.01 * s);
    root.add(collar);

    var beltScaleZ = (0.138 * s) / (waistW * 1.03);
    var belt = new THREE.Mesh(new THREE.TorusGeometry(waistW * 1.03, 0.028 * s, 10, 28), leatherMat);
    belt.scale.set(1.02, beltScaleZ, 1.0);
    belt.rotation.x = Math.PI / 2;
    belt.position.set(0, 1.04 * s, 0);
    belt.castShadow = true;
    root.add(belt);
    var buckle = new THREE.Mesh(new THREE.BoxGeometry(0.068 * s, 0.056 * s, 0.024 * s), goldMat);
    buckle.position.set(0, 1.04 * s, 0.156 * s);
    root.add(buckle);

    // ---------- 2. NECK ----------
    var neckRings = [
      { y: 1.55 * s, rx: 0.076 * s, rz: 0.074 * s },
      { y: 1.65 * s, rx: 0.065 * s, rz: 0.064 * s, oz: 0.004 * s },
      { y: 1.75 * s, rx: 0.070 * s, rz: 0.068 * s, oz: 0.008 * s }
    ];
    var neck = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, neckRings, 20, [0.05, 0.55, 0.45, 0.70]), skinMat);
    neck.castShadow = true; neck.receiveShadow = true;
    root.add(neck);

    // ---------- 3. SCULPTED ANATOMICAL HEAD & LAYERED 3D FACE ----------
    var headGroup = new THREE.Group();
    headGroup.position.set(0, 1.88 * s, 0.012 * s);

    var headR = 0.21 * s;
    var headMesh = new THREE.Mesh(buildSculptedHeadGeo(THREE, headR), mat);
    headMesh.castShadow = true; headMesh.receiveShadow = true;
    headGroup.add(headMesh);

    // Sculpted Ears (tucked cleanly against skull sides)
    [-0.182, 0.182].forEach(function (ex) {
      var ear = new THREE.Mesh(new THREE.SphereGeometry(0.038 * s, 12, 10), skinMat);
      ear.scale.set(0.45, 1.15, 0.72);
      ear.position.set(ex * s, -0.006 * s, -0.01 * s);
      headGroup.add(ear);
    });

    // Sculpted Nose (bridge + rounded tip)
    var noseBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.012 * s, 0.020 * s, 0.072 * s, 10), skinMat);
    noseBridge.position.set(0, -0.002 * s, 0.188 * s);
    noseBridge.rotation.x = -0.26;
    headGroup.add(noseBridge);
    var noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.022 * s, 12, 10), skinMat);
    noseTip.scale.set(1.08, 0.88, 1.12);
    noseTip.position.set(0, -0.034 * s, 0.200 * s);
    headGroup.add(noseTip);

    // Layered Expressive 3D Eyes + Eyelids (blinking) + Curved Brows
    var scleraMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.16, metalness: 0.05 });
    var irisMat = new THREE.MeshStandardMaterial({ color: cfg.eyeCol || 0x4a2f1d, roughness: 0.22, metalness: 0.1 });
    var pupilMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
    var specMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    var lashMat = new THREE.MeshStandardMaterial({ color: 0x1e130c, roughness: 0.65 });
    var eyelids = [], brows = [];

    [-0.068, 0.068].forEach(function (ex, idx) {
      var eyeG = new THREE.Group();
      eyeG.position.set(ex * s, 0.024 * s, 0.166 * s);
      var sclera = new THREE.Mesh(new THREE.SphereGeometry(0.031 * s, 14, 12), scleraMat);
      sclera.scale.set(1.06, 0.92, 0.82);
      eyeG.add(sclera);
      var iris = new THREE.Mesh(new THREE.SphereGeometry(0.019 * s, 12, 10), irisMat);
      iris.scale.set(1.0, 1.0, 0.45);
      iris.position.set(0, 0, 0.022 * s);
      eyeG.add(iris);
      var pupil = new THREE.Mesh(new THREE.SphereGeometry(0.010 * s, 10, 8), pupilMat);
      pupil.scale.set(1.0, 1.0, 0.42);
      pupil.position.set(0, 0, 0.028 * s);
      eyeG.add(pupil);
      var catchlight = new THREE.Mesh(new THREE.SphereGeometry(0.0052 * s, 8, 6), specMat);
      catchlight.position.set(0.008 * s, 0.008 * s, 0.031 * s);
      eyeG.add(catchlight);

      // Upper eyelid cap (scales vertically around pivot when blinking)
      var lidPivot = new THREE.Group();
      var lidCap = new THREE.Mesh(
        new THREE.SphereGeometry(0.034 * s, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.50),
        skinMat
      );
      lidCap.scale.set(1.08, 0.98, 0.88);
      lidCap.rotation.x = -0.35;
      lidPivot.add(lidCap);
      var lash = new THREE.Mesh(new THREE.TorusGeometry(0.032 * s, 0.004 * s, 6, 14, Math.PI), lashMat);
      lash.position.set(0, 0.006 * s, 0.018 * s);
      lash.rotation.x = 0.25;
      lidPivot.add(lash);
      lidPivot.scale.y = 0.26; // slightly open eyelid rim by default
      eyeG.add(lidPivot);
      eyelids.push(lidPivot);
      headGroup.add(eyeG);

      // Arched Eyebrow
      var brow = new THREE.Mesh(new THREE.TorusGeometry(0.038 * s, 0.0075 * s, 8, 14, Math.PI * 0.72), hairMat);
      brow.position.set(ex * s, 0.056 * s, 0.172 * s);
      brow.rotation.z = Math.PI * 0.14 + (idx === 0 ? 0.06 : -0.06);
      brow.rotation.x = -0.22;
      headGroup.add(brow);
      brows.push(brow);
    });

    // Sculpted Lips & Dark Mouth Cavity (lower lip opens during speech)
    var mouthCavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.034 * s, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x3b0f14, transparent: true, opacity: 0 })
    );
    mouthCavity.scale.set(1.2, 0.55, 0.35);
    mouthCavity.position.set(0, -0.095 * s, 0.173 * s);
    headGroup.add(mouthCavity);

    var upperLip = new THREE.Mesh(new THREE.SphereGeometry(0.032 * s, 12, 8), lipMat);
    upperLip.scale.set(1.32, 0.34, 0.45);
    upperLip.position.set(0, -0.086 * s, 0.180 * s);
    headGroup.add(upperLip);

    var lowerLip = new THREE.Mesh(new THREE.SphereGeometry(0.030 * s, 12, 8), lipMat);
    lowerLip.scale.set(1.18, 0.38, 0.48);
    lowerLip.position.set(0, -0.102 * s, 0.178 * s);
    headGroup.add(lowerLip);

    // Multi-Lock Sculpted Hairstyles
    var backHair = new THREE.Mesh(
      new THREE.SphereGeometry(headR * 1.01, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    backHair.scale.set(0.92, 1.15, 1.02);
    backHair.position.set(0, 0.025 * s, -0.022 * s);
    backHair.rotation.x = -0.34;
    backHair.castShadow = true;
    headGroup.add(backHair);

    // Soft side temple hair locks
    [-0.165, 0.165].forEach(function (tx) {
      var lock = new THREE.Mesh(new THREE.CylinderGeometry(0.024 * s, 0.012 * s, 0.16 * s, 10), hairMat);
      lock.position.set(tx * s, 0.04 * s, 0.06 * s);
      lock.rotation.z = tx < 0 ? 0.12 : -0.12;
      headGroup.add(lock);
    });

    // Swept front bangs (skip under full helmets/nemes/bork)
    var hs = cfg.hairStyle || 'short';
    if (hs !== 'helmet' && hs !== 'nemes' && hs !== 'bork' && hs !== 'skullcap') {
      [-0.085, -0.02, 0.055, 0.115].forEach(function (bx, bi) {
        var bang = new THREE.Mesh(new THREE.ConeGeometry(0.045 * s, 0.13 * s, 10), hairMat);
        bang.position.set(bx * s, 0.155 * s, (0.145 - Math.abs(bx) * 0.25) * s);
        bang.rotation.x = 0.72;
        bang.rotation.z = (bi < 2 ? 0.42 : -0.35);
        bang.castShadow = true;
        headGroup.add(bang);
      });
    }

    if (hs === 'ponytail') {
      var ptTie = new THREE.Mesh(new THREE.TorusGeometry(0.042 * s, 0.014 * s, 8, 14), goldMat);
      ptTie.position.set(0, 0.04 * s, -0.21 * s);
      headGroup.add(ptTie);
      var ptMesh = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: -0.30 * s, rx: 0.012 * s, rz: 0.012 * s },
        { y: -0.18 * s, rx: 0.058 * s, rz: 0.046 * s },
        { y: -0.04 * s, rx: 0.072 * s, rz: 0.058 * s },
        { y: 0.04 * s,  rx: 0.040 * s, rz: 0.036 * s }
      ], 14), hairMat);
      ptMesh.position.set(0, 0.01 * s, -0.23 * s);
      ptMesh.rotation.x = 0.28;
      ptMesh.castShadow = true;
      headGroup.add(ptMesh);
    } else if (hs === 'bun') {
      var bun = new THREE.Mesh(new THREE.SphereGeometry(0.092 * s, 16, 12), hairMat);
      bun.position.set(0, 0.16 * s, -0.175 * s);
      bun.castShadow = true;
      headGroup.add(bun);
      var pin = new THREE.Mesh(new THREE.CylinderGeometry(0.008 * s, 0.008 * s, 0.24 * s, 8), goldMat);
      pin.rotation.z = 1.1;
      pin.position.set(0, 0.165 * s, -0.175 * s);
      headGroup.add(pin);
    } else if (hs === 'braids') {
      [-0.14, 0.14].forEach(function (bx) {
        var br = new THREE.Mesh(new THREE.CylinderGeometry(0.030 * s, 0.020 * s, 0.36 * s, 10), hairMat);
        br.position.set(bx * s, -0.14 * s, -0.06 * s);
        br.rotation.z = bx < 0 ? 0.12 : -0.12;
        headGroup.add(br);
      });
    } else if (hs === 'curly') {
      [[-0.1,0.22,0.04],[0.1,0.22,0.04],[0,0.25,-0.02],[-0.15,0.16,-0.06],[0.15,0.16,-0.06]].forEach(function (cp) {
        var curl = new THREE.Mesh(new THREE.SphereGeometry(0.072 * s, 10, 8), hairMat);
        curl.position.set(cp[0] * s, cp[1] * s, cp[2] * s);
        headGroup.add(curl);
      });
    } else if (hs === 'wavy') {
      var backWave = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * s, 0.17 * s, 0.28 * s, 16), hairMat);
      backWave.scale.set(1.0, 1.0, 0.55);
      backWave.position.set(0, -0.08 * s, -0.14 * s);
      backWave.castShadow = true;
      headGroup.add(backWave);
    }

    // Authentic Sculpted Facial Hair (never covers nose/eyes)
    var beardType = (cfg.beard === true) ? 'full' : (cfg.beard || null);
    if (beardType === 'full' || beardType === 'mustache' || beardType === 'goatee') {
      [-0.038, 0.038].forEach(function (mx) {
        var st = new THREE.Mesh(new THREE.SphereGeometry(0.028 * s, 10, 8), hairMat);
        st.scale.set(1.45, 0.42, 0.58);
        st.position.set(mx * s, -0.064 * s, 0.184 * s);
        st.rotation.z = mx < 0 ? 0.25 : -0.25;
        headGroup.add(st);
      });
    }
    if (beardType === 'full') {
      var bJaw = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: -0.28 * s, rx: 0.055 * s, rz: 0.045 * s, oz: 0.08 * s },
        { y: -0.21 * s, rx: 0.115 * s, rz: 0.088 * s, oz: 0.065 * s },
        { y: -0.12 * s, rx: 0.148 * s, rz: 0.105 * s, oz: 0.045 * s }
      ], 16), hairMat);
      bJaw.position.set(0, 0, 0.045 * s);
      bJaw.castShadow = true;
      headGroup.add(bJaw);
    } else if (beardType === 'goatee' || beardType === 'pharaoh') {
      var gt = new THREE.Mesh(new THREE.ConeGeometry(beardType === 'pharaoh' ? 0.038 * s : 0.058 * s, beardType === 'pharaoh' ? 0.24 * s : 0.13 * s, 10), beardType === 'pharaoh' ? goldMat : hairMat);
      gt.rotation.x = Math.PI + 0.18;
      gt.position.set(0, beardType === 'pharaoh' ? -0.26 * s : -0.21 * s, 0.145 * s);
      headGroup.add(gt);
    }

    // Historical Headgear
    if (hs === 'bork') {
      var furMat = new THREE.MeshStandardMaterial({ color: 0xf1e8d6, roughness: 0.92 });
      var brim = new THREE.Mesh(new THREE.TorusGeometry(0.195 * s, 0.052 * s, 12, 24), furMat);
      brim.scale.set(0.95, 1.05, 1.0);
      brim.rotation.x = Math.PI / 2;
      brim.position.set(0, 0.13 * s, -0.01 * s);
      brim.castShadow = true;
      headGroup.add(brim);
      var cone = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: 0.14 * s, rx: 0.18 * s, rz: 0.19 * s },
        { y: 0.25 * s, rx: 0.145 * s, rz: 0.155 * s },
        { y: 0.36 * s, rx: 0.078 * s, rz: 0.082 * s },
        { y: 0.41 * s, rx: 0.015 * s, rz: 0.015 * s }
      ], 22), new THREE.MeshStandardMaterial({ color: cfg.hatColor || 0x1d3557, roughness: 0.72 }));
      cone.castShadow = true;
      headGroup.add(cone);
      var plume = new THREE.Mesh(new THREE.SphereGeometry(0.036 * s, 10, 8), goldMat);
      plume.position.set(0, 0.42 * s, 0);
      headGroup.add(plume);
    } else if (hs === 'nemes') {
      var lapisMat = new THREE.MeshStandardMaterial({ color: 0x1a4b9e, roughness: 0.50, metalness: 0.12 });
      var nCrown = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: 0.11 * s, rx: 0.205 * s, rz: 0.215 * s },
        { y: 0.22 * s, rx: 0.22 * s,  rz: 0.225 * s },
        { y: 0.31 * s, rx: 0.13 * s,  rz: 0.14 * s },
        { y: 0.34 * s, rx: 0.02 * s,  rz: 0.02 * s }
      ], 22), goldMat);
      nCrown.castShadow = true;
      headGroup.add(nCrown);
      [-0.195, 0.195].forEach(function (fx) {
        var flap = new THREE.Mesh(new THREE.CylinderGeometry(0.052 * s, 0.095 * s, 0.38 * s, 12), lapisMat);
        flap.scale.set(0.65, 1.0, 1.25);
        flap.position.set(fx * s, -0.04 * s, -0.01 * s);
        flap.rotation.z = fx < 0 ? 0.18 : -0.18;
        headGroup.add(flap);
      });
      var uraeus = new THREE.Mesh(new THREE.ConeGeometry(0.022 * s, 0.08 * s, 8), goldMat);
      uraeus.position.set(0, 0.19 * s, 0.215 * s);
      headGroup.add(uraeus);
    } else if (hs === 'helmet') {
      var bronze = new THREE.MeshStandardMaterial({ color: 0xb98a4a, roughness: 0.32, metalness: 0.78 });
      var dome = new THREE.Mesh(new THREE.SphereGeometry(0.22 * s, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.54), bronze);
      dome.scale.set(0.92, 1.12, 1.0);
      dome.position.set(0, 0.045 * s, -0.01 * s);
      dome.castShadow = true;
      headGroup.add(dome);
      var crest = new THREE.Mesh(new THREE.TorusGeometry(0.19 * s, 0.048 * s, 10, 22, Math.PI * 0.92), new THREE.MeshStandardMaterial({ color: 0xc92a2a, roughness: 0.85 }));
      crest.rotation.y = Math.PI / 2;
      crest.rotation.z = 0.12;
      crest.position.set(0, 0.18 * s, -0.02 * s);
      crest.castShadow = true;
      headGroup.add(crest);
    } else if (hs === 'crown') {
      var circlet = new THREE.Mesh(new THREE.TorusGeometry(0.195 * s, 0.024 * s, 10, 28), goldMat);
      circlet.scale.set(0.93, 1.04, 1.0);
      circlet.rotation.x = Math.PI / 2;
      circlet.position.set(0, 0.13 * s, 0);
      headGroup.add(circlet);
      for (var cr = 0; cr < 5; cr++) {
        var ca = (cr / 5) * Math.PI * 2;
        var spk = new THREE.Mesh(new THREE.ConeGeometry(0.028 * s, 0.105 * s, 8), goldMat);
        spk.position.set(Math.sin(ca) * 0.18 * s, 0.19 * s, Math.cos(ca) * 0.19 * s);
        headGroup.add(spk);
      }
    } else if (hs === 'laurel') {
      var lr = new THREE.Mesh(new THREE.TorusGeometry(0.198 * s, 0.018 * s, 8, 28), new THREE.MeshStandardMaterial({ color: 0x3b8c47, roughness: 0.65 }));
      lr.scale.set(0.93, 1.04, 1.0);
      lr.rotation.x = Math.PI / 2;
      lr.position.set(0, 0.12 * s, 0);
      headGroup.add(lr);
    }

    // Scholar Glasses (positioned cleanly across nose bridge in front of sculpted eyes)
    if (cfg.glasses) {
      var rimMat = new THREE.MeshStandardMaterial({ color: 0xd4a341, roughness: 0.28, metalness: 0.84 });
      [-0.068, 0.068].forEach(function (gx) {
        var lensRim = new THREE.Mesh(new THREE.TorusGeometry(0.044 * s, 0.007 * s, 8, 22), rimMat);
        lensRim.position.set(gx * s, 0.024 * s, 0.205 * s);
        headGroup.add(lensRim);
      });
      var bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.0055 * s, 0.0055 * s, 0.048 * s, 8), rimMat);
      bridge.rotation.z = Math.PI / 2;
      bridge.position.set(0, 0.028 * s, 0.207 * s);
      headGroup.add(bridge);
    }

    root.add(headGroup);

    // ---------- 4. TWO-JOINT ARTICULATED ARMS + REAL SCULPTED HANDS ----------
    function makeSculptedHand(isLeft) {
      var hg = new THREE.Group();
      var palm = new THREE.Mesh(new THREE.SphereGeometry(0.042 * s, 12, 10), skinMat);
      palm.scale.set(0.86, 1.15, 0.48);
      palm.position.set(0, -0.028 * s, 0);
      palm.castShadow = true;
      hg.add(palm);
      // Curved finger cluster
      [-0.022, -0.007, 0.008, 0.022].forEach(function (fx, fi) {
        var flen = (fi === 1 || fi === 2) ? 0.056 : 0.046;
        var finger = new THREE.Mesh(new THREE.CylinderGeometry(0.0085 * s, 0.0068 * s, flen * s, 8), skinMat);
        finger.position.set(fx * s, (-0.072 - (fi === 1 || fi === 2 ? 0.004 : 0)) * s, 0.008 * s);
        finger.rotation.x = 0.22;
        hg.add(finger);
      });
      // Angled opposable thumb
      var thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.0095 * s, 0.0075 * s, 0.042 * s, 8), skinMat);
      thumb.position.set((isLeft ? -0.036 : 0.036) * s, -0.038 * s, 0.022 * s);
      thumb.rotation.z = isLeft ? -0.62 : 0.62;
      thumb.rotation.x = 0.35;
      hg.add(thumb);
      return hg;
    }

    function makeArticulatedArm(isLeft) {
      var side = isLeft ? 1 : -1;
      var shPivot = new THREE.Group();
      shPivot.position.set(side * (shW - 0.008 * s), 1.48 * s, 0);

      // Rounded deltoid shoulder cap blending cleanly into torso (sleeve cloth UV patch)
      var cap = new THREE.Mesh(remapGeometryUV(new THREE.SphereGeometry(0.074 * s, 14, 12), 0.12, 0.34, 0.38, 0.48), mat);
      cap.scale.set(0.96, 1.04, 0.98);
      cap.castShadow = true;
      shPivot.add(cap);

      // Upper arm
      var uArm = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: -0.30 * s, rx: 0.054 * s, rz: 0.054 * s },
        { y: -0.15 * s, rx: 0.062 * s, rz: 0.060 * s },
        { y: 0.00,      rx: 0.072 * s, rz: 0.068 * s }
      ], 16, [0.0, 0.25, 0.5, 0.5]), mat);
      uArm.castShadow = true; uArm.receiveShadow = true;
      shPivot.add(uArm);

      // Elbow joint pivot with natural relaxed bend (sleeve cloth UV patch)
      var elPivot = new THREE.Group();
      elPivot.position.set(0, -0.30 * s, 0);
      elPivot.rotation.x = -0.18;
      var elSphere = new THREE.Mesh(remapGeometryUV(new THREE.SphereGeometry(0.052 * s, 12, 10), 0.12, 0.22, 0.38, 0.34), mat);
      elPivot.add(elSphere);

      // Forearm tapering to wrist + cuff band
      var fArm = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: -0.26 * s, rx: 0.036 * s, rz: 0.034 * s },
        { y: -0.14 * s, rx: 0.046 * s, rz: 0.044 * s },
        { y: 0.00,      rx: 0.050 * s, rz: 0.048 * s }
      ], 16, [0.0, 0.12, 0.5, 0.30]), mat);
      fArm.castShadow = true; fArm.receiveShadow = true;
      elPivot.add(fArm);
      var cuff = new THREE.Mesh(new THREE.TorusGeometry(0.039 * s, 0.009 * s, 8, 16), goldMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(0, -0.255 * s, 0);
      elPivot.add(cuff);

      var hand = makeSculptedHand(isLeft);
      hand.position.set(0, -0.265 * s, 0);
      elPivot.add(hand);

      shPivot.add(elPivot);
      shPivot.rotation.z = side * 0.10;
      return { arm: shPivot, elbow: elPivot };
    }

    var rightArmRig = makeArticulatedArm(false);
    var leftArmRig = makeArticulatedArm(true);
    root.add(rightArmRig.arm);
    root.add(leftArmRig.arm);

    // ---------- 5. PELVIS, PLEATED KAFTAN/ROBE OR ARTICULATED LEGS & BOOTS ----------
    function makeBoot(side) {
      var bg = new THREE.Group();
      var heel = new THREE.Mesh(new THREE.CylinderGeometry(0.068 * s, 0.066 * s, 0.11 * s, 14), leatherMat);
      heel.position.set(0, 0.055 * s, -0.01 * s);
      heel.castShadow = true;
      bg.add(heel);
      var foot = new THREE.Mesh(new THREE.SphereGeometry(0.068 * s, 14, 10), leatherMat);
      foot.scale.set(0.88, 0.62, 1.75);
      foot.position.set(0, 0.042 * s, 0.065 * s);
      foot.castShadow = true;
      bg.add(foot);
      bg.rotation.y = side * 0.08;
      return bg;
    }

    var leftLeg = new THREE.Group();
    var rightLeg = new THREE.Group();

    if (cfg.robe) {
      // Graceful elliptical pleated kaftan/robe skirt
      var skirtRings = [
        { y: 0.13 * s, rx: 0.34 * s, rz: 0.27 * s, pleatAmp: 0.045, pleatFreq: 7 },
        { y: 0.32 * s, rx: 0.305 * s, rz: 0.238 * s, pleatAmp: 0.036, pleatFreq: 7 },
        { y: 0.56 * s, rx: 0.262 * s, rz: 0.202 * s, pleatAmp: 0.025, pleatFreq: 7 },
        { y: 0.78 * s, rx: 0.228 * s, rz: 0.174 * s, pleatAmp: 0.014, pleatFreq: 7 },
        { y: 0.96 * s, rx: hipW,     rz: 0.148 * s }
      ];
      var skirt = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, skirtRings, 32, [0.5, 0.08, 1.0, 0.48]), mat);
      skirt.castShadow = true; skirt.receiveShadow = true;
      root.add(skirt);

      // Boots peeking naturally underneath skirt hem
      var bR = makeBoot(-1); bR.position.set(-0.10 * s, 0, 0.02 * s); rightLeg.add(bR);
      var bL = makeBoot(1);  bL.position.set(0.10 * s, 0, 0.02 * s);  leftLeg.add(bL);
      root.add(rightLeg); root.add(leftLeg);
    } else {
      // Smooth elliptical pelvis matching torso bottom depth
      var pelvis = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
        { y: 0.80 * s, rx: hipW * 0.92, rz: 0.132 * s },
        { y: 0.94 * s, rx: hipW,        rz: 0.148 * s }
      ], 22, [0.5, 0.36, 1.0, 0.49]), mat);
      pelvis.castShadow = true;
      root.add(pelvis);

      function buildLegRig(side, container) {
        container.position.set(side * 0.102 * s, 0.90 * s, 0);
        // Thigh
        var thigh = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
          { y: -0.40 * s, rx: 0.068 * s, rz: 0.068 * s },
          { y: -0.20 * s, rx: 0.084 * s, rz: 0.088 * s },
          { y: 0.00,      rx: 0.095 * s, rz: 0.098 * s }
        ], 18, [0.5, 0.25, 1.0, 0.48]), mat);
        thigh.castShadow = true; thigh.receiveShadow = true;
        container.add(thigh);
        // Knee joint (trouser cloth UV patch)
        var knee = new THREE.Mesh(remapGeometryUV(new THREE.SphereGeometry(0.066 * s, 12, 10), 0.60, 0.22, 0.90, 0.36), mat);
        knee.position.set(0, -0.40 * s, 0.008 * s);
        container.add(knee);
        // Contoured calf/shin
        var calf = new THREE.Mesh(buildAnatomicalLoftGeo(THREE, [
          { y: -0.78 * s, rx: 0.052 * s, rz: 0.054 * s },
          { y: -0.60 * s, rx: 0.066 * s, rz: 0.072 * s, oz: -0.008 * s },
          { y: -0.40 * s, rx: 0.066 * s, rz: 0.066 * s }
        ], 18, [0.5, 0.12, 1.0, 0.28]), mat);
        calf.castShadow = true; calf.receiveShadow = true;
        container.add(calf);
        // Boot cuff & sculpted shoe grounded at y = 0
        var bootCuff = new THREE.Mesh(new THREE.TorusGeometry(0.058 * s, 0.012 * s, 8, 16), leatherMat);
        bootCuff.rotation.x = Math.PI / 2;
        bootCuff.position.set(0, -0.66 * s, 0);
        container.add(bootCuff);
        var boot = makeBoot(side);
        boot.position.set(0, -0.90 * s, 0);
        container.add(boot);
      }

      buildLegRig(-1, rightLeg);
      buildLegRig(1, leftLeg);
      root.add(rightLeg);
      root.add(leftLeg);
    }

    root.userData.rigParts = {
      torso: torso, headGroup: headGroup,
      lowerLip: lowerLip, mouthCavity: mouthCavity,
      eyelids: eyelids, brows: brows,
      leftArm: leftArmRig.arm, rightArm: rightArmRig.arm,
      leftElbow: leftArmRig.elbow, rightElbow: rightArmRig.elbow,
      leftLeg: leftLeg, rightLeg: rightLeg,
      skinMat: mat
    };
    return root;
  }

  /**
   * Sculpted round-rim ancient cartographer's relief map table.
   */
  function buildSculptedWorldMapModel(THREE, mapMat) {
    var g = new THREE.Group();
    var woodMat = new THREE.MeshStandardMaterial({ color: 0x6c3e20, roughness: 0.72, metalness: 0.12 });
    var brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a841, roughness: 0.34, metalness: 0.72 });

    // Subdivided elliptical relief disc fitted 100% cleanly inside the oval wooden rim
    var rx = 9.05, rz = 7.95, rings = 16, segs = 48;
    var posArr = [0, 0.04, 0], uvArr = [0.5, 0.5], idxArr = [];
    for (var ri = 1; ri <= rings; ri++) {
      var rf = ri / rings;
      for (var si = 0; si <= segs; si++) {
        var ang = (si / segs) * Math.PI * 2;
        var px = Math.cos(ang) * rf * rx;
        var pz = Math.sin(ang) * rf * rz;
        var edgeFade = 1.0 - Math.pow(rf, 4);
        var ridge = (Math.sin(px * 0.55) * Math.cos(pz * 0.48) * 0.03 + 0.02) * edgeFade;
        var peak = Math.exp(-((px + 0.4) * (px + 0.4) + (pz + 0.4) * (pz + 0.4)) * 0.20) * 0.05 * edgeFade;
        var east = Math.exp(-((px - 4.4) * (px - 4.4) + (pz + 2.0) * (pz + 2.0)) * 0.16) * 0.04 * edgeFade;
        posArr.push(px, Math.min(0.08, Math.max(0.0, ridge + peak + east)), pz);
        uvArr.push(px / (2 * rx) + 0.5, 0.5 - pz / (2 * rz));
      }
    }
    var stride = segs + 1;
    for (var si0 = 0; si0 < segs; si0++) idxArr.push(0, 1 + si0 + 1, 1 + si0);
    for (var ri2 = 1; ri2 < rings; ri2++) {
      var rStart = 1 + (ri2 - 1) * stride;
      var nStart = 1 + ri2 * stride;
      for (var si2 = 0; si2 < segs; si2++) {
        var a = rStart + si2, b = a + 1, c = nStart + si2 + 1, d = nStart + si2;
        idxArr.push(a, b, c, a, c, d);
      }
    }
    var discGeo = new THREE.BufferGeometry();
    discGeo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    discGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
    discGeo.setIndex(idxArr);
    discGeo.computeVertexNormals();
    var mapMesh = new THREE.Mesh(discGeo, mapMat);
    mapMesh.position.y = 0.02;
    mapMesh.receiveShadow = true;
    g.add(mapMesh);

    // Sculpted carved wooden rim & brass compass bezel
    var basePts = [
      new THREE.Vector2(8.0, -1.25), new THREE.Vector2(9.1, -1.15),
      new THREE.Vector2(9.6, -0.70), new THREE.Vector2(9.5, -0.15),
      new THREE.Vector2(9.2, 0.02), new THREE.Vector2(7.6, -0.10)
    ];
    var rim = new THREE.Mesh(new THREE.LatheGeometry(basePts, 48), woodMat);
    rim.scale.set(1.02, 1.0, 0.88);
    rim.receiveShadow = true;
    rim.castShadow = true;
    g.add(rim);

    var bezel = new THREE.Mesh(new THREE.TorusGeometry(9.45, 0.12, 12, 64), brassMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.scale.set(1.02, 0.88, 1.0);
    bezel.position.y = 0.01;
    g.add(bezel);
    return g;
  }

  /**
   * Sculpted sloped-batter 3-tier Sumerian Ziggurat with monumental stairs & observatory.
   */
  function buildSculptedZigguratModel(THREE, mat, scale, layerMatsOut) {
    var g = new THREE.Group();
    var s = scale || 1.0;
    var tiers = [
      { rb: 3.1, rt: 2.75, h: 1.30, y: 0.65 },
      { rb: 2.25, rt: 1.98, h: 1.15, y: 1.86 },
      { rb: 1.32, rt: 1.18, h: 1.10, y: 2.98 }
    ];
    tiers.forEach(function (t) {
      var tm = layerMatsOut ? mat.clone() : mat;
      if (layerMatsOut) layerMatsOut.push(tm);
      var m = new THREE.Mesh(new THREE.CylinderGeometry(t.rt * s, t.rb * s, t.h * s, 4, 1), tm);
      m.rotation.y = Math.PI / 4;
      m.position.y = t.y * s;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    });
    // Sloped grand ceremonial ramp with deep anchored steps & solid side balustrades
    for (var st = 0; st < 7; st++) {
      var step = new THREE.Mesh(new THREE.BoxGeometry(1.05 * s, 0.24 * s, 0.55 * s), mat);
      step.position.set(0, (0.12 + st * 0.20) * s, (3.02 - st * 0.26) * s);
      step.castShadow = true;
      step.receiveShadow = true;
      g.add(step);
    }
    [-0.60, 0.60].forEach(function (bx) {
      var bal = new THREE.Mesh(new THREE.BoxGeometry(0.18 * s, 0.34 * s, 2.35 * s), mat);
      bal.position.set(bx * s, 0.85 * s, 2.30 * s);
      bal.rotation.x = -0.62;
      bal.castShadow = true;
      bal.receiveShadow = true;
      g.add(bal);
    });
    var obsRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.62 * s, 0.08 * s, 10, 24),
      new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.35, metalness: 0.35 })
    );
    obsRing.rotation.x = Math.PI / 2;
    obsRing.position.y = 3.55 * s;
    g.add(obsRing);
    return g;
  }

  /**
   * True 4-sided sloped Great Pyramid with golden metallic pyramidion & miniature Sphinx.
   */
  function buildSculptedPyramidModel(THREE, mat, scale) {
    var g = new THREE.Group();
    var s = scale || 1.0;
    var base = new THREE.Mesh(new THREE.CylinderGeometry(3.2 * s, 3.55 * s, 0.36 * s, 4), mat);
    base.rotation.y = Math.PI / 4;
    base.position.y = 0.18 * s;
    base.receiveShadow = true;
    g.add(base);

    var body = new THREE.Mesh(new THREE.CylinderGeometry(0.56 * s, 3.2 * s, 3.3 * s, 4, 4), mat);
    body.rotation.y = Math.PI / 4;
    body.position.y = 2.01 * s;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    var apex = new THREE.Mesh(
      new THREE.ConeGeometry(0.58 * s, 0.78 * s, 4),
      new THREE.MeshStandardMaterial({ color: 0xffd43b, roughness: 0.22, metalness: 0.85 })
    );
    apex.rotation.y = Math.PI / 4;
    apex.position.y = 4.05 * s;
    apex.castShadow = true;
    g.add(apex);

    // Entrance portico deeply anchored into sloped pyramid face + flush stone lintel
    var port = new THREE.Mesh(new THREE.BoxGeometry(0.68 * s, 0.72 * s, 0.55 * s), new THREE.MeshStandardMaterial({ color: 0x3b2614, roughness: 0.9 }));
    port.position.set(0, 0.52 * s, 1.92 * s);
    g.add(port);
    var lintelCap = new THREE.Mesh(new THREE.BoxGeometry(0.84 * s, 0.14 * s, 0.58 * s), mat);
    lintelCap.position.set(0, 0.90 * s, 1.88 * s);
    lintelCap.rotation.x = 0.5;
    lintelCap.castShadow = true;
    g.add(lintelCap);

    // Sculpted miniature Sphinx guardian
    var sphinx = new THREE.Group();
    var sphBody = new THREE.Mesh(new THREE.SphereGeometry(0.42 * s, 14, 12), mat);
    sphBody.scale.set(0.85, 0.65, 1.55);
    sphBody.position.set(0, 0.30 * s, 0);
    sphBody.castShadow = true;
    sphinx.add(sphBody);
    var sphHead = new THREE.Mesh(new THREE.SphereGeometry(0.24 * s, 14, 12), mat);
    sphHead.position.set(0, 0.62 * s, 0.52 * s);
    sphHead.castShadow = true;
    sphinx.add(sphHead);
    sphinx.position.set(1.65 * s, 0, 2.75 * s);
    g.add(sphinx);
    return g;
  }

  /**
   * Sculpted Göbeklitepe circular stone sanctuary with beveled T-pillars.
   */
  function buildSculptedGobeklitepeModel(THREE, mat, scale) {
    var g = new THREE.Group();
    var s = scale || 1.0;
    var ringWall = new THREE.Mesh(new THREE.TorusGeometry(2.05 * s, 0.26 * s, 10, 32), mat);
    ringWall.rotation.x = Math.PI / 2;
    ringWall.scale.set(1, 1, 1.4);
    ringWall.position.y = 0.26 * s;
    ringWall.receiveShadow = true;
    ringWall.castShadow = true;
    g.add(ringWall);

    var floor = new THREE.Mesh(new THREE.CylinderGeometry(2.0 * s, 2.1 * s, 0.16 * s, 28), mat);
    floor.position.y = 0.08 * s;
    floor.receiveShadow = true;
    g.add(floor);

    function addTPillar(x, z, h, rotY) {
      var pg = new THREE.Group();
      var stem = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s, 0.22 * s, h * s, 8), mat);
      stem.scale.set(1.3, 1.0, 0.65);
      stem.position.y = (h * 0.5) * s;
      stem.castShadow = true;
      stem.receiveShadow = true;
      pg.add(stem);
      var cap = new THREE.Mesh(new THREE.BoxGeometry(0.76 * s, 0.28 * s, 0.26 * s), mat);
      cap.position.y = (h + 0.12) * s;
      cap.castShadow = true;
      pg.add(cap);
      pg.position.set(x * s, 0.12 * s, z * s);
      pg.rotation.y = rotY;
      g.add(pg);
    }

    addTPillar(-0.55, 0, 1.85, 0);
    addTPillar(0.55, 0, 1.85, 0);
    for (var i = 0; i < 8; i++) {
      var a = (i / 8) * Math.PI * 2;
      addTPillar(Math.cos(a) * 1.9, Math.sin(a) * 1.9, 1.32, -a + Math.PI / 2);
    }
    return g;
  }

  /**
   * Sculpted Çatalhöyük hand-plastered adobe village cluster with rooftop entries & ladders.
   */
  function buildSculptedCatalhoyukModel(THREE, mat) {
    var g = new THREE.Group();
    var woodM = new THREE.MeshStandardMaterial({ color: 0x6f4518, roughness: 0.85 });
    var hatchM = new THREE.MeshStandardMaterial({ color: 0x26160c, roughness: 0.96 });
    [[0, 0, 1.15, 1.4], [1.75, 0.2, 1.05, 1.65], [-1.62, -0.15, 1.0, 1.28], [0.1, -1.68, 1.18, 1.72]].forEach(function (h) {
      var b = new THREE.Mesh(new THREE.CylinderGeometry(h[2] * 0.92, h[2], h[3], 4), mat);
      b.rotation.y = Math.PI / 4;
      b.position.set(h[0], h[3] * 0.5, h[1]);
      b.castShadow = true;
      b.receiveShadow = true;
      g.add(b);
      var hatch = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), hatchM);
      hatch.rotation.x = -Math.PI / 2;
      hatch.position.set(h[0], h[3] + 0.015, h[1] + 0.12);
      g.add(hatch);
      var rail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.1, 8), woodM);
      rail.position.set(h[0] - 0.1, h[3] + 0.35, h[1] + 0.22);
      rail.rotation.x = -0.22;
      rail.castShadow = true;
      g.add(rail);
      var rail2 = rail.clone();
      rail2.position.x = h[0] + 0.1;
      g.add(rail2);
    });
    return g;
  }

  /**
   * Sculpted Classical Greco-Roman Temple with 5 fluted cylindrical columns & triangular pediment.
   */
  function buildSculptedRomanModel(THREE, mat, scale) {
    var g = new THREE.Group();
    var s = scale || 1.0;
    // 3-stepped crepidoma podium
    for (var st = 0; st < 3; st++) {
      var pd = new THREE.Mesh(new THREE.BoxGeometry((7.1 - st * 0.34) * s, 0.18 * s, (3.6 - st * 0.28) * s), mat);
      pd.position.y = (0.09 + st * 0.18) * s;
      pd.receiveShadow = true;
      pd.castShadow = true;
      g.add(pd);
    }
    // 5 fluted cylindrical columns with torus base & Doric capital
    for (var i = 0; i < 5; i++) {
      var cx = (-2.6 + i * 1.3) * s;
      var col = new THREE.Mesh(new THREE.CylinderGeometry(0.19 * s, 0.24 * s, 2.75 * s, 16), mat);
      col.position.set(cx, 1.92 * s, 0.6 * s);
      col.castShadow = true;
      col.receiveShadow = true;
      g.add(col);
      var baseT = new THREE.Mesh(new THREE.TorusGeometry(0.24 * s, 0.06 * s, 8, 16), mat);
      baseT.rotation.x = Math.PI / 2;
      baseT.position.set(cx, 0.58 * s, 0.6 * s);
      g.add(baseT);
      var cap = new THREE.Mesh(new THREE.CylinderGeometry(0.30 * s, 0.20 * s, 0.20 * s, 16), mat);
      cap.position.set(cx, 3.30 * s, 0.6 * s);
      g.add(cap);
    }
    // Architrave + triangular ExtrudeGeometry pediment
    var ent = new THREE.Mesh(new THREE.BoxGeometry(6.8 * s, 0.44 * s, 2.25 * s), mat);
    ent.position.set(0, 3.62 * s, 0.35 * s);
    ent.castShadow = true;
    g.add(ent);

    var sh = new THREE.Shape();
    sh.moveTo(-3.5 * s, 0);
    sh.lineTo(3.5 * s, 0);
    sh.lineTo(0, 1.25 * s);
    sh.closePath();
    var pedGeo = new THREE.ExtrudeGeometry(sh, { depth: 2.25 * s, bevelEnabled: true, bevelThickness: 0.06 * s, bevelSize: 0.05 * s, bevelSegments: 2 });
    var pUv = pedGeo.attributes.uv;
    for (var pi = 0; pi < pUv.count; pi++) {
      var pu = (pUv.getX(pi) + 3.5 * s) / (7.0 * s);
      var pv = pUv.getY(pi) / (1.25 * s);
      pUv.setXY(pi, Math.max(0, Math.min(1, pu)), Math.max(0, Math.min(1, pv)));
    }
    pUv.needsUpdate = true;
    var ped = new THREE.Mesh(pedGeo, mat);
    ped.position.set(0, 3.84 * s, -0.78 * s);
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);
    return g;
  }

  /**
   * Sculpted curved Turkic Otag (Yurt) with dome felt roof, wooden lattice & arched crimson door.
   */
  function buildSculptedYurtModel(THREE, mat, radius) {
    var root = new THREE.Group();
    var r = radius || 1.5;
    var hW = r * 0.62;
    var woodM = new THREE.MeshStandardMaterial({ color: 0x7c4d25, roughness: 0.84 });
    var doorM = new THREE.MeshStandardMaterial({ color: 0xa82d29, roughness: 0.65 });
    var goldM = new THREE.MeshStandardMaterial({ color: 0xf2c541, roughness: 0.32, metalness: 0.68 });

    var floor = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.06, r * 1.12, 0.14, 32), woodM);
    floor.position.y = 0.07;
    floor.receiveShadow = true;
    root.add(floor);

    // Kerege lattice
    var kerege = new THREE.Group();
    var lat = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 0.92, hW, 16, 2, true), new THREE.MeshBasicMaterial({ color: 0x8d5524, wireframe: true }));
    lat.position.y = hW * 0.5 + 0.12;
    kerege.add(lat);
    root.add(kerege);

    // Radial uvuk poles converging cleanly into tunduk skylight ring
    var uvuk = new THREE.Group();
    for (var j = 0; j < 12; j++) {
      var a = (j / 12) * Math.PI * 2;
      var pl = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, r * 0.88, 8), woodM);
      pl.position.set(Math.cos(a) * r * 0.58, hW + r * 0.36, Math.sin(a) * r * 0.58);
      pl.lookAt(0, hW + r * 0.62, 0);
      pl.rotateX(Math.PI / 2);
      uvuk.add(pl);
    }
    root.add(uvuk);

    // Sculpted spoked tunduk skylight
    var tunduk = new THREE.Group();
    var ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.25, 0.055, 10, 24), woodM);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = hW + r * 0.62;
    ring.castShadow = true;
    tunduk.add(ring);
    root.add(tunduk);

    // Smooth curved cylindrical felt wall + bell-dome roof wrapped 360 in Nano Banana felt texture!
    var kece = new THREE.Group();
    var domePts = [
      new THREE.Vector2(r * 0.98, 0.12),
      new THREE.Vector2(r * 1.00, hW * 0.55 + 0.12),
      new THREE.Vector2(r * 0.98, hW + 0.12),
      new THREE.Vector2(r * 0.86, hW + r * 0.24),
      new THREE.Vector2(r * 0.60, hW + r * 0.46),
      new THREE.Vector2(r * 0.28, hW + r * 0.60)
    ];
    var domeMesh = new THREE.Mesh(new THREE.LatheGeometry(domePts, 36), mat);
    domeMesh.castShadow = true;
    domeMesh.receiveShadow = true;
    kece.add(domeMesh);

    // Decorative golden tension bands
    [0.25, 0.82].forEach(function (bh) {
      var band = new THREE.Mesh(new THREE.TorusGeometry(r * 1.002, 0.025, 8, 36), goldM);
      band.rotation.x = Math.PI / 2;
      band.position.y = bh * hW + 0.12;
      kece.add(band);
    });

    // Arched crimson-gold wooden door
    var door = new THREE.Mesh(new THREE.BoxGeometry(r * 0.46, hW * 0.86, 0.12), doorM);
    door.position.set(0, hW * 0.43 + 0.12, r * 0.98);
    door.castShadow = true;
    kece.add(door);
    var lintel = new THREE.Mesh(new THREE.TorusGeometry(r * 0.22, 0.032, 8, 16, Math.PI), goldM);
    lintel.position.set(0, hW * 0.84 + 0.12, r * 1.01);
    kece.add(lintel);
    root.add(kece);

    var fire = new THREE.Group();
    fire.position.y = 0.14;
    [-0.6, 0.6].forEach(function (ang) {
      var log = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.045, r * 0.05, r * 0.56, 8), new THREE.MeshStandardMaterial({ color: 0x3b2110, roughness: 0.92 }));
      log.rotation.z = Math.PI / 2;
      log.rotation.y = ang;
      log.position.y = r * 0.045;
      fire.add(log);
    });
    var flameOuter = new THREE.Mesh(new THREE.ConeGeometry(r * 0.18, r * 0.44, 10), new THREE.MeshBasicMaterial({ color: 0xff6b22 }));
    flameOuter.position.y = r * 0.24;
    fire.add(flameOuter);
    var flameInner = new THREE.Mesh(new THREE.ConeGeometry(r * 0.10, r * 0.28, 8), new THREE.MeshBasicMaterial({ color: 0xffd43b }));
    flameInner.position.y = r * 0.20;
    fire.add(flameInner);
    root.add(fire);
    root.userData.parts = { kerege: kerege, uvuk: uvuk, tunduk: tunduk, kece: kece, fire: fire };
    return root;
  }

  /**
   * Sculpted anatomical Steppe Horse wrapped in Nano Banana coat texture + optional smooth Hun rider.
   */
  function buildSculptedHorseModel(THREE, mat, riderColor) {
    var g = new THREE.Group();
    var bodyPts = [
      new THREE.Vector2(0.02, -0.56), new THREE.Vector2(0.18, -0.46),
      new THREE.Vector2(0.26, -0.22), new THREE.Vector2(0.24, 0.05),
      new THREE.Vector2(0.26, 0.30), new THREE.Vector2(0.17, 0.48),
      new THREE.Vector2(0.02, 0.56)
    ];
    var barrel = new THREE.Mesh(remapGeometryUV(new THREE.LatheGeometry(bodyPts, 20), 0.0, 0.26, 1.0, 0.74), mat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.y = 0.68;
    barrel.castShadow = true;
    barrel.receiveShadow = true;
    g.add(barrel);

    // Arched neck, braided 3D mane & sculpted tapered head (pure chestnut fur UV band)
    var neck = new THREE.Mesh(remapGeometryUV(new THREE.CylinderGeometry(0.11, 0.18, 0.52, 14), 0.0, 0.26, 1.0, 0.74), mat);
    neck.position.set(0, 0.96, 0.42);
    neck.rotation.x = 0.52;
    neck.castShadow = true;
    g.add(neck);

    var mane = new THREE.Mesh(remapGeometryUV(new THREE.CylinderGeometry(0.045, 0.068, 0.52, 10), 0.0, 0.80, 1.0, 0.98), mat);
    mane.scale.set(0.42, 1.0, 1.25);
    mane.position.set(0, 1.03, 0.30);
    mane.rotation.x = 0.52;
    g.add(mane);

    var head = new THREE.Mesh(remapGeometryUV(new THREE.CylinderGeometry(0.065, 0.13, 0.38, 12), 0.0, 0.26, 1.0, 0.74), mat);
    head.position.set(0, 1.15, 0.66);
    head.rotation.x = 1.25;
    head.castShadow = true;
    g.add(head);

    // Ears & flowing tail
    [-0.06, 0.06].forEach(function (ex) {
      var ear = new THREE.Mesh(remapGeometryUV(new THREE.ConeGeometry(0.032, 0.12, 8), 0.0, 0.26, 1.0, 0.74), mat);
      ear.position.set(ex, 1.28, 0.56);
      ear.rotation.x = -0.2;
      g.add(ear);
    });
    var tailMat = new THREE.MeshStandardMaterial({ color: 0x2b1a10, roughness: 0.9 });
    var tail = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.56, 10), tailMat);
    tail.position.set(0, 0.56, -0.58);
    tail.rotation.x = Math.PI + 0.25;
    g.add(tail);

    // 4 smooth tapered legs with hooves (pure chestnut fur UV band)
    var hoofMat = new THREE.MeshStandardMaterial({ color: 0x241911, roughness: 0.72 });
    [[-0.14, 0.32], [0.14, 0.32], [-0.14, -0.32], [0.14, -0.32]].forEach(function (p) {
      var leg = new THREE.Mesh(remapGeometryUV(new THREE.CylinderGeometry(0.068, 0.044, 0.52, 12), 0.0, 0.26, 1.0, 0.74), mat);
      leg.position.set(p[0], 0.28, p[1]);
      leg.castShadow = true;
      leg.receiveShadow = true;
      g.add(leg);
      var hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.056, 0.07, 10), hoofMat);
      hoof.position.set(p[0], 0.035, p[1]);
      g.add(hoof);
    });

    // Pazırık saddle blanket draped symmetrically over the back along Z-spine
    var saddleMat = mat.clone();
    saddleMat.side = THREE.DoubleSide;
    var saddleGeo = remapGeometryUV(
      new THREE.CylinderGeometry(0.282, 0.282, 0.48, 20, 1, true, Math.PI * 0.42, Math.PI * 1.16),
      0.0, 0.02, 1.0, 0.19
    );
    var saddle = new THREE.Mesh(saddleGeo, saddleMat);
    saddle.rotation.x = Math.PI / 2;
    saddle.position.set(0, 0.69, 0.02);
    g.add(saddle);

    // Optional smooth sculpted Hun rider
    if (riderColor !== null && riderColor !== undefined) {
      var rTorso = new THREE.Mesh(new THREE.LatheGeometry([
        new THREE.Vector2(0.14, 0.0), new THREE.Vector2(0.11, 0.26),
        new THREE.Vector2(0.15, 0.44), new THREE.Vector2(0.07, 0.52)
      ], 14), new THREE.MeshStandardMaterial({ color: riderColor, roughness: 0.7 }));
      rTorso.position.set(0, 0.86, 0.02);
      rTorso.castShadow = true;
      g.add(rTorso);
      var rHead = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), new THREE.MeshStandardMaterial({ color: 0xf4c8a6, roughness: 0.72 }));
      rHead.position.set(0, 1.48, 0.02);
      rHead.castShadow = true;
      g.add(rHead);
      var rBork = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.22, 12), new THREE.MeshStandardMaterial({ color: 0x1d3557, roughness: 0.76 }));
      rBork.position.set(0, 1.66, 0.02);
      g.add(rBork);
    }
    return g;
  }

  root.Tarih9Models = {
    remapGeometryUV: remapGeometryUV,
    buildAnatomicalLoftGeo: buildAnatomicalLoftGeo,
    buildSculptedHeadGeo: buildSculptedHeadGeo,
    makeSculptedBumpTexture: makeSculptedBumpTexture,
    synthesizeOrganicAvatarSkin: synthesizeOrganicAvatarSkin,
    synthesizeSculptedMonumentSheet: synthesizeSculptedMonumentSheet,
    buildSculptedAvatarModel: buildSculptedAvatarModel,
    buildSculptedWorldMapModel: buildSculptedWorldMapModel,
    buildSculptedZigguratModel: buildSculptedZigguratModel,
    buildSculptedPyramidModel: buildSculptedPyramidModel,
    buildSculptedGobeklitepeModel: buildSculptedGobeklitepeModel,
    buildSculptedCatalhoyukModel: buildSculptedCatalhoyukModel,
    buildSculptedRomanModel: buildSculptedRomanModel,
    buildSculptedYurtModel: buildSculptedYurtModel,
    buildSculptedHorseModel: buildSculptedHorseModel
  };
})(typeof window !== 'undefined' ? window : this);
