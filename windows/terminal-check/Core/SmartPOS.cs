using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ReAI.TerminalCheck.Core;

internal sealed record RegisterAccess(string Host, string Terminal, string Token)
{
    public static RegisterAccess? Parse(string code)
    {
        var parts = code.Trim().Split('/');
        if (parts.Length != 3 || parts[0].Length > 253 || !Regex.IsMatch(parts[0], @"\A[a-z0-9.-]+\.[a-z]{2,}\z")
            || !Regex.IsMatch(parts[1], @"\At-(00|19)[0-9]{8}\z")
            || !Regex.IsMatch(parts[2], @"\A[a-f0-9]{64}\z")) return null;
        return new(parts[0], parts[1], parts[2]);
    }
}

public sealed record RegisterOrder(string Terminal, string Phase, string? Id, long? Amount, string? Reference,
    string? Operation, string? Customer, string? Merchant, string? Result, string? Scheme)
{
    public bool Live => Terminal.StartsWith("t-00", StringComparison.Ordinal);
    public bool Unfinished => Phase is not ("idle" or "paid" or "refunded" or "failed");
    public string Headline => Phase switch
    {
        "idle" => "Waiting for an order from the server",
        "ready" => "Check the order before starting.",
        "pending" => "Check the terminal. Do not start another payment.",
        "unsupported" => "Unsupported payment details. Cancel this attempt.",
        "review" => "Authorized. Record the order and issue the receipt before confirming.",
        "settling" or "verifying" => "Verifying the final result. Do not retry.",
        "paid" => "Payment committed",
        "refunded" => "Refund committed",
        "failed" => $"Unsuccessful • {Result}",
        _ => ""
    };

    internal bool Valid(RegisterAccess access, RegisterOrder? previous)
    {
        if (Terminal != access.Terminal || Headline == "") return false;
        if (Phase == "idle") return previous == null && Id == null;
        if (!Guid.TryParseExact(Id, "D", out _) || Amount is not (>= 1 and <= 9999999999)
            || Reference == null || !Regex.IsMatch(Reference, @"\A[A-Za-z0-9_-]{1,48}\z")
            || Operation is not ("purchase" or "refund") || (Phase == "review" && string.IsNullOrWhiteSpace(Customer))
            || (Phase == "paid" && (Operation != "purchase" || Result != "SUCCESS"))
            || (Phase == "refunded" && (Operation != "refund" || Result != "SUCCESS"))) return false;
        return previous == null || (previous.Id == Id && previous.Amount == Amount
            && previous.Reference == Reference && previous.Operation == Operation);
    }
}

public sealed class SmartPOS
{
    private static readonly HttpClient Client = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false, UseCookies = false, PooledConnectionLifetime = TimeSpan.FromMinutes(2)
    }) { Timeout = TimeSpan.FromSeconds(32), MaxResponseContentBufferSize = 16384 };
    private RegisterAccess? access;
    private RegisterOrder? unresolved;
    public string? Host => access?.Host;
    public RegisterOrder? Order { get; private set; }
    public bool Busy { get; private set; }
    public string Error { get; private set; } = "";

    public void Disconnect()
    {
        if (Busy) return;
        access = null;
        unresolved = null;
        Order = null;
        Error = "";
    }

    public async Task SendAsync(string action, string? code = null)
    {
        if (Busy) return;
        if (code != null) access = RegisterAccess.Parse(code);
        if (access == null)
        {
            Error = "Enter a pairing code from your register server.";
            return;
        }
        Busy = true;
        var previous = unresolved ?? (action == "current" && Order?.Unfinished != true ? null : Order);
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, $"https://{access.Host}/v1/terminal");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", access.Token);
            request.Headers.AcceptLanguage.ParseAdd("en");
            // The register reads a bounded JSON body using Content-Length.
            request.Content = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(new
            {
                terminal = access.Terminal, action, id = previous?.Id, recorded = action == "confirm"
            }));
            request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
            using var response = await Client.SendAsync(request);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                access = null;
                unresolved = null;
                Order = null;
                Error = "Pair again to recover the current order.";
                return;
            }
            if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException();
            var next = await response.Content.ReadFromJsonAsync<RegisterOrder>();
            if (next == null || !next.Valid(access, previous)) throw new JsonException();
            unresolved = null;
            Order = next;
            Error = "";
        }
        catch (Exception e) when (e is JsonException or HttpRequestException or OperationCanceledException
                                     or UriFormatException or InvalidOperationException or IOException)
        {
            unresolved = previous;
            Order = null;
            Error = "Result unknown. Refresh this register before taking another payment.";
        }
        finally { Busy = false; }
    }
}
