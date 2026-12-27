"""Read-only loopback preview. Optional foreground HTTPS via a free Tailscale Serve port."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
from release import build, here, sri

types = {'.png':'image/png','.webmanifest':'application/manifest+json',
         '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
         '.js':'text/javascript; charset=utf-8'}

def load(directory):
    js=(directory/'sw.js').read_bytes()
    spec=json.JSONDecoder().raw_decode(js.decode().split(' = ',1)[1])[0]
    data={'sw.js':js}
    for ref, expected in spec['files'].items():
        if ref==spec['engine']:
            continue
        name=ref.partition('?')[0]
        target=directory/name
        if name!=Path(name).name or target.is_symlink() or target.suffix not in types:
            raise ValueError('Unexpected file')
        payload=target.read_bytes()
        if sri(payload)!=expected:
            raise ValueError('Inconsistent build')
        data[name]=payload
    if b'name="atlas-preview" content="read-only"' not in data['index.html']:
        raise ValueError('Only the read-only release can be served')
    return data

class Preview(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def do_GET(self):
        name=self.path.partition('?')[0][1:] or 'index.html'
        data=self.server.assets.get(name)
        if data is None:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Type',types[Path(name).suffix])
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.end_headers()
        if self.command=='GET':
            self.wfile.write(data)
    do_HEAD=do_GET

def main():
    options=argparse.ArgumentParser()
    options.add_argument('--phone',action='store_true',help='Foreground Tailscale Serve, accessible to permitted tailnet peers')
    options.add_argument('--https',type=int,default=18443)
    options.add_argument('--rehearse',action='store_true',help='Enable local good/broken update drills')
    args=options.parse_args()
    process=None
    port=str(args.https)
    if args.phone:
        cli=shutil.which('tailscale')
        if not cli:
            sys.exit('Tailscale CLI is required for --phone.')
        if not 1024<=args.https<=65535:
            sys.exit('Use an unused high port.')
        status=subprocess.run([cli,'serve','status','--json'],capture_output=True,check=True)
        if ('"'+port+'"') in status.stdout.decode() or (':'+port+'"') in status.stdout.decode():
            sys.exit('Port already configured. Choose another --https port.')
    with ThreadingHTTPServer(('127.0.0.1',0),Preview) as server:
        with tempfile.TemporaryDirectory() as tmp:
            build(Path(tmp), preview=True)
            server.assets=load(Path(tmp))
        url='http://127.0.0.1:'+str(server.server_port)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        print('Local preview:',url,flush=True)
        try:
            if args.phone:
                process=subprocess.Popen([cli,'serve','--https='+port,url],stdin=subprocess.DEVNULL)
                print('Open the HTTPS address printed by Tailscale. Use Ctrl+C to stop.',flush=True)
            if args.rehearse:
                import time
                while True:
                    action=input('Choose good, broken or quit > ').strip()
                    if action=='quit':
                        break
                    if action not in ('good','broken'):
                        continue
                    version=(here/'VERSION').read_text().strip()+'-'+action+'-'+str(time.time_ns())[-10:]
                    with tempfile.TemporaryDirectory() as tmp:
                        build(Path(tmp),version,action=='broken',preview=True)
                        server.assets=load(Path(tmp))
                    print('Serving local rehearsal',version,flush=True)
            elif process:
                sys.exit(process.wait())
            else:
                threading.Event().wait()
        except (EOFError,KeyboardInterrupt):
            pass
        finally:
            server.shutdown()
            if process and process.poll() is None:
                process.terminate()
                process.wait()

if __name__=='__main__':
    main()
