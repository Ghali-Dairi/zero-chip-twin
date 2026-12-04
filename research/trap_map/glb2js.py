import json,struct,numpy as np,base64
b=open('culasse_carte.glb','rb').read()
L=struct.unpack('<I',b[12:16])[0]; J=json.loads(b[20:20+L]); o=20+L; BL=struct.unpack('<I',b[o:o+4])[0]; BIN=b[o+8:o+8+BL]
CT={5126:np.float32,5125:np.uint32,5123:np.uint16,5121:np.uint8,5122:np.int16}; NC={'SCALAR':1,'VEC3':3,'VEC4':4,'VEC2':2}
def acc(i):
    a=J['accessors'][i]; bv=J['bufferViews'][a['bufferView']]; dt=CT[a['componentType']]; n=a['count']*NC[a['type']]
    arr=np.frombuffer(BIN,dt,n,bv.get('byteOffset',0)+a.get('byteOffset',0)).reshape(a['count'],-1)
    if a.get('normalized') and dt!=np.float32: arr=arr.astype(np.float32)/np.iinfo(dt).max
    return arr
out={}
for node in J['nodes']:
    if 'mesh' not in node: continue
    assert not any(k in node for k in ('rotation','translation','scale','matrix')) or node.get('scale') is None, node
    m=J['meshes'][node['mesh']]; parts=[]
    for pr in m['primitives']:
        at=pr['attributes']; P=acc(at['POSITION']).astype(np.float64); N=acc(at['NORMAL']).astype(np.float64)
        # glTF Y-up m -> repère culasse Z-up mm : (x, y, z)blender = (x, -z, y)gltf
        P=np.stack([P[:,0],-P[:,2],P[:,1]],1)/0.01; N=np.stack([N[:,0],-N[:,2],N[:,1]],1)
        I=acc(pr['indices']).ravel()
        e=dict(p=base64.b64encode(np.round(P*10).astype(np.int16).tobytes()).decode(),n=base64.b64encode(np.round(N*127).astype(np.int8).tobytes()).decode(),
               i=base64.b64encode(I.astype(np.uint32 if len(P)>65535 else np.uint16).tobytes()).decode(),big=len(P)>65535,nv=len(P))
        if 'COLOR_0' in at:
            Cc=acc(at['COLOR_0'])[:,:3]; e['c']=base64.b64encode(np.clip(np.round(Cc*255),0,255).astype(np.uint8).tobytes()).decode()
        parts.append(e)
    out[node['name']]=parts
    print(node['name'],[(p['nv'],'c' in p) for p in parts], 'bounds', P.min(0).round(1), P.max(0).round(1))
json.dump(out,open('model_data.json','w'),separators=(',',':'))
import os;print(os.path.getsize('model_data.json')/1e6,'MB')
