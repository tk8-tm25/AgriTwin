const labels = document.getElementById("labels"),
  panel = document.getElementById("panel");
const compact = () => innerWidth <= 850;
const viewHeight = () => innerHeight * (compact() ? 0.56 : 1);
const gutter = () => (compact() ? 0 : 330);
let T = THREE,
  scene = new T.Scene(),
  root = farm(T),
  cam = new T.PerspectiveCamera(43, 1, 0.05, 310),
  ren = new T.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
ren.setPixelRatio(Math.min(devicePixelRatio, 1.6));
document.body.append(ren.domElement);
scene.add(root, new T.HemisphereLight(0xd6e5ff, 0xd6c2b2, 1.24));
let sun = new T.DirectionalLight(0xffebc4, 3.2);
sun.position.set(-38, 24, 7);
sun.castShadow = true;
Object.assign(sun.shadow.camera, {
  left: -40,
  right: 40,
  top: 40,
  bottom: -40,
  far: 135,
});
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.00012;
sun.shadow.normalBias = 0.018;
ren.shadowMap.enabled = true;
ren.shadowMap.type = T.PCFSoftShadowMap;
ren.shadowMap.autoUpdate = false;
ren.shadowMap.needsUpdate = true;
scene.add(sun);
scene.fog = new T.FogExp2(0xd2e1e5, 0.003);
let grass = new T.TextureLoader().load("grass.jpg", () => update());
grass.wrapS = grass.wrapT = T.RepeatWrapping;
grass.colorSpace = T.SRGBColorSpace;
grass.anisotropy = 8;
let sky = document.createElement("canvas");
sky.width = 512;
sky.height = 256;
let ctx = sky.getContext("2d"),
  grad = ctx.createLinearGradient(0, 0, 0, 256);
["#46759e", "#6599c5", "#e1ebea", "#9caa8e", "#38453d"].forEach((c, i) =>
  grad.addColorStop(i / 4, c),
);
ctx.fillStyle = grad;
ctx.fillRect(0, 0, 512, 256);
for (let i = 0; i < 45; i++) {
  ctx.fillStyle = "#fff8de28";
  ctx.fillRect(
    Math.random() * 512,
    85 + Math.random() * 38,
    12 + Math.random() * 66,
    Math.random() * 4,
  );
}
let env = new T.CanvasTexture(sky);
env.mapping = T.EquirectangularReflectionMapping;
env.colorSpace = T.SRGBColorSpace;
scene.background = env;
for (let m of root.children) {
  let mat = m.material,
    c = mat.color.getHex();
  if (mat.transparent) {
    mat.envMap = env;
    mat.envMapIntensity = 1.7;
    mat.metalness = 0.52;
    mat.roughness = 0.14;
    mat.opacity = 0.38;
    mat.depthWrite = false;
    mat.side = T.FrontSide;
  }
  if ([0x78804a, 0xa9a89d, 0x513729, 0x535c27].includes(c)) {
    let pos = m.geometry.attributes.position,
      uv = [];
    for (let j = 0; j < pos.count; j++)
      uv.push(pos.getX(j) / 7, pos.getZ(j) / 7);
    m.geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    mat.map = grass;
    if (c == 0x78804a) mat.color.set(0xe3dbb6);
    else
      mat.onBeforeCompile = (s) =>
        (s.fragmentShader = s.fragmentShader.replace(
          "#include <map_fragment>",
          "diffuseColor.rgb *= 0.54 + texture2D(map,vMapUv).g*2.1;",
        ));
  }
}
let canopy = document.createElement("canvas");
canopy.width = canopy.height = 128;
let cc = canopy.getContext("2d"),
  sd = 17,
  R = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 490; i++) {
  let a = R() * 6.28,
    r = Math.sqrt(R()) * 58;
  cc.fillStyle = "hsl(0 0% " + (47 + R() * 52) + "%)";
  cc.beginPath();
  cc.ellipse(
    64 + r * Math.cos(a),
    64 + r * Math.sin(a),
    2 + R() * 4,
    1 + R() * 2,
    a + R() * 2,
    0,
    6.3,
  );
  cc.fill();
}
let tex = new T.CanvasTexture(canopy);
for (let m of root.children.slice()) {
  let c = m.material.color.getHex();
  if (![0x233e28, 0x304825, 0x425832, 0x576932, 0x657536].includes(c)) continue;
  let pos = m.geometry.attributes.position,
    p = [];
  for (let i = 0; i < pos.count; i += 60)
    for (let j = 0; j < 60; j += 5)
      p.push(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j));
  let g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  let leaves = new T.Points(
    g,
    new T.PointsMaterial({
      color: new T.Color(c).multiplyScalar(1.48),
      map: tex,
      size: 1.35,
      alphaTest: 0.44,
    }),
  );
  scene.add(leaves);
  m.castShadow = true;
  m.material.colorWrite = false;
  m.material.depthWrite = false;
}
let walk = false,
  px = -8,
  pz = 1.5,
  eyeY = 1.8,
  keys = new Set(),
  lastT = 0,
  lastView = "";

