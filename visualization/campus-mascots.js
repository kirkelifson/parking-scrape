/* Small, faceted mascot figures for campus walkers. Models face local +Z. */
'use strict';
const ParkingCampusMascots = (() => {
  // One vertex-colored mesh per rigid part; baked face shading matches the map's unlit art.
  function painter(THREE, material) {
    const cube = new THREE.BoxGeometry(1,1,1);
    const round = new THREE.SphereGeometry(1,10,7);
    return () => {
      const positions = [], colors = [];
      const a = new THREE.Vector3(), b = a.clone(), c = a.clone(), normal = a.clone();
      const edge = a.clone(), tint = new THREE.Color();
      function triangle() {
        edge.subVectors(b,a);
        normal.subVectors(c,a).crossVectors(edge,normal).normalize();
        const shade = .77 + .23 * Math.max(0,normal.x * -.35 + normal.y * .80 + normal.z * .47);
        for (const p of [a,b,c]) {
          positions.push(p.x,p.y,p.z);
          colors.push(tint.r*shade,tint.g*shade,tint.b*shade);
        }
      }
      function shape(geometry,color,x,y,z,w,h,d,roll=0) {
        const p = geometry.getAttribute('position'), index = geometry.index;
        const co = Math.cos(roll), si = Math.sin(roll);
        function vertex(out,i) {
          const u = p.getX(i)*w, v = p.getY(i)*h;
          out.set(x+u*co-v*si,y+u*si+v*co,z+p.getZ(i)*d);
        }
        tint.setHex(color);
        for (let i=0;i<index.count;i+=3) {
          vertex(a,index.getX(i)); vertex(b,index.getX(i+1)); vertex(c,index.getX(i+2));
          triangle();
        }
      }
      // A sculpted marking or plate with its front surface defined in XYZ.
      function panel(points,color) {
        tint.setHex(color);
        const outline = points.map(([x,y])=>new THREE.Vector2(x,y));
        for (const [i,j,k] of THREE.ShapeUtils.triangulateShape(outline,[])) {
          a.fromArray(points[i]); b.fromArray(points[j]); c.fromArray(points[k]);
          triangle();
        }
      }
      function mesh() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
        geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
        return new THREE.Mesh(geometry,material);
      }
      return {box: (...args)=>shape(cube,...args), facet: (...args)=>shape(round,...args), panel, mesh};
    };
  }

  function knightro(body, limb) {
    const gold = 0xe5ad42, bright = 0xf4c95f, bronze = 0xb87b28;
    const black = 0x17181d, eye = 0xf6f5ee;
    const {box, facet, panel} = body;
    facet(black,0,1.39,0,.63,.42,.39);
    facet(gold,0,2.30,0,.84,.76,.48);
    box(bronze,0,1.68,.05,1.10,.23,.78);
    box(bright,0,1.73,.46,.37,.18,.065);
    // The chest ridge and raised neck separate the head and breastplate at a distance.
    panel([[-.49,2.47,.413],[0,2.25,.503],[.49,2.47,.413],[0,2.38,.509]],bright);
    box(black,0,2.93,0,.61,.44,.57);
    facet(gold,0,3.68,-.03,.65,.61,.57);
    facet(black,0,4.36,-.19,.19,.37,.49,-.09);
    facet(black,0,4.15,-.46,.16,.29,.30);
    // Each half of the mask shares one sloping plane. Its markings sit just
    // ahead of that plane so they don't break up as the camera orbits.
    for (const side of [-1,1]) {
      const face = (points,color,raise=0)=>panel(points.map(([x,y])=>[side*x,y,.67-.44*x+raise]),color);
      face([[0,3.93],[.52,4.01],[.54,3.73],[.46,3.30],[.30,3.09],[0,3.00]],black);
      panel([[0,4.245,.16],[side*.26,4.14,.18],[side*.52,4.01,.450],[0,3.93,.679]],bright);
      face([[.10,3.84],[.34,3.945],[.38,3.825]],eye,.019);
      face([[0,3.71],[.54,3.74],[.53,3.59],[0,3.602]],bright,.024);
      face([[0,3.682],[.077,3.683],[.070,3.028],[0,3.00]],gold,.029);
      face([[.073,3.32],[.52,3.51],[.47,3.39],[.071,3.22]],gold,.024);
      face([[.067,3.15],[.47,3.36],[.45,3.29],[.31,3.08],[.067,3.015]],gold,.024);
      panel([[side*.54,3.74,.452],[side*.604,3.67,.24],[side*.53,3.34,.27],
        [side*.45,3.29,.495]],gold);
      facet(bright,side*.594,3.71,.01,.105,.18,.166);
      const arm = limb(side*.87,2.70,0,side,'arm');
      arm.box(black,side*.10,-.44,0,.40,.88,.43);
      arm.facet(bright,side*.08,.02,0,.42,.31,.49,side*.20);
      arm.box(gold,side*.13,-.65,.04,.44,.54,.51,side*.10);
      arm.facet(bronze,side*.16,-1.00,.08,.21,.22,.24);
      const leg = limb(side*.36,1.38,0,side,'leg');
      leg.box(black,0,-.48,0,.51,1.02,.49);
      leg.box(gold,0,-.89,.09,.42,.57,.43);
      leg.box(bright,0,-.81,.313,.33,.22,.08);
      leg.box(gold,0,-1.215,.15,.51,.33,.75);
    }
  }

  function citronaut(body, limb) {
    const orange = 0xf38424, peel = 0xe56a22, pith = 0xf1f0ea, rubber = 0x232529;
    const leaf = 0x4a8a43, cap = 0x679544, lime = 0xb4ca64, ink = 0x333e24;
    const {facet,panel} = body;
    facet(orange,0,1.78,0,1.16,1.22,.88);
    // The white breadbox-style helmet frames the face; the green insert is above the brow.
    facet(pith,0,3.68,-.07,.76,.78,.67);
    facet(cap,0,4.02,.21,.56,.43,.51);
    facet(lime,0,3.54,.37,.51,.46,.41);
    panel([[-.59,3.87,.45],[-.34,3.94,.637],[0,4.03,.726],[.34,3.94,.637],[.59,3.87,.45],
      [.52,3.79,.49],[.30,3.845,.695],[0,3.925,.766],[-.30,3.845,.695],[-.52,3.79,.49]],pith);
    facet(0xc4d879,0,3.52,.753,.105,.079,.11);
    panel([[-.254,3.461,.698],[0,3.382,.786],[.254,3.461,.698],[.178,3.302,.687],
      [0,3.258,.714],[-.178,3.302,.687]],ink);
    panel([[-.191,3.436,.737],[0,3.384,.796],[.191,3.436,.737],[.115,3.355,.753],
      [0,3.333,.771],[-.115,3.355,.753]],pith);
    for (const side of [-1,1]) {
      facet(leaf,side*.39,2.94,.44,.53,.146,.30,side*.18);
      facet(pith,side*.192,3.677,.737,.115,.14,.06);
      facet(ink,side*.178,3.678,.788,.061,.10,.025);
      const arm = limb(side*.99,2.22,0,side,'arm');
      arm.facet(peel,side*.11,-.28,0,.225,.48,.25,side*.34);
      arm.facet(orange,side*.24,-.68,.09,.22,.22,.25);
      const leg = limb(side*.38,.92,0,side,'leg');
      leg.box(rubber,0,-.33,0,.47,.78,.42);
      leg.box(pith,0,-.79,.14,.45,.26,.70);
      leg.facet(pith,0,-.70,.23,.218,.17,.31);
    }
    facet(0x629b43,0,2.92,.63,.18,.14,.16);
  }

  function build(THREE,kind) {
    if (kind!=='knightro' && kind!=='citronaut') throw new RangeError(`Unknown campus mascot: ${kind}`);
    const group = new THREE.Group();
    group.name = kind;
    const material = new THREE.MeshBasicMaterial({vertexColors:true});
    const paint = painter(THREE,material), body = paint(), parts = [];
    function limb(x,y,z,side,role) {
      const pivot = new THREE.Group(), art = paint();
      pivot.position.set(x,y,z);
      parts.push({pivot,art,side,leg:role==='leg'});
      group.add(pivot);
      return art;
    }
    (kind==='knightro' ? knightro : citronaut)(body,limb);
    group.add(body.mesh());
    const limbs = parts.map(({pivot,art,side,leg})=>{
      const mesh = art.mesh();
      if (leg) mesh.geometry.computeBoundingBox();
      pivot.add(mesh);
      return {pivot,side,leg,bounds:mesh.geometry.boundingBox,restY:pivot.position.y};
    });
    // Stride is in cycles for deterministic seeking; light is daylight from 0 to 1.
    function update(stride=0, light=1) {
      const step = Math.sin(stride*Math.PI*2);
      for (const {pivot,side,leg,restY,bounds} of limbs) {
        const angle = side*step*(leg ? .28 : -.23);
        pivot.rotation.x = angle;
        if (leg) {
          const {min,max} = bounds;
          // Keep the swinging sole above the path without moving the group origin.
          pivot.position.y = Math.max(restY,-min.y*Math.cos(angle) + (angle>=0 ? max.z : min.z)*Math.sin(angle));
        }
      }
      const day = Math.max(0,Math.min(1,light));
      material.color.setRGB(.53+.47*day,.63+.37*day,.80+.20*day);
    }
    return {group,update};
  }
  return {build};
})();
if (typeof module!=='undefined') module.exports=ParkingCampusMascots;
