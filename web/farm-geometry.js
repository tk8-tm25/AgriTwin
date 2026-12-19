function farm(T) {
  let root = new T.Group(),
    parts = {},
    cache = {},
    seed = 33,
    r = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    part = "Land",
    pi = Math.PI;
  function obj(g, c, x, y, z, a = 0, b = 0, d = 0) {
    let m = new T.Matrix4().makeRotationFromEuler(new T.Euler(a, b, d));
    m.setPosition(x, y, z);
    let p = g.index ? g.toNonIndexed() : g;
    p.applyMatrix4(m);
    let k = part + "|" + c;
    let v = (parts[k] ??= []);
    v.push(...p.attributes.position.array);
  }
  function B(x, y, z, w, h, l, c, d = 0, b = 0, a = 0) {
    obj(new T.BoxGeometry(w, h, l), c, x, y, z, a, b, d);
  }
  function tri(a, b, c, col) {
    let g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute([...a, ...b, ...c], 3));
    obj(g, col, 0, 0, 0);
  }
  function C(x, y, z, w, h, c, a = 0, d = 0) {
    obj(new T.CylinderGeometry(w, w, h, 12), c, x, y, z, a, 0, d);
  }
  function S(x, y, z, w, h, l, c) {
    obj(
      new T.IcosahedronGeometry(1, w < 0.1 ? 1 : 0).scale(w, h, l),
      c,
      x,
      y,
      z,
    );
  }
  let white = 0xd4ddda,
    metal = 0x65777c,
    ink = 0x27343c,
    soil = 0x513729,
    wood = 0x786049,
    yellow = 0xb67224,
    blue = 0x4e7479;
  const DOOR = 1.8,
    DOOR_H = 2.3;
  function blade(w) {
    let g = new T.BufferGeometry(),
      a = [];
    for (let i = 0; i < 6; i++) {
      let u = i / 3 - 1,
        v = u + 1 / 3;
      for (let k of [-1, 1]) {
        let f = (t, b) => [
          w * t,
          -w * (t * t * 0.26 + b * 0.12),
          w * k * b * Math.sin((t + 1) * 1.571) * 0.38,
        ];
        a.push(
          ...f(u, 0),
          ...f(v, 0),
          ...f(u, 1),
          ...f(u, 1),
          ...f(v, 0),
          ...f(v, 1),
        );
      }
    }
    g.setAttribute("position", new T.Float32BufferAttribute(a, 3));
    return g;
  }
  function leaf(x, y, z, a, w, c) {
    obj(blade(w), c, x, y, z, 0.3, a, (r() - 0.4) * 1.32);
  }
  // 番茄：吊绳 + 多层叶片 + 三色果串（不同棚/行用不同成熟度配色）
  function tomato(x, z, h, palette = 0) {
    C(x, h / 2 + 0.42, z, 0.02, h, 0x546f2a);
    C(x, 1.92, z, 0.008, 3.2, 0xdfe3c8);
    const ripe = [
      [0xb9250e, 0xde4818, 0x9eaa36],
      [0xde4818, 0xe0a82a, 0xb9250e],
      [0x9eaa36, 0xb9250e, 0xde4818],
    ][palette % 3];
    for (let i = 0; i < 19; i++) {
      let y = 0.6 + (i * h) / 20,
        t = i * 2.4 + r() * 0.5,
        w = 0.17 + r() * 0.16,
        q = Math.cos(t),
        s = Math.sin(t);
      leaf(
        x + q * w * 0.8,
        y,
        z + s * w * 0.8,
        -t,
        w,
        [0x32521c, 0x4a7026, 0x64832f, 0x284d21][i % 4],
      );
      leaf(
        x + q * w * 1.6,
        y - 0.09,
        z + s * w * 1.6,
        -t + 0.5,
        w * 0.62,
        0x527626,
      );
      if (i % 6 == 1)
        for (let f = 0; f < 4; f++)
          S(
            x + 0.24 * q + f * 0.048,
            y - 0.1 - f * 0.079,
            z + 0.27 * s + r() * 0.1,
            0.083,
            0.09,
            0.083,
            ripe[Math.floor(i / 6) % 3],
          );
    }
  }
  // 辣椒 / 彩椒：较矮株型 + 挂果
  function pepper(x, z, h, colorful = false) {
    C(x, h / 2 + 0.42, z, 0.018, h, 0x58742e);
    for (let i = 0; i < 11; i++) {
      let y = 0.55 + (i * h) / 12,
        t = i * 2.2 + r() * 0.6,
        w = 0.17 + r() * 0.1,
        q = Math.cos(t),
        s = Math.sin(t);
      leaf(
        x + q * w * 0.9,
        y,
        z + s * w * 0.9,
        -t,
        w,
        [0x3d5f22, 0x57842e, 0x6d9536][i % 3],
      );
      leaf(
        x + q * w * 1.7,
        y - 0.08,
        z + s * w * 1.7,
        -t + 0.55,
        w * 0.7,
        0x4a7328,
      );
    }
    const cols = colorful
      ? [0xd8322a, 0xf0b52e, 0x6aa83a]
      : [0xcf3a20, 0xda4a28, 0x6aa83a];
    for (let i = 0; i < 5; i++) {
      let t = i * 1.25 + r() * 0.5;
      S(
        x + Math.cos(t) * 0.16,
        0.52 + r() * 0.42,
        z + Math.sin(t) * 0.16,
        0.05,
        0.085,
        0.05,
        cols[i % cols.length],
      );
    }
  }
  // 茄子：宽叶 + 紫色长果
  function eggplant(x, z, h) {
    C(x, h / 2 + 0.42, z, 0.022, h, 0x4f6d2b);
    for (let i = 0; i < 12; i++) {
      let y = 0.55 + (i * h) / 13,
        t = i * 2.5 + r() * 0.5,
        w = 0.22 + r() * 0.12,
        q = Math.cos(t),
        s = Math.sin(t);
      leaf(
        x + q * w * 0.9,
        y,
        z + s * w * 0.9,
        -t,
        w,
        [0x37561f, 0x497029, 0x5d8532][i % 3],
      );
      leaf(
        x + q * w * 1.7,
        y - 0.1,
        z + s * w * 1.7,
        -t + 0.5,
        w * 0.7,
        0x446a26,
      );
      if (i % 4 == 1)
        S(
          x + 0.2 * q,
          y - 0.14,
          z + 0.2 * s,
          0.075,
          0.13,
          0.075,
          0x5b2a6e,
        );
    }
  }
  // 黄瓜：吊蔓 + 黄花 + 垂挂瓜条
  function cucumber(x, z, h) {
    C(x, h / 2 + 0.42, z, 0.018, h, 0x56802f);
    C(x, 1.9, z, 0.006, 3.1, 0xe3e6d3);
    for (let i = 0; i < 14; i++) {
      let y = 0.5 + (i * h) / 15,
        t = i * 1.9 + r() * 0.9,
        w = 0.2 + r() * 0.14,
        q = Math.cos(t),
        s = Math.sin(t);
      leaf(
        x + q * w,
        y,
        z + s * w,
        -t,
        w,
        [0x3f6b1f, 0x55822a, 0x6b9438][i % 3],
      );
      leaf(
        x + q * w * 1.8,
        y - 0.1,
        z + s * w * 1.8,
        -t + 0.6,
        w * 0.72,
        0x4f7a28,
      );
      if (i % 3 == 0)
        S(
          x + 0.14 * q,
          y + 0.04,
          z + 0.14 * s,
          0.045,
          0.05,
          0.045,
          0xf0d23c,
        );
      if (i % 5 == 2)
        S(
          x + 0.18 * q,
          y - 0.18,
          z + 0.18 * s,
          0.06,
          0.19,
          0.06,
          0x2e6b2f,
        );
    }
  }
  // 生菜：莲座状大叶
  function lettuce(x, z, s = 1) {
    for (let ring = 0; ring < 4; ring++) {
      let n = 5 + ring * 2,
        rr = (0.08 + ring * 0.075) * s,
        y = 0.3 + ring * 0.045;
      for (let i = 0; i < n; i++) {
        let a = (i / n) * 6.283 + ring * 0.6;
        leaf(
          x + Math.cos(a) * rr,
          y,
          z + Math.sin(a) * rr,
          -a + 1.57,
          (0.26 - ring * 0.035) * s,
          [0x5f9230, 0x74a83e, 0x4d7d27, 0x86b84e][ring % 4],
        );
      }
    }
    S(x, 0.46 * s + 0.28, z, 0.07 * s, 0.06 * s, 0.07 * s, 0x86b84e);
  }
  // 草莓：贴地匍匐叶丛 + 白花红果
  function strawberry(x, z) {
    for (let ring = 0; ring < 3; ring++) {
      let n = 6,
        rr = 0.08 + ring * 0.06;
      for (let i = 0; i < n; i++) {
        let a = (i / n) * 6.283 + ring * 0.4;
        leaf(
          x + Math.cos(a) * rr,
          0.34 + ring * 0.03,
          z + Math.sin(a) * rr,
          -a + 1.57,
          0.22 - ring * 0.02,
          [0x4c7c2c, 0x628f38, 0x3f6b25][ring % 3],
        );
      }
    }
    for (let i = 0; i < 4; i++) {
      let a = i * 1.57 + r();
      S(
        x + Math.cos(a) * 0.12,
        0.36 - i * 0.02,
        z + Math.sin(a) * 0.12,
        0.05,
        0.06,
        0.05,
        i % 2 ? 0xd8324a : 0xf2f4ea,
      );
    }
  }
  // 豆角：攀爬藤 + 垂挂豆荚 + 小白花
  function bean(x, z, h) {
    C(x, h / 2 + 0.42, z, 0.02, h, 0x5a7a33);
    for (let i = 0; i < 12; i++) {
      let y = 0.55 + (i * h) / 13,
        t = i * 2.1 + r() * 0.6,
        w = 0.16 + r() * 0.12,
        q = Math.cos(t),
        s = Math.sin(t);
      leaf(
        x + q * w,
        y,
        z + s * w,
        -t,
        w,
        [0x3d6622, 0x4f7f2b, 0x629038][i % 3],
      );
      leaf(x + q * w * 1.7, y - 0.08, z + s * w * 1.7, -t + 0.5, w * 0.66, 0x4a7828);
      if (i % 2 == 0)
        S(x + 0.16 * q, y - 0.12, z + 0.16 * s, 0.04, 0.17, 0.04, 0x6ea63a);
      if (i % 5 == 3)
        S(x + 0.1 * q, y + 0.05, z + 0.1 * s, 0.04, 0.045, 0.04, 0xf2e6ef);
    }
  }
  // 甘蓝：莲座外叶 + 中心叶球
  function cabbage(x, z) {
    for (let ring = 0; ring < 3; ring++) {
      let n = 6 + ring,
        rr = 0.1 + ring * 0.085;
      for (let i = 0; i < n; i++) {
        let a = (i / n) * 6.283 + ring * 0.5;
        leaf(
          x + Math.cos(a) * rr,
          0.32 + ring * 0.05,
          z + Math.sin(a) * rr,
          -a + 1.57,
          0.3 - ring * 0.045,
          [0x5f8f3c, 0x74a44c, 0x4c7a30][ring % 3],
        );
      }
    }
    S(x, 0.62, z, 0.17, 0.15, 0.17, 0xa9cf6e);
  }
  B(0, -0.75, 0, 54, 1.4, 38, 0xb48658);
  B(0, -0.19, 0, 54, 0.38, 38, 0x78804a);
  B(0, 0.02, 5, 54, 0.05, 4, 0xa9a89d);
  B(3, 0.03, 15, 5, 0.07, 16, 0xa9a89d);
  B(3, 0.03, -6, 4, 0.07, 19, 0xa9a89d);
  for (let i = -25; i < 27; i += 2)
    for (let z of [-18, 18])
      if (z < 0 || i < 0 || i > 6) {
        B(i, 0.55, z, 0.18, 1.1, 0.18, white);
        for (let y of [0.42, 0.82]) B(i, y, z, 2, 0.12, 0.12, white);
      }
  function tree(x, z) {
    let h = 3 + r() * 5;
    C(x, h * 0.4, z, 0.11, h * 0.8, 0x524237);
    for (let i = 0; i < 37; i++) {
      let a = r() * 6.28,
        v = r(),
        w = (1 - v * 0.63) * (0.6 + r() * 0.77);
      S(
        x + Math.cos(a) * w,
        h * (0.46 + 0.55 * v),
        z + Math.sin(a) * w,
        w * 0.79,
        w * 1.18,
        w * 0.76,
        [0x233e28, 0x304825, 0x425832, 0x576932, 0x657536][
          Math.floor(v * 3 + r() * 2)
        ],
      );
    }
  }
  for (let i = -24; i <= 24; i += 3.6) tree(i, -16.4);
  for (let i of [-26.4, 26.4])
    for (let j = -12; j <= 16; j += 4) if (Math.abs(j - 5) > 2) tree(i, j);
  for (let i = 0; i < 190; i++) {
    let x = r() * 48 - 24,
      z = r() * 34 - 17;
    if ((z > 7 && Math.abs(x - 3) > 3) || z < -13)
      S(x, 0.11, z, 0.15, 0.23, 0.14, r() < 0.3 ? white : 0x76a949);
  }
  // ===== 三座温室（每棚 16×14 m，内含 A / B / C 三个分区，共 9 区）=====
  const HW = 16,
    HL = 14,
    HZ = -5.5,
    HX = [-17.5, 0, 17.5];
  const ZOFF = [-5.6, 0, 5.6];
  const BOFF = [-7.1, -5.6, -4.1, -1.5, 0, 1.5, 4.1, 5.6, 7.1];
  const BZ = -6.3,
    BL = 10;
  const ZSIGN = [0xe46630, 0x8fa3a8, 0x3f9a6a];
  const RISE = 1.8,
    RLEN = Math.hypot(HL / 2, RISE),
    RANG = Math.atan2(RISE, HL / 2);
  const FRONT = HZ + HL / 2,
    BACK = HZ - HL / 2,
    EDGE = HW / 2;

  function greenhouse(hx, n) {
    part = "Frame";
    B(hx, 0.09, HZ, HW + 0.6, 0.18, HL + 0.6, 0xd6c99c);
    // 前侧横向走道地坪
    B(hx, 0.184, HZ + HL / 2 - 1.4, HW - 0.6, 0.012, 2.7, 0xbfb79e);
    // 前后墙立柱（每米一根，前墙避开三处门洞）
    for (let u = -EDGE; u <= EDGE; u += 1) {
      for (let side of [-1, 1])
        if (!(side > 0 && ZOFF.some((c) => Math.abs(u - c) < DOOR / 2)))
          B(hx + u, 1.8, HZ + (side * HL) / 2, 0.052, 3.6, 0.07, white);
    }
    // 前后墙横梁（前墙低处避开三处门洞）
    for (let side of [-1, 1]) {
      for (let j of [0.34, 1.65, 2.98, 3.55]) {
        let edges = [-EDGE];
        if (side > 0 && j < DOOR_H)
          for (let c of ZOFF) edges.push(c - DOOR / 2, c + DOOR / 2);
        edges.push(EDGE);
        for (let i = 0; i < edges.length; i += 2)
          B(
            hx + (edges[i] + edges[i + 1]) / 2,
            j,
            HZ + (side * HL) / 2,
            edges[i + 1] - edges[i],
            0.066,
            0.075,
            white,
          );
      }
    }
    // 两端山墙立柱（随屋面坡度降低）与横梁
    for (let k = -HL / 2; k <= HL / 2; k += 1) {
      let hh = 5.4 - (Math.abs(k) * RISE) / (HL / 2);
      for (let a of [-1, 1])
        B(hx + (a * HW) / 2, hh / 2, HZ + k, 0.07, hh, 0.052, white);
    }
    for (let a of [-1, 1]) {
      for (let y of [0.3, 1.96, 3.22])
        B(hx + (a * HW) / 2, y, HZ, 0.07, 0.065, HL, white);
      B(hx + (a * HW) / 2, 3.6, HZ, 0.17, 0.17, HL, white);
    }
    // 屋面：脊梁 + 檩条 + 斜向椽条（坡度沿 z 方向，需绕 X 轴旋转）
    B(hx, 5.4, HZ, HW, 0.16, 0.16, metal);
    for (let a of [-1, 1]) {
      B(hx, 3.62, HZ + (a * HL) / 2, HW, 0.15, 0.15, white);
      B(hx, 4.5, HZ + (a * HL) / 4, HW, 0.055, 0.09, white, 0, 0, a * RANG);
      for (let k = -EDGE; k <= EDGE; k += 2)
        B(
          hx + k,
          4.48,
          HZ + (a * HL) / 4,
          0.075,
          0.09,
          RLEN,
          white,
          0,
          0,
          a * RANG,
        );
      // 山墙处斜梁（两端各一根，跟随屋面坡度）
      for (let k of [-EDGE, EDGE])
        B(
          hx + k,
          4.46,
          HZ + (a * HL) / 4,
          0.11,
          0.13,
          RLEN,
          metal,
          0,
          0,
          a * RANG,
        );
    }
    // 四角钢柱
    for (let a of [-1, 1])
      for (let side of [-1, 1])
        B(hx + (a * HW) / 2, 1.8, HZ + (side * HL) / 2, 0.18, 3.6, 0.18, metal);
    // 三个门框 + 分区门牌
    ZOFF.forEach((c, k) => {
      for (let a of [-1, 1])
        B(hx + c + (a * DOOR) / 2, DOOR_H / 2, FRONT, 0.1, DOOR_H, 0.14, metal);
      B(hx + c, DOOR_H, FRONT, DOOR + 0.2, 0.1, 0.14, metal);
      B(hx + c, 3.08, FRONT, 2.3, 0.6, 0.16, ZSIGN[k]);
    });
    // 通风风机（每棚 2 台，安装在前墙两道门之间的墙板上；叶轮由 farm-dashboard.js 安装）
    for (let a of [-2.8, 2.8]) {
      let q = hx + a;
      // 外框（金属圆盘）：风道壁在后、护网在前
      C(q, 2.15, FRONT + 0.05, 0.9, 0.2, metal, pi / 2);
      C(q, 2.15, FRONT + 0.16, 0.76, 0.05, 0x18252b, pi / 2);
      for (let b of [-0.32, 0.32])
        B(q, 2.15 + b, FRONT + 0.31, 1.42, 0.04, 0.045, white);
      B(q, 2.15, FRONT + 0.31, 0.04, 1.42, 0.045, white);
    }
    part = "H" + n + "Roof";
    // 后墙玻璃
    B(hx, 1.92, BACK, HW, 3.44, 0.04, 0x759da5);
    // 前墙玻璃（避开三处门洞）
    let edges = [-EDGE];
    for (let c of ZOFF) edges.push(c - DOOR / 2, c + DOOR / 2);
    edges.push(EDGE);
    for (let i = 0; i < edges.length; i += 2)
      B(
        hx + (edges[i] + edges[i + 1]) / 2,
        1.92,
        FRONT,
        edges[i + 1] - edges[i],
        3.44,
        0.04,
        0x759da5,
      );
    for (let c of ZOFF)
      B(hx + c, (DOOR_H + 3.6) / 2, FRONT, DOOR, 3.6 - DOOR_H, 0.04, 0x759da5);
    // 两端山墙玻璃（矩形墙身 + 三角形山尖）
    for (let a of [-1, 1]) {
      B(hx + (a * HW) / 2, 1.92, HZ, 0.04, 3.44, HL, 0x759da5);
      let gx = hx + a * (HW / 2 - 0.02);
      tri([gx, 3.6, BACK], [gx, 3.6, FRONT], [gx, 5.4, HZ], 0x759da5);
    }
    // 屋面玻璃（前后两坡，绕 X 轴按坡度倾斜）
    for (let a of [-1, 1])
      B(hx, 4.5, HZ + (a * HL) / 4, HW, 0.045, RLEN, 0x759da5, 0, 0, a * RANG);
  }

  function zoneBeds(hx, n, zi, crop) {
    part = "H" + n + "ABC"[zi];
    for (let b = 0; b < 3; b++) {
      let k = zi * 3 + b,
        bx = hx + BOFF[k];
      B(bx, 0.29, BZ, 1.0, 0.35, BL, soil);
      for (let a of [-0.53, 0.53]) B(bx + a, 0.32, BZ, 0.12, 0.39, BL, wood);
      // 滴灌带沿苗床右缘铺设（避开植株）
      C(bx + 0.43, 0.6, BZ, 0.028, BL - 0.2, 0x203441, pi / 2);
      for (let z = BZ - BL / 2 + 0.7; z < BZ + BL / 2 - 0.3; z += 1.17)
        crop(bx, z, b);
    }
    // 分区传感器立柱（走道前缘）
    let cx = hx + ZOFF[zi],
      sz = 0.9;
    C(cx + 1.9, 0.3, sz, 0.09, 0.36, metal);
    B(cx + 1.9, 0.78, sz, 0.34, 1.0, 0.22, white);
    B(cx + 1.9, 1.16, sz, 0.24, 0.2, 0.16, ink);
    B(cx + 1.9, 1.34, sz, 0.36, 0.07, 0.2, ZSIGN[zi]);
  }

  const CROPS = [
    [
      (x, z) => tomato(x, z, 1.65 + r() * 0.7, 0),
      (x, z) => pepper(x, z, 1.25),
      (x, z) => eggplant(x, z, 1.5 + r() * 0.3),
    ],
    [
      (x, z) => cucumber(x, z, 1.85 + r() * 0.35),
      (x, z) => lettuce(x, z, 1),
      (x, z) => bean(x, z, 1.9 + r() * 0.3),
    ],
    [
      (x, z) => strawberry(x, z),
      (x, z) => pepper(x, z, 1.15, true),
      (x, z) => cabbage(x, z),
    ],
  ];
  HX.forEach((hx, i) => {
    greenhouse(hx, i + 1);
    for (let zi = 0; zi < 3; zi++) zoneBeds(hx, i + 1, zi, CROPS[i][zi]);
  });
  part = "Shade";
  for (let i = 0; i < 5; i++)
    B(-23.1, 3.48, -11.3 + i * 2.55, 5.0, 0.09, 2.4, 0x478d80);
  part = "Pump";
  B(-10, 0.08, 12, 12, 0.16, 8, 0xd2c8a4);
  for (let x of [-13, -9]) {
    C(x, 1.8, 12, 1.75, 3.4, 0xc0c6ba);
    for (let y of [
      0.35, 1.4, 2.55, 3.43, 0.57, 0.77, 1.65, 1.85, 2.08, 2.92, 3.17,
    ])
      C(x, y, 12, 1.78, 0.068, metal);
    C(x, 3.6, 12, 0.54, 0.24, ink);
  }
  B(-6, 0.65, 12, 2, 1.2, 2, metal);
  B(-6, 1.55, 12, 1.35, 0.8, 1.5, yellow);
  // 水箱间连通管 + 水箱出水→水泵（走泵台）
  C(-11, 0.37, 12, 0.14, 1.4, blue, 0, pi / 2);
  C(-7.6, 0.3, 12, 0.14, 2.8, blue, 0, pi / 2);
  // 水泵→三棚前主管（泵台段、落差接头、草地段、主管）
  C(-6, 0.3, 10, 0.14, 4, blue, pi / 2);
  C(-6, 0.22, 8, 0.14, 0.3, blue);
  C(-6, 0.14, 4.875, 0.14, 6.25, blue, pi / 2);
  C(-0.25, 0.09, 1.75, 0.09, 37.5, blue, 0, pi / 2);
  part = "Station";
  const sx = -23,
    sz = 3;
  C(sx, 3, sz, 0.13, 6, white);
  B(sx, 1.15, sz, 1.2, 1.5, 0.8, metal);
  B(sx, 4, sz, 2.6, 0.14, 0.14, white);
  C(sx + 1, 4.3, sz, 0.42, 0.5, white);
  B(sx - 1, 4.3, sz, 1, 0.12, 0.9, ink, 0.32);
  for (let i = 0; i < 3; i++) {
    let a = (i * pi * 2) / 3;
    B(sx + Math.cos(a) * 0.5, 6, sz + Math.sin(a) * 0.5, 1, 0.1, 0.11, ink, 0, -a);
    S(sx + Math.cos(a), 6, sz + Math.sin(a), 0.3, 0.25, 0.3, yellow);
  }
  for (let i = 0; i < 4; i++) {
    C(-6.6 + i * 0.42, 0.8, 10, 0.12, 1.36, 0x273337);
    C(-6.6 + i * 0.42, 1.5, 10, 0.16, 0.12, 0xdc5126);
  }
  part = "Lab";
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 3; j++)
      for (let k = -3; k < 4; k++)
        B(
          10.6 + i * 1.75 + k * 0.22,
          3.932,
          9.9 + j * 2.1,
          0.009,
          0.01,
          1.98,
          0x9baebb,
        );
  for (let i = 0; i < 11; i++) B(10 + i, 1.78, 15.6, 0.065, 3.48, 0.1, metal);
  B(15, 1.75, 12, 11, 3.5, 7, white);
  B(15, 3.6, 12, 11.7, 0.39, 7.7, ink);
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 3; j++)
      B(10.6 + i * 1.75, 3.86, 9.9 + j * 2.1, 1.64, 0.12, 1.99, 0x203349);
  for (let i = 0; i < 4; i++)
    B(11 + i * 2.65, 1.95, 15.53, 2, 1.65, 0.08, 0x203941);
  B(9.46, 1.42, 12, 0.11, 2.85, 2.35, metal);
  B(9.05, 3, 12, 1.8, 0.14, 3, yellow);
  part = "Beds";
  for (let j = 0; j < 4; j++) {
    let x = -23.5 + j * 1.6;
    B(x, 0.13, 12, 1.2, 0.26, 9, soil);
    for (let i = 0; i < 10; i++)
      for (let k = 0; k < 10; k++)
        leaf(
          x + r() * 0.4,
          0.38 + r() * 0.3,
          8 + i * 0.88 + r() * 0.3,
          k,
          0.46,
          k % 2 ? 0x476b21 : 0x658431,
        );
  }
  part = "Landscape";
  B(0, -0.15, 0, 360, 0.22, 360, 0x78804a);
  for (let j = -4; j <= 4; j++)
    for (let k = -4; k <= 4; k++) {
      if (Math.abs(j) < 2 && Math.abs(k) < 2) continue;
      let X = j * 24,
        Z = k * 19;
      B(
        X,
        -0.025,
        Z,
        23,
        0.03,
        18,
        [0x8a914d, 0x636937, 0xa39b62, 0x75753e][Math.floor(r() * 4)],
      );
      for (let v = -11; v <= 11; v++)
        B(X + v, 0.04, Z, 0.46, 0.12, 17.7, 0x535c27);
    }
  for (let j = 0; j < 54; j++) {
    let a = j * 0.117;
    tree(42 * Math.cos(a), 37 * Math.sin(a));
  }
  for (let j = 0; j < 31; j++) {
    let a = j * 0.205;
    obj(
      new T.SphereGeometry(1, 28, 16).scale(47, 10 + r() * 12, 47),
      0x566854,
      141 * Math.cos(a),
      -6,
      141 * Math.sin(a),
    );
  }
  for (let i = -26; i < 27; i += 3)
    for (let j of [3.12, 6.9]) B(i, 0.08, j, 2.98, 0.14, 0.22, 0xb7bbaf);
  for (let i = -26; i < 27; i += 3) B(i, 0.06, 5, 1.4, 0.021, 0.062, 0xebe0c5);
  for (let [k, v] of Object.entries(parts)) {
    let [id, c] = k.split("|"),
      g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    let glass = id.endsWith("Roof"),
      m = new T.Mesh(
        g,
        new T.MeshStandardMaterial({
          color: +c,
          roughness: 0.89,
          transparent: glass,
          opacity: glass ? 0.31 : 1,
          depthWrite: !glass,
          side: T.DoubleSide,
        }),
      );
    if ([0xb9250e, 0xde4818, 0x9eaa36, 0xe0a82a, 0x5b2a6e, 0x2e6b2f, 0xd8324a, 0xcf3a20, 0xda4a28, 0xf0b52e, 0x6aa83a, 0xf0d23c].includes(+c)) {
      let pos = g.attributes.position,
        n = g.attributes.normal;
      for (let k = 0; k < pos.count; k += 240) {
        let center = new T.Vector3();
        for (let j = 0; j < 240; j++)
          center.add(new T.Vector3().fromBufferAttribute(pos, k + j));
        center.multiplyScalar(1 / 240);
        for (let j = 0; j < 240; j++) {
          let v = new T.Vector3()
            .fromBufferAttribute(pos, k + j)
            .sub(center)
            .normalize();
          n.setXYZ(k + j, v.x, v.y, v.z);
        }
      }
      m.material.roughness = 0.32;
    }
    m.name = id;
    m.castShadow = !glass;
    m.receiveShadow = true;
    root.add(m);
  }
  return root;
}
