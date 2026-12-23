# Portable tools

## Local editing Workbench

Workbench has two modes: “Монтаж” retains footage/audio editing and MP4 export; “Структура сцены” inspects authored HTML without editing it or bypassing render approvals. It discovers the project's explicit `versions[].scene` and `approval.source` HTML paths from `job.json`. The viewer is sandboxed, only serves resources within that scene directory, blocks external resources/API access, mutes scene media, and drives the real `window.__video.seek` contract. Copy context includes the relative and absolute source path, SHA-256 of that HTML revision, scene and element identity, content, appearance, motion description and current time. A changed HTML source must be refreshed before copying. Clipboard denial offers selectable output for Ctrl+C, never an input for a change request. Updating only an external asset requires manual “Обновить сцену”. No metadata is inferred from rendered MP4 pixels.

Mark new scenes explicitly (the bundled `assets/scene.html` is a working example):

```html
<section data-scene-id="intro" data-scene-name="Вступление" data-start="0" data-end="6">
  <h1 data-element-id="headline" data-element-name="Заголовок"
      data-element-type="Текст" data-start="0.4" data-end="6"
      data-motion="Появление снизу · 0,6 с">Текст ролика</h1>
</section>
```

Element IDs must be unique across the HTML, begin with a Latin letter, and use only Latin letters, digits, `_` and `-`. Omitted element times inherit their scene's interval; omitted scene times cover the full video. Describe motion accurately; do not change an existing `[data-motion]` selector's membership accidentally. Elements outside scene groups appear in every scene. Unmarked scenes can be previewed but show a clear no-elements message. Maintain IDs across revisions so copied requests still identify the intended element. This mode is a view and selection tool; it does not introduce a new scene renderer or replace `edit.json`.

Open a named project's dark video-editing UI (runs on `127.0.0.1` only):

`node "<skill>/scripts/workbench.mjs" --project "Название ролика"`

Import files through the browser or through the agent conversation:

`node "<skill>/scripts/workbench.mjs" --project "Название ролика" --import "<local video path>"`

Apply a limited natural-language command: `--command "Раздели клип 1 на 3"`. Other examples: `Обрежь клип 1 с 2 до 5`, `Перемести клип 2 на позицию 1`, `Убери звук у клипа 1`, `Формат 9:16`. For any other phrasing, the agent maps the request to an operation such as `--action '{"type":"trim","index":1,"start":2,"end":5}'`. Supported video action types: `append` with mediaId, `trim` with index/start/end, `split` with index/at (source-relative seconds), `move` with index/to, `remove` with index, `mute` with index/muted, `format` with format. Additional actions: `detach` with video index; `audio` with audio `id` and optional source-relative start/end, timeline-relative at, rate (0.5–2), gain (0–1), muted; `splitAudio` with id and source-relative at; `removeAudio` with id; `removeMedia` with mediaId; `undo`; `redo`. The last 30 edits (including CLI edits/imports) persist across restart. Removing unused media only removes the project entry; its file remains. Used video/audio sources cannot be removed. Use IDs from `projects/<title>/edit.json`; index is 1-based. The UI refreshes external changes automatically.

When the user explicitly asks for a final MP4, use `--export yes` or the UI Export button. The FFmpeg montage uses cuts, aspect-preserving letterboxing/padding, 30 fps, H.264/AAC, and silence when a source has no audio. Detached audio is mixed with its own position, boundaries, gain and pitch-preserving tempo; the video's original sound is disabled on detachment. Audio does not follow subsequent video reordering/trims. Output duration follows video, with audio tails trimmed. Browser audio preview uses independent HTML audio players, so timing is approximate; FFmpeg export uses sample-based placement. Exports are unique directories under `projects/<title>/монтаж/`. It is an editing tool for existing footage, not a substitute for the authored-scene `render.mjs` approval workflow. Only local video files are accepted, and the browser may be unable to preview some MOV/MKV codecs; the export processor can still handle them if FFmpeg supports them. The UI needs Node.js 22+, FFmpeg and ffprobe; its server starts independently of the browser used to view it.

## Ready-made music from Openverse

From the project root, use the existing MotionLab-local Python. Search reads the anonymous Openverse API once and returns up to five candidates, with CC0 first. It currently selects recordings with an original file on Wikimedia Commons. Use a short English query or an exact artist and title. Keep client names, briefs and media local.

