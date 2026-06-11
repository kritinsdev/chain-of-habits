import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

(function () {
  'use strict';

  const stage = document.getElementById('chain-stage');
  const canvas = document.getElementById('gl-canvas');

  let renderer, scene, camera, group;
  let links = [];            // { mesh, birth, kind }
  let tip = null;            // hover tooltip element
  let inited = false, failed = false, running = false, rafId = 0;
  let showT = 0, baseDist = 30;
  let mouseX = 0, mouseY = 0, smX = 0, smY = 0;
  let W = 1, H = 1;

  const SX = 1.56;           // distance between link centres along the path
  const SY = 3.6;            // vertical distance between straights
  const TURN_R = SY / 2;     // radius of the rounded corners

  /* shared geometry + materials */
  const TORUS = new THREE.TorusGeometry(0.62, 0.21, 22, 64);
  // a broken link is the same ring split into two halves by small gaps
  // at the top and the bottom
  const GAP = 0.5;                              // half-angle of each break
  const HALF_ARC = Math.PI - 2 * GAP;
  const BROKEN = new THREE.TorusGeometry(0.62, 0.21, 22, 32, HALF_ARC);
  const CAP = new THREE.SphereGeometry(0.21, 12, 10);
  const MAT_CUR = new THREE.MeshStandardMaterial({
    color: 0xE8A45A, metalness: 1.0, roughness: 0.24,
    emissive: 0x2A1503, emissiveIntensity: 1
  });
  const MAT_OLD = new THREE.MeshStandardMaterial({
    color: 0x76633E, metalness: 0.95, roughness: 0.42
  });
  const MAT_PENDING = new THREE.MeshStandardMaterial({
    color: 0x97A2B2, metalness: 0.7, roughness: 0.35,
    transparent: true, opacity: 0.28
  });
  const MAT_MISS = new THREE.MeshStandardMaterial({
    color: 0x5C6470, metalness: 0.9, roughness: 0.5
  });

  function easeOutBack(u) {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  }

  function tipText(day) {
    const d = new Date(day.key + 'T00:00:00');
    const date = d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase();
    const status = day.status === 'link' ? 'LINK FORGED'
      : (day.status === 'pending' ? 'TODAY — STILL OPEN' : 'BROKEN');
    return date + ' · ' + status;
  }

  /* ── serpentine path: straights joined by semicircular turns ──
     Links are placed every SX of arc length, so the chain flows
     around the corners instead of breaking at row ends. */
  function buildPath(neededLen, perRow) {
    const L = (perRow - 1) * SX;
    const xL = 0, xR = L;
    const segs = [];
    let y = 0, dir = 1, total = 0, guard = 0;
    while (total < neededLen && guard++ < 300) {
      segs.push({ type: 's', x: dir > 0 ? xL : xR, y: y, dir: dir, len: L, d0: total });
      total += L;
      if (total >= neededLen) break;
      segs.push({
        type: 'a', cx: dir > 0 ? xR : xL, cy: y - TURN_R,
        right: dir > 0, len: Math.PI * TURN_R, d0: total
      });
      total += Math.PI * TURN_R;
      y -= SY;
      dir = -dir;
    }
    return segs;
  }

  function pointAt(segs, d) {
    let seg = segs[segs.length - 1];
    for (const s of segs) {
      if (d >= s.d0 && d <= s.d0 + s.len + 1e-6) { seg = s; break; }
    }
    const t = Math.min((d - seg.d0) / seg.len, 1);
    if (seg.type === 's') {
      return { x: seg.x + seg.dir * seg.len * t, y: seg.y, theta: seg.dir > 0 ? 0 : Math.PI };
    }
    if (seg.right) {
      const a = Math.PI / 2 - Math.PI * t;
      return {
        x: seg.cx + TURN_R * Math.cos(a), y: seg.cy + TURN_R * Math.sin(a),
        theta: Math.atan2(-Math.cos(a), Math.sin(a))
      };
    }
    const a = Math.PI / 2 + Math.PI * t;
    return {
      x: seg.cx + TURN_R * Math.cos(a), y: seg.cy + TURN_R * Math.sin(a),
      theta: Math.atan2(Math.cos(a), -Math.sin(a))
    };
  }

  /* a broken link: two grey half-rings with small separations top and bottom */
  function makeBroken() {
    const holder = new THREE.Group();
    [-Math.PI / 2 + GAP, Math.PI / 2 + GAP].forEach(start => {
      const arc = new THREE.Mesh(BROKEN, MAT_MISS);
      arc.rotation.z = start;
      const c1 = new THREE.Mesh(CAP, MAT_MISS);
      c1.position.set(0.62, 0, 0);
      const c2 = new THREE.Mesh(CAP, MAT_MISS);
      c2.position.set(0.62 * Math.cos(HALF_ARC), 0.62 * Math.sin(HALF_ARC), 0);
      arc.add(c1, c2);
      holder.add(arc);
    });
    return holder;
  }

  function init() {
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

    scene = new THREE.Scene();
    // metallic look needs an environment to reflect
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

    camera = new THREE.PerspectiveCamera(35, 1, 0.1, 500);

    const key = new THREE.DirectionalLight(0xBFD3F2, 0.5);
    key.position.set(-12, 18, 24);
    scene.add(key);

    group = new THREE.Group();
    scene.add(group);

    function resize() {
      W = stage.clientWidth || 1;
      H = stage.clientHeight || 1;
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      fitCamera();
    }
    resize();
    new ResizeObserver(resize).observe(stage);

    window.addEventListener('mousemove', (e) => {
      mouseX = (e.clientX / window.innerWidth) * 2 - 1;
      mouseY = (e.clientY / window.innerHeight) * 2 - 1;
    });

    // hover/tap tooltip with the day's date and status
    tip = document.createElement('div');
    tip.className = 'gl-tip';
    stage.appendChild(tip);
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    function probe(e) {
      const r = canvas.getBoundingClientRect();
      const px = e.clientX - r.left, py = e.clientY - r.top;
      ndc.set((px / r.width) * 2 - 1, -(py / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(links.map(l => l.mesh), true)[0];
      let day = null;
      if (hit) {
        let o = hit.object;
        while (o && !(o.userData && o.userData.key)) o = o.parent;
        if (o) day = o.userData;
      }
      if (day) {
        tip.textContent = tipText(day);
        tip.style.left = Math.min(px + 14, W - 10) + 'px';
        tip.style.top = (py - 14) + 'px';
        tip.style.display = 'block';
        canvas.style.cursor = 'pointer';
      } else {
        tip.style.display = 'none';
        canvas.style.cursor = '';
      }
    }
    canvas.addEventListener('pointermove', probe);
    canvas.addEventListener('pointerdown', probe);
    canvas.addEventListener('pointerleave', () => {
      tip.style.display = 'none';
      canvas.style.cursor = '';
    });

    inited = true;
  }

  let contentW = 20, contentH = 8;
  function fitCamera() {
    const fov = camera.fov * Math.PI / 180;
    const dH = (contentH / 2 + 1.4) / Math.tan(fov / 2);
    const dW = (contentW / 2 + 1.4) / (Math.tan(fov / 2) * camera.aspect);
    baseDist = Math.max(dH, dW, 10) * 1.06;
  }

  function build() {
    group.clear();
    links = [];
    if (tip) tip.style.display = 'none';

    const data = window.__chainData;
    if (!data || !data.days.length) return;
    const days = data.days;

    // the glowing current chain: trailing run of links, ignoring a pending today
    const inCurrent = new Set();
    let i = days.length - 1;
    if (i >= 0 && days[i].status === 'pending') i--;
    while (i >= 0 && days[i].status === 'link') { inCurrent.add(i); i--; }

    // links per straight scales with history length, so short chains render
    // large and a zoomed-out full history still fits the panel
    const aspect = (W / H) || 1.1;
    const perRow = Math.max(7, Math.min(34,
      Math.round(Math.sqrt(days.length * aspect * (SY / SX)) * 0.92)));

    const segs = buildPath(Math.max((days.length - 1) * SX, SX), perRow);
    const pts = days.map((_, idx) => pointAt(segs, idx * SX));

    // centre the snake
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    pts.forEach(p => {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    });
    const ox = (minX + maxX) / 2, oy = (minY + maxY) / 2;
    contentW = (maxX - minX) + 2.6;
    contentH = (maxY - minY) + 2.6;
    fitCamera();

    const X_AXIS = new THREE.Vector3(1, 0, 0);
    const rollQ = new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2);
    // keep the assemble sweep under ~2s no matter how many days are shown
    const birthStep = Math.max(4, Math.min(16, Math.round(1700 / days.length)));

    days.forEach((day, idx) => {
      const p = pts[idx];
      let mesh, kind = day.status;

      if (day.status === 'miss') {
        mesh = makeBroken();
      } else {
        const mat = day.status === 'pending' ? MAT_PENDING
          : (inCurrent.has(idx) ? MAT_CUR : MAT_OLD);
        if (inCurrent.has(idx)) kind = 'current';
        mesh = new THREE.Mesh(TORUS, mat);
      }

      // align the link's long axis with the path tangent,
      // alternating a 90° roll so the links interlock
      mesh.quaternion.setFromEuler(new THREE.Euler(0, 0, p.theta));
      if (idx % 2) mesh.quaternion.multiply(rollQ);

      mesh.position.set(p.x - ox, p.y - oy, 0);
      mesh.scale.setScalar(0.0001);            // grown in by the assemble animation
      mesh.userData = day;                     // for the hover tooltip
      group.add(mesh);
      links.push({ mesh, birth: idx * birthStep, kind });
    });

    // a warm lamp over the end of the chain
    const last = links[links.length - 1];
    const lamp = new THREE.PointLight(0xF59E4C, 26, 16, 2);
    lamp.position.copy(last.mesh.position);
    lamp.position.z += 2.5;
    group.add(lamp);
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const t = now * 0.001;

    smX += (mouseX - smX) * 0.05;
    smY += (mouseY - smY) * 0.05;

    // gentle hanging sway + mouse parallax
    group.rotation.y = Math.sin(t * 0.22) * 0.05 + smX * 0.1;
    group.rotation.x = -0.04 + Math.sin(t * 0.31) * 0.02 + smY * 0.05;
    group.updateMatrixWorld();

    camera.position.set(smX * 1.6, -smY * 1.2, baseDist);
    camera.lookAt(0, 0, 0);

    // assemble animation + idle motion
    const elapsed = Math.max(now - showT, 0);
    for (const l of links) {
      const u = Math.min(Math.max((elapsed - l.birth) / 480, 0), 1);
      const s = u <= 0 ? 0.0001 : easeOutBack(u);
      l.mesh.scale.set(1.34 * s, s, s);
      if (l.kind === 'pending' && u >= 1) {
        l.mesh.material.opacity = 0.18 + (Math.sin(t * 2.2) * 0.5 + 0.5) * 0.22;
      }
    }
    // the current chain breathes faintly
    MAT_CUR.emissiveIntensity = 0.8 + (Math.sin(t * 1.6) * 0.5 + 0.5) * 0.7;

    renderer.render(scene, camera);
  }

  function show() {
    if (failed) return;
    if (!inited) {
      try { init(); }
      catch (err) {
        failed = true;
        console.warn('3D chain unavailable:', err);
        if (window.__chainFallback) window.__chainFallback();
        return;
      }
    }
    build();
    showT = performance.now();
    if (!running) {
      running = true;
      rafId = requestAnimationFrame(frame);
    }
  }

  function hide() {
    running = false;
    cancelAnimationFrame(rafId);
    if (tip) tip.style.display = 'none';
  }

  window.ChainScene = { show: show, hide: hide };

  // the app may have opened the chain view before this module loaded
  if (document.getElementById('view-chain').classList.contains('on')) show();
})();