// 三座温室（每棚 16×14 m，内含 A/B/C 三个分区，共 9 区）
const HW = 16,
  HL = 14,
  HZ = -5.5,
  DOOR = 1.8;
const HX = [-17.5, 0, 17.5];
const ZOFF = [-5.6, 0, 5.6];
const BOFF = [-7.1, -5.6, -4.1, -1.5, 0, 1.5, 4.1, 5.6, 7.1];
const BZ = -6.3,
  BL = 10;
const FRONT = HZ + HL / 2,
  BACK = HZ - HL / 2;
const BOXES = [],
  CIRCLES = [];
{
  let t = 0.1;
  const edges = [-8, -6.5, -4.7, -0.9, 0.9, 4.7, 6.5, 8];
  for (const hx of HX) {
    // 两端山墙 + 后墙
    BOXES.push({ x1: hx - HW / 2 - t, x2: hx - HW / 2 + t, z1: BACK - t, z2: FRONT + t });
    BOXES.push({ x1: hx + HW / 2 - t, x2: hx + HW / 2 + t, z1: BACK - t, z2: FRONT + t });
    BOXES.push({ x1: hx - HW / 2 - t, x2: hx + HW / 2 + t, z1: BACK - t, z2: BACK + t });
    // 前墙（三处门洞）
    for (let i = 0; i < edges.length; i += 2)
      BOXES.push({ x1: hx + edges[i], x2: hx + edges[i + 1], z1: FRONT - t, z2: FRONT + t });
    // 9 条苗床
    for (const bo of BOFF)
      BOXES.push({
        x1: hx + bo - 0.59,
        x2: hx + bo + 0.59,
        z1: BZ - BL / 2 - 0.09,
        z2: BZ + BL / 2 + 0.09,
      });
    // 分区传感器立柱
    for (const c of ZOFF)
      BOXES.push({ x1: hx + c + 1.72, x2: hx + c + 2.08, z1: 0.78, z2: 1.02 });
  }
}
CIRCLES.push({ x: -13, z: 12, r: 1.75 }, { x: -9, z: 12, r: 1.75 });
BOXES.push({ x1: -7, x2: -5, z1: 11, z2: 13 });
BOXES.push({ x1: 9.5, x2: 20.5, z1: 8.5, z2: 15.5 });
BOXES.push({ x1: -23.8, x2: -22.2, z1: 2.2, z2: 3.8 });
for (let j = 0; j < 4; j++)
  BOXES.push({
    x1: -23.5 + j * 1.6 - 0.65,
    x2: -23.5 + j * 1.6 + 0.65,
    z1: 7.5,
    z2: 16.5,
  });
