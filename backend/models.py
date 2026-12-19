from io import BytesIO
from pathlib import Path
from .engine import MEAN, SCALE, pack


class Forecasts:
    def __init__(self):
        import torch

        torch.set_num_threads(1)
        self.torch = torch
        directory = Path(__file__).resolve().parent.parent / "models"
        self.models = {}
        for key in ("lstm", "transformer"):
            # 用 Python 读字节流再交给 torch，避开 torch 底层 fopen 无法处理中文路径的问题
            with open(directory / (key + ".pt"), "rb") as f:
                self.models[key] = torch.jit.load(
                    BytesIO(f.read()), map_location="cpu"
                ).eval()

    def predict(self, key, history, hour, plans, zone, scenario=(0, 0)):
        if key == "baseline":
            return [history[-1]["clean"]] * len(plans)
        torch = self.torch
        past, future = pack(history, hour, plans, zone, scenario)
        with torch.inference_mode():
            output = self.models[key](torch.tensor([past]), torch.tensor([future]))[
                0
            ].tolist()
        result = [
            [value * scale + mean for value, scale, mean in zip(point, SCALE, MEAN)]
            for point in output
        ]
        for point in result:
            point[1] = min(100, max(0, point[1]))
            point[2] = max(0, point[2])
            point[3] = max(0, point[3])
            point[4] = min(100, max(0, point[4]))
        return result
