import random
from .equipment import adjust_samples, record_probes
from .engine import Cleaner, Controller, DEFAULT, IDLE, initial, row, step, weather


def usage(action):
    fan, pump, lamp, shade = action
    return pump * 6, 0.35 * fan + 0.12 * pump + 0.45 * lamp


def alarms(values, rules):
    t, rh, _, _, soil = values
    return [
        name
        for active, name in (
            (t > rules["temp"], "高温"),
            (rh > rules["rh"], "高湿"),
            (soil < rules["soil"], "缺水"),
        )
        if active
    ]


class Bed:
    def __init__(self, zone, model, seed=2026):
        self.zone = zone
        self.model = model
        self.state = initial()
        self.rules = DEFAULT.copy()
        self.controller = Controller()
        self.cleaner = Cleaner(zone)
        self.history = []
        self.auto = True
        self.manual = IDLE
        self.faults = {}
        self.seed = seed
        self.hour = -1
        for _ in range(48):
            self.advance(optimized=False)

    def forecast(self, key, action, scenario=(0, 0)):
        return self.model.predict(
            key, self.history, self.hour, [action] * 24, self.zone, scenario
        )

    def plan(self, optimized=True):
        if not self.auto:
            return self.manual
        predictor = (
            (lambda action: self.forecast("lstm", action)) if optimized else None
        )
        return self.controller.decide(
            self.cleaner.state, self.hour + 1, self.rules, predictor
        )

    def advance(self, optimized=True, fault=""):
        command = self.plan(optimized)
        action = list(command)
        feedback = list(command)
        for i, requested in enumerate(command):
            failure = self.faults.get(str(9 + i))
            if failure == "timeout":
                feedback[i] = None
                action[i] = self.history[-1]["controls"][i]
            elif failure == "mismatch":
                action[i] = feedback[i] = 1 - requested
        self.hour += 1
        rng = random.Random(self.seed + self.zone * 100000 + self.hour)
        outside = weather(self.hour)
        self.state = step(self.state, outside, action, rng, self.zone)
        raw = [
            v + rng.gauss(0, sigma) for v, sigma in zip(self.state, self.cleaner.noise)
        ]
        if fault == "loss" or self.hour % 41 == 12:
            raw[1] = None
        if fault == "bias" or self.hour % 59 == 39:
            raw[0] += 9
        # Physical lower limit for synthetic light readings after noise.
        raw[2] = max(0.0, raw[2])
        valid, issues, reference = adjust_samples(self, raw)
        clean, events = self.cleaner.update(valid, outside, action)
        events = [(field, issues.get(field, reason)) for field, reason in events]
        record = row(self.hour, self.state, action, raw, clean, events)
        record["reference"] = reference
        record["command"] = command
        record["feedback"] = feedback
        record_probes(self, record)
        record["usage"] = usage(action)
        record["alerts"] = alarms(clean, self.rules)
        record["auto"] = self.auto and optimized
        self.history.append(record)


def benchmark(model):
    results = []
    for mode in (False, True):
        for zone in range(3):
            bed = Bed(zone, model)
            previous = bed.controller.states
            water = energy = switches = violations = 0
            for _ in range(168):
                bed.advance(mode)
                action = bed.history[-1]["controls"]
                w, e = usage(action)
                water += w
                energy += e
                switches += sum(a != b for a, b in zip(previous, action))
                violations += bool(alarms(bed.state, DEFAULT))
                previous = action
            results.append(
                [int(mode), zone, water, round(energy, 2), switches, violations]
            )
    return results


if __name__ == "__main__":
    import json
    from pathlib import Path
    from .models import Forecasts

    results = benchmark(Forecasts())
    print(results)
    (Path(__file__).resolve().parent.parent / "models" / "benchmark.json").write_text(
        json.dumps(results, indent=2)
    )
