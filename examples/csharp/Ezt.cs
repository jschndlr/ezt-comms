using System.IO.Ports;
using System.Net.Sockets;

/// <summary>The controller refused a request or did not answer correctly.</summary>
public class EztException : Exception
{
    public EztException(string message) : base(message) { }
}

/// <summary>Talks to an EZT-570S or EZT-580S controller over Modbus RTU or Modbus TCP.</summary>
public sealed class Ezt : IDisposable
{
    private readonly byte _address;
    private readonly Stream _stream;
    private readonly IDisposable _owner;
    private readonly Action _clearInput;
    private readonly bool _tcp;
    private ushort _transaction;

    /// <param name="port">"COM3" for a serial port, "tcp:192.168.0.50" for Modbus TCP, or "tcp:127.0.0.1:5502" for the desktop simulator.</param>
    /// <param name="address">Controller address. In Modbus TCP it is sent as the unit ID.</param>
    /// <param name="parity">Must match the controller's User communications screen. Even is the default.</param>
    public Ezt(string port, byte address = 1, Parity parity = Parity.Even)
    {
        _address = address;
        if (port.StartsWith("tcp:"))
        {
            var parts = port.Split(':');
            _tcp = true;
            var client = new TcpClient(parts[1], parts.Length > 2 ? int.Parse(parts[2]) : 502) { ReceiveTimeout = 1000 };
            _owner = client;
            _stream = client.GetStream();
            _clearInput = () => { while (client.Available > 0) _stream.ReadByte(); };
        }
        else
        {
            // The controller is fixed at 9600 baud, 8 data bits, 1 stop bit.
            var serial = new SerialPort(port, 9600, parity, 8, StopBits.One) { ReadTimeout = 1000, WriteTimeout = 1000 };
            serial.Open();
            _owner = serial;
            _stream = serial.BaseStream;
            _stream.ReadTimeout = 1000;
            _clearInput = serial.DiscardInBuffer;
        }
    }

    public void Dispose() => _owner.Dispose();

    /// <summary>Read 1 to 60 registers.</summary>
    public ushort[] Read(int register, int count = 1)
    {
        var reply = Exchange(new byte[] { _address, 3, High(register), Low(register), High(count), Low(count) });
        if (reply[2] != count * 2) throw new EztException("The reply has the wrong number of registers.");
        var values = new ushort[count];
        for (var i = 0; i < count; i++) values[i] = (ushort)(reply[3 + 2 * i] << 8 | reply[4 + 2 * i]);
        return values;
    }

    /// <summary>Write one control register.</summary>
    public void Write(int register, int raw) =>
        Exchange(new byte[] { _address, 6, High(register), Low(register), High(raw), Low(raw) });

    /// <summary>Read a register with one decimal place, such as a temperature.</summary>
    public double ReadValue(int register) => (short)Read(register)[0] / 10.0;

    /// <summary>Write a register with one decimal place, such as a set point.</summary>
    public void WriteValue(int register, double value) => Write(register, (int)Math.Round(value * 10));

    private byte[] Exchange(byte[] body)
    {
        Thread.Sleep(50); // gap between messages
        _clearInput();
        var reply = _tcp ? ExchangeTcp(body) : ExchangeSerial(body);
        if (reply[0] != _address || (reply[1] & 0x7F) != body[1]) throw new EztException("The reply was for a different request.");
        if ((reply[1] & 0x80) != 0)
            throw new EztException(reply[2] switch
            {
                1 => "Refused: illegal command.",
                2 => "Refused: illegal data address.",
                3 => "Refused: illegal data value.",
                10 or 11 => "The gateway could not reach the controller.",
                _ => $"Refused: code {reply[2]}."
            });
        return reply;
    }

    // Modbus RTU: a CRC at the end.
    private byte[] ExchangeSerial(byte[] body)
    {
        _stream.Write(AddCrc(body));
        var head = Take(3);
        var size = (head[1] & 0x80) != 0 ? 5 : head[1] == 3 ? 5 + head[2] : 8;
        var reply = head.Concat(Take(size - 3)).ToArray();
        if (!AddCrc(reply[..^2]).SequenceEqual(reply)) throw new EztException("The reply was damaged (wrong CRC).");
        return reply;
    }

    // Modbus TCP: a 6-byte header in front, and no CRC.
    private byte[] ExchangeTcp(byte[] body)
    {
        _transaction++;
        var header = new byte[] { High(_transaction), Low(_transaction), 0, 0, 0, Low(body.Length) };
        _stream.Write(header.Concat(body).ToArray());
        var head = Take(6);
        var reply = Take(head[4] << 8 | head[5]);
        if (head[0] != header[0] || head[1] != header[1] || reply.Length < 3) throw new EztException("The reply was for a different request.");
        return reply;
    }

    private byte[] Take(int count)
    {
        var data = new byte[count];
        try
        {
            for (var got = 0; got < count;)
            {
                var n = _stream.Read(data, got, count - got);
                if (n == 0) throw new EztException("The connection closed.");
                got += n;
            }
        }
        catch (Exception e) when (e is TimeoutException or IOException)
        {
            throw new EztException("No reply. Check the port, address, parity and cable.");
        }
        return data;
    }

    public static byte[] AddCrc(byte[] data)
    {
        ushort crc = 0xFFFF;
        foreach (var b in data)
        {
            crc ^= b;
            for (var bit = 0; bit < 8; bit++) crc = (crc & 1) != 0 ? (ushort)(crc >> 1 ^ 0xA001) : (ushort)(crc >> 1);
        }
        return data.Append((byte)crc).Append((byte)(crc >> 8)).ToArray(); // low byte first
    }

    private static byte High(int v) => (byte)(v >> 8);
    private static byte Low(int v) => (byte)v;
}
