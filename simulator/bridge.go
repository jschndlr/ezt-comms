package main

import (
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Route sends requests for one serial address to one controller on the network.
type Route struct {
	Address int    `json:"address"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
	Unit    int    `json:"unit"`
	Replies int    `json:"replies"`
	Missed  int    `json:"missed"`
	Error   string `json:"error"`
	client  *Client
}

// Bridge lets software that only knows Modbus RTU on a COM port, such as
// EZ-View, reach controllers that speak Modbus TCP.
type Bridge struct {
	dev         *Device
	mu          sync.Mutex
	transaction uint16
	routes      []*Route
}

func (b *Bridge) setRoutes(routes []*Route) error {
	seen := map[int]bool{}
	for _, r := range routes {
		r.Host = strings.TrimSpace(r.Host)
		switch {
		case r.Address < 1 || r.Address > 247:
			return fmt.Errorf("serial address %d is not from 1 to 247", r.Address)
		case seen[r.Address]:
			return fmt.Errorf("serial address %d is listed twice", r.Address)
		case r.Host == "":
			return fmt.Errorf("enter an IP address for serial address %d", r.Address)
		case r.Port < 1 || r.Port > 65535:
			return fmt.Errorf("port %d is not from 1 to 65535", r.Port)
		case r.Unit < 0 || r.Unit > 255:
			return fmt.Errorf("unit ID %d is not from 0 to 255", r.Unit)
		}
		seen[r.Address] = true
		// EZ-View gives up after 1 second, so an answer later than that would
		// be mistaken for the answer to its next question.
		r.client = &Client{timeout: 800 * time.Millisecond}
		r.Replies, r.Missed, r.Error = 0, 0, ""
	}
	b.mu.Lock()
	old := b.routes
	b.routes = routes
	b.mu.Unlock()
	for _, r := range old {
		r.client.close()
	}
	return nil
}

func (b *Bridge) snapshot() []Route {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := []Route{}
	for _, r := range b.routes {
		out = append(out, *r)
	}
	return out
}

func (b *Bridge) answer(line int64, data []byte) ([]reply, error) {
	name := "split"
	if len(data) == 0 {
		name = "splitEnd"
	}
	var frames [][]int
	if err := b.dev.do(name, map[string]any{"line": line, "bytes": toInts(data)}, &frames); err != nil {
		return nil, err
	}
	var out []reply
	for _, f := range frames {
		if r := b.forward(toBytes(f)); r != nil {
			out = append(out, reply{Response: toInts(r)})
		}
	}
	return out, nil
}

// forward sends one RTU request on and returns the RTU reply. Like a serial
// line, it returns nothing when the controller does not answer.
func (b *Bridge) forward(rtu []byte) []byte {
	b.mu.Lock()
	var route *Route
	for _, r := range b.routes {
		if r.Address == int(rtu[0]) {
			route = r
		}
	}
	b.transaction++
	id := b.transaction
	b.mu.Unlock()
	if route == nil {
		return nil
	}
	pdu := rtu[1 : len(rtu)-2]
	request := append([]byte{byte(id >> 8), byte(id), 0, 0, 0, byte(len(pdu) + 1), byte(route.Unit)}, pdu...)
	msg, err := route.client.exchange(net.JoinHostPort(route.Host, strconv.Itoa(route.Port)), request)
	b.mu.Lock()
	defer b.mu.Unlock()
	if err != nil {
		route.Missed++
		route.Error = err.Error()
		return nil
	}
	route.Replies++
	route.Error = ""
	return addCRC(append([]byte{rtu[0]}, msg[7:]...))
}

func addCRC(b []byte) []byte {
	crc := uint16(0xFFFF)
	for _, v := range b {
		crc ^= uint16(v)
		for range 8 {
			if crc&1 != 0 {
				crc = crc>>1 ^ 0xA001
			} else {
				crc >>= 1
			}
		}
	}
	return append(b, byte(crc), byte(crc>>8))
}
