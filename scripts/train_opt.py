"""Optimal LSTM scheme for the synthetic AgriTwin greenhouse sequences.

Kept winning configuration (hidden=96 x2 layers, 4x data, cosine decay).
Uses a separate validation seed (900) for checkpoint selection and the same
test seed (740, 23 sessions, 460 windows) as train.py for final reporting.
Outputs models/synth_lstm_best.pt and models/synth_lstm_best.json.
"""

import argparse
import json
import random
import sys
import time
from pathlib import Path

import torch
from torch import nn

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))
from backend.engine import features, initial, normalize, SCALE, step, weather
from train import LSTM, evaluate

ROOT = ROOT_DIR
MODELS = ROOT / "models"
VAL_SEED, TEST_SEED = 900, 740


def samples_ctx(seed, count, context=24):
    """Same RNG stream as train.samples; only the past window length varies."""
    rng = random.Random(seed)
    xs, fs, ys = [], [], []
    for session in range(count):
        zone = session % 3
        start = rng.randrange(72, 1080)
        scenario = (rng.uniform(-9, 4), rng.random()) if session % 2 else (0, 0)
        state = initial()
        sequence, inputs, outputs = [], [], []
        for h in range(start - 48, start + 100):
            if h == start - 48 or rng.random() < 0.27:
                action = (
                    int(rng.random() < 0.37),
                    int(rng.random() < 0.15),
                    int(rng.random() < 0.25),
                    int(rng.random() < 0.3),
                )
            out = weather(h, scenario if h > start else (0, 0))
            state = step(state, out, action, rng, zone)
            feat, norm = features(out, action, h, zone), normalize(state)
            sequence.append(norm + feat)
            inputs.append(feat)
            outputs.append(norm)
        for end in range(48, 125, 4):
            xs.append(sequence[end - context : end])
            fs.append(inputs[end : end + 24])
            ys.append(outputs[end : end + 24])
    return tuple(torch.tensor(array) for array in (xs, fs, ys))


class LSTMOpt(nn.Module):
    def __init__(self, hidden=48, layers=1, dropout=0.0):
        super().__init__()
        drop = dropout if layers > 1 else 0.0
        self.encoder = nn.LSTM(
            15, hidden, num_layers=layers, batch_first=True, dropout=drop
        )
        self.decoder = nn.LSTM(
            10, hidden, num_layers=layers, batch_first=True, dropout=drop
        )
        self.output = nn.Linear(hidden, 5)

    def forward(self, past, future):
        _, state = self.encoder(past)
        decoded, _ = self.decoder(future, state)
        return self.output(decoded)


def rel_score(mae, base):
    """Average 24h MAE relative to persistence baseline across the 5 targets."""
    return sum(mae["24"][i] / base["24"][i] for i in range(5)) / 5


CONFIGS = {
    "capacity": dict(
        hidden=96,
        layers=2,
        dropout=0.1,
        sessions=440,
        epochs=60,
        lr=0.0015,
        batch=128,
        wd=1e-4,
        sched=True,
        context=24,
        loss="mse",
        seed=20,
    ),
}


def run(name, cfg, threads):
    torch.set_num_threads(threads)
    print(f"\n=== {name}: {cfg} ===", flush=True)
    t0 = time.time()
    train_x, train_f, train_y = samples_ctx(
        cfg["seed"], cfg["sessions"], cfg["context"]
    )
    val_x, val_f, val_y = samples_ctx(VAL_SEED, 23, cfg["context"])
    test_x, test_f, test_y = samples_ctx(TEST_SEED, 23, cfg["context"])
    base_val = evaluate(val_x[:, -1:, :5].expand_as(val_y), val_y)
    base_test = evaluate(test_x[:, -1:, :5].expand_as(test_y), test_y)
    print(
        f"data ready in {time.time() - t0:.1f}s train={len(train_x)} val={len(val_x)} test={len(test_x)}",
        flush=True,
    )

    torch.manual_seed(cfg["seed"])
    model = LSTMOpt(cfg["hidden"], cfg["layers"], cfg["dropout"])
    optimizer = torch.optim.AdamW(
        model.parameters(), lr=cfg["lr"], weight_decay=cfg["wd"]
    )
    scheduler = (
        torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=cfg["epochs"])
        if cfg["sched"]
        else None
    )
    loss_fn = nn.SmoothL1Loss(beta=1.0) if cfg["loss"] == "huber" else nn.MSELoss()

    best = {"score": float("inf"), "epoch": 0, "val": None, "state": None}
    for epoch in range(1, cfg["epochs"] + 1):
        model.train()
        total = 0.0
        for indices in torch.randperm(len(train_x)).split(cfg["batch"]):
            optimizer.zero_grad()
            output = model(train_x[indices], train_f[indices])
            loss = loss_fn(output, train_y[indices])
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            total += loss.item() * len(indices)
        if scheduler:
            scheduler.step()
        model.eval()
        with torch.no_grad():
            val_mae = evaluate(model(val_x, val_f), val_y)
        score = rel_score(val_mae, base_val)
        if score < best["score"]:
            best.update(
                score=score,
                epoch=epoch,
                val=val_mae,
                state={k: v.clone() for k, v in model.state_dict().items()},
            )
        if epoch % 10 == 0 or epoch == cfg["epochs"] or epoch == 1:
            print(
                f"epoch {epoch:3d} loss {total / len(train_x):.4f} val_rel24 {score:.4f} "
                f"best {best['score']:.4f}@{best['epoch']} ({time.time() - t0:.0f}s)",
                flush=True,
            )

    model.load_state_dict(best["state"])
    model.eval()
    with torch.no_grad():
        test_mae = evaluate(model(test_x, test_f), test_y)
    result = {
        "config": cfg,
        "best_epoch": best["epoch"],
        "val_mae": best["val"],
        "val_rel24": round(best["score"], 4),
        "test_mae": test_mae,
        "test_rel24": round(rel_score(test_mae, base_test), 4),
        "seconds": round(time.time() - t0, 1),
    }
    print(json.dumps(result["test_mae"], ensure_ascii=False), flush=True)
    print(
        f"test_rel24 {result['test_rel24']} baseline_rel24 {rel_score(base_test, base_test):.4f} "
        f"time {result['seconds']}s",
        flush=True,
    )
    state_path = MODELS / "synth_lstm_best.pt"
    torch.save(best["state"], state_path)
    result["state"] = str(state_path)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--out", default=str(MODELS / "synth_lstm_best.json"))
    args = parser.parse_args()
    result = run("capacity", CONFIGS["capacity"], args.threads)
    Path(args.out).write_text(
        json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(f"saved -> {args.out}", flush=True)


if __name__ == "__main__":
    main()
