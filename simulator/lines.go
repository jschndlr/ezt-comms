package main

import (
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"go.bug.st/serial"
)

type reply struct {
	Response []int `json:"response"`
	Delay    int   `json:"delay"`
}

var lineNumber atomic.Int64

// quiet is how long a line must be silent before a partial message is dropped.
// Real Modbus uses 3.5 characters (about 4 ms); USB adapters and virtual ports
// deliver bytes in bursts, so this is longer.
const quiet = 50 * time.Millisecond

// answerer turns bytes from a line into replies. It gets no bytes when the line
// has gone quiet after some.
type answerer func(line int64, data []byte) ([]reply, error)

func (d *Device) answer(line int64, data []byte) (out []reply, err error) {
	name := "push"
	if len(data) == 0 {
		name = "flush"
	}
	err = d.do(name, map[string]any{"line": line, "bytes": toInts(data)}, &out)
	return
}

// serve answers requests on one serial line until it closes. Reads must return
// (0, nil) when the line is quiet.
func serve(d *Device, conn io.ReadWriter, answer answerer) error {
	line := lineNumber.Add(1)
	defer d.do("close", map[string]any{"line": line}, nil)
	buf := make([]byte, 512)
	pending := false
	for {
		n, err := conn.Read(buf)
		if err != nil {
			return err
		}
		if n == 0 && !pending {
			continue
		}
		pending = n > 0
		replies, err := answer(line, buf[:n])
		if err != nil {
			return err
		}
		for _, r := range replies {
			// 5 ms covers the 3.5 character gap between messages at 9600 baud.
			time.Sleep(5*time.Millisecond + time.Duration(r.Delay)*time.Millisecond)
			if _, err := conn.Write(toBytes(r.Response)); err != nil {
				return err
			}
		}
	}
}

func toInts(b []byte) []int {
	out := make([]int, len(b))
	for i, v := range b {
		out[i] = int(v)
	}
	return out
}

func toBytes(v []int) []byte {
	out := make([]byte, len(v))
	for i, n := range v {
		out[i] = byte(n)
	}
	return out
}

// readTCPMessage reads one Modbus TCP message: a 6-byte header that ends in
// the length of the rest.
func readTCPMessage(r io.Reader) ([]byte, error) {
	msg := make([]byte, 6, 260)
	if _, err := io.ReadFull(r, msg); err != nil {
		return nil, err
	}
	n := int(msg[4])<<8 | int(msg[5])
	if msg[2] != 0 || msg[3] != 0 || n < 2 || n > 254 {
		return nil, errors.New("not a Modbus TCP message")
	}
	msg = msg[:6+n]
	_, err := io.ReadFull(r, msg[6:])
	return msg, err
}

func serveTCP(d *Device, l net.Listener) {
	for {
		c, err := l.Accept()
		if err != nil {
			return
		}
		from := c.RemoteAddr().String()
		d.note("info", "Modbus TCP connection from "+from+".")
		go func() {
			defer c.Close()
			for {
				msg, err := readTCPMessage(c)
				if err != nil {
					if errors.Is(err, io.EOF) || errors.Is(err, net.ErrClosed) {
						d.note("info", "Modbus TCP connection from "+from+" closed.")
					} else {
						d.note("warn", "Modbus TCP connection from "+from+" closed: "+err.Error()+".")
					}
					return
				}
				var r reply
				if err := d.do("tcp", map[string]any{"bytes": toInts(msg)}, &r); err != nil {
					d.note("warn", err.Error())
					return
				}
				if r.Response == nil {
					continue
				}
				time.Sleep(time.Duration(r.Delay) * time.Millisecond)
				if _, err := c.Write(toBytes(r.Response)); err != nil {
					return
				}
			}
		}()
	}
}

// Client talks to a real controller over Modbus TCP. It keeps one connection
// open and sends one request at a time.
type Client struct {
	mu      sync.Mutex
	addr    string
	conn    net.Conn
	timeout time.Duration
}

func (t *Client) exchange(addr string, request []byte) ([]byte, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.conn != nil && t.addr != addr {
		t.drop()
	}
	reused := t.conn != nil
	for {
		if t.conn == nil {
			c, err := net.DialTimeout("tcp", addr, t.timeout)
			if err != nil {
				return nil, fmt.Errorf("could not connect to %s: %w", addr, err)
			}
			t.conn, t.addr = c, addr
		}
		_ = t.conn.SetDeadline(time.Now().Add(t.timeout))
		_, err := t.conn.Write(request)
		var msg []byte
		if err == nil {
			msg, err = readTCPMessage(t.conn)
		}
		if err == nil && (msg[0] != request[0] || msg[1] != request[1]) {
			err = errors.New("the reply was for a different request")
		}
		if err == nil {
			return msg, nil
		}
		t.drop()
		var ne net.Error
		if errors.As(err, &ne) && ne.Timeout() {
			return nil, fmt.Errorf("connected, but no reply within %v. Check the unit ID", t.timeout)
		}
		// The controller may have closed an idle connection. Only a read is
		// safe to repeat: a write might already have been carried out.
		if reused && request[7] == 3 {
			reused = false
			continue
		}
		return nil, err
	}
}

func (t *Client) close() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.drop()
}

func (t *Client) drop() {
	if t.conn != nil {
		_ = t.conn.Close()
		t.conn = nil
	}
}

// SerialLine is a serial port that the simulator or the bridge answers on.
type SerialLine struct {
	answer answerer
	mu     sync.Mutex
	dev    *Device
	port   serial.Port
	name   string
	parity string
}

func (s *SerialLine) status() (string, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.name, s.parity
}

func (s *SerialLine) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.port != nil {
		_ = s.port.Close()
		s.dev.note("info", "Closed "+s.name+".")
		s.port, s.name = nil, ""
	}
}

func (s *SerialLine) open(name, parity string) error {
	p, ok := map[string]serial.Parity{"even": serial.EvenParity, "odd": serial.OddParity, "none": serial.NoParity}[parity]
	if !ok {
		return fmt.Errorf("parity must be even, odd or none")
	}
	s.close()
	port, err := serial.Open(name, &serial.Mode{BaudRate: 9600, DataBits: 8, Parity: p, StopBits: serial.OneStopBit})
	if err != nil {
		return fmt.Errorf("could not open %s: %w", name, err)
	}
	if err := port.SetReadTimeout(quiet); err != nil {
		_ = port.Close()
		return err
	}
	s.mu.Lock()
	s.port, s.name, s.parity = port, name, parity
	s.mu.Unlock()
	s.dev.note("info", fmt.Sprintf("Listening on %s: 9600 baud, 8 data bits, %s parity, 1 stop bit.", name, parity))
	go func() {
		err := serve(s.dev, port, s.answer)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.port == port { // not closed on purpose
			_ = port.Close()
			s.dev.note("warn", fmt.Sprintf("Lost %s: %v", name, err))
			s.port, s.name = nil, ""
		}
	}()
	return nil
}
