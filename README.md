# EZT-570S and EZT-580S communications

Everything you need to connect your own software to a CSZ EZT-570S or EZT-580S chamber controller.

## **[➜ Open the website](https://jschndlr.github.io/ezt-comms/)**

The website is the easiest way to use this project. You do not need a GitHub account.

[![The website's home page, showing a temperature being read from a simulated controller](docs/assets/home.png)](https://jschndlr.github.io/ezt-comms/)

## What are you looking for?

| I want to… | Go to |
| --- | --- |
| Connect a computer to my controller | [Get connected](https://jschndlr.github.io/ezt-comms/connect.html) |
| Use Ethernet (Modbus TCP), or connect EZ-View to it | [Modbus TCP](https://jschndlr.github.io/ezt-comms/modbus-tcp.html) |
| Write software before I have a chamber | [Simulator](https://jschndlr.github.io/ezt-comms/simulator.html) |
| Check that my connection works | [Serial tools](https://jschndlr.github.io/ezt-comms/tools.html) |
| Find a register number | [Registers](https://jschndlr.github.io/ezt-comms/registers.html) |
| Send a ramp/soak program | [Programs](https://jschndlr.github.io/ezt-comms/programs.html) |
| Copy example code | [Examples](https://jschndlr.github.io/ezt-comms/examples.html) |
| Get an answer to a question | [FAQ](https://jschndlr.github.io/ezt-comms/faq.html) |

## Download the simulator

The simulator acts like a controller, so your software has something to talk to. It answers on serial ports and over Modbus TCP.

- **[Download for Windows](https://github.com/jschndlr/ezt-comms/releases/latest/download/ezt-simulator-windows.exe)**
- [Download for Mac](https://github.com/jschndlr/ezt-comms/releases/latest/download/ezt-simulator-mac)
- [Download for Linux](https://github.com/jschndlr/ezt-comms/releases/latest/download/ezt-simulator-linux)

Then follow the [simulator instructions](https://jschndlr.github.io/ezt-comms/simulator.html).

## The basics

| Setting | Value |
| --- | --- |
| Protocol | Modbus RTU on a serial port, or Modbus TCP over Ethernet |
| Serial speed | 9600 baud, 8 data bits, 1 stop bit |
| Parity | Even, unless changed on the controller |
| Controller address | 1, unless changed on the controller |
| Serial cable | RS-232 with a null-modem cable, or RS-485 |
| Modbus TCP | Port 502. The unit ID is the controller address. Some controllers need a converter. |

| Register | What it is |
| --- | --- |
| 60 | Loop 1 set point (normally temperature) |
| 61 | Loop 1 process value |
| 72 | Loop 2 set point (normally humidity) |
| 73 | Loop 2 process value |

Values have one implied decimal place, so 236 means 23.6.

To read the loop 1 process value from controller 1, send `01 03 00 3D 00 01 15 C6`. If the chamber is at 23.6, it answers `01 03 02 00 EC B9 C9`.

## Need help?

[Ask a question here](https://github.com/jschndlr/ezt-comms/issues/new). This needs a free GitHub account, and posts are public, so leave out names and serial numbers.

## About the files above

You only need these if you want the source code. To get everything at once, choose the green **Code** button near the top of this page, then **Download ZIP**.

| Folder | Contents |
| --- | --- |
| `docs` | The website |
| `examples` | Python, C# and C examples |
| `simulator` | Source code of the downloadable simulator |
| `tests` | Automatic checks |

Register details come from the CSZ [EZT-570S User Communication Reference Manual, Rev C](https://www.cszindustrial.com/portals/1/pdf/EZT570S_User_Communication_Reference_Manual_Revc.pdf). If anything here disagrees with your controller's manual, follow the manual.
