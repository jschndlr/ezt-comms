"""Talk to an EZT-570S or EZT-580S controller over Modbus RTU or Modbus TCP.

Needs Python 3.8 or later. Serial ports also need pyserial:  pip install pyserial

    from ezt import EZT

    with EZT("COM3") as chamber:                  # serial port (Modbus RTU)
        print(chamber.read_value(61))                  # loop 1 process value

    with EZT("tcp://192.168.0.50") as chamber:    # network (Modbus TCP, port 502)
        print(chamber.read_value(61))

    with EZT("tcp://127.0.0.1:5502") as chamber:  # the desktop simulator
        chamber.write_value(60, 40.0)                  # loop 1 set point
"""
import socket
import struct
import time


class EZTError(Exception):
    """The controller refused a request or did not answer correctly."""


EXCEPTIONS = {1: "illegal command", 2: "illegal data address", 3: "illegal data value",
              10: "gateway path unavailable", 11: "gateway got no answer from the controller"}


def crc16(data):
    """Modbus CRC-16 as two bytes, low byte first."""
    crc = 0xFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ 0xA001 if crc & 1 else crc >> 1
    return struct.pack("<H", crc)


class EZT:
    def __init__(self, port, address=1, parity="E", timeout=1.0, retries=2):
        self.address = address  # also the unit ID in Modbus TCP
        self.retries = retries
        self.timeout = timeout
        self._last = 0.0
        self.tcp = None
        if port.startswith("tcp://"):
            host, _, number = port[6:].partition(":")
            self.tcp = (host, int(number or 502))
            self._transaction = 0
            self._socket = None
            return
        import serial

        # The controller is fixed at 9600 baud, 8 data bits, 1 stop bit.
        # Parity must match the controller's User communications screen: "E", "O" or "N".
        if port.startswith(("/dev/pts/", "/dev/ttys")):
            parity = "N"  # the simulator's virtual ports have no parity setting
        self.port = serial.Serial(
            port, baudrate=9600, bytesize=8, parity=parity, stopbits=1, timeout=timeout
        )

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if not self.tcp:
            self.port.close()
        elif self._socket:
            self._socket.close()

    # ---- raw registers

    def read(self, register, count=1):
        """Read 1 to 60 registers. Returns a list of numbers from 0 to 65535."""
        reply = self._ask(struct.pack(">BBHH", self.address, 3, register, count))
        if len(reply) != 3 + 2 * count:
            raise EZTError("the reply has the wrong number of registers")
        return list(struct.unpack(">%dH" % count, reply[3:]))

    def write(self, register, raw):
        """Write one control register."""
        request = struct.pack(">BBHH", self.address, 6, register, raw & 0xFFFF)
        if self._ask(request) != request:
            raise EZTError("the controller did not confirm the write")

    # ---- temperatures and other values with one decimal place

    def read_value(self, register):
        raw = self.read(register)[0]
        return (raw - 65536 if raw > 32767 else raw) / 10

    def write_value(self, register, value):
        self.write(register, round(value * 10))

    def set_bit(self, register, bit, on):
        """Change one bit and leave the others alone, for example an event."""
        current = self.read(register)[0]
        self.write(register, current | 1 << bit if on else current & ~(1 << bit))

    # ---- programs

    def download_program(self, records):
        """Send a program: one header and up to 99 steps, 15 numbers each."""
        self._wait_until_online()
        for index, record in enumerate(records):
            if len(record) != 15:
                raise ValueError("record %d does not have 15 values" % index)
            start = 200 + 15 * index
            request = struct.pack(">BBHHB", self.address, 0x10, start, 15, 30)
            request += struct.pack(">15H", *(v & 0xFFFF for v in record))
            # Never resend a step. If one fails, wait 20 seconds and start over.
            reply = self._ask(request, retries=0)
            if reply != request[:6]:
                raise EZTError("the controller did not confirm step %d" % index)
            time.sleep(1.1)  # the controller needs at least 1 second between steps
        self._wait_until_online()

    def _wait_until_online(self, limit=60):
        end = time.monotonic() + limit
        while self.read(180)[0] != 0:
            if time.monotonic() > end:
                raise EZTError("the controller stayed offline")
            time.sleep(1)

    # ---- messages

    def _ask(self, body, retries=None):
        attempts = 1 + (self.retries if retries is None else retries)
        for attempt in range(attempts):
            try:
                return self._exchange(body)
            except TimeoutError as error:
                if attempt == attempts - 1:
                    raise EZTError(str(error)) from None
                time.sleep(0.5)

    def _exchange(self, body):
        # Leave a gap between messages so the controller can tell them apart.
        time.sleep(max(0.0, self._last + 0.05 - time.monotonic()))
        try:
            reply = self._exchange_tcp(body) if self.tcp else self._exchange_serial(body)
        finally:
            self._last = time.monotonic()
        if reply[0] != body[0] or reply[1] & 0x7F != body[1]:
            raise TimeoutError("the reply was for a different request")
        if reply[1] & 0x80:
            raise EZTError("refused: " + EXCEPTIONS.get(reply[2], "code %d" % reply[2]))
        return reply

    def _exchange_tcp(self, body):
        """Modbus TCP: a 6-byte header in front, and no CRC."""
        self._transaction = self._transaction % 65535 + 1
        try:
            if not self._socket:
                self._socket = socket.create_connection(self.tcp, self.timeout)
            self._socket.sendall(struct.pack(">HHH", self._transaction, 0, len(body)) + body)
            transaction, _, length = struct.unpack(">HHH", self._take_tcp(6))
            reply = self._take_tcp(length)
            if transaction != self._transaction or length < 3:
                raise TimeoutError("the reply was for a different request")
            return reply
        except OSError as error:  # includes timeouts
            if self._socket:
                self._socket.close()
                self._socket = None
            raise TimeoutError("no reply from %s port %d (%s)" % (*self.tcp, error)) from None

    def _take_tcp(self, count):
        data = b""
        while len(data) < count:
            more = self._socket.recv(count - len(data))
            if not more:
                raise ConnectionError("the connection was closed")
            data += more
        return data

    def _exchange_serial(self, body):
        """Modbus RTU: a CRC at the end."""
        self.port.reset_input_buffer()
        self.port.write(body + crc16(body))
        head = self._take(3)
        if head[1] & 0x80:
            size = 5
        elif head[1] == 3:
            size = 5 + head[2]
        else:
            size = 8
        reply = head + self._take(size - 3)
        if crc16(reply[:-2]) != reply[-2:]:
            raise TimeoutError("the reply was damaged (wrong CRC)")
        return reply[:-2]

    def _take(self, count):
        data = self.port.read(count)
        if len(data) < count:
            raise TimeoutError("no reply; check the port, address, parity and cable")
        return data
