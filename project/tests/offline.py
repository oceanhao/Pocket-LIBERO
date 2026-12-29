"""在断网的 Chromium 中检查单文件。用法见 python tests/offline.py --help。"""

import argparse
import json
import re
from base64 import b64decode
from functools import partial
from hashlib import sha256
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

DEFAULT = Path(__file__).resolve().parents[2] / "artifacts/Pocket-LIBERO.html"
REFERENCE = Path(__file__).resolve().parents[1] / "public/libero_native_64_time.bin"


def click(page: Page, action: str):
    page.locator(f'[data-do="{action}"]:visible').first.click()


def ready(page: Page):
    expect(page.locator("#status")).to_have_attribute("data-phase", "ready")
    expect(page.locator("#count b")).to_have_text("0")
    value = int(page.locator("#seed").input_value())
    assert 0 <= value < 100_000_000, value
    return value


def cameras(page: Page):
    # 只取模型视野的 RGBA，避免控件和动画影响比较。
    return page.evaluate("""() => Promise.all([0, 1].map(async i => {
        const canvas = document.getElementById('image-' + i)
        const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        if (!rgba.some((v, k) => k % 4 !== 3 && v !== rgba[k % 4])) throw Error('相机画面为空 ' + i)
        const digest = await crypto.subtle.digest('SHA-256', rgba)
        return btoa(String.fromCharCode(...new Uint8Array(digest)))
    }))""")


def controls(page: Page):
    values = page.locator("#bars > div > span").evaluate_all("bars => bars.map(b => b.title)")
    assert len(values) == 7, values
    return [float(v) for v in values]


def trace(page: Page):
    click(page, "share")
    with page.expect_download() as downloaded:
        click(page, "trace")
    data = json.loads(downloaded.value.path().read_bytes())
    click(page, "close")
    return data


def download_weights(page: Page):
    with page.expect_download() as downloaded:
        click(page, "weights")
    return downloaded.value.path().read_bytes()


def check_web_score(page: Page, raw: bytes):
    def embedded(name: str):
        encoded = page.evaluate("name => window.pocketFiles[name]", name)
        assert encoded, f"单文件缺少 {name}"
        return json.loads(b64decode(encoded, validate=True))

    score = page.locator("#statScore")
    expect(score).not_to_contain_text("92.55%")
    manifest = embedded("model.json")
    assert manifest["sha256"] == sha256(raw).hexdigest()
    if "report" not in manifest:
        expect(score).to_contain_text("本次成功率")
        return

    assert manifest["report"] == "browser-comparison.json"
    report = embedded(manifest["report"])
    assert report["web"]["sha256"] == manifest["sha256"]
    assert report["reference"]["sha256"] == sha256(REFERENCE.read_bytes()).hexdigest()
    tasks = report["tasks"]
    assert report["seed"] == 0 and report["trials"] == len(tasks) == len({t["task"] for t in tasks}) == 40
    wins = sum(t["clean"]["web"]["success"] for t in tasks)
    assert wins == report["web"]["clean"]
    expect(score).to_contain_text(re.compile(rf"\b{wins}\s*/\s*40(?!\d)"))
    expect(score).to_contain_text("浏览器抽测")


