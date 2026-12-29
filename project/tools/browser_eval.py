"""Batch Pocket LIBERO rollouts against the local Vite development server.

    npm run dev -- --port 5182
    python tools/browser_eval.py --jobs jobs.json --out results.jsonl --workers 1

Jobs are a JSON list. Example:
    [{"model":"public/libero_native_64_time.bin","task":"object-0","seed":0},
     {"model":"public/libero_native_64_time.bin","task":"object-0","seed":0,"drop":0,
      "light":{"power":1.1,"warmth":0.92,"angle":-58}}]

Paths are relative to the working directory. At step zero lighting precedes
the optional drop (0 box, 1 ball, 2 cylinder). One result per line in completion
order, with a zero-based job index. A browser error never counts as a failure
of the policy: success is null and the command returns a nonzero status.
"""
import argparse
import asyncio
import base64
import hashlib
import json
import math
import os
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import async_playwright


def load_jobs(path):
    jobs = json.loads(path.read_text())
    if not isinstance(jobs, list) or not jobs:
        raise ValueError("Expected a nonempty JSON job list")
    models = {}
    for i, job in enumerate(jobs):
        if not isinstance(job, dict) or not {"model", "task", "seed"} <= job.keys():
            raise ValueError(f"Job {i} requires model, task and seed")
        if not re.fullmatch(r"(?:object|goal|spatial|10)-[0-9]", str(job["task"])):
            raise ValueError(f"Invalid task in job {i}")
        if type(job["seed"]) is not int or not 0 <= job["seed"] < 100_000_000:
            raise ValueError(f"Invalid seed in job {i}")
        if "drop" in job and (type(job["drop"]) is not int or job["drop"] not in range(3)):
            raise ValueError(f"Invalid drop in job {i}")
        if "light" in job:
            light = job["light"]
            bounds = {"power": (0.35, 1.8), "warmth": (-1, 1), "angle": (-180, 180)}
            if not isinstance(light, dict) or light.keys() != bounds.keys() or any(
                type(light[k]) not in (int, float) or not low <= light[k] <= high
                for k, (low, high) in bounds.items()
            ):
                raise ValueError(f"Invalid lighting in job {i}")
        model = job["model"]
        if model not in models:
            file = Path(model).expanduser()
            if not 0 < file.stat().st_size <= 256 * 1024:
                raise ValueError(f"Invalid model size: {model}")
            raw = file.read_bytes()
            models[model] = hashlib.sha256(raw).hexdigest(), base64.b64encode(raw).decode("ascii")
    return jobs, models


async def start(chromium, url):
    env = dict(os.environ, CUDA_VISIBLE_DEVICES="")
    # The headless shell includes its own software Vulkan implementation.
    chromium_dir = Path(chromium.executable_path).parent.parent
    shell = chromium_dir.with_name(chromium_dir.name.replace("chromium-", "chromium_headless_shell-"))
    icd = next(shell.glob("*/vk_swiftshader_icd.json"), None)
    if icd:
        env.update(VK_ICD_FILENAMES=str(icd), VK_DRIVER_FILES=str(icd))
    browser = await chromium.launch(headless=True, env=env, args=[
        "--disable-background-networking", "--no-sandbox", "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader", "--disable-dev-shm-usage", "--disable-features=Vulkan",
    ])
    try:
        page = await browser.new_page()
        # Same-origin empty document without the demo UI or Vite HMR client.
        await page.route(url, lambda route: route.fulfill(content_type="text/html", body="<!doctype html>"))
        await page.goto(url)
        await page.unroute(url)
        await page.evaluate("""async () => {
            const mod = await import('./tools/browser-eval.ts')
            window.runJob = await mod.createRunner()
        }""")
        return browser, page
    except BaseException:
        await browser.close()
        raise


async def worker(worker_id, chromium, pending, models, output, args):
    errors = 0
    browser = None
    active_sha = None
    try:
        for index, job in pending:
            sha, weights = models[job["model"]]
            row = {**job, "index": index, "worker": worker_id, "policy_sha256": sha}
            for attempt in range(args.retries + 1):
                try:
                    if browser is None:
                        browser, page = await asyncio.wait_for(
                            start(chromium, args.url), args.timeout)
                        active_sha = None
                    payload = {**job, "sha": sha}
                    if sha != active_sha:
                        payload["weights"] = weights
                    result = await asyncio.wait_for(
                        page.evaluate("job => window.runJob(job)", payload), args.timeout)
                    active_sha = sha
                    row.update(result, browser="Chromium " + browser.version)
                    break
                except (PlaywrightError, asyncio.TimeoutError, OSError) as exc:
                    if browser:
                        await browser.close()
                        browser = None
                    message = f"{type(exc).__name__}: {exc}"
                    print(f"[{worker_id}] job {index} {message}", file=sys.stderr, flush=True)
                    if attempt == args.retries:
                        errors += 1
                        row.update(success=None, steps=None, error=message)
            print(json.dumps(row, allow_nan=False), file=output, flush=True)
            print(f"[{worker_id}] job {index} {job['task']} #{job['seed']} "
                  f"steps={row['steps']} success={row['success']} {row.get('action_sha256', '')}",
                  file=sys.stderr, flush=True)
    finally:
        if browser:
            await browser.close()
    return errors


async def evaluate(args):
    jobs, models = load_jobs(args.jobs)
    # Each iteration claims the next job synchronously on the same event loop.
    pending = iter(enumerate(jobs))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as output:
        count = min(args.workers, len(jobs))
        async with async_playwright() as playwright:
            errors = await asyncio.gather(*(
                worker(i, playwright.chromium, pending, models, output, args) for i in range(count)
            ))
    return int(any(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--jobs", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True, help="New JSONL file, never overwritten")
    parser.add_argument("--workers", type=int, default=1, help="Concurrent Chromium processes")
    parser.add_argument("--url", default="http://127.0.0.1:5182/")
    parser.add_argument("--timeout", type=float, default=300, help="Seconds per browser start or job")
    parser.add_argument("--retries", type=int, default=1, help="Fresh browser retries on technical errors")
    args = parser.parse_args()
    args.url = args.url.rstrip("/") + "/"
    url = urlsplit(args.url)
    if url.scheme != "http" or url.hostname not in {"127.0.0.1", "localhost", "::1"} or url.query or url.fragment:
        parser.error("Expected a local Vite URL")
    if args.workers < 1 or not 0 < args.timeout < math.inf or args.retries < 0:
        parser.error("Invalid workers, timeout or retries")
    return asyncio.run(evaluate(args))


if __name__ == "__main__":
    sys.exit(main())
