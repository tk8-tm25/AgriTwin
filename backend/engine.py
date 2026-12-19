import math
from datetime import datetime, timedelta

START = datetime(2026, 12, 16)
FIELDS = ("temp", "rh", "lux", "co2", "soil")
DEVICES = ("fan", "pump", "lamp", "shade")
ZONES = ("north", "center", "south")
IDLE = (0, 0, 0, 0)
DEFAULT = dict(temp=28., rh=84., soil=34.)

def weather(hour, scenario=(0, 0)):
    phase = hour % 24
    sun = max(0, math.sin(math.pi * (phase - 6) / 12))
    front = math.sin(hour * .072) + .55 * math.sin(hour * .173)
    shift, rain = scenario
    return (16 + 9 * sun + 2.5 * front + shift,
            min(99, 77 - 24 * sun - 3 * front + rain * 15),
            sun * (1 - .72 * rain))

def step(state, outside, controls, rng, zone):
    t, rh, _, co2, soil = state
    noise = rng.gauss if rng else lambda mean, std: mean
    ext, humidity, sun = outside
    fan, pump, lamp, shade = controls
    sun *= 1 - .55 * shade
    target_t = ext + sun * (8 + zone) + 2.6 * lamp
    target_rh = humidity + 8 + pump * 8 - 9 * sun
    return (t + .23 * (target_t - t) + .27 * fan * (ext - t) + noise(0, .18),
            max(15, min(99, rh + .24 * (target_rh - rh) + .34 * fan * (humidity - rh) + noise(0, .6))),
            max(0, (sun * (31 + 2 * zone) + lamp * 7) + noise(0, .24)),
            max(380, co2 + .22 * (740 - co2) - 48 * sun + .38 * fan * (425 - co2) + noise(0, 8)),
            max(18, min(76, soil + pump * 3.1 - .45 - .55 * sun - .17 * fan + noise(0, .12))))

def features(outside, controls, hour, zone):
    t, rh, sun = outside
    return [(t - 20) / 10, (rh - 65) / 25, sun, *controls,
            math.sin(hour * math.tau / 24), math.cos(hour * math.tau / 24), zone - 1]

MEAN = (23, 70, 12, 645, 46)
SCALE = (10, 25, 20, 180, 20)

def normalize(values):
    return [(x - m) / s for x, m, s in zip(values, MEAN, SCALE)]

def pack(history, hour, plans, zone, scenario=(0, 0)):
    past = [normalize(row["clean"]) + features(row["outside"], row["controls"], row["hour"], zone)
            for row in history[-24:]]
    future = [features(weather(hour + i, scenario), action, hour + i, zone)
              for i, action in enumerate(plans, 1)]
    return past, future

def initial():
    return (21., 71., 0., 690., 52.)

def row(hour, state, controls, observed=None, clean=None, events=()):
    return dict(hour=hour, time=(START + timedelta(hours=hour)).isoformat(timespec="minutes"),
                raw=state if observed is None else observed, clean=state if clean is None else clean,
                outside=weather(hour), controls=controls, events=list(events))

class Cleaner:
    """Predict from the previous estimate, gate innovations and update scalar Kalman filters."""
    def __init__(self, zone):
        self.zone = zone
        self.state = initial()
        self.variance = [1., 4., 1., 100., 1.]
        self.noise = (.35, 1.3, .6, 19., .55)
        self.drift = [0.] * 5

    def update(self, observed, outside, controls):
        prior = step(self.state, outside, controls, None, self.zone)
        events, estimates = [], []
        for i, (value, guess, sigma) in enumerate(zip(observed, prior, self.noise)):
            # Process uncertainty allows for mismatch between simulator and sensor.
            self.variance[i] += sigma ** 2
            innovation = 0 if value is None else value - guess
            self.drift[i] = 0 if value is None else .72 * self.drift[i] + .28 * innovation / sigma
            if value is None or abs(innovation) > 5.5 * sigma or abs(self.drift[i]) > 3.1:
                if value is None:
                    kind = "数据缺失"
                elif abs(innovation) > 5.5 * sigma:
                    kind = "读数异常"
                else:
                    kind = "持续偏移"
                events.append((FIELDS[i], kind))
                estimates.append(guess)
            else:
                gain = self.variance[i] / (self.variance[i] + sigma ** 2)
                estimates.append(guess + gain * innovation)
                self.variance[i] *= 1 - gain
        self.state = tuple(estimates)
        return self.state, events

class Controller:
    def __init__(self):
        self.states = IDLE
        self.age = [4] * 4

    def decide(self, current, hour, rules, predicted):
        t, rh, _, _, soil = current
        shade = self.states[3]
        lamp = self.states[2]
        if predicted:
            # Compare candidate fan and pump schedules through their predicted trajectory,
            # charging energy/water and switching costs for the requested action.
            allowed = [[old] if age < 2 else [0, 1] for old, age in zip(self.states, self.age)]
            lamp_target = int(7 <= hour % 24 < 18 and weather(hour)[2] < (.17 if lamp else .12))
            lamp_target = lamp_target if lamp_target in allowed[2] else lamp
            best_cost, candidate = float("inf"), self.states
            shade_target = int(weather(hour)[2] > (.50 if shade else .68) and t > rules["temp"] - (5 if shade else 3))
            if shade_target not in allowed[3]:
                shade_target = shade
            for vent in allowed[0]:
                for water in allowed[1]:
                    action = (vent, water, lamp_target, shade_target)
                    forecast = predicted(action)
                    cost = .52 * vent + .65 * water + .17 * sum(a != b for a, b in zip(action, self.states))
                    for lead, (ft, fr, _, _, fs) in enumerate(forecast[:3]):
                        cost += (.8 * max(0, ft - rules["temp"]) ** 2 +
                                 .075 * max(0, fr - rules["rh"]) ** 2 +
                                 .5 * max(0, rules["soil"] - fs) ** 2) / (lead + 1)
                    if cost < best_cost:
                        best_cost, candidate = cost, action
        else:
            candidate = (int(t > rules["temp"] or rh > rules["rh"]),
                         int(soil < rules["soil"]),
                         int(7 <= hour % 24 < 18 and weather(hour)[2] < .14),
                         int(t > rules["temp"] and weather(hour)[2] > .6))
        self.age = [age + 1 if a == b else 1 for a, b, age in zip(candidate, self.states, self.age)]
        self.states = candidate
        return candidate
