#!/usr/bin/env python3
"""The guides' drawings: in docs/design.md (LOAF-638) the shades on a dark and
on a light space, and a window with its sizes marked; in docs/sync-server.md
(LOAF-639) how pairing two devices goes.

The values are the guides', typed in here: one that changes there changes here
in the same commit, then run this. It writes docs/images/, needs no arguments,
and nothing but Python.
"""
from pathlib import Path

OUT = Path(__file__).resolve().parents[3] / 'docs/images'
OUT.mkdir(exist_ok=True)
INK='#101a2a'; F='font-family="Open Sans, system-ui, sans-serif"'
def t(x,y,s,fill=INK,size=13,a='start',w=400,extra=''): return f'<text x="{x}" y="{y}" fill="{fill}" font-size="{size}" text-anchor="{a}" font-weight="{w}" {extra}>{s}</text>'
def r(x,y,w,h,rx,fill,extra=''): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" {extra}/>'

# --- images/colours.svg: spaceShades()'s values on two of the demo's spaces
def panel(x,name,bg,on,pill,hover,field,line,notes):
    lc,la=line; o=[r(x,24,254,372,14,bg)]
    W=lambda y,h,a: r(x+12,y,230,h,10 if h==38 else 11,'#ffffff',f'fill-opacity="{a}"')
    o+=[W(44,38,field), t(x+26,68,'Search or address',on)]
    o+=[t(x+14,116,name,on,15,w=700), t(x+240,116,'Profile',on,12,'end',extra='fill-opacity=".62"')]
    o+=[W(134,38,pill), t(x+26,158,'The open tab',on)]
    o+=[W(182,38,hover), t(x+26,206,'A tab under the pointer',on)]
    o+=[t(x+26,254,'A tab at rest',on)]
    o+=[f'<path d="M{x+14} 282H{x+240}" stroke="{lc}" stroke-opacity="{la}"/>']
    o+=[t(x+26,314,'New Tab',on,extra='fill-opacity=".62"')]
    o+=[r(x+12,344,110,32,16,on), t(x+67,365,'Main button',bg,12.5,'middle',600), r(x+132,344,110,32,16,'#ffffff',f'fill-opacity="{field}"'), t(x+187,365,'The others',on,12.5,'middle')]
    for y,tok,val in notes: o+=[f'<path d="M{x+248} {y-4}H{x+274}" stroke="{INK}" stroke-opacity=".35"/>', t(x+280,y-6,tok,w=600,size=12.5), t(x+280,y+10,val,size=12,extra='fill-opacity=".7"')]
    return ''.join(o)
n=lambda f,p,h,l:[(68,'--field',f'white {f}'),(116,'--text-dim','text at 62%'),(158,'--pill',f'white {p}'),(206,'--hover',f'white {h}'),(286,'--line',l),(365,'main button','colours swapped')]
s=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 420" width="820" height="420" role="img" aria-label="The same sidebar on a dark and on a light space, with the token each surface uses" {F}>'+r(0,0,820,420,16,'#f2f5f8')
s+=panel(24,'A dark space','#2b4263','#ffffff','.16','.07','.08',('#ffffff','.14'),n('.08','.16','.07','white .14'))
s+=panel(430,'A light space','#ead6b8','#0E1621','.72','.26','.34',('#000000','.14'),n('.34','.72','.26','black .14'))+'</svg>'
(OUT / 'colours.svg').write_text(s + '\n')

# --- images/spacing.svg: a window at 1.2 times its real size
k=1.2; X,Y=150,56; W,H=430,330; bg='#56b6c2'; A='#c2334d'
q=lambda v:round(v*k,1); o=[r(0,0,820,512,16,'#f2f5f8')]
R=lambda x,y,w,h,rx,fill,e='':r(round(X+x*k,1),round(Y+y*k,1),q(w),q(h),q(rx),fill,e)
o+=[R(0,0,W,H,24,bg), R(254,14,W-254-14,H-28,10,'#fdf4e3')]
o+=[f'<circle cx="{X+q(19+i*20)}" cy="{Y+q(18)}" r="{q(6)}" fill="#fff" fill-opacity=".5"/>' for i in range(3)]
o+=[R(12+i*32,32,30,30,8,'#fff','fill-opacity=".18"') for i in range(2)]
o+=[R(12,70,230,38,11,'#fff','fill-opacity=".14"')]
o+=[R(12+i*79,116,72,44,11,'#fff','fill-opacity=".14"') for i in range(3)]
o+=[t(X+q(20),Y+q(190),'Lisbon','#fff',15,w=700)]
for i,s2 in enumerate(['Flights, 12 March','Alfama, 3 nights','Good coffee nearby']):
    y=202+i*40
    if i==1:o.append(R(12,y,230,38,10,'#fff','fill-opacity=".26"'))
    o.append(t(X+q(28),Y+q(y+24),s2,'#fff',14))
def lab(x,y,b,s,a='start'): return t(x,y,b,A,13,a,700)+t(x,y+16,s,INK,12,a,extra='fill-opacity=".75"')
def ln(d): return f'<path d="{d}" stroke="{A}" fill="none" stroke-width="1.3"/>'
def vb(x,y1,y2): return ln(f'M{x-4} {y1}H{x+4}M{x} {y1}V{y2}M{x-4} {y2}H{x+4}')
def hb(y,x1,x2): return ln(f'M{x1} {y-4}V{y+4}M{x1} {y}H{x2}M{x2} {y-4}V{y+4}')
def left(y,h,b,s): 
    a,c=Y+q(y),Y+q(y+h); m=(a+c)/2; return vb(X-10,a,c)+lab(X-20,m,b,s,'end')
