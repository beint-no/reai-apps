using System.Globalization;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ReAI.TerminalCheck.Core;

public sealed record Attempt(long Amount, string? Purchase)
{
    public string Id { get; init; } = Guid.NewGuid().ToString();
    public string? Decision { get; init; }
    public string Operation => Purchase == null ? "purchase" : "refund";
}

public sealed record PaymentMethod(string? CardScheme, bool? PinRetryLimitExceeded);

public sealed record Transaction(string TerminalId, string ExternalId, string Type, string State, string? ResultCode,
    string? Currency, long? RequestedAmount, long? TotalAmount, long? AuthorizedAmount, long? CapturedAmount,
    long? TipAmount, long? SurchargeAmount, string? ReceiptDetailsCustomer, PaymentMethod? PaymentMethodDetails)
{
    internal bool Matches(Attempt attempt, string terminal)
    {
        if (TerminalId != terminal || ExternalId != attempt.Id || Type != attempt.Operation.ToUpperInvariant()
            || RequestedAmount != attempt.Amount || Currency != "NOK") return false;
        if (ResultCode != "SUCCESS") return true;
        var tip = TipAmount ?? 0;
        var fee = SurchargeAmount ?? 0;
        return tip is >= 0 and <= 999999999999 && fee is >= 0 and <= 999999999999
            && TotalAmount == attempt.Amount + tip + fee && AuthorizedAmount == TotalAmount
            && (State == "AWAITING_CONFIRM" || CapturedAmount == TotalAmount);
    }
}

