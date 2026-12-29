"""Build a ramp/soak program, send it to the controller and, if asked, run it.

    python download_program.py COM3
    python download_program.py COM3 --run

For Modbus TCP, use tcp:// and the IP address in place of COM3. Without a port it
uses the desktop simulator.
"""
import sys

from ezt import EZT

args = [a for a in sys.argv[1:] if a != "--run"]
port = args[0] if args else "tcp://127.0.0.1:5502"

CHAMBER_ON = 1 << 0  # chamber event 1
HUMIDITY_ON = 1 << 1  # chamber event 2


def header(name, steps, soak_bands=(0, 0, 0, 0, 0)):
    text = name[:10].ljust(10).encode("ascii")
    # Two characters per register, first character in the low byte.
    packed = [text[i] | text[i + 1] << 8 for i in range(0, 10, 2)]
    return [0, 0, 0, 0] + packed + [steps] + [round(b * 10) for b in soak_bands]


def step(hours, minutes, seconds, set_points, events=CHAMBER_ON, customer_events=0,
         soak_loops=0, jump_to=0, cycles=0):
    """set_points holds up to five values, one per loop."""
    points = list(set_points) + [0] * (5 - len(set_points))
    return [
        hours,
        minutes << 8 | seconds,
        events,
        customer_events,
        soak_loops,  # bits 0-4: guaranteed soak for loops 1-5
        0,  # wait for loop
        0,  # wait for monitor
        0,  # wait-for set point
        jump_to,
        cycles,
    ] + [round(p * 10) for p in points]


steps = [
    step(0, 30, 0, [85.0]),  # ramp to 85.0 over 30 minutes
    step(1, 0, 0, [85.0], soak_loops=1),  # hold for 1 hour, within the soak band
    step(0, 45, 0, [-40.0]),  # ramp to -40.0 over 45 minutes
    step(1, 0, 0, [-40.0], soak_loops=1, jump_to=1, cycles=4),  # then repeat 4 times
    step(0, 30, 0, [23.0]),  # back to room temperature
]
program = [header("Cycle 1", len(steps), soak_bands=(2.0, 0, 0, 0, 0))] + steps

with EZT(port) as chamber:
    print("Sending", len(steps), "steps...")
    chamber.download_program(program)
    print("Program loaded.")
    if "--run" in sys.argv:
        chamber.write(37, 1)  # start at step 1
        chamber.write(24, 4)  # run
        print("Running step", chamber.read(38)[0])