o+=[left(32,30,'30 px','buttons'), left(70,38,'38 px','search bar'), left(116,44,'44 px','favourites'), left(242,38,'38 px','rows')]
o+=[hb(36,X,X+q(254)), t(X+q(127),26,'240 + 14 px, the sidebar',A,13,'middle',700)]
rx=X+q(W); px=X+q(W-14); my=Y+q(170)
o+=[hb(my,px,rx), ln(f'M{rx+4} {my}H{rx+16}'), lab(rx+22,my,'14 px','margin, 4 to 24')]
# corners, drawn over the arcs
o+=[f'<path d="M{rx-q(24)} {Y}A{q(24)} {q(24)} 0 0 1 {rx} {Y+q(24)}" stroke="{A}" stroke-width="2.5" fill="none"/>', ln(f'M{rx-6} {Y+8}L{rx+16} {Y-4}'), lab(rx+22,Y-2,'24 px','the window: 10 + 14')]
o+=[f'<path d="M{px-q(10)} {Y+q(14)}A{q(10)} {q(10)} 0 0 1 {px} {Y+q(24)}" stroke="{A}" stroke-width="2.5" fill="none"/>', ln(f'M{px-2} {Y+q(18)}L{rx+16} {Y+56}'), lab(rx+22,Y+58,'10 px','the page, rows')]
o+=[t(410,494,'The default sizes. The window’s corners follow the margin: 10 px more than it.',INK,12.5,'middle',extra='fill-opacity=".75"')]
(OUT / 'spacing.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 512" width="820" height="512" role="img" aria-label="A Loafer window with its sizes: margins, corners, rows and favourites" {F}>'+''.join(o)+'</svg>\n')

# --- images/pairing.svg: who does what while two devices pair
YOU,COMP,TEAL,RED='#17314f','#e3eff1','#2b6f7d','#b3402d'
def you(x,y,w,tag,s2): return r(x,y,w,52,10,YOU)+t(x+14,y+20,tag,'#a9d5dd',11,w=700)+t(x+14,y+40,s2,'#ffffff')
def comp(x,y,h,*lines,tag='COMPUTER'): return r(x,y,270,h,10,COMP)+t(x+14,y+20,tag,TEAL,11,w=700)+''.join(t(x+14,y+40+18*i,l) for i,l in enumerate(lines))
def six(x,y,w,tag,s2): return r(x,y,w,70,10,COMP)+t(x+14,y+20,tag,TEAL,11,w=700)+t(x+w/2,y+52,s2,size=22,a='middle',w=700,extra='letter-spacing="1"')
def both(y,s2): return f'<path d="M298 {y}H382" stroke="{TEAL}" stroke-width="1.6" fill="none" marker-start="url(#ar)" marker-end="url(#ar)"/>'+t(340,y-9,s2,size=12,a='middle')
o=[f'<defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L8 5L1 9" fill="none" stroke="{TEAL}" stroke-width="1.6"/></marker></defs>', r(0,0,680,806,16,'#f2f5f8')]
o+=[r(20,18,14,14,4,YOU), t(41,30,'What you do',size=12), r(140,18,14,14,4,COMP,'stroke="#9fc3ca"'), t(161,30,'What the computer does by itself',size=12)]
o+=[t(155,64,'Computer 1',size=15,a='middle',w=700), t(525,64,'Computer 2',size=15,a='middle',w=700)]
o+=[you(20,78,270,'1 · YOU','Click “Pair a device”'), comp(20,140,52,'Shows a code: maple-river-42'), you(390,140,270,'2 · YOU','Type that code here')]
o+=[f'<path d="M296 166H384" stroke="{TEAL}" stroke-width="1.6" stroke-dasharray="4 4" fill="none" marker-end="url(#ar)"/>', t(340,157,'you read it',size=12,a='middle')]
for x in (20,390): o+=[comp(x,212,70,'Picks a secret number and','sends it sealed'), comp(x,294,70,'Has the other’s seal: now sends','its number, and checks the other’s'), six(x,376,270,'COMPUTER','482 · 913')]
o+=[both(247,'two seals'), both(329,'numbers'), t(340,416,'the same?',size=12,a='middle')]
o+=[you(20,458,640,'3 · YOU','Look at both screens. The same digits: click “They match” on both, and they are paired.')]
o+=['<path d="M20 536H660" stroke="#c9dcdf"/>', t(20,566,'If someone is in between',size=15,w=700)]
o+=[six(20,584,230,'COMPUTER 1','482 · 913'), r(280,584,120,70,10,'#fbe9e6',f'stroke="{RED}"'), t(340,615,'Someone',a='middle'), t(340,633,'in between',a='middle'), six(430,584,230,'COMPUTER 2','057 · 264')]
o+=[f'<path d="M254 619H276M404 619H426" stroke="{RED}" stroke-width="1.6"/>', t(20,682,'They’d have to seal their own number before seeing yours, so they can’t steer the digits to be the same.',size=12)]
o+=[you(20,698,640,'YOU','Different digits, or none on the other computer: click “They don’t match”. Nothing is paired.')]
o+=[t(20,780,'Trying again takes a new code, so there is one try per code: a chance of one in a million.',size=12)]
(OUT / 'pairing.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 806" width="680" height="806" role="img" aria-label="Pairing two computers: what you do, what each computer does, and the different digits you see when someone is in between" {F}>'+''.join(o)+'</svg>\n')
