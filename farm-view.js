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
scene.fog = new T.FogExp2(0xd2e1e5, 0.008);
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

const HOUSES = {
  A: { x: -8, z: -5.5, w: 16, l: 15, door: 1.8 },
  B: { x: 12, z: -5.5, w: 12, l: 15, door: 1.8 },
};
const BOXES = [],
  CIRCLES = [];
for (let id of ["A", "B"]) {
  let h = HOUSES[id],
    t = 0.1,
    x1 = h.x - h.w / 2,
    x2 = h.x + h.w / 2,
    z1 = h.z - h.l / 2,
    z2 = h.z + h.l / 2,
    d = h.door / 2;
  BOXES.push({ x1: x1 - t, x2: x1 + t, z1: z1 - t, z2: z2 + t });
  BOXES.push({ x1: x2 - t, x2: x2 + t, z1: z1 - t, z2: z2 + t });
  BOXES.push({ x1: x1 - t, x2: x2 + t, z1: z1 - t, z2: z1 + t });
  BOXES.push({ x1: x1 - t, x2: h.x - d, z1: z2 - t, z2: z2 + t });
  BOXES.push({ x1: h.x + d, x2: x2 + t, z1: z2 - t, z2: z2 + t });
  for (let j = -h.w / 2 + 1; j < h.w / 2; j += 2)
    BOXES.push({
      x1: h.x + j - 0.51,
      x2: h.x + j + 0.51,
      z1: h.z - (h.l - 2) / 2,
      z2: h.z + (h.l - 2) / 2,
    });
}
CIRCLES.push({ x: -13, z: 12, r: 1.75 }, { x: -9, z: 12, r: 1.75 });
BOXES.push({ x1: -7, x2: -5, z1: 11, z2: 13 });
BOXES.push({ x1: 9.5, x2: 20.5, z1: 8.5, z2: 15.5 });
BOXES.push({ x1: -20.6, x2: -19.4, z1: -0.4, z2: 0.4 });
for (let j = 0; j < 4; j++)
  BOXES.push({
    x1: -23 + j * 1.6 - 0.6,
    x2: -23 + j * 1.6 + 0.6,
    z1: -12.5,
    z2: -3.5,
  });
