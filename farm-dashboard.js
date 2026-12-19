/* 3D 农场 · 当前仪表盘 / 预测仪表盘 · 数据联动效果
 * 依赖 farm-view.js 中的全局：T(THREE) / scene / root / sun / ren / cam / walk / step / shade / update
 */
(() => {
  "use strict";
  const el = (id) => document.getElementById(id);
  const NAMES = ["空气温度", "相对湿度", "光照强度", "CO₂ 浓度", "土壤墒情"];
  const SHORT = ["温度", "湿度", "光照", "CO₂", "墒情"];
  const UNITS = ["°C", "%", "klx", "ppm", "%"];
  const COLORS = ["#ff9d6b", "#6ec8ff", "#ffd166", "#9ae6a0", "#c9a06a"];
  const DEVICES = ["通风风机", "水肥一体泵", "LED 补光灯", "遮阳卷帘"];

  const header = document.querySelector("header");
  const houses = (header?.dataset.houses || "01,02,03").split(",");
  const stored =
    (typeof portal !== "undefined" && portal.house) ||
    localStorage.getItem("agritwin.house");
  const state = {
    house: houses.includes(stored) ? stored : houses[0],
    zone: 0,
    metric: 0,
    model: "lstm",
    horizon: 12,
    data: null,
    busy: false,
    pending: false,
  };

  /* ---------------- UI 骨架 ---------------- */
  const houseSel = el("dHouse"),
    zoneSel = el("dZone"),
    dash = el("dash");
  for (const code of houses) houseSel.add(new Option(code + " 号温室", code));
  houseSel.value = state.house;
  zoneSel.value = String(state.zone);
  houseSel.onchange = () => {
    const topPicker = el("house");
    if (topPicker && topPicker.value !== houseSel.value) {
      topPicker.value = houseSel.value;
      topPicker.dispatchEvent(new Event("change"));
      return;
    }
    state.house = houseSel.value;
    try {
      localStorage.setItem("agritwin.house", state.house);
    } catch (_) {}
    state.data = null;
    request();
  };
  zoneSel.onchange = () => {
    state.zone = +zoneSel.value;
    state.data = null;
    request();
  };
  el("dMode").onclick = () => {
    if (state.data) request("mode");
  };
  el("dRefresh").onclick = () => request();
  dash.querySelectorAll(".dact [data-step]").forEach((button) => {
    button.onclick = () => {
      if (state.data) request("advance", { count: +button.dataset.step });
    };
  });
  el("dModel").onchange = () => {
    state.model = el("dModel").value;
    drawChart();
    renderPeak();
  };
  el("dHorizon").onchange = () => {
    state.horizon = +el("dHorizon").value;
    drawChart();
    renderPeak();
  };

  /* ---------------- 数据请求 ---------------- */
  async function request(op = "view", extra = {}) {
    if (state.busy) {
      if (op === "view") state.pending = true;
      return;
    }
    state.busy = true;
    try {
      const body = {
        op,
        house: state.house,
        zone: state.zone,
        shift: 0,
        rain: 0,
        ...extra,
      };
      if (op !== "view" && state.data && Number.isFinite(state.data.hour))
        body.hour = state.data.hour;
      const response = await fetch("/api", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw Error("数据请求失败（" + response.status + "）");
      const result = await response.json();
      if (result.stale) {
        state.pending = true;
        return;
      }
      if (result.error) throw Error(result.error);
      if (typeof portal !== "undefined" && result.monitor)
        portal.update(result.monitor);
      state.data = result;
      render();
    } catch (error) {
      console.error(error);
      const box = el("dAlert");
      box.hidden = false;
      box.textContent = "无法同步仿真数据 · " + error.message;
    } finally {
      state.busy = false;
      if (state.pending) {
        state.pending = false;
        request();
      }
    }
  }

  /* ---------------- 渲染 ---------------- */
  const fmt = (v, i) =>
    v == null ? "—" : v.toFixed(i === 3 ? 0 : i === 2 ? 1 : 1);

  function render() {
    const d = state.data;
    if (!d) return;
    const last = d.history[d.history.length - 1];
    el("dTitle").textContent =
      state.house + " 号温室 · " + "ABC"[state.zone] + " 区";
    el("dClock").textContent = last.time.replace("T", " ");
    const modeBtn = el("dMode");
    modeBtn.textContent = d.auto ? "自动 · LSTM" : "手动";
    modeBtn.classList.toggle("manual", !d.auto);
    const alertBox = el("dAlert");
    if (d.alerts.length) {
      alertBox.hidden = false;
      alertBox.textContent =
        "当前告警：" +
        d.alerts.join(" · ") +
        "（阈值 温度≤" +
        d.rules.temp +
        "°C · 湿度≤" +
        d.rules.rh +
        "% · 墒情≥" +
        d.rules.soil +
        "%）";
    } else alertBox.hidden = true;
    el("dOutside").textContent =
      "室外 " + last.outside[0].toFixed(1) + "°C · " + last.outside[1].toFixed(0) + "% RH";
    el("dModel").value = state.model;
    el("dHorizon").value = String(state.horizon);

    renderMetrics(d, last);
    renderDevices(d);
    renderTabs();
    renderPins(last.clean);
    drawChart();
    renderPeak();
    updateEffectsTarget(d, last);
  }

  function renderMetrics(d, last) {
    const box = el("dMetrics");
    box.replaceChildren();
    for (let i = 0; i < 5; i++) {
      const v = i === 2 ? Math.max(0, last.clean[i]) : last.clean[i];
      const card = document.createElement("div");
      card.className = "dm" + (i === state.metric ? " on" : "");
      if (i === 4) card.classList.add("wide");
      const alarm =
        (i === 0 && v > d.rules.temp) ||
        (i === 1 && v > d.rules.rh) ||
        (i === 4 && v < d.rules.soil);
      if (alarm) card.classList.add("hot");
      card.innerHTML =
        "<b>" +
        NAMES[i] +
        "</b><span class=\"v\">" +
        fmt(v, i) +
        "<small>" +
        UNITS[i] +
        "</small></span>";
      const cvs = document.createElement("canvas");
      cvs.width = 220;
      cvs.height = 44;
      card.append(cvs);
      card.onclick = () => {
        state.metric = i;
        render();
      };
      box.append(card);
      const vals = d.history
        .slice(-24)
        .map((r) => (i === 2 ? Math.max(0, r.clean[i]) : r.clean[i]));
      drawSpark(
        cvs.getContext("2d"),
        220,
        44,
        vals,
        COLORS[i],
        i === 0 ? d.rules.temp : i === 1 ? d.rules.rh : i === 4 ? d.rules.soil : null,
      );
    }
  }

  function drawSpark(ctx, w, h, vals, color, threshold) {
    if (!vals.length) return;
    let lo = Math.min(...vals),
      hi = Math.max(...vals);
    if (threshold != null) {
      const span = hi - lo || 1;
      if (threshold > lo - span * 0.6 && threshold < hi + span * 0.6) {
        lo = Math.min(lo, threshold);
        hi = Math.max(hi, threshold);
      }
    }
    if (hi - lo < 1e-6) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.15;
    lo -= pad;
    hi += pad;
    const X = (i) => 2 + ((w - 4) * i) / Math.max(1, vals.length - 1);
    const Y = (v) => h - 3 - ((h - 6) * (v - lo)) / (hi - lo);
    if (threshold != null && threshold >= lo && threshold <= hi) {
      ctx.strokeStyle = "rgba(255,150,120,.5)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(2, Y(threshold));
      ctx.lineTo(w - 2, Y(threshold));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.lineJoin = "round";
    ctx.beginPath();
    vals.forEach((v, i) => (i ? ctx.lineTo(X(i), Y(v)) : ctx.moveTo(X(i), Y(v))));
    ctx.stroke();
    ctx.lineTo(X(vals.length - 1), h);
    ctx.lineTo(X(0), h);
    ctx.closePath();
    ctx.fillStyle = color + "22";
    ctx.fill();
  }

  function renderDevices(d) {
    const box = el("dDevices");
    box.replaceChildren();
    DEVICES.forEach((name, i) => {
      const on = !!d.action[i];
      const button = document.createElement("button");
      button.className = "ddev" + (on ? " on" : "");
      button.innerHTML =
        "<span><i></i>" + name + "</span><em>" + (on ? "开" : "关") + "</em>";
      button.title = d.auto ? "自动模式下由 LSTM 预测控制" : "点击切换（手动模式）";
      button.onclick = () => {
        if (d.auto || !state.data) return;
        request("switch", { index: i });
      };
      box.append(button);
    });
  }

  function renderTabs() {
    const box = el("dMetricTabs");
    box.replaceChildren();
    SHORT.forEach((name, i) => {
      const button = document.createElement("button");
      button.textContent = name;
      button.className = i === state.metric ? "on" : "";
      button.onclick = () => {
        state.metric = i;
        render();
      };
      box.append(button);
    });
  }

  /* ---------------- 预测图 ---------------- */
  const axisFmt = (v) => (Math.abs(v) >= 50 ? v.toFixed(0) : v.toFixed(1));

  function drawChart() {
    const d = state.data;
    const canvas = el("dChart");
    if (!d || !canvas) return;
    const w = canvas.clientWidth || 262;
    const h = canvas.clientHeight || 132;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const m = state.metric;
    const horizon = state.horizon;
    const keys = state.model === "both" ? ["lstm", "transformer"] : [state.model];
    const hist = d.history.slice(-13).map((r) => r.clean[m]);
    const fcs = keys.map((key) => ({
      key,
      vals: d.forecasts[key].slice(0, horizon).map((p) => p[m]),
    }));
    const thr = m === 0 ? d.rules.temp : m === 1 ? d.rules.rh : m === 4 ? d.rules.soil : null;
    const all = [...hist, ...fcs.flatMap((f) => f.vals)];
    let lo = Math.min(...all),
      hi = Math.max(...all);
    const span = hi - lo || 1;
    lo -= span * 0.14;
    hi += span * 0.14;
    if (thr != null) {
      const pad = (hi - lo) * 0.05;
      lo = Math.min(lo, thr - pad);
      hi = Math.max(hi, thr + pad);
    }
    const padL = 32,
      padR = 8,
      padT = 22,
      padB = 16;
    const total = 12 + horizon;
    const X = (i) => padL + ((w - padL - padR) * i) / total;
    const Y = (v) => h - padB - ((h - padT - padB) * (v - lo)) / (hi - lo);

    ctx.font = "10px 'Microsoft YaHei', sans-serif";
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    for (let g = 0; g <= 3; g++) {
      const v = lo + ((hi - lo) * g) / 3;
      const y = Y(v);
      ctx.strokeStyle = "rgba(139,206,210,.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillStyle = "#7fb6ae";
      ctx.fillText(axisFmt(v), padL - 4, y);
    }
    const nx = X(12);
    ctx.fillStyle = "rgba(105,238,211,.055)";
    ctx.fillRect(nx, padT, w - padR - nx, h - padT - padB);
    ctx.strokeStyle = "rgba(139,206,210,.4)";
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(nx, padT);
    ctx.lineTo(nx, h - padB);
    ctx.stroke();
    ctx.setLineDash([]);

    if (thr != null) {
      const ty = Y(thr);
      ctx.strokeStyle = "rgba(255,140,110,.75)";
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, ty);
      ctx.lineTo(w - padR, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffab8f";
      ctx.textAlign = "left";
      ctx.fillText((m === 4 ? "下限 " : "上限 ") + axisFmt(thr), padL + 3, ty - 6);
    }

    ctx.strokeStyle = "#dff7fb";
    ctx.lineWidth = 1.8;
    ctx.lineJoin = "round";
    ctx.beginPath();
    hist.forEach((v, i) => {
      const x = X(i),
        y = Y(v);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();

    const colors = { lstm: "#5aa2ff", transformer: "#ffae52" };
    fcs.forEach((f) => {
      ctx.strokeStyle = colors[f.key];
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(X(12), Y(hist[hist.length - 1]));
      f.vals.forEach((v, i) => ctx.lineTo(X(13 + i), Y(v)));
      ctx.stroke();
      ctx.setLineDash([]);
      const ex = X(12 + horizon),
        ey = Y(f.vals[f.vals.length - 1]);
      ctx.fillStyle = colors[f.key];
      ctx.beginPath();
      ctx.arc(ex, ey, 2.6, 0, 6.3);
      ctx.fill();
    });

    ctx.fillStyle = "#7fb6ae";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("-12h", X(0) + 9, h - padB + 3);
    ctx.fillText("现在", X(12), h - padB + 3);
    ctx.fillText("+" + horizon + "h", X(total) - 9, h - padB + 3);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let lx = padL;
    const ly = 10;
    ctx.strokeStyle = "#dff7fb";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + 10, ly);
    ctx.stroke();
    ctx.fillStyle = "#9ccfc7";
    ctx.fillText("实测", lx + 13, ly);
    lx += 44;
    fcs.forEach((f) => {
      ctx.strokeStyle = colors[f.key];
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 2]);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + 10, ly);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = colors[f.key];
      const name = f.key === "lstm" ? "LSTM" : "Transformer";
      ctx.fillText(name, lx + 13, ly);
      lx += f.key === "lstm" ? 44 : 84;
    });
  }

  function renderPeak() {
    const d = state.data;
    if (!d) return;
    const key = state.model === "transformer" ? "transformer" : "lstm";
    const f = d.forecasts[key].slice(0, state.horizon);
    const maxT = Math.max(...f.map((p) => p[0]));
    const maxRh = Math.max(...f.map((p) => p[1]));
    const minSoil = Math.min(...f.map((p) => p[4]));
    const risks = [];
    if (maxT > d.rules.temp) risks.push("高温");
    if (maxRh > d.rules.rh) risks.push("高湿");
    if (minSoil < d.rules.soil) risks.push("缺水");
    const m = state.metric;
    const mae = d.metrics?.[key]?.[String(state.horizon)]?.[m];
    const modelName = key === "lstm" ? "LSTM" : "Transformer";
    el("dPeak").innerHTML =
      "未来 " +
      state.horizon +
      " h 预测：最高 " +
      maxT.toFixed(1) +
      " °C · 最高湿 " +
      maxRh.toFixed(0) +
      "% · 最低墒情 " +
      minSoil.toFixed(1) +
      "%" +
      (risks.length
        ? '<br><span style="color:#ffb090">⚠ 超限预警：' + risks.join("、") + "</span>"
        : " · 无超限") +
      (mae != null
        ? "<br>" +
          modelName +
          " " +
          state.horizon +
          "h MAE（" +
          NAMES[m] +
          "）" +
          mae.toFixed(2) +
          " " +
          UNITS[m]
        : "");
    el("dRisk").textContent = risks.length ? "⚠ " + risks.join(" / ") : "无超限";
  }

  /* ---------------- 3D 场景 · 动态效果 ---------------- */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let seed = 13579;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const INTERIOR = { x1: -15.3, x2: -0.7, y1: 0.65, y2: 3.7, z1: -12.3, z2: 1.3 };

  function softTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.35, "rgba(255,255,255,0.72)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(32, 32, 30, 0, 6.3);
    g.fill();
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    return t;
  }
  const dot = softTexture();

  function makePoints(count, color, size, options = {}) {
    const arr = [];
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const box = options.box || INTERIOR;
      const p = {
        x: box.x1 + rnd() * (box.x2 - box.x1),
        y: box.y1 + rnd() * (box.y2 - box.y1),
        z: box.z1 + rnd() * (box.z2 - box.z1),
        vy: options.vy ? options.vy[0] + rnd() * (options.vy[1] - options.vy[0]) : 0,
        ph: rnd() * 6.28,
      };
      arr.push(p);
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = p.y;
      pos[i * 3 + 2] = p.z;
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    const mat = new T.PointsMaterial({
      color,
      map: dot,
      size,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      alphaTest: 0.02,
      blending: options.additive ? T.AdditiveBlending : T.NormalBlending,
      sizeAttenuation: true,
    });
    const pts = new T.Points(geo, mat);
    pts.frustumCulled = false;
    pts.visible = false;
    scene.add(pts);
    return { pts, mat, geo, arr };
  }

  // 光照与材质引用
  const hemi = scene.children.find((o) => o.isHemisphereLight);
  const roofA = root.children.find((m) => m.name === "ARoof");
  const soilMesh = root.children.find(
    (m) => m.name === "A" && Math.abs(m.material.color.getHex() - 0x513729) < 2,
  );
  const soilMat = soilMesh ? soilMesh.material : null;
  const roofColor0 = roofA ? roofA.material.color.clone() : new T.Color(0x759da5);
  const sunCool = new T.Color(0xcfe2ff),
    sunWarm = new T.Color(0xffe4b4);
  const fogNight = new T.Color(0x16242c),
    fogDay = new T.Color(0xd2e1e5);
  const heatTint = new T.Color(0xffb07a),
    coldTint = new T.Color(0x9fd4ff);
  const soilDry = new T.Color(0x8a6c4c),
    soilWet = new T.Color(0x33241a);

  // 粒子：水雾 / CO₂ / 热浪 / 滴灌 / 管路水流
  const mist = makePoints(170, 0xdff4ff, 0.95);
  const co2 = makePoints(140, 0x86f7b5, 0.42, { vy: [0.15, 0.5] });
  const heat = makePoints(80, 0xff8a55, 0.85, { vy: [0.5, 1.15], additive: true });
  const co2Low = new T.Color(0x86f7b5),
    co2High = new T.Color(0xffb347);
  const dripBox = { x1: -15.6, x2: -0.4, y1: 0.52, y2: 0.9, z1: -11.4, z2: 0.6 };
  const drip = makePoints(80, 0x7fd8ff, 0.24, { box: dripBox, vy: [1.4, 2.4] });
  const flow = makePoints(
    18,
    0x8fe4ff,
    0.5,
    { box: { x1: -13, x2: -13, y1: 0.72, y2: 0.72, z1: 12, z2: 12 } },
  );
  const flowPath = [
    [-13, 0.72, 12],
    [-6, 0.72, 12],
    [-6, 0.72, 7],
    [-6, 0.72, 2],
  ];
  const flowSeg = [];
  let flowLen = 0;
  for (let i = 0; i < flowPath.length - 1; i++) {
    const a = flowPath[i],
      b = flowPath[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    flowSeg.push({ a, b, len, start: flowLen });
    flowLen += len;
  }
  flow.arr.forEach((p, i) => (p.s = (flowLen * i) / flow.arr.length));

  // 风扇转子（A 棚前墙两台）
  const rotors = [];
  function makeRotor(x, y, z) {
    const g = new T.Group();
    const hub = new T.Mesh(
      new T.CylinderGeometry(0.16, 0.16, 0.12, 16),
      new T.MeshStandardMaterial({ color: 0x1d323a, roughness: 0.5, metalness: 0.4 }),
    );
    hub.rotation.x = Math.PI / 2;
    g.add(hub);
    const bladeMat = new T.MeshStandardMaterial({
      color: 0xd8f4f2,
      roughness: 0.45,
      metalness: 0.25,
    });
    for (let k = 0; k < 4; k++) {
      const geo = new T.BoxGeometry(0.62, 0.2, 0.045);
      geo.translate(0.36, 0, 0);
      const blade = new T.Mesh(geo, bladeMat);
      blade.rotation.z = (k * Math.PI) / 2;
      g.add(blade);
    }
    g.position.set(x, y, z);
    scene.add(g);
    rotors.push(g);
  }
  makeRotor(-14.7, 2.38, 2.36);
  makeRotor(-1.3, 2.38, 2.36);

  // 补光灯条与点光源
  const lampOff = new T.Color(0x2c3d44),
    lampOn = new T.Color(0xfff2c8);
  const lampBars = [];
  for (const x of [-12.4, -8, -3.6]) {
    const bar = new T.Mesh(
      new T.BoxGeometry(0.14, 0.07, 11.4),
      new T.MeshBasicMaterial({ color: lampOff.clone() }),
    );
    bar.position.set(x, 4.02, -5.5);
    scene.add(bar);
    lampBars.push(bar);
  }
  const lampLights = [-11, -5].map((x) => {
    const light = new T.PointLight(0xfff0cf, 0, 16, 2);
    light.position.set(x, 3.3, -5.5);
    scene.add(light);
    return light;
  });

  // 温度辉光
  const tempLight = new T.PointLight(0xff7a3c, 0, 20, 2);
  tempLight.position.set(-8, 2.6, -5.5);
  scene.add(tempLight);

  // 告警脉冲信标
  const beaconMat = new T.SpriteMaterial({
    map: dot,
    color: 0xff5a3c,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const beacon = new T.Sprite(beaconMat);
  beacon.position.set(-8, 6.5, -5.5);
  beacon.scale.set(2.6, 2.6, 1);
  beacon.visible = false;
  scene.add(beacon);

  // 水泵指示灯
  const pumpOff = new T.Color(0x274046),
    pumpOn = new T.Color(0x69eed3);
  const pumpMat = new T.MeshBasicMaterial({ color: pumpOff.clone() });
  const pumpBeacon = new T.Mesh(new T.SphereGeometry(0.26, 14, 10), pumpMat);
  pumpBeacon.position.set(-6, 2.32, 12);
  scene.add(pumpBeacon);

  // 3D 数据浮标（锚定在 A 棚前，一簇 5 个指标）
  const PIN_ANCHOR = new T.Vector3(-3, 0.2, 4.5);
  const pinBox = document.createElement("div");
  pinBox.id = "dpinCluster";
  pinBox.className = "dpin-cluster";
  pinBox.innerHTML =
    '<b>A 智控棚 · 实时数据</b><div class="dpin-grid">' +
    SHORT.map((name) => "<span><em>" + name + "</em><i>—</i></span>").join("") +
    "</div>";
  el("dpins").append(pinBox);
  const pinVals = [...pinBox.querySelectorAll(".dpin-grid i")];
  function renderPins(clean) {
    SHORT.forEach((name, i) => {
      const v = i === 2 ? Math.max(0, clean[i]) : clean[i];
      pinVals[i].textContent = (v == null ? "—" : fmt(v, i)) + UNITS[i];
    });
  }
  window.dashPins = (w, h) => {
    const visible = !walk && step < 0 && !!state.data;
    if (!visible) {
      pinBox.style.display = "none";
      return;
    }
    const v = PIN_ANCHOR.clone().project(cam);
    const on = v.z < 1 && Math.abs(v.x) < 0.98 && Math.abs(v.y) < 0.98;
    pinBox.style.display = on ? "block" : "none";
    if (on) {
      pinBox.style.left = ((v.x + 1) * w) / 2 + "px";
      pinBox.style.top = ((1 - v.y) * h) / 2 + "px";
    }
  };

  // 效果目标与平滑插值
  const fx = {
    init: false,
    rules: { temp: 28, rh: 84, soil: 34 },
    target: { temp: 24, rh: 65, lux: 20, co2: 600, soil: 45, fan: 0, pump: 0, lamp: 0, shade: 0, alerts: 0, outside: 20 },
    cur: { temp: 24, rh: 65, lux: 20, co2: 600, soil: 45, fan: 0, pump: 0, lamp: 0, shade: 0, alerts: 0, outside: 20 },
  };
  function updateEffectsTarget(d, last) {
    const t = fx.target;
    t.temp = last.clean[0];
    t.rh = last.clean[1];
    t.lux = last.clean[2];
    t.co2 = last.clean[3];
    t.soil = last.clean[4];
    t.fan = d.action[0] ? 1 : 0;
    t.pump = d.action[1] ? 1 : 0;
    t.lamp = d.action[2] ? 1 : 0;
    t.shade = d.action[3] ? 1 : 0;
    t.alerts = d.alerts.length ? 1 : 0;
    t.outside = last.outside[0];
    fx.rules = d.rules;
    if (!fx.init) {
      Object.assign(fx.cur, t);
      fx.init = true;
    }
    fx.ready = true;
  }

  let fanSpin = 0;
  const tmpColor = new T.Color();
  window.dashAnimate = (dt, time) => {
    if (!fx.init) return;
    const c = fx.cur,
      g = fx.target;
    const k = 1 - Math.exp(-dt * 3.2);
    for (const key in g) c[key] += (g[key] - c[key]) * k;

    // 光照强度 ← 光照（夜间自动变暗，补光灯更明显）
    const lx = clamp(c.lux / 40, 0, 1.25);
    sun.intensity = 0.25 + lx * 3.7;
    if (hemi) hemi.intensity = 0.3 + lx * 1.15;
    scene.backgroundIntensity = 0.35 + clamp(lx * 1.2, 0, 1) * 0.65;
    sun.color.copy(sunCool).lerp(sunWarm, clamp((c.outside - 13) / 16, 0, 1));

    // 湿度 → 雾 / 水雾粒子 / 棚膜结露
    scene.fog.density = 0.004 + clamp((c.rh - 45) / 50, 0, 1) * 0.01;
    scene.fog.color.copy(fogNight).lerp(fogDay, clamp(lx * 1.4, 0, 1));
    const mistO = clamp((c.rh - 48) / 45, 0, 1) * 0.45;
    mist.mat.opacity = mistO;
    mist.pts.visible = mistO > 0.01;
    mist.pts.position.y = Math.sin(time * 0.4) * 0.1;

    // 温度 → 暖/冷辉光 + 棚膜色偏
    const hot = clamp((c.temp - 27) / 10, 0, 1);
    const cold = clamp((19 - c.temp) / 8, 0, 1);
    if (c.temp > 27) {
      tempLight.color.set(0xff7a3c);
      tempLight.intensity = hot * 2.6 * (0.88 + 0.12 * Math.sin(time * 4));
    } else if (c.temp < 20) {
      tempLight.color.set(0x6fb8ff);
      tempLight.intensity = cold * 1.6;
    } else tempLight.intensity = 0;
    if (roofA) {
      roofA.material.opacity = clamp(0.31 + ((c.rh - 55) / 44) * 0.3, 0.22, 0.62);
      roofA.material.color
        .copy(roofColor0)
        .lerp(heatTint, hot * 0.55)
        .lerp(coldTint, cold * 0.4);
    }

    // 土壤墒情 → 土壤颜色由干到湿
    if (soilMat) {
      const wet = clamp((c.soil - 18) / 58, 0, 1);
      soilMat.color.copy(soilDry).lerp(soilWet, wet);
      soilMat.roughness = 1 - wet * 0.28;
    }

    // CO₂ → 粒子浓度与颜色（低 = 绿，高 = 琥珀）
    const co2t = clamp((c.co2 - 420) / 380, 0, 1);
    co2.mat.color.copy(co2Low).lerp(co2High, co2t);
    co2.mat.opacity = 0.08 + co2t * 0.72;
    co2.pts.visible = true;
    {
      const pos = co2.geo.attributes.position;
      for (let i = 0; i < co2.arr.length; i++) {
        const p = co2.arr[i];
        p.y += p.vy * dt * (0.5 + co2t);
        if (p.y > 3.75) p.y = 0.65;
        pos.setXYZ(
          i,
          p.x + Math.sin(time * 0.7 + p.ph) * 0.18,
          p.y,
          p.z + Math.cos(time * 0.5 + p.ph) * 0.18,
        );
      }
      pos.needsUpdate = true;
    }

    // 高温 → 热浪粒子
    const heatO = clamp((c.temp - 27) / 8, 0, 1) * 0.55;
    heat.mat.opacity = heatO;
    heat.pts.visible = heatO > 0.02;
    if (heat.pts.visible) {
      const pos = heat.geo.attributes.position;
      for (let i = 0; i < heat.arr.length; i++) {
        const p = heat.arr[i];
        p.y += p.vy * dt;
        if (p.y > 4.3) p.y = 0.75;
        pos.setXYZ(i, p.x + Math.sin(time * 1.3 + p.ph) * 0.1, p.y, p.z);
      }
      pos.needsUpdate = true;
    }

    // 风机 → 转子旋转
    fanSpin += (c.fan * 13 - fanSpin) * Math.min(1, dt * 3);
    for (const rotor of rotors) rotor.rotation.z -= fanSpin * dt;

    // 水泵 → 滴灌 + 管路水流 + 指示灯
    const pump = clamp(c.pump, 0, 1);
    drip.mat.opacity = pump * 0.9;
    drip.pts.visible = pump > 0.03;
    if (drip.pts.visible) {
      const pos = drip.geo.attributes.position;
      for (let i = 0; i < drip.arr.length; i++) {
        const p = drip.arr[i];
        p.y -= p.vy * dt;
        if (p.y < 0.5) p.y = 0.9;
        pos.setXYZ(i, p.x, p.y, p.z);
      }
      pos.needsUpdate = true;
    }
    flow.mat.opacity = pump * 0.95;
    flow.pts.visible = pump > 0.03;
    if (flow.pts.visible) {
      const pos = flow.geo.attributes.position;
      const speed = 7 * pump;
      for (let i = 0; i < flow.arr.length; i++) {
        const p = flow.arr[i];
        p.s = (p.s + dt * speed) % flowLen;
        let seg = flowSeg[0];
        for (const s of flowSeg) if (p.s >= s.start) seg = s;
        const t = seg.len ? (p.s - seg.start) / seg.len : 0;
        pos.setXYZ(
          i,
          seg.a[0] + (seg.b[0] - seg.a[0]) * t,
          seg.a[1] + (seg.b[1] - seg.a[1]) * t,
          seg.a[2] + (seg.b[2] - seg.a[2]) * t,
        );
      }
      pos.needsUpdate = true;
    }
    pumpMat.color.copy(pumpOff).lerp(pumpOn, pump);
    pumpBeacon.scale.setScalar(1 + 0.14 * Math.sin(time * 5) * pump);

    // 补光灯 → 灯条 + 点光源
    const lamp = clamp(c.lamp, 0, 1);
    for (const bar of lampBars) bar.material.color.copy(lampOff).lerp(lampOn, lamp);
    for (const light of lampLights) light.intensity = lamp * 1.5;

    // 遮阳卷帘 ← 遮阳卷帘设备（任务模式下让任务接管）
    if (typeof step !== "undefined" && step < 0) {
      const targetShade = c.shade > 0.5 ? 100 : 0;
      shade += (targetShade - shade) * Math.min(1, dt * 2.2);
    }

    // 告警 → 红色脉冲信标
    const a = clamp(c.alerts, 0, 1);
    beaconMat.opacity = a > 0.05 ? a * (0.45 + 0.35 * Math.sin(time * 5.5)) + 0.15 : 0;
    beacon.visible = a > 0.05;
    const bs = 2.4 + 0.5 * Math.sin(time * 5.5) * a;
    beacon.scale.set(bs, bs, 1);
  };

  // 持续渲染循环（漫游模式下由 farm-view 的 tick 调用 dashAnimate）
  let lastT = performance.now();
  function loop(now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    if (!document.hidden && typeof walk !== "undefined" && !walk) {
      window.dashAnimate(dt, now / 1000);
      if (fx.ready) update();
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // 首次加载与轮询
  request();
  setInterval(() => {
    if (!state.busy && !document.hidden) request();
  }, 6000);
})();
