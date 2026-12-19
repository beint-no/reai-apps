using System.Diagnostics;
using System.Net.Sockets;

namespace ReAI.POSPrintBridge.Core;

public sealed record Drawer(int Point, bool ClosedLevel)
{
    public sealed record Reading(bool? Open, DateTimeOffset ObservedAt);
    public Guid Id { get; init; } = Guid.NewGuid();
    public bool LastOpen { get; set; }
    public List<Reading> Edges { get; init; } = [];

    public static async Task<bool?> Level(PrinterSettings printer, Drawer? pulseIfClosed = null)
    {
        if (printer.Kind != PrinterKind.Network || !printer.Configured) return null;
        using var client = new TcpClient();
        using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(800));
        try
        {
            await client.ConnectAsync(printer.Host.Trim('[', ']'), printer.Port, timeout.Token);
            var stream = client.GetStream();
            await stream.WriteAsync(new byte[] { 0x10, 4, 1 }, timeout.Token);
            byte[] status = new byte[2];
            if (await stream.ReadAsync(status, timeout.Token) != 1 || (status[0] & 0xBB) != 0x12) return null;
            bool level = (status[0] & 4) != 0;
            if (pulseIfClosed?.ClosedLevel == level)
            {
                byte[] signal = [0x1B, 0x70, printer.UseDrawerPin5 ? (byte)1 : (byte)0, 25, 250];
                await stream.WriteAsync(signal, timeout.Token);
            }
            return level;
        }
        catch (Exception e) when (e is IOException or SocketException or OperationCanceledException) { return null; }
    }
}

public sealed partial class BridgeModel
{
    private readonly List<bool> levels = [];
    public bool Calibrating => levels.Count > 0;
    private bool sampling;
    public bool DrawerBusy { get; private set; }
    public string DrawerStatus { get; private set; } = "";
    public bool DrawerLocked => DrawerBusy || Calibrating || State.Drawer != null;
    public bool CanPair => Readable && Company != null && !State.AllCashPoints && State.CashPoints.Count == 1 &&
        State.Printer.Kind == PrinterKind.Network && State.Printer.Configured;
    public string DrawerAction => State.Drawer != null ? "Unpair closed drawer" : levels.Count switch
    {
        0 => "Check closed drawer",
        1 => "Check manually opened drawer",
        _ => "Check closed drawer and pair"
    };

    public void CancelDrawer()
    {
        levels.Clear();
        DrawerStatus = "";
        Changed?.Invoke();
    }

    public async Task ConfigureDrawer()
    {
        if (!CanPair || DrawerBusy || token == null || Company == null) return;
        DrawerBusy = true;
        Changed?.Invoke();
        try
        {
            while (sampling) await Task.Delay(25);
            var level = await Drawer.Level(State.Printer) ?? throw new InvalidOperationException("No valid drawer signal. Check the printer and cable.");
            if (State.Drawer is { } paired)
            {
                if (level != paired.ClosedLevel || paired.Edges.Count > 0) throw new InvalidOperationException("Close the drawer and wait for sync.");
                await api.Observe(paired, "detach", new(false, DateTimeOffset.UtcNow), token, Company.Id);
                State.Drawer = null;
                Save();
                DrawerStatus = "Drawer unpaired.";
            }
            else if (Calibrating && levels[^1] == level) DrawerStatus = "Signal unchanged. Check the drawer position and cable.";
            else if (levels.Count < 2)
            {
                levels.Add(level);
                DrawerStatus = levels.Count == 1 ? "Open with the key, then check again." : "Close the drawer, then pair.";
            }
            else
            {
                levels.Clear();
                State.Drawer = new(State.CashPoints.Single(), level);
                Save();
                if (!Readable) return;
                try { await api.Observe(State.Drawer, "attach", new(false, DateTimeOffset.UtcNow), token, Company.Id); }
                catch (HttpRequestException e) when ((int?)e.StatusCode is 400 or 401 or 403 or 404 or 409)
                {
                    State.Drawer = null;
                    Save();
                    throw;
                }
                DrawerStatus = "Paired. Drawer closed.";
            }
        }
        catch (Exception e) { DrawerStatus = e.Message; }
        finally { DrawerBusy = false; Changed?.Invoke(); }
    }

    public async Task MonitorDrawer(CancellationToken cancellation)
    {
        while (!cancellation.IsCancellationRequested)
        {
            if (CanPair && !DrawerBusy && State.Drawer is { } drawer && token != null && Company != null)
            {
                var previous = DrawerStatus;
                sampling = true;
                try { await Sample(drawer, token, Company.Id); }
                catch (Exception e) { DrawerStatus = e.Message; }
                finally { sampling = false; }
                if (previous != DrawerStatus) Changed?.Invoke();
            }
            try { await Task.Delay(450, cancellation); }
            catch (OperationCanceledException) { return; }
        }
    }

    private async Task Sample(Drawer drawer, string access, int company)
    {
        var start = Stopwatch.GetTimestamp();
        bool? open = await Drawer.Level(State.Printer) is bool level ? level != drawer.ClosedLevel : null;
        var reading = new Drawer.Reading(open, DateTimeOffset.UtcNow);
        if (open is bool position && drawer.LastOpen != position)
        {
            drawer.LastOpen = position;
            drawer.Edges.Add(reading);
            Save();
        }
        if (!Readable) return;
        var command = await api.Observe(drawer, "sample", drawer.Edges.FirstOrDefault() ?? reading, access, company);
        bool replay = drawer.Edges.Count > 0;
        if (replay)
        {
            drawer.Edges.RemoveAt(0);
            Save();
        }
        DrawerStatus = open switch
        {
            true => "Drawer open. Close it to continue.",
            false => "Drawer closed.",
            null => "No sensor signal. Check the printer."
        };
        if (command.AwaitingOpen && !command.Pulse && open == false)
            DrawerStatus = "Waiting for drawer opening. Use the key if it stayed closed.";
        if (!command.Pulse) return;
        DrawerStatus = "Check the drawer. Open with the key if needed.";
        if (Readable && !replay && open == false && Stopwatch.GetElapsedTime(start).TotalSeconds < 1 &&
            await Drawer.Level(State.Printer, drawer) == drawer.ClosedLevel)
            DrawerStatus = "Opening drawer…";
    }
}
