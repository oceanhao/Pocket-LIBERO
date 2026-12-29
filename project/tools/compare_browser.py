"""配对核验浏览器闭环结果。每个模型在初态 0 有 40 个任务，每个任务各跑三种条件。

从 web 目录执行 python tools/compare_browser.py reference.jsonl candidate.jsonl --out comparison.json
"""
import argparse
import json
import math
import re
from pathlib import Path

PUBLIC = Path(__file__).resolve().parents[1] / "public"
CONDITIONS = ("clean", "light", "drop")
SHA = re.compile("[0-9a-f]{64}")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def finite(x):
    return type(x) in (float, int) and math.isfinite(x)


def condition(row):
    events = row.get("events")
    if "light" not in row and "drop" not in row:
        require(events == [], "干净条件包含意外事件或缺少事件记录")
        return "clean"
    require(isinstance(events, list) and len(events) == 1 and isinstance(events[0], dict),
            "每次干预必须有且仅有一个事件")
    event = events[0]
    require(type(event.get("step")) is int and event["step"] == 0, "干预必须发生在第 0 步")
    if "light" in row:
        bounds = {"power": (.35, 1.8), "warmth": (-1, 1), "angle": (-180, 180)}
        light = row["light"]
        require("drop" not in row and isinstance(light, dict) and light.keys() == bounds.keys()
                and all(finite(light[k]) and lo <= light[k] <= hi for k, (lo, hi) in bounds.items())
                and light != {"power": 1, "warmth": 0, "angle": 0}, "无效或混合光照干预")
        require(event == {"op": "light", "step": 0, **light} and all(finite(event[k]) for k in light),
                "光照事件与请求不一致")
        return "light"
    require(type(row["drop"]) is int and row["drop"] in range(3)
            and event.keys() == {"op", "slot", "step", "x", "y", "z"}
            and event["op"] == "drop" and type(event["slot"]) is int and event["slot"] == row["drop"]
            and all(finite(event[k]) and abs(event[k]) <= 3 for k in "xyz"), "投放事件与请求不一致")
    return "drop"


def read_report(path, tasks, reference_sha=None):
    runs = {}
    policy = reference_sha
    runtime = None
    with path.open(encoding="utf-8") as stream:
        for n, line in enumerate(stream, 1):
            try:
                row = json.loads(line)
                require(isinstance(row, dict) and "error" not in row and type(row.get("success")) is bool,
                        "技术失败或缺少布尔成功标志")
                key = row.get("task")
                require(isinstance(key, str) and key in tasks, "未知任务")
                expected = tasks[key]
                require(row.get("instruction") == expected["instruction"], "任务指令不匹配")
                require(all(type(row.get(k)) is int and row[k] == 0 for k in ("seed", "initial")),
                        "种子和官方初态必须同时为 0")
                steps, limit = row.get("steps"), row.get("limit")
                require(type(limit) is int and limit == expected["limit"] and type(steps) is int
                        and 1 <= steps <= limit and (row["success"] or steps == limit),
                        "控制步数、上限或超时标志不一致")
                for field in ("policy_sha256", "action_sha256"):
                    require(isinstance(row.get(field), str) and SHA.fullmatch(row[field]), f"无效 {field}")
                policy = policy or row["policy_sha256"]
                require(row["policy_sha256"] == policy, "模型 SHA-256 不匹配")
                first = row.get("first_action")
                require(isinstance(first, list) and len(first) == 7 and all(map(finite, first)), "无效首步动作")
                env = (row.get("browser"), row.get("renderer"), row.get("mujoco"))
                require(all(isinstance(s, str) for s in env)
                        and re.fullmatch(r"Chromium [0-9]+(?:\.[0-9]+)+", env[0])
                        and "swiftshader" in env[1].lower(), "浏览器或渲染器无效")
                runtime = runtime or env
                require(runtime == env, "报告混用了运行环境")
                mode = condition(row)
                require((key, mode) not in runs, f"{key} {mode} 重复")
                if reference_sha and mode == "clean":
                    require(all(row[k] == expected[k] for k in ("success", "steps", "action_sha256", "first_action")),
                            f"{key} 的干净基线与公开参考不一致")
                # Only allowlisted results enter the public JSON. In particular, never copy job paths.
                runs[key, mode] = (row["events"], {k: row[k] for k in ("success", "steps", "action_sha256")})
            except (ValueError, OverflowError) as exc:
                raise ValueError(f"{path.name} 第 {n} 行，{exc}") from exc
    missing = [(k, mode) for k in tasks for mode in CONDITIONS if (k, mode) not in runs]
    if missing:
        raise ValueError(f"{path.name} 缺少 {len(missing)} 局，首项为 {' '.join(missing[0])}")
    return policy, runtime, runs


def compare(reference, candidate):
    validation = json.loads((PUBLIC / "validation.json").read_bytes())
    tasks = {t["task"]: t for t in validation["tasks"]}
    require(len(tasks) == len(validation["tasks"]) == 40 and validation["initial"] == 0,
            "公开参考任务清单不完整")
    official = json.loads((PUBLIC / "sim/tasks.json").read_bytes())
    require({(t["key"], t["instruction"], t["limit"]) for t in official} ==
            {(k, t["instruction"], t["limit"]) for k, t in tasks.items()}, "任务清单与仿真资源不匹配")
    ref, env, baseline = read_report(reference, tasks, validation["policy_sha256"])
    web, alt_env, updated = read_report(candidate, tasks)
    require(env == alt_env and env[2] == validation["mujoco"], "两组评测的运行环境不一致")
    paired = {c: {"web_wins": 0, "web_losses": 0, "both_success": 0, "both_failure": 0} for c in CONDITIONS}
    records = []
    for key, task in tasks.items():
        item = {"task": key, "instruction": task["instruction"], "limit": task["limit"]}
        for mode in CONDITIONS:
            events, old = baseline[key, mode]
            other, new = updated[key, mode]
            require(events == other, f"{key} {mode} 两组干预不同")
            if old["success"] == new["success"]:
                outcome = "both_success" if new["success"] else "both_failure"
            else:
                outcome = "web_wins" if new["success"] else "web_losses"
            paired[mode][outcome] += 1
            item[mode] = {"events": events, "reference": old, "web": new}
        records.append(item)

    def counts(sha, runs):
        return {"sha256": sha, **{c: sum(runs[k, c][1]["success"] for k in tasks) for c in CONDITIONS}}

    return {
        "version": 1, "seed": 0, "trials": len(tasks),
        "scope": "每种条件各 40 个任务，每任务只测官方初态 0。两组使用相同的第 0 步干预。"
                 "成功按环境目标判定，未成功必须跑满步数上限。此处不代表 2,000 局评测。",
        "browser": env[0], "renderer": "SwiftShader", "mujoco": env[2],
        "reference": counts(ref, baseline), "web": counts(web, updated),
        "paired": paired, "tasks": records,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="只创建新文件")
    args = parser.parse_args()
    try:
        data = compare(args.reference, args.candidate)
        payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with args.out.open("x", encoding="utf-8") as output:
            output.write(payload + "\n")
        print(json.dumps({k: data[k] for k in ("reference", "web", "paired")}))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
