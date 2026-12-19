"""Load the AGC4 real greenhouse timeseries into the unified hourly schema.

Data: 4th International Autonomous Greenhouse Challenge (2024, dwarf tomato,
5-min resolution, 5 compartments that log the substrate sensor).
Output series: {team: {"time": DatetimeIndex, "y": (T, 4), "x": (T, 13)}}
  y columns: temp(air), soil_temp(substrate), par, co2
  x columns: ext_temp, ext_rad, sin_h, cos_h,
             win_lee, win_wind, screen, pipe, lamp, water, co2_state, co2_dose, has_ctrl
"""

from pathlib import Path

import numpy as np
import pandas as pd

DATA = (
    Path(r"D:\document\工创赛\决赛农业项目")
    / "autonomous_greenhouse_challenge4_timeseries"
    / "autonomous_greenhouse_challenge4_timeseries"
    / "timeseries"
)

TEAMS = ["agrifusion", "ideas", "mugrow", "tomatonuts", "trigger"]
TARGETS = {
    "temp": "compartment/air_temperature",
    "rh": "compartment/relative_humidity",
    "par": "compartment/par",
    "co2": "compartment/co2_concentration",
    "soil": "compartment/substrate/relative_permittivity",
}
FEATURES = {
    "ext_temp": "weather/air_temperature.outside",
    "ext_rh": "weather/relative_humidity.outside",
    "ext_par": "weather/par.outside",
    "ext_rad": "weather/radiation_global",
    "win_lee": "compartment/window_position_lee_side",
    "win_wind": "compartment/window_position_wind_side",
    "screen": "compartment/screen_energy/screen_position",
    "pipe": "compartment/heating_lower_circuit/pipe_temperature",
    "lamp": "compartment/lamps_activation_percentage",
    "water": "compartment/water_supply/water_flow_duration",
}
CO2_STATE = "compartment/co2_actuation_state"
CO2_DOSE = "compartment/co2_dosage_minutes_cumulative"
X_COLS = ["ext_temp", "ext_rad", "sin_h", "cos_h"] + [
    "win_lee",
    "win_wind",
    "screen",
    "pipe",
    "lamp",
    "water",
    "co2_state",
    "co2_dose",
    "has_ctrl",
]


def _load_weather():
    w = pd.read_csv(DATA / "weather.csv")
    w["time"] = pd.to_datetime(w["time"], utc=True).dt.tz_convert("Europe/Amsterdam")
    w = w.set_index("time").sort_index()
    cols = [FEATURES[k] for k in ("ext_temp", "ext_rh", "ext_par", "ext_rad")]
    h = w[cols].apply(pd.to_numeric, errors="coerce").resample("1h").mean()
    h.columns = ["ext_temp", "ext_rh", "ext_par", "ext_rad"]
    return h[["ext_temp", "ext_rad"]]


def load_hourly():
    weather = _load_weather()
    out = {}
    for team in TEAMS:
        df = pd.read_csv(DATA / f"{team}.csv")
        df["time"] = pd.to_datetime(df["time"], utc=True).dt.tz_convert(
            "Europe/Amsterdam"
        )
        df = df.set_index("time").sort_index()
        # rh/soil are kept only so row dropping matches the original loader
        cols = [
            TARGETS["temp"],
            TARGETS["rh"],
            TARGETS["par"],
            TARGETS["co2"],
            TARGETS["soil"],
            CO2_STATE,
            CO2_DOSE,
        ]
        cols += [
            FEATURES[k]
            for k in ("win_lee", "win_wind", "screen", "pipe", "lamp", "water")
        ]
        h = df[cols].apply(pd.to_numeric, errors="coerce").resample("1h").mean()
        rename = {
            TARGETS["temp"]: "temp",
            TARGETS["rh"]: "rh",
            TARGETS["par"]: "par",
            TARGETS["co2"]: "co2",
            TARGETS["soil"]: "soil_perm",
            CO2_STATE: "co2_state",
            CO2_DOSE: "co2_dose_raw",
        }
        rename.update(
            {
                FEATURES[k]: k
                for k in ("win_lee", "win_wind", "screen", "pipe", "lamp", "water")
            }
        )
        h = h.rename(columns=rename)
        h = h.join(weather, how="left")
        h = h.interpolate(limit=3, limit_direction="both").dropna()
        st_cols = [
            c
            for c in df.columns
            if c.startswith("compartment/substrate/substrate_temperature")
        ]
        st = (
            df[st_cols]
            .apply(pd.to_numeric, errors="coerce")
            .resample("1h")
            .mean()
            .mean(axis=1)
        )
        st = st.reindex(h.index).interpolate(limit=3, limit_direction="both")

        hour = h.index.hour.values
        h["sin_h"] = np.sin(hour * 2 * np.pi / 24)
        h["cos_h"] = np.cos(hour * 2 * np.pi / 24)
        h["co2_dose"] = h["co2_dose_raw"].diff().clip(lower=0).fillna(0)
        h["has_ctrl"] = 1.0

        y = np.column_stack(
            [
                h["temp"].to_numpy(dtype=np.float32),
                st.to_numpy(dtype=np.float32),
                h["par"].to_numpy(dtype=np.float32),
                h["co2"].to_numpy(dtype=np.float32),
            ]
        ).astype(np.float32)
        x = h[X_COLS].to_numpy(dtype=np.float32)
        out[team] = {"time": h.index, "y": y, "x": x}
    return out


if __name__ == "__main__":
    data = load_hourly()
    for k, v in data.items():
        print(
            k,
            v["y"].shape,
            v["x"].shape,
            str(v["time"][0]),
            "->",
            str(v["time"][-1]),
            "y mean",
            np.round(v["y"].mean(0), 1),
        )
