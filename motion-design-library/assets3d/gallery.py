"""Loopback contact sheet. Routes expose records and reviewed viewer code, never a file tree."""
from contextlib import closing
from html import escape as h
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from catalog import connect, lookup, search
from library import ROOT, contained

HERE = Path(__file__).parent
FONT = HERE.parents[1] / '.agents/skills/motionlab/assets/fonts/Manrope-Variable.ttf'
MODULES = {'build/three.module.js','examples/jsm/loaders/GLTFLoader.js',
           'examples/jsm/utils/BufferGeometryUtils.js','examples/jsm/controls/OrbitControls.js'}
POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"


def page(body):
    return ('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>Библиотека 3D · MotionLab</title><link rel="stylesheet" href="/catalog.css">'
            '<main>' + body + '</main></html>').encode()


def options(items, current):
    return ''.join(f'<option value="{h(v)}"{(" selected" if v == current else "")}>{h(label)}</option>' for v,label in items)


def listing(db, args):
    query = args.get('q','')[:160]
    kind, category, style, anim = (args.get(k,'') for k in ('type','category','style','animated'))
    page_no = min(100000,max(0,int(args.get('p','0'))))
    rows = search(db,query,kind,category,style,anim,13,page_no*12)
    categories = [r[0] for r in db.execute('select distinct category from assets order by category')]
    form = ('<header><span>MotionLab</span><h1>Библиотека 3D</h1></header><form action="/">'
        f'<label class="query">Найти ассет<input name="q" value="{h(query)}" placeholder="Например, wind turbine" type="search"></label>'
        f'<label>Тип<select name="type">{options([("","Все типы"),("scene","Сцены"),("glb","GLB-модели")],kind)}</select></label>'
        f'<label>Категория<select name="category">{options([("","Все категории")]+[(x,x.replace("_"," ")) for x in categories],category)}</select></label>'
        f'<label>Стиль<select name="style">{options([("","Все стили")]+[(x,x) for x in ("voxel","low-poly","stylized","schematic","isometric","realistic","cartoon","industrial","minimalist","medieval","sci-fi")],style)}</select></label>'
        f'<label>Движение<select name="animated">{options([("","Любое"),("1","С признаками анимации"),("0","Без подтверждения")],anim)}</select></label>'
        '<button>Найти</button></form>')
    cards = ''.join(f'<a class="card" href="/item/{h(r["id"])}"><img alt="" loading="lazy" src="/image/{h(r["id"])}">'
                    f'<div><small>{"GLB" if r["kind"]=="glb" else "Three.js"} · {h(r["id"])}</small><strong>{h(r["title"])}</strong></div></a>' for r in rows[:12])
    nav = []
    for ok, n, label in [(page_no>0,page_no-1,'← Назад'),(len(rows)>12,page_no+1,'Дальше →')]:
        if ok:
            nav.append('<a href="/?' + h(urlencode({**args,'p':n})) + '">' + label + '</a>')
    return page(form + ('<section class="grid">' + cards + '</section>' if cards else
                        '<p>Совпадений нет. Попробуйте короткое английское название или снимите фильтры.</p>') + '<nav>' + ' '.join(nav) + '</nav>')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send(self, body, mime, policy=POLICY):
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Content-Security-Policy', policy)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            return self.send_error(403)
        path = urlsplit(self.path)
        if len(self.path) > 2048:
            return self.send_error(414)
        try:
            if path.path in ('/catalog.css','/viewer.js','/font.ttf'):
                file,mime = {'/catalog.css':(HERE/'catalog.css','text/css'),'/viewer.js':(HERE/'viewer.js','text/javascript'),
                             '/font.ttf':(FONT,'font/ttf')}[path.path]
                return self.send(file.read_bytes(),mime)
            if path.path.removeprefix('/three/') in MODULES and path.path.startswith('/three/'):
                file = ROOT / 'runtime/node_modules/three' / path.path[7:]
                return self.send(file.read_bytes(),'text/javascript')
            with closing(connect()) as db:
                if path.path == '/':
                    args = {k:v[0] for k,v in parse_qs(path.query,max_num_fields=8).items()}
                    return self.send(listing(db,args),'text/html; charset=utf-8')
                _, action, key = path.path.split('/')
                row = lookup(db,key)
                if row is None:
                    return self.send_error(404)
                if action == 'item':
                    back = '<a href="/">← Библиотека 3D</a>'
                    detail = f'<header>{back}<h1>{h(row["title"])}</h1></header><article><img class="hero" alt="{h(row["title"])}" src="/image/{h(key)}">'
                    detail += f'<aside><small>{h(key)}</small><p>{h(row["description"])}</p><p>{h(row["category"])} · {h(row["motion"])}</p>'
                    if row['model'] and 'external-glb-uri' not in row['flags']:
                        detail += f'<p><a class="button" href="/view/{h(key)}">Открыть модель в 3D</a></p>'
                    if row['source']:
                        detail += f'<p><a href="/text/{h(key)}">Посмотреть HTML как текст</a></p>'
                    if row['kind'] == 'scene':
                        detail += f'<p>Для интерактивного оригинала в Windows Sandbox</p><code>python motion-design-library/assets3d/isolate.py {h(key)}</code>'
                    return self.send(page(detail+'</aside></article>'),'text/html; charset=utf-8')
                if action == 'view' and row['model'] and 'external-glb-uri' not in row['flags']:
                    mapping = '{"imports":{"three":"/three/build/three.module.js"}}'
                    from hashlib import sha256
                    from base64 import b64encode
                    digest = b64encode(sha256(mapping.encode()).digest()).decode()
                    body = f'<a href="/item/{h(key)}">← Карточка ассета</a><h1>{h(row["title"])}</h1><div id="view" data-id="{h(key)}"></div><p id="status" role="status">Загрузка модели…</p><script type="importmap">{mapping}</script><script type="module" src="/viewer.js"></script>'
                    return self.send(page(body),'text/html; charset=utf-8',POLICY.replace("script-src 'self'",f"script-src 'self' 'sha256-{digest}'"))
                field = {'image':'preview','text':'source','model':'model'}.get(action)
                if field and row[field]:
                    file = contained(ROOT, ROOT / row[field])
                    mime = {'.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'}.get(file.suffix,'text/plain; charset=utf-8') if field == 'preview' else ('model/gltf-binary' if field == 'model' else 'text/plain; charset=utf-8')
                    return self.send(file.read_bytes(),mime,"sandbox; default-src 'none'")
                return self.send_error(404)
        except (ValueError, KeyError, OSError):
            return self.send_error(404)


def serve_catalog(port):
    with ThreadingHTTPServer(('127.0.0.1',port),Handler) as server:
        print(f'http://127.0.0.1:{server.server_port}/',flush=True)
        server.serve_forever()
