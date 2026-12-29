"""Runs the Python examples' EZT class against a built simulator.

    python tests/test_simulator.py path/to/ezt-simulator
"""
import json
import os
import select
import struct
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "examples", "python"))
from ezt import EZT, EZTError, crc16  # noqa: E402

PORT = "tcp://127.0.0.1:5502"


def post(path, **body):
    body = json.dumps(body).encode()
    request = urllib.request.Request("http://127.0.0.1:5700/api/" + path, body, {"Content-Type": "application/json"})
    answer = json.load(urllib.request.urlopen(request))
    assert answer.get("ok"), answer


def action(name, **args):
    post("action", name=name, args=args)


def refused(call, text):
    try:
        call()
    except EZTError as error:
        assert text in str(error), error
    else:
        raise AssertionError("expected: " + text)


def check(port):
    with EZT(port) as chamber:
        assert len(chamber.read(0, 60)) == 60
        chamber.write_value(60, -40.0)
        assert chamber.read_value(60) == -40.0
        chamber.write_value(60, 23.0)
        refused(lambda: chamber.write(61, 1), "illegal data address")
        refused(lambda: chamber.write(24, 32), "illegal data value")
        action("faults", mode="silent", every=2, delay=0)  # retries hide a lost reply
        for _ in range(3):
            assert chamber.read_value(60) == 23.0
        action("faults", mode="none", every=1, delay=0)


simulator = subprocess.Popen([os.path.abspath(sys.argv[1]), "-no-browser"] + sys.argv[2:], stdout=subprocess.PIPE, text=True)
try:
    virtual = None
    for line in simulator.stdout:
        print(line, end="")
        if "Virtual serial port ready" in line:
            virtual = line.split()[-1]
        if "Control panel" in line:
            break
    time.sleep(0.5)
    for port in filter(None, [PORT, virtual]):
        check(port)
        print("Passed on", port)
    if virtual:  # Mac and Linux: a serial client through the bridge to Modbus TCP
        import pty
        import tty

        master, slave = pty.openpty()
        tty.setraw(slave)
        post("bridge", port=os.ttyname(slave), parity="none", routes=[{"address": 7, "host": "127.0.0.1", "port": 5502, "unit": 1}])
        client = os.fdopen(master, "r+b", buffering=0)
        for request, size in ((struct.pack(">BBHH", 7, 3, 60, 2), 9), (struct.pack(">BBHH", 7, 6, 60, 250), 8)):
            client.write(request + crc16(request))
            reply = b""
            while len(reply) < size:
                assert select.select([master], [], [], 3)[0], "no reply through the bridge"
                reply += client.read(64)
            assert reply[0] == 7 and crc16(reply[:-2]) == reply[-2:], reply
        with EZT(PORT) as chamber:
            assert chamber.read_value(60) == 25.0
        post("bridge", port="")
        print("Passed through the bridge")
    scripts = os.path.join(ROOT, "examples", "python")
    for script in (["read_temperature.py"], ["set_temperature.py", "30"], ["download_program.py", PORT, "--run"]):
        subprocess.run([sys.executable] + script, cwd=scripts, check=True)
    if "CSHARP" in os.environ:
        subprocess.run(["dotnet", "run"], cwd=os.path.join(ROOT, "examples", "csharp"), check=True)
finally:
    simulator.kill()
print("All passed")
