/* Classic script. Load vendor/three.min.js first. */
(function () {
  'use strict';

  const IN = 0x6dffc3, OUT = 0xff8a65, GOLD = 0xffca68;
  const OCCUPANCY_COLOR = {empty: 0x36ed9b, full: 0xff4c62};
  const GROUND_GLOW_Y = .18, CAR_Y = .20;
  const DEFAULT_YAW = Math.PI * 0.23, DEFAULT_PITCH = Math.PI * 0.27;
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const wrap = (v) => ((v % 1) + 1) % 1;
  const mix = (a, b, t) => a + (b - a) * t;
  function wheelAction(e, trackpad) {
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const x = clamp(e.deltaX * unit, -240, 240), y = clamp(e.deltaY * unit, -240, 240);
    if (e.ctrlKey || e.metaKey || (!e.altKey && !e.shiftKey && (!trackpad || e.deltaMode !== 0))) {
      return {mode:'zoom', factor: Math.exp(-y * (e.ctrlKey ? .005 : .0019))};
    }
    if (e.altKey) return {mode:'orbit', x: x || y, y: x ? y : 0};
    return {mode:'pan', x: -(e.shiftKey && x === 0 ? y : x), y: e.shiftKey && x === 0 ? 0 : -y};
  }

  function zoomAnchor(before, after, x, y) {
    if (before === after) return [0,0];
    const change = before / after - 1;
    return [x * change, y * change];
  }
  function lightingPalette(light) {
    const t = clamp(light, 0, 1), dusk = 4 * t * (1 - t);
    return {
      tint: [mix(.42, 1.19, t) + .09 * dusk, mix(.56, 1.15, t), mix(.79, 1.10, t) - .025 * dusk],
      sky: [mix(.027, .096, t), mix(.048, .158, t), mix(.094, .155, t)],
      glow: Math.pow(1 - t, 1.5)
    };
  }
  const scaleColor = (c, s) =>
    (Math.min(255, ((c >> 16) & 255) * s) << 16) |
    (Math.min(255, ((c >> 8) & 255) * s) << 8) | Math.min(255, (c & 255) * s);

  function random(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function batch(THREE, tint) {
    const p = [], c = [];
    function quad(a, b, d, e, color) {
      const v = [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
      p.push(...a, ...b, ...d, ...a, ...d, ...e);
      c.push(...v, ...v, ...v, ...v, ...v, ...v);
    }
    function box(x, y, z, w, h, l, top, yaw = 0) {
      if (w <= 0 || h <= 0 || l <= 0) return;
      const co = Math.cos(yaw), si = Math.sin(yaw);
      const pt = (dx, dy, dz) => [x + co * dx + si * dz, y + dy, z - si * dx + co * dz];
      const a = pt(-w / 2, 0, -l / 2), b = pt(w / 2, 0, -l / 2);
      const d = pt(w / 2, 0, l / 2), e = pt(-w / 2, 0, l / 2);
      const A = pt(-w / 2, h, -l / 2), B = pt(w / 2, h, -l / 2);
      const D = pt(w / 2, h, l / 2), E = pt(-w / 2, h, l / 2);
      quad(A, E, D, B, top);
      quad(a, A, B, b, scaleColor(top, 0.79));
      quad(b, B, D, d, scaleColor(top, 0.55));
      quad(d, D, E, e, scaleColor(top, 0.68));
      quad(e, E, A, a, scaleColor(top, 0.87));
    }
    function polygon(points, y, color) {
      const rgb = [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
      for (let i = 1; i + 1 < points.length; i++) {
        for (const [x, z] of [points[0], points[i], points[i+1]]) {
          p.push(x, y, z);
          c.push(...rgb);
        }
      }
    }
    function mesh() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
      const material = new THREE.MeshBasicMaterial({ vertexColors: true });
      if (tint) material.onBeforeCompile = (shader) => {
        shader.uniforms.replayTint = tint;
        shader.fragmentShader = 'uniform vec3 replayTint;\n' + shader.fragmentShader.replace(
          '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= replayTint;');
      };
      return new THREE.Mesh(geometry, material);
    }
    return { box, polygon, quad, mesh };
  }

  function glowMesh(THREE, lights, color, groundBounds) {
    const vertices = [], uv = [];
    for (const [x, y, z, rx, rz] of lights) {
      for (const [s, t] of [[0,0], [0,1], [1,1], [0,0], [1,1], [1,0]]) {
        vertices.push(x + (s * 2 - 1) * rx, y, z + (t * 2 - 1) * rz);
        uv.push(s,t);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const material = new THREE.ShaderMaterial({
      uniforms: {glowColor: {value: new THREE.Color(color)}, power: {value: 0},
        ...(groundBounds ? {groundBounds} : {})},
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      vertexShader: `varying vec2 tile;
        ${groundBounds ? 'varying vec2 groundPoint;' : ''}
        void main() {
          tile = uv;
          ${groundBounds ? 'groundPoint = (modelMatrix * vec4(position, 1.)).xz;' : ''}
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `varying vec2 tile;
        ${groundBounds ? 'varying vec2 groundPoint; uniform vec4 groundBounds;' : ''}
        uniform vec3 glowColor;
        uniform float power;
        void main() {
          ${groundBounds ? 'if (any(lessThan(groundPoint, groundBounds.xy)) || any(greaterThan(groundPoint, groundBounds.zw))) discard;' : ''}
          vec2 pixel = (floor(tile * 16.) + .5) / 8. - 1.;
          float distanceToLamp = length(pixel);
          float light = 1. - smoothstep(.05, 1., distanceToLamp);
          gl_FragColor = vec4(glowColor, light * light * power);
        }`
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 1;
    mesh.visible = false;
    return mesh;
  }

  function worldCenter(campus, entries) {
    // Support both origin-centered and corner-origin diagrams. Choose the footprint
    // that contains the supplied extents with the most even margins per axis.
    const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
    function include(x, z, w = 0, d = 0) {
      min[0] = Math.min(min[0], x - w / 2); max[0] = Math.max(max[0], x + w / 2);
      min[1] = Math.min(min[1], z - d / 2); max[1] = Math.max(max[1], z + d / 2);
    }
    for (const road of campus.roads || []) for (const [x, z] of road) include(x, z);
    for (const [x, z, w, d] of [...(campus.buildings || []), ...(campus.water || [])]) include(x, z, w, d);
    for (const [, g] of entries) {
      include(g.x, g.z, g.w, g.d);
      for (const [x, z] of g.access || []) include(x, z);
    }
    return campus.size.map((size, i) => {
      if (!Number.isFinite(min[i])) return 0;
      const center = (min[i] + max[i]) / 2;
      if (min[i] < -size * 0.02 && max[i] <= size * 0.54) return 0;
      if (min[i] >= -size * 0.02 && max[i] > size * 0.54) return size / 2;
      return Math.abs(center) <= Math.abs(center - size / 2) ? 0 : size / 2;
    });
  }

  function createParkingScene({ canvas, labels, onGarage }) {
    const THREE = window.THREE;
    if (!THREE) throw new Error('Parking scene requires vendor/three.min.js.');
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: false });
    renderer.setClearColor(0x10191a, 1);
    canvas.style.imageRendering = 'pixelated';
    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera();
    const stage = new THREE.Group(), vehicles = new THREE.Group();
    scene.add(stage, vehicles);
    const environmentTint = {value: new THREE.Color(1, 1, 1)};
    const vehicleTint = {value: new THREE.Color(1, 1, 1)};
    const backdrop = new THREE.Color();
    const makeBatch = () => batch(THREE, environmentTint);
    let duskLights, streetPools, lighting = {light: 1, period: 'Day', glow: 0};
    const target = new THREE.Vector3(), v = new THREE.Vector3();
    const r = new THREE.Vector3(), up = new THREE.Vector3();
    const keys = new Map(), pointers = new Map(), cars = [];
    let width = 0, height = 0, unit = 1, w = 100, d = 100, cx = 0, cz = 0, extent = 100;
    let top = 0, focused = null, yaw = DEFAULT_YAW, pitch = DEFAULT_PITCH, zoom = 1, viewHeight = 1;
    let phase = 0, samples = null, frame = 0, campusReady = false;
    let routes = {};
    let journeys;
    const campusLayouts = new WeakMap();

    function groundGlow(name, lights, color) {
      const bounds = new THREE.Vector4(cx - w/2, cz - d/2, cx + w/2, cz + d/2);
      const mesh = glowMesh(THREE, lights, color, {value: bounds});
      mesh.name = name;
      return mesh;
    }

    function setSpill(mesh, power) {
      mesh.visible = power > 0;
      mesh.material.uniforms.power.value = power;
    }

    let stadium = null, arena = null, mall = null, greek = null, highway = null, board = null, incidentFocus = null, flag = null;
    let surfaceLots = null, lotIndex = -1;
    let eola = null;
    let greekWins = [], followFan = null, walkFocus = null;
    const trackpad = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
    const focusBounds = () => focused === 'stadium' ? stadium?.bounds : focused === 'scoreboard' ? stadium?.boardBounds :
      focused === 'arena' ? arena?.bounds : focused === 'mall' ? mall :
      focused === 'greek' ? greek?.bounds : focused === 'highway' ? highway?.bounds :
      focused === 'greek-walk' ? walkFocus :
      focused === 'highway-incident' ? incidentFocus : focused === 'surface-lot' ? surfaceLots?.model.lots[lotIndex]?.bounds :
      focused === 'eola' ? eola?.bounds : keys.get(focused)?.g;

    function clear(group) {
      for (let i = group.children.length - 1; i >= 0; i--) {
        const child = group.children[i];
        child.traverse((node) => {
          if (node.geometry) node.geometry.dispose();
          if (node.material) {
            node.material.map?.dispose();
            node.material.dispose();
          }
        });
        group.remove(child);
      }
    }

    function buildBase(campus, entries, pockets) {
      const art = makeBatch(), { box } = art;
      const streetArt = makeBatch();
      const lampsAtNight = batch(THREE);
      const rng = random(0x920d43);
      const u = unit, thick = u * 3.4, rim = u * 0.6;
      const {x:bx,z:bz,w:bw,d:bd} = board ?? {x:cx,z:cz,w,d};
      const eastBoard = campus.eola ? ParkingEolaScene.eastBoard : null;
      box(bx, -thick * 1.3, bz, bw + rim * 4, thick * 0.35, bd + rim * 4, 0x142b2b);
      box(bx, -thick, bz, bw + rim * 2, thick * 0.80, bd + rim * 2, 0x245549);
      box(bx, -thick * 0.2, bz, bw, thick * 0.2, bd, 0x214739);
      if (eastBoard) {
        const {x,z,w,d} = eastBoard;
        box(x, -thick * 1.3, z, w + rim * 4, thick * .35, d + rim * 4, 0x142b2b);
        box(x, -thick, z, w + rim * 2, thick * .80, d + rim * 2, 0x245549);
        box(x, -thick * .2, z, w, thick * .2, d, 0x2a463c);
        box(x+w/2,-thick*.52,z,u*.12,u*.10,d,0x478074);
        for(const side of [-1,1]) box(x,-thick*.52,z+side*d/2,w,u*.10,u*.12,0x478074);
      }
      for (const x of [bx - bw / 2, bx + bw / 2]) box(x, -thick * 0.52, bz, u * 0.12, u * 0.10, bd, 0x478074);
      for (const z of [bz - bd / 2, bz + bd / 2]) box(bx, -thick * 0.52, z, bw, u * 0.1, u * 0.12, 0x478074);
      for (let i = -13; i <= 13; i++) {
        for (let j = -13; j <= 13; j++) {
          const x = cx + i * extent * 0.085, z = cz + j * extent * 0.085;
          if (Math.abs(x - bx) <= bw / 2 && Math.abs(z - bz) <= bd / 2) continue;
          if (eastBoard && Math.abs(x-eastBoard.x)<=eastBoard.w/2 && Math.abs(z-eastBoard.z)<=eastBoard.d/2) continue;
          const col = (i % 4 || j % 4) ? 0x223536 : 0x365153;
          box(x, -thick * 1.37, z, u * 0.2, u * 0.012, u * 0.2, col);
          if (i % 4 === 0 && j % 4 === 0) {
            box(x, -thick * 1.37, z, u * 0.75, u * 0.013, u * 0.105, col);
            box(x, -thick * 1.37, z, u * 0.105, u * 0.014, u * 0.75, col);
          }
        }
      }
      const clipped = (x, z, r = 0) => Math.abs(x - cx) > w / 2 - r || Math.abs(z - cz) > d / 2 - r;
      const detail = campus.detail;
      const detailArt = detail ? makeBatch() : null;
      const lots = surfaceLots?.model.lots ?? [];
      const activeLots = new Set(lots.map(lot=>lot.polygon));
      const landscape = detailArt ? ParkingLandscape.draw(THREE, detailArt, detail, campus.size, [cx,cz], activeLots) : null;
      if (detailArt) {
        for(const lot of lots) ParkingSurfaceLots.draw(detailArt,lot,campus.size,[cx,cz]);
        const mesh = detailArt.mesh();
        mesh.name = 'Mapped landscape · Memory Mall and Main Campus';
        flag = landscape.flag;
        stage.add(mesh, flag.mesh);
      }
      const s = campus.stadium;
      const houses = ParkingGreek.housesFor(campus);
      const customBuildings = new Set(houses.map(house => house.building));
      if (houses.length) {
        const district = ParkingGreek.build(THREE, batch, makeBatch, groundGlow, houses, s?.tailgates[0]);
        greek = {district, bounds:{x:-448,z:-469,w:228,d:138,h:19}, party:null};
        stage.add(district.group);
      }
      const buildings = campus.buildings || [];
      const occupied = [...buildings, ...(detail ? [] : campus.water || []), ...entries.map(([, g]) => [g.x, g.z, g.w, g.d])];
      if (s) occupied.push(...s.tailgates.map(([x, z]) => [x, z, 31, 26]));
      const plans=Object.entries(campus.landmarks);
      const stadiumOutline=detail?.footprints?.stadium;
      if (stadiumOutline) ParkingLandscape.fill(THREE, art, stadiumOutline, .075, 0x65726a);
      const plansAndStadium=[...plans.map(([,p])=>p.polygon), ...(stadiumOutline?[stadiumOutline]:[])];
      const reservedPlans=plansAndStadium.map(polygon=>({polygon,
        minX:Math.min(...polygon.map(p=>p[0])), maxX:Math.max(...polygon.map(p=>p[0])),
        minZ:Math.min(...polygon.map(p=>p[1])), maxZ:Math.max(...polygon.map(p=>p[1]))}));
      if (campus.waterTower) {
        const {x, z, diameter} = campus.waterTower;
        occupied.push([x, z, diameter, diameter]);
      }
      const segments = [];
      function stroke(a, b, y, width, color, extend = 0, portal) {
        let area = ParkingMapLayout.roadArea(a, b, width, extend, campus.size, [cx, cz]);
        if (portal) area = ParkingMapLayout.clipEdge(area, portal.axis, portal.edge, -portal.sign);
        streetArt.polygon(area, y, color);
      }
      function road(path, {width, paint, lanes}, portal) {
        const secondary = paint === 'access';
        const {shoulder, pavement} = ParkingMapLayout.roadBands({width, paint});
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len < 1e-6) continue;
          segments.push({ a, b, len, width, secondary });
          const cap = i === path.length - 1 ? portal : null;
          stroke(a, b, .06, shoulder.width, 0x53645b, shoulder.extend, cap);
          stroke(a, b, secondary ? .14 : .12, pavement.width, secondary ? 0x3d4b45 : 0x35484b, pavement.extend, cap);
          const point = (t, side) => [mix(a[0], b[0], t) + (b[1] - a[1]) / len * side,
            mix(a[1], b[1], t) - (b[0] - a[0]) / len * side];
          const line = (side, color, dashed, thickness = .22) => {
            if (!dashed) {
              stroke(point(0, side), point(1, side), .17, thickness, color);
              return;
            }
            const count = Math.max(1, Math.floor(len / 13));
            for (let j = 0; j < count; j++) {
              const t = (j + .5) / count, half = Math.min(.23 / count, 3 / len);
              stroke(point(t - half, side), point(t + half, side), .17, thickness, color);
            }
          };
          if (secondary) continue;
          for (const side of [-1, 1]) line(side * (width / 2 - .35), 0x77817a, false, .18);
          for (let k = 1; k < lanes; k++) {
            const offset = width * (k / lanes - .5);
            if (paint === 'two-way' && k === lanes / 2) {
              line(-.25, 0xcdad65, false);
              line(.25, 0xcdad65, false);
            } else line(offset, 0xb2b7a4, true);
          }
        }
      }
      for (const [i, path] of ParkingTraffic.streetPaths(campus).entries()) road(path,
        ParkingTraffic.roadStyle(campus, i));
      for (const [, g] of entries) if (g.access) road(g.access, ParkingTraffic.DRIVEWAY, ParkingTraffic.garagePortal(g));
      for (const pocket of pockets) {
        road(pocket.points, {width: pocket.width, lanes: 1, paint: 'access'});
        const a = pocket.points.at(-2), b = pocket.points.at(-1);
        if (!a || !b) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (!len) continue;
        const x = b[0] - dx / len * 3, z = b[1] - dz / len * 3;
        const side = pocket.width * .34;
        stroke([x - dz / len * side, z + dx / len * side], [x + dz / len * side, z - dx / len * side],
          .17, .3, 0xc8caba);
      }
      function blocked(x, z, margin) {
        if (clipped(x, z, margin) || landscape?.reserved(x,z,margin) || ParkingGreek.reserve(houses,x,z,margin) || greek?.district.walk.reserve(x,z,margin) ||
          ParkingSurfaceLots.reserve(lots,x,z,margin) || reservedPlans.some(p=>
          x+margin>p.minX && x-margin<p.maxX && z+margin>p.minZ && z-margin<p.maxZ &&
          ParkingMapLayout.polygonOverlapArea(p.polygon,[[x-margin,z-margin],[x+margin,z-margin],[x+margin,z+margin],[x-margin,z+margin]])>.01) || occupied.some(([ox, oz, ow, od]) =>
          Math.abs(x - ox) < ow / 2 + margin && Math.abs(z - oz) < od / 2 + margin)) return true;
        return segments.some(({ a, b, len, width }) => {
          const t = clamp(((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / (len * len), 0, 1);
          return Math.hypot(x - mix(a[0], b[0], t), z - mix(a[1], b[1], t)) < width / 2 + margin;
        });
      }
      for (const [x, z, bw, bd] of detail ? [] : campus.water || []) {
        box(x, 0.01, z, bw + u * 0.65, u * 0.1, bd + u * 0.65, 0x35675e);
        box(x, u * 0.12, z, bw, u * 0.04, bd, 0x205358);
        for (let i = 0; i < 24; i++) {
          const rx = x + (rng() - 0.5) * bw * 0.85, rz = z + (rng() - 0.5) * bd * 0.88;
          box(rx, u * 0.17, rz, bw * (0.035 + rng() * 0.12), u * 0.026, u * 0.12, i % 4 ? 0x397073 : 0x569093);
        }
      }
      for (const [id,plan] of plans) {
        if (id !== 'arena' || !arena) stage.add(ParkingLandscape.buildLandmark(THREE,makeBatch(),lampsAtNight,id,plan));
      }
      for (const [i, building] of buildings.entries()) {
        if (customBuildings.has(building)) continue;
        const [x, z, envelopeW, envelopeD, bh] = building;
        const bw = envelopeW * .93, bd = envelopeD * .93;
        const colors = [0x465e53, 0x536b60, 0x3f5a57, 0x537068, 0x475d5b];
        const color = colors[i % colors.length];
        box(x, u * 0.015, z, envelopeW, u * 0.074, envelopeD, 0x183830);
        box(x, u * 0.1, z, bw * 1.04, u * 0.21, bd * 1.05, 0x40534c);
        box(x, u * 0.3, z, bw, bh, bd, color);
        box(x, bh + u * 0.3, z, bw * 1.035, u * 0.37, bd * 1.035, scaleColor(color, 1.23));
        box(x, bh + u * 0.68, z, bw * 0.87, u * 0.075, bd * 0.85, scaleColor(color, 0.88));
        box(x - bw * 0.18, bh + u * 0.75, z + bd * 0.16, bw * 0.29, u * 0.63, bd * 0.26, scaleColor(color, 1.1));

        const floors = clamp(Math.floor(bh / (u * 1.35)), 1, 4);
        for (let level = 0; level < floors; level++) {
          const y = u * 0.42 + bh * (level + 0.55) / (floors + 0.35);
          for (let j = 1; j < 7; j++) {
            const lit = rng() > 0.78, wt = lit ? 0x9e9470 : 0x284344;
            const dx = bw * (j / 7 - 0.5), dz = bd * (j / 7 - 0.5);
            box(x + dx, y, z + bd / 2, bw * 0.085, bh / floors * 0.20, u * 0.042, wt);
            box(x - dx, y, z - bd / 2, bw * 0.085, bh / floors * 0.20, u * 0.042, wt);
            box(x + bw / 2, y, z + dz, u * 0.042, bh / floors * 0.20, bd * 0.085, wt);
            box(x - bw / 2, y, z - dz, u * 0.042, bh / floors * 0.20, bd * 0.085, wt);
            if (lit) {
              lampsAtNight.box(x + dx, y, z + bd / 2 + u * .028, bw * .085, bh / floors * .20, u * .042, 0xf0b668);
              lampsAtNight.box(x - bw / 2 - u * .028, y, z - dz, u * .042, bh / floors * .20, bd * .085, 0xe2ab6c);
            }
          }
        }
      }
      // Ground grain, groves and light fixtures are seeded scenery, not map features.
      for (let i = 0; i < 1050; i++) {
        const x = cx + (rng() - 0.5) * w, z = cz + (rng() - 0.5) * d;
        if (!blocked(x, z, u * 0.4)) box(x, u * 0.016, z, u * (0.17 + rng() * 0.76), u * 0.015,
          u * (0.11 + rng() * 0.42), [0x285040, 0x234539, 0x305945, 0x234b3c][i % 4]);
      }
      const trees = [];
      const groves = [...(landscape?.woods ?? []), ...Array.from({ length: 18 }, () => [cx + (rng() - 0.5) * w, cz + (rng() - 0.5) * d])];
      for (let i = 0; i < (detail ? 1150 : 950) && trees.length < (detail ? 255 : 185); i++) {
        const [gx, gz] = groves[i % groves.length];
        const x = i % 4 ? gx + (rng() - 0.5) * w * 0.22 : cx + (rng() - 0.5) * w;
        const z = i % 4 ? gz + (rng() - 0.5) * d * 0.22 : cz + (rng() - 0.5) * d;
        const s = u * ((detail ? .48 : .70) + rng() * .67);
        if (blocked(x, z, s * (detail ? 1.32 : 1.49)) || trees.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < u * (detail ? 2.05 : 2.7))) continue;
        trees.push([x, z]);
        const shades = [0x3b7554, 0x427e55, 0x4b8961, 0x316c53, 0x51865d, 0x3f785b];
        const color = shades[Math.floor(rng() * shades.length)];
        box(x + s * 0.45, u * 0.017, z + s * 0.50, s * 2, u * 0.016, s * 1.65, 0x1b382d, 0.23);
        box(x, 0, z, s * 0.27, s * 1.5, s * 0.29, 0x5d6548);
        box(x, s * 0.92, z, s * 1.78, s * 1.05, s * 1.53, scaleColor(color, 0.82));
        box(x - s * 0.18, s * 1.33, z - s * 0.08, s * 1.44, s * 1.14, s * 1.28, color);
        box(x - s * 0.27, s * 2.13, z - s * 0.17, s * 0.77, s * 0.63, s * 0.83, scaleColor(color, 1.23));
        if (i % 3 === 0) box(x + s * 0.67, s * 1.38, z + s * 0.12, s * 0.67, s * 0.69, s * 0.87, scaleColor(color, 0.91));
      }
      const lamps = [], pools = [];
      for (const { a, b, len, width, secondary } of segments) {
        if (secondary || len < u * .9) continue;
        const n = Math.ceil(len / (u * 5));
        for (let j = 0; j < n; j++) {
          const p = (j + .5) / n, rx = mix(a[0], b[0], p), rz = mix(a[1], b[1], p);
          if (clipped(rx, rz, u * 2.75) || lamps.some(([lx, lz]) => Math.hypot(rx - lx, rz - lz) < u * 3.2)) continue;
          const offset = width / 2 + u * .52, nx = (b[1] - a[1]) / len, nz = -(b[0] - a[0]) / len;
          const prefer = lamps.length % 2 ? 1 : -1;
          const site = [prefer, -prefer].map(sign => [rx + nx * offset * sign, rz + nz * offset * sign]).find(([x,z]) =>
            !blocked(x, z, u * .22) && !trees.some(([tx,tz]) => Math.hypot(x-tx,z-tz) < u * 1.35));
          if (!site) continue;
          const [x,z] = site;
          lamps.push([x, z]);
          const lx = mix(x, rx, .36), lz = mix(z, rz, .36);
          const yaw = Math.atan2(lx-x, lz-z), armLength = Math.hypot(lx-x,lz-z);
          box(x, 0, z, u * .27, u * .10, u * .27, 0x58685a);
          box(x, 0, z, u * .095, u * 1.41, u * .095, 0x91947b);
          box(mix(x,lx,.5), u * 1.39, mix(z,lz,.5), u * .105, u * .075, armLength, 0x91947b, yaw);
          box(lx, u * 1.36, lz, u * .27, u * .14, u * .37, 0x8d8d6f, yaw);
          lampsAtNight.box(lx, u * 1.347, lz, u * .30, u * .12, u * .39, 0xffdfa0, yaw);
          pools.push([mix(lx,rx,.48), GROUND_GLOW_Y, mix(lz,rz,.48), u * 1.85, u * 1.85]);
        }
      }
      stage.add(art.mesh());
      const streets = streetArt.mesh();
      streets.name = 'Road surface clipped to map boundary';
      stage.add(streets);
      duskLights = lampsAtNight.mesh();
      duskLights.name = 'Dusk street lights and windows';
      duskLights.material.transparent = true;
      duskLights.material.depthWrite = false;
      duskLights.renderOrder = 2;
      streetPools = groundGlow('Streetlight pools on pavement', pools, 0xffbc64);
      stage.add(duskLights, streetPools);
    }

    function buildGarageLights(id, g) {
      const u = unit, levels = ParkingDecks.levelsFor(g.h, u), step = g.h / levels;
      const lamps = batch(THREE), windowSpill = [];
      for (let floor = 0; floor < levels; floor++) for (const sign of [-1, 1]) for (const fraction of [-.3, 0, .3]) {
        const y = u * .25 + (floor + .79) * step;
        lamps.box(g.x + fraction * g.w, y, g.z + sign * g.d * .487, u * .41, u * .10, u * .084, 0xffd88c);
        lamps.box(g.x + sign * g.w * .485, y, g.z + fraction * g.d, u * .084, u * .10, u * .41, 0xffd88c);
      }
      for (const sign of [-1, 1]) for (const fraction of [-.3, 0, .3]) {
        windowSpill.push([g.x + fraction * g.w, GROUND_GLOW_Y, g.z + sign * (g.d / 2 + 2), g.w * .21, 9]);
        windowSpill.push([g.x + sign * (g.w / 2 + 2), GROUND_GLOW_Y, g.z + fraction * g.d, 9, g.d * .21]);
      }
      const windows = lamps.mesh(), spill = groundGlow(`Garage window spill · ${id}`, windowSpill, 0xffd88c);
      windows.name = `Garage window lights · ${id}`;
      windows.material.transparent = true;
      windows.material.depthWrite = false;
      windows.renderOrder = 2;
      windows.visible = spill.visible = false;
      stage.add(windows, spill);
      return {windows, spill};
    }

    function buildGarage(g, selected) {
      const art = makeBatch(), { box } = art;
      const { x, z, w: gw, d: gd, h } = g;
      const u = unit, y = u * 0.25;
      const levels = ParkingDecks.levelsFor(h, u), step = h / levels;
      const trim = selected ? GOLD : 0xc69451, fascia = selected ? 0xce9250 : 0x9d7347;
      box(x, 0.1, z, gw, u * 0.17, gd, 0x59604d);
      // Recessed masonry and actual gaps between stacked decks read from every angle.
      box(x, y, z, gw * 0.79, h * 0.93, gd * 0.75, 0x38423b);
      const pillar = Math.max(u * 0.25, Math.min(gw, gd) * 0.044);
      for (let i = 0; i <= levels; i++) {
        const yy = y + i * step;
        box(x, yy, z, gw, step * 0.22, gd, fascia);
        box(x, yy + step * 0.22, z, gw, step * 0.11, gd, trim);
        if (i === levels) break;
        for (const sign of [-1, 1]) {
          for (let j = 0; j < 6; j++) {
            const px = x + gw * (j / 5 - 0.5) * 0.92;
            const pz = z + gd * (j / 5 - 0.5) * 0.92;
            box(px, yy, z + sign * gd * 0.45, pillar, step, pillar, 0xab8051);
            if (j > 0 && j < 5) box(x + sign * gw * 0.46, yy, pz, pillar, step, pillar, 0xa47a4c);
            if ((i + j) % 3 === 0 && j !== 5) {
              box(px + gw * 0.08, yy + step * 0.71, z + sign * gd * 0.377, pillar * 1.8, step * 0.09, pillar * 0.21, 0x7a694c);
              box(x + sign * gw * 0.398, yy + step * 0.71, pz + gd * 0.08, pillar * 0.21, step * 0.09, pillar * 1.8, 0x7a694c);
            }
          }
        }
      }
      const roof = y + h + step * 0.34;
      box(x, roof, z, gw * 0.94, u * 0.12, gd * 0.93, selected ? 0x8c7453 : 0x706451);
      for (const sign of [-1, 1]) {
        box(x, roof, z + sign * gd * 0.475, gw * 0.97, u * 0.27, pillar * 0.57, trim);
        box(x + sign * gw * 0.475, roof, z, pillar * 0.57, u * 0.27, gd * 0.97, trim);
        for (let j = 0; j <= 8; j++) {
          box(x + gw * 0.09 * (j - 4), roof + u * 0.13, z + sign * gd * 0.332,
            u * 0.16, u * 0.025, gd * 0.185, 0xd5bc88);
        }
        box(x, roof + u * 0.13, z + sign * gd * 0.25, gw * 0.72, u * 0.025, u * 0.16, 0xc5a97d);
      }
      for (let j = -2; j <= 2; j++) box(x + j * gw * 0.123, roof + u * 0.132, z, gw * 0.055, u * 0.025, u * 0.15, 0xc4a876);
      box(x - gw * 0.342, roof, z + gd * 0.32, gw * 0.19, u * 0.71, gd * 0.20, 0xaa8655);
      box(x - gw * 0.342, roof + u * 0.71, z + gd * 0.32, gw * 0.205, u * 0.14, gd * 0.22, trim);
      if (selected) {
        for (const a of [-1, 1]) for (const b of [-1, 1]) {
          const edgeX = gw * .46, edgeZ = gd * .46, edgeY = roof + u * .29;
          const leg = Math.min(u * 1.3, gw * .24, gd * .24);
          box(x + a * (edgeX - leg / 2), edgeY, z + b * edgeZ, leg, u * .045, u * .12, GOLD);
          box(x + a * edgeX, edgeY, z + b * (edgeZ - leg / 2), u * .12, u * .045, leg, GOLD);
        }
      }
      return art.mesh();
    }

    function buildGarageGlow(id, {x,z,w,d,h}) {
      const u = unit, levels = ParkingDecks.levelsFor(h, u), step = h / levels;
      const bars = batch(THREE), halos = [], spill = [];
      const roof = u * .25 + h + step * .34;
      for (const sign of [-1,1]) {
        bars.box(x, roof + u * .273, z + sign * d * .475, w * .92, u * .08, u * .13, 0xffffff);
        bars.box(x + sign * w * .475, roof + u * .273, z, u * .13, u * .08, d * .92, 0xffffff);
        for (let i = 0; i < levels; i++) {
          const y = u * .25 + (i + .29) * step;
          bars.box(x, y, z + sign * d * .50, w * .93, u * .061, u * .061, 0xffffff);
          bars.box(x + sign * w * .50, y, z, u * .061, u * .061, d * .93, 0xffffff);
        }
        spill.push([x, GROUND_GLOW_Y, z + sign * (d / 2 + 3), w * .64, 15]);
        spill.push([x + sign * (w / 2 + 3), GROUND_GLOW_Y, z, 15, d * .64]);
        halos.push([x, roof + u * .39, z + sign * d * .46, w * .55, u * .77]);
        halos.push([x + sign * w * .46, roof + u * .39, z, u * .77, d * .55]);
      }
      const rails = bars.mesh(), haze = glowMesh(THREE, halos, 0xffffff);
      const ground = groundGlow(`Garage status spill · ${id}`, spill, 0xffffff);
      rails.material.transparent = true;
      rails.material.depthWrite = false;
      rails.renderOrder = 3;
      const group = new THREE.Group();
      group.name = `Garage occupancy glow · ${id}`;
      group.add(rails, haze, ground);
      group.visible = false;
      return {group, rails, haze, ground, state: null};
    }

    function updateGarageGlows(clock, firstSeen) {
      for (const {id, glow, lights, button} of keys.values()) {
        const started = ParkingReplay.hasStarted(firstSeen, id, clock);
        const unrecorded = String(!started && Number.isFinite(clock));
        if (button.dataset.unrecorded !== unrecorded) button.dataset.unrecorded = unrecorded;
        lights.windows.visible = started && lighting.glow > .025;
        lights.windows.material.opacity = started ? lighting.glow : 0;
        setSpill(lights.spill, started ? lighting.glow * .15 : 0);
        const state = started ? ParkingDecks.occupancyStatus(samples?.[id]) : null;
        if (state !== glow.state) {
          glow.state = state;
          button.dataset.occupancy = state ?? '';
          glow.group.visible = Boolean(state);
          if (state) {
            glow.rails.material.color.setHex(OCCUPANCY_COLOR[state]);
            glow.haze.material.uniforms.glowColor.value.setHex(OCCUPANCY_COLOR[state]);
            glow.ground.material.uniforms.glowColor.value.setHex(OCCUPANCY_COLOR[state]);
          }
        }
        setSpill(glow.ground, state ? .22 * lighting.glow : 0);
        if (!state) continue;
        glow.rails.material.opacity = mix(.72, 1, lighting.glow);
        glow.haze.visible = true;
        glow.haze.material.uniforms.power.value = mix(.10, .43, lighting.glow);

      }
    }

    function buildParkedCars(id, garage) {
      const {slots} = ParkingDecks.plan(id, garage, unit);
      const art = makeBatch(), {box} = art;
      for (const {x, z, y, width: w, length: d, height: h, color, yaw} of slots) {
        box(x, y, z, w * .89, h * .35, d * .85, 0x27322f, yaw);
        box(x, y + h * .25, z, w, h * .42, d, color, yaw);
        box(x, y + h * .67, z, w * .78, h * .30, d * .59, 0x324948, yaw);
        box(x, y + h * .97, z, w * .67, h * .11, d * .37, color, yaw);
      }
      const mesh = art.mesh();
      mesh.name = `Parked cars · ${id}`;
      const stride = mesh.geometry.attributes.position.count / slots.length;
      mesh.geometry.setDrawRange(0, 0);
      mesh.visible = false;
      return {mesh, slots, stride, count: 0};
    }

    function updateParkedCars() {
      for (const {id, parked} of keys.values()) {
        const count = ParkingDecks.occupiedSlots(parked.slots.length, samples?.[id]);
        if (count === parked.count) continue;
        parked.count = count;
        parked.mesh.visible = count > 0;
        parked.mesh.geometry.setDrawRange(0, count * parked.stride);
      }
    }

    function buildWaterTower({x, z, height, diameter, foundation}) {
      const art = makeBatch(), {box, quad} = art;
      const radius = diameter / 2;
      const profile = [[.01,.20], [.04,.20], [.06,.16], [.61,.16], [.66,.21], [.72,.50],
        [.79,.85], [.84,.98], [.89,1], [.94,.92], [.98,.60], [1,.09]];
      const sides = 16, step = TAU / sides;
      const point = (angle, y, r) => [x + Math.sin(angle) * r, height * y, z + Math.cos(angle) * r];
      box(x, .01, z, foundation, .72, foundation, 0x566457);
      for (let band = 1; band < profile.length; band++) {
        const [y0, r0] = profile[band - 1], [y1, r1] = profile[band];
        for (let i = 0; i < sides; i++) {
          const a = i * step, b = a + step;
          const light = .83 + .17 * Math.cos((a + b) / 2 - .72);
          const color = scaleColor(band <= 3 ? 0xd8e0d7 : 0xf2f0de, light);
          quad(point(a, y0, r0 * radius), point(b, y0, r0 * radius),
            point(b, y1, r1 * radius), point(a, y1, r1 * radius), color);
        }
      }
      box(x, height * .997, z, diameter * .11, 1.4, diameter * .11, 0xcbd4c8);
      // Lettering follows the tank's curve; small block glyphs match the diorama's pixel scale.
      const glyphs = ['101/101/101/101/111', '111/100/100/100/111', '111/100/110/100/100'];
      const paint = (angle, y) => {
        const i = profile.findIndex(([h]) => y <= h);
        const [a, ra] = profile[i - 1], [b, rb] = profile[i];
        return point(angle, y, radius * mix(ra, rb, (y - a) / (b - a)) + .18);
      };
      for (const face of [.72, .72 + Math.PI]) for (const [letter, glyph] of glyphs.entries()) {
        for (const [row, bits] of glyph.split('/').entries()) for (const [col, bit] of [...bits].entries()) {
          if (bit !== '1') continue;
          const a = face + (letter * 4 + col - 5.5) * .141, b = a + .14;
          const top = .926 - row * .017, bottom = top - .0169;
          quad(paint(a, bottom), paint(b, bottom), paint(b, top), paint(a, top), 0x1d292a);
        }
      }
      const mesh = art.mesh();
      mesh.name = 'Water Tower';
      return mesh;
    }

    function makeCar(inbound, color = inbound ? IN : OUT, spill = true) {
      const art = batch(THREE, vehicleTint), { box } = art;
      const {width: w, length: d, height: h} = ParkingTraffic.CAR;
      box(0, 0, 0, w * .96, .10, d * .94, 0x182928);
      box(0, .04, 0, w, h * .48, d * .95, color);
      box(0, h * .52, -d * .08, w * .75, h * .39, d * .53, scaleColor(color, .55));
      box(0, h * .91, -d * .11, w * .64, h * .09, d * .29, color);
      for (const sign of [-1, 1]) {
        box(sign * w * .32, h * .25, d * .475, .42, .26, d * .05, 0xfff1c4);
        box(sign * w * .32, h * .22, -d * .475, .38, .22, d * .05, 0xe85853);
      }
      const mesh = art.mesh();
      const lamps = batch(THREE), brake = batch(THREE);
      for (const sign of [-1, 1]) {
        lamps.box(sign * w * .32, h * .25, d * .497, .42, .26, .04, 0xffedba);
        brake.box(sign * w * .32, h * .22, -d * .497, .43, .25, .04, 0xff6243);
      }
      const headlights = lamps.mesh(), brakeLights = brake.mesh();
      headlights.material.transparent = true;
      headlights.material.depthWrite = false;
      headlights.renderOrder = 1;
      mesh.material.transparent = true;
      brakeLights.material.transparent = true;
      mesh.add(headlights, brakeLights);
      if (!spill) return mesh;
      const headSpill = groundGlow('Headlight spill on pavement',
        [-1, 1].map(sign => [sign * w * .39, GROUND_GLOW_Y - CAR_Y, d * 1.38, 2.15, d * 1.02]), 0xffdf9b);
      const tailSpill = groundGlow('Taillight spill on pavement',
        [[0, GROUND_GLOW_Y - CAR_Y, -d * .76, 2.1, 2.7]], 0xff5843);
      mesh.add(headSpill, tailSpill);
      return mesh;
    }

    function poseCar(mesh, position, y, spill = false) {
      const {x,z,dx,dz,opacity,waiting} = position;
      mesh.visible = opacity > 0;
      mesh.position.set(x, y, z);
      mesh.rotation.set(-(position.pitch ?? 0), Math.atan2(dx, dz), 0, 'YXZ');
      mesh.material.opacity = opacity;
      mesh.children[0].visible = position.phase !== 'parked' && lighting.glow > .025;
      mesh.children[0].material.opacity = lighting.glow * opacity;
      mesh.children[1].visible = Boolean(waiting || position.braking);
      mesh.children[1].material.opacity = opacity;
      if (!spill) return;
      const night = position.phase === 'parked' ? 0 : lighting.glow * opacity;
      setSpill(mesh.children[2], .32 * night);
      setSpill(mesh.children[3], (waiting ? .22 : .10) * night);
    }

    function traffic(clock) {
      let used = 0;
      for (const position of Number.isFinite(clock) ? journeys?.at(clock) ?? [] : []) {
        let car = cars[used++];
        if (!car) {
          car = { in: makeCar(true), out: makeCar(false) };
          cars.push(car);
          vehicles.add(car.in, car.out);
        }
        const inbound = position.direction === 'in';
        const mesh = inbound ? car.in : car.out;
        (inbound ? car.out : car.in).visible = false;
        poseCar(mesh, position, CAR_Y, true);
        car.state = position;
      }
      for (let i = used; i < cars.length; i++) {
        cars[i].in.visible = cars[i].out.visible = false;
        cars[i].state = null;
      }
    }

    function labelFor(id, g) {
      const button = document.createElement('button');
      const code = document.createElement('span');
      const name = document.createElement('span');
      button.type = 'button';
      button.className = 'parking-scene-label';
      code.className = 'parking-scene-code';
      name.className = 'parking-scene-name';
      code.textContent = id;
      const fullName = g.name || `Garage ${id}`;
      const generic = fullName === id || fullName === `Garage ${id}` || fullName === `Parking Garage ${id}` || fullName === `${id} Garage`;
      name.textContent = g.nickname || (generic ? '' : fullName);
      button.setAttribute('aria-label', fullName);
      button.title = fullName;
      button.addEventListener('click', () => { if (typeof onGarage === 'function') onGarage(id); });
      Object.assign(button.style, {
        position: 'absolute', pointerEvents: 'auto', cursor: 'pointer', transform: 'translate(-50%, -100%)',
        display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', borderRadius: '0',
        padding: '3px 6px 3px 4px', border: '1px solid var(--gold-line)', background: 'var(--black)', color: 'var(--ink)',
        lineHeight: '1.15', fontSize: '11px', fontFamily: 'inherit', boxShadow: '0 2px 0 var(--black)'
      });
      Object.assign(code.style, { display: 'inline-grid', placeItems: 'center', minWidth: '16px', height: '15px',
        padding: '0 2px', color: 'var(--black)', background: 'var(--coverage-4)', fontWeight: '800' });
      if (!name.textContent || name.textContent === id) {
        name.hidden = true;
        button.style.padding = '2px';
      }
      Object.assign(name.style, { maxWidth: '110px', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: '650' });
      button.append(code, name);
      labels.append(button);
      return { button, code };
    }

    function alignLabels() {
      const placed = [];
      const ordered = [...keys.values()].sort((a, b) => Number(b.id === focused) - Number(a.id === focused));
      for (const rec of ordered) {
        const { g, button, code } = rec;
        const active = rec.id === focused;
        v.set(g.x, g.h + unit * 1.02, g.z).project(camera);
        const x = (v.x + 1) * width / 2, y = (1 - v.y) * height / 2;
        const show = x > 0 && x < width && y > 12 && y < height;
        button.hidden = !show;
        button.style.display = show ? 'flex' : 'none';
        if (!show) continue;
        const bw = button.offsetWidth, bh = button.offsetHeight;
        const lx = clamp(x, bw / 2 + 2, Math.max(bw / 2 + 2, width - bw / 2 - 2));
        let ly = y - 4;
        const overlaps = (p) => Math.abs(p.x - lx) < (p.w + bw) / 2 + 3 && ly > p.y - p.h - 3 && ly - bh < p.y + 3;
        for (let i = 0; i < 4 && placed.some(overlaps); i++) ly -= bh + 3;
        if (ly < bh + 2 || placed.some(overlaps)) {
          ly = Math.max(y - 4, bh + 2);
          for (let i = 0; i < 4 && placed.some(overlaps); i++) ly += bh + 3;
        }
        if (ly > height - 2 || placed.some(overlaps)) { button.style.display = 'none'; continue; }
        placed.push({ x: lx, y: ly, w: bw, h: bh });
        button.style.left = `${Math.round(lx)}px`;
        button.style.top = `${Math.round(ly)}px`;
        button.style.zIndex = active ? '2' : '1';
        button.style.borderColor = active ? 'var(--gold)' : 'var(--gold-line)';
        code.style.background = active ? 'var(--gold)' : 'var(--coverage-4)';
        button.setAttribute('aria-pressed', String(active));
      }
    }

    function orient(aspect) {
      const cp = Math.cos(pitch), orbit = extent * 4;
      const ox = Math.sin(yaw) * cp, oy = Math.sin(pitch), oz = Math.cos(yaw) * cp;
      r.set(Math.cos(yaw), 0, -Math.sin(yaw));
      up.set(-Math.sin(yaw) * oy, cp, -Math.cos(yaw) * oy);
      const fit = (bw, bh, bd) => Math.max(
        Math.abs(up.x) * bw + cp * bh + Math.abs(up.z) * bd,
        (Math.abs(r.x) * bw + Math.abs(r.z) * bd) / aspect);
      const g = focusBounds();
      const overview = eola && ParkingEolaScene.overview;
      const fitHeight = g ? Math.max(extent * 0.22, fit(g.w, g.h, g.d) * 1.59) : overview ?
        fit(overview.w,overview.h,overview.d)*1.09 :
        fit(w + unit * 2.8, top + unit * 5, d + unit * 2.8) * (aspect > 1.7 ? 1.065 : 1.11);
      viewHeight = fitHeight / zoom;
      camera.left = -viewHeight * aspect / 2;
      camera.right = -camera.left;
      camera.top = viewHeight / 2;
      camera.bottom = -camera.top;
      camera.near = extent * 0.005;
      camera.far = orbit + extent * 5;
      camera.position.set(target.x + orbit * ox, target.y + orbit * oy, target.z + orbit * oz);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }

    function render() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      const rect = canvas.getBoundingClientRect();
      width = rect.width; height = rect.height;
      if (!width || !height) return;
      const density = Math.min(0.69, 1000 / width, 700 / height);
      const bw = Math.max(1, Math.round(width * density)), bh = Math.max(1, Math.round(height * density));
      if (canvas.width !== bw || canvas.height !== bh) renderer.setSize(bw, bh, false);
      orient(width / height);
      renderer.render(scene, camera);
      if (campusReady) alignLabels();
    }

    function invalidate() {
      if (!frame) frame = requestAnimationFrame(render);
    }

    function focus(id) {
      const crash = highway?.state.point;
      const lead = id === 'greek-walk' && greek?.district.state.walkers.find(p=>p.opacity>.1);
      followFan = lead ? lead.id : null;
      walkFocus = lead ? {x:lead.x,z:lead.z,w:62,d:62,h:12,targetY:1.7} : null;
      incidentFocus = id === 'highway-incident' && crash ? {x:crash.x,z:crash.z,w:190,d:155,h:92,targetY:crash.y+23} : null;
      focused = keys.has(id) || (['stadium','scoreboard'].includes(id) && stadium) || (id === 'mall' && mall) || (id === 'greek' && greek) ||
        (id === 'highway' && highway) || (id === 'eola' && eola) || (id === 'arena' && arena) ||
        (id === 'surface-lot' && lotIndex>=0) || incidentFocus || walkFocus ? id : null;
      const g = focusBounds();
      zoom = 1;
      if (focused === 'mall') { yaw = -.32; pitch = 1.10; }
      if (focused === 'greek') { yaw = .55; pitch = .88; zoom = 1.39; }
      if (focused === 'greek-walk') { yaw = .37; pitch = .94; zoom = 2.5; }
      if (focused === 'highway') { yaw = .29; pitch = .80; zoom = 1.31; }
      if (focused === 'highway-incident') { yaw = .37; pitch = .80; zoom = 1.08; }
      if (focused === 'surface-lot') { yaw = -.24; pitch = 1.05; zoom = 2.40; }
      if (focused === 'eola') { yaw = -.19; pitch = .92; zoom = 1.28; }
      if (focused === 'scoreboard') { yaw = .08; pitch = .43; zoom = 4.7; }
      if (focused === 'arena') { yaw = -.79; pitch = 1.06; zoom = 1.7; }
      arena?.setFocused(focused === 'arena');
      if (g) target.set(g.x, g.targetY ?? g.h * 0.47, g.z);
      else if (eola) target.set(ParkingEolaScene.overview.x, 34, ParkingEolaScene.overview.z);
      else target.set(cx, (top - unit * 3.2) * 0.48, cz);
      for (const [key, rec] of keys) {
        rec.normal.visible = key !== focused;
        rec.selected.visible = key === focused;
      }
      invalidate();
    }

    function reset() {
      yaw = eola ? .30 : DEFAULT_YAW; pitch = DEFAULT_PITCH;
      focus(null);
    }

    function nextLot() {
      const lots=surfaceLots?.model.lots;
      if(!lots?.length) return null;
      lotIndex=(lotIndex+1)%lots.length;
      focus('surface-lot');
      return lots[lotIndex].id;
    }

    function setCampus(source) {
      clear(stage); clear(vehicles);
      duskLights = streetPools = null;
      for (const { button } of keys.values()) button.remove();
      stadium = arena = null;
      mall = null;
      greek = null;
      highway = board = flag = null;
      eola = null;
      surfaceLots = null;
      lotIndex = -1;
      keys.clear(); cars.length = 0;
      samples = null; phase = 0;
      routes = {};
      journeys = null;
      campusReady = Boolean(source);
      if (source) {
        [w, d] = source.size;
        extent = Math.max(1, w, d);
        unit = extent / 96;
        if (!campusLayouts.has(source)) {
          const layout=ParkingMapLayout.layoutCampus(source, ParkingTraffic, unit);
          layout.surfaceModel=ParkingSurfaceLots.create(layout.campus,layout.corridors);
          campusLayouts.set(source,layout);
        }
        const {campus, routes: preparedRoutes, turnPockets, surfaceModel, corridors} = campusLayouts.get(source);
        if (campus.expressway) board = ParkingHighway.board;
        routes = preparedRoutes;
        // Vertically exaggerate the garages so tier silhouettes survive the low-res overview.
        const entries = Object.entries(campus.garages || {}).map(([id, g]) => [id, { ...g, h: g.h * 2.6 }]);
        [cx, cz] = worldCenter(campus, entries);
        journeys = ParkingTraffic.createJourneys(routes, campus.greekRow ? {
          crossingBlocked: (pose,clock)=>greek?.district.walk.blocksTraffic(greekWins,pose,clock),
        } : undefined);
        top = Math.max(unit * 3, ...entries.map(([, g]) => g.h + unit), ...(campus.buildings || []).map((b) => b[4] + unit));
        for (const [id, g] of entries) keys.set(id, { id, g, ...labelFor(id, g) });
        if (surfaceModel.lots.length) {
          surfaceLots=ParkingSurfaceLots.build(THREE,surfaceModel,makeCar,poseCar,CAR_Y);
          vehicles.add(surfaceLots.group);
        }
        if (campus.landmarks.arena && typeof ParkingArena !== 'undefined') {
          arena = ParkingArena.build(THREE, makeBatch, campus.landmarks.arena, corridors);
          stage.add(arena.group);
        }
        buildBase(campus, entries, turnPockets);
        if (board) {
          highway = ParkingHighwayScene.build(THREE, batch, makeBatch, makeCar, poseCar);
          stage.add(highway.group);
        }
        if (campus.eola) {
          // Lake glows use the east-wing bounds rather than the original parking board.
          const {x,z,w,d} = ParkingEolaScene.eastBoard;
          const limit={value:new THREE.Vector4(x-w/2,z-d/2,x+w/2,z+d/2)};
          eola=ParkingEolaScene.build(THREE,makeBatch,batch,(name,lights,color)=>{
            const mesh=glowMesh(THREE,lights,color,limit); mesh.name=name; return mesh;
          },setSpill,campus.eola);
          stage.add(eola.group);
        }
        if (campus.detail) mall = {x: 176, z: -242, w: 190, d: 375, h: 19};
        if (campus.waterTower) {
          const tower = campus.waterTower;
          stage.add(buildWaterTower(tower));
          top = Math.max(top, tower.height + unit);
        }
        if (campus.stadium) {
          const spec = campus.stadium;
          const game = ParkingStadium.build(THREE, makeBatch, spec);
          stage.add(game.group);
          top = Math.max(top, spec.h + unit);
          const screen=game.scoreboard.screen.position;
          stadium = {game, bounds: {...spec, z: spec.z - 5, w: 225, d: 365},
            boardBounds:{x:spec.x+Math.sin(spec.yaw)*screen.z,z:spec.z+Math.cos(spec.yaw)*screen.z,
              w:60,d:28,h:26,targetY:screen.y}};
        }
        for (const rec of keys.values()) {
          rec.normal = buildGarage(rec.g, false);
          rec.selected = buildGarage(rec.g, true);
          rec.parked = buildParkedCars(rec.id, rec.g);
          rec.glow = buildGarageGlow(rec.id, rec.g);
          rec.lights = buildGarageLights(rec.id, rec.g);
          stage.add(rec.normal, rec.selected, rec.parked.mesh, rec.glow.group);
        }
      }
      reset();
    }

    function pan(dx, dy) {
      const ratio = viewHeight / Math.max(1, height);
      target.addScaledVector(r, -dx * ratio);
      // Horizontal world translation matching projected screen drag without shifting altitude.
      const dolly = dy * ratio / Math.max(0.25, Math.sin(pitch));
      target.x -= Math.sin(yaw) * dolly;
      target.z -= Math.cos(yaw) * dolly;
      const east = eola ? ParkingEolaScene.eastBoard : board;
      target.x = clamp(target.x, cx - extent * 1.2, Math.max(cx + extent * 1.2, (east?.x ?? 0) + (east?.w ?? 0)/2));
      target.z = clamp(target.z, cz - extent * 1.2, Math.max(cz + extent * 1.2, (board?.z ?? 0) + (board?.d ?? 0)/2));
    }

    function adjustZoom(factor, clientX, clientY) {
      const previous = zoom;
      zoom = clamp(zoom * factor, 0.48, focused ? 3.1 : 6.0);
      if (Number.isFinite(clientX) && Number.isFinite(clientY) && zoom !== previous) {
        const rect = canvas.getBoundingClientRect();
        pan(...zoomAnchor(previous, zoom, clientX - rect.left - rect.width/2, clientY - rect.top - rect.height/2));
      }
      viewHeight *= previous / zoom;
    }

    function orbit(dx, dy) {
      yaw = wrap((yaw - dx * .007) / TAU) * TAU;
      pitch = clamp(pitch + dy * .006, .24, 1.42);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      if (e.button !== 0 && e.cancelable) e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button !== 0 });
      canvas.style.cursor = 'grabbing';
    });
    canvas.addEventListener('pointermove', (e) => {
      const from = pointers.get(e.pointerId);
      if (!from) return;
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (pointers.size > 1) {
        const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
        const a = Math.hypot(from.x - other.x, from.y - other.y);
        const b = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (a > 5 && b > 5) adjustZoom(b / a);
        pan(dx / 2, dy / 2);
      } else if (from.pan || e.shiftKey) pan(dx, dy);
      else orbit(dx, dy);
      from.x = e.clientX; from.y = e.clientY;
      invalidate();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, (e) => {
      pointers.delete(e.pointerId);
      if (!pointers.size) canvas.style.cursor = 'grab';
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    let gestureScale = null;
    // Safari reports native pinch scale rather than the Ctrl-wheel used by Chromium.
    canvas.addEventListener('gesturestart', e => {e.preventDefault(); gestureScale = 1;}, {passive:false});
    canvas.addEventListener('gesturechange', e => {
      e.preventDefault();
      if (gestureScale === null || !(e.scale > 0)) return;
      adjustZoom(e.scale / gestureScale, e.clientX, e.clientY);
      gestureScale = e.scale;
      invalidate();
    }, {passive:false});
    canvas.addEventListener('gestureend', e => {e.preventDefault(); gestureScale = null;}, {passive:false});
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (gestureScale !== null) return;
      const action = wheelAction(e, trackpad);
      if (action.mode === 'zoom') adjustZoom(action.factor, e.clientX, e.clientY);
      else if (action.mode === 'orbit') orbit(action.x * .64, action.y * .64);
      else pan(action.x, action.y);
      invalidate();
    }, { passive: false });
    if (window.ResizeObserver) new ResizeObserver(invalidate).observe(canvas);
    else window.addEventListener('resize', invalidate);
    invalidate();

    return {
      setCampus, focus, reset, trackpad, nextLot,
      zoomBy(factor) { adjustZoom(factor); invalidate(); },
      rotate(direction = 1) {
        const sign = direction === 'left' || direction === 'ccw' || Number(direction) < 0 ? -1 : 1;
        yaw = wrap((yaw + sign * Math.PI / 6) / TAU) * TAU;
        invalidate();
      },
      update(nextSamples, clock, history, football, firstSeen, wins = [], basketball) {
        samples = nextSamples;
        phase = wrap(football?.phase ?? 0);
        const day = Number.isFinite(clock) ? ParkingReplay.daylight(clock) : null;
        const palette = lightingPalette(day?.light ?? 1);
        lighting = {light: day?.light ?? 1, period: day?.period ?? 'Day', glow: palette.glow};
        flag?.update(clock, lighting.light);
        environmentTint.value.setRGB(...palette.tint);
        vehicleTint.value.setRGB(...palette.tint.map(c => mix(c, 1, .61)));
        renderer.setClearColor(backdrop.setRGB(...palette.sky), 1);
        if (duskLights) {
          duskLights.visible = lighting.glow > .025;
          duskLights.material.opacity = lighting.glow;
        }
        if (streetPools) setSpill(streetPools, lighting.glow * .32);
        stadium?.game.update(football);
        arena?.update(basketball, clock, lighting);
        greekWins = wins;
        if (greek) {
          greek.party = greek.district.update(clock, lighting.glow, greekWins);
          if (focused === 'greek-walk') {
            const fan=greek.district.state.walkers.find(p=>p.id===followFan);
            if(fan) target.set(fan.x,walkFocus.targetY,fan.z);
            else focus('greek');
          }
        }
        updateParkedCars();
        updateGarageGlows(clock, firstSeen);
        if (history) {
          journeys?.reset();
          for (const [time, readings] of history) journeys?.add(time, readings);
        }
        if (Number.isFinite(clock)) journeys?.add(Math.floor(clock / ParkingReplay.SLOT) * ParkingReplay.SLOT, samples);
        const expressway = highway?.update(clock, lighting.glow);
        eola?.update(clock,lighting.glow);
        surfaceLots?.update(clock);
        traffic(clock); invalidate();
        return expressway;
      },
      animateIncident(now) {
        if (highway?.flash(now)) invalidate();
      },
      greekStatus() { return greek?.district.state; },
      debug() {
        return { renderer, scene, camera, render, focused, yaw, pitch, zoom, phase, target: target.toArray(),
          viewHeight, routes, lighting, stadium: stadium?.game, arena, greek, highway, eola, surfaceLots, cars: cars.filter((car) => car.state).map((car) => ({ ...car.state })),
          parked: Object.fromEntries([...keys].map(([id, rec]) => [id, rec.parked])) };
      }
    };
  }

  if (typeof window !== 'undefined') window.createParkingScene = createParkingScene;
  if (typeof module !== 'undefined') module.exports = {lightingPalette, wheelAction, zoomAnchor};
}());
