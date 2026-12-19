import csv
import io
import json
import math
import os
import webbrowser
from threading import Lock
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from backend.accounts import account
from backend.agent import run_agent
from backend.api_config import public_config, test_connection, update_config
from backend.monitor import snapshot
from backend.equipment import validate_device
from backend.engine import DEFAULT
from backend.models import Forecasts
from backend.simulation import Bed, alarms

ROOT = Path(__file__).resolve().parent
SAVE = ROOT / "session.json"
HOUSES = ("01", "02", "03")
ASSETS = {
    "/": ("web/farm.html", "text/html"),
    "/dashboard": ("web/index.html", "text/html"),
    "/app.js": ("web/app.js", "text/javascript"),
    "/style.css": ("web/style.css", "text/css"),
    "/scene.js": ("web/scene.js", "text/javascript"),
}

for asset in ("three.min.js", "farm-geometry.js", "farm-view.js", "farm-dashboard.js"):
    ASSETS["/" + asset] = ("web/" + asset, "text/javascript")
ASSETS["/grass.jpg"] = ("web/grass.jpg", "image/jpeg")

for name in ("dashboard.js", "common.js", "alerts.js", "inspection.js", "profile.js"):
    ASSETS["/" + name] = ("web/" + name, "text/javascript")
ASSETS["/vendor/echarts/echarts.min.js"] = (
    "web/vendor/echarts/echarts.min.js",
    "text/javascript",
)
ASSETS.update(
    {
        "/alerts": ("web/alerts.html", "text/html"),
        "/profile": ("web/profile.html", "text/html"),
        "/dashboard.css": ("web/dashboard.css", "text/css"),
    }
)

for name, mime in {
    "index.html": "text/html",
    "replay.js": "text/javascript",
    "replay.css": "text/css",
    "insights.js": "text/javascript",
    "predictions.csv": "text/csv",
    "metrics.csv": "text/csv",
    "alerts.csv": "text/csv",
    "telemetry.csv": "text/csv",
    "hourly.csv": "text/csv",
}.items():
    ASSETS["/chronos_wur/" + name] = ("chronos_wur/" + name, mime)


