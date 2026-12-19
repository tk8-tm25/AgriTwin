"""Diagnostics derived from the last 48 simulation hours."""
import math

FIELDS = ["temp", "rh", "lux", "co2", "soil"]
LABELS = ["空气温度", "空气湿度", "光照", "CO₂", "土壤墒情"]
UNITS = ["°C", "%", "klx", "ppm", "%"]


def probes(record):
    # A deterministic virtual spatial profile. No independent field measurements.
    hour = record["hour"]
    return [round(record["clean"][4] + (n - 1.5) * 1.2 + .7 * math.sin(hour / 5 + n), 2)
            for n in range(4)]


def snapshot(beds):
    zones, events = [], []
    for bed in beds:
        code = "ABC"[bed.zone]
        history = bed.history[-48:]
        series = []
        for rec in history:
            readings = probes(rec)
            series.append(dict(time=rec["time"], clean=rec["clean"], raw=rec["raw"],
                               controls=rec["controls"], usage=rec["usage"], probes=readings,
                               alerts=rec["alerts"], missing=rec.get("missing")))

            def add(kind, sensor, reason, detail):
                key = f'{rec["time"]}/{code}/{kind}/{sensor}/{reason}'
                events.append(dict(id=key, zone=code, time=rec["time"], sensor=sensor, kind=kind,
                                   reason=reason, detail=detail, current=rec["hour"] == bed.hour))

            for field, reason in rec["events"]:
                i = FIELDS.index(field)
                raw = rec["raw"][i]
                value = "缺失" if raw is None else f"{raw:.2f} {UNITS[i]}"
                add("采集", code + "-" + field.upper(), reason,
                    f"{LABELS[i]}原值 {value}，滤波估计 {rec['clean'][i]:.2f} {UNITS[i]}")
            if "missing" in rec:
                index = rec["missing"]
                readings[index] = None
                add("采集", f"{code}0{index+1}-WC", "探头丢包", "虚拟种植床墒情探头未返回数值")
            for model in rec.get("model_errors", []):
                add("推理", code + "-MODEL", model + " 输出异常", "推理执行失败、输出缺失或包含非有限值")
            for model, prediction in rec.get("issued", {}).items():
                delta = prediction - rec["clean"][0]
                if abs(delta) > 3:
                    add("推理", code + "-TEMP", model + " 预测偏差",
                        f"一小时前预报 {prediction:.2f} °C，滤波值 {rec['clean'][0]:.2f} °C，差 {delta:+.2f} °C")
            for label in rec["alerts"]:
                field, index = {"高温": ("TEMP", 0), "高湿": ("RH", 1),
                                      "缺水": ("SOIL", 4)}[label]
                add("环境", code + "-" + field, label,
                    f"{LABELS[index]} {rec['clean'][index]:.2f} {UNITS[index]}，超过当时配置范围")
        zones.append(series)
    return dict(hour=beds[0].hour, zones=zones, events=sorted(events, key=lambda e: e["time"], reverse=True))
