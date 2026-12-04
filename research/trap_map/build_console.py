import base64,json,os,re,sys
from PIL import Image
T='/home/claude/zc/trap/'
t=open(T+'console_template.html').read()
src=T+'hd2/f007.jpg' if os.path.exists(T+'hd2/f007.jpg') else T+'carte_pieges_lavage_actuel_HD.png'
Image.open(src).convert('RGB').resize((1600,900)).save('/tmp/hd1600.jpg',quality=86)
bl={'image':'data:image/jpeg;base64,'+base64.b64encode(open('/tmp/hd1600.jpg','rb').read()).decode()}
if os.path.exists(T+'anim/tournant.mp4'): bl['video']='data:video/mp4;base64,'+base64.b64encode(open(T+'anim/tournant.mp4','rb').read()).decode()
d=json.load(open(T+'console_data.json')); d.pop('vspeed',None)
out=t.replace('/*MODEL*/{}',open(T+'model_data.json').read()).replace('/*DATA*/{}',json.dumps(d,separators=(',',':'))).replace('/*BLENDER*/{}',json.dumps(bl))
open(T+'index.html','w').write(out)
open('/home/claude/zc/web/trap.html','w').write(out.replace('https://cdn.jsdelivr.net/npm/three@0.160.0/','/node_modules/three/'))
nm='/home/claude/zc/web/node_modules/three/'
dd=lambda p:'data:text/javascript;base64,'+base64.b64encode(open(nm+p,'rb').read()).decode()
imap={"imports":{"three":dd('build/three.module.js'),"three/addons/environments/RoomEnvironment.js":dd('examples/jsm/environments/RoomEnvironment.js'),"three/addons/utils/BufferGeometryUtils.js":dd('examples/jsm/utils/BufferGeometryUtils.js')}}
off,n=re.subn(r'<script type="importmap">.*?</script>',lambda m:'<script type="importmap">'+json.dumps(imap)+'</script>',out,flags=re.S); assert n==1
os.makedirs('/mnt/user-data/outputs/carte',exist_ok=True)
open('/mnt/user-data/outputs/carte/Carte-des-pieges_console.html','w').write(off)
print('web',round(len(out)/1e6,2),'MB  offline',round(len(off)/1e6,2),'MB  video','video' in bl)
