import bpy, bmesh, numpy as np, math, sys, random
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
argv=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
RX,RY,SPP,OUT=int(argv[0]),int(argv[1]),int(argv[2]),argv[3]
VIEW=argv[4] if len(argv)>4 else 'hero'
S=0.01; CUTX=17.0
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
def tris(name):
    d=open(name+'.stl','rb').read(); n=int(np.frombuffer(d,np.uint32,1,80)[0])
    rec=np.frombuffer(d,np.dtype([('n','<f4',3),('v','<f4',(3,3)),('a','<u2')]),n,84)
    return rec['v'].astype(np.float64)
def build(name,T,mat_idx=None,mats=()):
    flat=np.round(T.reshape(-1,3),4)
    uniq,inv=np.unique(flat,axis=0,return_inverse=True)
    me=bpy.data.meshes.new(name); me.from_pydata((uniq*S).tolist(),[],inv.reshape(-1,3).tolist()); me.update()
    for m in mats: me.materials.append(m)
    if mat_idx is not None: me.polygons.foreach_set('material_index',mat_idx.astype(np.int32))
    bm=bmesh.new(); bm.from_mesh(me)
    for f in bm.faces: f.smooth=True
    for e in bm.edges:
        lf=e.link_faces
        if len(lf)==2 and (e.calc_face_angle(0.0)>0.5 or lf[0].material_index!=lf[1].material_index): e.smooth=False
    bm.to_mesh(me); bm.free()
    ob=bpy.data.objects.new(name,me); scene.collection.objects.link(ob); return ob
