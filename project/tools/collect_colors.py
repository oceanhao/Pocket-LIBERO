r"""Collect paired RGB statistics from clean closed-loop Pocket LIBERO runs.

    python tools/collect_colors.py --jobs jobs.json --out colors.jsonl \
        --every 20 --lights 4 --rng 42 --max-steps 81

Input is a JSON array of {model,task,seed}, like browser_eval.py. Use seeds
11, 26 and 44 for training and 19 for validation. Initial state 0 is reserved.
With --max-steps N, sample policy inputs in [0,N), excluding terminal poses.
Each (task,seed,step) group starts with light_index 0 (daylight), followed by
optional presets then independent random lights from the UI slider grids.

Use only x as model input. Reshape to [front,wrist] x [R,G,B] x 9, in order
[p01,p10,p25,p50,p75,p90,p99,mean,population_std]. Each nearest-rank value is
the first of 256 bins reaching ceil(p*129600/100). RGB is measured on the full
360x360 camera pair in [0,1], ignoring alpha. Each target has six channels
in that same order. Fit daylight = gain * RGB (+ bias) without clipping.
raw_rmse, linear.rmse and affine.rmse use the same normalized units.
Metadata is for grouping and audit only. success=null means early truncation.

    python tools/collect_colors.py --jobs jobs.json --pairs pairs --poses 35

Pair mode runs each clean trajectory first. It then samples evenly from the
first to last policy input, or uses a fixed stride with --every instead.
Each TASK-SEED.json publishes a complete matching .u8 file in C order,
[pose, variant, camera, 128, 128, RGB], after the policy's crop and resize.
Default variants are clean/warm/cool/random/prop. The prop is a visual-only
3D occluder. State and xy keypoints are raw clean-policy values. prev_state
and prev_points use the immediately preceding time step (repeat step 0).
Initial states 0, 17 and 31 cannot be used in this mode.
"""
import argparse
import asyncio
import base64
import hashlib
import json
import math
import os
import random
import sys
from pathlib import Path
from urllib.parse import urlsplit

from browser_eval import load_jobs
from playwright.async_api import async_playwright

WARM = {"power": 1.1, "warmth": 0.92, "angle": -58}
COOL = {"power": 0.84, "warmth": -0.9, "angle": 76}


def load_presets(path):
    presets = json.loads(path.read_text()) if path else []
    if not isinstance(presets, list):
        raise TypeError("Expected a JSON array of lights")
    bounds = {"power": (0.35, 1.8), "warmth": (-1, 1), "angle": (-180, 180)}
    for light in presets:
        if not isinstance(light, dict) or light.keys() != bounds.keys() or any(
            type(light[k]) not in (int, float) or not lo <= light[k] <= hi for k, (lo, hi) in bounds.items()
        ):
            raise ValueError(f"Invalid preset: {light}")
    return presets


def schedule(job, limit, args, presets, stride=None):
    """Independent of worker count, queue order and any other episode length."""
    lights = []
    for step in range(0, min(limit, args.max_steps or limit), stride or args.every):
        rng = random.Random(f"{args.rng}:{job['task']}:{job['seed']}:{step}")
        lights.append(presets + [
            {"power": rng.randint(35, 180) / 100, "warmth": rng.randint(-100, 100) / 100,
             "angle": rng.randint(-180, 180)}
            for _ in range(args.lights)
        ])
    return lights


def pair_path(directory, job):
    return directory / f"{job['task']}-{job['seed']}"


