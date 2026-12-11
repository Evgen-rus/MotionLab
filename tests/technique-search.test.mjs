import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {lookup} from '../motion-design-library/find.mjs';
import * as motion from '../motion-design-library/shot-motion.mjs';

const library = new URL('../motion-design-library/', import.meta.url);
const read = path => readFileSync(new URL(path,library),'utf8');
const full = id => lookup(['--id',id]);

test('director tasks select the appropriate shot and distinguish similar actions', () => {
  for (const [request,id] of [
    ['Приблизь исправленную фразу и дай дочитать её до конца','focus'],
    ['Поверни телефон боком, но оставь нашу запись на его экране','screen'],
    ['В вертикальном ролике покажи всю кофемашину, включая ручку','fit'],
    ['Пусть стрелка указывает на разъём, даже когда коробка поворачивается','anchor'],
    ['Вынеси ответ из переписки отдельной карточкой','lift'],
    ['Смени фон, пока коробка едет вправо. Пусть она едет дальше без рывка','match'],
    ['Проведи точку по проводу и покажи крупно, куда пришёл сигнал','carry'],
    ['Покажи, куда уйдёт заявка, если проверку она не пройдёт','process'],
    ['Сравни продажи двух магазинов за март','bars'],
    ['Покажи, в каком месяце продажи начали падать','trend'],
    ['Пусть полоски двигаются в такт моей речи и замирают в паузах','voice'],
    ['В конце преврати кнопку приложения в знак компании','brand'],
    ['Приблизить ответ','focus'],['Вынести ответ','lift'],
    ['Два диска кажутся одинаковыми на разной глубине','perspective'],
    ['Собери фигуру из частиц','particles'],['Облёт вокруг флакона','orbit'],
    ['Фактурный фон с зерном','gradient'],['Цифры на перекидном табло','10'],
    ['Пусть буквы заголовка появляются по очереди снизу','3'],
    ['Столбчатая диаграмма выручки по кварталам','bars'],
    ['Как менялась выручка за три года','trend'],
    ['Выделить одну строку кода','code'],['fit_camera','fit']
  ]) {
    const results = lookup([request]);
    assert.equal(results[0]?.id,id,request);
    assert.ok(results.length <= 3);
    assert.ok(!('example' in results[0]));
    assert.deepEqual(lookup([request,'--limit','1']),results.slice(0,1));
  }
});

test('all recipe cards point to actual headings, sources, local examples and controls', () => {
  const list = lookup(['--list']);
  assert.equal(list.length,60);
  assert.equal(new Set(list.map(r=>r.id)).size,60);
  for (const {id,name} of list) {
    const card = full(id);
    assert.equal(lookup([name])[0]?.id,id,name);
    for (const field of ['result','use','reference','primitive','controls','cost','example','limitation']) {
      assert.ok(card[field]?.trim(),id+' '+field);
    }
    assert.ok(!('terms' in card));
    const [ref,line] = card.reference.split(':');
    if (line) {
      assert.equal(read(card.source).split(/\r?\n/)[card.line-1],'## '+id+'. '+name);
      assert.ok(read(ref).split(/\r?\n/)[line-1].startsWith(id+'. **'+name+'.**'));
      assert.match(card.example,/^Псевдокод/);
    } else {
      assert.ok(read(ref).length && read(card.source).length);
    }
    for (const file of [...(card.files ?? []), ...(card.demo?.files ?? [])]) assert.ok(read(file).length);
    if (card.mode==='module') {
      assert.ok(read(card.module).length);
      for (const [,fn] of card.example.matchAll(/\b(\w+)\(/g)) {
        if (!['move','seek'].includes(fn)) assert.equal(typeof motion[fn],'function',fn);
      }
    }
    if (card.demo) assert.ok(card.demo.seconds>0 && card.demo.seconds<10);
    if (card.engine!=='motionlab') assert.ok(card.requires);
  }
});

test('search runs offline from another cwd, scopes results, rejects invalid filters and unknown IDs', () => {
  const ids = lookup(['--list','--ready']).map(r=>r.id);
  assert.deepEqual(ids,['1','3','7','17','38','focus','lift','reveal','match','carry','brand','voice','bars']);
  assert.deepEqual(lookup(['--engine','three','--ready','--list']),[]);
  assert.equal(lookup(['частицы','--engine','three'])[0].id,'31');
  assert.equal(lookup(['частицы','--engine','bari'])[0].id,'particles');
  assert.equal(lookup(['УКАЖИ НА РАЗЪЕМ!','--ready']).length,0);
  assert.deepEqual(lookup(['построй грузовой терминал']),[]);
  assert.deepEqual(lookup(['перевести фокус с переднего плана на задний']),[]);
  assert.deepEqual(lookup(['запись на экране']).map(r=>r.id),['screen']);
  for (const args of [[],['--id','../README.md'],['--id','1','--ready'],['--list','текст'],
    ['кадр','--limit','5'],['кадр','--engine','all'],['--bad'],['x'.repeat(513)]]) {
    assert.throws(()=>lookup(args));
  }
  const command = fileURLToPath(new URL('find.mjs',library));
  const args = ['ДАЙ ДОЧИТАТЬ ФРАЗУ','--ready','--limit','1'];
  const out = execFileSync(process.execPath,[command,...args],{cwd:tmpdir(),encoding:'utf8'});
  assert.deepEqual(JSON.parse(out),lookup(args));
  assert.equal(JSON.parse(out)[0].id,'focus');
});
