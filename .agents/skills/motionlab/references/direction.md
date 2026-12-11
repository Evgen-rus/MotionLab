# Directing an original story

Use this route for an explicit agent team, a complex original narrative, or a request for staged creative control. Keep the ordinary intake and [project layout](projects.md). Reuse supplied answers. For a simple edit or an existing job without `direction`, keep its current workflow unless the user requests this route. Preserve the old version before opting in. Never reinterpret a past reply as acceptance of new work.

## One director, separate checks

The director owns `job.json`, the timeline and communication with the user. Use Codex subagents when available. Give each a specific question, current revision, approved constraints, allowed files and a concrete deliverable. Split independent work across disjoint paths. Reject stale handoffs, inspect the files and resolve disagreements before presenting a choice. Report who actually worked and any unavailable review. Never claim an independent check from the author.

| Assignment | Return to the director |
|---|---|
| Writer | A sequence of timed, visible actions with a cause, a change and a payoff. Identify unsupported claims. |
| Separate script editor | What the viewer can infer at each beat, the first confusing moment and a proposed fix. |
| Art director | A style frame using actual copy, type, colour, materials and framing at the delivery ratio. |
| Technical artist | For true 3D, check the [local BARI Rust renderer](local-integrations.md) first. Verify camera, silhouette, clearance and timing before expensive surfaces. |
| Motion designer, picture and sound editors | Build the chosen scene, cuts and separate audio components against shared event times. Identify the riskiest transition. |
| Independent viewer | See the actual preview without the intended answer. Describe what happened, what could be read and where attention or understanding broke. |

## What the user sees

1. **Story.** Before styling or building shots, show the premise, timed actions and ending in plain language. Report the editor's strongest objection and the resolution. Wait for the user's explicit story decision.
2. **Look.** Show one chosen frame or the agreed alternatives for the same beat, using the real typography and subject. Inspect and embed frames in chat. Identify what will carry through the film. Record the selected treatment and wait for explicit confirmation before finishing scenes.
3. **Cut.** Show the exact shot order, times, text and sound cues, with 2–3 representative frames from the production scene. An animatic can expose a pacing issue early. Include a playable excerpt of the actual movement with the intended mix, or label deliberate silence. Check the independent viewer's report against the frames. Apply [visual and sound review](visual-first.md#focused-review-and-production-summary), show the final production summary and ask for explicit export approval. This is the usual storyboard confirmation.

For each review, state the actual revision and step, what is accepted, the open decision and what comes next. For example, “Version 2. Story approved. The new label fills twice as much of the frame at 4.5 s. Choose the framing before we time the cut.” Show old and new frames at the same time and scale, quote changed wording, or play matching excerpts. Flag the effect on timing, sound and later scenes before further work. Reuse unaffected decisions.

## Record and check

Add `"direction": {"version": 1, "accepted": {}}` to the existing job. Populate one step at a time. This example shows the eventual **direction object** before any replies, for a six-second scene. Replace the sample reviews with actual findings.

```json
{
  "version": 1,
  "accepted": {},
  "story": {
    "summary": "A package arrives blank and leaves marked.",
    "beats": [
      {"start": 0, "action": "The blank label enters the frame."},
      {"start": 2, "action": "The roller travels over the label."},
      {"start": 4, "action": "The package stops with the mark in view."}
    ],
    "review": "The editor asked to show the blank label before contact."
  },
  "look": {
    "summary": "Warm paper, dark ink, large Manrope caption.",
    "files": ["версии/01/стиль-01/0001.png"]
  },
  "cut": {
    "summary": "Hold the result for two seconds. One mechanical click.",
    "review": "The viewer identified the blank label and read the new mark.",
    "scene": "версии/01/сцена/index.html",
    "inputs": ["версии/01/сцена/motion.mjs"],
    "mix": "звук/01/mix.wav",
    "files": ["версии/01/кадры-01/0001.png", "версии/01/кадры-01/0002.png", "версии/01/проба-01/preview.mp4"]
  }
}
```

Use a positive integer `revision`, text for `brief.goal` and `brief.audience`, numbers for `brief.durationSeconds` and `brief.fps`, and `[width, height]` for `brief.resolution`. Include at least two beats starting at zero and increasing strictly within the duration. Use nonempty project-relative files with forward slashes and no links. List every shown artifact. Include scene dependencies in `inputs`, excluding the scene and mix themselves. Each list checked together permits up to 128 distinct paths, including the scene and mix for the inputs check. For large sequences, list a verified manifest with per-frame hashes and check its files separately. The tool hashes only listed files. Use `mix: null` for silence and omit `--audio` in both commands.

From the project root, set `$tools` to the absolute skill scripts directory. Use fresh output folders and stop on any failed command.

```powershell
$tools = (Resolve-Path -LiteralPath '.agents/skills/motionlab/scripts').Path
$p = 'projects/Один цикл'
$v = "$p/версии/01"
$scene = "$v/сцена/index.html"
node "$tools/review.mjs" --job "$p/job.json"
```

Run the read-only review on resume, before each presentation, after each response and before export. It reports the first unresolved step. `draft` needs material, `awaiting` needs a decision, and `changed` names the affected fields. Compare actual files and wording to explain the difference. Exit code zero alone never grants approval.

- Save the shown summary, revision, date, materials and returned `stamp` in the local decision history. When the user answers, recheck that the step and stamp still match what they saw. Silence, a worker's verdict and an earlier choice cannot approve an unseen result.
- Only after an explicit reply, store its actual text as `message`, the date as `at` and that exact `stamp` under `direction.accepted.story` or `direction.accepted.look`. For the final cut use **job.approval** with those fields and `source` equal to `direction.cut.scene`. Record dated decisions and corrections in `job.decisions`. The tool never writes replies or verifies identity.
- Preserve earlier decisions and reviewed files in the corresponding `versions` entry before revising. Clear current export approval on a change. Reopen the earliest affected step and recheck downstream decisions, which include the previous step's stamp. Never copy a new stamp onto an old reply. An unchanged technical retry may reuse the approval.

After the look decision, prepare the production storyboard and clip. Keep `stage` at `awaiting_storyboard_approval` while awaiting the final reply.

```powershell
node "$tools/render.mjs" --in $scene --stills 0.5,4.5,0.5 --qa yes --out "$v/кадры-01"
node "$tools/render.mjs" --in $scene --clip 1,5 --audio "$p/звук/01/mix.wav" --out "$v/проба-01"
```

Use a proper subset of the scene up to five seconds. After recording the final reply, require `ready: true`, `state: "accepted"` and `stage: "approved"`. Freeze the reviewed scene, assets, mix and job during export. A directed full export uses its own job and checks the source, sound and render settings.

```powershell
node "$tools/render.mjs" --job "$p/job.json" --in $scene --audio "$p/звук/01/mix.wav" --out "$v/рендер-01"
```

Compare the exported frames and audio with the approved materials. Follow the normal delivery checks and preserve each revision.
