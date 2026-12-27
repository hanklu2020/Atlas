"""Build the static shell. No runtime bundler or third-party dependencies."""
from pathlib import Path
import base64
import hashlib
import json
import re

here = Path(__file__).resolve().parent

def sri(data):
    return "sha384-" + base64.b64encode(hashlib.sha384(data).digest()).decode()

def build(out, version=None, broken=False, preview=False):
    source = here/'site'
    version = version or (here/'VERSION').read_text(encoding='utf8').strip()
    if not re.fullmatch('[a-zA-Z0-9.-]+', version):
        raise ValueError('invalid version')
    out.mkdir(exist_ok=True, parents=True)
    html = (source/'index.html').read_text(encoding='utf8').replace('__VERSION__',version)
    if not preview:
        html = html.replace('    <meta name="atlas-preview" content="read-only" />\n', "")
    # Preserve document order and the independent early startup guard.
    scripts = re.findall(r'<script src="([\w-]+\.js)"></script>',html)
    if scripts[0]!='boot.js' or scripts[-1]!='main.js' or len(set(scripts))!=len(scripts):
        raise ValueError('script order')
    if set(scripts)!={p.name for p in source.glob('*.js')}:
        raise ValueError('unexpected or missing source')
    bundle = bytearray()
    for name in scripts[1:]:
        code=(source/name).read_bytes()
        if name=='main.js' and broken:
            code=b'throw Error("startup test");'
        bundle.extend(b'// '+name.encode()+b'\n'+code+b'\n;\n')
        html=html.replace('<script src="'+name+'"></script>',
                          '<script src="atlas.js"></script>' if name=='main.js' else '')
    html=re.sub(r"\n(?:[ \t]*\n)+","\n",html)
    assets={'atlas.js':bytes(bundle),'boot.js':(source/'boot.js').read_bytes()}
    for p in sorted(source.iterdir()):
        if p.name=='index.html' or p.name in scripts:
            continue
        if p.suffix not in ('.css','.png','.webmanifest'):
            raise ValueError(p.name)
        assets[p.name]=p.read_bytes()
    files={}
    for name,content in assets.items():
        key=name
        if name.endswith(('.css','.js')):
            key+='?v='+version
            if html.count('"'+name+'"')!=1:
                raise ValueError('missing reference '+name)
            html=html.replace('"'+name+'"','"'+key+'" integrity="'+sri(content)+'"')
        files[key]=sri(content)
    engine,engine_sri=re.search(r'src="(https://cdn[^"]+)"\s+integrity="([^"]+)"',html).groups()
    files[engine]=engine_sri
    assets['index.html']=html.encode()
    files['index.html']=sri(assets['index.html'])
    manifest=dict(files=files,version=version,engine=engine,
                  id=version+'-'+hashlib.sha256(html.encode()).hexdigest()[:16])
    worker=(here/'worker.js').read_text(encoding='utf8')
    assets['sw.js']=('const RELEASE = '+json.dumps(manifest,indent=2)+';\n'+worker).encode()
    if any(p.name not in assets or p.is_symlink() for p in out.iterdir()):
        raise ValueError('Use a clean, dedicated output folder')
    for name,content in assets.items():
        (out/name).write_bytes(content)

if __name__=='__main__':
    build(here/'dist')
