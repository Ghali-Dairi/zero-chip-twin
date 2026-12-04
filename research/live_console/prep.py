import cadquery as cq, numpy as np, json, math, time, sys, heapq, random
sys.path.insert(0,'/home/claude/zc/hd')
t0=time.time()
V=cq.Vector
# ---- rebuild the detailed head (same parameters as hd/head2.py) ----
CYL=[-82.0,0.0,82.0]; TILT=12.0; SX=17.0; SY=17.0
BOLTS=[(x,y) for x in (-123.0,-41.0,41.0,123.0) for y in (-46.0,46.0)]
PORTS=[(x,y) for x in (-123.0,-41.0,41.0,123.0) for y in (-64.0,64.0)]
def zc(x,y,r,z0,z1): return cq.Workplane("XY").workplane(offset=z0).center(x,y).circle(r).extrude(z1-z0)
def rod(p0,p1,r):
    p0=V(*p0);p1=V(*p1);d=p1-p0
    return cq.Workplane("XY").add(cq.Solid.makeCylinder(r,d.Length,p0,d.normalized()))
def ball(p,r): return cq.Workplane("XY").add(cq.Solid.makeSphere(r,V(*p)))
def axis(side):
    a=math.radians(TILT); return V(0,side*math.sin(a),math.cos(a))
def valve_pts(x,side,sx):
    seat=V(x+sx,side*SY,5.0); ax=axis(side); elbow=seat+ax*26
    return seat,ax,elbow,V(x,side*100.0,58.0 if side<0 else 50.0)
def gas_side(x,grow=0.0):
    out=[]
    for side,rt in ((-1,13.0),(1,11.0)):
        for sx in (-SX,SX):
            seat,ax,elbow,exitp=valve_pts(x,side,sx)
            out+=[rod((seat-ax*3).toTuple(),elbow.toTuple(),rt+grow),ball(elbow.toTuple(),rt+grow),rod(elbow.toTuple(),exitp.toTuple(),rt+grow)]
    return out
low=cq.Workplane("XY").workplane(offset=20).center(0,6).box(300,152,30,centered=(True,True,False)).edges("|Z").fillet(12)
up =cq.Workplane("XY").workplane(offset=49).center(0,45).box(300,74,29,centered=(True,True,False)).edges("|Z").fillet(10)
fluid=low.union(up)
for x in CYL:
    fluid=fluid.cut(zc(x,0,19,15,90))
    for s in gas_side(x,5.0): fluid=fluid.cut(s)
    for side in (-1,1):
        for sx in (-SX,SX):
            seat,ax,elbow,exitp=valve_pts(x,side,sx); fluid=fluid.cut(rod(seat.toTuple(),(seat+ax*95).toTuple(),9.5))
for (x,y) in BOLTS: fluid=fluid.cut(zc(x,y,12.5,10,90))
for (x,y) in PORTS: fluid=fluid.union(zc(x,y,5.5,0,21))
fluid=fluid.union(rod((138,34,50),(171,34,50),14))
body=cq.Workplane("XY").box(330,190,128,centered=(True,True,False)).edges("|Z").fillet(10)
body=body.union(rod((164,34,50),(171,34,50),26))
body=body.cut(cq.Workplane("XY").workplane(offset=108).box(306,166,30,centered=(True,True,False)).edges("|Z").fillet(8))
for x in (-123.0,-41.0,41.0,123.0): body=body.union(cq.Workplane("XY").workplane(offset=106).center(x,0).box(20,170,22,centered=(True,True,False)))
for y in (-40.0,40.0): body=body.cut(rod((-170,y,128),(170,y,128),13))
body=body.cut(fluid)
for x in CYL:
    roof=cq.Workplane("YZ").workplane(offset=x-45).polyline([(-40,-1),(40,-1),(40,2.5),(0,13),(-40,2.5)]).close().extrude(90)
    body=body.cut(zc(x,0,37.5,-1,14).intersect(roof)).cut(zc(x,0,6,8,42)).cut(zc(x,0,12,40,130))
    for s in gas_side(x): body=body.cut(s)
    for side in (-1,1):
        for sx in (-SX,SX):
            seat,ax,elbow,exitp=valve_pts(x,side,sx)
            body=body.cut(rod(seat.toTuple(),(seat+ax*130).toTuple(),3.0)).cut(rod((seat+ax*84).toTuple(),(seat+ax*130).toTuple(),14.5))
for (x,y) in BOLTS: body=body.cut(zc(x,y,5.5,-1,130)).cut(zc(x,y,10.5,100,130))
print('cad',round(time.time()-t0),flush=True)
# machining attitude: fire deck up.  sim coords x'=x, y'=-y, z'=128-z  (rotate 180 deg about x, lift)
flip=lambda w: w.rotate((0,0,0),(1,0,0),180).translate((0,0,128))
bodyF=flip(body); fluidF=flip(fluid)
CUTY=-64.0
keep=cq.Workplane("XY").box(700,500,500,centered=(True,False,True)).translate((0,CUTY,0))     # y' >= CUTY
for n,p in {'head_cut':bodyF.intersect(keep),'head_full':bodyF,'fluid_cut':fluidF.intersect(keep),'fluid_full':fluidF}.items():
    cq.exporters.export(p,n+'.stl',tolerance=0.22,angularTolerance=0.3)
