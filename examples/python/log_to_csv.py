"""Log loops 1 and 2 to a CSV file until you press Ctrl+C.

    python log_to_csv.py chamber.csv COM3

For Modbus TCP, use tcp:// and the IP address in place of COM3. Without a port it
uses the desktop simulator.
"""
import csv
import sys
import time
from datetime import datetime

from ezt import EZT, EZTError

filename = sys.argv[1] if len(sys.argv) > 1 else "chamber.csv"
port = sys.argv[2] if len(sys.argv) > 2 else "tcp://127.0.0.1:5502"


def tenths(raw):
    return (raw - 65536 if raw > 32767 else raw) / 10


with EZT(port) as chamber, open(filename, "a", newline="") as file:
    writer = csv.writer(file)
    if file.tell() == 0:
        writer.writerow(["time", "loop 1 SP", "loop 1 PV", "loop 2 SP", "loop 2 PV"])
    print("Logging to", filename, "- press Ctrl+C to stop.")
    try:
        while True:
            try:
                # One read of 14 registers is faster than four separate reads.
                block = chamber.read(60, 14)
                row = [tenths(block[i]) for i in (0, 1, 12, 13)]
                writer.writerow([datetime.now().isoformat(timespec="seconds")] + row)
                file.flush()
                print(*row, sep="\t")
            except EZTError as error:
                print("Missed a reading:", error)
            time.sleep(5)
    except KeyboardInterrupt:
        pass