class Farm:
    def __init__(self, house="01", model=None):
        self.house = house
        self.save_path = (
            SAVE if house == "01" else SAVE.with_name(f"{SAVE.stem}-{house}.json")
        )
        self.issued = {}
        self.model = model or Forecasts()
        self.metrics = json.loads((ROOT / "models/metrics.json").read_text())
        self.results = json.loads((ROOT / "models/benchmark.json").read_text())
        seed = 2026 + (int(house) - 1) * 10000
        self.beds = [Bed(i, self.model, seed=seed) for i in range(3)]
        if not self.save_path.exists():
            for b in self.beds:
                for _ in range(13):
                    b.advance()
        else:
            for bed, data in zip(
                self.beds, json.loads(self.save_path.read_text(encoding="utf8"))
            ):
                bed.cleaner.__dict__.update(data.pop("cleaner"))
                bed.controller.__dict__.update(data.pop("controller"))
                bed.__dict__.update(data)

    def save(self):
        data = [{k: v for k, v in vars(b).items() if k != "model"} for b in self.beds]
        temp = self.save_path.with_suffix(".tmp")
        temp.write_text(
            json.dumps(data, default=vars, ensure_ascii=False), encoding="utf8"
        )
        os.replace(temp, self.save_path)

    def monitor(self):
        result = snapshot(self.beds)
        result["house"] = self.house
        # Keep original event IDs for acknowledgments from the single-house version.
        if self.house != "01":
            for event in result["events"]:
                event["id"] = self.house + "/" + event["id"]
        return result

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
        if op == "device":
            index, fault = params["index"], params["fault"]
            if not isinstance(fault, str):
                raise ValueError
            validate_device(index, fault)
            if fault:
                bed.faults[str(index)] = fault
            else:
                bed.faults.pop(str(index), None)
            for item in self.beds:
                item.advance()
                issued = self.issued.pop(item.zone, {})
                if issued:
                    item.history[-1]["issued"] = issued
        elif op == "clear_faults":
            for item in self.beds:
                item.faults.clear()
                item.advance()
                issued = self.issued.pop(item.zone, {})
                if issued:
                    item.history[-1]["issued"] = issued
        elif op == "advance":
            count = params["count"]
            if count not in (1, 6, 24):
                raise ValueError
            fault = params.get("fault", "")
            probe = params.get("probe", 0)
            if (
                type(probe) is not int
                or probe not in range(4)
                or type(count) is not int
            ):
                raise ValueError
            for i in range(count):
                for item in self.beds:
                    inject = fault if item is bed and i == 0 else ""
                    item.advance(fault=inject)
                    record = item.history[-1]
                    if inject == "probe":
                        record["missing"] = probe
                        record["probe_values"][probe] = None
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
            if not all(
                lo <= v <= hi
                for v, (lo, hi) in zip(values.values(), [(10, 45), (30, 99), (20, 70)])
            ):
                raise ValueError
            bed.rules = values
        elif op == "apply_proposal":
            action_type = params.get("action_type")
            if action_type == "set_auto":
                bed.auto = True
                bed.manual = list(bed.history[-1]["controls"])
                bed.controller.states = tuple(bed.manual)
                bed.controller.age = [1] * 4
            elif action_type == "set_controls":
                controls = params.get("controls")
                if (
                    not isinstance(controls, list)
                    or len(controls) != 4
                    or any(c not in (0, 1) or type(c) is bool for c in controls)
                ):
                    raise ValueError
                bed.auto = False
                bed.manual = list(controls)
                bed.controller.states = tuple(controls)
                bed.controller.age = [1] * 4
            elif action_type == "set_rules":
                values = {k: float(params["rules"][k]) for k in DEFAULT}
                if not all(
                    lo <= v <= hi
                    for v, (lo, hi) in zip(
                        values.values(), [(10, 45), (30, 99), (20, 70)]
                    )
                ):
                    raise ValueError
                bed.rules = values
            else:
                raise ValueError
        elif op != "view":
            raise ValueError
        if op != "view":
            self.save()
        action = bed.history[-1]["controls"] if bed.auto else bed.manual
        forecasts = {}
        for key in self.model.models:
            try:
                points = bed.forecast(key, action, scenario)
                if len(points) != 24 or any(
                    len(row) != 5 or not all(map(math.isfinite, row)) for row in points
                ):
                    raise ValueError("invalid forecast")
                forecasts[key] = points
            except (RuntimeError, ValueError, TypeError, IndexError, OverflowError):
                failures = bed.history[-1].setdefault("model_errors", [])
                if key not in failures:
                    failures.append(key)
                    self.save()
                self.issued.pop(zone, None)
                return dict(
                    error=f"{key} 输出异常，已停止展示本次预测", monitor=self.monitor()
                )
        if scenario == (0, 0):
            self.issued[zone] = {key: points[0][0] for key, points in forecasts.items()}
        return dict(
            monitor=self.monitor(),
            totals=[
                [sum(r["usage"][i] for r in b.history) for i in range(2)]
                for b in self.beds
            ],
            hour=bed.hour,
            beds=[b.history[-1]["clean"] for b in self.beds],
            history=bed.history[-48:],
            auto=bed.auto,
            action=action,
            rules=bed.rules,
            alerts=alarms(bed.cleaner.state, bed.rules),
            forecasts=forecasts,
            base=(
                forecasts["lstm"]
                if scenario == (0, 0)
                else bed.forecast("lstm", action)
            ),
            metrics=self.metrics["mae"],
            results=self.results,
        )

    def export(self):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(
            [
                "仿真时间",
                "分区",
                "控制",
                "温度°C",
                "湿度%",
                "光照klx",
                "CO2 ppm",
                "墒情%",
                "风机",
                "水肥泵",
                "补光",
                "卷帘遮阳",
                "水量L",
                "电量kWh",
                "告警",
                "清洗记录",
            ]
        )
        for bed in self.beds:
            for r in bed.history:
                writer.writerow(
                    [
                        r["time"],
                        "ABC"[bed.zone],
                        "预热" if r["hour"] < 48 else ("自动" if r["auto"] else "手动"),
                        *[round(v, 2) for v in r["clean"]],
                        *r["controls"],
                        *r["usage"],
                        " ".join(r["alerts"]),
                        " ".join(k + v for k, v in r["events"]),
                    ]
                )
        return stream.getvalue().encode("utf-8-sig")


