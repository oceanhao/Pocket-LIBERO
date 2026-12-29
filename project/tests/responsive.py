"""Browser smoke test for the published static Pages bundle at phone and desktop sizes."""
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
url = f"http://127.0.0.1:{server.server_port}/?task=object-0&seed=123&lang=en"

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for width, height, mobile in [(360, 800, True), (390, 844, True), (1280, 900, False)]:
            context = browser.new_context(viewport={"width": width, "height": height},
                                          is_mobile=mobile, has_touch=mobile, device_scale_factor=1)
            page = context.new_page()
            page.goto(url)
            expect(page.locator("#status")).to_have_attribute("data-phase", "ready", timeout=60000)
            expect(page.locator("#hero")).to_have_text("Weights in 32 KB")
            expect(page.locator("footer a[href='https://fayo.ai/']")).to_be_visible()
            data = page.evaluate("""() => ({
              width: innerWidth, scroll: document.documentElement.scrollWidth,
              screen: document.querySelector('#screen').getBoundingClientRect().toJSON(),
              obs: document.querySelector('#observations').getBoundingClientRect().toJSON(),
              controls: getComputedStyle(document.querySelector('.controls')).display,
              controlRects: [...document.querySelectorAll('.controls button, .controls select')]
                .filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().toJSON())
            })""")
            assert data["width"] == width, data
            assert data["scroll"] <= width + 1, data
            assert all(r["left"] >= -1 and r["right"] <= width + 1 for r in data["controlRects"]), data
            if mobile:
                assert data["obs"]["top"] >= data["screen"]["bottom"], data
                assert data["controls"] == "grid", data
                assert data["screen"]["height"] >= 300, data
            else:
                assert data["controls"] == "flex", data
                assert data["obs"]["left"] >= data["screen"]["right"], data
            page.locator("#play").click()
            expect(page.locator("#count b")).not_to_have_text("0", timeout=30000)
            print(f"{width}x{height}: viewport, layout, controls, homepage link, live inference PASS")
            context.close()
        browser.close()
finally:
    server.shutdown()
