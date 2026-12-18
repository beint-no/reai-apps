using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace ReAI.TerminalCheck.Core;

public static class Probe
{
    public static bool IsPrivate(IPAddress address) =>
        address.GetAddressBytes() is [10, _, _, _] or [172, >= 16 and <= 31, _, _] or [192, 168, _, _];

    public static IPAddress[] Addresses() => NetworkInterface.GetAllNetworkInterfaces()
        .Where(n => n.OperationalStatus == OperationalStatus.Up)
        .SelectMany(n => n.GetIPProperties().UnicastAddresses)
        .Select(item => item.Address).Where(IsPrivate).Distinct().OrderBy(a => a.ToString()).ToArray();

    public static async Task RunAsync(IPAddress register, IPAddress terminal, int port, bool selfTest,
        CancellationToken cancellation)
    {
        if (selfTest)
        {
            register = terminal = IPAddress.Loopback;
            port = 0;
        }
        else if (!IsPrivate(register) || !IsPrivate(terminal) || !Addresses().Contains(register)
                 || Addresses().Contains(terminal) || port is < 1024 or > 65535)
            throw new ArgumentException("Use a local register address, a different private terminal address and a port from 1024 to 65535.");

        using var server = new TcpListener(register, port) { ExclusiveAddressUse = true };
        server.Start(1);
        using var client = selfTest ? new TcpClient(AddressFamily.InterNetwork) : null;
        if (client != null)
            await client.ConnectAsync(IPAddress.Loopback, ((IPEndPoint)server.LocalEndpoint).Port, cancellation);

        while (true)
        {
            cancellation.ThrowIfCancellationRequested();
            using var peer = await server.AcceptTcpClientAsync(cancellation);
            // The terminal protocol belongs to the payment SDK. Only compare the peer address.
            if (peer.Client.RemoteEndPoint is IPEndPoint endpoint && endpoint.Address.Equals(terminal)) return;
        }
    }
}
