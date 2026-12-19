import csv
import io
import json
import math
import os
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from accounts import account
from monitor import snapshot
from engine import DEFAULT
from models import Forecasts
from simulation import Bed, alarms

ROOT = Path(__file__).resolve().parent
SAVE = ROOT / "session.json"
ASSETS = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/style.css": ("style.css", "text/css"), "/scene.js": ("scene.js", "text/javascript")}

for name in ("dashboard.js", "common.js", "alerts.js", "profile.js", "vendor/echarts/echarts.min.js"):
    ASSETS["/" + name] = (name, "text/javascript")
ASSETS.update({"/alerts": ("alerts.html", "text/html"), "/profile": ("profile.html", "text/html"),
               "/dashboard.css": ("dashboard.css", "text/css")})

for name, mime in {
    "index.html": "text/html", "replay.js": "text/javascript", "replay.css": "text/css", "insights.js": "text/javascript",
    "predictions.csv": "text/csv", "metrics.csv": "text/csv", "alerts.csv": "text/csv",
    "telemetry.csv": "text/csv", "hourly.csv": "text/csv",
}.items():
    ASSETS["/chronos_wur/" + name] = ("chronos_wur/" + name, mime)


class Farm:
    def __init__(self):
        self.issued = {}
        self.model = Forecasts()
        self.metrics = json.loads((ROOT / "models/metrics.json").read_text())
        self.results = json.loads((ROOT / "models/benchmark.json").read_text())
        self.beds = [Bed(i, self.model) for i in range(3)]
        if not SAVE.exists():
            for b in self.beds:
                for _ in range(13):
                    b.advance()
        else:
            for bed, data in zip(self.beds, json.loads(SAVE.read_text(encoding="utf8"))):
                bed.cleaner.__dict__.update(data.pop("cleaner"))
                bed.controller.__dict__.update(data.pop("controller"))
                bed.__dict__.update(data)

    def save(self):
        data = [{k: v for k, v in vars(b).items() if k != "model"} for b in self.beds]
        temp = SAVE.with_suffix(".tmp")
        temp.write_text(json.dumps(data, default=vars, ensure_ascii=False), encoding="utf8")
        os.replace(temp, SAVE)

    def request(self, params):
        zone = params["zone"]
        if type(zone) is not int or zone not in range(3):
            raise ValueError
        bed = self.beds[zone]
        op = params["op"]
        scenario = float(params["shift"]), float(params["rain"]) / 100
        if not (-10 <= scenario[0] <= 5 and 0 <= scenario[1] <= 1):
            raise ValueError
        if op != "view" and params.get("hour") != bed.hour:
            return {"stale": True}
        if op == "advance":
            count = params["count"]
            if count not in (1, 6, 24):
                raise ValueError
            fault = params.get("fault", "")
            probe = params.get("probe", 0)
            if type(probe) is not int or probe not in range(4) or type(count) is not int:
                raise ValueError
            for i in range(count):
                for item in self.beds:
                    inject = fault if item is bed and i == 0 else ""
                    item.advance(fault=inject)
                    record = item.history[-1]
                    if inject == "probe":
                        record["missing"] = probe
                    issued = self.issued.pop(item.zone, {})
                    if inject == "forecast":
                        issued["测试信号"] = record["clean"][0] + 6
                    if issued:
                        record["issued"] = issued
        elif op == "mode":
            bed.auto = not bed.auto
            bed.manual = bed.history[-1]["controls"]
            bed.controller.states = bed.manual
            bed.controller.age = [1] * 4
        elif op == "switch" and not bed.auto:
            index = params["index"]
            if index not in range(4):
                raise ValueError
            bed.manual = [1 - v if j == index else v for j, v in enumerate(bed.manual)]
        elif op == "rules":
            values = {k: float(params["rules"][k]) for k in DEFAULT}
            if not all(lo <= v <= hi for v, (lo, hi) in zip(values.values(), [(10,45),(30,99),(20,70)])):
                raise ValueError
            bed.rules = values
        elif op != "view":
            raise ValueError
        if op != "view":
            self.save()
        action = bed.history[-1]["controls"] if bed.auto else bed.manual
        forecasts = {}
        for key in self.model.models:
            try:
                points = bed.forecast(key, action, scenario)
                if len(points) != 24 or any(len(row) != 5 or not all(map(math.isfinite, row)) for row in points):
                    raise ValueError("invalid forecast")
                forecasts[key] = points
            except (RuntimeError, ValueError, TypeError, IndexError, OverflowError):
                failures = bed.history[-1].setdefault("model_errors", [])
                if key not in failures:
                    failures.append(key)
                    self.save()
                self.issued.pop(zone, None)
                return dict(error=f"{key} 输出异常，已停止展示本次预测", monitor=snapshot(self.beds))
        if scenario == (0, 0):
            self.issued[zone] = {key: points[0][0] for key, points in forecasts.items()}
        return dict(monitor=snapshot(self.beds), totals=[[sum(r["usage"][i] for r in b.history) for i in range(2)] for b in self.beds], hour=bed.hour, beds=[b.history[-1]["clean"] for b in self.beds],
                    history=bed.history[-48:], auto=bed.auto, action=action, rules=bed.rules,
                    alerts=alarms(bed.cleaner.state, bed.rules), forecasts=forecasts,
                    base=forecasts["lstm"] if scenario == (0, 0) else bed.forecast("lstm", action), metrics=self.metrics["mae"], results=self.results)

    def export(self):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(["仿真时间","分区","控制","温度°C","湿度%","光照klx","CO2 ppm","墒情%",
                         "风机","水肥泵","补光","卷帘遮阳","水量L","电量kWh","告警","清洗记录"])
        for bed in self.beds:
            for r in bed.history:
                writer.writerow([r["time"], "ABC"[bed.zone], "预热" if r["hour"]<48 else
                                 ("自动" if r["auto"] else "手动"), *[round(v,2) for v in r["clean"]],
                                 *r["controls"], *r["usage"], " ".join(r["alerts"]),
                                 " ".join(k + v for k,v in r["events"])])
        return stream.getvalue().encode("utf-8-sig")

