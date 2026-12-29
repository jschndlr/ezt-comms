// dotnet run -- COM3
// dotnet run                 (uses the desktop simulator)
var port = args.Length > 0 ? args[0] : "tcp:127.0.0.1:5020";

using var chamber = new Ezt(port);
Console.WriteLine($"Set point:     {chamber.ReadValue(60):F1}");
Console.WriteLine($"Process value: {chamber.ReadValue(61):F1}");

// To change the set point, uncomment the next line.
// chamber.WriteValue(60, 40.0);
