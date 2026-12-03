/* Sidewalk trips use the shared nodes of the mapped pedestrian network. */
const ParkingCampusPaths = (() => {
  const MapData=typeof module!=='undefined'?require('./campus-pedestrian-map.js'):ParkingPedestrianMap;
  const Layout=typeof module!=='undefined'?require('./map-layout.js'):ParkingMapLayout;
  const {CAR}=typeof module!=='undefined'?require('./traffic.js'):ParkingTraffic;
  const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const box=([x,z,w,d])=>[[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];
  function bounds(points) {
    return points.reduce(([l,t,r,b],[x,z])=>[Math.min(l,x),Math.min(t,z),Math.max(r,x),Math.max(b,z)],
      [Infinity,Infinity,-Infinity,-Infinity]);
  }
  const intersects=([l,t,r,b],[x,z,u,v])=>l<u&&r>x&&t<v&&b>z;

  function buildGraph(campus,corridors) {
    const {points,walks}=MapData;
    const footprint=[...Object.values(campus.landmarks),...Object.values(campus.garages),...campus.contextBuildings,
      ...campus.buildings.map(b=>({polygon:box(b)})),
      ...[campus.detail.reflecting,campus.detail.footprints.stadium,...campus.detail.water.map(([,p])=>p)].map(polygon=>({polygon}))];
    const indexed=plans=>plans.filter(p=>p.polygon?.length).map(plan=>({plan,extent:bounds(plan.polygon)}));
    const solids=indexed(footprint), roads=indexed(corridors.map(c=>({polygon:c.area})));
    const edges=points.map(()=>[]), active=[];
    function clear(a,b,obstacles, width=2.3,extension=1.15) {
      const extent=[Math.min(a[0],b[0])-width,Math.min(a[1],b[1])-width,Math.max(a[0],b[0])+width,Math.max(a[1],b[1])+width];
      const nearby=obstacles.filter(({extent:e})=>intersects(extent,e));
      if(!nearby.length) return true;
      const band=gap(a,b)<.05 ? box([...a,width,width]) : Layout.roadArea(a,b,width,extension,campus.size);
      return nearby.every(({plan})=>Layout.buildingOverlapArea(plan,band)<.003);
    }
    for(const way of walks) for(let i=1;i<way.length;i++) {
      const a=way[i-1], b=way[i], p=points[a], q=points[b], length=gap(p,q);
      if(a===b || ![p,q].every(([x,z])=>Math.abs(x)<campus.size[0]/2-2&&Math.abs(z)<campus.size[1]/2-2)) continue;
      // Some distinct source nodes quantize to the same point. Keep their mapped
      // link, but only emit finite-length segments in the rendered walk.
      if(edges[a].some(edge=>edge.to===b)||!clear(p,q,roads)||!clear(p,q,solids)) continue;
      edges[a].push({to:b,length}); edges[b].push({to:a,length});
    }
    for(const [id,out] of edges.entries()) if(out.length) active.push(id);
    return {points,edges,active,clear,solids,roads};
  }

  function search({edges}, start, limit) {
    const queue=[{id:start,cost:0}], costs=new Map([[start,0]]), parents=new Map();
    while(queue.length) {
      queue.sort((a,b)=>b.cost-a.cost);
      const {id,cost}=queue.pop();
      if(cost!==costs.get(id)) continue;
      for(const {to,length} of edges[id]) {
        const next=cost+Math.max(length,.01);
        if(next>limit||next>=(costs.get(to)??Infinity)) continue;
        costs.set(to,next); parents.set(to,id); queue.push({id:to,cost:next});
      }
    }
    return {costs,trail(end) {
      const result=[end];
      while(result.at(-1)!==start) result.push(parents.get(result.at(-1)));
      return result.reverse();
    }};
  }

  function crossingRoutes(graph,signals,acceptCrossing) {
    const {points,edges,active,clear,solids,roads}=graph;
    const sites=new Map();
    for (const signal of signals) {
      if (!sites.has(signal.site)) sites.set(signal.site,[]);
      sites.get(signal.site).push(signal);
    }
    const result=[];
    for (const [id,site,a,b] of MapData.crossings) {
      const approaches=sites.get(site), signal=approaches?.[0];
      if (!signal) continue;
      const p=points[a],q=points[b], length=gap(p,q), dx=(q[0]-p[0])/length,dz=(q[1]-p[1])/length;
      function curb(node,side) {
        const point=points[node], usable=i=>edges[i].length && clear(points[i],points[i],roads,2.1);
        if(usable(node)) return node;
        // Account for wider schematic shoulders near a mapped curb.
        return active.filter(i=>{
          const [x,z]=points[i], u=x-point[0], v=z-point[1];
          return (u*dx+v*dz)*side>=-.1 && Math.abs(u*dz-v*dx)<5 && gap(point,points[i])<20 && usable(i);
        }).sort((i,j)=>gap(point,points[i])-gap(point,points[j]))[0];
      }
      const from=curb(a,-1), to=curb(b,1);
      if(from===undefined || to===undefined) continue;
      const A=points[from],B=points[to],span=gap(A,B);
      if (span<10 || span>55 || !clear(A,B,solids,2.9) || clear(A,B,roads)) continue;
      const ux=(B[0]-A[0])/span, uz=(B[1]-A[1])/span;
      // Include a car's complete footprint and interpolation between motion ticks.
      const clearance=1.45+Math.hypot(CAR.length,CAR.width)/2+1.45;
      const [l,t,r,bottom]=bounds([A,B,...approaches.map(({x,z})=>[x,z])]);
      const posts=[A,B].map(([x,z],i)=>{
        const side=i===0 ? 1 : -1;
        return [side,-side].map(k=>[x+k*uz*1.85-side*ux*.75,z-k*ux*1.85-side*uz*.75])
          .find(p=>clear(p,p,roads,.65) && clear(p,p,solids,.85));
      });
      const crossing={id,site,signal,a:A,b:B,span,posts,
        onRoad:(x,z)=>!clear([x,z],[x,z],roads,.45),
        blocks({x,z}) {
          if (x>=l-4 && x<=r+4 && z>=t-4 && z<=bottom+4) return true;
          const along=Math.max(0,Math.min(span,(x-A[0])*ux+(z-A[1])*uz));
          return (x-A[0]-along*ux)**2+(z-A[1]-along*uz)**2<clearance**2;
        }};
      if (!acceptCrossing(crossing)) continue;
      const approach=(start,goal)=>{
        const {costs,trail}=search(graph,start,68);
        const end=[...costs].filter(([i,len])=>len>=5 && gap(points[i],points[start])>4.5)
          .sort(([,a],[,b])=>Math.abs(a-goal)-Math.abs(b-goal))[0]?.[0];
        return end===undefined ? [] : trail(end).map(i=>points[i]).filter((p,i,pts)=>i===0||gap(p,pts[i-1])>.05);
      };
      for (const [left,right] of [[23,35],[41,24]]) {
        const before=approach(from,left), after=approach(to,right);
        if (!before.length || !after.length) continue;
        result.push({district:'Crosswalk',headway:19,from:`${site} · first sidewalk`,to:`${site} · opposite sidewalk`,
          points:[...before.reverse(),...after],crossing,crossingIndex:before.length-1});
      }
    }
    return result;
  }

  function routesFor(campus,corridors,signals=[],acceptCrossing=()=>true) {
    if(!campus?.detail || !corridors) return [];
    const graph=buildGraph(campus,corridors), {points,active}=graph;
    const routes=[];
    const nearby=(p,r)=>active.filter(id=>gap(points[id],p)<r).sort((a,b)=>gap(points[a],p)-gap(points[b],p));
    function local(district,place,{count=3,radius=65,minimum=48,maximum=205,headway=32,spacing=40}={}) {
      const anchors=[], goals=[];
      for(const start of nearby(place,radius)) {
        if(anchors.some(id=>gap(points[id],points[start])<9)) continue;
        const {costs,trail}=search(graph,start,maximum);
        const end=[...costs].filter(([id,len])=>len>=minimum && gap(points[id],points[start])>.62*len &&
          gap(points[id],place)>minimum*.64 && goals.every(goal=>gap(points[id],points[goal])>spacing))
          .sort(([a,la],[b,lb])=>Math.abs(la-(minimum+maximum)*.5)-Math.abs(lb-(minimum+maximum)*.5) || a-b)[0]?.[0];
        if(end===undefined) continue;
        anchors.push(start); goals.push(end);
        const line=trail(end).map(id=>points[id]).filter((p,i,pts)=>i===0||gap(p,pts[i-1])>.05);
        routes.push({district,headway,from:district,to:`${district} sidewalks`,points:line});
        if(anchors.length>=count) break;
      }
    }
    for (const [id,{x,z}] of Object.entries(campus.garages)) local(`Garage ${id}`,[x,z],{radius:92,spacing:27});
    local('Memory Mall',[115,-139],{count:3,radius:55,headway:22,maximum:170});
    local('Memory Mall',[190,-273],{count:3,radius:55,headway:22,maximum:180});
    local('Student Union',[31,44],{count:2,radius:40,headway:20,maximum:135});
    local('Student Union',[-39,117],{count:2,radius:40,headway:20,maximum:135});
    local('South campus',[-131,520],{count:2,headway:55});
    local('East campus',[290,328],{count:2,headway:55});
    local('North campus',[115,-354],{count:2,headway:53});
    return [...routes,...crossingRoutes(graph,signals,acceptCrossing)];
  }
  const crossingsFor=(campus,corridors,signals)=>[...new Set(
    crossingRoutes(buildGraph(campus,corridors),signals,()=>true).map(route=>route.crossing))];
  return {routesFor,buildGraph,search,crossingsFor};
})();
if (typeof module!=='undefined') module.exports=ParkingCampusPaths;