class Handler(BaseHTTPRequestHandler):
    def respond(self, data, mime, cookie=None):
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/monitor":
            self.respond(json.dumps(snapshot(farm.beds)).encode(), "application/json")
        elif path == "/history.csv":
            self.respond(farm.export(), "text/csv")
        elif path in ASSETS:
            name, mime = ASSETS[path]
            self.respond((ROOT / name).read_bytes(), mime)
        else:
            self.send_error(404)

    def do_POST(self):
        size = int(self.headers.get("Content-Length", 0))
        if self.path not in ("/api", "/account") or self.headers.get_content_type() != "application/json" or not 0 < size <= 4096:
            return self.send_error(400)
        try:
            params = json.loads(self.rfile.read(size))
            if not isinstance(params, dict):
                raise ValueError
            if self.path == "/account":
                result, cookie = account(self.headers.get("Cookie", ""), params)
                return self.respond(json.dumps(result).encode(), "application/json", cookie)
            result = farm.request(params)
        except (KeyError, TypeError, ValueError, IndexError):
            return self.send_error(400)
        self.respond(json.dumps(result).encode(), "application/json")

if __name__ == "__main__":
    import sys
    url = "http://127.0.0.1:8765"
    HTTPServer.allow_reuse_address = False
    try:
        server = HTTPServer(("127.0.0.1", 8765), Handler)
    except OSError:
        from urllib.request import urlopen
        with urlopen(url, timeout=3) as response:
            if b"<title>AgriTwin" not in response.read(2048):
                raise
        if "--open" in sys.argv:
            webbrowser.open(url)
        sys.exit(0)
    farm = Farm()
    print(url, flush=True)
    if "--open" in sys.argv:
        webbrowser.open(url)
    server.serve_forever()
