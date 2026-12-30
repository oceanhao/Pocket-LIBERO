"""Browser smoke test for the published static Pages bundle at phone and desktop sizes."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


root = Path(__file__).resolve().parents[2]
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
            page.goto(url)
            expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
            expect(page.locator("#hero")).to_have_text("Weights in 32 KB")
            expect(page.locator(".brand")).to_have_text("Pocket LIBERO")
            assert page.locator("html").evaluate("e => getComputedStyle(e).getPropertyValue('--paper').trim()") == "#f8f9f9"
            expect(page.locator("#taskTitle")).to_have_text("Pick up the black bowl in the top drawer of the wooden cabinet and place it on the plate.")
            assert "task=spatial-4" in page.url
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
                # Explicit task URLs must override the default drawer demo.
                page.goto(url + "&task=object-0")
                expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
                assert "task=object-0" in page.url
            page.locator("#play").click()
            expect(page.locator("#count b")).not_to_have_text("0", timeout=30000)
            print(f"{width}x{height}: viewport, layout, controls, homepage link, live inference PASS")
            context.close()
        browser.close()
finally:
    server.shutdown()