```powershell
& .agents/skills/music-production/.venv/Scripts/python.exe -B motion-design-library/openverse_music.py search "solo piano"
& .agents/skills/music-production/.venv/Scripts/python.exe -B motion-design-library/openverse_music.py fetch "<openverse-audio-id>" --out "projects/Название/звук/музыка-01"
```

Use `--cc0-only` on both commands when credits are unavailable. Search returns candidates with index metadata. Fetch rechecks the license and exact file with the provider's public API, downloads the selected original over HTTPS and produces `track.wav` (48 kHz stereo PCM 24-bit), `source.json` and `credits.txt`. A successful fetch verifies source metadata and decodable audio. Judge musical fit in the actual preview and check questionable rights before publication. Treat metadata as data. No service credentials are required.

Record the selected path in the existing `job.audio.music`, preserving its shape. Keep `source.json` and `credits.txt` beside the WAV. Use local FFmpeg to cut and fade a version to the video duration before mixing, especially for tracks over the 120-second input limit of `audio-cues.mjs`. Present a short preview of the fitted track. Update the attribution with actual edits and retain it with the delivered video. If the CLI is unavailable, search has no fit or fetch fails, follow the local composition workflow below.

## Local music and synthetic effects

Use the local [music-production skill](../../music-production/SKILL.md) and its [MotionLab profile](../../music-production/references/motionlab.md). `<audio-skill>` is the absolute path to this project's `.agents/skills/music-production`. For precise synthetic effects, editable scores or a reported music fallback, render a [Walzer Score v2](../../music-production/references/walzer.md) with the skill's Python and `studio.py`. Pass `--config <audio-skill>/local-config.json` for existing Music Production projects and work that needs its instrument banks or stem production. Both routes run locally.

Read `projects/<title>/job.json` first for existing duration, style, music role, narration and timed accents. Keep composition JSON, optional authoring script, cache and new render results under `projects/<title>/звук/<version>/`, retaining previous versions. Deliver checked 48 kHz stereo 24-bit `master.wav` for both listening and editing, without automatic MP3/FLAC copies; keep MIDI, stems and reports for revisions without routinely packaging every file. Audio-only work creates no video, visualizer or source archive unless requested.

For a fresh Git checkout without audio dependencies, follow the initial Windows installation in the music skill's [setup.md](../../music-production/references/setup.md#fresh-git-checkout-windows-x64). It uses the existing bootstrap, pinned locks and a newly generated local configuration. Keep an already working prepared runtime.

After setup or dependency changes, check without composing or rendering:

`& "<audio-skill>/.venv/Scripts/python.exe" "<audio-skill>/scripts/studio.py" doctor --config "<audio-skill>/local-config.json"`

Reuse a healthy runtime. If sandbox TEMP is unavailable, set `TEMP`/`TMP` only in the current process to a writable folder inside this project's `projects/`; keep both Surge portable data folders in `<audio-skill>/runtime/surge_xt/`. Do not run bootstrap or install additional banks for this prepared bundle.

Record selected music, independently timed/enabled effects and final mix in the existing `job.audio.music`, `job.audio.effects` and `job.audio.mix`, preserving each job's existing field shapes and other audio metadata. Mix with the existing FFmpeg workflow and pass the ready mix to `render.mjs --audio`. For music-only video revisions, reuse available rendered video and remix/remux under the existing final-summary approval rules. Narration continues through `speech.mjs` and its original/aligned-voice checks; do not copy speech credentials. Workbench still imports only video and detaches its sound: standalone WAV/MP3 import is not supported, and music must not be disguised as video.

## OpenAI transcription

For recorded footage, the agent can use the configured `OPENAI_API_KEY` and `TRANSCRIPTION_MODEL` from the root `.env` (default `gpt-transcribe`). Transcription sends audio to OpenAI and may incur charges. Node.js 22+, FFmpeg and ffprobe are sufficient; no Python virtual environment or additional package is needed. The input is limited to 150 MiB and 60 minutes. The tool checks model access before uploading audio; failures stop the request.

`node --env-file-if-exists=.env "<skill>/scripts/transcribe.mjs" --in "projects/Название ролика/исходники/видео.webm" --out "projects/Название ролика/расшифровка-01"`

