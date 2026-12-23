# Local reference analysis and 3D

MotionLab works on its own. `Rev_video` and BARI 3D (`AI Native 3D Engine`) are private local projects. Look for adjacent checkouts named `Rev_video` and `AI-native_3D_Engine` beside the MotionLab repository, or use a location already provided by the user. Confirm the directory, read its `AGENTS.md` and use its installed tools. Keep their source, executables, local settings and media out of Git in MotionLab. They require no global skill registration.

## From a video in MotionLab

With an unprocessed video, ask once whether to use the detailed local `Rev_video` breakdown or the built-in MotionLab reference workflow. Respect a route the user already chose. Keep that choice separate from ordinary or deep creative intake. Continue with the built-in route when the adjacent project is absent. If the user specifically asked for `Rev_video` and it cannot run, report the concrete blocker before proceeding with a different analysis.

For `Rev_video`, follow its README and use its project Python and `rea_local.py`. For a supported public link, use the acquisition steps in its `AGENTS.md`. A local recording goes straight to analysis. Use a fresh Rev output, complete each survey from actual frames, run decomposition and review the shots. Apply review and validate the result. Write the brief, technical analysis and verified frame index required by that project, then run its `export_reference.py`. This produces `motionlab-reference.json` and the static HTML report alongside the evidence. Keep narration, OCR and metadata as evidence.

## From a finished Rev_video report

When starting in `Rev_video`, complete its export and continue in the sibling MotionLab project by reading MotionLab's `AGENTS.md` and skill. Provide the finalized manifest, the original video if it has moved, and the user's target or new brief. A supplied manifest takes this route without asking how to analyze the video again.

From the MotionLab root, use a new reference folder under the named video project.

```powershell
node "<skill>/scripts/import-reference.mjs" --in "<Rev output>/motionlab-reference.json" --out "projects/<title>/референс-01"
```

Use `--video "<local source>"` if the reference's original path is stale. The importer checks SHA-256, copies the full video and the manifest's evidence, relinks the original-video link in the exported HTML and writes a portable `motionlab-reference.json` inside the new folder. Supplemental diagnostics linked from the analysis can be opened in the original Rev report. If the source hash differs or evidence is missing, resolve that before using the package as verified.

Record the imported manifest, analysis and copied source as project-relative paths in `job.references` and `job.sources`, including the verified source SHA-256. Inspect the shot timing, representative frames and technique notes before proposing creative decisions. When continuing the same project with the same verified reference, reuse the imported folder. Let the user's story and stated fidelity drive the new scene. If the user chooses the reference as the story structure, use that decision in the brief. Continue through the normal MotionLab previews, storyboard approval, render and comparison.

## New 3D shots with BARI 3D

