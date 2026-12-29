# Simulator source code

Looking for the program itself? [Download it from the website](https://jschndlr.github.io/ezt-comms/simulator.html).

The controller's behavior lives in `docs/assets/ezt-core.js` and `docs/assets/ezt-registers.js`, which the website also uses. This Go program runs those files and adds serial ports, TCP and a local control panel.

To build it, install Go and run this in the `simulator` folder:

    go generate
    go build -o ezt-simulator .

Options:

| Option | Meaning |
| --- | --- |
| `-port COM5` | Open a serial port at startup |
| `-parity even` | `even`, `odd` or `none` |
| `-address 1` | Controller address |
| `-tcp :502` | Answer Modbus TCP on this address only. `:502` lets other computers connect. `off` turns it off. By default it uses ports 502 and 5502 on this computer only. |
| `-pty` | Create a virtual serial port (Mac and Linux) |
| `-panel 127.0.0.1:5700` | Control panel address |
| `-no-browser` | Do not open the control panel |
| `-list` | List the serial ports |

To publish a new version, push a tag such as `v1.0.1`. GitHub builds the downloads and creates the release.
