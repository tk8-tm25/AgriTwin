"""Aggregate additional WUR observations for visualization only."""
import pandas as pd
from prepare import ROOT, WORK, ZONES


def read(source, fields):
    records = pd.read_csv(WORK / "wur" / source, usecols=["%time", *fields], skipinitialspace=True)
    records.index = pd.to_datetime(records.pop("%time"), origin="1899-12-30", unit="D").dt.round("min")
    hourly = records[fields].resample("h")
    return hourly.mean().where(hourly.count() >= 9)


def main():
    index = pd.date_range("2020-04-25", "2020-05-30", inclusive="left", freq="h")
    weather = read("Weather/Weather.csv", ["Rhout", "Windsp"])
    zones = []
    for zone in ZONES:
        climate = read(f"{zone}/GreenhouseClimate.csv", ["CO2air", "Tot_PAR", "EnScr", "PipeLow"])
        roots = read(f"{zone}/GrodanSens.csv", ["WC_slab1", "WC_slab2", "EC_slab1", "EC_slab2",
                                              "t_slab1", "t_slab2"])
        frame = climate.join(weather).join(roots).reindex(index)
        zones.append(frame.assign(zone=zone))
    pd.concat(zones).rename_axis("hour_start").to_csv(
        ROOT / "telemetry.csv", float_format="%.3f", lineterminator="\n"
    )


if __name__ == "__main__":
    main()
