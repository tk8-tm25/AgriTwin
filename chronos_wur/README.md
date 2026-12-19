# WUR 番茄温室 · Chronos-3 Mini 零样本推理

通过 AgriTwin 的「推理分析」查看各分区的逐小时实测、P50、P10–P90 和基线。页面读取已生成的 CSV。切换起报时刻或历史长度即可复核结果，预报不会向仿真温室发送控制指令。

![回放截图](preview.png)

## 补充观测

[telemetry.csv](telemetry.csv) 从同一 WUR CC0 数据包的 GreenhouseClimate.csv、Weather.csv、GrodanSens.csv 提取 CO₂、光合有效辐射、节能幕帘、低位管温、室外湿度、风速和两组基质含水量、电导率、温度。通过分区及小时起点与原有 7 个通道关联。每列每小时少于 9 个有效样本时留空，连续空白在异常页合并展示。缺口可能与数据归档结束有关，无法据此认定硬件故障。

重建时先按下文执行 prepare.py 解压数据，再从项目根目录执行 `python chronos_wur/telemetry.py`。展示用的补充记录不参与 Chronos 计算。

## 数据与时间边界

来源为 Hemming、de Zwart、Elings、Petropoulou 和 Righini (2020) 发布的 [Autonomous Greenhouse Challenge, Second Edition (2019), Version 2](https://doi.org/10.4121/uuid:88d22c60-21b3-4ea8-90db-20249a5be2a7)，4TU.ResearchData，许可 [CC0](https://creativecommons.org/publicdomain/zero/1.0/)。数据来自六个温室分区。使用原始时间轴，未做时区转换。

- [hourly.csv](hourly.csv) 是 2020-04-25 至 2020-05-29 的 5,040 条分区小时记录。由各区 GreenhouseClimate.csv 与同一气象站的 Weather.csv 生成。时间戳按 Excel 序列日还原并四舍五入到分钟，按左闭右开小时区间取各列有效读数的均值。每小时每列至少要求 9 个有效样本，缺失不使用未来值回填。
- 目标为 Tair（棚内气温，°C）。历史协变量为 Rhair、VentLee、Ventwind、AssimLight、Tout、Iglob，即相对湿度、两侧开窗、补光、室外温度和全球辐射。所有特征保留源文件数值尺度。
- 前 7 天提供上下文。2020-05-02 至 05-29 每日 00、06、12、18 时起报，预测后续 6 个小时均值。每个分区 112 次起报，测试目标互不重叠。已观测的历史在下一次起报时可以使用。例：06:00 起报时，最后一个已知小时为 [05:00,06:00)，第 1 步为 [06:00,07:00)，第 6 步为 [11:00,12:00)。
- 两组历史分别为 24 小时和 168 小时。模型仅使用过去观测，未传入未来天气、未来控制或未来目标。关闭跨样本学习和上下文上采样，避免不同预测时间的样本相互提供信息。模型使用预训练权重，无本地训练、微调或测试期选参。公开数据可能与基础模型预训练语料重叠，未核实预训练去重。

## 指标口径

[predictions.csv](predictions.csv) 按分区、起报时间、预测时距记录实际值、两种基线与分位数。持续值沿用上一小时棚温，昨日同期使用目标小时往前 24 小时的实测值。后缀 24 和 168 表示历史长度。分位数取 P10、P50、P90。

[metrics.csv](metrics.csv) 中 all 为全部目标的等权统计，1 至 6 对应单个预测时距，其余为各分区统计。点预测采用 P50，报告平均绝对误差和均方根误差。覆盖率为实测落在闭区间 [P10,P90] 内的比例，宽度为上下分位数之差的均值。

[alerts.csv](alerts.csv) 以 28 °C 为演示阈值，起报前一小时均温已超过阈值的窗口不计入。未来 6 小时内至少有一个小时均温超过阈值，记为高温窗口。预测同理。每窗口只计一次。最后一列为命中窗口从起报到首个实际超限小时结束的平均时长，单位为小时，无法精确到首次越线的分钟。持续值在这个定义下不会提前报出新高温。

## 重现实验

在仓库根目录使用 Python 3.13 运行。仅查看回放时使用主项目环境即可。重新推理建议创建独立环境。

```powershell
python -m venv work/chrono
work/chrono/Scripts/python.exe -m pip install -r chronos_wur/requirements.txt
work/chrono/Scripts/python.exe chronos_wur/evaluate.py
```

默认从 Hugging Face 获取 [amazon/chronos-3-mini 的固定版本](https://huggingface.co/amazon/chronos-3-mini/tree/beab35ff4ac40b6a0c1c814cc2911c87af64cc2f)。也可将该版本的 config.json 和 model.safetensors 放入本地目录，传入 `--checkpoint work/chronos-3-mini` 离线运行。发布结果使用 CPU、float32、4 个 PyTorch 线程、batch_size=128。权重 SHA-256 为 `dc42c2b3f18cfac3838af76fc325a54a88ddf44b170268a80f719b133504ca4c`。跨平台可能存在浮点误差。

若要从原始 5 分钟数据开始，先安装 7-Zip 并将 7z 或 7zz 加入 PATH，再运行 `work/chrono/Scripts/python.exe chronos_wur/prepare.py`。它下载并校验官方压缩包，重建 hourly.csv。之后运行 evaluate.py 生成三份结果表，刷新页面即可。
