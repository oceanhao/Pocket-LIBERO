"""从 web 目录执行 python -m unittest discover -s tests -p test_compare_browser.py。"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.compare_browser import PUBLIC, compare


def fixture():
    """合成报告只用于临时目录中的格式与配对测试。"""
    source = json.loads((PUBLIC / "validation.json").read_bytes())
    light = {"power": 1.1, "warmth": .92, "angle": -58}
    for task in source["tasks"]:
        item = dict(task, model="/private/test.bin", seed=0, policy_sha256=source["policy_sha256"],
                    browser="Chromium 151.0.7922.34", renderer="ANGLE (SwiftShader)", mujoco=source["mujoco"])
        yield dict(item, events=[])
        yield dict(item, light=light, events=[dict(light, op="light", step=0)])
        yield dict(item, drop=0, events=[{"op": "drop", "slot": 0, "step": 0, "x": .11, "y": .22, "z": .33}])


class CompareTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ref, self.web, self.out = (Path(tmp.name) / name for name in ("ref.jsonl", "web.jsonl", "paired.json"))
        self.base = list(fixture())
        self.candidate = [dict(r, policy_sha256="b" * 64) for r in fixture()]
        self.write(self.ref, self.base)
        self.command = [sys.executable, str(PUBLIC.parent / "tools/compare_browser.py"),
                        str(self.ref), str(self.web), "--out", str(self.out)]

    @staticmethod
    def write(path, rows):
        path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")

    def test_cli_pairs_shuffled_rows_and_keeps_input_private(self):
        loss = next(r for r in self.candidate if r["success"] and not r["events"])
        win = next(r for r in self.candidate if not r["success"] and not r["events"])
        loss.update(success=False, steps=loss["limit"], action_sha256="3" * 64)
        win.update(success=True, steps=win["limit"], action_sha256="4" * 64)
        self.write(self.web, reversed(self.candidate))
        subprocess.run(self.command, check=True, capture_output=True)
        raw = self.out.read_bytes()
        data = json.loads(raw)
        self.assertNotIn(b"/private/", raw)
        self.assertEqual(len(data["tasks"]), 40)
        self.assertEqual(data["web"]["sha256"], "b" * 64)
        self.assertEqual(data["web"]["clean"], data["reference"]["clean"])
        self.assertEqual(data["paired"]["clean"]["web_losses"], 1)
        self.assertEqual(data["paired"]["clean"]["web_wins"], 1)
        case = next(t for t in data["tasks"] if t["task"] == loss["task"])
        self.assertEqual(case["clean"]["web"]["action_sha256"], loss["action_sha256"])
        self.assertNotEqual(subprocess.run(self.command, check=False, capture_output=True).returncode, 0)
        self.assertEqual(self.out.read_bytes(), raw)

    def test_missing_duplicate_or_technical_error_never_published(self):
        for rows in (self.candidate[:-1], self.candidate + self.candidate[:1],
                     [dict(self.candidate[0], success=None, error="timeout")] + self.candidate[1:]):
            self.write(self.web, rows)
            self.assertNotEqual(subprocess.run(self.command, check=False, capture_output=True).returncode, 0)
            self.assertFalse(self.out.exists())

    def test_rejects_invalid_or_unmatched_results(self):
        for index, patch in [
            (0, {"task": "no-such-task"}), (0, {"instruction": "different instruction"}),
            (0, {"seed": 50}), (0, {"initial": 1}), (0, {"success": 1}),
            (0, {"steps": True}), (0, {"steps": 0}), (0, {"steps": 900}),
            (0, {"limit": 600}), (0, {"steps": 1, "success": False}),
            (0, {"action_sha256": "bad"}), (0, {"policy_sha256": "a" * 64}),
            (0, {"first_action": [float("inf")] * 7}), (0, {"error": "crash"}),
            (0, {"browser": "Chromium 123.0"}), (1, {"drop": 0}),
            (1, {"events": []}), (1, {"events": [dict(self.candidate[1]["events"][0], step=1)]}),
            (2, {"drop": 2}), (2, {"events": [dict(self.candidate[2]["events"][0], x=.01)]}),
        ]:
            with self.subTest(index=index, patch=patch):
                rows = self.candidate.copy()
                rows[index] = dict(rows[index], **patch)
                self.write(self.web, rows)
                with self.assertRaises(ValueError):
                    compare(self.ref, self.web)

    def test_reference_must_match_public_baseline(self):
        self.write(self.web, self.candidate)
        for patch in ({"policy_sha256": "a" * 64}, {"action_sha256": "a" * 64}):
            self.write(self.ref, [dict(self.base[0], **patch)] + self.base[1:])
            with self.assertRaises(ValueError):
                compare(self.ref, self.web)


if __name__ == "__main__":
    unittest.main()
