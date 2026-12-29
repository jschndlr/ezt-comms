"""Read loop 1 (normally temperature) once.

    python read_temperature.py COM3
    python read_temperature.py socket://127.0.0.1:5020     (desktop simulator)
"""
import sys

from ezt import EZT

port = sys.argv[1] if len(sys.argv) > 1 else "socket://127.0.0.1:5020"

with EZT(port) as chamber:
    print("Set point:    ", chamber.read_value(60))
    print("Process value:", chamber.read_value(61))
