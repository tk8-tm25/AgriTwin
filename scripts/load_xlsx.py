"""Load and clean data.xlsx (2 campus greenhouses) into hourly schema.

Common schema shared with AGC4:
targets  : temp, soil_temp, par, co2
features : ext_temp, ext_rad, sin_h, cos_h (+ 8 control features zero-filled, mask=0)
"""

from pathlib import Path

import numpy as np
import pandas as pd

XLSX = Path(__file__).resolve().parents[2] / "data" / "data.xlsx"


def _sheet(sheet, startrow, colmap, bounds, skip_cols=()):
    raw = pd.read_excel(XLSX, sheet, header=None)
    df = raw.iloc[startrow:].reset_index(drop=True)
    date = pd.to_datetime(df.iloc[:, 0], errors="coerce").ffill()
    hm = df.iloc[:, 1].astype(str).str.extract(r"(\d{1,2}:\d{2})")[0]
    ts = pd.to_datetime(date.astype(str) + " " + hm.fillna("00:00"), errors="coerce")
    out = {"ts": ts}
    for key, cols in colmap.items():
        cols = [c for c in cols if c not in skip_cols]
        vals = df.iloc[:, cols].apply(pd.to_numeric, errors="coerce")
        lo, hi = bounds[key]
        if key in ("par", "ext_rad"):
            # radiation sensors have a small negative zero-offset at night -> clip instead of drop
            vals = vals.clip(lower=0, upper=hi)
            series = vals.median(axis=1) if len(cols) > 1 else vals.iloc[:, 0]
        else:
            if len(cols) > 1:
                vals = vals.where((vals >= lo) & (vals <= hi))
                series = vals.median(axis=1)
            else:
                series = vals.iloc[:, 0].where(lambda s: (s >= lo) & (s <= hi))
        out[key] = series
    res = pd.DataFrame(out).dropna(subset=["ts"]).sort_values("ts")
    return res.set_index("ts")


BOUNDS = {
    "temp": (0, 50),
    "soil_temp": (2, 40),
    "par": (0, 1500),
    "co2": (100, 2000),
    "ext_temp": (-30, 40),
    "ext_rad": (0, 1400),
}
COL_1 = {
    "ext_temp": [2],
    "ext_rad": [3],
    "temp": [4, 5, 6],  # T1,T2,T3
    "soil_temp": [11, 12, 13, 14, 15, 16],  # T7..T12
    "par": [19, 20, 21],  # P1..P3
    "co2": [26],  # C1
}
COL_2 = {
    "temp": [2, 3, 4],  # T1,T2,T3
    "soil_temp": [5, 6, 7, 8, 10],  # skip 9 (T11 drifts 20->968, corrupted)
    "par": [13, 14, 15],
    "co2": [16],
}


def load_xlsx_hourly():
    g1 = _sheet("1号温室", 2, COL_1, BOUNDS)
    g2 = _sheet("2号温室", 1, COL_2, BOUNDS)
    outside = g1[["ext_temp", "ext_rad"]].resample("1h").mean()
    h1 = (
        g1[["temp", "soil_temp", "par", "co2"]]
        .resample("1h")
        .mean()
        .join(outside, how="left")
    )
    h2 = (
        g2[["temp", "soil_temp", "par", "co2"]]
        .resample("1h")
        .mean()
        .join(outside, how="left")
    )
    res = {}
    for name, h in (("gh1", h1), ("gh2", h2)):
        h = h.interpolate(limit=8, limit_direction="both").dropna()
        hour = h.index.hour.values
        h["sin_h"] = np.sin(hour * 2 * np.pi / 24)
        h["cos_h"] = np.cos(hour * 2 * np.pi / 24)
        res[name] = h
    return res


if __name__ == "__main__":
    d = load_xlsx_hourly()
    for k, h in d.items():
        print(k, h.shape, h.index[0], "->", h.index[-1])
        print(h.describe().round(2).to_string())
