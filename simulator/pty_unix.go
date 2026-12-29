//go:build !windows

package main

import (
	"fmt"
	"os"
	"time"

	"github.com/creack/pty"
	"golang.org/x/term"
)

type ptyLine struct {
	chunks chan []byte
	f      *os.File
	rest   []byte
}

func (p *ptyLine) Read(b []byte) (int, error) {
	if len(p.rest) == 0 {
		select {
		case c, ok := <-p.chunks:
			if !ok {
				return 0, os.ErrClosed
			}
			p.rest = c
		case <-time.After(quiet):
			return 0, nil
		}
	}
	n := copy(b, p.rest)
	p.rest = p.rest[n:]
	return n, nil
}
func (p *ptyLine) Write(b []byte) (int, error) { return p.f.Write(b) }

// startPTY makes a virtual serial port that other programs can open by name.
func startPTY(d *Device) (string, error) {
	master, slave, err := pty.Open()
	if err != nil {
		return "", err
	}
	// Keep slave open so the port survives when a client disconnects, and turn
	// off echo and line editing.
	if _, err := term.MakeRaw(int(slave.Fd())); err != nil {
		return "", err
	}
	line := &ptyLine{chunks: make(chan []byte, 16), f: master}
	go func() {
		defer close(line.chunks)
		defer slave.Close()
		for {
			buf := make([]byte, 512)
			n, err := master.Read(buf)
			if err != nil {
				return
			}
			line.chunks <- buf[:n]
		}
	}()
	go func() { fmt.Println("Virtual port closed:", serve(d, line, d.answer)) }()
	d.note("info", "Virtual serial port ready: "+slave.Name())
	return slave.Name(), nil
}
