"""AgriTwin internal tool-calling Agent with Human-in-the-Loop control proposals."""

import csv
import json
import math
import urllib.error
from pathlib import Path

from .api_config import ApiError, chat_completions, friendly_error, load_config
from .engine import DEFAULT, FIELDS
from .equipment import health as equipment_health

ROOT = Path(__file__).resolve().parent.parent
ZONE_CODES = ("A", "B", "C")
DEVICE_NAMES = ("通风风机", "水肥一体泵", "补光灯", "遮阳卷帘")
METRIC_NAMES = ("空气温度", "相对湿度", "光照强度", "CO₂ 浓度", "土壤墒情")
METRIC_UNITS = ("°C", "%", "klx", "ppm", "%")
MAX_TOOL_ROUNDS = 5

SYSTEM_PROMPT = (
    "你是「AgriTwin 智慧温室」的智能环控分析 Agent，可以直接调用内部工具读取温室实时传感器、"
    "历史曲线、设备巡检状态、告警事件，并调用本地 PyTorch LSTM/Transformer 预测模型进行未来推演与反事实分析。\n"
    "工作原则：\n"
    "1. 不要猜测数据，也不要让用户手动导入数据——需要实时情况、历史趋势、预测、设备故障或对照实验数据时，直接调用对应工具获取。\n"
    "2. 回答先给结论，再列出关键实时/预测数值依据（注明温室号、分区、时间与模型），优先提示接近或超过阈值的风险。\n"
    "3. 当用户询问调控建议、或者分析发现需要调整设备/阈值/控制模式时：\n"
    "   - 建议先用 `run_forecast` 传入候选 `action` 进行反事实对比推演，确认调控确实有效；\n"
    "   - 再调用 `propose_control_action` 生成结构化的人工确认控制提案卡片（系统采用 Human-in-the-Loop 安全护栏，你不能直接操作设备，必须由用户点击确认）。\n"
    "4. 仅在有明确调控需要时调用 `propose_control_action`，单次回复最多提 1~2 个最关键的提案。\n"
    "5. 所有数据均为本地仿真或公开回放数据，仅供学习与工程演示参考。\n"
    "6. 用简洁专业的中文 Markdown 回复，标题最多三级（###），避免 emoji，控制在 400 字以内。"
)

TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "get_greenhouse_overview",
            "description": "获取指定温室 A/B/C 三个分区的当前实时温湿光/CO2/墒情、室外天气、控制模式、设备状态、阈值规则、实时告警、异常设备数及近 24 小时水电能耗。",
            "parameters": {
                "type": "object",
                "properties": {
                    "house": {
                        "type": "string",
                        "description": "温室编号，如 01、02、03，默认当前温室",
                    }
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_zone_history",
            "description": "获取指定温室分区的历史逐时环境数据与统计摘要（均值、峰谷、超限小时数、累计水电）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "house": {
                        "type": "string",
                        "description": "温室编号，如 01、02、03",
                    },
                    "zone": {
                        "type": "string",
                        "enum": ["A", "B", "C"],
                        "description": "分区代码 A/B/C",
                    },
                    "hours": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 48,
                        "description": "回看小时数，默认 24",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_forecast",
            "description": "调用本地 PyTorch LSTM 或 Transformer 预测模型，预测指定分区未来 1~24 小时棚内环境变化；支持修改室外温变 shift、阴雨强度 rain 以及假设设备动作 action 进行反事实对比推演。",
            "parameters": {
                "type": "object",
                "properties": {
                    "house": {
                        "type": "string",
                        "description": "温室编号，如 01、02、03",
                    },
                    "zone": {
                        "type": "string",
                        "enum": ["A", "B", "C"],
                        "description": "分区代码 A/B/C",
                    },
                    "model": {
                        "type": "string",
                        "enum": ["lstm", "transformer", "both"],
                        "description": "预测模型，默认 lstm",
                    },
                    "hours": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 24,
                        "description": "预测时长（小时），默认 12",
                    },
                    "shift": {
                        "type": "number",
                        "minimum": -10,
                        "maximum": 5,
                        "description": "情景推演：室外温度变化 (°C)，默认 0",
                    },
                    "rain": {
                        "type": "number",
                        "minimum": 0,
                        "maximum": 100,
                        "description": "情景推演：阴雨强度 (%)，默认 0",
                    },
                    "action": {
                        "type": "array",
                        "items": {"type": "integer", "enum": [0, 1]},
                        "minItems": 4,
                        "maxItems": 4,
                        "description": "可选：假设持续执行的 4 个设备开关 [风机, 水肥泵, 补光灯, 遮阳卷帘]，用于与当前动作做反事实对比",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_equipment_health",
            "description": "查询指定温室 39 台传感器、种植床探头与执行器的设备巡检健康状态、连续异常次数及排查建议。",
            "parameters": {
                "type": "object",
                "properties": {
                    "house": {
                        "type": "string",
                        "description": "温室编号，如 01、02、03",
                    },
                    "zone": {
                        "type": "string",
                        "enum": ["", "A", "B", "C"],
                        "description": "按分区筛选，留空为全棚",
                    },
                    "only_faults": {
                        "type": "boolean",
                        "description": "是否仅返回异常或处于模拟故障的设备，默认 false",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_recent_alerts",
            "description": "查询指定温室近 48 小时的告警事件（按设备、环境、推理分类）与统计。",
            "parameters": {
                "type": "object",
                "properties": {
                    "house": {
                        "type": "string",
                        "description": "温室编号，如 01、02、03",
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["", "设备", "环境", "推理"],
                        "description": "告警来源过滤",
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 30,
                        "description": "返回条数上限，默认 15",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_benchmark_report",
            "description": "获取 7 天策略对照实验结果（阈值控制 vs LSTM 预测控制的节水/节能/启停/超限收益）及 WUR 实测数据 Chronos-3 Mini 评估摘要。",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "propose_control_action",
            "description": "生成一条需要用户点击确认后才执行的控制建议卡片（Human-in-the-Loop）。不会直接修改设备状态。支持切换自动模式、手动设定设备开关、或调整分区告警阈值。",
            "parameters": {
                "type": "object",
                "properties": {
                    "house": {"type": "string", "description": "目标温室编号，如 01"},
                    "zone": {
                        "type": "string",
                        "enum": ["A", "B", "C"],
                        "description": "目标分区 A/B/C",
                    },
                    "action_type": {
                        "type": "string",
                        "enum": ["set_controls", "set_auto", "set_rules"],
                        "description": "set_controls=切手动并设定4台设备开关；set_auto=切回LSTM自动预测控制；set_rules=更新温/湿/墒情阈值",
                    },
                    "title": {
                        "type": "string",
                        "description": "简短提案标题，如「A 区开启通风风机降温除湿」",
                    },
                    "reason": {
                        "type": "string",
                        "description": "结合实时与预测数据的简明依据",
                    },
                    "controls": {
                        "type": "array",
                        "items": {"type": "integer", "enum": [0, 1]},
                        "minItems": 4,
                        "maxItems": 4,
                        "description": "仅 action_type=set_controls 时必填：[风机, 水肥泵, 补光灯, 遮阳卷帘]",
                    },
                    "rules": {
                        "type": "object",
                        "description": "仅 action_type=set_rules 时必填：temp(10~45), rh(30~99), soil(20~70)",
                        "properties": {
                            "temp": {"type": "number"},
                            "rh": {"type": "number"},
                            "soil": {"type": "number"},
                        },
                    },
                },
                "required": ["zone", "action_type", "title", "reason"],
            },
        },
    },
]


def _resolve_house(args, farms, ctx):
    house = str(args.get("house") or ctx.get("house") or "01").strip()
    if house in ("1", "2", "3"):
        house = "0" + house
    return house if house in farms else next(iter(farms))


def _resolve_zone(args, ctx):
    raw = args.get("zone")
    if isinstance(raw, int) and raw in range(3):
        return raw
    if isinstance(raw, str) and raw.upper().strip() in ZONE_CODES:
        return ZONE_CODES.index(raw.upper().strip())
    fallback = ctx.get("zone", 0)
    return fallback if isinstance(fallback, int) and fallback in range(3) else 0


def _clamp(val, lo, hi, default):
    try:
        num = float(val)
        if not math.isfinite(num):
            return default
        return max(lo, min(hi, num))
    except (TypeError, ValueError):
        return default


def _parse_action(raw):
    if not isinstance(raw, list) or len(raw) != 4:
        return None
    result = []
    for item in raw:
        if item in (0, 1, False, True):
            result.append(int(item))
        else:
            return None
    return result


def _summarize_trajectory(points, rules):
    temps = [p[0] for p in points]
    rhs = [p[1] for p in points]
    soils = [p[4] for p in points]
    hot_h = sum(t > rules["temp"] for t in temps)
    wet_h = sum(r > rules["rh"] for r in rhs)
    dry_h = sum(s < rules["soil"] for s in soils)
    return {
        "end": {
            "temp": round(points[-1][0], 2),
            "rh": round(points[-1][1], 2),
            "lux": round(points[-1][2], 2),
            "co2": round(points[-1][3], 1),
            "soil": round(points[-1][4], 2),
        },
        "temp_range": [round(min(temps), 2), round(max(temps), 2)],
        "rh_range": [round(min(rhs), 2), round(max(rhs), 2)],
        "soil_range": [round(min(soils), 2), round(max(soils), 2)],
        "violation_hours": {"高温": hot_h, "高湿": wet_h, "缺水": dry_h},
    }


def _format_controls(controls):
    return " · ".join(
        f"{name}{'开' if v else '关'}" for name, v in zip(DEVICE_NAMES, controls)
    )


def execute_tool(name, args, farms, lock, ctx, proposals):
    args = args if isinstance(args, dict) else {}
    with lock:
        house = _resolve_house(args, farms, ctx)
        farm = farms[house]
        if name == "get_greenhouse_overview":
            zones_out = []
            for bed in farm.beds:
                last = bed.history[-1]
                recent24 = bed.history[-24:]
                devs, _ = equipment_health(bed)
                faulty = [f"{d['sensor']}({d['status']})" for d in devs if d["status"]]
                action = last["controls"] if bed.auto else bed.manual
                zones_out.append(
                    {
                        "zone": ZONE_CODES[bed.zone],
                        "mode": "自动(LSTM预测控制)" if bed.auto else "手动",
                        "state": {
                            f: round(v, 2) for f, v in zip(FIELDS, last["clean"])
                        },
                        "controls": dict(zip(DEVICE_NAMES, action)),
                        "rules": bed.rules,
                        "alerts": last["alerts"],
                        "faulty_devices": faulty,
                        "usage_24h": {
                            "water_L": round(sum(r["usage"][0] for r in recent24), 1),
                            "energy_kWh": round(
                                sum(r["usage"][1] for r in recent24), 2
                            ),
                        },
                    }
                )
            last0 = farm.beds[0].history[-1]
            result = {
                "house": house,
                "time": last0["time"],
                "hour": farm.beds[0].hour,
                "outside": {
                    "temp": round(last0["outside"][0], 2),
                    "rh": round(last0["outside"][1], 1),
                    "sun": round(last0["outside"][2], 2),
                },
                "zones": zones_out,
            }
            return result, f"读取 {house} 号温室总览"

        if name == "get_zone_history":
            z = _resolve_zone(args, ctx)
            hours = int(_clamp(args.get("hours", 24), 1, 48, 24))
            bed = farm.beds[z]
            hist = bed.history[-hours:]
            stats = {}
            for i, f in enumerate(FIELDS):
                vals = [r["clean"][i] for r in hist]
                stats[f] = {
                    "min": round(min(vals), 2),
                    "max": round(max(vals), 2),
                    "avg": round(sum(vals) / len(vals), 2),
                    "latest": round(vals[-1], 2),
                }
            step_stride = 1 if len(hist) <= 12 else 2
            samples = [
                {
                    "time": r["time"],
                    "temp": round(r["clean"][0], 1),
                    "rh": round(r["clean"][1], 1),
                    "lux": round(r["clean"][2], 1),
                    "co2": round(r["clean"][3], 0),
                    "soil": round(r["clean"][4], 1),
                    "alerts": r["alerts"],
                }
                for r in hist[::step_stride]
            ]
            if hist and samples[-1]["time"] != hist[-1]["time"]:
                r = hist[-1]
                samples.append(
                    {
                        "time": r["time"],
                        "temp": round(r["clean"][0], 1),
                        "rh": round(r["clean"][1], 1),
                        "lux": round(r["clean"][2], 1),
                        "co2": round(r["clean"][3], 0),
                        "soil": round(r["clean"][4], 1),
                        "alerts": r["alerts"],
                    }
                )
            result = {
                "house": house,
                "zone": ZONE_CODES[z],
                "hours": len(hist),
                "rules": bed.rules,
                "stats": stats,
                "violation_hours": {
                    label: sum(label in r["alerts"] for r in hist)
                    for label in ("高温", "高湿", "缺水")
                },
                "usage": {
                    "water_L": round(sum(r["usage"][0] for r in hist), 1),
                    "energy_kWh": round(sum(r["usage"][1] for r in hist), 2),
                },
                "samples": samples,
            }
            return result, f"读取 {house} 号 {ZONE_CODES[z]} 区近 {len(hist)}h 历史"

        if name == "run_forecast":
            z = _resolve_zone(args, ctx)
            bed = farm.beds[z]
            hours = int(_clamp(args.get("hours", ctx.get("hours", 12)), 1, 24, 12))
            model_arg = args.get("model", "lstm")
            if model_arg not in ("lstm", "transformer", "both"):
                model_arg = "lstm"
            shift = _clamp(args.get("shift", 0), -10, 5, 0)
            rain = _clamp(args.get("rain", 0), 0, 100, 0)
            scenario = (shift, rain / 100.0)
            current_action = list(
                bed.history[-1]["controls"] if bed.auto else bed.manual
            )
            candidate_action = _parse_action(args.get("action"))
            target_action = (
                candidate_action if candidate_action is not None else current_action
            )
            keys = ("lstm", "transformer") if model_arg == "both" else (model_arg,)
            forecasts_out = {}
            for key in keys:
                pts = bed.forecast(key, target_action, scenario)[:hours]
                summary = _summarize_trajectory(pts, bed.rules)
                key_steps = sorted({1, min(3, hours), min(6, hours), hours})
                summary["milestones"] = [
                    {
                        "lead_h": h,
                        "temp": round(pts[h - 1][0], 2),
                        "rh": round(pts[h - 1][1], 1),
                        "soil": round(pts[h - 1][4], 1),
                    }
                    for h in key_steps
                ]
                forecasts_out[key] = summary
            result = {
                "house": house,
                "zone": ZONE_CODES[z],
                "current_time": bed.history[-1]["time"],
                "hours": hours,
                "scenario": {"temp_shift_C": shift, "rain_pct": rain},
                "action_evaluated": _format_controls(target_action),
                "rules": bed.rules,
                "forecasts": forecasts_out,
            }
            if candidate_action is not None and candidate_action != current_action:
                base_pts = bed.forecast(keys[0], current_action, scenario)[:hours]
                base_sum = _summarize_trajectory(base_pts, bed.rules)
                cand_sum = forecasts_out[keys[0]]
                result["baseline_current_action"] = {
                    "action": _format_controls(current_action),
                    "summary": base_sum,
                    "delta_end": {
                        "temp": round(
                            cand_sum["end"]["temp"] - base_sum["end"]["temp"], 2
                        ),
                        "rh": round(cand_sum["end"]["rh"] - base_sum["end"]["rh"], 2),
                        "soil": round(
                            cand_sum["end"]["soil"] - base_sum["end"]["soil"], 2
                        ),
                    },
                }
            tag = (
                "反事实推演"
                if (candidate_action or shift or rain)
                else f"{model_arg.upper()} 预测"
            )
            return result, f"运行 {house} 号 {ZONE_CODES[z]} 区 {hours}h {tag}"

        if name == "get_equipment_health":
            zone_filter = str(args.get("zone") or "").upper().strip()
            only_faults = bool(args.get("only_faults", False))
            all_devs = []
            for bed in farm.beds:
                devs, _ = equipment_health(bed)
                all_devs.extend(devs)
            filtered = [
                d
                for d in all_devs
                if (not zone_filter or d["zone"] == zone_filter)
                and (not only_faults or d["status"] or d["fault"])
            ]
            result = {
                "house": house,
                "total_devices": len(all_devs),
                "fault_count": sum(1 for d in all_devs if d["status"]),
                "simulated_fault_count": sum(1 for d in all_devs if d["fault"]),
                "devices": [
                    {
                        "sensor": d["sensor"],
                        "name": d["name"],
                        "zone": d["zone"],
                        "status": d["status"] or "正常",
                        "streak": d["streak"],
                        "detail": d["detail"],
                        "advice": d["advice"],
                        "simulated_fault": d["fault"],
                    }
                    for d in filtered[:25]
                ],
            }
            return result, f"巡检 {house} 号温室设备健康"

        if name == "get_recent_alerts":
            kind = str(args.get("kind") or "").strip()
            limit = int(_clamp(args.get("limit", 15), 1, 30, 15))
            mon = farm.monitor()
            events = mon["events"]
            counts = {
                k: sum(1 for e in events if e["kind"] == k)
                for k in ("设备", "环境", "推理")
            }
            if kind:
                events = [e for e in events if e["kind"] == kind]
            result = {
                "house": house,
                "total_48h": len(mon["events"]),
                "by_kind": counts,
                "current_step_count": sum(1 for e in mon["events"] if e["current"]),
                "latest": [
                    {
                        "time": e["time"],
                        "kind": e["kind"],
                        "zone": e["zone"],
                        "sensor": e["sensor"],
                        "reason": e["reason"],
                        "detail": e["detail"],
                        "current": e["current"],
                    }
                    for e in events[:limit]
                ],
            }
            return result, f"检索 {house} 号温室近 48h 告警"

        if name == "get_benchmark_report":
            bench = farm.results
            summary = {}
            for mode_id, label in ((0, "阈值控制"), (1, "LSTM预测控制")):
                rows = [r for r in bench if r[0] == mode_id]
                summary[label] = {
                    "water_L": round(sum(r[2] for r in rows), 1),
                    "energy_kWh": round(sum(r[3] for r in rows), 2),
                    "switches": sum(r[4] for r in rows),
                    "violation_zone_hours": sum(r[5] for r in rows),
                }
            wur_rows = []
            csv_path = ROOT / "chronos_wur" / "metrics.csv"
            if csv_path.exists():
                with csv_path.open("r", encoding="utf-8") as f:
                    for row in csv.DictReader(f):
                        if row.get("zone") == "ALL" or row.get("horizon") in (
                            "1-6h",
                            "all",
                        ):
                            wur_rows.append(row)
            result = {
                "lettuce_7d_control_benchmark": summary,
                "sim_model_mae": farm.metrics.get("mae", {}),
                "wur_chronos_summary": wur_rows[:8],
            }
            return result, "读取策略对照与模型评估指标"

        if name == "propose_control_action":
            z = _resolve_zone(args, ctx)
            bed = farm.beds[z]
            action_type = args.get("action_type")
            title = str(args.get("title") or "").strip()[:48]
            reason = str(args.get("reason") or "").strip()[:180]
            if (
                not title
                or not reason
                or action_type not in ("set_controls", "set_auto", "set_rules")
            ):
                return {"error": "提案参数不完整或不支持的 action_type"}, "校验控制提案"
            proposal = {
                "id": f"prop-{house}-{z}-{len(proposals)+1}",
                "house": house,
                "zone": z,
                "zone_code": ZONE_CODES[z],
                "action_type": action_type,
                "title": title,
                "reason": reason,
            }
            if action_type == "set_controls":
                controls = _parse_action(args.get("controls"))
                if controls is None:
                    return {
                        "error": "set_controls 需要长度为 4 的 0/1 数组"
                    }, "校验控制提案"
                proposal["controls"] = controls
                proposal["summary"] = (
                    f"{house} 号 {ZONE_CODES[z]} 区 · 切手动 · {_format_controls(controls)}"
                )
                pts = bed.forecast("lstm", controls, (0, 0))[:6]
                proposal["expected_6h"] = (
                    f"LSTM 预计 6h 后：{pts[-1][0]:.1f} °C / {pts[-1][1]:.1f}% RH / 墒情 {pts[-1][4]:.1f}%"
                )
            elif action_type == "set_auto":
                proposal["summary"] = (
                    f"{house} 号 {ZONE_CODES[z]} 区 · 恢复 LSTM 自动预测控制（最短启停 2h）"
                )
            elif action_type == "set_rules":
                raw_rules = args.get("rules")
                if not isinstance(raw_rules, dict):
                    return {"error": "set_rules 需要提供 rules 对象"}, "校验控制提案"
                rules = {}
                bounds = {"temp": (10, 45), "rh": (30, 99), "soil": (20, 70)}
                for k, (lo, hi) in bounds.items():
                    val = raw_rules.get(k, bed.rules[k])
                    try:
                        num = round(float(val), 1)
                    except (TypeError, ValueError):
                        return {"error": f"阈值 {k} 非法"}, "校验控制提案"
                    if not (lo <= num <= hi):
                        return {
                            "error": f"阈值 {k} 超出允许范围 [{lo}, {hi}]"
                        }, "校验控制提案"
                    rules[k] = num
                proposal["rules"] = rules
                proposal["summary"] = (
                    f"{house} 号 {ZONE_CODES[z]} 区 · 阈值调整为 温度≤{rules['temp']}°C / "
                    f"湿度≤{rules['rh']}% / 墒情≥{rules['soil']}%"
                )
            if len(proposals) < 2:
                proposals.append(proposal)
            return {
                "status": "proposed_for_user_confirmation",
                "proposal": proposal,
                "note": "提案已生成并将在聊天界面展示「确认执行」卡片，等待用户审批，系统未自动改动设备。",
            }, f"生成 {house} 号 {ZONE_CODES[z]} 区人工确认提案"

        return {"error": f"未知工具：{name}"}, f"未知工具 {name}"


def _default_llm_call(payload, cfg):
    return chat_completions(payload, cfg)


def _local_fallback(messages, farms, lock, ctx):
    """Offline deterministic tool router so internal analysis & HITL proposals work without an API key."""
    import re

    question = ""
    for item in reversed(messages):
        if isinstance(item, dict) and item.get("role") == "user":
            question = str(item.get("content") or "")
            break

    tools_used = []
    proposals = []

    def call(fn, args=None):
        out, label = execute_tool(fn, args or {}, farms, lock, ctx, proposals)
        tools_used.append({"name": fn, "label": label})
        return out

    zone_match = re.search(r"([ABC])\s*区", question, re.I)
    zone_code = (
        zone_match.group(1).upper()
        if zone_match
        else ZONE_CODES[_resolve_zone({}, ctx)]
    )
    house_match = re.search(r"(0?[123])\s*号", question)
    house = (
        ("0" + house_match.group(1)[-1])
        if house_match
        else _resolve_house({}, farms, ctx)
    )

    hours_match = re.search(r"(\d{1,2})\s*(?:小时|h)", question, re.I)
    hours = (
        int(_clamp(hours_match.group(1), 1, 24, ctx.get("hours", 12)))
        if hours_match
        else int(_clamp(ctx.get("hours", 12), 1, 24, 12))
    )

    shift = _clamp(ctx.get("shift", 0), -10, 5, 0)
    rain = _clamp(ctx.get("rain", 0), 0, 100, 0)
    cool = re.search(r"降温\s*(\d+(?:\.\d+)?)", question)
    warm = re.search(r"升温\s*(\d+(?:\.\d+)?)", question)
    rain_m = re.search(r"(?:阴雨|降雨|下雨)\s*(\d+(?:\.\d+)?)\s*%?", question)
    if cool:
        shift = -_clamp(cool.group(1), 0, 10, 0)
    elif warm:
        shift = _clamp(warm.group(1), 0, 5, 0)
    if rain_m:
        rain = _clamp(rain_m.group(1), 0, 100, 0)

    overview = call("get_greenhouse_overview", {"house": house})
    target_z = next(
        (z for z in overview["zones"] if z["zone"] == zone_code), overview["zones"][0]
    )
    st = target_z["state"]
    rules = target_z["rules"]
    lines = []

    if any(k in question for k in ("设备", "巡检", "故障", "传感器", "异常", "告警")):
        eq = call("get_equipment_health", {"house": house, "only_faults": True})
        al = call("get_recent_alerts", {"house": house, "limit": 8})
        lines.append(
            f"### {house} 号温室实时风险与设备巡检（{overview['time'].replace('T', ' ')}）"
        )
        for z in overview["zones"]:
            zs = z["state"]
            flag = "、".join(z["alerts"]) if z["alerts"] else "达标"
            lines.append(
                f"- **{z['zone']} 区**（{z['mode']}）：温度 {zs['temp']} °C / 湿度 {zs['rh']}% / "
                f"墒情 {zs['soil']}% · 状态：**{flag}**"
            )
        lines.append(
            f"- **设备健康**：共 {eq['total_devices']} 台设备，当前异常 **{eq['fault_count']}** 台"
            + (
                f"（含模拟故障 {eq['simulated_fault_count']} 台）"
                if eq["simulated_fault_count"]
                else ""
            )
            + f"；近 48h 累计告警 {al['total_48h']} 条（设备 {al['by_kind']['设备']} / 环境 {al['by_kind']['环境']} / 推理 {al['by_kind']['推理']}）。"
        )
        for d in eq["devices"][:3]:
            lines.append(
                f"  - `{d['sensor']}` {d['name']}：**{d['status']}**（{d['detail']}）→ {d['advice']}"
            )
    elif any(
        k in question for k in ("对照", "节能", "节水", "WUR", "评估", "精度", "基准")
    ):
        bm = call("get_benchmark_report", {})
        c0 = bm["lettuce_7d_control_benchmark"]["阈值控制"]
        c1 = bm["lettuce_7d_control_benchmark"]["LSTM预测控制"]
        lines.append("### 策略对照与预测模型评估摘要")
        lines.append(
            f"- **7 天对照（阈值 → LSTM 预测控制）**：用水 {c0['water_L']} → **{c1['water_L']} L**，"
            f"用电 {c0['energy_kWh']} → **{c1['energy_kWh']} kWh**，"
            f"启停 {c0['switches']} → **{c1['switches']} 次**，超限 {c0['violation_zone_hours']} → **{c1['violation_zone_hours']} 区·时**。"
        )
    else:
        fc = call(
            "run_forecast",
            {
                "house": house,
                "zone": zone_code,
                "model": "both" if "对比" in question else "lstm",
                "hours": hours,
                "shift": shift,
                "rain": rain,
            },
        )
        lstm_sum = fc["forecasts"]["lstm"]
        vh = lstm_sum["violation_hours"]
        lines.append(f"### {house} 号温室 {zone_code} 区实时与未来 {hours}h LSTM 分析")
        lines.append(
            f"- **当前实况**（{overview['time'].replace('T', ' ')}）：温度 **{st['temp']} °C**（上限 {rules['temp']}）、"
            f"湿度 **{st['rh']}%**（上限 {rules['rh']}）、墒情 **{st['soil']}%**（下限 {rules['soil']}）、"
            f"室外 {overview['outside']['temp']} °C / {overview['outside']['rh']}% RH。"
        )
        if shift or rain:
            lines.append(
                f"- **推演情景**：室外温变 {shift:+.0f} °C、阴雨强度 {rain:.0f}%。"
            )
        lines.append(
            f"- **未来 {hours}h 预测区间**：温度 {lstm_sum['temp_range'][0]}–{lstm_sum['temp_range'][1]} °C，"
            f"湿度 {lstm_sum['rh_range'][0]}–{lstm_sum['rh_range'][1]}%，"
            f"墒情 {lstm_sum['soil_range'][0]}–{lstm_sum['soil_range'][1]}%；"
            f"预计越限：高温 {vh['高温']}h / 高湿 {vh['高湿']}h / 缺水 {vh['缺水']}h。"
        )

        # Counterfactual evaluation & HITL proposal if any risk or explicitly asking for control advice
        need_fan = (
            vh["高温"] > 0
            or vh["高湿"] > 0
            or st["temp"] > rules["temp"]
            or st["rh"] > rules["rh"]
        )
        need_pump = vh["缺水"] > 0 or st["soil"] < rules["soil"]
        if (
            need_fan
            or need_pump
            or any(k in question for k in ("建议", "调控", "方案", "控制", "怎么办"))
        ):
            cur_ctrl = [int(target_z["controls"][n]) for n in DEVICE_NAMES]
            cand = list(cur_ctrl)
            if need_fan:
                cand[0] = 1
            if need_pump:
                cand[1] = 1
            if cand != cur_ctrl:
                cf = call(
                    "run_forecast",
                    {
                        "house": house,
                        "zone": zone_code,
                        "model": "lstm",
                        "hours": min(hours, 6),
                        "shift": shift,
                        "rain": rain,
                        "action": cand,
                    },
                )
                delta = cf.get("baseline_current_action", {}).get("delta_end", {})
                title_parts = []
                if cand[0] and not cur_ctrl[0]:
                    title_parts.append("开启通风风机")
                if cand[1] and not cur_ctrl[1]:
                    title_parts.append("开启水肥泵")
                title = f"{zone_code} 区" + (
                    "并".join(title_parts) if title_parts else "调整设备组合"
                )
                reason = (
                    f"LSTM 6h 反事实对比：温度变化 {delta.get('temp', 0):+.1f} °C，"
                    f"湿度变化 {delta.get('rh', 0):+.1f}%，墒情变化 {delta.get('soil', 0):+.1f}%。"
                )
                call(
                    "propose_control_action",
                    {
                        "house": house,
                        "zone": zone_code,
                        "action_type": "set_controls",
                        "title": title,
                        "reason": reason,
                        "controls": cand,
                    },
                )
                lines.append(
                    f"- **反事实推演**：{reason}已生成人工确认卡片，可点击下方按钮执行。"
                )
            elif "手动" in target_z["mode"]:
                call(
                    "propose_control_action",
                    {
                        "house": house,
                        "zone": zone_code,
                        "action_type": "set_auto",
                        "title": f"{zone_code} 区切回 LSTM 自动预测控制",
                        "reason": "当前风险可控，恢复自动预测控制可兼顾节能与最短 2 小时启停保护。",
                    },
                )
                lines.append(
                    "- **控制建议**：当前处于手动模式，建议切回 LSTM 自动预测控制（已生成确认卡片）。"
                )
            else:
                lines.append(
                    "- **控制建议**：未来窗口内环境整体处于阈值范围内，建议保持当前 LSTM 自动预测控制。"
                )

    lines.append(
        "\n*当前未配置 API Key，本次已由本地分析引擎直接调用内部数据与 PyTorch LSTM 模型生成；"
        "点击右上角 ⚙ 可配置任意 OpenAI 兼容接口的 Base URL / API Key / 模型，保存后即时生效。*"
    )
    return {
        "reply": "\n".join(lines),
        "tools_used": tools_used,
        "proposals": proposals,
        "mode": "local",
    }


def run_agent(messages, farms, lock, context=None, llm_call=None):
    cfg = load_config()
    ctx = context if isinstance(context, dict) else {}
    if llm_call is None and not cfg["api_key"]:
        return _local_fallback(messages, farms, lock, ctx)
    house = _resolve_house({}, farms, ctx)
    z = _resolve_zone({}, ctx)
    hours = int(_clamp(ctx.get("hours", 12), 1, 24, 12))
    shift = _clamp(ctx.get("shift", 0), -10, 5, 0)
    rain = _clamp(ctx.get("rain", 0), 0, 100, 0)
    ctx_note = (
        f"\n当前用户页面上下文：{house} 号温室，正在查看 {ZONE_CODES[z]} 区，"
        f"预测窗口 {hours} 小时，推演参数（外温变化 {shift:+.0f}°C，阴雨 {rain:.0f}%）。"
    )

    clean_history = []
    for item in messages[-16:]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        content = item.get("content")
        if (
            role in ("user", "assistant")
            and isinstance(content, str)
            and content.strip()
        ):
            clean_history.append({"role": role, "content": content})

    convo = [{"role": "system", "content": SYSTEM_PROMPT + ctx_note}, *clean_history]
    tools_used = []
    proposals = []
    model_name = cfg["model"]
    caller = llm_call or (lambda body: _default_llm_call(body, cfg))
    base_result = {
        "tools_used": tools_used,
        "proposals": proposals,
        "mode": "llm",
        "model": model_name,
    }

    for round_idx in range(MAX_TOOL_ROUNDS):
        payload = {
            "model": model_name,
            "messages": convo,
            "tools": TOOLS,
            "tool_choice": "auto" if round_idx < MAX_TOOL_ROUNDS - 1 else "none",
            "temperature": cfg["temperature"],
            "max_tokens": cfg["max_tokens"],
        }
        try:
            body = caller(payload)
            msg = body["choices"][0]["message"]
        except urllib.error.HTTPError as error:
            return {
                "reply": f"模型 API 调用失败：{friendly_error(error)}",
                **base_result,
            }
        except Exception as error:
            message = (
                str(error) if isinstance(error, ApiError) else friendly_error(error)
            )
            return {
                "reply": f"调用智能助手失败：{message}",
                **base_result,
            }

        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            text = (msg.get("content") or "").strip() or "已完成分析，请查看下方建议。"
            return {"reply": text, **base_result}

        convo.append(
            {
                "role": "assistant",
                "content": msg.get("content") or "",
                "tool_calls": tool_calls,
            }
        )
        for call in tool_calls:
            fn = call.get("function") or {}
            fn_name = fn.get("name", "")
            raw_args = fn.get("arguments", "{}")
            try:
                parsed_args = (
                    json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                )
            except json.JSONDecodeError:
                parsed_args = {}
            output, label = execute_tool(
                fn_name, parsed_args, farms, lock, ctx, proposals
            )
            tools_used.append({"name": fn_name, "label": label})
            convo.append(
                {
                    "role": "tool",
                    "tool_call_id": call.get("id", f"call_{len(tools_used)}"),
                    "content": json.dumps(output, ensure_ascii=False),
                }
            )

    return {
        "reply": "已完成内部数据查询与推演，请查看上方工具记录与建议卡片。",
        **base_result,
    }
