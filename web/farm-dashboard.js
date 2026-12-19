/* 3D 农场 · 当前仪表盘 / 预测仪表盘 · 数据联动效果
 * 依赖 farm-view.js 中的全局：T(THREE) / scene / root / sun / ren / cam / walk / shade / update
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
    zoneAll: false,
    metric: 0,
    model: "lstm",
    horizon: 12,
    data: null,
    busy: false,
    pending: false,
  };

  /* ---------------- 时间流动（播放 / 暂停 / 流速） ---------------- */
  const SPEED_OPTS = [2400, 1200, 600];
  const clock = {
    playing: true,
    speed: 1200,
    hour: null,
    house: null,
    base: null,
    t0: performance.now(),
    advancing: false,
  };
  try {
    const savedPlay = localStorage.getItem("agritwin.play");
    if (savedPlay != null) clock.playing = savedPlay === "1";
    const savedSpeed = +localStorage.getItem("agritwin.speed");
    if (SPEED_OPTS.includes(savedSpeed)) clock.speed = savedSpeed;
  } catch (_) {}
  // 指标卡数值平滑过渡
  const display = { vals: [null, null, null, null, null], anims: [] };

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
    if (zoneSel.value === "all") {
      state.zoneAll = true;
      if (state.data) render();
      return;
    }
    state.zoneAll = false;
    const z = +zoneSel.value;
    if (z === state.zone) {
      if (state.data) render();
      return;
    }
    state.zone = z;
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

  /* ---------------- 时间流动控件 ---------------- */
  const playBtn = el("dPlay"),
    speedSel = el("dSpeed"),
    dayTrack = el("dTrack");
  if (speedSel) speedSel.value = String(clock.speed);
  function syncPlayUI() {
    if (playBtn) {
      playBtn.classList.toggle("playing", clock.playing);
      playBtn.textContent = clock.playing ? "❚❚ 时间流动中" : "▶ 时间流动";
      playBtn.title = clock.playing
        ? "时间正在自动流动：点击暂停"
        : "点击后时间自动前进，逐时推进数据与 3D 场景";
    }
    if (dayTrack) dayTrack.classList.toggle("live", clock.playing);
  }
  if (playBtn) {
    playBtn.onclick = () => {
      clock.playing = !clock.playing;
      clock.t0 = performance.now();
      try {
        localStorage.setItem("agritwin.play", clock.playing ? "1" : "0");
      } catch (_) {}
      syncPlayUI();
      updateClockUI(performance.now());
    };
  }
  if (speedSel) {
    speedSel.onchange = () => {
      clock.speed = +speedSel.value || 1200;
      clock.t0 = performance.now();
      try {
        localStorage.setItem("agritwin.speed", String(clock.speed));
      } catch (_) {}
      syncPlayUI();
    };
  }
  syncPlayUI();

  /* ---------------- 折叠面板 ---------------- */
  const foldKeys = { dash: "agritwin.fold.v2.dash", panel: "agritwin.fold.v2.panel" };
  function applyFold(name, collapsed) {
    const box = el(name === "dash" ? "dash" : "panelBox");
    const tog = el(name === "dash" ? "dashTog" : "panelTog");
    if (!box || !tog) return;
    box.classList.toggle("collapsed", collapsed);
    try {
      localStorage.setItem(foldKeys[name], collapsed ? "1" : "0");
    } catch (_) {}
    tog.textContent =
      name === "dash" ? "仪表盘" : "棚内巡视";
  }
  function readFold(name) {
    try {
      const v = localStorage.getItem(foldKeys[name]);
      if (v != null) return v === "1";
    } catch (_) {}
    return name !== "dash";
  }
  el("dashTog").onclick = () =>
    applyFold("dash", !el("dash").classList.contains("collapsed"));
  el("panelTog").onclick = () =>
    applyFold("panel", !el("panelBox").classList.contains("collapsed"));
  applyFold("dash", readFold("dash"));
  applyFold("panel", readFold("panel"));
  window.expandPanel = () => {
    if (el("panelBox").classList.contains("collapsed"))
      applyFold("panel", false);
  };
  let savedFold = null;
  window.foldPanelsForMode = (inTask) => {
    const dashBox = el("dash"),
      panelBox = el("panelBox");
    if (inTask) {
      if (!savedFold)
        savedFold = {
          dash: dashBox.classList.contains("collapsed"),
          panel: panelBox.classList.contains("collapsed"),
        };
      dashBox.classList.add("collapsed");
      el("dashTog").textContent = "仪表盘";
      panelBox.classList.remove("collapsed");
      el("panelTog").textContent = "棚内巡视";
    } else if (savedFold) {
      dashBox.classList.toggle("collapsed", savedFold.dash);
      panelBox.classList.toggle("collapsed", savedFold.panel);
      savedFold = null;
    }
  };
  window.toggleSide = () => {
    const hidden = el("side").classList.toggle("hidden");
    const btn = el("sideTog");
    if (btn) btn.textContent = hidden ? "显示面板" : "收起面板";
  };

  /* ---------------- 数据请求 ---------------- */
  const queue = [];
  async function request(op = "view", extra = {}) {
    if (state.busy) {
      if (op === "view") state.pending = true;
      else if (op !== "advance")
        return new Promise((resolve) => queue.push({ op, extra, resolve }));
      return;
    }
    state.busy = true;
    const reqHouse = state.house,
      reqZone = state.zone;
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
      // 请求期间已切换温室 / 分区：丢弃旧结果，由 pending 重新拉取
      if (reqHouse !== state.house || reqZone !== state.zone) {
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
      if (queue.length) {
        const next = queue.shift();
        request(next.op, next.extra).then(next.resolve);
      } else if (state.pending) {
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
    // 新的数据时刻：重置当前小时的流动起点
    if (d.hour !== clock.hour || state.house !== clock.house) {
      clock.hour = d.hour;
      clock.house = state.house;
      clock.base = parseIso(last.time);
      clock.t0 = performance.now();
    }
    el("dTitle").textContent =
      state.house +
      " 号温室 · " +
      (state.zoneAll ? "全部区域" : "ABC"[state.zone] + " 区");
    el("dTitle").title = state.zoneAll
      ? "指标卡与预测图使用 " +
        "ABC"[state.zone] +
        " 区数据，3D 标签展示三区全部数据"
      : "";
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
    renderZones(d);
    drawChart();
    renderPeak();
    updateEffectsTarget(d, last);
    updateClockUI(performance.now());
    if (!walk && typeof update === "function") update();
    window.dispatchEvent(new CustomEvent("agri:update"));
  }

  function renderMetrics(d, last) {
    const box = el("dMetrics");
    box.replaceChildren();
    display.anims = [];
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
      const from = display.vals[i];
      display.vals[i] = v;
      const tween = from != null && Number.isFinite(from) && Math.abs(v - from) > 1e-9;
      card.innerHTML =
        "<b>" +
        NAMES[i] +
        "</b><span class=\"v\">" +
        fmt(tween ? from : v, i) +
        "<small>" +
        UNITS[i] +
        "</small></span>";
      if (tween) {
        const vSpan = card.querySelector(".v");
        display.anims.push({
          el: vSpan,
          from,
          to: v,
          i,
          t0: performance.now(),
          dur: Math.min(650, Math.max(180, clock.speed * 0.65)),
        });
      }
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
      button.title = d.auto
        ? "自动模式：点击将切到手动并开启该设备"
        : "点击切换开 / 关";
      button.onclick = async () => {
        if (!state.data) return;
        if (d.auto) {
          await request("mode");
          if (!state.data || state.data.action[i]) return;
        }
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
  // 三座温室 × 每棚 A/B/C 三区（与 farm-geometry.js 一致）
  const HX = [-17.5, 0, 17.5];
  const ZOFF = [-5.6, 0, 5.6];
  const houseIdx = () => Math.max(0, houses.indexOf(state.house));
  const zoneCX = () => HX[houseIdx()] + ZOFF[state.zone];
  const AIR = { ox: [-2.2, 2.2], y: [0.7, 3.7], z: [-11.0, -1.3] };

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
      const p = {
        vy: options.vy ? options.vy[0] + rnd() * (options.vy[1] - options.vy[0]) : 0,
        ph: rnd() * 6.28,
        ox: 0,
      };
      if (options.emitters) {
        const e = options.emitters[Math.floor(rnd() * options.emitters.length)];
        p.ox = e.ox;
        p.z = e.z1 + rnd() * (e.z2 - e.z1);
        p.y = options.y[0] + rnd() * (options.y[1] - options.y[0]);
        p.x = p.ox;
      } else if (options.ox) {
        p.ox = options.ox[0] + rnd() * (options.ox[1] - options.ox[0]);
        p.y = options.y[0] + rnd() * (options.y[1] - options.y[0]);
        p.z = options.z[0] + rnd() * (options.z[1] - options.z[0]);
        p.x = p.ox;
      } else {
        const box = options.box;
        p.x = box.x1 + rnd() * (box.x2 - box.x1);
        p.y = box.y1 + rnd() * (box.y2 - box.y1);
        p.z = box.z1 + rnd() * (box.z2 - box.z1);
      }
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

  // 光照与材质引用（三座温室玻璃 + 9 个分区土壤材质）
  const hemi = scene.children.find((o) => o.isHemisphereLight);
  const glassMeshes = root.children.filter((m) => /Roof$/.test(m.name));
  const glassColors = glassMeshes.map((m) => m.material.color.clone());
  const soilMats = [];
  for (let h = 1; h <= 3; h++)
    for (const z of "ABC") {
      const m = root.children.find(
        (o) =>
          o.name === "H" + h + z &&
          Math.abs(o.material.color.getHex() - 0x513729) < 2,
      );
      soilMats.push(m ? m.material : null);
    }
  const sunCool = new T.Color(0xcfe2ff),
    sunWarm = new T.Color(0xffe4b4);
  const fogNight = new T.Color(0x16242c),
    fogDay = new T.Color(0xd2e1e5);
  const heatTint = new T.Color(0xffb07a),
    coldTint = new T.Color(0x9fd4ff);
  const soilDry = new T.Color(0x8a6c4c),
    soilWet = new T.Color(0x33241a);

  // 粒子：水雾 / CO₂ / 热浪 / 滴灌 / 管路水流（x 均为相对当前分区中心）
  const mist = makePoints(170, 0xdff4ff, 0.5, { ...AIR });
  const co2 = makePoints(160, 0x86f7b5, 0.22, { ...AIR, vy: [0.15, 0.5] });
  const heat = makePoints(80, 0xff8a55, 0.5, {
    ...AIR,
    vy: [0.5, 1.15],
    additive: true,
  });
  const co2Low = new T.Color(0x86f7b5),
    co2High = new T.Color(0xffb347);
  // 滴灌水滴：沿当前分区 3 条苗床右缘的滴灌带下落，落到土面即重置
  const dripEmitters = [-1.5, 0, 1.5].map((j) => ({
    ox: j + 0.43,
    z1: -11.1,
    z2: -1.5,
  }));
  const DRIP_TOP = 0.56,
    DRIP_FLOOR = 0.47;
  const drip = makePoints(84, 0x9fe6ff, 0.11, {
    emitters: dripEmitters,
    y: [DRIP_FLOOR, DRIP_TOP],
    vy: [0.55, 0.95],
  });

  // 管路水流：沿真实管道顶部走：水箱→水泵→主管→三棚前分支
  const flowRoutes = [
    {
      pts: [
        [-8.6, 0.44, 12],
        [-6, 0.44, 12],
        [-6, 0.44, 8.15],
        [-6, 0.28, 7.85],
        [-6, 0.28, 1.75],
        [-19, 0.18, 1.75],
      ],
      n: 14,
    },
    {
      pts: [
        [-6, 0.18, 1.75],
        [18.5, 0.18, 1.75],
      ],
      n: 12,
    },
  ];
  for (const route of flowRoutes) {
    route.segs = [];
    route.len = 0;
    for (let i = 0; i < route.pts.length - 1; i++) {
      const a = route.pts[i],
        b = route.pts[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      route.segs.push({ a, b, len, start: route.len });
      route.len += len;
    }
  }
  const flowCount = flowRoutes.reduce((s, r) => s + r.n, 0);
  const flow = makePoints(flowCount, 0x9ef2ff, 0.16, {
    box: { x1: 0, x2: 0, y1: 0, y2: 0, z1: 0, z2: 0 },
    additive: true,
  });
  flow.arr.forEach((p, i) => {
    let k = i,
      r = 0;
    while (r < flowRoutes.length - 1 && k >= flowRoutes[r].n) {
      k -= flowRoutes[r].n;
      r++;
    }
    p.route = r;
    p.s = flowRoutes[r].len * ((k + 0.5) / flowRoutes[r].n);
  });

  // 风扇转子（三棚前墙，每棚两台；位于风道盘与护网之间，朝向 +z）
  const rotors = [];
  function makeRotor(x, y, z) {
    const g = new T.Group();
    const hub = new T.Mesh(
      new T.CylinderGeometry(0.18, 0.18, 0.07, 16),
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
      const geo = new T.BoxGeometry(0.62, 0.19, 0.03);
      geo.translate(0.34, 0, 0);
      const blade = new T.Mesh(geo, bladeMat);
      blade.rotation.z = (k * Math.PI) / 2;
      g.add(blade);
    }
    g.position.set(x, y, z);
    scene.add(g);
    rotors.push(g);
  }
  for (const hx of HX) {
    makeRotor(hx - 2.8, 2.15, 1.72);
    makeRotor(hx + 2.8, 2.15, 1.72);
  }

  // 补光灯条与点光源（每棚 3 条，位于遮阳幕下方）
  const lampOff = new T.Color(0x2c3d44),
    lampOn = new T.Color(0xfff2c8);
  const lampBars = [];
  for (const hx of HX)
    for (const z of [-9.4, -5.4, -1.4]) {
      const bar = new T.Mesh(
        new T.BoxGeometry(14, 0.06, 0.14),
        new T.MeshBasicMaterial({ color: lampOff.clone() }),
      );
      bar.position.set(hx, 3.15, z);
      scene.add(bar);
      lampBars.push(bar);
    }
  const lampLights = HX.map((x) => {
    const light = new T.PointLight(0xfff0cf, 0, 16, 2);
    light.position.set(x, 2.7, -5.4);
    scene.add(light);
    return light;
  });

  // 温度辉光
  const tempLight = new T.PointLight(0xff7a3c, 0, 16, 2);
  tempLight.position.set(0, 2.6, -5.5);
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
  beacon.position.set(0, 6.5, -5.5);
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

  // 3D 分区标签：显示 A / B / C 区关键指标；默认仅显示所选分区，选「全部」时三区同时显示
  const zoneNodes = [0, 1, 2].map((z) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "ztag";
    node.innerHTML =
      '<span class="zt-h"><b>' +
      "ABC"[z] +
      ' 区</b><i class="zt-dot"></i></span>' +
      '<span class="zt-t">—<small>°C</small></span>' +
      '<span class="zt-g">' +
      '<span>湿 <i data-k="1">—</i></span>' +
      '<span>光 <i data-k="2">—</i></span>' +
      '<span>碳 <i data-k="3">—</i></span>' +
      '<span>墒 <i data-k="4">—</i></span>' +
      "</span>";
    node.title = "点击切换到 " + "ABC"[z] + " 区";
    node.onclick = () => {
      if (state.zone === z && !state.zoneAll) return;
      state.zoneAll = false;
      state.zone = z;
      zoneSel.value = String(z);
      state.data = null;
      request();
    };
    el("dpins").append(node);
    return node;
  });
  function zoneAnchor(z) {
    return new T.Vector3(HX[houseIdx()] + ZOFF[z], 7.05, -5.5);
  }
  function setZoneText(node, bed, rules) {
    const t = node.querySelector(".zt-t");
    const val = (k) => node.querySelector('[data-k="' + k + '"]');
    if (!bed) {
      t.firstChild.nodeValue = "—";
      for (const k of [1, 2, 3, 4]) val(k).textContent = "—";
      node.classList.remove("hot");
      return;
    }
    t.firstChild.nodeValue = Math.max(0, bed[0]).toFixed(1);
    val(1).textContent = bed[1].toFixed(0) + "%";
    val(2).textContent = Math.max(0, bed[2]).toFixed(1) + "k";
    val(3).textContent = bed[3].toFixed(0);
    val(4).textContent = bed[4].toFixed(0) + "%";
    const hot =
      !!rules &&
      (bed[0] > rules.temp || bed[1] > rules.rh || bed[4] < rules.soil);
    node.classList.toggle("hot", hot);
  }
  function renderZones(d) {
    zoneNodes.forEach((node, z) => {
      const bed = d && d.beds && d.beds[z] ? d.beds[z] : null;
      setZoneText(node, bed, d ? d.rules : null);
      node.classList.toggle("active", !state.zoneAll && z === state.zone);
      node.classList.toggle("focus", state.zoneAll && z === state.zone);
      node.classList.toggle("off", !(state.zoneAll || z === state.zone));
    });
  }
  window.dashPins = (w, h) => {
    const visible = !walk && !!state.data;
    const shown = [];
    zoneNodes.forEach((node, z) => {
      if (!visible || node.classList.contains("off")) {
        node.style.display = "none";
        return;
      }
      const p = zoneAnchor(z).project(cam);
      const on = p.z < 1 && Math.abs(p.x) < 0.98 && Math.abs(p.y) < 0.98;
      node.style.display = on ? "flex" : "none";
      if (on)
        shown.push({
          node,
          x: ((p.x + 1) * w) / 2,
          y: ((1 - p.y) * h) / 2,
        });
    });
    if (!shown.length) return;
    const CL = 24;
    const placed = [];
    shown.forEach((s) => {
      const cw = s.node.offsetWidth || 96;
      const ch = s.node.offsetHeight || 75;
      const boxAt = (lift) => ({
        l: s.x - cw / 2,
        r: s.x + cw / 2,
        t: s.y - CL - lift - ch,
        b: s.y - CL - lift,
      });
      let lift = 0;
      let box = boxAt(lift);
      // 与已放置的卡片重叠时向上抬升，直到完全避开（水平位置始终对准分区中心）
      for (let guard = 0; guard < 8; guard++) {
        const hit = placed.find(
          (o) => box.l < o.r && o.l < box.r && box.t < o.b && o.t < box.b,
        );
        if (!hit) break;
        // 让本卡下沿升到对方上沿之上，留 8px 间距
        const need = s.y - CL - hit.t + 8;
        if (need <= lift) break;
        lift = need;
        box = boxAt(lift);
      }
      placed.push({ ...box, lift });
      s.node.style.left = s.x + "px";
      s.node.style.top = s.y - CL - lift + "px";
      s.node.style.setProperty("--cl", CL + lift + "px");
    });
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

  /* ---------------- 时间显示（逐帧）与自动流动 ---------------- */
  const pad2 = (n) => (n < 10 ? "0" + n : "" + n);
  function parseIso(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text || "");
    return m
      ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
      : new Date();
  }
  function updateMetricAnims(now) {
    if (!display.anims.length) return;
    const keep = [];
    for (const a of display.anims) {
      const p = Math.min(1, Math.max(0, (now - a.t0) / a.dur));
      const e = 1 - Math.pow(1 - p, 3);
      a.el.firstChild.nodeValue = fmt(a.from + (a.to - a.from) * e, a.i);
      if (p < 1) keep.push(a);
    }
    display.anims = keep;
  }
  const clockUI = { date: "", phase: "" };
  function updateClockUI(now) {
    updateMetricAnims(now);
    if (!clock.base) return;
    const p = clock.playing
      ? Math.min(1, Math.max(0, (now - clock.t0) / clock.speed))
      : 0;
    const date = new Date(clock.base.getTime() + p * 3600000);
    const dateText =
      date.getFullYear() +
      "-" +
      pad2(date.getMonth() + 1) +
      "-" +
      pad2(date.getDate()) +
      " " +
      pad2(date.getHours()) +
      ":" +
      pad2(date.getMinutes());
    if (clockUI.date !== dateText) {
      clockUI.date = dateText;
      const c = el("dClock");
      if (c) c.textContent = dateText;
    }
    // 收起时在折叠按钮上继续显示时间（巡视模式下也能看到）
    const tog = el("dashTog");
    if (tog) {
      const label =
        "仪表盘" +
        (dash.classList.contains("collapsed") ? " · " + dateText.slice(5) : "");
      if (tog.textContent !== label) tog.textContent = label;
    }
    const wc = el("wclock");
    if (wc && wc.textContent !== dateText) wc.textContent = dateText;
    // 一天 24 小时进度与时段
    const frac = (((clock.hour + p) % 24) + 24) % 24;
    const pos = (frac / 24) * 100;
    const dot = el("dTrackDot"),
      fill = el("dTrackFill");
    if (dot) dot.style.left = pos.toFixed(2) + "%";
    if (fill) fill.style.width = pos.toFixed(2) + "%";
    let icon = "☀",
      phase = "白天";
    if (frac < 5) {
      icon = "☾";
      phase = "夜间";
    } else if (frac < 7) {
      icon = "◐";
      phase = "清晨";
    } else if (frac < 17) {
      icon = "☀";
      phase = "白天";
    } else if (frac < 19.5) {
      icon = "◑";
      phase = "黄昏";
    } else {
      icon = "☾";
      phase = "夜间";
    }
    const phaseText = icon + " " + phase;
    if (clockUI.phase !== phaseText) {
      clockUI.phase = phaseText;
      const ic = el("dPhaseIcon"),
        nm = el("dPhaseName");
      if (ic) ic.textContent = icon;
      if (nm) nm.textContent = phase;
      if (dot) dot.classList.toggle("night", phase === "夜间");
    }
    const wp = el("wphase");
    if (wp && wp.textContent !== phaseText) wp.textContent = phaseText;
  }

  let fanSpin = 0;
  const tmpColor = new T.Color();
  window.dashAnimate = (dt, time) => {
    updateClockUI(performance.now());
    if (!fx.init) return;
    const c = fx.cur,
      g = fx.target;
    const k = 1 - Math.exp(-dt * 3.2);
    for (const key in g) c[key] += (g[key] - c[key]) * k;

    // 光照强度 ← 光照（扣除补光灯自身贡献，夜间保持暗、补光灯才明显）
    const lamp = clamp(c.lamp, 0, 1);
    const lx = clamp((c.lux - 7 * lamp) / 40, 0, 1.25);
    sun.intensity = 0.6 + lx * 3.35;
    if (hemi) hemi.intensity = 0.55 + lx * 0.9;
    scene.backgroundIntensity = 0.5 + clamp(lx * 1.2, 0, 1) * 0.5;
    sun.color.copy(sunCool).lerp(sunWarm, clamp((c.outside - 13) / 16, 0, 1));

    // 湿度 → 雾 / 水雾粒子 / 棚膜结露（效果跟随当前分区中心）
    const cx = zoneCX();
    scene.fog.density = 0.0016 + clamp((c.rh - 55) / 40, 0, 1) * 0.0035;
    scene.fog.color.copy(fogNight).lerp(fogDay, clamp(lx * 1.4, 0, 1));
    const mistO = clamp((c.rh - 48) / 45, 0, 1) * 0.45;
    mist.mat.opacity = mistO;
    mist.pts.visible = mistO > 0.01;
    mist.pts.position.set(cx, Math.sin(time * 0.4) * 0.1, 0);
    co2.pts.position.x = cx;
    heat.pts.position.x = cx;
    drip.pts.position.x = cx;
    tempLight.position.x = cx;
    beacon.position.x = cx;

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
    const glassOp = clamp(0.31 + ((c.rh - 55) / 44) * 0.3, 0.22, 0.62);
    glassMeshes.forEach((gm, i) => {
      gm.material.opacity = glassOp;
      gm.material.color
        .copy(glassColors[i])
        .lerp(heatTint, hot * 0.55)
        .lerp(coldTint, cold * 0.4);
    });

    // 土壤墒情 → 当前棚区的土壤颜色由干到湿
    const wet = clamp((c.soil - 18) / 58, 0, 1);
    const soilCur = houseIdx() * 3 + state.zone;
    soilMats.forEach((sm, i) => {
      if (!sm) return;
      const w = i === soilCur ? wet : 0.55;
      sm.color.copy(soilDry).lerp(soilWet, w);
      sm.roughness = 1 - w * 0.28;
    });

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
          p.ox + Math.sin(time * 0.7 + p.ph) * 0.18,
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
        pos.setXYZ(i, p.ox + Math.sin(time * 1.3 + p.ph) * 0.1, p.y, p.z);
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
        if (p.y < DRIP_FLOOR) {
          p.y = DRIP_TOP;
          const e = dripEmitters[Math.floor(Math.random() * dripEmitters.length)];
          p.ox = e.ox;
          p.z = e.z1 + Math.random() * (e.z2 - e.z1);
        }
        pos.setXYZ(i, p.ox, p.y, p.z);
      }
      pos.needsUpdate = true;
    }
    flow.mat.opacity = pump * 0.85;
    flow.pts.visible = pump > 0.03;
    if (flow.pts.visible) {
      const pos = flow.geo.attributes.position;
      const speed = 6 * pump;
      for (let i = 0; i < flow.arr.length; i++) {
        const p = flow.arr[i],
          rt = flowRoutes[p.route];
        p.s = (p.s + dt * speed) % rt.len;
        let seg = rt.segs[0];
        for (const s of rt.segs) if (p.s >= s.start) seg = s;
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
    for (const bar of lampBars) bar.material.color.copy(lampOff).lerp(lampOn, lamp);
    for (const light of lampLights) light.intensity = lamp * 12;

    // 遮阳卷帘 ← 遮阳卷帘设备
    const targetShade = c.shade > 0.5 ? 100 : 0;
    shade += (targetShade - shade) * Math.min(1, dt * 2.2);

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

  // 时间自动流动：到达一个仿真小时后向服务器推进 1 小时并刷新全部数据
  function playTick() {
    if (!clock.playing || !state.data || state.busy || clock.advancing) return;
    if (document.hidden) return;
    if (performance.now() - clock.t0 < clock.speed) return;
    clock.advancing = true;
    const before = state.data.hour;
    request("advance", { count: 1 }).then(() => {
      clock.advancing = false;
      if (!state.data || state.data.hour === before)
        clock.t0 = performance.now();
    });
  }
  setInterval(playTick, 120);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && clock.playing) clock.t0 = performance.now();
  });

  // 首次加载与轮询（时间流动期间由推进请求保持数据最新）
  request();
  setInterval(() => {
    if (!clock.playing && !state.busy && !document.hidden) request();
  }, 6000);

  /* ---------------- 对外接口 ---------------- */
  async function select(house, zone) {
    const h = house != null ? String(house) : state.house;
    const z = zone != null ? +zone : state.zone;
    let changed = false;
    if (h !== state.house) {
      state.house = h;
      houseSel.value = h;
      changed = true;
      try {
        localStorage.setItem("agritwin.house", h);
      } catch (_) {}
    }
    if (z !== state.zone || state.zoneAll) {
      state.zone = z;
      state.zoneAll = false;
      zoneSel.value = String(z);
      changed = true;
    }
    if (!changed) return;
    state.data = null;
    await request();
  }
  function setModel(m) {
    if (!["lstm", "transformer", "both"].includes(m)) return;
    state.model = m;
    el("dModel").value = m;
    drawChart();
    renderPeak();
  }
  function setHorizon(h) {
    h = +h;
    if (![6, 12, 24].includes(h)) return;
    state.horizon = h;
    el("dHorizon").value = String(h);
    drawChart();
    renderPeak();
  }
  function setPlaying(v) {
    if (clock.playing === !!v) return;
    clock.playing = !!v;
    clock.t0 = performance.now();
    try {
      localStorage.setItem("agritwin.play", clock.playing ? "1" : "0");
    } catch (_) {}
    syncPlayUI();
    updateClockUI(performance.now());
  }
  window.agri = {
    getData: () => state.data,
    getState: () => ({
      house: state.house,
      zone: state.zone,
      zoneAll: state.zoneAll,
      model: state.model,
      horizon: state.horizon,
      metric: state.metric,
    }),
    getClock: () => ({
      playing: clock.playing,
      speed: clock.speed,
      hour: clock.hour,
    }),
    select,
    setModel,
    setHorizon,
    setPlaying,
    request,
  };
})();