const RADIUS = 0.22;
function hit(x, z) {
  if (x < -26.8 || x > 26.8 || z < -17 || z > 17) return true;
  for (let b of BOXES) {
    let cx = Math.max(b.x1, Math.min(x, b.x2)),
      cz = Math.max(b.z1, Math.min(z, b.z2));
    if ((x - cx) ** 2 + (z - cz) ** 2 < RADIUS * RADIUS) return true;
  }
  for (let c of CIRCLES) {
    let rr = RADIUS + c.r;
    if ((x - c.x) ** 2 + (z - c.z) ** 2 < rr * rr) return true;
  }
  return false;
}
function houseAt(x, z) {
  if (Math.abs(z - HZ) >= HL / 2) return -1;
  for (let i = 0; i < HX.length; i++)
    if (Math.abs(x - HX[i]) < HW / 2) return i;
  return -1;
}
function floorY(x, z) {
  return houseAt(x, z) >= 0 ? 0.18 : 0;
}
function locName() {
  const h = houseAt(px, pz);
  if (h >= 0) {
    const lx = px - HX[h];
    const zi = lx < -2.8 ? 0 : lx < 2.8 ? 1 : 2;
    return h + 1 + " 号棚 · " + "ABC"[zi] + " 区";
  }
  if (px > 8 && pz > 7) return "控制中心";
  if (pz > 6 && px < -5 && px > -17) return "灌溉站";
  if (px < -17 && pz > 6) return "试验田";
  if (Math.abs(px + 23) < 2 && Math.abs(pz - 3) < 2) return "气象站";
  return "农场室外";
}
function updateHelp() {
  let help = document.getElementById("help");
  if (help)
    help.textContent = walk
      ? "WASD 移动 · 拖动转向 · Shift 加速 · 1/2/3 切棚 · 4 室外 · Esc 退出"
      : "拖动旋转 · 滚轮缩放 · 点击区域标签聚焦 · 「棚内巡视」进入大棚";
}
function teleport(where) {
  if (where === "out") {
    px = 0;
    pz = 8.5;
    yaw = 0;
    pitch = 0;
    eyeY = 1.62;
  } else {
    const h = where === "H2" ? 1 : where === "H3" ? 2 : 0;
    px = HX[h] + ZOFF[0];
    pz = 0.6;
    yaw = 0;
    pitch = 0;
    eyeY = 1.8;
  }
  updateHelp();
  update();
}
function enterWalk(where = "H1") {
  walk = true;
  keys.clear();
  document.activeElement?.blur();
  window.foldPanelsForMode?.(true);
  teleport(where);
  draw();
  lastT = performance.now();
  requestAnimationFrame(tick);
}
function inside() {
  enterWalk("H1");
}
function exitWalk() {
  if (!walk) return;
  walk = false;
  keys.clear();
  home();
}
function tick(t) {
  if (!walk) return;
  let dt = (t - lastT) / 1000;
  lastT = t;
  if (!(dt > 0) || dt > 0.1) dt = 0.016;
  window.dashAnimate?.(dt, t / 1000);
  if (keys.has("ArrowLeft")) yaw += 1.9 * dt;
  if (keys.has("ArrowRight")) yaw -= 1.9 * dt;
  if (keys.has("ArrowUp")) pitch = Math.max(-1.1, pitch - 1.3 * dt);
  if (keys.has("ArrowDown")) pitch = Math.min(1.1, pitch + 1.3 * dt);
  let f = 0,
    s = 0;
  if (keys.has("KeyW")) f += 1;
  if (keys.has("KeyS")) f -= 1;
  if (keys.has("KeyD")) s += 1;
  if (keys.has("KeyA")) s -= 1;
  if (f || s) {
    let speed = keys.has("ShiftLeft") || keys.has("ShiftRight") ? 4.4 : 2.3,
      n = Math.hypot(f, s),
      sn = Math.sin(yaw),
      cs = Math.cos(yaw),
      dx = ((-sn * f + cs * s) / n) * speed * dt,
      dz = ((-cs * f - sn * s) / n) * speed * dt;
    if (!hit(px + dx, pz)) px += dx;
    if (!hit(px, pz + dz)) pz += dz;
  }
  let target = floorY(px, pz) + 1.62;
  eyeY += (target - eyeY) * Math.min(1, dt * 9);
  update();
  let wl = document.getElementById("wloc");
  if (wl && wl.dataset.loc !== locName()) {
    wl.dataset.loc = locName();
    wl.textContent = locName();
  }
  requestAnimationFrame(tick);
}
let roof = true,
  yaw = 0.48,
  pitch = 0.7,
  span = 45,
  x = 0,
  z = 0,
  shade = 0;
