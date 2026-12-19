using System.Net;
using System.Net.Sockets;

namespace ReAI.TerminalCheck.Core;

public sealed record PrinterStatus(string Summary, string Detail, string Bytes)
{
    public static PrinterStatus? Parse(byte[] replies)
    {
        if (replies is not [var printer, var offline, var errors, var roll]
            || replies.Any(b => (b & 0x93) != 0x12)) return null;
        // Each paper sensor occupies a pair of bits. Mixed values are undefined.
        if ((roll & 12) is not (0 or 12) || (roll & 96) is not (0 or 96)) return null;
        var issues = new List<string>();
        if ((errors & 32) != 0) issues.Add("Unrecoverable error. Turn off the printer and contact service.");
        if ((errors & 8) != 0) issues.Add("Check the cutter.");
        if ((offline & 4) != 0) issues.Add("Close the cover.");
        if ((roll & 96) != 0 || (offline & 32) != 0) issues.Add("Replace the paper roll.");
        else if ((roll & 12) != 0) issues.Add("Paper low. Have a spare roll ready.");
        if ((printer & 64) != 0 || (offline & 8) != 0) issues.Add("Release the feed button.");
        if ((errors & 4) != 0) issues.Add("Recoverable printer error.");
        if ((errors & 64) != 0) issues.Add("Waiting for automatic recovery.");
        if ((offline & 64) != 0 && errors == 0x12) issues.Add("Check the printer error indicator.");
        if ((printer & 32) != 0) issues.Add("Waiting for online recovery.");
        var summary = (printer & 0x28) != 0 ? "Printer offline" : issues.Count == 0 ? "Printer online" : "Check printer";
        var detail = issues.Count == 0 ? ((printer & 8) != 0 ? "Check the printer controls." : "No faults reported by available sensors.")
            : string.Join(" ", issues);
        return new(summary, detail, BitConverter.ToString(replies).Replace('-', ' '));
    }
}

public sealed class PrinterCheck
{
    public PrinterStatus? Status { get; private set; }
    private readonly List<bool> levels = [];
    public bool? LastOpen { get; private set; }
    public string Levels => string.Join(" → ", levels.Select(high => high ? "HIGH" : "LOW"));
    public bool Complete => levels.Count == 3;
    public string Error { get; private set; } = "";
    private DateTimeOffset checkedAt = DateTimeOffset.UtcNow;

    public string? Report(bool drawer)
    {
        string header = $"ReAI Terminal Check • Windows\n{checkedAt:O}\nESC/POS {(drawer ? "drawer" : "printer")} • TCP 9100\n";
        if (Error.Length != 0) return header + Error;
        if (drawer && Complete) return header + $"Pin 3 • closed → open → closed: {Levels}\n{Instruction}\nStatus only. No pulse sent.";
        if (!drawer && Status is { } status) return header + $"{status.Summary}\n{status.Detail}\nDLE EOT 1–4: {status.Bytes}";
        return null;
    }

    public string Instruction => levels.Count switch
    {
        0 => "1. Close the test drawer.",
        1 => "2. Open the drawer manually and leave it open.",
        2 => "3. Close the drawer again.",
        _ => LastOpen switch
        {
            true => "Last reading • Open",
            false => "Last reading • Closed",
            null => "Sensor verified. Read again to check the current position."
        }
    };

    public void Reset(string reason = "")
    {
        Status = null;
        levels.Clear();
        LastOpen = null;
        Error = reason;
    }

    public async Task ReadAsync(string address, bool drawer, CancellationToken stop)
    {
        checkedAt = DateTimeOffset.UtcNow;
        Error = "";
        Status = null;
        LastOpen = null;
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop);
        deadline.CancelAfter(TimeSpan.FromSeconds(4));
        var token = deadline.Token;
        try
        {
            if (!IPAddress.TryParse(address, out var ip) || ip.ToString() != address || !Probe.IsPrivate(ip)
                || Probe.Addresses().Contains(ip))
            {
                Reset("Enter the private IPv4 address of a separate test printer.");
                return;
            }
            using var socket = new TcpClient(AddressFamily.InterNetwork);
            await socket.ConnectAsync(ip, 9100, token);
            using var stream = socket.GetStream();
            // Epson DLE EOT. Wait for one status byte before sending the next query.
            var replies = new byte[drawer ? 1 : 4];
            var data = new byte[2];
            for (byte n = 1; n <= replies.Length; n++)
            {
                await stream.WriteAsync(new byte[] { 0x10, 0x04, n }, token);
                var count = await stream.ReadAsync(data, token);
                token.ThrowIfCancellationRequested();
                if (count != 1 || (data[0] & 0x93) != 0x12)
                {
                    Reset("Invalid or incomplete ESC/POS status. Check the printer model and connection.");
                    return;
                }
                replies[n - 1] = data[0];
            }
            if (drawer) Record(replies[0]);
            else if (PrinterStatus.Parse(replies) is { } result) Status = result;
            else Reset("Unrecognized paper sensor status. Check the roll manually.");
        }
        catch (OperationCanceledException)
        {
            Reset(stop.IsCancellationRequested ? "" : "Incomplete status after four seconds. Check TCP 9100 and real-time status support.");
        }
        catch (Exception e) when (e is IOException or SocketException or System.Net.NetworkInformation.NetworkInformationException)
        {
            Reset("Cannot reach the printer. Check the address and TCP 9100.");
        }
    }

    internal void Record(byte status)
    {
        Error = "";
        if ((status & 0x93) != 0x12 || (status & 0x28) != 0)
        {
            Reset("Invalid or offline printer status. Run the receipt printer check.");
            return;
        }
        bool high = (status & 4) != 0;
        if (Complete)
        {
            LastOpen = high != levels[0];
            return;
        }
        if (levels.Count > 0 && levels[^1] == high)
        {
            Reset("No change on pin 3. Check the sensor, cable and drawer position, then start again.");
            return;
        }
        levels.Add(high);
    }
}