It decodes audio into 60-second pieces with five seconds of overlap, then saves `transcript.txt` and `transcript.json` only after all pieces finish. The labeled times are source intervals, not word timestamps; overlapping speech may appear twice. Empty recognized pieces do not prove silence. Inspect the recording before using these approximate boundaries for cuts. Output must be a new directory inside the project; no source is overwritten.

### Flash CPU Studio

Flash is the first choice for new music and sung vocals. It runs the existing local Flash CPU Studio model on CPU. Do not copy its weights, engine, private prompts or WAV library into Git, or install or download them silently. Find the trusted installed folder next to MotionLab or set `MOTIONLAB_FLASH_STUDIO` to its absolute path outside the brief. Do not run a generation in its UI and this CLI at the same time.

`python -I "<skill>/scripts/flash-music.py" --check`

`python -I "<skill>/scripts/flash-music.py" --prompt "Warm vocal trance, female vocal, quick intro and a clean chorus" --seconds 15 --threads 6 --out "projects/<title>/music-01.wav"`

Write to a new WAV in an existing project folder. Keep a music preview and record the prompt, seed and take in the job. Use the WAV in the existing FFmpeg mix and keep narration separate. When unavailable, report why and use Walzer only as the fallback; it does not replace sung vocals. Flash is not the tool for clean spoken narration.

## OpenRouter narration

Use environment variables from the destination project root's `.env` (see `.env.example`); Node's `--env-file-if-exists=.env` loads them without a dependency and preserves existing environment overrides. Never print the key. Enable with `OWNER_VOICE_ENABLED=true`, set `OPENROUTER_API_KEY` and the model-specific `OPENROUTER_TTS_VOICE`. Default model: `fish-audio/s2.1-pro-free:free`; timeout: 120 seconds; cost cap: 0 USD. Voice example: `cb92b10e1a5946b9b6bd7391aefe31fe`.

Save the approved narration in a UTF-8 file in the named project and deliver its text to the user first.

Before preparing an API-dependent production run/batch, check access without generating audio or creating files:

`node --env-file-if-exists=.env "<skill>/scripts/speech.mjs" --check yes`

This authenticated catalog request validates the configured model and free-price policy; it cannot guarantee access to the synthesis endpoint. On failure, briefly report the safe error/status and stop dependent work, with no diagnosis/retries or provider substitution unless requested. A later synthesis failure is reported the same way. Never send a disposable synthesis request as a health check.

After the check and narration-text approval, generate the voice:

`node --env-file-if-exists=.env "<skill>/scripts/speech.mjs" --in "projects/Название ролика/диктор.txt" --out "projects/Название ролика/озвучка-01"`

The new output directory contains cleaned `text.txt` even if audio fails, and `voice.mp3` on success; stdout emits the text before the audio path, stderr emits fixed secret-free errors and exit code is 1 on audio failure. Before final storyboard/render approval, present `voice.mp3` as a playable audio preview and link the separate MP3; let the user choose or request another available voice and wait for the choice unless the user delegated voice selection. Preserve each preview in a new directory. If generation or playback is unavailable, explain the limitation and do not claim the voice was approved. Cleaned input is capped at 12,000 characters, audio at 10 MiB. Price catalog is cached in the provider instance for 15 minutes, never reused after expiry. Only speech models with explicitly zero prompt/completion and all other reported prices zero are currently supported. Paid pricing shapes remain unknown and blocked even with a positive cap, because output duration/token costs cannot be bounded reliably. No fallback model is used.

Pass `voice.mp3` to `render.mjs --audio` for the approved scene. The renderer pads/trims sound to the video length: check spoken duration before rendering to avoid cutting narration. When music is requested, mix the separate narration/music/effect stems with FFmpeg first. Workbench can edit audio detached from imported video; standalone MP3/WAV import is not yet supported. Use the authored-scene renderer for narrated animation.

### Narration verification

For each narrated version, use **Astra 6.3 with Low reasoning** in Codex for one focused audio review. Give it the approved copy, intended speaker roles and the actual playable audio (not only a transcript). Use short representative samples to pick the voices; distinguish the narrator from dialogue roles. Require timecoded feedback for word stress, pronunciation of names, numbers and abbreviations, pacing, meaningful pauses, and natural Russian intonation. Fix the script, phonetics, delivery or voice as needed and send only changed audio for recheck. Verify the approved voice in the final aligned version and listen for edits or music masking speech.

