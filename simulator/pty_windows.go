package main

import "errors"

func startPTY(*Device) (string, error) {
	return "", errors.New("Windows has no built-in virtual serial ports; use a virtual COM port pair such as com0com, or TCP")
}
