import cadquery as cq, math, time, os
t0=time.time()
V=cq.Vector
CYL=[-82.0,0.0,82.0]; TILT=12.0; SX=17.0; SY=17.0; CUTX=17.0
BOLTS=[(x,y) for x in (-123.0,-41.0,41.0,123.0) for y in (-46.0,46.0)]
PORTS=[(x,y) for x in (-123.0,-41.0,41.0,123.0) for y in (-64.0,64.0)]
def zc(x,y,r,z0,z1): return cq.Workplane("XY").workplane(offset=z0).center(x,y).circle(r).extrude(z1-z0)
def rod(p0,p1,r):
    p0=V(*p0);p1=V(*p1);d=p1-p0
    return cq.Workplane("XY").add(cq.Solid.makeCylinder(r,d.Length,p0,d.normalized()))
def ball(p,r): return cq.Workplane("XY").add(cq.Solid.makeSphere(r,V(*p)))
def axis(side):                      # side -1 intake (toward -y), +1 exhaust
    a=math.radians(TILT); return V(0,side*math.sin(a),math.cos(a))
def valve_pts(x,side,sx):
    seat=V(x+sx,side*SY,5.0); ax=axis(side); elbow=seat+ax*26
    exitp=V(x,side*100.0,58.0 if side<0 else 50.0)
    return seat,ax,elbow,exitp
def gas_side(x,grow=0.0):            # throats + port legs of one cylinder; grow>0 gives the wall envelope
    out=[]
    for side,rt in ((-1,13.0),(1,11.0)):
        for sx in (-SX,SX):
            seat,ax,elbow,exitp=valve_pts(x,side,sx)
            out+= [rod((seat-ax*3).toTuple(),elbow.toTuple(),rt+grow),ball(elbow.toTuple(),rt+grow),rod(elbow.toTuple(),exitp.toTuple(),rt+grow)]
    return out
# ---------------- water-jacket core (fluid volume) ----------------
low=cq.Workplane("XY").workplane(offset=20).center(0,6).box(300,152,30,centered=(True,True,False)).edges("|Z").fillet(12)   # y -70..82
up =cq.Workplane("XY").workplane(offset=49).center(0,45).box(300,74,29,centered=(True,True,False)).edges("|Z").fillet(10)   # y 8..82, z 49..78
fluid=low.union(up)
for x in CYL:
    fluid=fluid.cut(zc(x,0,19,15,90))                                   # spark-plug tower
    for s in gas_side(x,5.0): fluid=fluid.cut(s)
    for side in (-1,1):
        for sx in (-SX,SX):
            seat,ax,elbow,exitp=valve_pts(x,side,sx)
            fluid=fluid.cut(rod(seat.toTuple(),(seat+ax*95).toTuple(),9.5))   # valve-guide boss
for (x,y) in BOLTS: fluid=fluid.cut(zc(x,y,12.5,10,90))
for (x,y) in PORTS: fluid=fluid.union(zc(x,y,5.5,0,21))
fluid=fluid.union(rod((138,34,50),(171,34,50),14))
print('fluid',round(time.time()-t0),'s',flush=True)
# ---------------- head casting ----------------
body=cq.Workplane("XY").box(330,190,128,centered=(True,True,False)).edges("|Z").fillet(10)
body=body.union(rod((164,34,50),(171,34,50),26))
tub=cq.Workplane("XY").workplane(offset=108).box(306,166,30,centered=(True,True,False)).edges("|Z").fillet(8)
body=body.cut(tub)
for x in (-123.0,-41.0,41.0,123.0):                                      # cam-bearing webs
    body=body.union(cq.Workplane("XY").workplane(offset=106).center(x,0).box(20,170,22,centered=(True,True,False)))
for y in (-40.0,40.0): body=body.cut(rod((-170,y,128),(170,y,128),13))  # cam bores (lower halves)
body=body.cut(fluid)
for x in CYL:
    roof=cq.Workplane("YZ").workplane(offset=x-45).polyline([(-40,-1),(40,-1),(40,2.5),(0,13),(-40,2.5)]).close().extrude(90)
    body=body.cut(zc(x,0,37.5,-1,14).intersect(roof))
    body=body.cut(zc(x,0,6,8,42)).cut(zc(x,0,12,40,130))                 # plug thread + plug well
    for s in gas_side(x): body=body.cut(s)
    for side in (-1,1):
        for sx in (-SX,SX):
            seat,ax,elbow,exitp=valve_pts(x,side,sx)
            body=body.cut(rod(seat.toTuple(),(seat+ax*130).toTuple(),3.0))            # guide bore
            body=body.cut(rod((seat+ax*84).toTuple(),(seat+ax*130).toTuple(),14.5))   # spring pocket
for (x,y) in BOLTS: body=body.cut(zc(x,y,5.5,-1,130)).cut(zc(x,y,10.5,100,130))
print('body',round(time.time()-t0),'s',flush=True)
# ---------------- valves ----------------
def valve(x,side,sx):
    R=13.6 if side<0 else 11.6
    prof=cq.Workplane("XZ").polyline([(0,0),(R,0),(R,1.6),(R-1.2,2.6),(4.2,9.5),(2.75,16),(2.75,108),(0,108)]).close().revolve(360,(0,0,0),(0,1,0))
    seat,ax,elbow,exitp=valve_pts(x,side,sx)
    return prof.rotate((0,0,0),(1,0,0),-side*TILT).translate((seat.x,seat.y,seat.z-1.5))
valves=None
for x in CYL:
    for side in (-1,1):
        for sx in (-SX,SX):
            v=valve(x,side,sx); valves=v if valves is None else valves.union(v)
half=cq.Workplane("XY").box(600,400,400,centered=(False,True,True)).translate((CUTX-600,0,0))   # keeps x<=CUTX
parts={'head_sec':body.intersect(half),'fluid_sec':fluid.intersect(half),'valves_sec':valves.intersect(half),'head_full':body,'fluid_full':fluid,'valves_full':valves}
for n,p in parts.items(): cq.exporters.export(p,f'{n}.stl',tolerance=0.06,angularTolerance=0.12)
asm=cq.Assembly(name='cylinder_head_3cyl_generic')
asm.add(body,name='head_casting',color=cq.Color(0.72,0.75,0.78)); asm.add(fluid,name='water_jacket_core',color=cq.Color(0.1,0.4,0.9,0.5)); asm.add(valves,name='valves',color=cq.Color(0.4,0.4,0.42))
asm.save('cylinder_head_3cyl_detailed.step')
print('done',round(time.time()-t0),'s','jacket cm3',round(fluid.val().Volume()/1000),'head kg',round(body.val().Volume()*2.7e-6,1))
