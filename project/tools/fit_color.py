"""用同姿态双相机统计量训练 RGB 白平衡网络，导出 894 个 8 位参数。

从 web 目录执行 python3 tools/fit_color.py colors.jsonl [motion.jsonl] --out head.json
含运动数据时可加 --protect-clean，增加默认光下六通道恒等的安全余量。
"""

import argparse
import json
import math
from pathlib import Path
from typing import NamedTuple

import torch
from torch import nn
from torch.nn import functional as F

RANKS = (25, 50, 75, 90, 99)
HOLDOUT = 19


class Pairs(NamedTuple):
    inputs: torch.Tensor
    target: torch.Tensor
    energy: torch.Tensor
    floor: torch.Tensor
    clean: torch.Tensor


def read_pairs(paths):
    # 初态编号只用于隔离样本。光照标签只用于训练采样和计分。
    samples = {}
    for path in paths:
        with path.open(encoding="utf-8") as stream:
            for line, text in enumerate(stream, 1):
                row = json.loads(text)
                start, seed = row["initial"], row["seed"]
                if (
                    type(start) is not int
                    or not 1 <= start < 50
                    or type(seed) is not int
                    or not 0 <= seed < 10**8
                    or seed % 50 != start
                ):
                    raise ValueError(f"{path}:{line} 禁用初态 0，且种子须与初态匹配")
                if type(row["light_index"]) is not int or row["light_index"] < 0:
                    raise ValueError(f"{path}:{line} 无效光照编号")
                x = row["x"]
                # 运动文件和起始文件可含完全相同的第 0 步，按实际观测去重。
                key = (
                    row["task"],
                    start,
                    row["step"],
                    row["light_index"] == 0,
                    tuple(x),
                )
                linear = row["linear"]
                samples[key] = (x, linear["gain"], linear["rmse"])
    poses = {}
    for task, start, step, clean, _ in samples:
        poses.setdefault((task, start, step), set()).add(clean)
    if any(len(conditions) != 2 for conditions in poses.values()):
        raise ValueError("同一姿态缺少默认光或扰动光配对")

    def split(validation):
        items = [
            (x, g, f, key[3])
            for key, (x, g, f) in sorted(samples.items())
            if (key[1] == HOLDOUT) == validation
        ]
        if not items:
            raise ValueError("训练与验证均须有独立初态，验证固定使用 #19")
        x, gain, floor, clean = (torch.tensor(a) for a in zip(*items, strict=True))
        if (
            x.shape != (len(items), 54)
            or gain.shape != (len(items), 6)
            or gain.shape != floor.shape
            or not torch.isfinite(gain).all()
            or not ((floor >= 0) & (floor <= 1)).all()
            or not ((x >= 0) & (x <= 1)).all()
        ):
            raise ValueError("损坏的直方图或拟合统计量")
        hist = x.reshape(-1, 6, 9)
        # x 是 [p01,p10,p25,p50,p75,p90,p99,mean,std]，各项已除以 255。
        raw = (hist[:, :, 2:7].double() * 255).round()
        inputs = (2 * raw / 255 - 1).flatten(1).float()
        energy = hist[:, :, 7:].square().sum(-1)
        return Pairs(inputs, gain.float(), energy, floor.float(), clean)

    return split(False), split(True)


def quant(tensor):
    scale = tensor.detach().abs().max().clamp_min(1e-12) / 127
    codes = (tensor.detach() / scale).round().clamp(-127, 127)
    return codes, scale


def gains(raw):
    return F.softshrink(raw, 0.10).clamp(-1.25, 1.60).exp()


class Color(nn.Module):
    def __init__(self):
        super().__init__()
        self.fc1 = nn.Linear(30, 24)
        self.fc2 = nn.Linear(24, 6)

    def forward(self, x, qat=True):
        def weight(w):
            if not qat:
                return w
            codes, scale = quant(w)
            return w + (codes * scale - w).detach()

        def linear(layer, v):
            return F.linear(v, weight(layer.weight), weight(layer.bias))

        return linear(self.fc2, F.relu(linear(self.fc1, x)))

    def export(self):
        layers = {}
        for key, t in self.named_parameters():
            codes, scale = quant(t)
            layers["color." + key] = {
                "dims": list(t.shape),
                "scale": float(scale),
                "codes": codes.flatten().int().tolist(),
                "floats": t.detach().flatten().tolist(),
            }
        return layers