// 全局总览 · 各区域标签：锚点为建筑/设施顶部，点击聚焦该区域（棚区同时联动仪表盘）
const areas = [
  { name: "气象站", x: -23, y: 6.35, z: 3, fx: -23, fz: 3, span: 26, house: null },
  { name: "控制中心", x: 15, y: 4.05, z: 12, fx: 15, fz: 12, span: 28, house: null },
  {
    name: "1 号棚",
    x: -17.5,
    y: 3.72,
    z: 1.5,
    fx: -17.5,
    fz: -5.5,
    span: 32,
    house: "01",
  },
  {
    name: "2 号棚",
    x: 0,
    y: 3.72,
    z: 1.5,
    fx: 0,
    fz: -5.5,
    span: 32,
    house: "02",
  },
  {
    name: "3 号棚",
    x: 17.5,
    y: 3.72,
    z: 1.5,
    fx: 17.5,
    fz: -5.5,
    span: 32,
    house: "03",
  },
  { name: "灌溉站", x: -11, y: 3.85, z: 12, fx: -11, fz: 12.5, span: 24, house: null },
  { name: "试验田", x: -21.1, y: 1.7, z: 12, fx: -21.1, fz: 12.4, span: 22, house: null },
];
let areaTags = areas.map((a) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tag";
  b.textContent = a.name;
  b.title = a.house ? "聚焦 " + a.name + " 并联动仪表盘" : "聚焦 " + a.name;
  b.onclick = () => focusArea(a);
  labels.append(b);
  return b;
});
function focusArea(a) {
  walk = false;
  keys.clear();
  x = a.fx;
  z = a.fz;
  yaw = 0.2;
  pitch = 0.55;
  span = a.span;
  if (a.house) window.agri?.select(a.house);
  updateHelp();
  update();
}
function update() {
  let w = innerWidth,
    h = viewHeight(),
    side = gutter();
  ren.setSize(w, h);
  cam.aspect = w / h;
  cam.setViewOffset(w, h, side / 2, 0, w, h);
  cam.fov = walk ? 68 : 43;
  if (walk) {
    let cp = Math.cos(pitch);
    cam.position.set(px, eyeY, pz);
    cam.lookAt(
      px - Math.sin(yaw) * cp,
      eyeY - Math.sin(pitch),
      pz - Math.cos(yaw) * cp,
    );
  } else {
    let dist = span * 1.25;
    cam.position.set(
      x + dist * Math.sin(yaw) * Math.cos(pitch),
      1 + dist * Math.sin(pitch),
      z + dist * Math.cos(yaw) * Math.cos(pitch),
    );
    cam.lookAt(x, 1, z);
  }
  cam.updateProjectionMatrix();
  root.children.forEach((m) => {
    if (m.name.endsWith("Roof")) m.visible = roof;
    if (m.name == "Shade") {
      m.visible = shade > 0;
      m.scale.x = shade / 100;
      m.position.x = -25.6 * (1 - shade / 100);
    }
  });
  let view = roof + "|" + Math.round(shade / 2);
  if (view !== lastView) {
    lastView = view;
    ren.shadowMap.needsUpdate = true;
  }
  ren.render(scene, cam);
  window.dashPins?.(w, h);
  // 区域标签投影：圆点（::before）中心精确落在锚点上；重叠时拉长引线向上避让
  const pillRects = [];
  document.querySelectorAll("#dpins .ztag").forEach((n) => {
    if (n.style.display === "none") return;
    const pw = n.offsetWidth || 96,
      ph = n.offsetHeight || 75;
    const px = parseFloat(n.style.left) || 0;
    const py = parseFloat(n.style.top) || 0;
    pillRects.push({
      left: px - pw / 2,
      right: px + pw / 2,
      top: py - ph,
      bottom: py,
    });
  });
  const boxes = [];
  areas.forEach((a, i) => {
    const t = areaTags[i];
    if (walk) {
      t.style.display = "none";
      return;
    }
    const p = new T.Vector3(a.x, a.y, a.z).project(cam);
    const on =
      p.z < 1 &&
      p.x < 1 - (2 * gutter()) / w &&
      p.y < 0.98 &&
      p.y > -0.98 &&
      p.x > -0.98;
    if (!on) {
      t.style.display = "none";
      return;
    }
    if (t.style.display !== "block") t.style.display = "block";
    if (!t._w) {
      t._w = t.offsetWidth || 66;
      t._h = t.offsetHeight || 29;
    }
    const ax = ((p.x + 1) * w) / 2;
    const ay = ((1 - p.y) * h) / 2;
    const half = t._w / 2;
    // 引线长 stem 时，标签底边 = ay - stem - 4，圆点中心正好在 ay
    const boxAt = (stem) => {
      const bottom = ay - stem - 4;
      return { left: ax - half, right: ax + half, top: bottom - t._h, bottom };
    };
    const hitBox = (b) =>
      pillRects.some(
        (o) => b.left < o.right && o.left < b.right && b.top < o.bottom && o.top < b.bottom,
      ) ||
      boxes.some(
        (o) => b.left < o.right && o.left < b.right && b.top < o.bottom && o.top < b.bottom,
      );
    let stem = 16;
    let box = boxAt(stem);
    for (let k = 0; k < 8 && hitBox(box); k++) {
      stem += t._h + 4;
      box = boxAt(stem);
    }
    boxes.push(box);
    t.style.left = ax + "px";
    t.style.top = box.bottom + "px";
    t.style.setProperty("--stem", stem + "px");
  });
}
function home() {
  walk = false;
  keys.clear();
  x = 0;
  z = -4;
  yaw = 0.2;
  pitch = 0.5;
  span = Math.max(
    36,
    Math.min(
      104,
      ((innerWidth * 52) / Math.max(260, innerWidth - gutter())) * 1.08,
    ),
  );
  window.foldPanelsForMode?.(false);
  updateHelp();
  draw();
}
function topview() {
  home();
  pitch = 1.57;
  yaw = 0;
  span = Math.max(
    50,
    Math.min(
      104,
      ((innerWidth * 56) / Math.max(260, innerWidth - gutter())) * 1.08,
    ),
  );
  update();
}
function draw() {
  const box = document.getElementById("panelBox");
  if (!walk) {
    if (box) box.hidden = true;
    panel.innerHTML = "";
    return;
  }
  if (box) box.hidden = false;
  panel.innerHTML =
    '<small>自由巡视模式</small><h2>棚内自由巡视</h2>' +
    '<div id="result"><b id="wloc">' +
    locName() +
    "</b><br>W A S D 移动　Shift 加速<br>鼠标拖动 / ← → 转向<br>1/2/3 切换棚 · 4 室外<br>Esc 退出巡视<br>⏱ <span id=\"wclock\">—</span> · <span id=\"wphase\">—</span></div>" +
    '<div id="action"><button onclick="teleport(\'H1\')">1 号棚</button>' +
    '<button onclick="teleport(\'H2\')">2 号棚</button>' +
    '<button onclick="teleport(\'H3\')">3 号棚</button>' +
    '<button onclick="teleport(\'out\')">室外</button></div>' +
    '<button class="on" id="next" onclick="exitWalk()">退出巡视</button>';
  window.expandPanel?.();
  focusSide();
  update();
}
function focusSide() {
  const side = document.getElementById("side");
  if (side) side.scrollTop = walk ? Math.max(0, panel.offsetTop - 12) : 0;
}
let el = ren.domElement,
  drag;