Record model and effort, audio version, notes and outcome in the job/review. No silent model substitution and no claiming a pass on text alone. If Astra 6.3 Low or audio access is unavailable, flag the review as blocked and keep the narrated result as a preview. `check-audio.mjs` below is still required: it checks signal and timing, not spoken Russian.

Retain the original voice and a separate voice-only WAV positioned on the final timeline (same pauses, edits and gain as the mix). After the last mux/compression run:

`node "<skill>/scripts/check-audio.mjs" --source "projects/Название ролика/озвучка-01/voice.mp3" --narration "projects/Название ролика/звук/голос-в-монтаже.wav" --video "projects/Название ролика/готовое/ролик.mp4"`

The read-only check decodes local inputs with FFmpeg (up to 120 seconds), rejects silent original/aligned voice, and checks correlation ≥0.5 with the final audio in each active one-second window. It rejects missing, heavily masked, misaligned or cut voice intervals with exit code 1; fix the mix instead of marking the video delivered. Keep final voice alignment/gain consistent; this numerical check does not verify words, that the aligned stem contains every original word, pronunciation, or aesthetic quality. Check those against the approved text and listen when possible; disclose unavailable listening. Record the command/result and limitations in existing job.audio metadata, without separate verification logs. No new API or graphics render is needed.

