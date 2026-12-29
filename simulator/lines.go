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

// serve answers requests on one connection until it closes. Reads must return
// (0, nil) or a timeout error when the line is quiet.
func serve(d *Device, conn io.ReadWriter) error {
	line := lineNumber.Add(1)
	defer d.do("close", map[string]any{"line": line}, nil)
	buf := make([]byte, 512)
	pending := false
	for {
		n, err := conn.Read(buf)
		var ne net.Error
		if err != nil && !(errors.As(err, &ne) && ne.Timeout()) {
			return err
		}
		var replies []reply
		if n > 0 {
			pending = true
			bytes := make([]int, n)
			for i, b := range buf[:n] {
				bytes[i] = int(b)
			}
			err = d.do("push", map[string]any{"line": line, "bytes": bytes}, &replies)
		} else if pending {
			pending = false
			err = d.do("flush", map[string]any{"line": line}, &replies)
		} else {
			continue
		}
		if err != nil {
			return err
		}
		for _, r := range replies {
			// 5 ms covers the 3.5 character gap between messages at 9600 baud.
			time.Sleep(5*time.Millisecond + time.Duration(r.Delay)*time.Millisecond)
			out := make([]byte, len(r.Response))
			for i, b := range r.Response {
				out[i] = byte(b)
			}
			if _, err := conn.Write(out); err != nil {
				return err
			}
		}
	}
}

type tcpLine struct{ net.Conn }

func (c tcpLine) Read(p []byte) (int, error) {
	_ = c.SetReadDeadline(time.Now().Add(quiet))
	return c.Conn.Read(p)
}

func serveTCP(d *Device, l net.Listener) {
	for {
		c, err := l.Accept()
		if err != nil {
			return
		}
		d.note("info", "Program connected over TCP from "+c.RemoteAddr().String()+".")
		go func() {
			defer c.Close()
			_ = serve(d, tcpLine{c})
			d.note("info", "TCP connection from "+c.RemoteAddr().String()+" closed.")
		}()
	}
}

// SerialLine is the one serial port the simulator may hold open.
type SerialLine struct {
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
		err := serve(s.dev, port)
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