# Browser preconnections must not block other requests. Only the simulation
# and its persisted session need to be serialized, not static files or socket I/O.
farm_lock = Lock()


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_request(self, code="-", size="-"):
        # A hidden Windows launcher may no longer have a writable stderr.
        pass

    def respond(self, data, mime, cookie=None):
        try:
            self.send_response(200)
            self.send_header(
                "Content-Type",
                mime + "; charset=utf-8" if mime.startswith("text/") else mime,
            )
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if cookie:
                self.send_header("Set-Cookie", cookie)
            self.end_headers()
            self.wfile.write(data)
        except (ConnectionError, TimeoutError):
            # The browser may close/reload a page while a response is in flight.
            # This is a normal client abort, not a server error: drop quietly.
            self.close_connection = True

    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        if path == "/api/config":
            payload = json.dumps(public_config(), ensure_ascii=False).encode()
            self.respond(payload, "application/json")
            return
        if path in ("/monitor", "/history.csv"):
            house = parse_qs(url.query, keep_blank_values=True).get("house", ["01"])[0]
            if house not in farms:
                return self.send_error(400)
            farm = farms[house]
            if path == "/monitor":
                with farm_lock:
                    payload = json.dumps(farm.monitor()).encode()
                self.respond(payload, "application/json")
            else:
                with farm_lock:
                    csv_data = farm.export()
                self.respond(csv_data, "text/csv")
        elif path in ASSETS:
            name, mime = ASSETS[path]
            content = (ROOT / name).read_bytes()
            if mime == "text/html":
                selector = f'<header data-houses="{",".join(HOUSES)}">'
                content = content.replace(b"<header>", selector.encode(), 1)
            self.respond(content, mime)
        else:
            self.send_error(404)

    def do_POST(self):
        size = int(self.headers.get("Content-Length", 0))
        if (
            self.headers.get_content_type() != "application/json"
            or not 0 < size <= 1 << 20
        ):
            return self.send_error(400)
        if self.path in ("/api/config", "/api/config/test"):
            if size > 8192:
                return self.send_error(400)
            try:
                raw = json.loads(self.rfile.read(size))
                if not isinstance(raw, dict):
                    raise ValueError
                if self.path == "/api/config":
                    result = update_config(raw)
                else:
                    result = test_connection(raw)
            except (KeyError, TypeError, ValueError):
                return self.send_error(400)
            self.respond(
                json.dumps(result, ensure_ascii=False).encode(), "application/json"
            )
            return
        if self.path == "/api/chat":
            try:
                raw = json.loads(self.rfile.read(size))
                if isinstance(raw, list):
                    messages, context = raw, {}
                elif isinstance(raw, dict) and isinstance(raw.get("messages"), list):
                    messages = raw["messages"]
                    context = (
                        raw.get("context")
                        if isinstance(raw.get("context"), dict)
                        else {}
                    )
                else:
                    raise ValueError
                result = run_agent(messages, farms, farm_lock, context)
            except (KeyError, TypeError, ValueError):
                return self.send_error(400)
            self.respond(
                json.dumps(result, ensure_ascii=False).encode(), "application/json"
            )
            return
        if self.path not in ("/api", "/account") or size > 4096:
            return self.send_error(400)
        try:
            params = json.loads(self.rfile.read(size))
            if not isinstance(params, dict):
                raise ValueError
            if self.path == "/account":
                result, cookie = account(self.headers.get("Cookie", ""), params)
                return self.respond(
                    json.dumps(result).encode(), "application/json", cookie
                )
            with farm_lock:
                response = json.dumps(
                    farms[params.get("house", "01")].request(params)
                ).encode()
        except (KeyError, TypeError, ValueError, IndexError):
            return self.send_error(400)
        self.respond(response, "application/json")


if __name__ == "__main__":
    import sys

    url = "http://127.0.0.1:8765"
    ThreadingHTTPServer.allow_reuse_address = False
    try:
        server = ThreadingHTTPServer(("127.0.0.1", 8765), Handler)
    except OSError:
        from urllib.request import urlopen

        with urlopen(url, timeout=3) as response:
            if b"<title>AgriTwin" not in response.read(2048):
                raise
        if "--open" in sys.argv:
            webbrowser.open(url)
        sys.exit(0)
    model = Forecasts()
    farms = {code: Farm(code, model) for code in HOUSES}
    print(url, flush=True)
    if "--open" in sys.argv:
        webbrowser.open(url)
    server.serve_forever()