class PairSink:
    """One binding per Chromium page, with ordered chunks and verified publication."""

    def write(self, offset, data):
        if self.file.tell() != offset:
            raise ValueError("Pair chunk offset mismatch")
        raw = base64.b64decode(data, validate=True)
        self.file.write(raw)
        self.digest.update(raw)

    async def collect(self, page, args, payload, meta, presets):
        stem = pair_path(args.pairs, meta)
        kinds = ["clean"] + ["warm" if p == WARM else "cool" if p == COOL else "preset" for p in presets]
        kinds += ["random"] * args.lights + ["prop"]
        rng = random.Random(f"prop:{args.rng}:{meta['task']}:{meta['seed']}")
        payload.update(pairs=True, poses=args.poses, kinds=kinds, propSeed=rng.getrandbits(32))
        binary, manifest = stem.with_suffix(".u8"), stem.with_suffix(".json")
        pending = stem.with_suffix(".u8.partial")
        self.digest = hashlib.sha256()
        with pending.open("xb") as self.file:
            result = await asyncio.wait_for(page.evaluate("job => window.collect(job)", payload), args.timeout)
            steps = result["steps"]
            count = min(steps, args.poses) if args.poses else len(range(0, steps, args.every))
            shape = [count, len(kinds), 2, 128, 128, 3]
            if (not count or len(result["frames"]) != count or result["shape"] != shape
                    or self.file.tell() != math.prod(shape) or result["bytes"] != self.file.tell()
                    or result["rgb_sha256"] != self.digest.hexdigest()
                    or result["policy_sha256"] != payload["sha"] or result["initial"] != meta["initial"]):
                raise ValueError(f"Pair verification failed for {stem}")
        fields = {**meta, **result, "file": binary.name, "kinds": kinds}
        temp_json = stem.with_suffix(".json.partial")
        with temp_json.open("x", encoding="utf-8") as f:
            json.dump(fields, f, allow_nan=False, separators=(",", ":"))
        # The trainer watches *.json. Both the data and its digest are ready
        # before the manifest becomes visible to a concurrent reader.
        pending.rename(binary)
        temp_json.rename(manifest)
        fields.pop("frames")
        return fields


async def worker(chromium, pending, models, tasks, presets, output, args):
    browser = await chromium.launch(headless=True, env=dict(os.environ, CUDA_VISIBLE_DEVICES=""), args=[
        "--disable-background-networking", "--no-sandbox", "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader", "--disable-dev-shm-usage", "--disable-features=Vulkan",
    ])
    try:
        page = await browser.new_page()
        # A same-origin resource loads neither the UI nor Vite hot reload.
        await page.goto(args.url + "model.json")
        await page.evaluate("""async () => {
            const mod = await import('./tools/collect-colors.ts')
            window.collect = await mod.createCollector()
        }""")
        if args.pairs:
            sink = PairSink()
            await page.expose_function("writePairChunk", sink.write)
        active_sha = None
        for index, job in pending:
            sha, weights = models[job["model"]]
            task = tasks[job["task"]]
            samples = schedule(job, task["limit"], args, presets, stride=1 if args.pairs else args.every)
            payload = {**job, "sha": sha, "lights": samples, "every": args.every, "maxSteps": args.max_steps}
            if sha != active_sha:
                payload["weights"] = weights
            if args.pairs:
                meta = {**job, "index": index, "rng": args.rng, "initial": job["seed"] % task["count"]}
                row = await sink.collect(page, args, payload, meta, presets)
                active_sha = sha
                print(json.dumps(row, allow_nan=False), file=output, flush=True)
                print(f"[{index}] {row['file']} steps={row['steps']} shape={row['shape']} "
                      f"{row['action_sha256']}", file=sys.stderr, flush=True)
                continue
            result = await asyncio.wait_for(page.evaluate("job => window.collect(job)", payload), args.timeout)
            active_sha = sha
            rows = result.pop("samples")
            expected = len(range(0, result["steps"], args.every)) * (1 + len(presets) + args.lights)
            if (len(rows) != expected or result["initial"] != job["seed"] % task["count"]
                    or result["policy_sha256"] != sha):
                raise ValueError(f"Invalid collection for job {index}")
            meta = {**job, "index": index, "rng": args.rng, **result}
            lines = [json.dumps({**meta, **row}, allow_nan=False, separators=(",", ":")) for row in rows]
            output.writelines(line + "\n" for line in lines)
            output.flush()
            print(f"[{index}] {job['task']} #{job['seed']} steps={result['steps']} "
                  f"samples={len(rows)} {result['action_sha256']}", file=sys.stderr, flush=True)
    finally:
        await browser.close()


