# Walzer в MotionLab

Walzer — основной путь для новых синтетических музыкальных фраз и эффектов.
Он принимает JSON Score v2 и рендерит его локальным Rust/WASM. Агент пишет
партитуру и правит её после прослушивания. Для композиции используй
[аранжировку](arrangement.md), [гармонию](harmony.md), [стилевые карты](style-maps.md)
и [музыку к изображению](film-score.md) из Music Production. Для существующих
партитур `music-production/v1`, записанных инструментов, Surge XT, MIDI и
отдельных стемов используй штатный формат Music Production.

## Партитура

Сохрани редактируемый `score.walzer.json` в папке звука проекта. Времена `t`,
`d`, `seconds` и `tail` задаются в секундах. Для музыкальных фраз `cycles`
может равняться числу тактов, `cps` — BPM / (60 × долей в такте), `seconds`
— `cycles / cps`. Разложи бас, гармонию, мотив и перкуссию по `tracks` и назови
их. У событий `track` и `orbit` — индексы с нуля. Отсортируй события по `t`.

```json
{
  "version": 2,
  "title": "Object arrival",
  "cps": 2,
  "cycles": 1,
  "seconds": 0.5,
  "loop": false,
  "tail": 0.3,
  "seed": 42,
  "tracks": [{ "name": "Chime" }],
  "orbits": [{ "roomtype": "algorithmic", "roomsize": 1.2, "roomlp": 4500 }],
  "events": [
    {
      "t": 0,
      "d": 0.15,
      "track": 0,
      "src": { "wave": "sine" },
      "note": 72,
      "p": { "gain": 0.65, "attack": 0.008, "decay": 0.13, "sustain": 0.1,
             "release": 0.17, "fmi": 0.7, "fmh": 2, "room": 0.15 }
    }
  ]
}
```

Для баса подходят `triangle` и `sine`, для пэдов — `triangle` и `sawtooth`, для
перкуссии — `kick`, `snare`, `hat` и `clap`. Используй FM для стеклянных и
металлических атак. Шум `white`, `pink` и `brown` с огибающими и фильтрами
подходит для подлётов и переходов. Полезные параметры `cutoff`, `hcutoff`,
`bandf`, `pan` (0 слева, 1 справа), а также `delay` и `room` для шин.
Сохраняй место для хвоста и смыслового окончания музыкальной фразы. Рендер
принимает встроенный синтез и длительность до 120 секунд вместе с хвостом.

## Рендер и монтаж

Используй локальный Python Music Production и Node.js из окружения MotionLab.
`studio.py` распознаёт формат по содержимому. `<audio-skill>` — абсолютный
путь до этой папки скилла.

```powershell
& "<audio-skill>/.venv/Scripts/python.exe" "<audio-skill>/scripts/studio.py" validate "score.walzer.json"
& "<audio-skill>/.venv/Scripts/python.exe" "<audio-skill>/scripts/studio.py" render "score.walzer.json" --output "render-01"
```

В новой папке будут `master.wav` (48 кГц, PCM24, стерео), копия партитуры и
`report.json` с длительностью, пиком, количеством событий и хешем движка.
Если нужен файл проверки перед рендером, вызови `studio.py review` с новой
папкой `--output`. Для правок измени партитуру и укажи новую папку рендера.
Прослушай WAV, проверь баланс под речью и хвост.

Задавай тайминги акцентов относительно визуальных событий. Для видео храни
отдельный WAV на каждый перемещаемый эффект. Сведи их с музыкой и голосом
через существующий `audio-cues.mjs` и передай один микс в `render.mjs --audio`.
Передача в `job.audio` и согласование идут по
[профилю MotionLab](motionlab.md#handoff-to-a-video-project).

Рендер принимает данные JSON. Готовый WASM хранится вместе с хешем, lock-файлом
и лицензиями в [assets/walzer](../assets/walzer/). Node запускает модуль без
системных импортов и ограничивает доступ к файлам. Установка npm-пакетов,
исполнение JavaScript-партитур и сетевые звуковые библиотеки этому пути не нужны.

## Обновление движка

В `build.json` записаны коммит исходников, версия компилятора, параметры и
хеши текущей сборки. Для её воспроизведения возьми этот коммит, положи
поставляемый `Cargo.lock` в корень исходников и собери библиотеку
`cargo build --locked --offline -p music-engine --lib --profile wasm --target wasm32-unknown-unknown`
с Rust 1.100.1 и доступной локальной целью WASM. Для цели выставь
`-C link-arg=--max-memory=268435456` и `--remap-path-prefix=<local build root>=/walzer-build`.
Храни toolchain, registry cache и `target` внутри игнорируемой папки MotionLab.
При обновлении исходников повторно сверь используемые версии Rust-зависимостей,
положи их уведомления рядом с WASM и обнови lock и хеш. Проверяй новый бинарник
на той же партитуре и сравнивай WAV перед заменой.
