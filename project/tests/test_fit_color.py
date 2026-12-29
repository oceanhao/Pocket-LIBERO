"""CPU tests for the small RGB-only controller extension."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import torch

WEB = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WEB / "tools"))
from fit_color import Color, evaluate, fit, gains, read_pairs


def row(seed, light):
    # A solid colour per channel with a known global exposure change.
    nominal = [135, 150, 160, 105, 120, 140]
    values = [round(v * (1, 0.55, 1.35)[light]) for v in nominal]
    return {
        "task": "synthetic",
        "initial": seed % 50,
        "seed": seed,
        "step": 3,
        "light_index": light,
        "x": [p for v in values for p in ([v / 255] * 8 + [0])],
        "linear": {"gain": [a / b for a, b in zip(nominal, values)], "rmse": [0.0] * 6},
    }


class ColorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(1)

    def load(self, rows):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "samples.jsonl"
            path.write_text("".join(json.dumps(r) + "\n" for r in rows))
            return read_pairs([path, path])

    def test_exclusions_and_pairing(self):
        with self.assertRaisesRegex(ValueError, "禁用"):
            self.load([{"initial": 0, "seed": 50}])
        with self.assertRaisesRegex(ValueError, "禁用"):
            self.load([dict(row(11, 1), initial=44)])
        with self.assertRaisesRegex(ValueError, "配对"):
            self.load([row(11, 1)])
        with self.assertRaisesRegex(ValueError, "#19"):
            self.load([row(11, 1), row(11, 0)])

    def test_quantized_fit(self):
        rows = [row(s, i) for s in [11, 69, 44] for i in range(3)]
        train, valid = self.load(rows)
        # Collection is parallel, so the order of trajectories is arbitrary.
        for first, second in zip(
            (train, valid), self.load(reversed(rows)), strict=True
        ):
            torch.testing.assert_close(first, second, rtol=0, atol=0)
        self.assertEqual((len(train.inputs), len(valid.inputs)), (6, 3))
        self.assertEqual(valid.inputs.shape[1], 30)
        result = fit(train, valid, steps=200)
        self.assertEqual(result["parameters"], 894)
        self.assertEqual(result["validation"]["identity"], 1)
        self.assertLess(result["validation"]["rgb_rmse_after"], 0.025)
        self.assertEqual(len(result["layers"]), 4)
        for layer in result["layers"].values():
            w = torch.tensor(layer["floats"])
            codes = torch.tensor(layer["codes"])
            self.assertTrue(torch.equal((w / layer["scale"]).round().int(), codes))

    def test_pair_metric(self):
        # For a constant colour the exact per-pixel error is available directly.
        rows = [row(s, i) for s in [11, 19] for i in range(3)]
        _, valid = self.load(rows)
        model = Color()
        with torch.no_grad():
            model.fc2.weight.zero_()
            model.fc2.bias.zero_()
        report = evaluate(model, valid)
        rgb = torch.tensor([r["x"][7::9] for r in rows[3:]])
        expected = (rgb[1:] - rgb[0]).square().mean().sqrt().item()
        self.assertAlmostEqual(report["rgb_rmse_before"], expected)
        self.assertAlmostEqual(report["rgb_rmse_after"], expected)
        self.assertEqual(report["rgb_rmse_floor"], 0)

    def test_node_parity(self):
        torch.manual_seed(234)
        model = Color()
        pixels = torch.randint(0, 256, (3, 32, 2, 32, 4))
        ranked = pixels[..., :3].permute(0, 2, 4, 1, 3).flatten(3).sort().values
        ranks = torch.tensor([25, 50, 75, 90, 99])
        x = ranked.index_select(3, (32 * 32 * ranks + 99) // 100 - 1).flatten(1)
        ref = gains(model((2 * x.double() / 255 - 1).float()))
        run = """
          import {readFileSync} from 'node:fs'
          import {colorNetwork} from './src/color.ts'
          const {layers,pixels}=JSON.parse(readFileSync(0,'utf8'))
          const network=colorNetwork(new Map(Object.entries(layers).map(([key,v])=>
            [key,{data:Float32Array.from(v.codes,c=>v.scale*c)}])))
          console.log(JSON.stringify(pixels.map(p=>Array.from(network(Uint8Array.from(p),32)))))
        """
        output = subprocess.run(
            ["node", "--input-type=module", "-e", run],
            cwd=WEB,
            text=True,
            check=True,
            input=json.dumps(
                {"layers": model.export(), "pixels": pixels.flatten(1).tolist()}
            ),
            capture_output=True,
        )
        torch.testing.assert_close(
            torch.tensor(json.loads(output.stdout)), ref, atol=2e-6, rtol=0
        )


if __name__ == "__main__":
    unittest.main()
