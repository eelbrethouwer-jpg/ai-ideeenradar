"""Beslist in de workflow of een geplande run moet draaien (inhaalstrategie). Gebruik: python -m scripts.radar.guard --state state --event schedule"""

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

from .state import StateError, load_state, should_run

parser = argparse.ArgumentParser()
parser.add_argument("--state", type=Path, required=True)
parser.add_argument("--event", required=True)
parser.add_argument("--first-install", action="store_true")
args = parser.parse_args()
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
try:
    _, meta, _ = load_state(args.state, first_install=args.first_install)
except StateError as error:
    # Bij een onbruikbare staat niet overslaan: de run moet juist zichtbaar falen (en dus ingehaald/onderzocht worden).
    print(f"staat niet bruikbaar ({error.kind}); run wordt gestart zodat de fout zichtbaar is", file=sys.stderr)
    print("run=true")
    sys.exit(0)
run, reason = should_run(meta, now, args.event)
print(reason, file=sys.stderr)
print("run=true" if run else "run=false")
