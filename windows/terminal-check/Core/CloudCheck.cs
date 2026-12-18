using System.Net.Security;
using System.Net.Sockets;

namespace ReAI.TerminalCheck.Core;

public static class CloudCheck
{
    public static IReadOnlyDictionary<string, string> Services { get; } = new Dictionary<string, string>
    {
        ["Nets Connect@Cloud"] = "connectcloud.aws.nets.eu",
        ["Nexi SmartPOS"] = "api.npay.eu",
        ["Worldline Terminal API • Integration"] = "api.terminal.iacc.global.worldline-solutions.com",
        ["Adyen Cloud Device API • Test"] = "device-api-test.adyen.com",
        ["Stripe Terminal"] = "api.stripe.com",
        ["SumUp Cloud API"] = "api.sumup.com",
        ["Zettle Reader Connect"] = "reader-connect.zettle.com"
    };

    public static async Task RunAsync(string service, CancellationToken cancellation)
    {
        var host = Services[service];
        using var client = new TcpClient();
        await client.ConnectAsync(host, 443, cancellation);
        using var tls = new SslStream(client.GetStream());
        await tls.AuthenticateAsClientAsync(new SslClientAuthenticationOptions { TargetHost = host }, cancellation);
    }
}
