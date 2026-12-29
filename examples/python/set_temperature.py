"""Turn the chamber on and change the loop 1 set point.

    python set_temperature.py 40.0 COM3

For Modbus TCP, use tcp:// and the IP address in place of COM3. Without a port it
uses the desktop simulator.
"""
import sys

from ezt import EZT

target = float(sys.argv[1])
port = sys.argv[2] if len(sys.argv) > 2 else "tcp://127.0.0.1:5502"

with EZT(port) as chamber:
    high = chamber.read_value(64)
    low = chamber.read_value(65)
    if not low <= target <= high:
        sys.exit("The set point must be between %.1f and %.1f." % (low, high))
    chamber.write_value(60, target)
    chamber.set_bit(22, 0, True)  # chamber event 1 = chamber on
    print("Set point is now", chamber.read_value(60))
