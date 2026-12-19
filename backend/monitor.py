"""Diagnostics derived from the last 48 simulation hours."""

from .equipment import SENSORS, UNITS, health, probe_values


def snapshot(beds):
    zones, events, devices = [], [], []
    for bed in beds:
        code = "ABC"[bed.zone]
        history = bed.history[-48:]
        inventory, faults = health(bed)
        devices.extend(inventory)
        by_hour = {}
        for hour, sensor, reason, detail in faults:
            by_hour.setdefault(hour, []).append((sensor, reason, detail))
        series = []
        for rec in history:
            readings = probe_values(rec)
            series.append(
                dict(
                    time=rec["time"],
                    clean=rec["clean"],
                    raw=rec["raw"],
                    controls=rec["controls"],
                    usage=rec["usage"],
                    probes=readings,
                    alerts=rec["alerts"],
                    missing=rec.get("missing"),
                )
            )

            def add(kind, sensor, reason, detail):
                key = f'{rec["time"]}/{code}/{kind}/{sensor}/{reason}'
                events.append(
                    dict(
                        id=key,
                        zone=code,
                        time=rec["time"],
                        sensor=sensor,
                        kind=kind,
                        reason=reason,
                        detail=detail,
                        current=rec["hour"] == bed.hour,
                    )
                )

            for sensor, reason, detail in by_hour.get(rec["hour"], []):
                add("设备", sensor, reason, detail)
            for model in rec.get("model_errors", []):
                add(
                    "推理",
                    code + "-MODEL",
                    model + " 输出异常",
                    "推理执行失败、输出缺失或包含非有限值",
                )
            for model, prediction in rec.get("issued", {}).items():
                delta = prediction - rec["clean"][0]
                if abs(delta) > 3:
                    add(
                        "推理",
                        code + "-TEMP",
                        model + " 预测偏差",
                        f"一小时前预报 {prediction:.2f} °C，滤波值 {rec['clean'][0]:.2f} °C，差 {delta:+.2f} °C",
                    )
            for label in rec["alerts"]:
                field, index = {
                    "高温": ("TEMP", 0),
                    "高湿": ("RH", 1),
                    "缺水": ("SOIL", 4),
                }[label]
                add(
                    "环境",
                    code + "-" + field,
                    label,
                    f"{SENSORS[index]} {rec['clean'][index]:.2f} {UNITS[index]}，超过当时配置范围",
                )
        zones.append(series)
    return dict(
        devices=devices,
        hour=beds[0].hour,
        zones=zones,
        events=sorted(events, key=lambda e: e["time"], reverse=True),
    )
