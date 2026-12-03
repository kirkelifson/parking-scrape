/* Historical timing, illustrated players and crowds. */
'use strict';
const ParkingStadium = (() => {
  const GOLD = 0xf4c664, INK = 0x232b28, WHITE = 0xf3e8d3;
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp = t => Math.max(0, Math.min(1, t));
  const ease = t => { t = clamp(t); return t * t * (3 - 2 * t); };
  const offense = [[0, 4], [-4, 4], [4, 4], [-8, 4], [8, 4], [-19, 5], [19, 5], [-12, 7], [12, 7], [0, 12], [5, 17]];
  const defense = [[0, -2], [-5, -2], [5, -2], [-10, -2], [10, -2], [-19, -5], [19, -5], [-12, -10], [12, -10], [-3, -17], [6, -22]];
  const HOUR = 3600;
  const DAY = 24 * HOUR;
  const QUIET = {mode: 'quiet', crowd: 0, tailgate: 0, phase: 0, warmup: false};
  const recordedFinish=game=>game.final??game.linescore?.ends?.at(-1);
  const footballFormat = {arrival:180, departure:90, duration:210, capacity:45000, fallback:.72,
    warmup:35, fill:80, empty:55, weights:[1,2,3.4,4.4]};
  const arenaFormat = {arrival:65, departure:45, duration:115, capacity:9400, fallback:.30,
    warmup:22, fill:50, empty:35, weights:[1,2,3.3,4.3]};
  const formats = {'womens-basketball':arenaFormat,
    'mens-basketball':{...arenaFormat, duration:125, fallback:.55, weights:[1,2.3]}};
  const isBasketball = game => Object.hasOwn(formats, game?.sport);
  const formatFor = game => isBasketball(game) ? formats[game.sport] : footballFormat;
  const scoringWindows = new WeakMap();
  const gameTimings = new WeakMap();

  function observedScoreWindows(game) {
    if (!isBasketball(game) || !game.linescore?.scoring) return [];
    if (!scoringWindows.has(game)) {
      scoringWindows.set(game,game.linescore.scoring.map(plays=>{
        const observed = row => Number.isFinite(row[3]);
        return {first:plays?.find(observed)?.[3], last:plays?.findLast(observed)?.[3]};
      }));
    }
    return scoringWindows.get(game);
  }

  function gameWindow(game) {
    if (gameTimings.has(game)) return gameTimings.get(game);
    const kickoff = game.kickoff ?? game.scheduled;
    if (!Number.isFinite(kickoff)) return null;
    const format = formatFor(game), basketball = isBasketball(game);
    const observed = observedScoreWindows(game);
    const end = recordedFinish(game) ?? Math.max(kickoff + format.duration * 60,
      ...(game.linescore?.ends ?? []).flatMap((t,i,ends)=>Number.isFinite(t)?[t+(ends.length-1-i)*(basketball?600:900)]:[]),
      ...observed.flatMap(({last},i)=>Number.isFinite(last)?[last+60+(observed.length-1-i)*600]:[]));
    const midpoint = kickoff + (end-kickoff) * .45;
    const half = format.weights.length / 2, secondHalf = observed[half]?.first ?? end;
    const halfEnd = game.linescore?.ends?.[half-1] ??
      Math.min(secondHalf,Math.max(midpoint,observed[half-1]?.last ?? kickoff));
    const halftime = game.halftime ?? (basketball ? [halfEnd, Math.max(halfEnd,Math.min(end, secondHalf, halfEnd+900))] :
      [midpoint, kickoff + (end-kickoff) * .55]);
    const timing = {arrival:kickoff - format.arrival * 60, kickoff, halftime, end, clear:end + format.departure * 60};
    gameTimings.set(game,timing);
    return timing;
  }

  function periodLabel(index, game) {
    const regular = formatFor(game).weights.length;
    if (index < regular) return regular === 2 ? `${index+1}H` : `Q${index+1}`;
    return index === regular ? 'OT' : `OT${index-regular+1}`;
  }
  const scoreTimings = new WeakMap();

  function timeScoring(plays, start, end, duration) {
    if (!plays || end < start) return null;
    const timeline = [];
    let leftTime = start, leftClock = duration, leftIndex = -1;
    for (let i=0;i<=plays.length;i++) {
      const stamp = i===plays.length ? end : plays[i][3];
      if (!Number.isFinite(stamp) || stamp<leftTime || stamp>end) continue;
      const remaining = i===plays.length ? 0 : plays[i][0];
      // Interpolate only when a wall clock is absent. Scores themselves come from ESPN.
      for (let j=leftIndex+1;j<i;j++) {
        const [clock, home, away] = plays[j];
        const progress = leftClock>remaining ? clamp((leftClock-clock)/(leftClock-remaining)) : (j-leftIndex)/(i-leftIndex);
        timeline.push({time:mix(leftTime,stamp,progress), total:[home,away], estimated:true});
      }
      if (i<plays.length) timeline.push({time:stamp,total:plays[i].slice(1,3),estimated:false});
      leftTime=stamp; leftClock=remaining; leftIndex=i;
    }
    return timeline;
  }

  function periodTimings(game, timing, half, weights) {
    const line = game.linescore, count = line.periods.length, basketball = isBasketball(game);
    const exact = line.periods.map((_,i)=>line.ends?.[i] ?? (i===count-1 ? game.final :
      i===half-1 ? game.halftime?.[0] : null));
    const anchors = exact.map((stamp,i)=>stamp ?? (basketball && i===half-1 ? timing.halftime[0] : null));
    anchors[count-1] ??= timing.end;
    const weight = i => i<0 ? 0 : weights[i] ?? weights.at(-1)+.25*(i-weights.length+1);
    const bounds = [];
    let left = -1;
    for (let i=0;i<count;i++) {
      if (!Number.isFinite(anchors[i])) continue;
      const start=bounds[left]??timing.kickoff;
      for (let j=left+1;j<=i;j++) bounds[j]=mix(start,anchors[i],(weight(j)-weight(left))/(weight(i)-weight(left)));
      left=i;
    }
    const observed = observedScoreWindows(game);
    // Inferred period boundaries cannot swallow a recorded play on either side.
    if (observed.length) {
      const ceilings = [];
      let upper = timing.end;
      for (let i=count-2;i>=0;i--) {
        upper=Math.min(upper,anchors[i+1]??Infinity,observed[i+1]?.first??Infinity);
        ceilings[i]=upper;
      }
      for (let i=0;i<count-1;i++) {
        if (Number.isFinite(anchors[i])) continue;
        const lower=Math.max(bounds[i-1]??timing.kickoff,observed[i]?.last??-Infinity);
        if (lower<=ceilings[i]) bounds[i]=Math.max(lower,Math.min(bounds[i],ceilings[i]));
      }
    }
    const scoring = basketball ? line.scoring?.map((plays,i)=>{
      const start=i===half ? timing.halftime[1] : bounds[i-1]??timing.kickoff;
      return timeScoring(plays,start,bounds[i],i<weights.length?2400/weights.length:300);
    }) : undefined;
    return {exact,bounds,scoring};
  }

  function scoreAt(game, time) {
    if (!game || !Number.isFinite(time)) return null;
    const timing=gameWindow(game);
    const line=game?.linescore;
    if (!line?.periods?.length) {
      if (!game.completed || !game.finalScore || (timing && time < timing.end)) return null;
      return {away:game.opponent || 'OPP', periods:[], total:game.finalScore, completed:0, label:'FINAL',
        estimated:Boolean(timing && !Number.isFinite(recordedFinish(game)))};
    }
    const count=line.periods.length, weights=formatFor(game).weights, half=weights.length/2;
    const basketball = isBasketball(game);
    let completed=count, estimated=false, label='FINAL', playScore=null, periodOnly=false;
    if (timing && time < timing.kickoff) {
      completed=0;
      label='PREGAME';
    } else if (timing) {
      if (!scoreTimings.has(game)) scoreTimings.set(game,periodTimings(game,timing,half,weights));
      const {exact,bounds,scoring}=scoreTimings.get(game);
      completed=bounds.filter(end=>time>=end).length;
      estimated=completed>0&&!Number.isFinite(exact[completed-1]);
      label=completed===count?'FINAL':time>=timing.halftime[0]&&time<timing.halftime[1]&&completed===half?'HALFTIME':
        completed?`END ${periodLabel(completed-1,game)}`:basketball?'TIPOFF':'KICKOFF';
      if (basketball && completed<count && label!=='HALFTIME') {
        const active = scoring?.[completed];
        playScore = active?.findLast(play=>play.time<=time);
        if (playScore) estimated=playScore.estimated;
        periodOnly = !active;
        if (time>timing.kickoff) label=periodLabel(completed,game);
      }
    }
    const periods=line.periods.map((points,i)=>i<completed?points:null);
    const total=label==='PREGAME'?null:playScore?.total??periods.reduce(([h,a],p)=>p?[h+p[0],a+p[1]]:[h,a],[0,0]);
    return {away:line.away || 'OPP',periods,total,completed,label,estimated,periodOnly};
  }

  function dayGameBands(games, day, {gameWindow:windowFor=gameWindow, recordedFinish:finishFor=recordedFinish} = {}) {
    return games.flatMap(game => {
      const timing = windowFor(game);
      if (!timing) return game.day === day ? [{game, left:null}] : [];
      const {kickoff, end} = timing;
      if (!Number.isFinite(end) || end <= kickoff || kickoff >= day + DAY || end <= day) return [];
      const fraction = (kickoff - day) / DAY;
      return [{game, start:kickoff, end, left:clamp(fraction), right:clamp((end-day)/DAY),
        kickoff:fraction >= 0 ? fraction : null, estimated:!Number.isFinite(finishFor(game))}];
    }).sort((a,b)=>(a.start ?? Infinity)-(b.start ?? Infinity));
  }

  function archiveGameMarkers(games, first, count, coverage) {
    if (!(count > 0)) return [];
    return games.flatMap(game=>{
      const index = (game.day - first) / DAY;
      return Number.isInteger(index) && index >= 0 && index < count ?
        [{game, position:count === 1 ? .5 : index/(count-1), observed:Boolean(coverage[index])}] : [];
    });
  }

  function gameAt(games, time) {
    if (!Number.isFinite(time)) return QUIET;
    let match, priority = 0, distance = Infinity;
    for (const game of games) {
      const kickoff = game.kickoff ?? game.scheduled;
      if (!Number.isFinite(kickoff) || time < kickoff - 3 * HOUR || time > kickoff + 7.5 * HOUR) continue;
      const timing = gameWindow(game);
      const {arrival, end, clear} = timing;
      if (time < arrival) continue;
      if (time >= clear) continue;
      const rank = time < kickoff ? 1 : time >= end ? 2 : 3;
      const offset = Math.abs(time - kickoff);
      if (rank < priority || (rank === priority && offset >= distance)) continue;
      match = {game, timing}; priority = rank; distance = offset;
    }
    if (!match) return QUIET;
    const {game, timing} = match, {arrival, kickoff, halftime, end, clear} = timing;
    const format = formatFor(game), basketball = isBasketball(game);
    const capacity = game.attendance == null ? format.fallback : clamp(game.attendance / format.capacity);
    const state = {game, timing, score:scoreAt(game,time), phase:(time-kickoff)/HOUR, warmup:false, tailgate:0};
    if (time < kickoff) return {...state, mode:'pregame', warmup:time >= kickoff - format.warmup * 60,
      crowd:capacity * ease(1 + (time-kickoff)/(format.fill*60)),
      tailgate:basketball ? 0 : capacity * ease((time-arrival)/HOUR) * (1-.85*ease(1+(time-kickoff)/3000))};
    if (time >= end) return {...state, mode:'postgame', sinceFinal:time-end,
      crowd:capacity * (1-ease((time-end)/(format.empty*60))),
      tailgate:basketball ? 0 : capacity * .28 * Math.sin(Math.PI * (time-end)/(clear-end))};
    const half = time >= halftime[0] && time < halftime[1];
    return {...state, mode:half ? 'halftime' : 'play', tailgate:basketball ? 0 : capacity * .15,
      crowd:capacity * (half ? 1-.17*Math.sin(Math.PI*(time-halftime[0])/(halftime[1]-halftime[0])) : 1)};
  }

  function playAt(phase) {
    const t = phase - Math.floor(phase), reset = ease((t - .78) / .22);
    const drive = ease((t - .11) / .56) * (1 - reset);
    const chase = ease((t - .19) / .51) * (1 - reset);
    const players = [
      ...offense.map(([x, z], i) => [x + (i === 5 ? 5 : i === 6 ? -4 : i === 9 ? -3 : i % 3 - 1) * drive,
        z - (i === 5 ? 55 : i === 6 ? 38 : i === 9 ? -1 : i === 10 ? 34 : 10 + i * 1.5) * drive]),
      ...defense.map(([x, z], i) => [x + (i === 5 ? 4 : i === 6 ? -4 : i % 3 - 1) * chase,
        z + (i === 5 ? -39 : i === 6 ? -28 : i >= 7 ? -12 : 11) * chase])
    ];
    let ball;
    if (t < .29) ball = [0, 1, mix(4, 12, ease((t - .11) / .10))];
    else if (t < .49) {
      const f = (t - .29) / .20, [rx, rz] = players[5];
      ball = [mix(0, rx, f), 1.7 + 11 * Math.sin(f * Math.PI), mix(12, rz, f)];
    } else {
      const [x, z] = players[5];
      ball = [mix(x, 0, reset), mix(1.7, 1, reset), mix(z, 4, reset)];
    }
    return {players, ball};
  }

  function noise(seed) {
    seed = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
    seed = Math.imul(seed ^ (seed >>> 15), 0x846ca68b);
    return ((seed ^ (seed >>> 16)) >>> 0) / 4294967296;
  }

  function fireworksAt(state) {
    const game = state.game, basketball = isBasketball(game);
    if (state.mode !== 'postgame' || game?.completed !== true || game.result !== 'win') return null;
    // Football requires an observed finish; the arena also uses the estimated exit window.
    if (!basketball && !Number.isFinite(game.final)) return null;
    const seconds = state.sinceFinal, interval = basketball ? 420 : 360;
    if (!(seconds >= 0 && seconds < interval * (basketball ? 5 : 3))) return null;
    const bucket = Math.floor(seconds / interval);
    let seed = 2166136261;
    for (const c of String(game.id ?? game.kickoff ?? game.scheduled)) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
    seed = seed ^ Math.imul(bucket + 1, 2654435761);
    const delay = bucket === 0 ? 0 : 12 + noise(seed + 1) * 18;
    const progress = (seconds % interval - delay) / (interval - 30);
    if (progress < 0 || progress >= 1) return null;
    // The arena emitter is already above the rear roof; football uses the north end zone.
    return {seed, progress, x: mix(-21, 21, noise(seed + 2)),
      z: mix(basketball ? -12 : -88, basketball ? 3 : -76, noise(seed + 3))};
  }

  function buildFireworks(THREE, x, z) {
    const burstSize = 25;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), burstSize * 4);
    mesh.name = 'Knightmare end-zone fireworks';
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.visible = false;
    const spark = new THREE.Object3D();
    const tint = new THREE.Color();
    const palette = [0xffcc54, 0xfff1bd, 0xff9263, 0xffdd7c];

    function update(event) {
      mesh.visible = Boolean(event);
      if (!event) return;
      const {progress, seed} = event;
      let count = 0;
      function pixel(px,py,pz,size,color) {
        spark.position.set(x+px,py,z+pz);
        spark.scale.setScalar(size);
        spark.updateMatrix();
        mesh.setMatrixAt(count, spark.matrix);
        mesh.setColorAt(count++, tint.setHex(color));
      }
      for (let volley = 0; volley < 2; volley++) {
        const age = (progress - volley * .26) / .74;
        if (age < 0 || age >= 1) continue;
        const offset = seed + volley * 139;
        const bx = event.x + volley * (event.x > 0 ? -25 : 25), bz = event.z - volley * 5;
        const apex = mix(60,83,noise(offset + 4));
        if (age < .24) {
          const y = mix(21,apex,ease(age / .24));
          for (let i = 0; i < 4; i++) pixel(bx,y-i*2.9,bz,3.5-i*.58,palette[i === 0 ? 1 : 0]);
          continue;
        }
        const t = (age-.24)/.76;
        const radius = 32 * (1 - Math.pow(1-t, 2));
        for (let i = 0; i < burstSize; i++) {
          const angle = i * 2.3999632 + noise(offset+5) * 6.28;
          const vertical = 1 - (i+.5) * 2 / burstSize;
          const horizontal = Math.sqrt(1-vertical*vertical);
          const energy = .59 + noise(offset+i*13+7)*.45;
          const size = (3.1 + 2.8 * noise(offset+i*17+8)) * (1-t);
          if (size < .65) continue;
          pixel(bx+Math.cos(angle)*horizontal*radius*energy,apex+vertical*radius*energy-24*t*t,
            bz+Math.sin(angle)*horizontal*radius*energy,size,palette[(i+volley*2)%palette.length]);
        }
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return {mesh, update};
  }

  const LED_FONT = {
    '0':[7,5,5,5,7], '1':[2,6,2,2,7], '2':[7,1,7,4,7], '3':[7,1,7,1,7], '4':[5,5,7,1,1],
    '5':[7,4,7,1,7], '6':[7,4,7,5,7], '7':[7,1,2,2,2], '8':[7,5,7,5,7], '9':[7,5,7,1,7],
    A:[2,5,7,5,5], B:[6,5,6,5,6], C:[7,4,4,4,7], D:[6,5,5,5,6], E:[7,4,6,4,7], F:[7,4,6,4,4],
    G:[7,4,5,5,7], H:[5,5,7,5,5], I:[7,2,2,2,7], J:[1,1,1,5,7], K:[5,5,6,5,5], L:[4,4,4,4,7],
    M:[5,7,7,5,5], N:[5,7,7,7,5], O:[2,5,5,5,2], P:[6,5,6,4,4], Q:[7,5,5,7,1], R:[6,5,6,5,5],
    S:[7,4,7,1,7], T:[7,2,2,2,2], U:[5,5,5,5,7], V:[5,5,5,5,2], W:[5,5,7,7,5], X:[5,5,2,5,5],
    Y:[5,5,2,2,2], Z:[7,1,2,4,7], '-':[0,0,7,0,0]
  };
  function buildScoreboard(THREE) {
    const width=216,height=92,pixels=new Uint8Array(width*height*4);
    const texture=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat);
    texture.magFilter=texture.minFilter=THREE.NearestFilter;
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(42,18),new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
    screen.position.set(0,33,-101.65);
    screen.name='Bounce House LED scoreboard';
    function rect(x,y,w,h,color) {
      for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) {
        if(i<0||i>=width||j<0||j>=height) continue;
        const p=((height-1-j)*width+i)*4;
        pixels[p]=color>>16; pixels[p+1]=color>>8; pixels[p+2]=color; pixels[p+3]=255;
      }
    }
    function text(value,x,y,scale,color) {
      value=String(value).toUpperCase();
      x=Math.round(x-(value.length*4-1)*scale/2);
      for(const c of value) {
        LED_FONT[c]?.forEach((row,j)=>{
          for(let i=0;i<3;i++) if(row&(4>>i)) rect(x+i*scale,y+j*scale,scale,scale,color);
        });
        x+=4*scale;
      }
    }
    let previous;
    function update(score, hasGame) {
      const key=JSON.stringify([score,hasGame]);
      if (key===previous) return;
      previous=key;
      rect(0,0,width,height,0x101a1a);
      rect(0,0,width,17,0x2c2620);
      rect(0,16,width,1,0x7d5d29);
      rect(0,68,width,1,0x5e573b);
      text('ACRISURE BOUNCE HOUSE',108,4,2,GOLD);
      if (!score) {
        text(hasGame?'SCORE UNAVAILABLE':'UCF KNIGHTS',108,34,3,GOLD);
        text(hasGame?'HISTORICAL REPLAY':'ORLANDO FL',108,60,2,WHITE);
      } else {
        text('UCF',46,23,3,GOLD);
        text(score.away.slice(0,5),170,23,3,WHITE);
        text(score.total?.[0]??'-',46,40,5,GOLD);
        text(score.total?.[1]??'-',170,40,5,WHITE);
        text(score.label,108,45,score.label.length>7?1:2,WHITE);
        if(score.estimated) text('TIMING EST',108,58,1,0xd6ab65);
        const offset=Math.max(0,score.periods.length-8), visible=score.periods.slice(offset);
        text('UCF',18,79,1,GOLD);
        text(score.away.slice(0,5),18,86,1,WHITE);
        visible.forEach((points,i)=>{
          const x=45+Math.round((i+.5)*163/visible.length);
          text(periodLabel(offset+i),x,72,1,0xd6ab65);
          text(points?.[0]??'-',x,79,1,GOLD);
          text(points?.[1]??'-',x,86,1,WHITE);
        });
      }
      texture.needsUpdate=true;
    }
    return {screen,update};
  }

  function build(THREE, batch, spec, ambient={value:new THREE.Color(1,1,1)}) {
    const {w,d,tailgates} = spec;
    const group = new THREE.Group();
    group.name = 'Acrisure Bounce House';
    const bowl = new THREE.Group();
    bowl.name = 'Mapped stadium bowl and pitch';
    bowl.position.set(spec.x,0,spec.z);
    bowl.rotation.y = spec.yaw;
    group.add(bowl);
    const fieldTint={value:ambient.value.clone()}, seatsTint={value:ambient.value.clone()};
    const fieldLight=new THREE.Color(1.02,1.04,1.06), seatsLight=new THREE.Color(.80,.83,.89);
    const art=batch(THREE,ambient), field=batch(THREE,fieldTint), tiers=batch(THREE,seatsTint);
    const seats=batch(THREE,seatsTint), lamps=batch(THREE);
    const turf=field.box, {quad} = art;
    const {box} = art, seated = seats.box;
    const seating = [];
    const loop = (a, b, c) => [[-a+c,-b], [a-c,-b], [a,-b+c], [a,b-c],
      [a-c,b], [-a+c,b], [-a,b-c], [-a,-b+c]];
    const crowd = [GOLD, GOLD, 0xecad3c, WHITE, INK, INK, 0x627873, 0x71604b, 0xf2d397];
    const pick = n => crowd[(Math.imul(n + 1, 2654435761) >>> 0) % crowd.length];
    const person = (put, px, y, pz, color, size = 1) => {
      put(px, y, pz, 1.12 * size, .62 * size, .86 * size, 0x293130);
      put(px, y + .59 * size, pz, 1.36 * size, 1.27 * size, .94 * size, color);
      put(px, y + 1.86 * size, pz, .84 * size, .70 * size, .80 * size, 0xd5a887);
    };
    const y = 1.3, line = y + .19, fieldWidth = 48.8;
    box(0, .09, 0, 70, y-.09, 124, 0x63736a);
    turf(0, y, 0, 70, .17, 124, 0x3d925a);
    for (let i = -5; i < 5; i++) turf(0, y + .17, i * 9.144 + 4.572, fieldWidth, .015, 9.144, i % 2 === 0 ? 0x4aa362 : 0x438e53);
    turf(0, y + .17, -50.292, fieldWidth, .018, 9.144, INK);
    turf(0, y + .17, 50.292, fieldWidth, .018, 9.144, INK);
    for (const side of [-1, 1]) {
      turf(side * fieldWidth/2, line, 0, .65, .03, 109.728, WHITE);
      turf(0, line, side * 54.864, fieldWidth, .03, .70, WHITE);
      turf(0, line, side * 50, 26, .04, 2.3, GOLD);
      turf(0, 0, side * 56.5, .70, 7.5, .70, GOLD);
      turf(0, 7.5, side * 56.5, 7.25, .44, .45, GOLD);
      for (const p of [-3.6, 3.6]) turf(p, 7.5, side * 56.5, .44, 5, .44, GOLD);
    }
    for (let i = -5; i <= 5; i++) {
      turf(0, line, i * 9.144, fieldWidth, .03, i === 0 ? .72 : .42, WHITE);
      if (i < 5) for (let yard = 1; yard < 5; yard++) for (const side of [-1, 1]) {
        turf(side * 8, line, i * 9.144 + yard * 1.8288, 1.05, .03, .37, WHITE);
      }
    }
    turf(0, line + .04, 0, 7.8, .03, 5.3, INK);
    turf(0, line + .08, 0, 5.3, .02, 2.5, GOLD);

    // Seven chamfered tiers leave the whole field visible from above.
    let inner = loop(33, 60, 9), base = y;
    for (let tier = 0; tier < 7; tier++) {
      const outer = loop(mix(40,w*.458,tier/6), mix(67,d*.499,tier/6), 12 + tier * 2.3);
      const top = 3.3 + tier * 3.2;
      const v = (p, h) => [p[0], h, p[1]];
      for (let i = 0; i < 8; i++) {
        const j = (i + 1) % 8;
        tiers.quad(v(inner[i], base), v(inner[j], base), v(inner[j], top), v(inner[i], top), 0x4b584f);
        tiers.quad(v(outer[i], top), v(inner[i], top), v(inner[j], top), v(outer[j], top), tier % 2 ? 0x7c847b : 0x66736b);
        const a = outer[i].map((val, k) => mix(val, inner[i][k], .47));
        const b = outer[j].map((val, k) => mix(val, inner[j][k], .47));
        const count = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4.7);
        for (let p = 1; p < count; p++) {
          if ((p + tier * 3 + i) % 9 === 0 || (p % 13) === 0) continue;
          const f = p / count;
          const seed = p + i * 83 + tier * 311;
          seating.push({rank: Math.imul(seed + 1, 1597334677) >>> 0,
            args: [mix(a[0], b[0], f), top, mix(a[1], b[1], f), pick(seed), 1.24]});
        }
        if (tier === 6) quad(v(outer[i], 0), v(outer[i], top), v(outer[j], top), v(outer[j], 0), 0x394744);
      }
      inner = outer; base = top;
    }
    // West-side Roth Tower and north-end scoreboard.
    box(-86, 0, 0, 18, 35, 96, 0xaaa99a);
    for (let k = 0; k < 3; k++) box(-86, 19+k*5, 0, 19, 2.5, 92, 0x354a4b);
    box(-86, 35, 0, 19.3, 1.9, 98, 0xc5c0a8);
    for(const x of [-17,17]) box(x,19,-104,2.4,9,4.4,0x858a7f);
    box(0, 23, -104, 44, 20, 4.5, INK);
    box(0, 42, -104, 44.6, .85, 4.9, 0xb89955);
    const scoreboard=buildScoreboard(THREE);
    bowl.add(scoreboard.screen);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x=sx*74,z=sz*77, yaw=Math.atan2(-x,-z);
      const fx=Math.sin(yaw), fz=Math.cos(yaw);
      box(x,18,z,1.6,22,1.6,0xb4c5b9);
      box(x,38.7,z,12.4,4.1,1.7,0x60726e,yaw);
      for (let row=0;row<2;row++) for (let col=0;col<6;col++) {
        const along=(col-2.5)*1.94, px=x+along*fz+.91*fx, pz=z-along*fx+.91*fz;
        const h=39.16+row*1.69;
        box(px,h,pz,1.67,1.42,.36,0x8b9998,yaw);
        lamps.box(px+.20*fx,h+.10,pz+.20*fz,1.49,1.22,.08,0xebf7ff,yaw);
      }
    }
    const lenses=lamps.mesh();
    lenses.name='Stadium floodlight lenses';
    lenses.material.transparent=true;
    lenses.material.depthWrite=false;
    lenses.renderOrder=2;
    const pitch=field.mesh(), terraces=tiers.mesh();
    pitch.name='Football field and markings';
    terraces.name='Stadium seating tiers';
    bowl.add(pitch,terraces,lenses);

    for (const seat of seating.sort((a,b) => a.rank - b.rank)) person(seated, ...seat.args);
    const stands = seats.mesh();
    stands.name = 'Stadium fans';
    const crowdStride = stands.geometry.attributes.position.count / seating.length;
    bowl.add(stands);

    const moving = [];
    for (const [i, [tx, tz]] of tailgates.entries()) {
      const px = tx, pz = tz;
      const setup = batch(THREE,ambient);
      const booth = setup.box;
      for (const side of [-1, 1]) {
        const cx = px + side * 6.8, cz = pz - 3;
        const color = i % 3 === 0 ? (side > 0 ? GOLD : WHITE) : (side < 0 ? GOLD : INK);
        for (const dx of [-4.8, 4.8]) for (const dz of [-4.5, 4.5]) booth(cx+dx, .31, cz+dz, .48, 4, .48, WHITE);
        booth(cx, 4.1, cz, 10.9, .58, 10.3, color);
        booth(cx, 4.68, cz, 8.1, .8, 7.6, color);
        booth(cx, 5.48, cz, 5.2, .62, 4.8, color);
        booth(cx, 1.2, cz+1, 5, .4, 2.8, 0x8d7857);
      }
      booth(px - 10, .34, pz + 7, 2.2, 1.7, 2.2, 0x373e3a);
      for (let j = 0; j < 5; j++) person(booth, px - 6 + j * 2.8, .3, pz + 4.4 + (j % 2) * 2.6, pick(j + i * 9), 1.22);
      const fan = batch(THREE,ambient);
      person(fan.box, 0, 0, 0, pick(i + 24), 1.42);
      const tents=setup.mesh();
      tents.name=`Tailgate tents · ${i+1}`;
      tents.position.y=-.25;
      moving.push({x: tx - 7, z: tz + 9, mesh: fan.mesh(), setup: tents});
    }
    const exterior=art.mesh();
    exterior.name='Stadium exterior';
    bowl.add(exterior);
    group.add(...moving.flatMap(p => [p.mesh, p.setup]));
    const players = [...offense, ...defense].map((_, i) => {
      const p = batch(THREE,fieldTint);
      person(p.box, 0, 0, 0, i < 11 ? GOLD : 0xe5f3ff, 1.38);
      p.box(0, 2.54, 0, 1.23, .97, 1.30, i < 11 ? INK : 0x416d99);
      const mesh = p.mesh(); bowl.add(mesh); return mesh;
    });
    const football = batch(THREE,fieldTint);
    football.box(0, 0, 0, 1.35, .68, .77, 0xdb783b);
    football.box(0, .68, 0, .63, .08, .25, WHITE);
    const ball = football.mesh(); bowl.add(ball);
    const fireworks = buildFireworks(THREE, 0, 0);
    bowl.add(fireworks.mesh);
    function update(state = QUIET, lighting={}) {
      const {phase, mode, warmup, crowd, tailgate} = state;
      // The venue batches are unlit; mix floodlight color only into surfaces inside the bowl.
      const power=state.game && mode!=='quiet' ? ease(lighting.glow ?? 0) : 0;
      fieldTint.value.copy(ambient.value).lerp(fieldLight,power);
      seatsTint.value.copy(ambient.value).lerp(seatsLight,power);
      lenses.visible=power>.02;
      lenses.material.opacity=power;
      scoreboard.update(state.score, Boolean(state.game));
      fireworks.update(fireworksAt(state));
      const count = Math.round(crowd * seating.length);
      stands.visible = count > 0;
      stands.geometry.setDrawRange(0, count * crowdStride);
      ball.visible = mode === 'play';
      const play = ball.visible ? playAt(phase) : null;
      for (const [i, player] of players.entries()) {
        player.visible = Boolean(play) || warmup;
        if (!player.visible) continue;
        const [px, pz] = play ? play.players[i] : [(i % 11 - 5) * 3.4, i < 11 ? 28 : -28];
        const jog = warmup ? Math.sin(phase * 28 + i * .6) * 3 : 0;
        player.position.set(px, line + .1, pz + jog);
      }
      if (play) {
        ball.position.set(play.ball[0], line + play.ball[1], play.ball[2]);
        ball.rotation.y = phase * 18;
      }
      for (const [i, fan] of moving.entries()) {
        fan.mesh.visible = fan.setup.visible = i < Math.round(tailgate * moving.length);
        if (!fan.mesh.visible) continue;
        const t = phase * Math.PI * 2 + i * 1.84;
        fan.mesh.position.set(fan.x + 4 * Math.sin(t), .08 + .13 * Math.abs(Math.sin(t * 5)), fan.z + 1.8 * Math.cos(t));
      }
    }
    update();
    return {group, bowl, update, players, ball, stands, scoreboard, fireworks: fireworks.mesh, tailgates: moving.length};
  }
  return {build, playAt, gameWindow, gameAt, scoreAt, periodLabel, recordedFinish, isBasketball,
    fireworksAt, buildFireworks, dayGameBands, archiveGameMarkers};
})();
if (typeof module !== 'undefined') module.exports = ParkingStadium;
