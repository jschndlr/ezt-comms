// EZT simulator: behaves like an EZT-570S or EZT-580S controller so software
// can be written and tested without a chamber.
package main

import (
	"bufio"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
)

var version = "dev"

func openBrowser(url string) {
	switch runtime.GOOS {
	case "windows":
		_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		_ = exec.Command("open", url).Start()
	default:
		_ = exec.Command("xdg-open", url).Start()
	}
}

// fail keeps the window open on Windows, where a double-clicked program would
// otherwise vanish before the message can be read.
func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	if runtime.GOOS == "windows" {
		fmt.Fprintln(os.Stderr, "Press Enter to close.")
		_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
	}
	os.Exit(1)
}

func main() {
	port := flag.String("port", "", "serial port to answer on, such as COM5 or /dev/ttyUSB0")
	parity := flag.String("parity", "even", "serial parity: even, odd or none")
	address := flag.Int("address", 1, "controller address, 1 to 247")
	tcp := flag.String("tcp", "127.0.0.1:5020", "answer Modbus RTU messages on this TCP address; empty turns it off")
	virtual := flag.Bool("pty", false, "create a virtual serial port (Mac and Linux)")
	panelAddr := flag.String("panel", "127.0.0.1:5700", "address of the control panel")
	noBrowser := flag.Bool("no-browser", false, "do not open the control panel in a browser")
	list := flag.Bool("list", false, "list the serial ports on this computer and exit")
	showVersion := flag.Bool("version", false, "print the version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}
	if *list {
		for _, p := range listPorts() {
			fmt.Println(p)
		}
		return
	}
	if *address < 1 || *address > 247 {
		fail("The address must be 1 to 247.")
	}

	d, err := newDevice(*address)
	if err != nil {
		fail("Could not start the simulator: %v", err)
	}
	fmt.Println("EZT-570S / EZT-580S simulator", version)

	l, err := net.Listen("tcp", *panelAddr)
	if err != nil {
		fail("Could not open the control panel on %s. Is the simulator already running?\n%v", *panelAddr, err)
	}
	st := status{Desktop: true, Version: version}
	if *tcp != "" {
		t, err := net.Listen("tcp", *tcp)
		if err != nil {
			fail("Could not listen on TCP %s: %v\nUse -tcp to choose another port.", *tcp, err)
		}
		st.TCP = t.Addr().String()
		go serveTCP(d, t)
		d.note("info", "Answering Modbus RTU messages on TCP "+st.TCP+".")
	}
	if *virtual {
		if st.PTY, err = startPTY(d); err != nil {
			fail("Could not create a virtual serial port: %v", err)
		}
	}
	s := &SerialLine{dev: d, parity: *parity}
	if *port != "" {
		if err := s.open(*port, *parity); err != nil {
			fail("%v", err)
		}
	}
	go d.runClock()

	url := "http://" + l.Addr().String()
	fmt.Println("Control panel:", url)
	fmt.Println("Leave this window open. Close it, or press Ctrl+C, to stop.")
	if !*noBrowser {
		openBrowser(url)
	}
	fail("%v", http.Serve(l, panel(d, s, st)))
}
