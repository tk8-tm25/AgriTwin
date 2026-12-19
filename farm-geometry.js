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
  function plant(x, z, h) {
    C(x, h / 2 + 0.42, z, 0.02, h, 0x546f2a);
    C(x, 1.92, z, 0.008, 3.2, 0xdfe3c8);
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
            [0xb9250e, 0xde4818, 0x9eaa36][Math.floor(i / 6)],
          );
    }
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
  for (let i of [-25, 25])
    for (let j = -12; j <= 16; j += 4) if (Math.abs(j - 5) > 2) tree(i, j);
  for (let i = 0; i < 190; i++) {
    let x = r() * 48 - 24,
      z = r() * 34 - 17;
    if ((z > 7 && Math.abs(x - 3) > 3) || z < -13)
      S(x, 0.11, z, 0.15, 0.23, 0.14, r() < 0.3 ? white : 0x76a949);
  }
  function house(x, z, w, l, id) {
    part = id;
    B(x, 0.09, z, w + 0.6, 0.18, l + 0.6, 0xd6c99c);
    B(x, 0.184, z, 0.98, 0.012, l - 2, 0xbfb79e);
    B(x, 0.184, z + l / 2 - 0.5, w - 0.4, 0.012, 0.94, 0xbfb79e);
    for (let j = -w / 2 + 1; j < w / 2; j += 2) {
      B(x + j, 0.29, z, 1.0, 0.35, l - 2, soil);
      for (let a of [-0.53, 0.53]) B(x + j + a, 0.32, z, 0.12, 0.39, l - 2, wood);
      C(x + j, 0.54, z, 0.06, l - 1, ink, pi / 2);
      for (let k = -l / 2 + 1.6; k < l / 2 - 1; k += 1.17) {
        plant(x + j, z + k, 1.65 + r() * 0.76);
      }
    }
    for (let u = -w / 2; u <= w / 2; u += 1) {
      let hh = 5.4 - (Math.abs(u) * 3.6) / w;
      for (let side of [-1, 1])
        if (!(side > 0 && Math.abs(u) < DOOR / 2))
          B(x + u, hh / 2, z + (side * l) / 2, 0.052, hh, 0.07, white);
      B(x + u, hh, z, 0.052, 0.065, l, white);
    }
    for (let side of [-1, 1]) {
      for (let j of [0.34, 1.65, 2.98, 4.15]) {
        if (side > 0 && j < DOOR_H) {
          let seg = (w - DOOR) / 2;
          B(x - DOOR / 2 - seg / 2, j, z + l / 2, seg, 0.066, 0.075, white);
          B(x + DOOR / 2 + seg / 2, j, z + l / 2, seg, 0.066, 0.075, white);
        } else
          B(x, j, z + (side * l) / 2, j > 4 ? w * 0.69 : w, 0.066, 0.075, white);
      }
      for (let k = -l / 2; k <= l / 2; k += 1)
        B(x + (side * w) / 2, 1.84, z + k, 0.06, 3.6, 0.06, white);
      for (let y of [0.3, 1.96, 3.22])
        B(x + (side * w) / 2, y, z, 0.07, 0.065, l, white);
    }
    for (let k = -l / 2; k <= l / 2; k += 1.5) {
      for (let a of [-1, 1]) {
        B(x + (a * w) / 2, 1.8, z + k, 0.14, 3.6, 0.14, metal);
        B(
          x + (a * w) / 4,
          4.48,
          z + k,
          Math.hypot(w / 2, 1.8),
          0.075,
          0.09,
          white,
          -a * Math.atan2(1.8, w / 2),
        );
      }
    }
    for (let a of [-1, 1]) {
      B(x + (a * w) / 2, 3.6, z, 0.17, 0.17, l, white);
      B(x + (a * w) / 2, 1, z, 0.17, 0.17, l, white);
      B(x + a * 1.5, 1.8, z + l / 2, 0.2, 3.6, 0.2, metal);
    }
    for (let a of [-1, 1])
      B(x + (a * DOOR) / 2, DOOR_H / 2, z + l / 2, 0.1, DOOR_H, 0.14, metal);
    B(x, DOOR_H, z + l / 2, DOOR + 0.2, 0.1, 0.14, metal);
    B(x, 5.4, z, 0.16, 0.16, l, metal);
    B(x, 3.62, z + l / 2, w, 0.15, 0.15, white);
    B(x, 3.2, z + l / 2, 3, 0.68, 0.18, id == "A" ? 0xe46630 : metal);
    for (let a of [-1, 1]) {
      let q = x + a * (w / 2 - 1.3);
      B(q, 2.38, z + l / 2, 1.85, 1.85, 0.27, metal);
      C(q, 2.38, z + l / 2 + 0.16, 0.78, 0.12, ink, pi / 2);
      for (let i = 0; i < 3; i++)
        B(q, 2.38, z + l / 2 + 0.25, 1.35, 0.15, 0.1, white, (i * pi) / 3);
    }
    part = id + "Roof";
    let segW = (w - DOOR) / 2;
    B(x, 1.92, z - l / 2, w, 3.36, 0.04, 0x759da5);
    B(x - DOOR / 2 - segW / 2, 1.92, z + l / 2, segW, 3.36, 0.04, 0x759da5);
    B(x + DOOR / 2 + segW / 2, 1.92, z + l / 2, segW, 3.36, 0.04, 0x759da5);
    B(x, (DOOR_H + 3.6) / 2, z + l / 2, DOOR, 3.6 - DOOR_H, 0.04, 0x759da5);
    for (let a of [-1, 1]) {
      B(x + (a * w) / 2, 1.84, z, 0.04, 3.55, l, 0x759da5);
      B(
        x + (a * w) / 4,
        4.48,
        z,
        Math.hypot(w / 2, 1.8),
        0.05,
        l,
        0x759da5,
        -a * Math.atan2(1.8, w / 2),
      );
    }
  }
  house(-8, -5.5, 16, 15, "A");
  house(12, -5.5, 12, 15, "B");
  part = "Shade";
  for (let i = 0; i < 5; i++)
    B(-8, 3.48, -11.5 + i * 3, 15.8, 0.09, 2.83, 0x478d80);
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
  C(-6, 0.36, 7, 0.15, 10, blue, pi / 2);
  C(-9.5, 0.37, 12, 0.15, 7, blue, 0, pi / 2);
  part = "Station";
  C(-20, 3, 0, 0.13, 6, white);
  B(-20, 1.15, 0, 1.2, 1.5, 0.8, metal);
  B(-20, 4, 0, 2.6, 0.14, 0.14, white);
  C(-19, 4.3, 0, 0.42, 0.5, white);
  B(-21, 4.3, 0, 1, 0.12, 0.9, ink, 0.32);
  for (let i = 0; i < 3; i++) {
    let a = (i * pi * 2) / 3;
    B(-20 + Math.cos(a) * 0.5, 6, Math.sin(a) * 0.5, 1, 0.1, 0.11, ink, 0, -a);
    S(-20 + Math.cos(a), 6, Math.sin(a), 0.3, 0.25, 0.3, yellow);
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
    let x = -23 + j * 1.6;
    B(x, 0.13, -8, 1.2, 0.26, 9, soil);
    for (let i = 0; i < 10; i++)
      for (let k = 0; k < 10; k++)
        leaf(
          x + r() * 0.4,
          0.38 + r() * 0.3,
          -12 + i * 0.88 + r() * 0.3,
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
    if ([0xb9250e, 0xde4818, 0x9eaa36].includes(+c)) {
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
