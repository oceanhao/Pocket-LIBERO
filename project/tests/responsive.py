"""Browser smoke test for the published static Pages bundle at phone and desktop sizes."""
import os
import json
from base64 import b64decode
from hashlib import sha256
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


root = Path(__file__).resolve().parents[2]
manifest = json.loads((root / "model.json").read_text())
assert manifest["file"] == "libero_web_mixed_teacher.bin", manifest
assert manifest["sha256"] == "6a9b0d594b69ab3f6a4f3f8c7608eb32cd6b18ece7d9096ce48572d901323891"
assert (root / manifest["file"]).stat().st_size == 30623
assert (root / "model.json").read_bytes() == (root / "project/public/model.json").read_bytes()
assert manifest["reference"]["file"] == "libero_native_64_time.bin", manifest
assert "report" not in manifest
assert not (root / "browser-comparison.json").exists()
assert not (root / "project/public/browser-comparison.json").exists()
for policy in (manifest, manifest["reference"]):
    assert sha256((root / policy["file"]).read_bytes()).hexdigest() == policy["sha256"]
    assert (root / policy["file"]).read_bytes() == (root / "project/public" / policy["file"]).read_bytes()

server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(root)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}/?seed=0&lang=en"

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE"), args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for width, height, mobile in [(360, 800, True), (390, 844, True), (1280, 900, False)]:
            context = browser.new_context(viewport={"width": width, "height": height},
                                          is_mobile=mobile, has_touch=mobile, device_scale_factor=1)
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
            page.goto(url)
            expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
            expect(page.locator("#hero")).to_have_text("Weights in 32 KB")
            expect(page.locator(".brand")).to_have_text("Pocket LIBERO")
            assert page.locator("html").evaluate("e => getComputedStyle(e).getPropertyValue('--paper').trim()") == "#f8f9f9"
            expect(page.locator("#taskTitle")).to_have_text("Put the yellow and white mug in the microwave and close it.")
            assert "task=10-9" in page.url
            expect(page.locator("#policyNotes")).to_have_attribute("data-sha", manifest["sha256"])
            expect(page.locator("#policyWeb")).to_have_attribute("aria-pressed", "true")
            expect(page.locator("#statScore")).to_contain_text("Session success")
            expect(page.locator("#statScore")).not_to_contain_text("35/40")
            assert "browser-comparison.json" not in page.evaluate("Object.keys(window.pocketFiles)")
            for policy in (manifest, manifest["reference"]):
                embedded = b64decode(page.evaluate("name => window.pocketFiles[name]", policy["file"]), validate=True)
                assert embedded == (root / policy["file"]).read_bytes()
            assert b64decode(page.evaluate("window.pocketFiles['model.json']")) == (root / "model.json").read_bytes()
            expect(page.locator(".repo-link[href='https://github.com/oceanhao/Pocket-LIBERO']")).to_be_visible()
            expect(page.locator("footer a[href='https://github.com/oceanhao/Pocket-LIBERO']")).to_be_visible()
            expect(page.locator("footer a[href='https://fayo.ai/']")).to_be_visible()
            expect(page.locator(".policy-architecture")).to_be_visible()
            expect(page.locator(".policy-architecture")).to_contain_text("Front RGB")
            expect(page.locator(".policy-architecture")).to_contain_text("Wrist RGB")
            expect(page.locator(".policy-architecture")).to_contain_text("Robot action")
            expect(page.locator(".policy-weights canvas")).to_be_visible()
            expect(page.locator(".personal-home[href='https://fayo.ai/']")).to_be_visible()
            data = page.evaluate("""() => ({
              width: innerWidth, scroll: document.documentElement.scrollWidth,
              screen: document.querySelector('#screen').getBoundingClientRect().toJSON(),
              obs: document.querySelector('#observations').getBoundingClientRect().toJSON(),
              controls: getComputedStyle(document.querySelector('.controls')).display,
              play: document.querySelector('#play').getBoundingClientRect().toJSON(),
              camera: document.querySelector('.sensors').getBoundingClientRect().toJSON(),
              sceneTools: document.querySelector('#sceneTools').getBoundingClientRect().toJSON(),
              cameraParent: document.querySelector('.sensors').parentElement.id,
              touch: getComputedStyle(document.querySelector('#world')).touchAction,
              controlRects: [...document.querySelectorAll('.controls button, .controls select')]
                .filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().toJSON())
            })""")
            assert data["width"] == width, data
            assert data["scroll"] <= width + 1, data
            assert all(r["left"] >= -1 and r["right"] <= width + 1 for r in data["controlRects"]), data
            if mobile:
                assert data["obs"]["top"] >= data["screen"]["bottom"], data
                assert data["controls"] == "grid", data
                assert data["screen"]["height"] >= 220, data
                assert data["play"]["bottom"] <= data["screen"]["top"], data
                assert data["play"]["width"] >= data["screen"]["width"] * .85, data
                assert data["cameraParent"] == "mobileCameras", data
                assert data["screen"]["bottom"] <= data["camera"]["top"] < data["sceneTools"]["top"], data
                assert data["camera"]["bottom"] <= height + 10, data
                assert "pan-y" in data["touch"], data
                # A real horizontal drag must change the rendered camera without a mode switch.
                # A vertical drag must still scroll the page in the same default mode.
                cdp = context.new_cdp_session(page)
                box = page.locator("#world").bounding_box()
                x = box["x"] + box["width"] * .5
                y = min(box["y"] + box["height"] * .78, height - 10)
                before = page.locator("#world").screenshot()
                start = page.evaluate("scrollY")
                cdp.send("Input.dispatchTouchEvent", {"type":"touchStart","touchPoints":[{"x":x,"y":y}]})
                for n in range(1,7):
                    cdp.send("Input.dispatchTouchEvent", {"type":"touchMove","touchPoints":[{"x":x+n*18,"y":y}]})
                cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
                page.wait_for_timeout(400)
                assert page.locator("#world").screenshot() != before, "horizontal touch did not change 3D camera"
                assert abs(page.evaluate("scrollY") - start) < 5, "horizontal touch scrolled page"
                start = page.evaluate("scrollY")
                box = page.locator("#world").bounding_box()
                x = box["x"] + box["width"] * .5
                y = min(box["y"] + box["height"] * .78, height - 10)
                cdp.send("Input.dispatchTouchEvent", {"type":"touchStart","touchPoints":[{"x":x,"y":y}]})
                for n in range(1,7):
                    cdp.send("Input.dispatchTouchEvent", {"type":"touchMove","touchPoints":[{"x":x,"y":y-n*18}]})
                cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
                page.wait_for_function("(before) => scrollY > before + 20", arg=start, timeout=5000)
                page.locator("#mobileOrbitToggle").click()
                expect(page.locator("#mobileOrbitToggle")).to_have_attribute("aria-pressed","true")
                assert page.locator("#world").evaluate("s => getComputedStyle(s).touchAction") == "none"
                # In full mode, vertical drag changes the camera without scrolling.
                page.locator("#world").scroll_into_view_if_needed()
                box = page.locator("#world").bounding_box()
                x = box["x"] + box["width"] * .5
                y = box["y"] + box["height"] * .65
                before = page.locator("#world").screenshot()
                start = page.evaluate("scrollY")
                cdp.send("Input.dispatchTouchEvent", {"type":"touchStart","touchPoints":[{"x":x,"y":y}]})
                for n in range(1,6):
                    cdp.send("Input.dispatchTouchEvent", {"type":"touchMove","touchPoints":[{"x":x,"y":y-n*12}]})
                cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
                page.wait_for_timeout(400)
                assert page.locator("#world").screenshot() != before, "full mode vertical touch did not change 3D camera"
                assert abs(page.evaluate("scrollY") - start) < 5, "full mode touch scrolled page"
                page.locator("#mobileOrbitToggle").click()
                expect(page.locator("#mobileOrbitToggle")).to_have_attribute("aria-pressed","false")
                assert "pan-y" in page.locator("#world").evaluate("s => getComputedStyle(s).touchAction")
            else:
                assert data["controls"] == "flex", data
                assert data["obs"]["left"] >= data["screen"]["right"], data
                assert data["cameraParent"] == "observations", data
                expect(page.locator("#mobileOrbitToggle")).to_be_hidden()
            if not mobile:
                # A normal visit must generate a fresh seed while both explicit task and seed win.
                page.goto(url.split("?")[0] + "?lang=en")
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                seed = int(page.locator("#seed").input_value())
                assert 10_000_000 <= seed < 100_000_000
                page.reload()
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                fresh = int(page.locator("#seed").input_value())
                assert seed % 50 != fresh % 50
                assert "task=10-9" in page.url
                # The active download must contain exactly the selected model bytes.
                def active_download(policy):
                    with page.expect_download() as downloaded:
                        page.locator('#policyNotes [data-do="save-active"]').click()
                    assert downloaded.value.path().read_bytes() == (root / policy["file"]).read_bytes()
                active_download(manifest)
                # Switch on the same task and seed; the known reference stays unchanged.
                page.locator("#policyLibero").click()
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                expect(page.locator("#policyNotes")).to_have_attribute("data-sha", manifest["reference"]["sha256"])
                expect(page.locator("#statScore")).to_contain_text("92.55%")
                assert int(page.locator("#seed").input_value()) == fresh
                active_download(manifest["reference"])
                page.locator("#policyWeb").click()
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                expect(page.locator("#policyNotes")).to_have_attribute("data-sha", manifest["sha256"])
                assert int(page.locator("#seed").input_value()) == fresh
                active_download(manifest)
                # Exercise the actual Web model editor, export, apply and restore.
                page.locator('#editCard').click()
                editor = page.locator('#weightsText')
                expect(editor).to_be_editable()
                original = editor.input_value()
                page.locator('[data-do="one-edit"]').click()
                expect(editor).not_to_have_value(original)
                with page.expect_download() as downloaded:
                    page.locator('[data-do="save-edit"]').click()
                draft = downloaded.value.path().read_bytes()
                assert draft.startswith(b"L100v1") and draft != (root / manifest["file"]).read_bytes()
                page.locator('[data-do="apply-edit"]').click()
                expect(page.locator("#status")).to_have_attribute("data-phase", "playing", timeout=60000)
                expect(page.locator("#count b")).not_to_have_text("0", timeout=30000)
                expect(page.locator("#policyNotes")).to_have_attribute("data-sha", sha256(draft).hexdigest())
                page.locator('[data-do="revert-edit"]').click()
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                expect(page.locator("#policyNotes")).to_have_attribute("data-sha", manifest["sha256"])
                active_download(manifest)
                # Explicit task URLs must override the default microwave demo.
                page.goto(url + "&task=object-0")
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                assert "task=object-0" in page.url
                assert int(page.locator("#seed").input_value()) == 0
            page.locator("#play").click()
            expect(page.locator("#count b")).not_to_have_text("0", timeout=30000)
            assert not errors, errors
            print(f"{width}x{height}: viewport, layout, controls, homepage link, live inference PASS")
            context.close()
        browser.close()
finally:
    server.shutdown()
