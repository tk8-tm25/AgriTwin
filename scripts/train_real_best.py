"""Best real-data LSTM scheme: AGC4 + data.xlsx joint training, data.xlsx weighted 5x.

Datasets (unified hourly schema, 24h past -> 24h future):
  - AGC4  : 5 compartments, 2024-09-03..11-21, 4 targets (air temp, substrate temp, PAR, CO2)
  - xlsx  : 2 winter greenhouses, 2023-01-27..02-03, same 4 targets
Features (13): ext_temp, ext_rad, sin_h, cos_h + 8 AGC4 actuator channels (zero-filled on xlsx)
              + has_ctrl domain mask.
Split: chronological 70/15/15 per series with a 24h guard gap.
Loss: MSE, data.xlsx windows weighted 5x to balance the 5963 vs 154 window imbalance.
Outputs: models/real_lstm_best.pt, models/real_lstm_best.json
"""

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

import load_agc4
import load_xlsx

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "models"

TARGETS = ["temp", "soil_temp", "par", "co2"]
FEATURE_COUNT = 13  # 4 common + 8 actuator + has_ctrl
CTRL_NAMES = [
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


def load_xlsx_series():
    raw = load_xlsx.load_xlsx_hourly()
    out = {}
    for name, h in raw.items():
        y = h[TARGETS].to_numpy(dtype=np.float32)
        x = np.column_stack(
            [
                h[["ext_temp", "ext_rad", "sin_h", "cos_h"]].to_numpy(dtype=np.float32),
                np.zeros(
                    (len(h), len(CTRL_NAMES)), dtype=np.float32
                ),  # no actuators logged
            ]
        ).astype(np.float32)
        out[name] = {"time": h.index, "y": y, "x": x}
    return out


def build_windows(series, past=24, future=24, stride=1):
    wins = []
    for name, d in series.items():
        y, x, t = d["y"], d["x"], d["time"]
        for end in range(past, len(y) - future + 1, stride):
            wins.append(
                {
                    "series": name,
                    "past_y": y[end - past : end],
                    "past_x": x[end - past : end],
                    "future_x": x[end : end + future],
                    "future_y": y[end : end + future],
                    "time": t[end],
                }
            )
    return wins


def split_indices(wins, series_names, train_frac=0.70, val_frac=0.85, gap=24):
    train_idx, val_idx, test_idx = [], [], []
    for name in series_names:
        idx = [i for i, w in enumerate(wins) if w["series"] == name]
        n = len(idx)
        a, b = int(n * train_frac), int(n * val_frac)
        train_idx += idx[: max(0, a - gap)]
        val_idx += idx[a:b]
        test_idx += idx[b:]
    return train_idx, val_idx, test_idx


class LSTMForecast(nn.Module):
    def __init__(self, in_dim, future_dim, hidden=64, layers=1, dropout=0.0, out_dim=4):
        super().__init__()
        drop = dropout if layers > 1 else 0.0
        self.encoder = nn.LSTM(
            in_dim, hidden, num_layers=layers, batch_first=True, dropout=drop
        )
        self.decoder = nn.LSTM(
            future_dim, hidden, num_layers=layers, batch_first=True, dropout=drop
        )
        self.output = nn.Linear(hidden, out_dim)

    def forward(self, past, future):
        _, state = self.encoder(past)
        decoded, _ = self.decoder(future, state)
        return self.output(decoded)


def stats_from(wins, idx):
    y = np.stack([wins[i]["future_y"] for i in idx]).reshape(-1, len(TARGETS))
    x = np.stack([wins[i]["future_x"] for i in idx]).reshape(-1, FEATURE_COUNT)
    return y.mean(0), y.std(0), x.mean(0), x.std(0)


def make_tensors(wins, idx, stats):
    y_mean, y_scale, x_mean, x_scale = stats
    xs, fs, ys = [], [], []
    for i in idx:
        w = wins[i]
        py = (w["past_y"] - y_mean) / y_scale
        px = (w["past_x"] - x_mean) / x_scale
        fx = (w["future_x"] - x_mean) / x_scale
        xs.append(np.concatenate([py, px], axis=1))
        fs.append(fx)
        ys.append((w["future_y"] - y_mean) / y_scale)
    return (
        torch.tensor(np.stack(xs), dtype=torch.float32),
        torch.tensor(np.stack(fs), dtype=torch.float32),
        torch.tensor(np.stack(ys), dtype=torch.float32),
    )


def mae_report(pred, actual, y_mean, y_scale, horizons=(6, 12, 24)):
    pred = pred * y_scale + y_mean
    err = np.abs(pred - actual)
    return {
        str(h): [round(float(v), 3) for v in err[:, :h].mean(axis=(0, 1))]
        for h in horizons
    }


def persistence_mae(wins, idx, y_mean, y_scale):
    actual = np.stack([wins[i]["future_y"] for i in idx])
    pers = np.stack([np.repeat(wins[i]["past_y"][-1:], 24, axis=0) for i in idx])
    return mae_report((pers - y_mean) / y_scale, actual, y_mean, y_scale)


def rel_score(mae, base):
    return sum(
        mae["24"][i] / max(base["24"][i], 1e-9) for i in range(len(TARGETS))
    ) / len(TARGETS)


def volatility(wins, idx, y_scale):
    return np.array(
        [
            float(
                np.mean(
                    np.abs(np.diff(wins[i]["future_y"], axis=0)).mean(axis=0) / y_scale
                )
            )
            for i in idx
        ]
    )


def evaluate(model, wins, idx, stats, label):
    y_mean, y_scale = stats[0], stats[1]
    p, f, _ = make_tensors(wins, idx, stats)
    with torch.no_grad():
        pred = model(p, f).numpy()
    actual = np.stack([wins[i]["future_y"] for i in idx])
    mae = mae_report(pred, actual, y_mean, y_scale)
    base = persistence_mae(wins, idx, y_mean, y_scale)
    res = {
        "n": len(idx),
        "mae": mae,
        "persistence": base,
        "rel24": round(rel_score(mae, base), 4),
    }
    print(f"  {label} n={len(idx)} rel24={res['rel24']}", flush=True)
    print(f"    24h LSTM {mae['24']}", flush=True)
    print(f"    24h BASE {base['24']}", flush=True)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--weight", type=float, default=5.0, help="loss weight for data.xlsx windows"
    )
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--threads", type=int, default=8)
    args = ap.parse_args()
    torch.set_num_threads(args.threads)
    torch.manual_seed(20)

    agc4 = load_agc4.load_hourly()
    xlsx = load_xlsx_series()
    wins_a = build_windows(agc4)
    wins_x = build_windows(xlsx)
    tr_a, va_a, te_a = split_indices(wins_a, list(agc4))
    tr_x, va_x, te_x = split_indices(wins_x, list(xlsx))
    print(
        f"windows: agc4 train/val/test={len(tr_a)}/{len(va_a)}/{len(te_a)} "
        f"xlsx={len(tr_x)}/{len(va_x)}/{len(te_x)}",
        flush=True,
    )

    wins_all = wins_a + wins_x
    off = len(wins_a)
    shift = lambda idx: [off + i for i in idx]
    tr_all = tr_a + shift(tr_x)
    va_all = va_a + shift(va_x)
    stats = stats_from(wins_all, tr_all)
    y_mean, y_scale = stats[0], stats[1]

    p, f, y = make_tensors(wins_all, tr_all, stats)
    vp, vf, vy = make_tensors(wins_all, va_all, stats)
    weights = torch.tensor(
        [args.weight if i >= off else 1.0 for i in tr_all], dtype=torch.float32
    )
    val_actual = np.stack([wins_all[i]["future_y"] for i in va_all])
    base_mae = persistence_mae(wins_all, va_all, y_mean, y_scale)

    model = LSTMForecast(
        4 + FEATURE_COUNT,
        FEATURE_COUNT,
        hidden=64,
        layers=1,
        dropout=0.0,
        out_dim=len(TARGETS),
    )
    opt = torch.optim.AdamW(model.parameters(), lr=0.002, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=args.epochs)
    loss_fn = nn.MSELoss(reduction="none")
    best = {"score": float("inf"), "epoch": 0, "state": None}
    for epoch in range(1, args.epochs + 1):
        model.train()
        perm = torch.randperm(len(p))
        for start in range(0, len(p), 128):
            b = perm[start : start + 128]
            opt.zero_grad()
            per = loss_fn(model(p[b], f[b]), y[b]).mean(dim=(1, 2))
            loss = (per * weights[b]).mean()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
        sched.step()
        model.eval()
        with torch.no_grad():
            val_pred = model(vp, vf).numpy()
        mae = mae_report(val_pred, val_actual, y_mean, y_scale)
        score = rel_score(mae, base_mae)
        if score < best["score"]:
            best.update(
                score=score,
                epoch=epoch,
                state={k: v.clone() for k, v in model.state_dict().items()},
            )
        if epoch % 10 == 0 or epoch == 1 or epoch == args.epochs:
            print(
                f"  ep {epoch:3d} val_rel {score:.4f} best {best['score']:.4f}@{best['epoch']}",
                flush=True,
            )
    model.load_state_dict(best["state"])
    model.eval()

    tr_set = set(tr_x)
    x_fair = [off + i for i in range(len(wins_x)) if i not in tr_set]
    vol = volatility(wins_all, x_fair, y_scale)
    k = max(1, int(len(x_fair) * 0.2))
    order = np.argsort(-vol)
    x_ext = [x_fair[i] for i in order[:k]]
    va_vol = volatility(wins_all, te_a, y_scale)
    ka = max(1, int(len(te_a) * 0.2))
    oa = np.argsort(-va_vol)
    a_ext = [te_a[i] for i in oa[:ka]]

    results = {
        "weight": args.weight,
        "best_epoch": best["epoch"],
        "val_rel24": round(best["score"], 4),
        "state": str(MODELS / "real_lstm_best.pt"),
    }
    results["agc4_test"] = evaluate(model, wins_all, te_a, stats, "AGC4 test")
    results["agc4_extreme"] = evaluate(model, wins_all, a_ext, stats, "AGC4 extreme")
    results["xlsx_test"] = evaluate(model, wins_all, shift(te_x), stats, "xlsx test")
    results["xlsx_fair"] = evaluate(
        model, wins_all, x_fair, stats, "xlsx fair (non-train)"
    )
    results["xlsx_fair_extreme"] = evaluate(
        model, wins_all, x_ext, stats, "xlsx extreme"
    )
    torch.save(best["state"], MODELS / "real_lstm_best.pt")
    out = MODELS / "real_lstm_best.json"
    out.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"saved -> {out}", flush=True)


if __name__ == "__main__":
    main()
