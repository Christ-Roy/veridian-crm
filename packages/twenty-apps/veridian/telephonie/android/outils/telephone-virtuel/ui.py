"""ui.py : textes à l'écran avec leur centre. ui.py 'texte' : touche l'élément dont le texte contient ceci."""
import subprocess,re,sys,os
S=os.path.dirname(os.path.abspath(__file__))+'/s'
for _ in range(4):
    x=subprocess.run([S,'uiautomator dump /sdcard/u.xml >/dev/null 2>&1; cat /sdcard/u.xml; rm -f /sdcard/u.xml'],capture_output=True,text=True).stdout
    if 'Allow USB debugging?' not in x and 'Autoriser le débogage USB' not in x: break
    m=re.search(r'text="(?:Cancel|Annuler)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',x)
    if m: q=list(map(int,m.groups())); subprocess.run([S,f'input tap {(q[0]+q[2])//2} {(q[1]+q[3])//2}; sleep 1'])
e=[]
for m in re.finditer(r'<node [^>]*?>',x):
    n=m.group(0); g=lambda k:(re.search(k+r'="([^"]*)"',n) or [0,''])[1]
    t=g('text') or g('content-desc'); b=list(map(int,re.findall(r'\d+',g('bounds'))))
    if t and b[2]>b[0] and b[3]>b[1]: e.append((t,(b[0]+b[2])//2,(b[1]+b[3])//2,g('checked'),g('enabled')))
if len(sys.argv)>1:
    v=sys.argv[1].lower(); c=next((i for i in e if i[0].lower().strip()==v),None) or next((i for i in e if v in i[0].lower()),None)
    if not c: print('introuvable :',sys.argv[1]); sys.exit(1)
    subprocess.run([S,f'input tap {c[1]} {c[2]}']); print('touché :',c[0][:60])
else:
    for i in e: print(i[1],i[2],('[x]' if i[3]=='true' else '')+('' if i[4]=='true' else '(grisé)'),i[0][:110].replace('&#10;',' / '))
