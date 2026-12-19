"""Health checks for simulation samples and actuator feedback."""

import math
import random
from .engine import FIELDS

SENSORS = ("空气温度", "空气湿度", "光照", "CO₂", "土壤墒情")
UNITS = ("°C", "%", "klx", "ppm", "%")
ACTUATORS = ("FAN", "PUMP", "LAMP", "SHADE")
NAMES = ("通风风机", "水肥一体泵", "补光灯", "遮阳卷帘")
LIMITS = ((-50, 85), (0, 100), (0, 200), (0, 10000), (0, 100))
CHECKS = {
    "数据缺失": "核对供电、接线和采集链路，检查下一次上报。",
    "连续无返回": "检查供电、通信地址和网关心跳，恢复后复测。",
    "读数异常": "对照备用探头，核实突变是否来自现场环境。",
    "持续偏移": "对照同区参考探头，复核安装位置与校准参数。",
    "疑似卡死": "连续三次读数完全一致，检查采样时间戳与探头响应。",
    "量程异常": "核对单位、量程设置和探头接线。",
    "无回执": "核查控制器电源与通信链路，现场确认设备状态。",
    "执行不一致": "核对继电器输出、驱动机构与反馈触点。",
}


def validate_device(index, fault):
    if type(index) is not int or index not in range(13):
        raise ValueError
    allowed = (
        ("offline", "stuck", "range", "drift") if index < 9 else ("timeout", "mismatch")
    )
    if fault and fault not in allowed:
        raise ValueError


def sensor_fault(value, fault, previous, index, noise):
    if fault == "offline":
        return None
    if fault == "range":
        return LIMITS[index][1] + 10
    if fault == "stuck" and previous is not None:
        return previous
    if fault == "drift":
        return value + 6 * noise
    return value


def sensor_issue(value, index, previous):
    if value is None:
        return "数据缺失"
    lo, hi = LIMITS[index]
    if not math.isfinite(value) or not lo <= value <= hi:
        return "量程异常"
    # Darkness can legitimately hold the light channel at zero.
    if (
        len(previous) == 2
        and previous[0] == previous[1] == value
        and not (index == 2 and value == 0)
    ):
        return "疑似卡死"
    return ""


def probe_values(record):
    if "probe_values" in record:
        return record["probe_values"]
    hour = record["hour"]
    values = [
        round(record["clean"][4] + (i - 1.5) * 1.2 + 0.7 * math.sin(hour / 5 + i), 2)
        for i in range(4)
    ]
    if "missing" in record:
        values[record["missing"]] = None
    return values


def last_valid(values):
    for item in reversed(values):
        if item is not None:
            return item
    return None


def adjust_samples(bed, raw):
    issues = {}
    valid = []
    reference = []
    # Independent simulated backup channel, with its own random stream.
    rng = random.Random(f"backup:{bed.seed}:{bed.zone}:{bed.hour}")
    for i, field in enumerate(FIELDS):
        previous = [r["raw"][i] for r in bed.history[-2:]]
        fault = bed.faults.get(str(i))
        noise = bed.cleaner.noise[i]
        reference.append(round(bed.state[i] + rng.gauss(0, noise * 0.25), 3))
        if fault and raw[i] is not None:
            base = bed.state[i] if fault == "drift" else raw[i]
            anchor = last_valid([r["raw"][i] for r in bed.history[-12:]])
            if anchor is None:
                anchor = bed.cleaner.state[i]
            raw[i] = sensor_fault(base, fault, anchor, i, noise)
        issue = sensor_issue(raw[i], i, previous)
        if not issue and abs(raw[i] - reference[i]) > 4.5 * noise:
            last = bed.history[-1] if bed.history else {}
            prior = last.get("reference")
            offset = raw[i] - reference[i]
            prev_val = previous[-1] if previous else None
            prior_offset = prev_val - prior[i] if prior and prev_val is not None else 0
            sustained = abs(prior_offset) > 4.5 * noise and prior_offset * offset > 0
            issue = "持续偏移" if sustained else "读数异常"
        if issue:
            issues[field] = issue
        valid.append(None if issue else raw[i])
    return valid, issues, reference


