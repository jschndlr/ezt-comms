package main

import (
	"encoding/json"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"sort"
	"strconv"
	"time"

	"go.bug.st/serial"
)

type status struct {
	Desktop bool     `json:"desktop"`
	Version string   `json:"version"`
	TCP     []string `json:"tcp"`
	PTY     string   `json:"pty"`
	Port    string   `json:"port"`
	Parity  string   `json:"parity"`
	Ports   []string `json:"ports"`
	Bridge  struct {
		Port   string  `json:"port"`
		Parity string  `json:"parity"`
		Routes []Route `json:"routes"`
	} `json:"bridge"`
}

func listPorts() []string {
	ports, err := serial.GetPortsList()
	if err != nil || ports == nil {
		return []string{}
	}
	sort.Strings(ports)
	return ports
}

// localOnly rejects requests that a website open in the same browser could
// make: the Host must be this computer and changes must be sent as JSON.
func localOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		if host != "localhost" && host != "127.0.0.1" {
			http.Error(w, "Open the control panel on this computer.", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet {
			if t, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); t != "application/json" {
				http.Error(w, "JSON only", http.StatusUnsupportedMediaType)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func panel(d *Device, s, bridgeLine *SerialLine, b *Bridge, base status) http.Handler {
	mux := http.NewServeMux()
	files, _ := fs.Sub(web, "web")
	mux.Handle("GET /", http.FileServerFS(files))
	send := func(w http.ResponseWriter, v any) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("GET /api/state", func(w http.ResponseWriter, r *http.Request) {
		since, _ := strconv.Atoi(r.URL.Query().Get("since"))
		var snap map[string]any
		if err := d.do("snapshot", map[string]any{"since": since}, &snap); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		send(w, snap)
	})
	mux.HandleFunc("GET /api/connection", func(w http.ResponseWriter, _ *http.Request) {
		st := base
		st.Ports = listPorts()
		st.Port, st.Parity = s.status()
		st.Bridge.Port, st.Bridge.Parity = bridgeLine.status()
		st.Bridge.Routes = b.snapshot()
		send(w, st)
	})
	tester := &Client{timeout: 2 * time.Second}
	mux.HandleFunc("POST /api/exchange", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Host  string `json:"host"`
			Port  int    `json:"port"`
			Bytes []int  `json:"bytes"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil || req.Host == "" || len(req.Bytes) < 8 {
			send(w, map[string]string{"error": "Enter the controller's IP address."})
			return
		}
		msg, err := tester.exchange(net.JoinHostPort(req.Host, strconv.Itoa(req.Port)), toBytes(req.Bytes))
		if err != nil {
			send(w, map[string]string{"error": err.Error() + "."})
			return
		}
		send(w, map[string]any{"bytes": toInts(msg)})
	})
	mux.HandleFunc("POST /api/bridge", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Port   string   `json:"port"`
			Parity string   `json:"parity"`
			Routes []*Route `json:"routes"`
		}
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req)
		if err == nil {
			bridgeLine.close()
			if req.Port != "" {
				if err = b.setRoutes(req.Routes); err == nil {
					err = bridgeLine.open(req.Port, req.Parity)
				}
			}
		}
		if err != nil {
			send(w, map[string]string{"error": err.Error() + "."})
			return
		}
		send(w, map[string]bool{"ok": true})
	})
	mux.HandleFunc("POST /api/action", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Name string         `json:"name"`
			Args map[string]any `json:"args"`
		}
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req)
		if err == nil {
			switch req.Name {
			case "openPort":
				port, _ := req.Args["port"].(string)
				parity, _ := req.Args["parity"].(string)
				err = s.open(port, parity)
			case "closePort":
				s.close()
			default:
				err = d.do("action", map[string]any{"name": req.Name, "args": req.Args}, nil)
			}
		}
		if err != nil {
			send(w, map[string]string{"error": err.Error()})
			return
		}
		send(w, map[string]bool{"ok": true})
	})
	return localOnly(mux)
}
