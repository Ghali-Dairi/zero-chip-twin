import numpy as np, json, math, time, heapq, random, trimesh
t0=time.time()
PORTS=[(x,y) for x in (-123.0,-41.0,41.0,123.0) for y in (-64.0,64.0)]
m=trimesh.load('fluid_cad.stl'); P=3.0
print('watertight',m.is_watertight,flush=True)
vg=m.voxelized(P).fill(); ins=np.asarray(vg.matrix,bool); o=np.asarray(vg.transform)[:3,3]
gx=o[0]+P*np.arange(ins.shape[0]); gy=o[1]+P*np.arange(ins.shape[1]); gz=o[2]+P*np.arange(ins.shape[2])
print('voxels inside',int(ins.sum()),ins.shape,round(time.time()-t0),flush=True)
AX=[gx,gy,gz]
def pos(v): return (float(gx[v[0]]),float(gy[v[1]]),float(gz[v[2]]))
IDX=np.argwhere(ins)
def nearest_inside(p):
    v=np.array([(p[i]-AX[i][0])/P for i in range(3)]); d=((IDX-v)**2).sum(1); return tuple(int(k) for k in IDX[d.argmin()])
N26=[(a,b,c) for a in (-1,0,1) for b in (-1,0,1) for c in (-1,0,1) if (a,b,c)!=(0,0,0)]
ok=lambda w:0<=w[0]<ins.shape[0] and 0<=w[1]<ins.shape[1] and 0<=w[2]<ins.shape[2] and bool(ins[w])
def dijkstra(src):
    dist={src:0.0}; prev={}; pq=[(0.0,src)]
    while pq:
        d,u=heapq.heappop(pq)
        if d>dist[u]: continue
        for n in N26:
            w=(u[0]+n[0],u[1]+n[1],u[2]+n[2])
            if not ok(w): continue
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
F=lambda p:[round(float(p[0]),1),round(float(-p[1]),1),round(float(128-p[2]),1)]   # to machining attitude
src=nearest_inside((146,34,50)); dist,prev=dijkstra(src); print('reach',len(dist),flush=True)
flow=[]; sink=[]; rnd=random.Random(3)
for (px,py) in PORTS:
    tgt=nearest_inside((px,py,19))
    if tgt not in dist: print('unreachable',px,py); tgt=min(dist,key=lambda v:(gx[v[0]]-px)**2+(gy[v[1]]-py)**2+(gz[v[2]]-19)**2)
    path=[tgt]
    while path[-1]!=src: path.append(prev[path[-1]])
    path=[pos(v) for v in path[::-1]][::3]+[pos(tgt)]
    pts=[(176,34,50),(150,34,50)]+path+[(px,py,14),(px,py,-2)]
    flow.append([F(p) for p in smooth(pts)[::2]])
    paths=[]
    for k in range(18):
        v=tgt; tr=[(px,py,0),(px,py,16),pos(v)]; lateral=0; lim=rnd.randint(2,9)
        for step in range(200):
            down=(v[0],v[1],v[2]+1)            # gravity points to +z of the CAD frame when the deck is up
            if ok(down): v=down; tr.append(pos(v)); continue
            cand=[(v[0]+a,v[1]+b,v[2]+1) for a in (-1,0,1) for b in (-1,0,1) if (a,b)!=(0,0)]
            cand=[c for c in cand if ok(c) and ok((c[0],c[1],v[2]))]
            if cand: v=rnd.choice(cand); tr.append(pos(v)); continue
            if lateral<lim:
                flat=[c for c in ((v[0]+1,v[1],v[2]),(v[0]-1,v[1],v[2]),(v[0],v[1]+1,v[2]),(v[0],v[1]-1,v[2])) if ok(c)]
                if flat: v=rnd.choice(flat); tr.append(pos(v)); lateral+=1; continue
            break
        e=tr[-1]; tr[-1]=(e[0]+rnd.uniform(-1,1),e[1]+rnd.uniform(-1,1),e[2]+0.9)
        sm=smooth(tr,1)
        paths.append([F(p) for p in sm[::2]]+[F(tr[-1])])
    sink.append(paths)
json.dump({'ports':[[x,-y] for (x,y) in PORTS],'flow':flow,'sink':sink,'cutY':-64.0},open('paths.json','w'))
print('done',round(time.time()-t0),'flow pts',[len(f) for f in flow],'sink pts',[len(p) for p in sink[1][:5]],'depths',[p[-1][2] for p in sink[1][:6]])
