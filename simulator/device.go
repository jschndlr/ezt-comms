package main

import (
	"embed"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"github.com/dop251/goja"
)

//go:generate go run ./copyassets

//go:embed web/index.html web/shared/*
var web embed.FS

// Device runs the shared JavaScript controller model. The website uses the
// same files, so both simulators give the same answers.
type Device struct {
	mu   sync.Mutex
	vm   *goja.Runtime
	call goja.Callable
}

// bridge exchanges JSON text so Go never has to hold on to JavaScript objects.
const bridge = `(function () {
  var dev = null, lines = {};
  return function (name, json) {
    var a = JSON.parse(json);
    if (name === 'start') { dev = new EZT.Device({ address: a.address }); return 'null'; }
    if (name === 'push' || name === 'flush') {
      var line = lines[a.line] || (lines[a.line] = new EZT.Assembler());
      var frames = name === 'push' ? line.push(a.bytes) : line.flush();
      return JSON.stringify(frames.map(function (f) { return dev.handle(f); }).filter(function (r) { return r.response; }));
    }
    if (name === 'split' || name === 'splitEnd') { // whole messages, not answered, for the bridge
      var other = lines[a.line] || (lines[a.line] = new EZT.Assembler());
      return JSON.stringify((name === 'split' ? other.push(a.bytes) : other.flush()).filter(EZT.crcOk));
    }
    if (name === 'tcp') return JSON.stringify(dev.handleTcp(a.bytes));
    if (name === 'close') { delete lines[a.line]; return 'null'; }
    if (name === 'tick') { dev.tick(a.seconds); return 'null'; }
    if (name === 'note') { dev.note(a.level, a.text); return 'null'; }
    if (name === 'snapshot') return JSON.stringify(dev.snapshot(a.since));
    if (name === 'action') { dev.action(a.name, a.args); return 'null'; }
    throw new Error('unknown call ' + name);
  };
})()`

func newDevice(address int) (*Device, error) {
	d := &Device{vm: goja.New()}
	for _, name := range []string{"ezt-registers.js", "ezt-core.js"} {
		src, err := web.ReadFile("web/shared/" + name)
		if err != nil {
			return nil, err
		}
		if _, err := d.vm.RunScript(name, string(src)); err != nil {
			return nil, err
		}
	}
	v, err := d.vm.RunString(bridge)
	if err != nil {
		return nil, err
	}
	d.call, _ = goja.AssertFunction(v)
	if err := d.do("start", map[string]any{"address": address}, nil); err != nil {
		return nil, err
	}
	return d, nil
}

func (d *Device) do(name string, args, out any) error {
	in, err := json.Marshal(args)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	v, err := d.call(goja.Undefined(), d.vm.ToValue(name), d.vm.ToValue(string(in)))
	if err != nil {
		if ex, ok := err.(*goja.Exception); ok {
			if o, ok := ex.Value().(*goja.Object); ok {
				return fmt.Errorf("%s", o.Get("message").String())
			}
		}
		return err
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal([]byte(v.String()), out)
}

func (d *Device) note(level, text string) {
	fmt.Println(text)
	_ = d.do("note", map[string]any{"level": level, "text": text}, nil)
}

// runClock moves the simulated chamber on five times a second.
func (d *Device) runClock() {
	last := time.Now()
	for now := range time.Tick(200 * time.Millisecond) {
		if err := d.do("tick", map[string]any{"seconds": now.Sub(last).Seconds()}, nil); err != nil {
			fmt.Println("Simulator error:", err)
		}
		last = now
	}
}
