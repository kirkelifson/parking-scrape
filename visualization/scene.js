/* Classic script. Load vendor/three.min.js first. */
(function () {
  'use strict';

  const GOLD = 0xffca68;
  const OCCUPANCY_COLOR = {empty: 0x36ed9b, full: 0xff4c62};
  const GROUND_GLOW_Y = .18, CAR_Y = .20;
  const DEFAULT_YAW = Math.PI * 0.23, DEFAULT_PITCH = Math.PI * 0.27;
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const wrap = (v) => ((v % 1) + 1) % 1;
  const mix = (a, b, t) => a + (b - a) * t;
  // Main Campus coordinates are metres; the crown model is 2.76 scale units high.
  const sceneryTreeScale = (unit, mainCampus, sample) => mainCampus ? mix(2.35,5,sample) : unit*(.70+sample*.67);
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
  function buildStreetSignals(THREE, approaches, phaseAt) {
    const group = new THREE.Group();
    group.name = 'Intersection traffic lights';
    const colors = {red:0xff3938, amber:0xffb839, green:0x55f99c};
    const posts = batch(THREE);
    const records = approaches.map(approach => {
      const {x,z,dx,dz,width} = approach;
      const yaw = Math.atan2(dx,dz), sideX=dz, sideZ=-dx;
      const curb = width/2+1, poleX=x+sideX*curb, poleZ=z+sideZ*curb;
      const lineArt = batch(THREE);
      lineArt.box(x,.177,z,width,.018,.44,0xe3e5d4,yaw);
      const line = lineArt.mesh();
      line.name = `Stop line · ${approach.id}`;
      group.add(line);
      posts.box(poleX,0,poleZ,.42,6,.42,0x7d8b83,yaw);
      const heads = width>5 ? [-width/4,width/4] : [0];
      const armWidth = curb-heads[0];
      posts.box(poleX-sideX*armWidth/2,5.7,poleZ-sideZ*armWidth/2,armWidth,.28,.25,0x7d8b83,yaw);
      const lamps = {};
      for (const [i,[key,color]] of Object.entries(colors).entries()) {
        const lit = batch(THREE), y = 5.25 - i*.52;
        for (const offset of heads) {
          const hx=x+sideX*offset,hz=z+sideZ*offset;
          if (i===0) posts.box(hx,4.12,hz,.79,1.72,.44,0x232d2e,yaw);
          posts.box(hx-dx*.245,y,hz-dz*.245,.46,.40,.12,0x3a4240,yaw);
          lit.box(hx-dx*.31,y+.015,hz-dz*.31,.42,.37,.07,color,yaw);
        }
        lamps[key] = lit.mesh();
        lamps[key].name = `${key} · ${approach.id}`;
        lamps[key].visible = false;
        group.add(lamps[key]);
      }
      return {approach,line,lamps};
    });
    if (records.length) group.add(posts.mesh());
    return {group,records,update(clock) {
      for (const {approach,lamps} of records) {
        const phase = Number.isFinite(clock) ? phaseAt(approach,clock) : null;
        for (const [key,mesh] of Object.entries(lamps)) mesh.visible = key===phase;
      }
    }};
  }

  function buildWalkSignals(THREE, crossings) {
    const group=new THREE.Group(), posts=batch(THREE);
    group.name='Pedestrian crossing signals';
    const records=crossings.map(crossing=>{
      const stop=batch(THREE), go=batch(THREE);
      const {a,b,posts:curbPosts}=crossing, yaw=Math.atan2(b[0]-a[0],b[1]-a[1]);
      for (const [px,pz] of curbPosts.filter(Boolean)) {
        posts.box(px,.075,pz,.28,3.1,.28,0x9baba0);
        posts.box(px,2.73,pz,.88,.97,.51,0x25312e,yaw);
        stop.box(px,2.99,pz,.62,.44,.57,0xff684a,yaw);
        go.box(px,2.99,pz,.62,.44,.57,0xe4ffda,yaw);
        // Repeat the lit color on the hood so it reads from the map camera.
        stop.box(px,3.70,pz,.70,.10,.56,0xff684a,yaw);
        go.box(px,3.70,pz,.70,.10,.56,0xe4ffda,yaw);
      }
      const wait=stop.mesh(), walk=go.mesh();
      wait.name=`Wait · ${crossing.id}`; walk.name=`Walk · ${crossing.id}`;
      wait.visible=true; walk.visible=false;
      group.add(wait,walk);
      return {crossing,wait,walk};
    });
    if (records.length) group.add(posts.mesh());
    return {group,records,update(hasWalk) {
      for(const {crossing,wait,walk} of records) {
        walk.visible=hasWalk(crossing); wait.visible=!walk.visible;
      }
    }};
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

  const engineeringCenterId = 'w154245241';
  function buildEngineeringCenter(THREE, {polygon, name}, {fill, academicWindowGroup}, tint) {
    const art = batch(THREE, tint), panes = [];
    const steel = 0x9cabb0, brick = 0xac7952, belt = 0x493f37;
    const mainHeight = 16.5, westHeight = 18.6, eastHeight = 17.5;
    // Split the fitted OSM shell across existing vertices, keeping the angled wings and rear recess.
    const vertex = (x,z) => polygon.findIndex(p => p[0] === x && p[1] === z);
    const frontW = vertex(245.4,230.4), frontE = vertex(303.2,219.8);
    const rearW = vertex(266,250.3), rearE = vertex(325.7,241.4);
    const rearGlass = vertex(336.6,231.4);
    const ring = (a,b) => a <= b ? polygon.slice(a,b+1) : [...polygon.slice(a),...polygon.slice(0,b+1)];
    const wings = [frontW,frontE,rearW,rearE].every(i=>i>=0);
    if (wings) {
      fill(THREE,art,[...ring(frontW,frontE),...ring(rearE,rearW)],mainHeight,0x7d8787);
      fill(THREE,art,ring(rearW,frontW),westHeight,0x776e62);
      fill(THREE,art,ring(frontE,rearE),eastHeight,0x81888a);
    } else fill(THREE,art,polygon,mainHeight,0x7d8787);

    const corners = (a,b,lo,hi) => [[a[0],lo,a[1]],[a[0],hi,a[1]],[b[0],hi,b[1]],[b[0],lo,b[1]]];
    const face = (a,b,lo,hi,color) => art.quad(...corners(a,b,lo,hi),color);
    if (wings) {
      face(polygon[frontW],polygon[rearW],mainHeight,westHeight,brick);
      face(polygon[rearE],polygon[frontE],mainHeight,eastHeight,steel);
    }
    for (const [i,a] of polygon.entries()) {
      const b = polygon[(i+1)%polygon.length], dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz);
      if (length < .04) continue;
      const glass = wings && ((i>=frontW || i<frontE) || (rearGlass>=0 && i>=rearGlass && i<rearE+2));
      const h = !wings ? mainHeight : i>=rearW && i<frontW ? westHeight : i>=frontE && i<rearE ? eastHeight : mainHeight;
      const shade = .87 + .13*(dz-dx)/length/Math.SQRT2;
      const pt = (f,offset) => [a[0]+dx*f+dz/length*offset,a[1]+dz*f-dx/length*offset];
      const span = (left,right,y0,y1,color,offset=.045) => face(pt(left,offset),pt(right,offset),y0,y1,color);
      face(a,b,.10,h,scaleColor(glass ? steel : brick,shade));
      const count = Math.max(1,Math.round(length/(glass ? 2.5 : 8)));
      for (const [level,[low,high]] of [[.55,3.85],[4.95,8.05],[9.1,12.05],[13.10,15.35]].entries()) {
        const rooms = new Map();
        const paneAt = (pane,left,right,lo,hi,color) => {
          span(left,right,lo,hi,color);
          const room = glass ? Math.floor(pane/2) : pane;
          if (!rooms.has(room)) rooms.set(room,academicWindowGroup(Math.imul(i+1,0x27d4eb2d),level,room));
          panes.push({corners:corners(pt(left,.065),pt(right,.065),lo,hi),
            color:level%2===0 ? 0xf1e0b8 : 0xc4deed,group:rooms.get(room)});
        };
        if (glass) {
          const colors = level===0 ? [0x335663,0x406b73,0x335d6a] : [0x4b8196,0x578ca2,0x6499ae];
          for (let pane=0; pane<count; pane++) {
            const inset = Math.min(.08,length*.1)/length;
            paneAt(pane,pane/count+inset,(pane+1)/count-inset,low,high,colors[(i+pane+level)%3]);
          }
          span(0,1,high,high+.15,0xc4ced0,.11);
        } else {
          span(0,1,high+.14,high+.75,belt);
          if (length>3) for (let pane=0; pane<count; pane++) {
            const edge = length/count;
            paneAt(pane,(pane+.12)/count,(pane+(edge>6 ? .85 : .67))/count,low+.55,high-.31,0x4e7c8a);
          }
        }
      }
      if (glass) span(0,1,15.74,h,0xb4c2c4,.03);
      else if (h === westHeight) span(0,1,h-1.12,h-.53,belt);
    }

    if (wings) {
      // The east wing's raised glazed clerestory sits under a thin curved steel canopy.
      art.box(320,eastHeight,225,12.4,2.2,9,0x6b98a6);
      const profile = [[-9,19.55],[-6,20.28],[-3,20.71],[0,20.85],[3,20.71],[6,20.28],[9,19.55]];
      for (let i=1; i<profile.length; i++) {
        const [a,y0]=profile[i-1], [b,y1]=profile[i];
        const p = (x,y,z) => [320+x,y,225+z];
        art.quad(p(a,y0,-7),p(a,y0,7),p(b,y1,7),p(b,y1,-7),0xb3bfc0);
        art.quad(p(a,y0-.23,-7),p(a,y0,-7),p(b,y1,-7),p(b,y1-.23,-7),0xd1dbd9);
      }
      for (const x of [313.6,326.4]) art.box(x,eastHeight,219.9,.22,2.7,.23,0xc4ccc9);
    }
    const mesh = art.mesh();
    mesh.name = name;
    mesh.geometry.computeBoundingBox();
    const {min,max} = mesh.geometry.boundingBox;
    return {mesh,panes,bounds:{x:(min.x+max.x)/2,z:(min.z+max.z)/2,w:max.x-min.x,d:max.z-min.z,
      h:max.y,targetY:max.y*.47,yaw:Math.PI+.25}};
  }

  function buildWaterTower(art, {x, z, height, diameter, foundation, letteringYaw}) {
    const {box, quad} = art;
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
    for (const [letter, glyph] of glyphs.entries()) {
      for (const [row, bits] of glyph.split('/').entries()) for (const [col, bit] of [...bits].entries()) {
        if (bit !== '1') continue;
        const a = letteringYaw + (letter * 4 + col - 5.5) * .141, b = a + .14;
        const top = .926 - row * .017, bottom = top - .0169;
        quad(paint(a, bottom), paint(b, bottom), paint(b, top), paint(a, top), 0x1d292a);
      }
    }
    const mesh = art.mesh();
    mesh.name = 'Water Tower';
    return mesh;
  }

  function glowMesh(THREE, lights, color, groundBounds) {
    const vertices = [], uv = [];
    for (const [x, y, z, rx, rz, yaw = 0] of lights) {
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      for (const [s, t] of [[0,0], [0,1], [1,1], [0,0], [1,1], [1,0]]) {
        const a = (s * 2 - 1) * rx, b = (t * 2 - 1) * rz;
        vertices.push(x + cos*a + sin*b, y, z - sin*a + cos*b);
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
    let duskLights, buildingWindows, streetPools, lighting = {light: 1, period: 'Day', glow: 0};
    const target = new THREE.Vector3(), v = new THREE.Vector3();
    const r = new THREE.Vector3(), up = new THREE.Vector3();
    const keys = new Map(), pointers = new Map(), streetCarPools = new Map();
    let streetCars = [];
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

    let stadium = null, arena = null, baseballPark = null, mall = null, greek = null, highway = null, board = null, incidentFocus = null, flag = null;
    let surfaceLots = null, lotIndex = -1, streetSignals = null;
    let engineeringCenter = null;
    let eola = null, campusWalk = null, walkSignals = null, walkClock, kayakers = null;
    let greekWins = [], followFan = null, walkFocus = null;
    const trackpad = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
    const focusBounds = () => focused === 'stadium' ? stadium?.bounds : focused === 'scoreboard' ? stadium?.boardBounds :
      focused === 'hec' ? engineeringCenter?.bounds :
      focused === 'arena' ? arena?.bounds : focused === 'mall' ? mall : focused === 'union' ? campusWalk?.bounds :
      focused === 'boardwalk' ? {x:44,z:15,w:198,d:140,h:22,targetY:3} :
      focused === 'baseball' ? baseballPark?.bounds :
      focused === 'baseball-scoreboard' ? baseballPark?.boardBounds :
      focused === 'greek' ? greek?.bounds : focused === 'highway' ? highway?.bounds :
      focused === 'greek-walk' ? walkFocus :
      focused === 'highway-incident' ? incidentFocus : focused === 'surface-lot' ? surfaceLots?.model.lots[lotIndex]?.bounds :
      focused === 'eola' ? eola?.bounds : keys.get(focused)?.g;

    function clear(group) {
      for (let i = group.children.length - 1; i >= 0; i--) {
        const child = group.children[i];
        child.traverse((node) => {
          if (node.isInstancedMesh) node.dispose();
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
      const boardwalkArt = detail ? makeBatch() : null;
      const lots = surfaceLots?.model.lots ?? [];
      const activeLots = new Set(lots.map(lot=>lot.polygon));
      const landscape = detailArt ? ParkingLandscape.draw(THREE, detailArt, detail, campus.size, [cx,cz], activeLots, campusWalk?.model.routes, boardwalkArt) : null;
      if (detailArt) {
        campusWalk?.setDeckHeight(landscape.deckHeight);
        const decks=boardwalkArt.mesh();
        decks.name='Student Union · Cypress Dome boardwalks';
        stage.add(decks);
        for(const lot of lots) ParkingSurfaceLots.draw(detailArt,lot,campus.size,[cx,cz]);
        const baseballField=detail.fields.find(([kind])=>kind==='baseball');
        if (baseballField) {
          baseballPark=ParkingBaseballPark.build(THREE,makeBatch(),baseballField[1]);
          stage.add(baseballPark.group);
        }
        // Paddlers claim the largest mapped lake (Lake Claire) when the sun is up.
        const lakes=detail.water.filter(([kind])=>kind==='lake').map(([,polygon])=>{
          const xs=polygon.map(p=>p[0]), zs=polygon.map(p=>p[1]);
          return {polygon, area:(Math.max(...xs)-Math.min(...xs))*(Math.max(...zs)-Math.min(...zs))};
        }).sort((a,b)=>b.area-a.area);
        if (typeof ParkingLakeClaire !== 'undefined' && lakes.length) {
          kayakers=ParkingLakeClaire.build(THREE,makeBatch,lakes[0].polygon);
          stage.add(kayakers.group);
        }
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
      const downtownWater = campus.eola?.water ?? [];
      const schematicWater = detail || campus.eola ? [] : campus.water || [];
      const occupied = [...buildings, ...schematicWater];
      if (s) occupied.push(...s.tailgates.map(([x, z]) => [x, z, 31, 26]));
      const plans=Object.entries(campus.landmarks);
      const stadiumOutline=detail?.footprints?.stadium;
      if (stadiumOutline) ParkingLandscape.fill(THREE, art, stadiumOutline, .075, 0x65726a);
      const reservedPlans=[...plans.map(([,p])=>p), ...(stadiumOutline?[{polygon:stadiumOutline}]:[]),
        ...campus.contextBuildings, ...downtownWater, ...entries.map(([,g])=>g)].map(plan=>({...plan,
        minX:Math.min(...plan.polygon.map(p=>p[0])), maxX:Math.max(...plan.polygon.map(p=>p[0])),
        minZ:Math.min(...plan.polygon.map(p=>p[1])), maxZ:Math.max(...plan.polygon.map(p=>p[1]))}));
      if (campus.waterTower) {
        const {x, z, diameter} = campus.waterTower;
        occupied.push([x, z, diameter, diameter]);
      }
      const segments = [];
      const core = {size:campus.size,center:[cx,cz]};
      function stroke(a, b, y, width, color, extend = 0, portal, section = core) {
        let area = ParkingMapLayout.roadArea(a, b, width, extend, section.size, section.center);
        if (portal) area = ParkingMapLayout.clipPortal(area, portal);
        streetArt.polygon(area, y, color);
      }
      function road(path, {width, paint, lanes}, portal, section = core) {
        const secondary = paint === 'access';
        const {shoulder, pavement} = ParkingMapLayout.roadBands({width, paint});
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len < 1e-6) continue;
          if (section === core) segments.push({ a, b, len, width, secondary });
          const cap = i === path.length - 1 ? portal : null;
          stroke(a, b, .06, shoulder.width, 0x53645b, shoulder.extend, cap, section);
          stroke(a, b, secondary ? .14 : .12, pavement.width, secondary ? 0x3d4b45 : 0x35484b, pavement.extend, cap, section);
          const point = (t, side) => [mix(a[0], b[0], t) + (b[1] - a[1]) / len * side,
            mix(a[1], b[1], t) - (b[0] - a[0]) / len * side];
          const line = (side, color, dashed, thickness = .22) => {
            if (!dashed) {
              stroke(point(0, side), point(1, side), .17, thickness, color, 0, null, section);
              return;
            }
            const count = Math.max(1, Math.floor(len / 13));
            for (let j = 0; j < count; j++) {
              const t = (j + .5) / count, half = Math.min(.23 / count, 3 / len);
              stroke(point(t - half, side), point(t + half, side), .17, thickness, color, 0, null, section);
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
      for (const district of campus.outerStreets ?? []) for (const [i,path] of district.roads.entries()) {
        road(path,ParkingTraffic.roadStyle(district,i),null,district);
      }
      for (const [, g] of entries) if (g.access) road(g.access, ParkingTraffic.DRIVEWAY, ParkingTraffic.garagePortal(g));
      for (const pocket of pockets) {
        road(pocket.points, {width: pocket.width, lanes: 1, paint: 'access'}, pocket.portal);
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
          ParkingMapLayout.buildingOverlapArea(p,[[x-margin,z-margin],[x+margin,z-margin],[x+margin,z+margin],[x-margin,z+margin]])>.01) || occupied.some(([ox, oz, ow, od]) =>
          Math.abs(x - ox) < ow / 2 + margin && Math.abs(z - oz) < od / 2 + margin)) return true;
        if (streetSignals?.records.some(({approach:{x:sx,z:sz,dx,dz,width}})=>{
          const curb=width/2+1;
          return Math.hypot(x-sx-dz*curb,z-sz+dx*curb)<margin+1;
        })) return true;
        return segments.some(({ a, b, len, width }) => {
          const t = clamp(((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / (len * len), 0, 1);
          return Math.hypot(x - mix(a[0], b[0], t), z - mix(a[1], b[1], t)) < width / 2 + margin;
        });
      }
      for (const polygon of campus.eola?.grounds ?? []) ParkingLandscape.fill(THREE,art,polygon,.022,0x4b714e);
      for (const {polygon} of downtownWater) ParkingLandscape.fill(THREE,art,polygon,.082,0x2d7181);
      for (const [x, z, bw, bd] of schematicWater) {
        box(x, 0.01, z, bw + u * 0.65, u * 0.1, bd + u * 0.65, 0x35675e);
        box(x, u * 0.12, z, bw, u * 0.04, bd, 0x205358);
        for (let i = 0; i < 24; i++) {
          const rx = x + (rng() - 0.5) * bw * 0.85, rz = z + (rng() - 0.5) * bd * 0.88;
          box(rx, u * 0.17, rz, bw * (0.035 + rng() * 0.12), u * 0.026, u * 0.12, i % 4 ? 0x397073 : 0x569093);
        }
      }
      for (const [id,plan] of plans) {
        if (id !== 'arena' || !arena)
          stage.add(ParkingLandscape.buildLandmark(THREE,makeBatch(),lampsAtNight,id,plan,campusWalk?.model.doors(id)));
      }
      if (campus.contextBuildings.length) {
        const buildingArt = makeBatch(), downtown=Boolean(campus.eola);
        const hec = campus.contextBuildings.find(plan => plan.id === engineeringCenterId);
        if (hec) {
          engineeringCenter = buildEngineeringCenter(THREE,hec,ParkingLandscape,environmentTint);
          stage.add(engineeringCenter.mesh);
        }
        const context = hec ? campus.contextBuildings.filter(plan => plan !== hec) : campus.contextBuildings;
        const panes=ParkingLandscape.drawBuildings(THREE,buildingArt,lampsAtNight,context,
          {downtown,academic:Boolean(detail),doors:campusWalk?.model.doors});
        if (hec) panes.push(...engineeringCenter.panes);
        const mesh=buildingArt.mesh();
        mesh.name=campus.eola ? 'Mapped Downtown buildings' : 'Mapped Main Campus buildings';
        stage.add(mesh);
        if (panes.length) {
          buildingWindows=ParkingLandscape.buildBuildingWindows(THREE,panes,
            {name:downtown?'Downtown lit windows':'Main Campus lit windows'});
          stage.add(buildingWindows.mesh);
        }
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
      if(landscape) {
        const grove=makeBatch();
        landscape.drawCypress(grove,blocked);
        const canopy=grove.mesh(); canopy.name='Student Union · Cypress Dome trees';
        stage.add(canopy);
      }
      const groves = [...(landscape?.woods ?? []), ...Array.from({ length: 18 }, () => [cx + (rng() - 0.5) * w, cz + (rng() - 0.5) * d])];
      const treeArt=makeBatch();
      for (let i = 0; i < (detail ? 1150 : 950) && trees.length < (detail ? 255 : 185); i++) {
        const [gx, gz] = groves[i % groves.length];
        const x = i % 4 ? gx + (rng() - 0.5) * w * 0.22 : cx + (rng() - 0.5) * w;
        const z = i % 4 ? gz + (rng() - 0.5) * d * 0.22 : cz + (rng() - 0.5) * d;
        const s = sceneryTreeScale(u,Boolean(detail),rng());
        const clearance=s * (detail ? 1.32 : 1.49);
        if (landscape?.cypressArea(x,z,clearance) || blocked(x, z, clearance) || trees.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < u * (detail ? 2.05 : 2.7))) continue;
        trees.push([x, z]);
        const shades = [0x3b7554, 0x427e55, 0x4b8961, 0x316c53, 0x51865d, 0x3f785b];
        const color = shades[Math.floor(rng() * shades.length)];
        treeArt.box(x + s * 0.45, u * 0.017, z + s * 0.50, s * 2, u * 0.016, s * 1.65, 0x1b382d, 0.23);
        treeArt.box(x, 0, z, s * 0.27, s * 1.5, s * 0.29, 0x5d6548);
        treeArt.box(x, s * 0.92, z, s * 1.78, s * 1.05, s * 1.53, scaleColor(color, 0.82));
        treeArt.box(x - s * 0.18, s * 1.33, z - s * 0.08, s * 1.44, s * 1.14, s * 1.28, color);
        treeArt.box(x - s * 0.27, s * 2.13, z - s * 0.17, s * 0.77, s * 0.63, s * 0.83, scaleColor(color, 1.23));
        if (i % 3 === 0) treeArt.box(x + s * 0.67, s * 1.38, z + s * 0.12, s * 0.67, s * 0.69, s * 0.87, scaleColor(color, 0.91));
      }
      const sceneryTrees=treeArt.mesh(); sceneryTrees.name='Campus scenery trees';
      stage.add(sceneryTrees);
      const lamps = [], pools = [];
      const streetFixtures = makeBatch();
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
          const reach = 1.25 / Math.hypot(rx-x,rz-z);
          const lx = mix(x, rx, reach), lz = mix(z, rz, reach);
          const yaw = Math.atan2(lx-x, lz-z), armLength = Math.hypot(lx-x,lz-z);
          streetFixtures.box(x, 0, z, .55, .28, .55, 0x58685a);
          streetFixtures.box(x, 0, z, .28, 6.1, .28, 0x91947b);
          streetFixtures.box(mix(x,lx,.5), 5.92, mix(z,lz,.5), .21, .19, armLength, 0x91947b, yaw);
          streetFixtures.box(lx, 5.77, lz, .54, .30, .95, 0x8d8d6f, yaw);
          lampsAtNight.box(lx, 5.72, lz, .55, .11, .97, 0xffdfa0, yaw);
          pools.push([mix(lx,rx,.38), GROUND_GLOW_Y, mix(lz,rz,.38), 13, 13]);
        }
      }
      stage.add(art.mesh());
      const fixtures=streetFixtures.mesh();
      fixtures.name='Streetlamp fixtures';
      stage.add(fixtures);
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

    const garageYaw = ({dx,dz}) => -Math.atan2(dz,dx);
    function garageBox(art, wall, along, inset, y, w, h, d, color) {
      const [x,z] = ParkingDecks.wallPoint(wall,along,inset);
      art.box(x,y,z,w,h,d,color,garageYaw(wall));
    }

    function buildGarageLights(id, {levels,step,floor,walls,isEntry}) {
      const lamps = batch(THREE), windowSpill = [];
      for (const [side,wall] of walls.entries()) {
        if (wall.length < 9) continue;
        const count = Math.ceil(wall.length/22);
        for (let j=0; j<count; j++) {
          const along = (j+.5)*wall.length/count;
          for (let level=0; level<levels-1; level++) {
            if (!level && isEntry(side,along,4.5)) continue;
            garageBox(lamps,wall,along,.47,floor(level)+step-1.02,2.75,.28,.51,0xffd88c);
          }
          const [x,z] = ParkingDecks.wallPoint(wall,along,-1.9);
          windowSpill.push([x,GROUND_GLOW_Y,z,wall.length/count*.65,5.8,garageYaw(wall)]);
        }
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

    const garagePalettes = {
      A:[0xbab09b,0x987c64], B:[0xb6ad99,0xaa8f75], C:[0xbcb6a6,0xa99e8b],
      D:[0xb8ad94,0xa1866d], H:[0x997060,0x936550], I:[0xc0b8a4,0xa3977c],
      Libra:[0xd2ad78,0xb9875a], Amelia:[0xafa89b,0x928b7d], Parramore:[0xd0d1c9,0x838c8f],
    };
    function buildGarage(id, {polygon,access}, {levels,step,floor,walls,cores,slots,stallWidth,stallDepth,isEntry}, selected) {
      const art = makeBatch(), {box,quad} = art;
      const [concrete,masonry] = garagePalettes[id];
      const trim = selected ? GOLD : scaleColor(concrete,1.12), roof = floor(levels-1);
      const winding = Math.sign(ParkingMapLayout.signedArea(polygon));
      for (let level=0; level<levels; level++) ParkingLandscape.fill(THREE,art,polygon,floor(level),
        level===levels-1 ? 0x7b807b : 0x606760);
      for (const [side,wall] of walls.entries()) {
        const {a,b,length,nx,nz} = wall;
        const face = (start,end,low,high,color) => {
          if (end-start<.02) return;
          const [x,z] = start===0 ? a : ParkingDecks.wallPoint(wall,start);
          const [u,v] = end===length ? b : ParkingDecks.wallPoint(wall,end);
          const p = [[x,low,z],[x,high,z],[u,high,v],[u,low,v]];
          quad(...(winding>0 ? p : p.reverse()),scaleColor(color,.86+.14*(nx+nz)/Math.SQRT2));
        };
        for (let level=0; level<levels; level++) {
          const yy = floor(level), roofEdge=level===levels-1, belt=roofEdge ? 1.00 : step*(id==='Libra' ? .28 : .20);
          face(0,length,yy-(level ? .33 : .22),yy,concrete);
          if (level) {
            face(0,length,yy,yy+belt,concrete);
            face(0,length,yy+belt,yy+belt+.13,trim);
          }
        }
        if (length<4) continue;
        const count = Math.max(1,Math.round(length/(id==='Parramore' ? 5.4 : 8.7)));
        for (let j=0; j<count; j++) {
          const along = (j+.5)*length/count;
          const pier = id==='Parramore' ? .98 : id==='Libra' || id==='H' ? 1.7 : 1.28;
          for (let level=0; level<levels-1; level++) {
            if (!level && isEntry(side,along,5.25)) continue;
            garageBox(art,wall,along,.50,floor(level),pier,step,.94,masonry);
          }
          if (id==='Parramore') {
            garageBox(art,wall,along,.10,floor(1),pier*.52,roof-floor(1)+1.62,.18,0x687579);
          }
        }
        if (length>25) {
          const along = length*.48;
          garageBox(art,wall,along,.75,roof+1.06,.23,2.5,.23,0x535e5b);
          garageBox(art,wall,along,1.06,roof+3.47,.38,.18,.81,0xb6b9a6);
        }
        if (selected && length>9) {
          garageBox(art,wall,4,.22,roof+1.17,6,.19,.38,GOLD);
          garageBox(art,wall,length-4,.22,roof+1.17,6,.19,.38,GOLD);
        }
      }
      for (const {x,z,w,d,yaw} of cores) {
        const raised = id==='Libra' || id==='H' ? 4 : 2.9;
        box(x,.34,z,w,roof-.34+raised,d,masonry,yaw);
        box(x,roof+raised,z,w+.35,.29,d+.35,trim,yaw);
        // Brick circulation towers and their raised metal caps are visible above the parking deck.
        if (id==='Libra' || id==='H') {
          const corner = (a,b,y) => [x+Math.cos(yaw)*a+Math.sin(yaw)*b,y,z-Math.sin(yaw)*a+Math.cos(yaw)*b];
          const eaves = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>corner(a*(w+.35)/2,b*(d+.35)/2,roof+raised+.29));
          for (const [i,p] of eaves.entries()) {
            const tip = corner(0,0,roof+raised+1.18);
            quad(eaves[(i+1)%4],p,tip,tip,0x6a6c61);
          }
        }
      }
      for (const {side,level,along,inset} of slots) if (level===levels-1) {
        garageBox(art,walls[side],along-stallWidth/2,inset,roof+.03,.17,.018,stallDepth,0xc8c6aa);
      }
      const portal = ParkingTraffic.garagePortal({polygon,access});
      if (portal) {
        const {wall,point} = portal, along=(point[0]-wall.a[0])*wall.dx+(point[1]-wall.a[1])*wall.dz;
        const width = Math.min(wall.length,9), mid = clamp(along,width/2,wall.length-width/2);
        garageBox(art,wall,mid,.16,floor(1)-.60,width,.30,.25,id==='Parramore' ? 0x4b619a : 0x606867);
      }
      const mesh = art.mesh();
      mesh.name = `${selected?'Focused garage':'Garage'} · ${id}`;
      return mesh;
    }

    function buildGarageGlow(id, {levels,step,floor,walls}) {
      const bars = batch(THREE), halos = [], spill = [];
      const roof = floor(levels-1);
      for (const wall of walls) {
        const {length} = wall;
        if (length < 2.2) continue;
        garageBox(bars,wall,length/2,.16,roof+1.14,length-.8,.21,.31,0xffffff);
        for (let i=1; i<levels-1; i++) garageBox(bars,wall,length/2,-.09,floor(i)+step*.13,length-.7,.16,.18,0xffffff);
        if (length < 12) continue;
        const [x,z] = ParkingDecks.wallPoint(wall,length/2,-2.1), angle = garageYaw(wall);
        spill.push([x,GROUND_GLOW_Y,z,length*.56,7.5,angle]);
        halos.push([x,roof+1.35,z,length*.55,5.5,angle]);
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

    function buildParkedCars(id, {slots}) {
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

    function makeCarBody(color) {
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
      return art.mesh();
    }

    function makeCar(_inbound, color, spill = true) {
      const mesh = makeCarBody(color);
      const {width: w, length: d, height: h} = ParkingTraffic.CAR;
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
      for (const pool of streetCarPools.values()) pool.used = 0;
      const positions = Number.isFinite(clock) ? journeys?.at(clock) ?? [] : [];
      streetCars = positions.map(position => {
        // Paint follows trip identity, not the direction or mesh pool slot.
        const color = ParkingDecks.paintFor(position.key);
        if (!streetCarPools.has(color)) streetCarPools.set(color, {meshes:[], used:0});
        const pool = streetCarPools.get(color), i = pool.used++;
        if (!pool.meshes[i]) {
          const mesh = pool.meshes[i] = makeCar(false,color);
          mesh.name = 'Street traffic car';
          vehicles.add(mesh);
        }
        poseCar(pool.meshes[i], position, CAR_Y, true);
        return {...position,color};
      });
      for (const {meshes,used} of streetCarPools.values()) {
        for (let i=used; i<meshes.length; i++) meshes[i].visible = false;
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
        const x = (v.x + 1) * width / 2;
        let y = (1 - v.y) * height / 2;
        if (active) for (const [px,pz] of g.polygon) {
          v.set(px,g.h+4,pz).project(camera);
          y = Math.min(y,(1-v.y)*height/2);
        }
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
      const fitHeight = focused === 'hec' ? fit(g.w, g.h, g.d) * 1.26 :
        g ? Math.max(extent * 0.22, fit(g.w, g.h, g.d) * 1.59) : overview ?
        fit(overview.w,overview.h,overview.d)*1.09 :
        fit(w + unit * 2.8, top + unit * 5, d + unit * 2.8) * (aspect > 1.7 ? 1.065 : 1.11);
      viewHeight = fitHeight / zoom;
      if (focused === 'baseball-scoreboard') viewHeight = Math.max(viewHeight, (g.w + 2) / aspect);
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
        (id === 'highway' && highway) || (id === 'eola' && eola) || (id === 'arena' && arena) || (id === 'union' && campusWalk) ||
        (id === 'hec' && engineeringCenter) ||
        (id === 'boardwalk' && campusWalk) || (['baseball','baseball-scoreboard'].includes(id) && baseballPark) ||
        (id === 'surface-lot' && lotIndex>=0) || incidentFocus || walkFocus ? id : null;
      const g = focusBounds();
      zoom = 1;
      if (keys.has(focused)) {
        const {normal:[nx,nz]} = ParkingTraffic.garagePortal(g);
        yaw = Math.atan2(nx,nz) + .44;
        pitch = .70;
        zoom = 1.26;
      }
      if (focused === 'mall') { yaw = -.32; pitch = 1.10; }
      if (focused === 'union') { yaw = -.32; pitch = .83; zoom = 2.0; }
      if (focused === 'boardwalk') { yaw = -.48; pitch = .98; zoom = 2.15; }
      if (focused === 'hec') { yaw = g.yaw; pitch = .45; }
      if (focused === 'greek') { yaw = .55; pitch = .88; zoom = 1.39; }
      if (focused === 'greek-walk') { yaw = .37; pitch = .94; zoom = 2.5; }
      if (focused === 'highway') { yaw = .29; pitch = .80; zoom = 1.31; }
      if (focused === 'highway-incident') { yaw = .37; pitch = .80; zoom = 1.08; }
      if (focused === 'surface-lot') { yaw = -.24; pitch = 1.05; zoom = 2.40; }
      if (focused === 'eola') { yaw = -.19; pitch = .92; zoom = 1.28; }
      if (focused === 'scoreboard') { yaw = .08; pitch = .43; zoom = 4.7; }
      if (focused === 'arena') { yaw = -.79; pitch = 1.06; zoom = 1.7; }
      if (focused === 'baseball') { yaw = -.88; pitch = .88; zoom = 1.6; }
      if (focused === 'baseball-scoreboard') { yaw = g.yaw + .06; pitch = .22; zoom = 14; }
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
      duskLights = buildingWindows = streetPools = null;
      for (const { button } of keys.values()) button.remove();
      stadium = arena = baseballPark = null;
      engineeringCenter = null;
      mall = null;
      greek = null;
      highway = board = flag = null;
      eola = campusWalk = walkSignals = kayakers = null;
      walkClock = undefined;
      surfaceLots = null;
      streetSignals = null;
      lotIndex = -1;
      keys.clear(); streetCarPools.clear(); streetCars = [];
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
        const entries = Object.entries(campus.garages);
        [cx, cz] = worldCenter(campus, entries);
        const signals = ParkingTraffic.signalApproaches(campus,routes);
        if (signals.length) {
          streetSignals = buildStreetSignals(THREE,signals,(approach,clock)=>
            campusWalk?.walk.isProtected(approach.site) ? 'red' : ParkingTraffic.signalPhase(approach,clock));
          stage.add(streetSignals.group);
        }
        journeys = ParkingTraffic.createJourneys(routes, {
          signals,
          crossingRequested: pose=>campusWalk?.walk.blocksDeparture(pose),
          crossingBlocked: (pose,clock)=>campusWalk?.walk.blocksTraffic(pose) || surfaceModel.blocksTraffic(pose,clock) ||
            greek?.district.walk.blocksTraffic(greekWins,pose,clock),
        });
        top = Math.max(unit * 3, ...entries.map(([, g]) => g.h + unit), ...(campus.buildings || []).map((b) => b[4] + unit));
        for (const [id, g] of entries) keys.set(id, { id, g, ...labelFor(id, g) });
        if (surfaceModel.lots.length) {
          surfaceLots=ParkingSurfaceLots.build(THREE,surfaceModel,makeCar,poseCar,CAR_Y,makeCarBody(0xffffff));
          vehicles.add(surfaceLots.group);
        }
        if (campus.landmarks.arena && typeof ParkingArena !== 'undefined') {
          arena = ParkingArena.build(THREE, makeBatch, campus.landmarks.arena, corridors);
          stage.add(arena.group);
        }
        if (campus.detail) {
          const sidewalks=[...corridors,...surfaceModel.lots.flatMap(lot=>lot.driveAreas.map(area=>({area,kind:'lot'})))];
          campusWalk=ParkingCampusWalk.build(THREE,campus,ParkingSchoolCalendar.termAt,ParkingCampusMascots,{corridors:sidewalks,signals,
            acceptCrossing: crossing=>surfaceModel.crossingClear(crossing.blocks)});
          walkSignals=buildWalkSignals(THREE,campusWalk.model.crossings);
          stage.add(campusWalk.group,walkSignals.group);
        }
        buildBase(campus, entries, turnPockets);
        if (board) {
          const groundRoads = [...campus.roads,...(campus.outerStreets ?? []).flatMap(district=>district.roads)];
          highway = ParkingHighwayScene.build(THREE, batch, makeBatch, makeCar, poseCar, groundRoads);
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
          stage.add(buildWaterTower(makeBatch(),tower));
          top = Math.max(top, tower.height + unit);
        }
        if (campus.stadium) {
          const spec = campus.stadium;
          const game = ParkingStadium.build(THREE, batch, spec, environmentTint);
          stage.add(game.group);
          top = Math.max(top, spec.h + unit);
          const screen=game.scoreboard.screen.position;
          stadium = {game, bounds: {...spec, z: spec.z - 5, w: 225, d: 365},
            boardBounds:{x:spec.x+Math.sin(spec.yaw)*screen.z,z:spec.z+Math.cos(spec.yaw)*screen.z,
              w:60,d:28,h:26,targetY:screen.y}};
        }
        for (const rec of keys.values()) {
          const plan = ParkingDecks.plan(rec.id,rec.g);
          rec.normal = buildGarage(rec.id,rec.g,plan,false);
          rec.selected = buildGarage(rec.id,rec.g,plan,true);
          rec.parked = buildParkedCars(rec.id,plan);
          rec.glow = buildGarageGlow(rec.id,plan);
          rec.lights = buildGarageLights(rec.id,plan);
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
      update(nextSamples, clock, history, football, firstSeen, wins = [], basketball, walkElapsed, resetWalk, baseball) {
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
        buildingWindows?.update(clock,lighting.glow);
        if (streetPools) setSpill(streetPools, lighting.glow * .32);
        stadium?.game.update(football, lighting);
        arena?.update(basketball, clock, lighting);
        baseballPark?.update(baseball, clock, lighting, walkElapsed, resetWalk || Boolean(history));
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
        if (resetWalk || history) campusWalk?.walk.reset();
        if (history) {
          journeys?.reset();
          for (const [time, readings] of history) journeys?.add(time, readings);
        }
        if (Number.isFinite(clock)) journeys?.add(Math.floor(clock / ParkingReplay.SLOT) * ParkingReplay.SLOT, samples);
        if (campusWalk) {
          const clear=new Map();
          campusWalk.update(clock,lighting.light,walkElapsed,resetWalk,crossing=>{
            if (!ParkingTraffic.pedestrianWindow(crossing.signal,walkClock,clock)) return false;
            if (!clear.has(crossing)) clear.set(crossing,journeys.crossingClear(crossing.blocks,clock));
            return clear.get(crossing);
          });
          walkClock=clock;
          walkSignals.update(campusWalk.walk.hasWalk);
        }
        const expressway = highway?.update(clock, lighting.glow);
        eola?.update(clock,lighting.glow);
        kayakers?.update(clock,lighting.light);
        surfaceLots?.update(clock,samples);
        streetSignals?.update(clock);
        traffic(clock); invalidate();
        return expressway;
      },
      animateIncident(now) {
        if (highway?.flash(now)) invalidate();
      },
      greekStatus() { return greek?.district.state; },
      watchingBallpark() { return focused === 'baseball' || focused === 'baseball-scoreboard'; },
      debug() {
        return { renderer, scene, camera, render, focused, yaw, pitch, zoom, phase, target: target.toArray(),
          viewHeight, routes, lighting, stadium: stadium?.game, arena, baseballPark, greek, highway, eola, surfaceLots, streetSignals, campusWalk, walkSignals,
          cars: streetCars.map(car => ({...car})),
          parked: Object.fromEntries([...keys].map(([id, rec]) => [id, rec.parked])) };
      }
    };
  }

  if (typeof window !== 'undefined') window.createParkingScene = createParkingScene;
  if (typeof module !== 'undefined') module.exports = {buildStreetSignals, buildWaterTower, buildEngineeringCenter, lightingPalette, sceneryTreeScale, wheelAction, zoomAnchor};
}());
