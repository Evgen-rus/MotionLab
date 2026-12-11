// Read only bundled references. Neither the query nor the returned examples become file paths or code.
import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {details, shots} from './techniques.mjs';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const samples = {1: 2.05, 3: 0.1, 7: 4.27, 17: 6.2, 38: 8.18};
const words = text => text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').match(/[\p{L}\p{N}]+/gu) ?? [];

function readRecipes() {
  const reference = 'upstream/motion_library.md';
  const originals = read(reference).split('\n');
  const records = [];
  for (const source of ['typography.md', 'shapes.md', '3d.md', 'camera.md']) {
    const doc = read(source);
    const headings = [...doc.matchAll(/^## (\d+)\. (.+)$/gm)];
    for (const [index, match] of headings.entries()) {
      const [,id,name] = match;
      const body = doc.slice(match.index, headings[index + 1]?.index);
      const summary = body.match(/^\*\*Результат:\*\* (.+?) \*\*Когда:\*\* (.+)$/m);
      const code = body.match(/^\x60{3}js\n([\s\S]*?)\n\x60{3}$/m);
      const upstream = originals.findIndex(line => line.startsWith(id + '. **' + name + '.**'));
      if (!summary || !code || !details[id] || upstream < 0 || +id !== records.length + 1) {
        throw Error('Проверьте рецепт ' + id + ' в ' + source);
      }
      const [,result,use] = summary;
      const [terms,primitive,controls,cost,limitation] = details[id];
      const three = source === '3d.md';
      const demo = samples[id] == null ? undefined :
        {files: ['demos/landscape.html', 'demos/portrait.html'], seconds: samples[id]};
      records.push({id,name,terms,primitive,controls,cost,limitation,result,use,source,
        line: doc.slice(0, match.index).split('\n').length,
        reference: reference + ':' + (upstream + 1), example: 'Псевдокод для seek(t)\n' + code[1],
        engine: three ? 'three' : 'motionlab', mode: demo ? 'demo' : 'recipe', demo,
        requires: three ? 'Локальный Three.js и WebGL. Зависимости см. в рецепте.' : undefined});
    }
  }
  if (records.length !== Object.keys(details).length) throw Error('Проверьте комплектность каталога');
  return records;
}

const catalogue = [...readRecipes(), ...shots.map(shot => ({
  ...shot, reference: shot.mode === 'module' ? 'commercial-shot-sources.md' : shot.source
}))];
function brief({id,name,mode,engine,result}) {
  return {id,name,mode,engine,result};
}
function rank(record, query, tokens) {
  const title = words(record.name);
  if (query === record.id || query === title.join(' ')) return 1000;
  const hints = record.terms.split(' ');
  if (hints.includes(query.replaceAll(' ', '_'))) return 50;
  let score = 0;
  for (const token of tokens) {
    if (title.includes(token)) score += 5;
    else if (hints.some(stem => token.startsWith(stem))) score += 4;
  }
  return score;
}

const help = [
  'node motion-design-library/find.mjs "задача" [--ready] [--engine bari|motionlab|three] [--limit 1..3]',
  'node motion-design-library/find.mjs --id focus',
  'node motion-design-library/find.mjs --list [--ready] [--engine bari|motionlab|three]',
  '--ready выбирает встроенные примеры и модули MotionLab с демонстрацией.'
].join('\n');

export function lookup(args) {
  const {values, positionals} = parseArgs({args, allowPositionals: true, options: {
    id: {type:'string'}, list: {type:'boolean'}, ready: {type:'boolean'},
    limit: {type:'string'}, engine: {type:'string'}, help: {type:'boolean'}
  }});
  if (values.help) return help;
  if (values.id != null) {
    if (Object.keys(values).length !== 1 || positionals.length) throw Error(help);
    const record = catalogue.find(r => r.id === values.id);
    if (!record) throw Error('Приём не найден. Используйте --list.');
    const {terms, ...card} = record;
    return card;
  }
  const {engine, ready, list, limit = '3'} = values;
  if (!/^[1-3]$/.test(limit) || (engine != null && !['bari','motionlab','three'].includes(engine))) throw Error(help);
  const pool = catalogue.filter(r => (!ready || r.demo) && (!engine || engine === r.engine));
  if (list) {
    if (positionals.length || values.limit != null) throw Error(help);
    return pool.map(brief);
  }
  const text = positionals.join(' ');
  if (!text.trim() || text.length > 512) throw Error(help);
  const query = words(text);
  const tokens = [...new Set(query.filter(word => word.length >= 3 && !['что','это','или','как','the','with','and'].includes(word)))];
  return pool.map(record => ({record, score: rank(record, query.join(' '), tokens)}))
    .filter(row => row.score > 0)
    .sort((a,b) => b.score - a.score)
    .slice(0, Number(limit)).map(row => brief(row.record));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const result = lookup(process.argv.slice(2));
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
