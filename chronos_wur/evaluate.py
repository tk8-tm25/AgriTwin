"""Zero-shot forecasts from historical observations only. Run from any directory."""
import argparse
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from chronos import Chronos3Pipeline

ROOT = Path(__file__).resolve().parent
MODEL = "amazon/chronos-3-mini"
REVISION = "beab35ff4ac40b6a0c1c814cc2911c87af64cc2f"
FEATURES = ["Rhair", "VentLee", "Ventwind", "AssimLight", "Tout", "Iglob"]
HORIZON = 6
CONTEXTS = (24, 168)
TEST_START = pd.Timestamp("2020-05-02")
END = pd.Timestamp("2020-05-30")
THRESHOLD = 28.0


def windows():
    data = pd.read_csv(ROOT / "hourly.csv", parse_dates=["hour_start"])
    inputs = {length: [] for length in CONTEXTS}
    rows = []
    for zone, frame in data.groupby("zone"):
        frame = frame.set_index("hour_start").sort_index()
        grid = pd.date_range(TEST_START - pd.Timedelta(hours=max(CONTEXTS)), END,
                             inclusive="left", freq="h")
        if not frame.index.equals(grid) or frame.isna().any().any():
            raise ValueError(f"Invalid time series for {zone}")
        temps = frame.Tair.to_numpy()
        for offset in range(max(CONTEXTS), len(frame), HORIZON):
            origin = frame.index[offset]
            for length in CONTEXTS:
                past = frame.iloc[offset-length:offset]
                inputs[length].append({
                    "target": past.Tair.to_numpy(dtype=np.float32),
                    "past_covariates": {key: past[key].to_numpy(dtype=np.float32) for key in FEATURES},
                })
            for step in range(HORIZON):
                rows.append({
                    "zone": zone, "origin": origin, "lead": step + 1,
                    "actual": temps[offset + step], "persistence": temps[offset - 1],
                    "yesterday": temps[offset + step - 24],
                })
    return inputs, pd.DataFrame(rows)


def metrics(frame):
    rows = []
    for scope, block in [("all", frame), *frame.groupby("lead"), *frame.groupby("zone")]:
        for model in ("persistence", "yesterday", "p50_24", "p50_168"):
            residual = block[model] - block.actual
            row = dict(scope=scope, model=model, n=len(block), mae=residual.abs().mean(),
                       rmse=np.sqrt(residual.pow(2).mean()))
            if model.startswith("p50"):
                length = model.split("_")[1]
                lo, hi = block["p10_" + length], block["p90_" + length]
                row.update(coverage=block.actual.between(lo, hi).mean(), width=(hi - lo).mean())
            rows.append(row)
    return pd.DataFrame(rows)


def alerts(frame):
    # An event is an onset within a six-hour window that starts below the threshold.
    windows = frame.groupby(["zone", "origin"], sort=False)
    eligible = windows.persistence.first() <= THRESHOLD
    actual = windows.actual.max() > THRESHOLD
    rows = []
    for key in ("persistence", "yesterday", "p50_24", "p90_24", "p50_168", "p90_168"):
        predicted = windows[key].max() > THRESHOLD
        hit = eligible & actual & predicted
        first_hour = frame.loc[frame.actual > THRESHOLD].groupby(["zone", "origin"]).lead.min()
        rows.append(dict(model=key, threshold=THRESHOLD, eligible=int(eligible.sum()),
                         hits=int(hit.sum()), misses=int((eligible & actual & ~predicted).sum()),
                         false_alarms=int((eligible & ~actual & predicted).sum()),
                         mean_hours_to_first_hot_bin_end=first_hour.reindex(hit.index)[hit].mean()))
    return pd.DataFrame(rows)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", help="Local directory of the pinned Chronos-3 Mini checkpoint")
    args = parser.parse_args()
    torch.manual_seed(42)
    torch.set_num_threads(4)
    options = {"local_files_only": True} if args.checkpoint else {"revision": REVISION}
    pipeline = Chronos3Pipeline.from_pretrained(
        args.checkpoint or MODEL, device_map="cpu", dtype=torch.float32, **options
    )
    inputs, results = windows()
    for length, samples in inputs.items():
        print(f"Running {len(samples)} windows with {length} hours of history", flush=True)
        with torch.inference_mode():
            quantiles, _ = pipeline.predict_quantiles(
                samples, prediction_length=HORIZON, quantile_levels=[.1, .5, .9], batch_size=128,
                # Windows from different forecast dates must never attend to one another.
                cross_learning=False, context_upsampling=False,
            )
        values = torch.stack(quantiles).cpu().numpy()
        if values.shape != (len(samples), 1, HORIZON, 3) or not np.isfinite(values).all():
            raise ValueError(f"Unexpected predictions: {values.shape}")
        if (np.diff(values, axis=-1) < 0).any():
            raise ValueError("Crossing quantiles")
        results[[f"p{q}_{length}" for q in (10, 50, 90)]] = values.reshape(-1, 3)
    numeric = results.select_dtypes(include='number').columns
    results[numeric] = results[numeric].round(6)
    scores = metrics(results)
    alarms = alerts(results)
    for name, table in (("predictions", results), ("metrics", scores), ("alerts", alarms)):
        table.to_csv(ROOT / f"{name}.csv", index=False, float_format="%.6f", lineterminator="\n")
    print(scores.head(4).to_string(index=False))
    print(alarms.to_string(index=False))


if __name__ == "__main__":
    main()
