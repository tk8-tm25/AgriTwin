"""Rebuild the hourly WUR evaluation extract from the official CC0 archive."""
import hashlib
from pathlib import Path
import shutil
import subprocess
from urllib.request import urlretrieve

import pandas as pd

ROOT = Path(__file__).resolve().parent
WORK = ROOT.parent / "work"
URL = "https://data.4tu.nl/file/8b35675d-7549-49cc-a8c3-dedec8d3f23e/12ed099a-41b1-4a1c-a7be-12b588f2e34a"
SHA256 = "b889e9ab1663fe3b8a90a3dab71d4340a6ecd49492532c43784cc82d799708ca"
ZONES = ["AICU", "Automatoes", "Digilog", "IUACAAS", "Reference", "TheAutomators"]


def hourly(path, columns):
    frame = pd.read_csv(path, usecols=["%time", *columns], skipinitialspace=True)
    # Excel serial days are rounded in the source. Restore the 5-minute grid.
    frame.index = pd.to_datetime(frame.pop("%time"), origin="1899-12-30", unit="D").dt.round("min")
    expected = pd.date_range("2020-04-25", "2020-05-30", inclusive="left", freq="5min")
    frame = frame.reindex(expected)[columns]
    groups = frame.resample("h", label="left", closed="left")
    if (groups.count() < 9).any().any():
        raise ValueError(f"Insufficient observations in hourly bin: {path}")
    return groups.mean()


def main():
    WORK.mkdir(exist_ok=True)
    archive = WORK / "wur.7z"
    if not archive.exists():
        urlretrieve(URL, archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise ValueError("WUR archive checksum mismatch")
    folder = WORK / "wur"
    program = shutil.which("7z") or shutil.which("7zz")
    if not program:
        raise RuntimeError("Install 7-Zip to rebuild hourly.csv")
    subprocess.run([program, "x", str(archive), "-o" + str(folder), "-y"], check=True)
    meteo = hourly(folder / "Weather/Weather.csv", ["Tout", "Iglob"])
    records = []
    for zone in ZONES:
        inside = hourly(folder / zone / "GreenhouseClimate.csv",
                        ["Tair", "Rhair", "VentLee", "Ventwind", "AssimLight"])
        records.append(inside.join(meteo).assign(zone=zone))
    pd.concat(records).rename_axis("hour_start").to_csv(
        ROOT / "hourly.csv", float_format="%.6f", lineterminator="\n"
    )


if __name__ == "__main__":
    main()