@torch.no_grad()
def evaluate(model, pairs):
    predicted = gains(model(pairs.inputs))
    lit = ~pairs.clean

    def rmse(g):
        # 最小二乘残差正交于输入，因此只需六个通道各自的二阶矩。
        error = pairs.floor.square() + pairs.energy * (g - pairs.target).square()
        return float(error[lit].mean().sqrt())

    same = (predicted[pairs.clean] == 1).all(1)
    return {
        "clean": len(same),
        "identity": int(same.sum()),
        "perturbed": int(lit.sum()),
        "rgb_rmse_before": rmse(1),
        "rgb_rmse_after": rmse(predicted),
        "rgb_rmse_floor": rmse(pairs.target),
    }


def fit(train, valid, steps=3600, seed=29, protect_clean=False):
    if steps < 10:
        raise ValueError("至少需要 10 步")
    torch.manual_seed(seed)
    model = Color()
    opt = torch.optim.Adam(model.parameters(), lr=0.01)
    clean = torch.where(train.clean)[0]
    lit = torch.where(~train.clean)[0]
    log_gain = train.target.clamp(math.exp(-1.25), math.exp(1.60)).log()
    # 逆软阈值监督为零增益附近提供梯度，默认光单独约束在恒等区内。
    target = log_gain + 0.10 * torch.tanh(24 * log_gain)
    # 运动时腕相机的统计量变化大。只加强训练约束，推理始终用同一个软阈值。
    clean_weight, limit = (4, 0.025) if protect_clean else (1, 0.065)
    best, state, best_step = math.inf, None, 0
    for step in range(1, steps + 1):
        qat = step >= steps * 0.62
        opt.param_groups[0]["lr"] = 0.00012 + 0.005 * (
            1 + math.cos(math.pi * step / steps)
        )
        i = clean[torch.randint(len(clean), (80,))]
        j = lit[torch.randint(len(lit), (176,))]
        raw = model(train.inputs[torch.cat((i, j))], qat)
        original, changed = raw.split((len(i), len(j)))
        loss = F.smooth_l1_loss(changed, target[j], beta=0.08)
        loss += (train.energy[j] * (gains(changed) - train.target[j]).square()).mean()
        loss += (0.20 * clean_weight) * original.abs().mean()
        loss += (12 * clean_weight) * F.relu(
            original.abs().amax(1) - limit
        ).square().mean()
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        if qat and (step % 100 == 0 or step == steps):
            metrics = evaluate(model, valid)
            score = metrics["rgb_rmse_after"] + 0.07 * math.sqrt(
                1 - metrics["identity"] / metrics["clean"]
            )
            if score < best:
                best, best_step = score, step
                state = {k: v.detach().clone() for k, v in model.state_dict().items()}
    if state is None:
        raise ValueError("未得到有限的验证误差")
    model.load_state_dict(state)
    return {
        "layers": model.export(),
        "parameters": sum(t.numel() for t in model.parameters()),
        "seed": seed,
        "steps": steps,
        **({"protect_clean": True} if protect_clean else {}),
        "selected_step": best_step,
        "ranks": RANKS,
        "validation_initial": HOLDOUT,
        "train": evaluate(model, train),
        "validation": evaluate(model, valid),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--steps", type=int, default=3600)
    parser.add_argument("--seed", type=int, default=29)
    parser.add_argument(
        "--protect-clean", action="store_true", help="加强默认光下的恒等约束"
    )
    args = parser.parse_args()
    if args.out.exists():
        parser.error("输出文件已存在，请指定新文件")
    torch.set_num_threads(1)
    result = fit(
        *read_pairs(args.files),
        steps=args.steps,
        seed=args.seed,
        protect_clean=args.protect_clean,
    )
    data = json.dumps(result, ensure_ascii=False, allow_nan=False)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as stream:
        stream.write(data + "\n")
    print(json.dumps({k: v for k, v in result.items() if k != "layers"}))


if __name__ == "__main__":
    main()
