# Pocket LIBERO

**Can you change a robot’s next move by editing one number?**

Each built-in policy fits in **under 32 KB**. At every step, the policy sees two RGB images, the robot state and a task instruction. It predicts seven controls and MuJoCo advances the scene. Rendering, inference and physics run in your browser. Training happens separately.

## Demo video

[![Pocket LIBERO promotional video](media/pocket-libero-poster.jpg)](https://pocketlibero.fayo.ai/media/Pocket-LIBERO.mp4)

[▶ Watch the 24-second video (1080p)](https://pocketlibero.fayo.ai/media/Pocket-LIBERO.mp4) · [Download original MP4 from GitHub](media/Pocket-LIBERO.mp4) · [Try the interactive demo](https://pocketlibero.fayo.ai/)

## Publish on GitHub Pages

Commit the extracted files at the repository root, including `index.html` and `.nojekyll`. In **Settings → Pages**, select **Deploy from a branch**. Choose your branch and **/ (root)**, then save. The site is already built.

[Source and development guide](project/README.md) · [Update the models](project/MODELS.md)

## Play from the ZIP

Unzip the archive. Its root is a ready-to-serve static site. For a local preview, run this command from the extracted root and open [Pocket LIBERO](http://127.0.0.1:4173/).

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

Use a browser with WebGL 2 and WebAssembly. For public hosting, copy the site files and folders, leaving out the `project/` source directory. The demo needs no backend.

## Three experiments

1. **Repeat a start.** The default task is **Put the yellow and white mug in the microwave and close it.** (Long 10-9). Pick any task and press **Run policy**. An explicit task in the URL takes precedence. A normal visit draws a fresh seed from the clock. Press **S** for another seed or **R** to reset the same one. The official start is `seed % 50`. There are 40 tasks across Spatial, Object, Goal and Long.
2. **Change the scene.** Pause with **Space**. Move the sun or drop a Duck or a Doll. Open **Compare** to see both camera views and the predicted action before and after your change, at the same step. Close it and press **→** to advance. Props can collide with the robot or move out of view. Orbiting the scene leaves the front and wrist cameras fixed to their mounts.
3. **Change the policy.** Open **Edit weights → Try one edit** to change the Z-axis output bias. Compare the first action, then choose **Apply & run**. Export the draft before refreshing if you want to keep it.

Scroll to **Inside the policy** under the task cards to see the active network, the actual output matrix and a short control loop. Click a colored cell to select that number in the editor. The download button saves the applied model. On phones, the interface adapts to the viewport: the simulator, touch-friendly controls, cameras and editor stack vertically.

## Compare policies

Switch between **Web** and **LIBERO** under the title. Switching keeps the task and seed and resets lighting and props.

- **Web** loads the uploaded [libero_web_mixed_teacher.bin](project/public/libero_web_mixed_teacher.bin), with 49,591 parameters in 30,623 bytes (SHA-256: `6a9b0d594b69ab3f6a4f3f8c7608eb32cd6b18ece7d9096ce48572d901323891`). Independent Web generalization evaluation: **89.69%** (287/320) under default lighting and **71.56%** (1,145/1,600) across five interference categories. These reported results use a different evaluation protocol from the native Python LIBERO benchmark.
- **LIBERO** loads the [reference policy](project/public/libero_native_64_time.bin). Its **92.55%** result (1,851/2,000) applies only to the original Python evaluation under standard conditions. The separate [browser sample](project/public/validation.json) covers one official start per task.

Lighting, occlusion and collisions can change outcomes. The demo scores disturbed runs separately for each policy. Select the score for evaluation details. The independent Web results above are not the previous paired browser evaluation; the Web score on the interactive page starts with this session's runs. The frozen LIBERO reference and its existing evaluation remain unchanged.

The editor works on the tensor selected in the dropdown. **Zero** clears that tensor. Other tensors stay active. Use **Load weights** or drop a compatible `L100v1` file (`.bin`, up to 256 KiB) onto the page. The [reader](project/src/weights.ts) and [policy adapter](project/src/policy-adapter.ts) check integrity, layout and all 40 instructions. Your weights stay local. Shared links preserve the task, seed and built-in selection. Download a trace for interventions and actions.

## Build from source

From `project/`, use Node.js 24 and npm.

```sh
npm ci
npm run check
npm test
npm run dev
```

Stop the dev server and run `npm run release`. It builds `dist/` and writes an offline `Pocket-LIBERO.html` and a site-only `Pocket-LIBERO-site.zip` to `../artifacts/`. To package your own default alongside the reference, choose a new output directory.

```sh
node tools/build-model.mjs candidate.bin --out ../artifacts/my-policy
```

The packaged simulation, camera and inference resources are already built. The source tree includes the browser runtime, model reader, packing tools and tests. For browser tests, install Python Playwright and its Chromium build, then run `python tests/offline.py` after `npm run release`. The training corpus and GPU training pipeline are outside this web project.

See the [model guide](project/MODELS.md) to update the GitHub Pages site and source defaults together, or to extend the policy architecture.

## Credits

Built on [LIBERO](https://github.com/Lifelong-Robot-Learning/LIBERO), [robosuite](https://github.com/ARISE-Initiative/robosuite), [MuJoCo](https://github.com/google-deepmind/mujoco), [MINERVA](https://github.com/k1000dai/MINERVA), [TensorFlow.js](https://github.com/tensorflow/tfjs) and [Three.js](https://github.com/mrdoob/three.js). See [third-party notices and licenses](project/public/licenses/NOTICE.txt) for attribution and terms.