cq.exporters.export(fluid,'fluid_cad.stl',tolerance=0.2,angularTolerance=0.3)
print('export',round(time.time()-t0),flush=True)
# ---- voxel model of the jacket for flow paths and chip sink paths ----
import trimesh
m=trimesh.load('fluid_cad.stl'); P=3.0
lo=m.bounds[0]-P; hi=m.bounds[1]+P
gx=np.arange(lo[0],hi[0],P); gy=np.arange(lo[1],hi[1],P); gz=np.arange(lo[2],hi[2],P)
G=np.stack(np.meshgrid(gx,gy,gz,indexing='ij'),-1).reshape(-1,3)
ins=m.contains(G).reshape(len(gx),len(gy),len(gz)); print('voxels inside',int(ins.sum()),round(time.time()-t0),flush=True)
def vox(p): return tuple(int(round((p[i]-[gx,gy,gz][i][0])/P)) for i in range(3))
def pos(v): return (float(gx[v[0]]),float(gy[v[1]]),float(gz[v[2]]))
def nearest_inside(p):
    v=np.array(vox(p)); idx=np.argwhere(ins); d=((idx-v)**2).sum(1); return tuple(int(k) for k in idx[d.argmin()])
N26=[(a,b,c) for a in (-1,0,1) for b in (-1,0,1) for c in (-1,0,1) if (a,b,c)!=(0,0,0)]
def dijkstra(src):
    dist={src:0.0}; prev={}; pq=[(0.0,src)]
    while pq:
        d,u=heapq.heappop(pq)
        if d>dist[u]: continue
        for n in N26:
            w=(u[0]+n[0],u[1]+n[1],u[2]+n[2])
            if not (0<=w[0]<ins.shape[0] and 0<=w[1]<ins.shape[1] and 0<=w[2]<ins.shape[2]) or not ins[w]: continue
            nd=d+math.sqrt(n[0]**2+n[1]**2+n[2]**2)
            if nd<dist.get(w,1e18): dist[w]=nd; prev[w]=u; heapq.heappush(pq,(nd,w))
    return dist,prev
def smooth(pts,it=2):
    pts=[np.array(p,float) for p in pts]
    for _ in range(it):
        q=[pts[0]]
        for a,b in zip(pts[:-1],pts[1:]): q+=[0.75*a+0.25*b,0.25*a+0.75*b]
        q.append(pts[-1]); pts=q
    return pts
F=lambda p:[round(float(p[0]),1),round(float(-p[1]),1),round(float(128-p[2]),1)]
src=nearest_inside((146,34,50)); dist,prev=dijkstra(src)
flow=[]; sink=[]; rnd=random.Random(3)
for (px,py) in PORTS:
    tgt=nearest_inside((px,py,19)); path=[tgt]
    while path[-1]!=src: path.append(prev[path[-1]])
    path=[pos(v) for v in path[::-1]][::3]+[pos(tgt)]
    pts=[(176,34,50),(150,34,50)]+path+[(px,py,14),(px,py,-2)]
    flow.append([F(p) for p in smooth(pts)[::2]])
    # chips: gravity in the machining attitude points to +z (CAD); walk down through the voxels
    paths=[]
    for k in range(18):
        v=tgt; tr=[(px,py,0),(px,py,16),pos(v)]; lateral=0
        for step in range(160):
            down=(v[0],v[1],v[2]+1)
            if down[2]<ins.shape[2] and ins[down]: v=down; tr.append(pos(v)); continue
            cand=[(v[0]+a,v[1]+b,v[2]+1) for a in (-1,0,1) for b in (-1,0,1) if (a,b)!=(0,0)]
            cand=[c for c in cand if 0<=c[0]<ins.shape[0] and 0<=c[1]<ins.shape[1] and c[2]<ins.shape[2] and ins[c] and ins[(c[0],c[1],v[2])]]
            if cand: v=rnd.choice(cand); tr.append(pos(v)); continue
            if lateral<rnd.randint(2,9):
                flat=[(v[0]+a,v[1]+b,v[2]) for a,b in ((1,0),(-1,0),(0,1),(0,-1))]
                flat=[c for c in flat if 0<=c[0]<ins.shape[0] and 0<=c[1]<ins.shape[1] and ins[c]]
                if flat: v=rnd.choice(flat); tr.append(pos(v)); lateral+=1; continue
            break
        e=tr[-1]; tr[-1]=(e[0]+rnd.uniform(-1,1),e[1]+rnd.uniform(-1,1),e[2]+0.9)
        paths.append([F(p) for p in smooth(tr,1)[::2]+[tr[-1]]])
    sink.append(paths)
json.dump({'ports':[[x,-y] for (x,y) in PORTS],'flow':flow,'sink':sink,'cutY':CUTY},open('paths.json','w'))
print('paths',round(time.time()-t0),'flow pts',[len(f) for f in flow],'sink ex',len(sink[0][0]))
