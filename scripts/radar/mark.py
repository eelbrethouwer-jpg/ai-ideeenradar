"""Legt na een geslaagde publicatie vast dat de dag is afgehandeld. Gebruik: python -m scripts.radar.mark --state state"""

import argparse
from datetime import datetime, timezone
from pathlib import Path

from .state import mark_success

parser = argparse.ArgumentParser()
parser.add_argument("--state", type=Path, required=True)
args = parser.parse_args()
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
print("geslaagd voor", mark_success(args.state, now))