const RADIUS = 0.22;
function hit(x, z) {
  if (x < -25 || x > 25 || z < -17 || z > 17) return true;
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
function floorY(x, z) {
  for (let id of ["A", "B"]) {
    let h = HOUSES[id];
    if (Math.abs(x - h.x) < h.w / 2 && Math.abs(z - h.z) < h.l / 2)
      return 0.18;
  }
  return 0;
}
function locName() {
  for (let [name, h] of [
    ["A 智控棚 · 棚内", HOUSES.A],
    ["B 对照棚 · 棚内", HOUSES.B],
  ])
    if (Math.abs(px - h.x) < h.w / 2 && Math.abs(pz - h.z) < h.l / 2)
      return name;
  if (px < -17 && pz < -3) return "试验田";
  if (pz > 7 && px < -4) return "灌溉站";
  if (px > 9 && pz > 8) return "控制中心";
  if (Math.abs(px + 20) < 2 && Math.abs(pz) < 2) return "气象站";
  return "农场室外";
}
function updateHelp() {
  let help = document.getElementById("help");
  if (help)
    help.textContent = walk
      ? "WASD 移动 · 拖动转向 · Shift 加速 · 1/2/3 切换 · Esc 退出"
      : "拖动旋转 · 滚轮缩放 · 点击地标进入任务";
}
function teleport(where) {
  if (where === "A" || where === "B") {
    let h = HOUSES[where];
    px = h.x;
    pz = h.z + h.l / 2 - 0.5;
    yaw = 0;
    pitch = 0;
    eyeY = 1.8;
  } else {
    px = 3;
    pz = 9.5;
    yaw = 0;
    pitch = 0;
    eyeY = 1.62;
  }
  updateHelp();
  update();
}
function enterWalk(where = "A") {
  walk = true;
  step = -1;
  keys.clear();
  document.activeElement?.blur();
  teleport(where);
  draw();
  lastT = performance.now();
  requestAnimationFrame(tick);
}
function inside() {
  enterWalk("A");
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
let sites = [
  [
    "气象站",
    -20,
    6,
    0,
    "核查气温",
    "两支探头分别读出 46.8 ℃ 和 28.2 ℃。遮光复测为 28.3 ℃，哪组读数适合用于推演？",
  ],
  [
    "控制中心",
    15,
    4,
    12,
    "推演午后高温",
    "拖动室外升温幅度，查看未干预时的棚温峰值。演示上限设为 32 ℃。",
  ],
  [
    "A 智控棚",
    -8,
    5,
    -5,
    "展开遮阳幕",
    "选择遮阳比例，观察怎样在降低峰值和保留光照之间取舍。",
  ],
  [
    "B 对照棚",
    12,
    5,
    -5,
    "比较两棚",
    "B 棚保持原状。按相同的初温和天气比较两棚，选择满足上限的最低遮阳档位。",
  ],
  [
    "灌溉站",
    -10,
    4,
    12,
    "检修滴灌",
    "水泵运行 10 秒后量杯仍为空，水箱液位正常。检查发现滴头堵塞。",
  ],
  [
    "试验田",
    -20,
    1,
    -8,
    "验证出水量",
    "用量杯标定滴头流量。疏通后 10 秒出水 40 mL，目标供水 120 mL。请选择运行时间。",
  ],
];
let step = -1,
  roof = true,
  yaw = 0.48,
  pitch = 0.7,
  span = 45,
  x = 0,
  z = 0,
  heat = 4,
  shade = 0,
  fix = 0,
  done = new Set(),
  msg = "",
  tested = false;
let tags = sites.map(([name], i) => {
  let b = document.createElement("button");
  b.className = "tag";
  b.textContent = i + 1 + "  " + name;
  b.onclick = () => go(i);
  labels.append(b);
  return b;
});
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
      m.position.x = -16 * (1 - shade / 100);
    }
  });
  let view = roof + "|" + shade;
  if (view !== lastView) {
    lastView = view;
    ren.shadowMap.needsUpdate = true;
  }
  ren.render(scene, cam);
  window.dashPins?.(w, h);
  sites.forEach(([n, a, b, c], i) => {
    let p = new T.Vector3(a, b + 1 + (i == 5 ? 4 : 0), c).project(cam);
    Object.assign(tags[i].style, {
      left: ((p.x + 1) * w) / 2 + "px",
      top: ((1 - p.y) * h) / 2 + "px",
      display:
        !walk &&
        step < 0 &&
        p.x < 1 - (2 * gutter()) / w &&
        p.y < 0.98 &&
        p.y > -0.98 &&
        p.x > -0.98
          ? "block"
          : "none",
    });
  });
}
function home() {
  walk = false;
  keys.clear();
  step = -1;
  x = z = 0;
  yaw = 0.36;
  pitch = 0.53;
  span = Math.max(
    36,
    Math.min(76, (63 * viewHeight()) / (innerWidth - gutter())),
  );
  updateHelp();
  draw();
}
function topview() {
  home();
  pitch = 1.57;
  yaw = 0;
  span = Math.max(
    45,
    Math.min(86, (61 * viewHeight()) / (innerWidth - gutter())),
  );
  update();
}
function go(i) {
  walk = false;
  keys.clear();
  step = i;
  msg = "";
  x = sites[i][1];
  z = sites[i][3];
  yaw = i == 1 ? -0.8 : 0.45;
  pitch = 0.54;
  span = Math.max(
    [15, 18, 25, 25, 16, 16][i],
    Math.min(42, (32 * viewHeight()) / (innerWidth - gutter())),
  );
  updateHelp();
  draw();
}
function act(v) {
  let ok = true;
  msg = "";
  if (step == 0 && v == 0) {
    ok = false;
    msg = "直射会干扰读数，请与遮光复测值比较。";
  }
  if (step == 1) {
    tested = true;
  }
  if (step == 2) {
    shade = v;
    done.delete(3);
  }
  if (step == 3) {
    ok = shade == Math.max(0, Math.ceil((heat - 2) / 2) * 50) && v == 1;
    if (!ok) msg = "请比较峰值与 32 ℃ 上限，再回到 A 棚调档或确认方案。";
  }
  if (step == 4 && fix < 3) {
    if (v == fix) fix++;
    else msg = "先停泵，再清理，最后试水。";
    ok = fix >= 3;
  }
  if (step == 5) {
    ok = fix >= 3 && v == 30;
    if (!ok)
      msg = fix < 3 ? "先去灌溉站完成检修。" : "每秒出水 4 mL，请重新计算。";
  }
  if (ok) done.add(step);
  draw();
}
function draw() {
  if (walk) {
    panel.innerHTML =
      '<small>自由巡视模式</small><h2>棚内自由巡视</h2>' +
      '<div id="result"><b id="wloc">' +
      locName() +
      "</b><br>W A S D 移动　Shift 加速<br>鼠标拖动 / ← → 转向<br>1 A 棚　2 B 棚　3 室外<br>Esc 退出巡视</div>" +
      '<div id="action"><button onclick="teleport(\'A\')">A 智控棚</button>' +
      '<button onclick="teleport(\'B\')">B 对照棚</button>' +
      '<button onclick="teleport(\'out\')">室外</button></div>' +
      '<button class="on" id="next" onclick="exitWalk()">退出巡视</button>';
    focusSide();
    update();
    return;
  }
  let i = step,
    s = sites[i],
    a = 30 + heat,
    b = a - shade * 0.04,
    nav = sites
      .map(
        (v, j) =>
          '<button title="' +
          v[0] +
          '" class="' +
          (i == j ? "on" : "") +
          '" onclick="go(' +
          j +
          ')">' +
          (done.has(j) ? "✓" : j + 1) +
          "</button>",
      )
      .join(""),
    opts = [
      ["采用 46.8 ℃", "采用 28.3 ℃"],
      ["保存天气条件"],
      ["0%", "50%", "100%"],
      ["返回 A 棚", "确认方案"],
      ["停泵", "清理滴头", "重新试水"],
      ["15 秒", "30 秒", "45 秒"],
    ];
  panel.innerHTML =
    "<small>午后高温演练　　" +
    done.size +
    ' / 6</small><div id="steps">' +
    nav +
    "</div>" +
    (i < 0
      ? '<h2>高温来临前的巡棚</h2><p>先排查异常读数，再对比两座温室的遮阳效果，最后修复滴灌并验证出水量。</p><div id="result">场地　54 × 38 m<br>A 棚　16 × 15 m<br>B 棚　12 × 15 m<br>棚顶高　5.4 m</div><p>① 气象站 → ② 控制中心<br>③ 智控棚 → ④ 对照棚<br>⑤ 灌溉站 → ⑥ 试验田<br>自由巡视：点「棚内巡视」，WASD 在棚内行走</p>'
      : "<h2>" +
        s[4] +
        "</h2><small>" +
        s[0] +
        "</small><p>" +
        s[5] +
        "</p>" +
        (i == 1
          ? "<input type=range min=2 max=6 value=" +
            heat +
            " oninput=\"heat=+this.value;done.delete(1);done.delete(3);document.getElementById('temp').textContent=heat+' ℃ → 峰值 '+(30+heat)+' ℃'\" onchange=\"draw()\">"
          : "") +
        '<div id="result">' +
        [
          "复测偏差　0.1 ℃ / 18.5 ℃",
          "升温 <span id=temp>" + heat + " ℃ → 峰值 " + a + " ℃</span>",
          "遮阳 " + shade + "%　峰值 " + b + " ℃",
          "A 棚 " + b + " ℃　B 棚 " + a + " ℃<br>遮阳比例 " + shade + "%",
          [
            "水泵运行中",
            "已停泵",
            "已疏通，等待试水",
            "试水成功　40 mL / 10 秒",
          ][fix],
          done.has(5) ? "验证通过　120 mL" : "目标　120 mL",
        ][i] +
        "</div><div id=action>" +
        opts[i]
          .map(
            (t, j) =>
              '<button onclick="' +
              (i == 3 && j == 0
                ? "go(2)"
                : "act(" +
                  [i == 2 ? j * 50 : i == 5 ? (j + 1) * 15 : j] +
                  ")") +
              '">' +
              t +
              "</button>",
          )
          .join("") +
        "</div><p>" +
        (msg || (done.has(i) ? "✓ 本站已完成" : "")) +
        "</p>") +
    (done.size == 6
      ? "<div id=result>巡棚完成 · 峰值降低 " +
        (a - b) +
        " ℃<br>滴灌验证 120 mL</div>"
      : "") +
    '<button class=on id=next onclick="' +
    (i == 5 ? "home()" : "go(" + (i + 1) + ")") +
    '">' +
    (i < 0 ? "开始巡棚" : i == 5 ? "返回总览" : "下一站") +
    "</button><p><small>教学模拟 · 无实体连接<br>峰值 = 30 + 升温 − 4 × 遮阳比例<br>未接入实测数据或 AI 模型</small></p>";
  const replay = document.createElement("button");
  replay.id = "record";
  replay.textContent = "查看 WUR 番茄实测对照";
  replay.onclick = showReplay;
  panel.append(replay);
  focusSide();
  update();
}
function focusSide() {
  const side = document.getElementById("side");
  if (side) side.scrollTop = walk || step >= 0 ? Math.max(0, panel.offsetTop - 12) : 0;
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
  if (e.code === "Digit1") return teleport("A");
  if (e.code === "Digit2") return teleport("B");
  if (e.code === "Digit3") return teleport("out");
  keys.add(e.code);
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => keys.clear());
onresize = () => update();
home();
document.getElementById("warn").hidden = true;
async function showReplay() {
  panel.innerHTML =
    '<small>WUR / Reference</small><h2>番茄温室实测对照</h2><p>2020 年 5 月 7 日 12 时起报，Chronos 使用 7 天历史预测未来 6 小时。</p><div id="observed">读取回放数据…</div><p>历史数据独立于当前农场，调节遮阳不会改写实测记录。</p><a href="/chronos_wur/index.html#case">在回放页分析高温漏报 ↗</a><button id="next" class="on">返回农场任务</button>';
  document.getElementById("next").onclick = draw;
  const area = document.getElementById("observed");
  try {
    const response = await fetch("/chronos_wur/predictions.csv");
    if (!response.ok) throw Error();
    const [head, ...lines] = (await response.text()).trim().split(/\r?\n/);
    const cols = head.split(",");
    const rows = lines
      .map((l) => l.split(","))
      .filter(
        (row) =>
          row[cols.indexOf("zone")] === "Reference" &&
          row[cols.indexOf("origin")] === "2020-05-07 12:00:00",
      );
    if (rows.length !== 6) throw Error();
    area.innerHTML =
      "<table><tr><th>时距</th><th>实测 ℃</th><th>预测中位 ℃</th></tr>" +
      rows
        .map(
          (row) =>
            "<tr>" +
            ["lead", "actual", "p50_168"]
              .map(
                (key, i) =>
                  "<td>" +
                  Number(row[cols.indexOf(key)]).toFixed(i ? 1 : 0) +
                  (i ? "" : " h") +
                  "</td>",
              )
              .join("") +
            "</tr>",
        )
        .join("") +
      "</table>";
  } catch {
    area.textContent = "回放数据暂不可用，请检查本地服务。";
  }
}