el.onpointerdown = (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  drag = e;
  el.setPointerCapture?.(e.pointerId);
};
el.onpointermove = (e) => {
  if (!drag) return;
  if (e.pointerType === "mouse" && !(e.buttons & 1)) {
    drag = null;
    return;
  }
  yaw -= (e.clientX - drag.clientX) * (walk ? 0.005 : 0.008);
  pitch = Math.max(
    walk ? -1.1 : 0.08,
    Math.min(
      walk ? 1.1 : 1.57,
      pitch + (e.clientY - drag.clientY) * (walk ? 0.004 : 0.006),
    ),
  );
  drag = e;
  update();
};
el.onpointerup = el.onpointercancel = el.onlostpointercapture = () =>
  (drag = null);
addEventListener("pointerup", () => (drag = null));
el.onwheel = (e) => {
  if (walk) return;
  span = Math.max(7, Math.min(140, span * Math.exp(e.deltaY * 0.001)));
  update();
};
addEventListener("keydown", (e) => {
  if (!walk) return;
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName || "")) return;
  if (
    [
      "KeyW",
      "KeyA",
      "KeyS",
      "KeyD",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Space",
    ].includes(e.code)
  )
    e.preventDefault();
  if (e.code === "Escape") return exitWalk();
  if (e.code === "Digit1") return teleport("H1");
  if (e.code === "Digit2") return teleport("H2");
  if (e.code === "Digit3") return teleport("H3");
  if (e.code === "Digit4") return teleport("out");
  keys.add(e.code);
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
onresize = () => update();
home();
document.getElementById("warn").hidden = true;
