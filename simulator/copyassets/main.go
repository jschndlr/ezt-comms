// Command copyassets copies the shared simulator files from the website into
// this folder so they can be built into the program. Run it with: go generate
package main

import (
	"log"
	"os"
	"path/filepath"
)

func main() {
	for _, name := range []string{"ezt-registers.js", "ezt-core.js", "rw-tool.js", "sim-panel.js", "site.css"} {
		data, err := os.ReadFile(filepath.Join("..", "docs", "assets", name))
		if err != nil {
			log.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join("web", "shared", name), data, 0o644); err != nil {
			log.Fatal(err)
		}
	}
}