# ---------------- materials ----------------
def mat(name,color,metal,rough,bump=None,rough_var=0.0,coat=0.0):
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; b=nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*color,1); b.inputs['Metallic'].default_value=metal; b.inputs['Roughness'].default_value=rough
    if coat and 'Coat Weight' in b.inputs: b.inputs['Coat Weight'].default_value=coat
    tc=nt.nodes.new('ShaderNodeTexCoord')
    if bump:
        kind,scale,strength=bump
        if kind=='noise':
            t=nt.nodes.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=12; t.inputs['Roughness'].default_value=0.65
            nt.links.new(tc.outputs['Object'],t.inputs['Vector']); src=t.outputs['Fac']
        else:
            t=nt.nodes.new('ShaderNodeTexWave'); t.wave_type='RINGS'; t.inputs['Scale'].default_value=scale; t.inputs['Distortion'].default_value=0.4; t.inputs['Detail'].default_value=2
            mp=nt.nodes.new('ShaderNodeMapping'); mp.inputs['Location'].default_value=(2.2,0.0,0.0)
            nt.links.new(tc.outputs['Object'],mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'],t.inputs['Vector']); src=t.outputs['Fac']
        bp=nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=strength; bp.inputs['Distance'].default_value=0.02
        nt.links.new(src,bp.inputs['Height']); nt.links.new(bp.outputs['Normal'],b.inputs['Normal'])
        if rough_var:
            mr=nt.nodes.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value=max(0.02,rough-rough_var); mr.inputs['To Max'].default_value=min(1,rough+rough_var)
            nt.links.new(src,mr.inputs['Value']); nt.links.new(mr.outputs['Result'],b.inputs['Roughness'])
    return m
M_CAST=mat('cast_aluminium',(0.63,0.64,0.66),1.0,0.52,('noise',95,0.55),0.16)
M_MACH=mat('machined',(0.82,0.83,0.84),1.0,0.2,('wave',38,0.06),0.05)
M_CUT=mat('section_cut',(0.90,0.91,0.92),1.0,0.30,('noise',600,0.05))
M_BLUE=mat('water_jacket_paint',(0.008,0.13,0.62),0.0,0.34,('noise',95,0.45),0.1,coat=0.4)
M_STEEL=mat('valve_steel',(0.42,0.42,0.44),1.0,0.24)
M_CHIP=mat('chip',(0.93,0.93,0.95),1.0,0.14)
M_FLOOR=mat('floor',(0.010,0.012,0.028),0.0,0.32)
# ---------------- head with per-face surfaces ----------------
full = VIEW=='full'
T=tris('head_full' if full else 'head_sec'); FT=tris('fluid_full' if full else 'fluid_sec')
fu,fi=np.unique(np.round(FT.reshape(-1,3),4),axis=0,return_inverse=True)
bvh=BVHTree.FromPolygons([Vector(v) for v in fu],fi.reshape(-1,3).tolist())
c=T.mean(axis=1); nrm=np.cross(T[:,1]-T[:,0],T[:,2]-T[:,0]); nrm/= (np.linalg.norm(nrm,axis=1,keepdims=True)+1e-12)
idx=np.zeros(len(T),np.int32)
cyl=np.array([-82.0,0.0,82.0]); rch=np.min(np.hypot(c[:,0:1]-cyl[None,:],c[:,1:2]),axis=1)
mach=((nrm[:,2]<-0.95)&(c[:,2]<0.1))|((nrm[:,2]>0.95)&(c[:,2]>127.9))|((nrm[:,0]>0.95)&(c[:,0]>170.9))
for y in (-40.0,40.0): mach|=(np.abs(np.hypot(c[:,1]-y,c[:,2]-128)-13)<0.3)
mach|=(c[:,2]<13.6)&(rch<37.6)&(c[:,2]>0.05)
idx[mach]=1
for i in range(len(T)):
    if idx[i]==0:
        hit=bvh.find_nearest(Vector(c[i]))
        if hit[3] is not None and hit[3]<0.25: idx[i]=3
if not full: idx[(nrm[:,0]>0.95)&(np.abs(c[:,0]-CUTX)<0.05)]=2
head=build('cylinder_head',T,idx,(M_CAST,M_MACH,M_CUT,M_BLUE))
VT=tris('valves_full' if full else 'valves_sec'); vc=VT.mean(axis=1); vn=np.cross(VT[:,1]-VT[:,0],VT[:,2]-VT[:,0]); vn/=(np.linalg.norm(vn,axis=1,keepdims=True)+1e-12)
vidx=np.zeros(len(VT),np.int32)
if not full: vidx[(vn[:,0]>0.95)&(np.abs(vc[:,0]-CUTX)<0.05)]=1
build('valves',VT,vidx,(M_STEEL,M_CUT))
# ---------------- residual chips lodged in the jacket ----------------
def chip_mesh():
    me=bpy.data.meshes.new('chip'); vs=[];fs=[]; n=22; arc=math.radians(300); r0,w,t=0.030,0.020,0.0045
    for i in range(n+1):
        a=arc*i/n; rr=r0*(1-0.25*i/n); z=0.02*i/n
        for dw in (0,w):
            for dt in (0,t): vs.append(((rr+dt)*math.cos(a),(rr+dt)*math.sin(a),z+dw))
    for i in range(n):
        a=i*4;b=a+4
        fs+=[(a,a+1,b+1,b),(a+2,b+2,b+3,a+3),(a,b,b+2,a+2),(a+1,a+3,b+3,b+1)]
    me.from_pydata(vs,[],fs); me.materials.append(M_CHIP); me.update(); return me
cm=chip_mesh(); rnd=random.Random(4); placed=0; tries=0
while placed<46 and tries<6000:
    tries+=1
    x=rnd.uniform(-10,15.5) if not full else rnd.uniform(-140,140); y=rnd.uniform(-68,80); z=rnd.choice([24.0,24.0,53.0])
    loc,n_,i_,dist=bvh.ray_cast(Vector((x,y,z)),Vector((0,0,-1)))
    up=bvh.ray_cast(Vector((x,y,z)),Vector((0,0,1)))
    if loc is None or up[0] is None or dist>6 or n_.z>-0.3 or up[1].z<0.3: continue
    if not full and x<-2 and rnd.random()<0.6: continue
    ob=bpy.data.objects.new('chip',cm); scene.collection.objects.link(ob)
    ob.location=Vector((loc.x,loc.y,loc.z+0.9))*S; s=rnd.uniform(1.1,2.0); ob.scale=(s,s,s)
    ob.rotation_euler=(rnd.uniform(-0.5,0.5)+math.pi/2*rnd.choice([0,0,1]),rnd.uniform(-0.5,0.5),rnd.uniform(0,6.28)); placed+=1
print('chips placed',placed)
# ---------------- stage, lights, camera ----------------
bpy.ops.mesh.primitive_plane_add(size=60,location=(0,0,-0.001)); fl=bpy.context.object; fl.data.materials.append(M_FLOOR)
def area(name,loc,target,size,energy,color):
    l=bpy.data.lights.new(name,'AREA'); l.size=size; l.energy=energy; l.color=color
    o=bpy.data.objects.new(name,l); scene.collection.objects.link(o); o.location=loc
    o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler(); return o
tgt=(0.0,0.05,0.6)
area('key',(4.2,-3.4,4.6),tgt,3.5,230,(1.0,0.97,0.93))
area('top',(0.2,0.0,5.5),tgt,6.0,120,(0.95,0.97,1.0))
area('fill',(4.0,3.6,1.6),tgt,3.0,60,(0.75,0.85,1.0))
area('rim_purple',(-4.5,-2.0,3.2),tgt,3.0,190,(0.55,0.35,1.0))
k=area('kick_gold',(-2.6,3.6,1.4),tgt,2.0,150,(1.0,0.62,0.12)); k.visible_glossy=False
w=bpy.data.worlds.new('w'); scene.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(0.012,0.014,0.035,1); w.node_tree.nodes['Background'].inputs[1].default_value=1.0
cam=bpy.data.cameras.new('cam'); co=bpy.data.objects.new('cam',cam); scene.collection.objects.link(co); scene.camera=co
if VIEW=='hero':   co.location=(5.6,-3.5,2.75); look=(0.0,0.05,0.56); cam.lens=58
elif VIEW=='close':co.location=(3.1,-1.0,1.05); look=(0.17,-0.05,0.42); cam.lens=75
else:              co.location=(4.4,-4.4,3.4); look=(-0.3,0.0,0.5); cam.lens=58
co.rotation_euler=(Vector(look)-Vector(co.location)).to_track_quat('-Z','Y').to_euler()
cam.dof.use_dof=True; cam.dof.focus_distance=(Vector(look)-Vector(co.location)).length; cam.dof.aperture_fstop=11 if VIEW!='close' else 7
scene.render.engine='CYCLES'; scene.cycles.device='CPU'; scene.cycles.samples=SPP; scene.cycles.use_denoising=True
try: scene.cycles.denoiser='OPENIMAGEDENOISE'
except Exception as e: print('denoiser',e)
scene.cycles.max_bounces=6; scene.cycles.use_adaptive_sampling=True; scene.cycles.adaptive_threshold=0.03
scene.render.resolution_x=RX; scene.render.resolution_y=RY; scene.render.threads_mode='FIXED'; scene.render.threads=2
scene.render.image_settings.file_format='PNG'; scene.render.filepath=OUT
try: scene.view_settings.view_transform='AgX'; scene.view_settings.look='AgX - Medium High Contrast'
except Exception as e: print('view',e)
if len(argv)>5: bpy.ops.wm.save_as_mainfile(filepath=argv[5])
bpy.ops.render.render(write_still=True)
print('rendered',OUT)