public sealed class Nexi(string? directory = null)
{
    private sealed record SimulatorKey(string TerminalId, string Username, string Password);
    private sealed record Status(string TerminalId, bool? Connected);
    private sealed record Reply(Status? Status, Transaction? Transaction);
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower };
    private static readonly HttpClient Client = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false, UseCookies = false, PooledConnectionLifetime = TimeSpan.FromMinutes(2)
    }) { BaseAddress = new Uri("https://api.npay.eu/pos/v1/"), Timeout = TimeSpan.FromSeconds(45) };
    private readonly string folder = directory ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ReAI Terminal Check");
    private SimulatorKey? key;
    public string? Terminal => key?.TerminalId;
    public bool Busy { get; private set; }
    public Attempt? Pending { get; private set; }
    public Transaction? Result { get; private set; }
    public string Message { get; private set; } = "";
    public bool CanConfirm => Pending is { Decision: null } && Result is { State: "AWAITING_CONFIRM", ResultCode: "SUCCESS" };
    public bool Refundable => Pending == null && Result is { Type: "PURCHASE", ResultCode: "SUCCESS" };

    private static async Task<Reply> PostAsync(string path, Dictionary<string, object> fields, SimulatorKey credentials)
    {
        fields["terminal_id"] = credentials.TerminalId;
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        request.Headers.AcceptLanguage.ParseAdd("en");
        request.Headers.UserAgent.ParseAdd("ReAITerminalCheck/1 (os:Windows)");
        var auth = Encoding.UTF8.GetBytes($"{credentials.Username}:{credentials.Password}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(auth));
        request.Content = JsonContent.Create(fields);
        using var response = await Client.SendAsync(request);
        if (response.StatusCode != System.Net.HttpStatusCode.OK) throw new HttpRequestException();
        return await response.Content.ReadFromJsonAsync<Reply>(Json) ?? throw new JsonException();
    }

    private string Journal(SimulatorKey credentials) => Path.Combine(folder, credentials.TerminalId + ".json");

    public async Task ConnectAsync(string text)
    {
        if (Busy || key != null) return;
        Busy = true;
        try
        {
            var candidate = JsonSerializer.Deserialize<SimulatorKey>(text, Json);
            if (candidate == null || !Regex.IsMatch(candidate.TerminalId ?? "", @"\At-19[0-9]{8}\z")
                || !Regex.IsMatch(candidate.Username ?? "", @"\Anpi_[A-Za-z0-9_-]{26}\z")
                || !Regex.IsMatch(candidate.Password ?? "", @"\Anps_[A-Za-z0-9_-]{26}\z"))
            {
                Message = "Copy the complete simulator JSON from Nexi. Only t-19 simulator IDs are accepted.";
                return;
            }
            var reply = await PostAsync("terminal/status", [], candidate);
            if (reply.Status == null || reply.Status.TerminalId != candidate.TerminalId || reply.Status.Connected == false)
                throw new HttpRequestException();
            var path = Journal(candidate);
            if (File.Exists(path))
            {
                var saved = JsonSerializer.Deserialize<Attempt>(File.ReadAllText(path), Json);
                if (saved == null || saved.Amount is < 1 or > 9999999999 || !Guid.TryParse(saved.Id, out _))
                    throw new JsonException();
                Pending = saved;
            }
            key = candidate;
            Message = Pending == null ? "Ready for a test purchase" : "Unfinished test found. Resume the same attempt.";
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or HttpRequestException or JsonException or OperationCanceledException)
        {
            Message = "Cannot open simulator. Check Nexi credentials, connection and local storage.";
        }
        finally { Busy = false; }
    }

    public void Disconnect()
    {
        if (Busy) return;
        key = null;
        Pending = null;
        Result = null;
        Message = "";
    }

    public Task PurchaseAsync(string input) => Checkout.Valid(input)
        ? BeginAsync(new((long)(decimal.Parse(input.Replace(',', '.'), CultureInfo.InvariantCulture) * 100), null))
        : Task.CompletedTask;

    public Task RefundAsync() => Refundable && Result?.CapturedAmount is long amount
        ? BeginAsync(new(amount, Result.ExternalId)) : Task.CompletedTask;

    private async Task BeginAsync(Attempt next)
    {
        if (Busy || Pending != null || key == null) return;
        try
        {
            Directory.CreateDirectory(folder);
            using (var stream = new FileStream(Journal(key), FileMode.CreateNew, FileAccess.Write, FileShare.None))
                JsonSerializer.Serialize(stream, next, Json);
            Pending = next;
            Result = null;
            await ResumeAsync();
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Message = "Cannot save attempt. Check storage or reconnect to resume a pending test.";
        }
    }

    private void Decide(Attempt current, string decision, string path)
    {
        var next = current with { Decision = decision };
        var temporary = path + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(next, Json));
        File.Move(temporary, path, true);
        Pending = next;
    }

    public async Task ResumeAsync(bool cancel = false)
    {
        if (Busy || Pending == null || key == null) return;
        Busy = true;
        try
        {
            var path = Journal(key);
            if (Pending.Decision == null && (cancel || CanConfirm))
                Decide(Pending, cancel ? "ABORTED" : "SUCCESS", path);
            var fields = new Dictionary<string, object>
            {
                ["external_id"] = Pending.Id, ["requested_amount"] = Pending.Amount, ["currency"] = "NOK"
            };
            if (Pending.Purchase != null)
            {
                fields["original_purchase_external_id"] = Pending.Purchase;
                fields["original_purchase_terminal_id"] = key.TerminalId;
            }
            Message = "Waiting for Nexi…";
            while (true)
            {
                Reply reply;
                if (Pending.Decision is string decision)
                {
                    reply = await PostAsync("transaction/confirm", new() { ["external_id"] = Pending.Id, ["result_code"] = decision }, key);
                    if (decision != "SUCCESS")
                        reply = await PostAsync("transaction/get", new() { ["external_id"] = Pending.Id }, key);
                }
                else reply = await PostAsync("transaction/" + Pending.Operation, fields, key);

                var txn = reply.Transaction;
                if (txn == null || !txn.Matches(Pending, key.TerminalId)) throw new JsonException();
                Result = txn;
                if (txn.State == "PROCESSING" && Pending.Decision == null)
                {
                    await Task.Delay(1000);
                    continue;
                }
                if (string.IsNullOrEmpty(txn.ResultCode)) throw new JsonException();
                if (txn.State == "AWAITING_CONFIRM" && Pending.Decision == null)
                {
                    if (txn.ResultCode == "SUCCESS")
                    {
                        Message = $"Review the test {Pending.Operation} before confirming.";
                        return;
                    }
                    Decide(Pending, txn.ResultCode, path);
                    continue;
                }
                if (txn.State is not ("CONFIRMED" or "COMMITTED") || (txn.ResultCode == "SUCCESS") != (Pending.Decision == "SUCCESS"))
                    throw new JsonException();
                File.Delete(path);
                Message = $"Test {Pending.Operation} • {txn.ResultCode} • {txn.State}";
                Pending = null;
                return;
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or HttpRequestException or JsonException or OperationCanceledException)
        {
            Message = "Result unresolved. Resume with the same ID before starting another test.";
        }
        finally { Busy = false; }
    }
}