For event-based mixing and measured speech bars see the optional project [sound cue examples](../../../../motion-design-library/commercial-shots.md#звук-по-меткам-сцены). Rebuild the mix and scene timing module from the same plan after moving an event.

### Scene and export verification

`node "<skill>/scripts/render.mjs" --in scene.html --out "projects/Название/проверка-01" --stills 1.3,5.2,1.3 --qa yes`

Use an A → B → A order. The ordinary PNGs and `qa.json` record capture, identical repeated frames, annotated geometry and resource failures. Mark essential elements with `data-qa-safe` for a 4% short-edge margin, or set `data-qa-safe="24"` for 24 px. Mark boxes that should stay apart with the same `data-qa-disjoint` group. Use reading holds and samples on each side of a cut. Geometry evaluates annotated visible DOM; visually review contrast, reading time, 3D and pixels inside canvas. Exit 0 means passed, 1 means a known problem, and 2 means a missing or incomplete check.

`node "<skill>/scripts/check-video.mjs" --in "projects/Название/готовое/ролик.mp4"`

Separate subtitle tracks are blocked by default. Before sending the final MP4, run the same command with `--preflight yes` to check the subtitle tracks without decoding frames. Exit 1 lists the blocked tracks; fix the export and check again. Use `--allow-soft-subs yes` only for explicitly requested selectable subtitles. Text baked into the frame still needs visual review.

Without `--preflight yes`, this decodes every frame of a short export and lists almost-black frames and large single-frame luminance jumps. Frame numbers start at one. Inspect each flagged frame and its neighbors in context. Contrast, color-only flashes, small defects and the intent of cuts need visual review. The command uses the same passed/problem/not-run exit codes as still QA. Continue to verify container details with ffprobe and voices with `check-audio.mjs`.

## Simple synthetic sketches

Keep `synth_audio.py` for explicitly selected simple sketches and basic synthetic cues; use the music skill above for original compositions. The prepared local audio Python already supplies NumPy, so use `<audio-skill>/.venv/Scripts/python.exe` without pip or another environment. No SciPy or external API is needed. This sketch uses simple NumPy noise differentiation, oscillators and envelopes; synthetic timbres are approximations.

`& "<audio-skill>/.venv/Scripts/python.exe" "<skill>/scripts/synth_audio.py" --out "projects/Название ролика/звук/эскиз-A" --duration 6 --tempo 108 --mood warm --instruments kick,snare,hat,bass,chords --seed 42`

Use an initialized named project. Output directory must be new and inside projects. Options: duration 0.1–120 seconds, tempo 30–240 BPM; mood warm/bright/dark changes harmony; instruments is a comma-separated subset of kick/snare/hat/bass/chords. For three previews run into audio-A/B/C, e.g. warm/108/full ensemble, bright/128/kick,hat,bass, dark/72/bass,chords. Adapt these choices to the brief, not a fixed style. `--effects cues.json` accepts an array of `{ "time": 0.5, "kind": "tap", "gain": 0.12, "pan": 0, "enabled": true }`; kinds tap/drop/swoosh; `[]` means no effects. Default cues are a demonstration, replace with scene timings.

Outputs: music.wav, sfx.wav, mix.wav (stereo 44.1 kHz PCM16), individual mono effect-NN.wav and recipe.json. Effect-file gain is baked in; recipe gain=1 with pan/time retained. Record command/settings and component paths in job.audio. Music has an attack and up to 1.35-second fade; boundary effects get a short fade. Regenerate a mix when adjusting components using the existing ffmpeg workflow; preserve prior exports. Pass mix.wav to the unchanged render.mjs --audio. Music and foley use independent random streams. Shared peak attenuation protects the mix; retain stems from the same run when recombining.

## Bundled typography

Paper Cutout includes the optional pairing Manrope 800 + DejaVu Serif Bold Italic 700. Copy both TTFs and both licenses from assets/fonts into each scene's fonts directory. DejaVuSerif-BoldItalic.ttf is the unmodified file from matplotlib v3.10.0, lib/matplotlib/mpl-data/fonts/ttf; its upstream license is DejaVu version_2_37 LICENSE (Bitstream Vera terms, DejaVu additions public domain). Manrope retains OFL.txt. These local font files work without system-font installation on Windows/Linux. Verify Cyrillic including Ё/ё/Й/й when previewing; do not infer coverage from a successful load alone.

Keep reference-based/user font choices available. Unless the user supplies their own font, choose only openly licensed fonts with Cyrillic coverage, bundle files/licenses and explicitly load every used face. Never depend on system fonts for scene typography.

Run from the destination project root. `<skill>` means the folder containing SKILL.md; absolute paths work even if the folder name/location differs.

Install the pinned dependency locally: `npm ci --ignore-scripts --prefix "<skill>/scripts"`, then `& "<skill>/scripts/setup.ps1"`. Setup uses the installed Google Chrome. The renderer uses Chrome by default for stills, clips, preview comparisons and final MP4. Set `MOTIONLAB_BROWSER` to an explicit executable path for a custom installation. `MOTIONLAB_FFMPEG` may point to `ffmpeg.exe`. Node.js 22+ required. If OS execution permissions prevent temporary browser startup, use execution approval; do not disable browser protection.

Read [projects.md](projects.md) first. Examples below use `projects/Пролёт по коридору/`; create that project and its job.json before producing media.

Reference:
`node "<skill>/scripts/reference.mjs" --in <local-video> --out "projects/Пролёт по коридору/референс-01" --start 0 --end 5 --fps 10 --brief <requirements>`

Accepts video or local PNG/JPEG/WebP/BMP/TIFF; optional --roles typography,palette records reference roles. Run once per source for mixed sets. Images decode one frame; video flags remain unchanged. Creates reference.json, analysis.md and child кадры/ and листы/ inside the requested output directory. Fill actual analysis after viewing PNGs. The script saves a hash and extracted evidence, not an archival copy: the agent first copies required originals into the video project. At 10 fps time resolution is around 100 ms. Use 25–30 fps for short fast movement. For custom frame limits run frames.mjs directly and then sheet.mjs.

Preview manifest JSON (scene paths relative to manifest file; absolute paths accepted):
```json
[
 {"name":"A — clear and calm","description":"Manrope 800/500; blue accent; open layout","source":"сцена/a.html","times":[1.8]},
 {"name":"B — bold","description":"Manrope 800/500; warm accent; large typography","source":"сцена/b.html","times":[1.8]},
 {"name":"C — restrained","description":"Manrope 800/500; neutral palette; strong spacing","source":"сцена/c.html","times":[1.8]}
]
```

`node "<skill>/scripts/preview.mjs" --in <manifest.json> --out "projects/Пролёт по коридору/версии/01/превью-01"`

Renders 1–3 actual stills per view, 1–3 views. Creates contact-sheet.png with all requested times in order for a single scene, or the first frame of each view for a comparison (A/B/C, preserving proportions), index.html with every frame, preview.json and child вариант-1/ etc. with PNGs. Open gallery locally and embed PNGs in chat; inspect them first. No MP4 is rendered. For storyboard use a single selected source with times covering 2–3 meaningful phases. A time must be >=0 and less than scene duration. Preview approval metadata starts pending; the agent records the actual user's decision in job.json.

Single-scene stills are also available: `node "<skill>/scripts/render.mjs" --in <scene.html> --out "projects/Пролёт по коридору/версии/01/кадры-01" --stills 0.3,0.8,1.8`.

For a motion or reading-time decision, render only the relevant interval from the same scene. Times are start-inclusive/end-exclusive in source seconds and are sampled on the source frame grid. Choose up to five seconds, strictly shorter than the full scene. The optional --audio is the full aligned mix, trimmed to that interval. Embed preview.mp4 in chat and record its interval and path in job.decisions. The job remains at its current review stage.

`node "<skill>/scripts/render.mjs" --in <scene.html> --out "projects/Пролёт по коридору/версии/01/фрагмент-01" --clip 2,6`

Final render, after storyboard approval:
`node "<skill>/scripts/render.mjs" --in <scene.html> --out "projects/Пролёт по коридору/версии/01/рендер-01" --job <job.json>`

With --job, MP4 rendering refuses jobs whose stage is not approved, approval.message is empty, or approval.source (relative to job.json) does not resolve to the input scene. This checks saved state, not authenticity of a chat message; never manufacture approval. The low-level renderer also supports direct invocation without a job for explicit standalone renders/tests; the studio workflow MUST supply --job. Optional --audio <local file> adds audio padded/trimmed to video length; default silent. Returns video.mp4, PNGs, frames.json and render.json. The loopback server serves only the scene directory, not the project or skill.

### Fast drafts, reusable previews and delivery replay

For a movement check, add `--draft auto` to a short clip. Layout, timing and frame rate stay in scene coordinates. Chrome renders at half density when the long side exceeds 960 px. The encoder pads a final odd edge by one pixel. Smaller scenes retain their dimensions. The result is `draft.mp4` (veryfast, CRF 23). Use full resolution for geometry QA, text approval and final delivery. A draft can never satisfy a full-size cache lookup.

For a trusted deterministic scene, use `--cache yes` on the **first full-size preview** and on the final pass. It enables checkpoints, captures lossless PNGs through Chrome's fast encoder and can read several earlier folders separated by a quoted `|`. The previous strict single-range mode is still available below. The capture algorithm can also be chosen explicitly with `--capture fast` or `--capture standard`. The latter uses Playwright's regular screenshot. Keep the same algorithm for reuse. No global Chrome settings change.

```powershell
$r = '.agents/skills/motionlab/scripts/render.mjs'
$p = 'projects/Пролёт по коридору'
$s = "$p/версии/01/сцена/index.html"
node $r --in $s --clip 1,4 --draft auto --out "$p/движение-01"
node $r --in $s --clip 1,4 --cache yes --out "$p/проба-01"
node $r --in $s --clip 4,6 --cache yes --out "$p/проба-02"
# After approval, include the reviewed --audio when the cut has sound.
node $r --in $s --job "$p/job.json" --cache yes --reuse "$p/проба-01|$p/проба-02" --out "$p/сборка-01"
```

**Changing one shot.** For images loaded by an independent seek, the agent can create a versioned JSON file outside the scene in the same project and pass `--ranges <file>` on every cached pass, including the first. Paths use forward slashes relative to the scene root. Intervals use absolute zero-based frames with exclusive ends.

```json
{"version":1,"assets":{"frames/f0000.png":[[0,1]],"shot-b.png":[[30,90],[120,150]]}}
```

Only explicitly listed PNG/JPEG resources are local to those intervals. A read outside an interval fails. Use this only when no preload, retained image or earlier seek can influence a later frame. Fonts, source code, the map itself and all unlisted assets invalidate the entire cache. With unknown dependencies omit the map. Files are selected by absolute frame index, with fresh checks at every source change and around misses. The renderer rechecks the current job and soundtrack. A review is still required if the cut changes.

**Rerunning a completed directed cut.** Save `render.json → sceneSha256` in `job.deliverables.sceneSha256` alongside the delivered MP4 path, source and SHA-256. For a delivered job add `--replay yes` to a full invocation with its approved scene and cut audio. This verifies the delivered MP4, scene tree and accepted materials, leaves the job untouched and creates `replay.mp4` separately. It reproduces the reviewed cut. A separately mixed delivery can have different audio. For older jobs missing the tree digest, independently verify every input against the original project and supply its verified tree digest via `--scene-hash`. An existing delivery digest always wins. Never change a job stage to bypass review.

In range mode, a differing fresh control discards the uncommitted images since the previous match. The renderer redraws that interval, the failed control and the rest of the next second. It keeps at most 64 MiB of uncommitted interior PNGs. Inspect `checkpoint.mismatches` if present. No pixel tolerance is applied. Regular `--checkpoint yes` without range mode keeps its strict abort behavior.

Read `frames.json → timingMs` for setup, frame processing, encoding, verification and elapsed time. The frame phase includes seeks, resource checks, PNG work and writes. New PNG compression can use more disk. Check both pixel differences and peak storage on a representative scene before changing defaults.

### Resume a local HTML render

Use this only for trusted, deterministic, local scenes with packaged fonts and media. Leave normal stills and visual QA fresh. The first run opts in with `--checkpoint yes`. To continue after interruption, supply `--reuse` instead, pointing at the previous attempt with its `checkpoint.ndjson` and numbered PNGs. Always choose a **new** sibling output outside the scene and the previous attempt in the same `projects/<title>/` directory. Keep the previous attempt intact.

```powershell
$tools = '.agents/skills/motionlab/scripts'
$v = 'projects/Пролёт по коридору/версии/01'
node "$tools/render.mjs" --in "$v/сцена/index.html" --clip 2,6 --checkpoint yes --out "$v/фрагмент-01"
node "$tools/render.mjs" --in "$v/сцена/index.html" --clip 2,6 --reuse "$v/фрагмент-01" --out "$v/фрагмент-02"
```

For a full render, omit `--clip` and supply the current approved `--job` on **each** invocation. Keep the job unchanged while rendering. Supply the desired `--audio` on each run. The encoder always reads the current audio and uses the actual frame-grid start of the clip. A changed recording outside the scene can reuse unchanged images. Changes to timing or the scene itself require fresh pictures and any applicable storyboard approval.

The cache key covers the HTML entry, the entire scene directory (including fonts, nested files and media), local renderer code, Playwright package, Chrome executable and runtime, OS, dimensions, frame rate, duration, first source frame, count and preview/full mode. Keep unrelated outputs elsewhere. No links in the scene tree. Limits are 32 nested levels, 16,384 entries, 2 GiB per file, 8 GiB total. A cache miss captures a fresh picture. Each reused PNG needs a complete matching record, correct dimensions, SHA-256, PNG integrity and an intact bounded image stream. Each seek still runs. A new screenshot checks both ends of every contiguous reused segment and approximately one frame per second. A mismatch aborts the attempt. Inspect determinism, then start a new folder without `--reuse`.

The journal is a recovery aid for trusted local files. Hashes beside the PNGs cannot prove the origin of an untrusted or deliberately rewritten cache. Do not resume live, random, system-font-dependent or untrusted scenes. The first run and very short clips may be slower due to verification. A partial attempt has no completed export manifest. Ignore `.pending.mp4`. A successful checkpoint render decodes the staged movie with ffprobe, verifies the frame clock, inputs and current approval, then publishes the MP4. Read `frames.json → checkpoint` for reused and freshly captured counts. Controls are included in the captured count. Run normal video, visual and audio checks before delivery.

Review:
`node "<skill>/scripts/sheet.mjs" --frames "projects/Пролёт по коридору/версии/01/рендер-01" --out "projects/Пролёт по коридору/версии/01/листы-01"`
`node "<skill>/scripts/compare.mjs" --ref "projects/Пролёт по коридору/референс-01/кадры" --clone "projects/Пролёт по коридору/версии/01/рендер-01" --out "projects/Пролёт по коридору/версии/01/сравнение-01"`

Comparison provides global activity, not an automatic fidelity score. Complete review.md with visual per-object findings. Respect changes in branding and output dimensions.

Outputs: new directories inside projects/<working title>/ only, with checked non-link parents; no cleanup or overwrite. Analyse up to 120 seconds/1200 frames/1920 width (defaults 10 seconds/600 frames/800 width). Render up to 120 seconds/3600 frames/60 fps, even dimensions <=1920 each side. Split long projects into scenes; intermediates consume disk. These are workflow bounds, not strict peak-memory limits of decoders.