def check_default_language(page: Page, url: str):
    # 从裸地址首次加载，避免显式语言或浏览器偏好掩盖默认语言回归。
    page.goto(url.partition("?")[0])
    seed = ready(page)
    assert page.evaluate("navigator.language") == "zh-CN"
    expect(page.locator("html")).to_have_attribute("lang", "en")
    expect(page.locator("#status")).to_contain_text("Sim ready")
    expect(page.locator("#play")).to_contain_text("Run policy")
    expect(page.locator('[data-do="drop-baby"]')).to_have_text("Doll")
    expect(page.locator("#policyWeb")).to_have_attribute("aria-pressed", "true")
    expect(page.locator("#policyLibero")).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#statScore")).not_to_contain_text("92.55%")

    notes = page.locator("#policyNotes")
    expect(notes).to_be_visible()
    expect(notes.locator(".policy-flow > div")).to_have_count(4)
    expect(notes.locator("pre code")).to_contain_text("temporal_blend")
    matrix = notes.locator('canvas[data-do="inspect-value"]')
    matrix.click()
    expect(page.locator("#editor")).to_be_visible()
    expect(page.locator("#layer")).to_have_value("velocity_model.output_proj.weight")
    text, start, end = page.locator("#weightsText").evaluate("t => [t.value, t.selectionStart, t.selectionEnd]")
    tokens = list(re.finditer(r"[+-]?\d+", text))
    index = int(matrix.get_attribute("data-key"))
    assert abs(index - len(tokens) // 2) <= 1 and (start, end) == tokens[index].span()
    click(page, "exit-edit")
    expect(page.locator("#editor")).to_be_hidden()
    with page.expect_download() as saved:
        notes.locator('[data-do="save-active"]').click()
    assert saved.value.suggested_filename.endswith(".bin")
    digest = sha256(saved.value.path().read_bytes()).hexdigest()
    assert notes.get_attribute("data-sha") == digest == page.evaluate("JSON.parse(atob(window.pocketFiles['model.json'])).sha256")

    click(page, "language")
    expect(page.locator("html")).to_have_attribute("lang", "zh-CN")
    expect(page.locator("#play")).to_contain_text("开始推理")
    expect(page.locator('[data-do="drop-baby"]')).to_have_text("布偶")
    assert ready(page) == seed
    print("中文浏览器首次打开默认英文与网页模型，同种子切换中文通过")


def check_run(page: Page, url: str):
    page.goto(url)
    initial = ready(page)
    page.reload()
    fresh = ready(page)
    assert min(initial, fresh) >= 10_000_000, (initial, fresh)
    assert fresh % 50 != initial % 50, "刷新后又抽到同一个初态"
    start = cameras(page)

    # 先走一步，以便区分真实重置和只改变下拉框文字。
    click(page, "step")
    expect(page.locator("#count b")).to_have_text("1")
    data = trace(page)
    assert data["seed"] == fresh and data["initial"] == fresh % 50
    assert not data["disturbed"] and not data["events"]
    manual = (fresh + 1) % 50
    page.locator("#seed").select_option(str(manual))
    assert ready(page) == manual
    assert cameras(page) != start
    click(page, "step")
    expect(page.locator("#count b")).to_have_text("1")
    click(page, "random")
    shuffled = ready(page)
    assert shuffled >= 10_000_000 and shuffled % 50 != manual
    page.locator("#seed").select_option(str(fresh % 50))
    assert ready(page) == fresh % 50
    assert cameras(page) == start, "按编号重选未还原时间种子对应的初态"

    page.goto(url + "&task=object-0&episode=49")
    assert ready(page) == 49
    page.goto(url + "&task=object-0&seed=0")
    assert ready(page) == 0
    page.locator("#cam-1").click()
    page.locator("#play").click()
    status = page.locator("#status")
    expect(status).to_have_attribute("data-phase", "playing")
    expect(status).to_contain_text("实时推理")
    page.wait_for_function("Number(document.querySelector('#count b').textContent) >= 5")
    for metric in ("#renderMs", "#physicsMs"):
        value = page.locator(metric).inner_text()
        assert float(re.search(r"\d+(?:\.\d+)?", value)[0]) > 0, (metric, value)
    page.locator("#play").click()
    expect(status).to_have_attribute("data-phase", "paused")
    click(page, "history")
    page.locator("#seek").evaluate(
        "el => {el.value=1; el.dispatchEvent(new Event('input', {bubbles:true}))}"
    )
    expect(status).to_have_attribute("data-phase", "review")
    expect(page.locator("#count b")).to_have_text("1")
    click(page, "restart")
    assert ready(page) == 0
    print(f"种子、实时推理、计时与回看通过。刷新前后为 {initial:02} → {fresh:02}")


def check_dual(page: Page, url: str):
    page.goto(url)
    seed = ready(page)
    start = cameras(page)
    web = page.locator("button#policyWeb")
    libero = page.locator("button#policyLibero")
    score = page.locator("#statScore")
    reference = REFERENCE.read_bytes()

    def verify(is_libero: bool):
        expect(web).to_have_attribute("aria-pressed", "false" if is_libero else "true")
        expect(libero).to_have_attribute("aria-pressed", "true" if is_libero else "false")
        assert ready(page) == seed and cameras(page) == start
        if is_libero:
            expect(score).to_contain_text("92.55%")
        click(page, "model")
        raw = download_weights(page)
        click(page, "close")
        assert (raw == reference) == is_libero, "当前下载权重与模型切换状态不符"
        if not is_libero:
            check_web_score(page, raw)
        return raw

    original = verify(False)
    first = controls(page)
    for button, is_libero in ((libero, True), (web, False)):
        click(page, "step")
        expect(page.locator("#count b")).to_have_text("1")
        button.click()
        raw = verify(is_libero)
    assert raw == original and controls(page) == first, "切回网页模型后未恢复相同的权重和首步动作"

    page.goto(f"{url}&policy=libero&seed={seed}")
    verify(True)
    print("网页默认模型、LIBERO 参考权重、同种子切换和指定模型链接通过")


def drag_light(page: Page):
    screen = page.locator("#screen")
    handle = page.locator("#lightHandle")
    expect(handle).to_be_visible()
    screen.scroll_into_view_if_needed()
    area, sun = screen.bounding_box(), handle.bounding_box()
    assert area and sun
    x, y = sun["x"] + sun["width"] / 2, sun["y"] + sun["height"] / 2
    w, h = area["width"], area["height"]
    cx, cy = area["x"] + w / 2, area["y"] + h / 2
    # 用画面相对坐标转四分之一圈，避免依赖按钮起点和屏幕宽高。
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(cx - (y - cy) * w / h, cy + (x - cx) * h / w, steps=8)
    page.mouse.up()


def check_scene(page: Page, url: str):
    page.goto(url + "&task=object-0&seed=0&policy=libero")
    assert ready(page) == 0
    baseline, action = cameras(page), controls(page)
    panel = page.locator("#lightPanel")

    def change(name: str):
        click(page, name)
        expect(page.locator("#app")).to_have_attribute("data-scene-busy", "no")

    click(page, "lights")
    expect(panel).to_be_visible()
    change("light-warm")
    warm = cameras(page)
    assert warm[0] != baseline[0] and warm[1] != baseline[1], "暖光未改变双路 RGB"
    assert controls(page) != action, "暖光未改变首步预测"
    if not panel.is_visible():
        click(page, "lights")
    change("light-reset")
    assert cameras(page) == baseline and controls(page) == action, "光照还原不完整"
    if panel.is_visible():
        click(page, "lights")

    angle, handle = page.locator("#angle"), page.locator("#lightHandle")
    expect(angle).to_have_value("0")
    drag_light(page)
    expect(angle).not_to_have_value("0")
    expect(page.locator("#app")).to_have_attribute("data-scene-busy", "no")
    assert 0 < abs(int(angle.input_value())) <= 180
    assert ready(page) == 0
    rotated = cameras(page)
    assert rotated[0] != baseline[0] and rotated[1] != baseline[1], "拖动光源未改变双路 RGB"
    assert controls(page) != action, "拖动光源未改变同一步动作"
    if not panel.is_visible():
        handle.click()
    expect(panel).to_be_visible()
    change("light-reset")
    expect(angle).to_have_value("0")
    assert ready(page) == 0
    assert cameras(page) == baseline and controls(page) == action, "光源方向还原不完整"
    if panel.is_visible():
        click(page, "lights")

    count = page.locator("#propCount")
    for i, shape in enumerate(("box", "ball", "cylinder"), 1):
        change("drop-" + shape)
        expect(count).to_have_text(str(i))
        assert ready(page) == 0
    assert cameras(page)[0] != baseline[0], "投放物体未进入前视相机"
    assert controls(page) != action, "投放后首步预测没有变化"
    change("clear-props")
    expect(count).to_have_text("0")
    assert cameras(page) == baseline and controls(page) == action, "清除物体后初态未恢复"

    # 独立读取两路相机画面，同一像素的多个 RGB 分量变化只计一次。
    before = page.evaluate_handle("""() => [0, 1].map(i => {
        const canvas = document.getElementById('image-' + i)
        const read = () => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        return {read, rgba: read()}
    })""")
    change("drop-box")
    changed = before.evaluate("""frames => frames.map(({read, rgba}) => {
        const now = read()
        let pixels = 0
        for (let p = 0; p < now.length; p += 4) {
            if (now[p] !== rgba[p] || now[p+1] !== rgba[p+1] || now[p+2] !== rgba[p+2]) pixels++
        }
        return pixels
    })""")
    before.dispose()
    assert changed[0] > 0, "单次投放未改变前视画面"
    for i, pixels in enumerate(changed):
        expect(page.locator(f"#camDiff{i}")).to_have_attribute("data-pixels", str(pixels))
    feedback = page.locator("#feedback")
    back = page.locator("#camBack")
    expect(feedback).to_be_visible()
    page.locator("#cam-0").click()
    expect(feedback).to_be_hidden()
    expect(handle).to_be_hidden()
    expect(back).to_be_visible()
    back.click()
    expect(back).to_be_hidden()
    expect(handle).to_be_visible()
    expect(feedback).to_be_visible()
    page.locator('#feedback[data-do="impact"]').click()
    expect(page.locator("#dialog canvas")).to_have_count(6)
    click(page, "close")
    expect(page.locator("#dialog")).to_be_hidden()
    assert ready(page) == 0
    dropped = controls(page)
    click(page, "step")
    expect(page.locator("#count b")).to_have_text("1")
    data = trace(page)
    assert data["disturbed"] and any(e["op"] == "drop" for e in data["events"])
    first, second = data["steps"]
    # 动作栏只显示五位小数，导出的是完整精度。
    assert len(first["action"]) == 7
    assert all(abs(x - y) <= 5.0001e-6 for x, y in zip(first["action"], dropped))
    (box,) = first["props"]
    assert box["shape"] == "box" and len(box["quatWxyz"]) == 4
    assert second["props"][0]["xyz"][2] < box["xyz"][2], "单步仿真后方块没有下落"
    click(page, "restart")
    assert ready(page) == 0
    expect(page.locator("#feedback")).to_be_hidden()
    expect(page.locator("#camDiff0")).to_be_hidden()
    expect(page.locator("#camDiff1")).to_be_hidden()
    expect(count).to_have_text("0")
    assert cameras(page) == baseline and controls(page) == action
    print("光照、物体、双路 RGB、动作重算、物理轨迹与同种子恢复通过")


def check_props(page: Page, url: str):
    page.goto(url + "&task=object-0&seed=0&policy=libero")
    assert ready(page) == 0
    baseline, action = cameras(page), controls(page)
    count = page.locator("#propCount")
    shapes = ("cola", "baby", "duck")
    # 先点按，再从工具栏拖到桌面不同位置，确保每种物体的两个实例可同时存在。
    targets = ((.42, .69), (.63, .77), (.67, .65))
    previous = baseline
    for i, shape in enumerate(shapes * 2):
        if i < 3:
            click(page, "drop-" + shape)
        else:
            page.locator(f'[data-do="drop-{shape}"]').hover()
            area = page.locator("#world").bounding_box()
            assert area
            x, y = targets[i - 3]
            page.mouse.down()
            page.mouse.move(area["x"] + area["width"] * x, area["y"] + area["height"] * y, steps=10)
            # 拖放标记用伪元素绘制，承载 .valid 的节点本身宽高为零。
            expect(page.locator(".prop-ghost.valid")).to_have_count(1)
            page.mouse.up()
            expect(page.locator(".prop-ghost")).to_have_count(0)
        expect(count).to_have_text(str(i + 1))
        expect(page.locator("#app")).to_have_attribute("data-scene-busy", "no")
        assert ready(page) == 0
        current = cameras(page)
        assert current != previous, f"投放 {shape} 后双路 RGB 均未变化"
        assert controls(page) != action, f"投放 {shape} 后首步预测与原始场景相同"
        previous = current

    click(page, "step")
    expect(page.locator("#count b")).to_have_text("1")
    data = trace(page)
    assert data["disturbed"] and [e["slot"] for e in data["events"] if e["op"] == "drop"] == list(range(6, 12))
    first, second = data["steps"]
    expected = dict(enumerate(shapes * 2, 6))
    for frame in (first, second):
        assert {p["slot"]: p["shape"] for p in frame["props"]} == expected
    assert any(p["xyz"] != q["xyz"] for p, q in zip(first["props"], second["props"]))
    click(page, "clear-props")
    expect(count).to_have_text("0")
    expect(page.locator("#app")).to_have_attribute("data-scene-busy", "no")
    assert not trace(page)["steps"][-1]["props"]
    click(page, "restart")
    assert ready(page) == 0
    assert cameras(page) == baseline and controls(page) == action
    print("可乐罐、布偶、小黄鸭点按与拖放、六个物体的轨迹和清空通过")


def check_editor(page: Page, url: str):
    page.goto(url + "&task=object-0&seed=0&policy=libero")
    seed = ready(page)
    score = page.locator("#statScore")
    expect(score).to_contain_text("92.55%")
    click(page, "edit")
    editor = page.locator("textarea#weightsText")
    expect(editor).to_be_editable()
    original = editor.input_value()
    assert original.strip()
    editor.fill("1000")
    expect(editor).to_have_attribute("aria-invalid", "true")
    expect(page.locator('[data-do="apply-edit"]')).to_be_disabled()
    editor.fill(original)
    click(page, "one-edit")
    assert list(map(int, editor.input_value().split())) == [21, 55, 63, 20, 51, 27, 28]
    expect(page.locator("#delta")).to_have_text("Δ 0.2599")
    with page.expect_download() as downloaded:
        click(page, "save-edit")
    draft = downloaded.value.path().read_bytes()
    assert draft.startswith(b"L100v1") and draft != REFERENCE.read_bytes()
    click(page, "revert-edit")
    page.locator("#layer").select_option("velocity_model.output_proj.weight")
    expect(editor).to_have_value(original)
    click(page, "shuffle-layer")
    expect(editor).not_to_have_value(original)
    click(page, "apply-edit")
    expect(page.locator("#status")).to_have_attribute("data-phase", "playing")
    page.wait_for_function("Number(document.querySelector('#count b').textContent) >= 3")
    page.locator("#play").click()
    expect(page.locator("#status")).to_have_attribute("data-phase", "paused")
    expect(page.locator("#params")).to_have_text("49,591")
    expect(score).not_to_contain_text("92.55%")
    expect(page.locator("#seed")).to_have_value(str(seed))
    click(page, "revert-edit")
    expect(score).to_contain_text("92.55%")
    assert ready(page) == seed
    print("打乱权重、同种子运行与还原通过")


def check_model(page: Page, url: str, model: Path):
    original, reference = model.read_bytes(), REFERENCE.read_bytes()
    seed = 31415900  # 非零时间种子，对应官方初态 #00。
    page.goto(f"{url}&task=object-0&seed={seed}")
    assert ready(page) == seed
    start, action = cameras(page), controls(page)
    dialog = page.locator("#dialog")

    def verify(raw: bytes):
        assert ready(page) == seed and cameras(page) == start
        score = page.locator("#statScore")
        if raw == reference:
            expect(score).to_contain_text("92.55%")
        else:
            check_web_score(page, raw)
        if raw == original:
            assert controls(page) == action, "同一种子还原后首步动作不一致"
        click(page, "model")
        assert download_weights(page) == raw, "下载权重与预期文件不同"
        restore = dialog.locator('[data-do="restore"]')
        expect(restore).to_have_count(int(raw != original))
        if raw != original:
            expect(restore).to_be_visible()
        click(page, "close")

    def upload(path: Path):
        click(page, "model")
        with page.expect_file_chooser() as chooser:
            click(page, "browse")
        chooser.value.set_files(path)
        expect(dialog).to_be_hidden()

    verify(original)
    click(page, "step")
    expect(page.locator("#count b")).to_have_text("1")
    data = trace(page)
    assert data["seed"] == seed and data["policy"]["sha"] == sha256(original).hexdigest()
    assert len(data["steps"][0]["action"]) == 7
    click(page, "restart")
    verify(original)

    upload(REFERENCE)
    verify(reference)
    click(page, "step")
    expect(page.locator("#count b")).to_have_text("1")
    upload(model)
    verify(original)
    if original != reference:
        upload(REFERENCE)
        click(page, "model")
        click(page, "restore")
        expect(dialog).to_be_hidden()
        verify(original)
    print(f"{model.name} · {len(original):,} 字节，下载、记分、同种子运行和模型切换通过")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", nargs="?", type=Path, default=DEFAULT)
    parser.add_argument("--model", type=Path, metavar="FILE.bin", help="单独验收 HTML 中内置的指定权重与模型切换")
    args = parser.parse_args()
    url = args.html.resolve(strict=True).as_uri() + "?lang=zh"
    checks = (check_default_language, check_run, check_dual, check_scene, check_props, check_editor)
    if args.model:
        checks = (partial(check_model, model=args.model.resolve(strict=True)),)
    errors = []
    expect.set_options(timeout=30000)
    with sync_playwright() as p:
        browser = p.chromium.launch(
            args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-dev-shm-usage"]
        )
        context = browser.new_context(offline=True, locale="zh-CN", viewport={"width": 1240, "height": 920})
        context.on("request", lambda r: errors.append(r.url) if r.url.startswith("http") else None)
        for check in checks:
            page = context.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)))
            check(page, url)
            page.close()
        browser.close()
    assert not errors, errors
    print("未发现外部请求或未捕获的浏览器异常")


if __name__ == "__main__":
    main()
