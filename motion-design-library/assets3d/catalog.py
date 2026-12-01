"""Compact offline asset search. No dataset imports, directory walks, or network clients."""
import argparse
import json
import re
import sqlite3
import sys
from contextlib import closing

from library import ROOT


def connect():
    db = sqlite3.connect((ROOT / 'catalog.sqlite').as_uri() + '?mode=ro', uri=True)
    db.row_factory = sqlite3.Row
    return db


def search(db, query='', kind='', category='', style='', animated='', limit=4, offset=0):
    words = re.findall(r'[^\W_]+', query[:160], re.UNICODE)[:12]
    sql = ' from assets a'
    where, params = [], []
    if words:
        sql += ' join search s on s.rowid=a.rowid'
        where.append('search match ?')
        params.append(' AND '.join('"' + w + '"' for w in words))
    for column, value in [('kind',kind),('category',category),('animated',animated)]:
        if value != '':
            where.append('a.' + column + '=?')
            params.append(value)
    if style:
        where.append("instr(' '||a.style||' ', ' '||?||' ')>0")
        params.append(style.lower())
    if where:
        sql += ' where ' + ' and '.join(where)
    order = 'bm25(search,9,3,2,1),a.id' if words else 'a.id'
    sql += ' order by ' + order + ' limit ? offset ?'
    return [dict(row) for row in db.execute(
        'select a.id,a.title,substr(a.description,1,145) description,a.kind,coalesce(a.model,a.source) path' + sql,
        [*params, min(max(limit,1),25),max(offset,0)])]


def lookup(db, key):
    return db.execute('select * from assets where id=?', (key,)).fetchone()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmd = parser.add_subparsers(dest='command', required=True)
    find = cmd.add_parser('search')
    find.add_argument('query', nargs='?', default='')
    find.add_argument('--type', choices=['scene','glb'], default='')
    find.add_argument('--category', default='')
    find.add_argument('--style', default='')
    find.add_argument('--animated', choices=['0','1'], default='')
    find.add_argument('--limit', type=int, choices=range(1,11), default=4, metavar='1..10')
    one = cmd.add_parser('get')
    one.add_argument('id')
    one.add_argument('--file', choices=['source','model','preview','license'])
    serve = cmd.add_parser('serve')
    serve.add_argument('--port', type=int, default=0)
    args = parser.parse_args()
    if not (ROOT / 'catalog.sqlite').is_file():
        parser.exit(1, f'No index at {ROOT}. Build the library or set MOTIONLAB_ASSETS.\n')
    if args.command == 'serve':
        from gallery import serve_catalog
        serve_catalog(args.port)
        return
    with closing(connect()) as db:
        if args.command == 'search':
            for row in search(db, args.query,args.type,args.category,args.style,args.animated,args.limit):
                row['path'] = str(ROOT / row['path'])
                print(json.dumps(row, ensure_ascii=False))
            return
        row = lookup(db, args.id)
        if row is None:
            parser.exit(1,'Unknown asset ID\n')
        if args.file:
            if not row[args.file]:
                parser.exit(1, 'This asset has no such file\n')
            print(ROOT / row[args.file])
        else:
            out = {k:row[k] for k in ('id','title','category','style','motion','flags','collection','revision')}
            out.update({k:str(ROOT / row[k]) for k in ('source','model','preview','license') if row[k]})
            print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    main()