async def collect(args):
    jobs, models = load_jobs(args.jobs)
    presets = [WARM, COOL] if args.pairs and not args.presets else load_presets(args.presets)
    tasks_file = Path(__file__).resolve().parents[1] / "public/sim/tasks.json"
    tasks = {task["key"]: task for task in json.loads(tasks_file.read_text())}
    reserved = {0, 17, 31} if args.pairs else {0}
    outputs = set()
    for i, job in enumerate(jobs):
        if set(job) != {"model", "task", "seed"}:
            raise ValueError(f"Job {i} must contain only model, task and seed")
        initial = job["seed"] % tasks[job["task"]]["count"]
        if initial in reserved:
            raise ValueError(f"Job {i} uses reserved initial state {initial}")
        if args.pairs:
            stem = pair_path(args.pairs, job)
            if stem in outputs or any(stem.with_suffix(s).exists() for s in (
                ".u8", ".u8.partial", ".json", ".json.partial"
            )):
                raise FileExistsError(f"Duplicate pair output for {stem}")
            outputs.add(stem)
    if args.pairs:
        args.pairs.mkdir(parents=True, exist_ok=True)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    pending = iter(enumerate(jobs))
    with args.out.open("x", encoding="utf-8") as output:
        count = min(args.workers, len(jobs))
        async with async_playwright() as playwright:
            await asyncio.gather(*(
                worker(playwright.chromium, pending, models, tasks, presets, output, args)
                for _ in range(count)
            ))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--jobs", required=True, type=Path)
    parser.add_argument("--out", type=Path, help="New JSONL file (pair mode defaults to DIR/index.jsonl)")
    parser.add_argument("--pairs", type=Path, metavar="DIR", help="Write paired policy inputs for distillation")
    sample = parser.add_mutually_exclusive_group()
    sample.add_argument("--every", type=int, help="Step stride, starting at zero (statistics default 20)")
    sample.add_argument("--poses", type=int, help="Evenly spaced policy inputs per rollout (pair default 35)")
    parser.add_argument("--lights", type=int, help="Random lights per pose (statistics 4, pairs 1)")
    parser.add_argument("--presets", type=Path, help="JSON array of {power,warmth,angle} lights")
    parser.add_argument("--rng", type=int, default=42)
    parser.add_argument("--max-steps", type=int, help="Truncate the clean rollout, 1 for initial poses only")
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--timeout", type=float, default=300)
    parser.add_argument("--url", default="http://127.0.0.1:5182/")
    args = parser.parse_args()
    if args.pairs:
        args.out = args.out or args.pairs / "index.jsonl"
        if args.poses is None and args.every is None:
            args.poses = 35
    elif args.poses is not None or args.out is None:
        parser.error("Statistics mode requires --out and uses --every, not --poses")
    if args.poses is not None and args.poses < 1:
        parser.error("Expected a positive number of poses")
    if args.every is None:
        args.every = 1 if args.pairs else 20
    if args.lights is None:
        args.lights = 1 if args.pairs else 4
    args.url = args.url.rstrip("/") + "/"
    url = urlsplit(args.url)
    if url.scheme != "http" or url.hostname not in {"127.0.0.1", "localhost", "::1"} or url.query or url.fragment:
        parser.error("Expected a local Vite URL")
    if args.every < 1 or args.lights < 0 or args.workers < 1 or not 0 < args.timeout < math.inf:
        parser.error("Invalid stride, lights, workers or timeout")
    if args.max_steps is not None and args.max_steps < 1:
        parser.error("Expected a positive step limit")
    asyncio.run(collect(args))


if __name__ == "__main__":
    main()
