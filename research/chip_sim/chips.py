"""MuJoCo rigid-body study: aluminium chips raining on a milled fire deck with open jacket ports.
Compares an empty jacket (today) with a jacket fed from inside at several outflow speeds.
Contacts, gravity and tumbling are solved by MuJoCo; the coolant is an imposed velocity field with drag and buoyancy."""
import mujoco, numpy as np, json, sys, time
HS=0.0053                               # half side of a square port with the area of a 12 mm bore
PX=(-0.123,-0.041,0.041,0.123); PY=(-0.058,0.058)
PORTS=np.array([(x,y) for x in PX for y in PY])
ZD,ZR,ZF=0.110,0.094,0.058              # deck top, jacket roof, jacket floor (m)
L,Wd,T=5e-3,2e-3,4e-4                   # chip 5 x 2 x 0.4 mm
M=L*Wd*T*2700; VOL=L*Wd*T; G=9.81; DT=2e-4; CD=1.2
def box(x0,x1,y0,y1,z0,z1): return f'<geom type="box" pos="{(x0+x1)/2} {(y0+y1)/2} {(z0+z1)/2}" size="{(x1-x0)/2} {(y1-y0)/2} {(z1-z0)/2}" contype="2" conaffinity="1"/>'
def model_xml(n):
    g=[]
    ys=[-0.090,-0.058-HS,-0.058+HS,0.058-HS,0.058+HS,0.090]
    xe=[-0.165]+[v for px in PX for v in (px-HS,px+HS)]+[0.165]
    for b in range(5):
        if b in (1,3):
            for i in range(0,len(xe),2): g.append(box(xe[i],xe[i+1],ys[b],ys[b+1],ZR,ZD))
        else: g.append(box(-0.165,0.165,ys[b],ys[b+1],ZR,ZD))
    g.append(box(-0.165,0.165,-0.090,0.090,ZF-0.02,ZF))                       # jacket floor
    for x in (-0.082,0.0,0.082): g.append(box(x-0.025,x+0.025,-0.048,0.048,ZF,ZR))   # solid columns
    g+= [box(-0.165,-0.148,-0.09,0.09,ZF,ZR),box(0.148,0.165,-0.09,0.09,ZF,ZR),box(-0.165,0.165,-0.09,-0.068,ZF,ZR),box(-0.165,0.165,0.068,0.09,ZF,ZR)]
    g.append('<geom type="plane" pos="0 0 -0.05" size="2 2 0.1" contype="2" conaffinity="1"/>')
    b=''.join(f'<body pos="0 0 {1+i*0.01}"><freejoint/><geom type="box" size="{L/2} {Wd/2} {T/2}" mass="{M}" contype="1" conaffinity="2"/></body>' for i in range(n))
    return f'<mujoco><option timestep="{DT}" integrator="implicitfast"/><default><geom solref="0.001 1" friction="0.4 0.005 0.0001"/></default><worldbody>{"".join(g)}{b}</worldbody></mujoco>'
def run(n,seed,filled,vout,t_end=1.5):
    rng=np.random.default_rng(seed)
    m=mujoco.MjModel.from_xml_string(model_xml(n)); d=mujoco.MjData(m)
    q=d.qpos.reshape(n,7); v=d.qvel.reshape(n,6)
    q[:,0]=rng.uniform(-0.160,0.160,n); q[:,1]=rng.uniform(-0.085,0.085,n); q[:,2]=rng.uniform(0.125,0.60,n)
    qq=rng.normal(size=(n,4)); q[:,3:]=qq/np.linalg.norm(qq,axis=1,keepdims=True)
    sp=rng.uniform(1,3,n); th=rng.uniform(0,np.pi/3,n); az=rng.uniform(0,2*np.pi,n)
    v[:,0]=sp*np.sin(th)*np.cos(az); v[:,1]=sp*np.sin(th)*np.sin(az); v[:,2]=-sp*np.cos(th); v[:,3:]=rng.uniform(-50,50,(n,3))
    ids=np.arange(1,n+1); hj=min(vout**2/(2*G),0.04)
    for _ in range(int(t_end/DT)):
        p=d.xpos[ids]; vel=d.qvel.reshape(n,6)[:,:3]; nz=d.xmat[ids][:,[2,5,8]]
        dx=np.abs(p[:,None,0]-PORTS[None,:,0]); dy=np.abs(p[:,None,1]-PORTS[None,:,1])
        over=((dx<HS)&(dy<HS)).any(1); near=((dx<0.012)&(dy<0.012)).any(1)
        u=np.zeros((n,3)); liquid=np.zeros(n,bool)
        if filled:
            inport=over&(p[:,2]>ZR)&(p[:,2]<ZD+hj)
            injac=(p[:,2]<=ZR)&(p[:,2]>ZF-0.002)&(np.abs(p[:,0])<0.148)&(np.abs(p[:,1])<0.068)
            liquid=inport|injac
            u[inport,2]=np.sqrt(np.maximum(vout**2-2*G*np.maximum(p[inport,2]-ZD,0),0))
            up=injac&near&(p[:,2]>ZR-0.015); u[up,2]=0.5*vout
        rho=np.where(liquid,1000.0,1.2)
        w=vel-u; wn=np.linalg.norm(w,axis=1)+1e-12
        c=np.abs((nz*w).sum(1))/wn; A=c*L*Wd+(1-c)*0.5*(L+Wd)*T
        F=-(0.5*rho*CD*A*wn)[:,None]*w
        fn=np.linalg.norm(F,axis=1)+1e-30; cap=0.8*M*wn/DT; F*=np.minimum(1,cap/fn)[:,None]
        F[:,2]+=np.where(liquid,1000.0*VOL*G,0.0)
        d.xfrc_applied[ids,:3]=F
        mujoco.mj_step(m,d)
    p=d.xpos[ids]
    injac=(p[:,2]<ZR-0.001)&(p[:,2]>ZF-0.005)&(np.abs(p[:,0])<0.148)&(np.abs(p[:,1])<0.068)
    dx=np.abs(p[:,None,0]-PORTS[None,:,0]); dy=np.abs(p[:,None,1]-PORTS[None,:,1])
    inport=((dx<HS)&(dy<HS)).any(1)&(p[:,2]>=ZR-0.001)&(p[:,2]<ZD)
    ondeck=(p[:,2]>=ZD-0.001)&(np.abs(p[:,0])<0.165)&(np.abs(p[:,1])<0.09)
    return int(injac.sum()),int(inport.sum()),int(ondeck.sum()),bool(np.isfinite(p).all())
if __name__=='__main__':
    n=int(sys.argv[1]); seeds=int(sys.argv[2])
    conds=[('dry',False,0.0)]+[(f'fed {v} m/s',True,v) for v in (0.0,0.05,0.1,0.2,0.3,0.5,1.0)]
    res=[]
    for name,filled,v in conds:
        t=time.time(); tot=[0,0,0]; ok=True
        for s in range(seeds):
            a,b,c,f=run(n,100+s,filled,v); tot[0]+=a; tot[1]+=b; tot[2]+=c; ok&=f
        N=n*seeds; res.append(dict(condition=name,outflow_m_s=v,filled=filled,chips=N,in_jacket=tot[0],in_port=tot[1],on_deck=tot[2],finite=ok))
        print(f'{name:14s} chips {N}  in jacket {tot[0]:4d} ({100*tot[0]/N:.2f}%)  left in a port {tot[1]:3d}  on deck {tot[2]:4d}  finite {ok}  {time.time()-t:.0f}s',flush=True)
    json.dump(res,open('results.json','w'),indent=1)
