"""Train neural forecasts on simulated sequences, then evaluate held-out seeds."""

import json
import random
import sys
from pathlib import Path
import torch
from torch import nn

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))
from backend.engine import features, initial, normalize, SCALE, step, weather

ROOT = ROOT_DIR / "models"


class LSTM(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = nn.LSTM(15, 48, batch_first=True)
        self.decoder = nn.LSTM(10, 48, batch_first=True)
        self.output = nn.Linear(48, 5)

    def forward(self, past, future):
        _, state = self.encoder(past)
        decoded, _ = self.decoder(future, state)
        return self.output(decoded)


class Transformer(nn.Module):
    def __init__(self):
        super().__init__()
        self.past = nn.Linear(15, 32)
        self.future = nn.Linear(10, 32)
        self.position = nn.Parameter(torch.randn(48, 32) * 0.1)
        layer = nn.TransformerEncoderLayer(32, 4, 64, dropout=0, batch_first=True)
        self.encoder = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
        self.output = nn.Linear(32, 5)

    def forward(self, past, future):
        tokens = torch.cat((self.past(past), self.future(future)), dim=1)
        encoded = self.encoder(tokens + self.position[: tokens.size(1)])
        return self.output(encoded[:, past.size(1) :])


def samples(seed, count):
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
            xs.append(sequence[end - 24 : end])
            fs.append(inputs[end : end + 24])
            ys.append(outputs[end : end + 24])
    return tuple(torch.tensor(array) for array in (xs, fs, ys))


def evaluate(pred, actual):
    error = (pred - actual).abs() * torch.tensor(SCALE)
    return {
        str(h): [round(v, 3) for v in error[:, :h].mean((0, 1)).tolist()]
        for h in (6, 12, 24)
    }


def main():
    torch.manual_seed(20)
    torch.set_num_threads(3)
    x, f, y = samples(20, 110)
    test_x, test_f, test_y = samples(740, 23)
    metrics = {
        "train_seed": 20,
        "test_seed": 740,
        "train_windows": len(x),
        "test_windows": len(test_x),
        "mae": {},
    }
    metrics["mae"]["baseline"] = evaluate(test_x[:, -1:, :5].expand_as(test_y), test_y)
    ROOT.mkdir(exist_ok=True)
    torch.backends.mha.set_fastpath_enabled(False)
    for key, model in (("lstm", LSTM()), ("transformer", Transformer())):
        optimizer = torch.optim.AdamW(model.parameters(), lr=0.003)
        for epoch in range(16):
            model.train()
            for indices in torch.randperm(len(x)).split(96):
                optimizer.zero_grad()
                output = model(x[indices], f[indices])
                loss = ((output - y[indices]) ** 2).mean()
                loss.backward()
                optimizer.step()
            if (epoch + 1) % 4 == 0:
                print(key, epoch + 1, round(loss.item(), 4), flush=True)
        model.eval()
        with torch.no_grad():
            metrics["mae"][key] = evaluate(model(test_x, test_f), test_y)
            torch.jit.trace(model, (test_x[:2], test_f[:2])).save(
                str(ROOT / (key + ".pt"))
            )
    (ROOT / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