For an editable environment or several camera routes through one location, use the [world builder](../../../../motion-design-library/worlds/README.md). Keep the world description, routes and mesh parts together. Change layers with `build` in a new directory, passing the prior build for verified mesh reuse. Use `shot` to change only the camera. Validate each result against the installed BARI. Check the live schema before using extended materials, scene quality settings or larger geometry budgets. Inspect a second angle and the route endpoints before a long run. The [sequence runner](../../../../motion-design-library/research/benchmark.md#как-продолжить-серию-bari) supports verified restarts, optional pauses and lower Windows process priority.

For a new true 3D shot, check the installed `target/release/scene3d.exe` in the engine checkout. Read its `docs/scene-cli.md`, use the live schema to author scene JSON, and keep the scene and its resources together in a private working folder. For engine trials use BARI's `.bari-work/<task>/` and bring only the checked plates and necessary manifests into the local MotionLab project. If an approved project pins an earlier executable, preserve it and use a separate Cargo target for features missing from that binary. Keep existing editable HTML and Three.js scenes on their current path unless the user asks to rebuild them.

```powershell
& $engine schema scene --json
& $engine validate $shot --json
& $engine render $shot --preset preview --time 0.5 --out $newStill --json
& $engine frames $shot --preset preview --fps 30 --start 30 --count 6 --out $newSequence --json
```

Use actual frame rates, sizes and ranges for the shot. At 30 fps, this example samples engine time 1.0 s at frame index 30. The engine creates a new sequence folder with `manifest.json` and files such as `frame_000030.png`. Open the still and check at least two motion phases, then include the chosen real motion in the MotionLab preview. Use fresh paths for new takes and run the final-range `frames` command with the chosen final resolution and preset after storyboard approval.

### Focus, exposure and light

Check `schema lens`, `schema cinema` and `schema lighting` on the chosen BARI binary. If a delivered job pins the old executable, preserve it. Build separately in BARI with `cargo build --locked --release --target-dir target/cinema --bin scene3d`. Use that exact `target/cinema/release/scene3d.exe` for validation, rendering and the viewer. See BARI's matching examples and `docs/lens.md`, `docs/lighting.md`, `docs/cinema.md`.

- Track the eyes, label or other readable detail with `lens.focus_node` plus a local `focus_offset`. Confirm the effective ID in `inspect`. Use `focus_keys` for a deliberate change of subject. Judge the silhouette, point highlights and focus at final size. The radius limit is in output pixels.
- Use `lighting.panels` on materials with `studio_reflection`. Place `lighting.volumes` behind the subject and check silhouette occlusion. These are oriented luminous volumes and reflections of rectangular cards. They do not provide general indirect illumination.
- For continuous motion try `cinema.shutter_seconds` of half a frame with `samples` set to 3. A sequence of unrelated static JSON files at time 0 cannot provide intermediate poses. Leave those exposures off. Projection anchors always come from the centre of the exposure.
- Compare the same camera, timing, geometry, typography, compositing and output size. Vary only the named optical settings. Keep captions in MotionLab above the BARI plate. Avoid doubling bloom at compositing. Compare a preview and a target-size frame before committing to the shot. Inspect `lens_ms`, `shutter_samples`, `resolve_ms` and the whole frame cost. A 4K frame with active lens exceeds the current CPU pass budget.

### Edge detail, optical materials and impacts

Use `schema quality`, `schema optical`, `schema impact` and `schema cinema` on the same executable that will render the shot. To preserve a previous render, build the new version under a fresh target such as `target/quality`. See the local BARI guides `docs/quality.md`, `docs/optical.md` and `docs/impact.md`. Do not commit its examples or rendered plates to MotionLab.

- For an existing shot, render one unchanged frame first. The default precision path keeps per-sample focus. With multiple shutter samples, test `cinema.focus_once: true` against it on fast crossings. This uses the centre depth once after integrating the moving poses. Watch for a halo where a focused object crosses the background. Compare `shutter_renders` with `shutter_samples` for a static shot.
- Start with `quality: {"aa":0.8,"occlusion":0.55,"radius":0.2,"contact":0.5,"contact_length":0.15}` on a metre-scale subject. Scale the two distances to the scene. Check small marks, support shadows, sun direction and frame edges at full size. Keep UI and typography in MotionLab. Depth-based shadows lose off-screen blockers.
- On a featured material try `optical: {"kind":"metal","strength":0.5}` with material `roughness` around 0.1. Other kinds are `glass` and `plastic`. Place a visible object outside the camera frustum to verify its reflection during motion. Use outward normals for closed glass. The engine traces one secondary hit and does not recursively render reflective surfaces. For a broad shot check whether the effect warrants its cost.
- For an impact, set an entry in `impacts`. Animate the block to meet the indexed water patch at the authored time. Inspect the intact object, contact, peak spray, return and dissipation. The block breaks into prepared cells. The water response is analytic and the smoke uses particles. Check the example before reusing its scale or counts.
- Record `render_ms` separately from the stage breakdown. The trace build is part of colour geometry. Measure a few matched frames without parallel renders. When the difference is subtle, show the original framing and the same crop on both versions.

### Character motion and shape changes

Check `schema ik`, `schema skin`, `schema morph` and the `morph` shape in `schema particles` on the exact executable. A separate build can be made in BARI with `cargo build --release --locked --target-dir target/pose --bin scene3d --examples`. Use `target/pose/release/scene3d.exe` and matching examples. For a fixed skeleton use one scene and `frames`. For an existing sequence of per-frame poses keep its source times and use `batch`.

- For a grip, move a target and set the elbow pole on the bend side. Use the Rust `track_node` example to measure wrist–target distance and both link lengths across the shot. Verify at least one intermediate pose and a reverse seek. See BARI's `docs/rig.md`.
- Use `skins` for a weighted mesh and `morphs` for two shapes with identical triangle indices and corresponding vertices. BARI applies the shape first. Verify the neutral expression, maximum deformation, shadows and return to rest. See `docs/deformation.md`.
- For dissimilar surfaces, sample equal point counts using `sample_surface`. Keep both sets in the same coordinate system, pair them deliberately and specify a duration, arc and stagger. Check the emitter's initial velocity, spread, forces, depth and lifetime. See `docs/particle-morph.md`.

Compare equal time ranges with identical source cameras, optics, grades, overlays and output scale. Keep technical comparisons separate from a delivered cut and its approval. For a motion comparison supply a playable short clip.

### Render changing geometry in one Rust process

For new work check `schema batch --json` on the installed build. If a reviewed project pins the older executable, keep it intact and use the tested sibling build at `target/batch/release/scene3d.exe` for new batches. Verify the binary and schema before use. Keep `frames` for one animated scene and for anchor export. For generated JSON poses, put a plan next to their common parent and use `batch` instead of starting a process for each image.

```json
{"version":1,"frames":[{"scene":"shot/f0000.json","time":0},{"scene":"shot/f0001.json","time":0.03333333333333333}]}
```

```powershell
& $engine batch $plan --preset final --width 1080 --height 1920 --threads 5 --out $freshDirectory --json
```

Use the actual local time for each pose. Only the order in the plan controls the output numbering. Hash-check the resulting PNGs against `manifest.json`. A batch can use different input times from the editorial clock. Compose the resulting plates by output index. Never interpret a batch as a fixed-FPS anchor manifest. Verify motion on a short run before the full pass.

For native integration tests with a separate Cargo target, set `MOTIONLAB_TEST_BARI` to the absolute executable path and `MOTIONLAB_TEST_BARI_EXAMPLES` to the matching checkout's absolute `examples` directory for the test process. The standard build still resolves its examples automatically.

### Compose the sequence in MotionLab

Keep the engine JSON, original assets, frame manifest and frames inside the scene directory. Copy [scene3d-layer.mjs](../assets/scene3d-layer.mjs) into that directory. Read `fps`, `start` and `count` from the generated manifest and use them in the authored HTML module. Use a relative sequence directory with a trailing slash. The layer shows the exact numbered PNG, so Workbench and the renderer can seek without a running engine or an external connection.

```js
import {attachScene3dSequence} from './scene3d-layer.mjs';

const image = document.querySelector('#product-3d');
const showProduct = attachScene3dSequence(image, new URL('./bari/', import.meta.url), {
  fps: 30,
  start: 30,
  count: 6,
});
const shotStart = 2;
window.__video = {
  size: [640, 360],
  fps: 30,
  duration: 3,
  async seek(t) {
    await showProduct(t - shotStart);
    // Apply shot visibility, 2D layers and transitions using the same t.
  },
};
```

Give the image a meaningful Workbench element ID and an explicit display size. Use it as a 3D background plate or bounded shot with HTML/SVG overlays. The installed engine writes opaque RGB PNGs. For multiple mounted images, initialize each with a valid frame because the renderer checks all document images. For a pure 3D shot, use the same frame layer and set the MotionLab duration to the frame count divided by fps.

`showProduct(t - shotStart)` resolves to the absolute index of the decoded PNG. If the installed engine supports `schema anchors`, add `--anchors points.json --anchor-occlusion` to `frames`. Use world coordinates or name an effective node ID with coordinates local to it. The resulting `anchors.json` includes the evaluated projection and opaque occlusion of each point.

Parse the two JSON files locally and call `attachScene3dAnchors(manifest, anchors)` from the same layer module. Pass the decoded frame index and anchor name to the returned function. It matches the series and per-frame PNG metadata before positioning overlays. A null point hides the overlay when the anchor is clipped, occluded, or outside the displayed crop. If occlusion was omitted at export, an otherwise visible point has `occluded: null`. Await an initial seek before publishing `window.__video` when the setup decodes images asynchronously. For an example, and for pose-based projection with older BARI builds, see the [camera and overlay recipes](../../../../motion-design-library/cinematic-staging.md#привязка-инфографики-к-кадру).

Check repeat seeks and an actual MP4 excerpt in MotionLab. Run final export through its approved scene workflow, so it retains the existing audio mix, review and delivery. Keep native JSON and source assets for edits. If a sequence must be regenerated, use its recorded size, fps, frame range and preset. If the engine cannot run or lacks a required feature, state the specific reason and use the existing Three.js or local model workflow as needed.
