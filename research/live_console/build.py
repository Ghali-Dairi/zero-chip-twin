import base64, json, re
t=open('template.html').read()
stl={k:base64.b64encode(open(k+'.stl','rb').read()).decode() for k in ['head_cut','head_full','fluid_cut','fluid_full']}
p=open('paths.json').read()
out=t.replace('/*STL_DATA*/{}',json.dumps(stl)).replace('/*PATHS*/{}',p)
open('index.html','w').write(out)
loc=out.replace('https://cdn.jsdelivr.net/npm/three@0.160.0/','/node_modules/three/')
loc=re.sub(r'<link href="https://fonts[^>]+>','',loc)
open('/home/claude/zc/web/live.html','w').write(loc)
print(len(out)/1e6,'MB')