def record_probes(bed, record):
    values = probe_values(record)
    for i, value in enumerate(values):
        fault = bed.faults.get(str(5 + i))
        if fault:
            anchor = last_valid([probe_values(r)[i] for r in bed.history[-12:]])
            if anchor is None:
                anchor = value
            values[i] = sensor_fault(value, fault, anchor, 4, 1)
    record["probe_values"] = values


def health(bed):
    code = "ABC"[bed.zone]
    devices = []
    alarms = []
    records = bed.history[-50:]
    for i in range(13):
        if i < 5:
            name = SENSORS[i]
            sensor = code + "-" + FIELDS[i].upper()
            unit = UNITS[i]
        elif i < 9:
            name = f"{i-4:02} 床墒情"
            sensor = f"{code}{i-4:02}-WC"
            unit = "%"
        else:
            name = NAMES[i - 9]
            sensor = code + "-" + ACTUATORS[i - 9]
            unit = ""
        last = None
        streak = missing = 0
        prior_probe_offset = 0
        timeline = []
        series = []
        for pos, rec in enumerate(records):
            if i < 5:
                value = rec["raw"][i]
                reason = dict(rec["events"]).get(FIELDS[i], "")
                if value is None:
                    reason = "数据缺失"
                detail = "无读数" if value is None else f"{value:.2f} {UNITS[i]}"
                if reason and "reference" in rec:
                    detail += f"，参考 {rec['reference'][i]:.2f}"
                if reason:
                    detail += f"，估计 {rec['clean'][i]:.2f} {UNITS[i]}"
                point = [
                    rec["time"],
                    None if value is None else round(value, 2),
                    round(rec["clean"][i], 2),
                    round(rec["reference"][i], 2) if "reference" in rec else None,
                ]
            elif i < 9:
                value = probe_values(rec)[i - 5]
                previous = [
                    probe_values(r)[i - 5] for r in records[max(0, pos - 2) : pos]
                ]
                reason = sensor_issue(value, 4, previous)
                offset = 0 if value is None else value - rec["clean"][4]
                if not reason and abs(offset) > 3:
                    sustained = (
                        abs(prior_probe_offset) > 3 and prior_probe_offset * offset > 0
                    )
                    reason = "持续偏移" if sustained else "读数异常"
                prior_probe_offset = 0 if value is None else offset
                detail = "无读数" if value is None else f"{value:.2f} %"
                point = [
                    rec["time"],
                    None if value is None else round(value, 2),
                    round(rec["clean"][4], 2),
                ]
            else:
                command = rec.get("command", rec["controls"])[i - 9]
                value = rec.get("feedback", rec["controls"])[i - 9]
                reason = (
                    "无回执"
                    if value is None
                    else "执行不一致" if value != command else ""
                )
                detail = (
                    "指令"
                    + ("开" if command else "关")
                    + " · "
                    + ("未回传" if value is None else "反馈开" if value else "反馈关")
                )
                point = [rec["time"], command, value]
            if value is not None:
                last = rec["time"]
            missing = missing + 1 if value is None else 0
            if missing >= 2 and i < 9:
                reason = "连续无返回"
            streak = streak + 1 if reason else 0
            if reason and rec["hour"] > bed.hour - 48:
                alarms.append((rec["hour"], sensor, reason, name + " · " + detail))
            timeline.append([rec["time"], detail, reason])
            series.append(point)
        devices.append(
            dict(
                index=i,
                sensor=sensor,
                name=name,
                zone=code,
                unit=unit,
                last=last,
                status=reason,
                streak=streak,
                detail=detail,
                timeline=timeline[-6:],
                series=series[-12:],
                advice=CHECKS.get(reason, "本次采样正常"),
                fault=bed.faults.get(str(i), ""),
            )
        )
    return devices, alarms
