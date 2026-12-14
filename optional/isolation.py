"""Test ordinary Chromium profiles and HTTP routing entirely on loopback."""
import os
import json
import subprocess
import tempfile
import threading
from contextlib import ExitStack
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, Error as BrowserError

module = Path(__file__).resolve().parents[1] / 'runtime.mjs'

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass
    def do_CONNECT(self):
        self.send_error(502)
    def do_GET(self):
        if not self.headers.get('Host','').startswith('orbit.test:'):
            self.send_error(502)
            return
        self.server.requests.append([self.path,self.headers.get('Cookie','')])
        body=f'<body>{self.server.tag}</body>'.encode()
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

def serve(tag, stack):
    service=ThreadingHTTPServer(('127.0.0.1',0), Handler)
    service.tag=tag
    service.requests=[]
    service.url='http://127.0.0.1:'+str(service.server_port)
    thread=threading.Thread(target=service.serve_forever,kwargs={'poll_interval':0.03},daemon=True)
    thread.start()
    stack.callback(service.server_close)
    stack.callback(service.shutdown)
    return service

def runtime_args(directory, endpoint, url):
    data=json.dumps(dict(dir=directory,endpoint=endpoint,urls=[url]))
    script='import { buildArgs } from '+json.dumps(module.as_uri())+'; console.log(JSON.stringify(buildArgs(JSON.parse(process.argv[1]))));'
    return json.loads(subprocess.check_output(['node','--input-type=module','-e',script,data], text=True))

def new_browser(d,service):
    args=runtime_args(d,service.url,url)
    print(service.tag,'using','Orbit/runtime.mjs','args',args,flush=True)
    # Playwright supplies this exact switch to Chromium's persistent context.
    assert args.count('--user-data-dir='+d)==1, args
    args.remove('--user-data-dir='+d)
    assert args.count('--proxy-server='+service.url)==1, args
    assert url in args, args
    # Navigate explicitly so browser can be inspected before and after navigation.
    args.remove(url)
    ctx=p.chromium.launch_persistent_context(d,executable_path=os.getenv('ORBIT_TEST_CHROME'),headless=True,
        args=args+['--disable-gpu','--disable-background-networking',
          '--host-resolver-rules=MAP orbit.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
        timeout=12000)
    ctx.set_default_timeout(5000)
    stack.callback(ctx.close)
    page=ctx.pages[0] if ctx.pages else ctx.new_page()
    return ctx, page

def read_state(page):
    return page.evaluate('() => [document.body.innerText.trim(),document.cookie,localStorage.getItem("test")]')
def nav(page, expect, phase):
    page.goto(url+'?stage='+phase,wait_until='load')
    actual=read_state(page)
    print(phase,actual,flush=True)
    assert actual==expect,(phase,actual,expect)
def store(page,tag):
    page.evaluate("""(id)=>{document.cookie='test='+id+'; path=/; max-age=3600; SameSite=Lax';localStorage.setItem('test', id)}""",tag)
    assert read_state(page)==[tag,'test='+tag,tag]

with tempfile.TemporaryDirectory(prefix='orbit-smoke-') as tmp, sync_playwright() as p, ExitStack() as stack:
    A=serve('A',stack)
    B=serve('B',stack)
    direct=serve('DIRECT',stack)
    url=f'http://orbit.test:{direct.server_port}/demo'
    adir,bdir=str(Path(tmp)/'browser A'),str(Path(tmp)/'browser B')
    a,ap=new_browser(adir,A)
    nav(ap,['A','',None],'A-initial')
    store(ap,'A')
    b,bp=new_browser(bdir,B)
    nav(bp,['B','',None],'B-initial')
    store(bp,'B')
    nav(ap,['A','test=A','A'],'A-during-B')
    nav(bp,['B','test=B','B'],'B-during-A')
    a.close()
    b.close()
    a,ap=new_browser(adir,A)
    b,bp=new_browser(bdir,B)
    nav(ap,['A','test=A','A'],'A-reopen')
    nav(bp,['B','test=B','B'],'B-reopen')
    a.close()
    a,ap=new_browser(adir,B)
    nav(ap,['B','test=A','A'],'A-on-B-route')
    nav(bp,['B','test=B','B'],'B-same-route')
    a.close()
    a,ap=new_browser(adir,A)
    nav(ap,['A','test=A','A'],'A-restore')
    A.shutdown()
    A.server_close()
    try:
        ap.goto(url+'?stage=failed-A')
    except BrowserError as err:
        print('A-broken',str(err).splitlines()[0],flush=True)
        assert 'ERR_PROXY_CONNECTION_FAILED' in str(err)
    else:
        raise AssertionError('Expected a proxy failure')
    nav(bp,['B','test=B','B'],'B-while-A-broken')
    assert direct.requests==[],direct.requests
    print('DIRECT requests',direct.requests)
    print('A requests',A.requests)
    print('B requests',B.requests)
    assert any('A-reopen' in path and cookie=='test=A' for path,cookie in A.requests)
    assert any('B-reopen' in path and cookie=='test=B' for path,cookie in B.requests)
    assert all(cookie!='test=B' for path,cookie in A.requests)
    assert all(('A-on-B-route' in path or cookie!='test=A') for path,cookie in B.requests if '/demo?' in path)
print('PASS','runtime')
