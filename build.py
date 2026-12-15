"""Rebuild the downloadable standalone app using only Python's standard library."""
from pathlib import Path
from base64 import b64encode
from html import escape
base=Path(__file__).resolve().parent
def txt(p): return (base/p).read_text()
def b64(p): return b64encode((base/p).read_bytes()).decode()
def bstr(s): return b64encode(s.encode()).decode()
css=txt('src/design.css')
for name in ['sans','serif','italic']:
 css=css.replace('%%'+name.upper()+'%%',b64('assets/'+name+'.woff2'))
waves=[]
for i in range(32):
 a=i/31
 waves.append(f'<path d="M0 {130+34*a:.1f} C120 {155-185*a:.1f} 135 {50+215*a:.1f} 245 {96+44*a:.1f} S420 {200*a-50:.1f} 484 {116+50*a:.1f} S570 {200-148*a:.1f} 640 {80+108*a:.1f}"/>')
art=txt('src/strings.svg').replace('%%WAVES%%',''.join(waves))
worker='\n;\n'.join([txt('vendor/mpg123-decoder.min.js').split('//# sourceMappingURL')[0],txt('vendor/WasmMediaEncoder.min.js'),"const MP3_BINARY='"+b64('vendor/mp3.wasm')+"';",txt('src/audio.js'),txt('src/separate.js'),txt('src/trials.js'),txt('src/worker.js')])
js="const WORKER_BINARY='"+bstr(worker)+"',DEMO_AUDIO='"+b64('assets/andante.mp3')+"',DEMO_SCORE='"+b64('assets/andante.mxl')+"';\n"+txt('src/score.js')+'\n'+txt('src/ui.js')+'\n'+txt('src/advisor.js')
assert '</script' not in js
credits='\n'.join(txt('vendor/'+s) for s in ['credits.txt','LICENSE','DM-Sans-LICENSE','Newsreader-LICENSE','LGPL-2.1'])
page=txt('src/index.html').replace('%%TUNE%%',txt('src/tune.html')).replace('%%CSS%%',css).replace('%%ART%%',art).replace('%%SCRIPTS%%',js).replace('%%CREDITS%%',escape(credits))
# Keep the illustrated guide available in the standalone and Mac editions.
pages=txt('assets/guide/pages.txt').splitlines()
images=''.join(f'<img loading="lazy" width="1188" height="1836" alt="{escape(label)}" src="data:image/png;base64,{b64(f"assets/guide/{i}.png")}">' for i,label in enumerate(pages,1))
page=page.replace('%%GUIDE_PAGES%%',images).replace('%%GUIDE_PDF%%',b64('assets/guide/Part-Minus.pdf'))
assert '%%' not in page
for name in ['index.html','Part-Minus.html']:
 (base/'docs').mkdir(exist_ok=True)
 (base/'docs'/name).write_text(page)
print('Built',len(page),'characters')
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
# The portable web release has no runtime of its own. A separate personal
# Mac package adds a loopback-only local process for optional plan sign-in.
with ZipFile(base/'docs/Part-Minus-Mac.zip','w',compression=ZIP_DEFLATED) as z:
 for src in ['docs/Part-Minus.html','mac/start.cjs','mac/session.cjs','mac/score-engine.cjs','mac/README.txt','mac/Start-Part-Minus.command']:
  e=ZipInfo('Part-Minus/'+Path(src).name,(2026,12,13,0,0,0))
  e.create_system=3
  e.external_attr=(0o100755 if src.endswith('.command') else 0o100644)<<16
  z.writestr(e,(base/src).read_bytes(),compress_type=ZIP_DEFLATED)
