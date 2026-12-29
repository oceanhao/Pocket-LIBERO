# Updating Pocket LIBERO models

For a quick trial, drag a compatible `.bin` into the demo or choose **Load weights**. The browser checks the file and runs a trial prediction locally. Switching policies resets the same task and seed, clears the action history and removes scene changes. Save edits from the weight editor before reloading.

## Build a release

Run these commands in `project/` with Node.js 24. Place your file next to `package.json` as `candidate.bin` and choose a new or empty output directory.

```sh
npm ci
npm run check
npm test
node tools/build-model.mjs candidate.bin --out build/candidate
```

The [builder](tools/build-model.mjs) creates `site/`, `Pocket-LIBERO.html` for offline use and `Pocket-LIBERO-site.zip` for static hosting. It leaves the source defaults and published site untouched.

- **Web** loads the candidate. **LIBERO** selects the frozen reference. Only the selected policy controls the robot. Supplying the reference itself produces a single-policy build.
- The [manifest](public/model.json) identifies each file by name and full SHA-256. The [release script](tools/release.mjs) embeds the manifest and weights in the homepage and retains downloadable copies.
## Update the GitHub Pages files

Run `node tools/sync-pages.mjs candidate.bin` from `project/` in the extracted GitHub bundle to replace both the website and its source default. The [sync script](tools/sync-pages.mjs) checks the current manifests and backs up changed files in a temporary folder outside this repository. It drops scores and preview images that do not belong to your candidate. Leave out the file argument to rebuild the published site from `project/public/` after a code change. Check your diff, update the README if the policy changed and run `npm test` before committing. The script does not commit or push anything.

## Compatibility

The [reader](src/weights.ts) accepts native L100v1 files with `timeline`, `shared` or `mixer` heads, 2–8 bit weights, up to 100,000 parameters and 256 KiB per file. The package must cover all [40 instructions](public/sim/tasks.json). Raw PyTorch checkpoints, channel-gain tables and multiple inference crops are unsupported.

For a new architecture, extend `Shape`, `validate` and `layout` in the reader. Implement the forward pass in [policy.ts](src/policy.ts) or register a statically imported [PolicyAdapter](src/policy-adapter.ts). Update the [editor](src/editor.ts) and [writer](src/weight-edit.ts) if tensor names or packing change.

`reset(instruction)` starts a run. `plan(rgba, state)` reads two side-by-side 360 × 360 RGBA images in WebGL row order, front then wrist, plus eight state values. It returns seven controls, keypoints and a commit callback. The worker calls `commit()` only after physics advances. Repeated predictions at one step must leave history intact. Release tensors in `dispose()`.

## Verify the build

With Python Playwright and Chromium installed, verify the embedded bytes and same-seed model switching. Run the second command for the full dual-policy UI checks.

```sh
python tests/offline.py build/candidate/Pocket-LIBERO.html --model candidate.bin
python tests/offline.py build/candidate/Pocket-LIBERO.html
```

Compare policies on identical tasks, seeds and interventions with [browser_eval.py](tools/browser_eval.py). The [paired report](tools/compare_browser.py) uses start #00 for all 40 tasks under three conditions, clean scenes, changed lighting and an added object. Keep these samples separate from the reference policy’s 2,000 unperturbed Python trials. New candidates do not inherit previous scores.

The optional color tools collect paired camera statistics, fit a white-balance network and attach it to compatible weights. The distribution excludes the large-scale GPU training pipeline and datasets.
