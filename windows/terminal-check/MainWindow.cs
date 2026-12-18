using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using Microsoft.UI.Text;
using ReAI.Updates;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ReAI.TerminalCheck.Core;
using Windows.ApplicationModel.DataTransfer;
using Windows.Graphics;

namespace ReAI.TerminalCheck;

public sealed partial class MainWindow : Window
{
    private readonly ComboBox register = new() { Header = "Register IP", MinWidth = 166 };
    private readonly TextBox terminal = new() { Header = "Terminal IP", PlaceholderText = "192.168.1.30", Width = 164, MaxLength = 15 };
    private readonly TextBox port = new() { Header = "ECR port", Text = "9600", Width = 90, MaxLength = 5 };
    private readonly TextBlock status = Heading("Ready to test");
    private readonly TextBlock detail = Note("Run a self-test on this PC or listen for a dedicated test terminal.");
    private readonly ComboBox modes = new()
    {
        Header = "Hardware", HorizontalAlignment = HorizontalAlignment.Stretch
    };
    private readonly SmartPOS registerServer = new();
    private readonly UpdateControl updates;
    private readonly StackPanel settings = Row();
    private readonly StackPanel demo = new() { Spacing = 10 };
    private readonly Button listen, selfTest, copy;
    private CancellationTokenSource? pending;
    private bool closing;
    private string report = "";
    private Checkout sale = new();

    public MainWindow()
    {
        Title = "ReAI Terminal Check";
        AppWindow.SetIcon(Path.Combine(AppContext.BaseDirectory, "Assets", "terminal-check.ico"));
        SystemBackdrop = new MicaBackdrop();
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        AppWindow.Resize(new SizeInt32(Math.Min(744, area.Width - 48), Math.Min(710, area.Height - 48)));
        selfTest = ActionButton("Run self-test", async () => await CheckAsync(true));
        listen = ActionButton("Start listening", async () =>
        {
            if (pending != null) pending.Cancel();
            else await CheckAsync(false);
        });
        listen.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        copy = ActionButton("Copy report", CopyReport);
        copy.IsEnabled = false;
        ToolTipService.SetToolTip(copy, "Includes the test IP addresses, port and time.");
        settings.Children.Add(register);
        settings.Children.Add(ActionButton("Refresh", Refresh));
        settings.Children.Add(terminal);
        settings.Children.Add(port);
        terminal.TextChanged += (_, _) => EnableListener();
        register.SelectionChanged += (_, _) => EnableListener();
        var network = new StackPanel { Spacing = 12 };
        network.Children.Add(Heading("Register connection"));
        network.Children.Add(Note("For test terminals that call the register over TCP, such as Verifone or Nets Viking in Ethernet mode. Match the ECR port. Leave live tills connected."));
        network.Children.Add(settings);
        network.Children.Add(Row(listen, Note("TCP only • 60 seconds"), copy));

        var body = new StackPanel { Spacing = 16, Padding = new Thickness(24), MaxWidth = 780 };
        updates = new UpdateControl(this, "terminal-check-windows", "Terminal-Check",
            () => modes.IsEnabled && nexi.Pending == null && !registerServer.Busy && registerServer.Host == null, Close);
        body.Children.Add(Row(Heading("Terminal Check", 28), updates.Button));
        body.Children.Add(updates.Message);
        body.Children.Add(Note("Choose your hardware or try a simulated payment."));
        var intro = new StackPanel { Spacing = 12 };
        intro.Children.Add(Heading("No terminal connected?"));
        intro.Children.Add(Note("Test this PC’s local connection or try a purchase and refund without a card."));
        const string simulatorName = "Nexi simulator";
        var trySimulator = ActionButton(simulatorName, () => modes.SelectedItem = simulatorName);
        intro.Children.Add(trySimulator);
        var connection = new StackPanel { Spacing = 12 };
        connection.Children.Add(intro);
        connection.Children.Add(network);
        connection.Children.Add(selfTest);
        connection.Children.Add(status);
        connection.Children.Add(detail);
        const string home = "Select hardware or a test", ethernet = "Verifone / Nets Viking • Ethernet";
        var connectionCard = Card(connection);
        var pages = new Dictionary<string, Border>
        {
            [home] = connectionCard,
            ["Nets SmartPOS • P300 / N950"] = Card(SmartPOSPanel()),
            [ethernet] = connectionCard,
            ["Ingenico Viking • RS-232"] = Card(SerialPanel()),
            ["Receipt printer • ESC/POS"] = Card(PrinterPanel(drawer: false)),
            ["Cash drawer • Network printer"] = Card(PrinterPanel(drawer: true)),
            [simulatorName] = Card(simulator),
            ["Cloud connectivity"] = Card(CloudPanel()),
            ["Offline demo"] = Card(demo)
        };
        var cards = pages.Values.Distinct().ToArray();
        modes.ItemsSource = pages.Keys.ToArray();
        void Choose()
        {
            if (modes.SelectedItem is not string selected) return;
            intro.Visibility = selected == home ? Visibility.Visible : Visibility.Collapsed;
            network.Visibility = selected == ethernet ? Visibility.Visible : Visibility.Collapsed;
            foreach (var card in cards) card.Visibility = card == pages[selected] ? Visibility.Visible : Visibility.Collapsed;
        }
        modes.IsEnabledChanged += (_, _) =>
        {
            trySimulator.IsEnabled = modes.IsEnabled;
            updates.Refresh();
        };
        modes.SelectionChanged += (_, _) => Choose();
        modes.SelectedIndex = 0;
        Choose();
        body.Children.Add(modes);
        foreach (var page in cards) body.Children.Add(page);
        ShowSimulator();
        var scroll = new ScrollViewer
        {
            Content = body, HorizontalScrollMode = ScrollMode.Enabled, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto
        };
        scroll.SizeChanged += (_, change) => body.Width = Math.Clamp(change.NewSize.Width, 680, 780);
        Content = scroll;
        Closed += (_, _) => { closing = true; pending?.Cancel(); };
        Refresh();
        ShowDemo();
    }

    private static StackPanel Row(params FrameworkElement[] children)
    {
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 12 };
        foreach (var child in children)
        {
            child.VerticalAlignment = VerticalAlignment.Bottom;
            row.Children.Add(child);
        }
        return row;
    }

    private static Border Card(UIElement content) => new()
    {
        Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"],
        CornerRadius = new CornerRadius(10), Padding = new Thickness(18), Child = content
    };

    private static TextBlock Note(string text) => new() { Text = text, TextWrapping = TextWrapping.Wrap, Opacity = 0.8 };
    private static TextBlock Heading(string text, double size = 17) => new() { Text = text, FontSize = size, FontWeight = FontWeights.SemiBold };

    private static Button ActionButton(string label, Action action)
    {
        var button = new Button { Content = label };
        button.Click += (_, _) => action();
        return button;
    }

    private void EnableListener() => listen.IsEnabled = pending != null ||
        (register.SelectedItem != null && !string.IsNullOrWhiteSpace(terminal.Text));

    private void Refresh()
    {
        var selected = register.SelectedItem as string;
        try
        {
            var ips = Probe.Addresses().Select(ip => ip.ToString()).ToArray();
            register.ItemsSource = ips;
            register.SelectedIndex = ips.Length == 0 ? -1 : Math.Max(0, Array.IndexOf(ips, selected));
            register.PlaceholderText = "No private IP";
        }
        catch (NetworkInformationException)
        {
            register.ItemsSource = null;
            detail.Text = "Cannot list local addresses. Check your network and refresh.";
        }
        EnableListener();
    }

    private void CopyReport()
    {
        try
        {
            var data = new DataPackage();
            data.SetText(report);
            Clipboard.SetContent(data);
            copy.Content = "Copied";
        }
        catch (Exception) { detail.Text = "Clipboard unavailable. Try copying again."; }
    }

    private async Task CheckAsync(bool local)
    {
        using var stop = new CancellationTokenSource();
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
        deadline.CancelAfter(TimeSpan.FromSeconds(local ? 5 : 60));
        pending = stop;
        foreach (var field in settings.Children.OfType<Control>()) field.IsEnabled = false;
        modes.IsEnabled = selfTest.IsEnabled = copy.IsEnabled = false;
        copy.Content = "Copy report";
        listen.Content = "Stop listening";
        listen.IsEnabled = true;
        var endpoint = local ? "Loopback only" : "";
        try
        {
            var address = register.SelectedItem as string;
            var peer = terminal.Text.Trim();
            IPAddress? ip = IPAddress.Loopback, expected = IPAddress.Loopback;
            int number = 0;
            if (!local && (!IPAddress.TryParse(address, out ip) || !IPAddress.TryParse(peer, out expected)
                          || expected.ToString() != peer || !int.TryParse(port.Text, out number)))
                throw new ArgumentException("Check the terminal IPv4 address and ECR port.");
            if (!local) endpoint = $"Register {ip}:{number} • Expected terminal {expected}";
            status.Text = local ? "Running self-test" : "Listening for 60 seconds";
            detail.Text = local ? endpoint : $"Set the test terminal’s ECR address to {ip} and port to {number}.";
            await Probe.RunAsync(ip, expected, number, local, deadline.Token);
            if (closing) return;
            status.Text = local ? "Self-test passed" : "Connection received";
            detail.Text = local ? "This PC accepted a local TCP connection. The shop network and terminal are still untested."
                : $"{expected} reached {ip}:{number}. TCP only. Restore the test terminal’s original settings.";
        }
        catch (OperationCanceledException)
        {
            if (closing) return;
            status.Text = stop.IsCancellationRequested ? "Stopped" : "No matching connection";
            detail.Text = "Listener closed. Check the addresses, ECR port and firewall. Restore any changed terminal settings.";
        }
        catch (Exception error) when (error is SocketException or ArgumentException or NetworkInformationException)
        {
            if (closing) return;
            status.Text = "Cannot listen";
            detail.Text = error.Message;
        }
        finally
        {
            pending = null;
            if (!closing)
            {
                report = $"ReAI Terminal Check • Windows\n{DateTimeOffset.UtcNow:O}\n{endpoint}\n{status.Text}\n{detail.Text}";
                foreach (var field in settings.Children.OfType<Control>()) field.IsEnabled = true;
                modes.IsEnabled = selfTest.IsEnabled = copy.IsEnabled = true;
                listen.Content = "Start listening";
                EnableListener();
            }
        }
    }

    private void ShowDemo()
    {
        demo.Children.Clear();
        demo.Children.Add(Heading("Offline checkout demo"));
        demo.Children.Add(Note("Simulate the cashier’s next step. Nothing is sent to a terminal."));
        if (sale.Status == Stage.Ready)
        {
            var amount = new TextBox { Text = "499.95", Width = 112, MaxLength = 11 };
            var begin = ActionButton("Simulate purchase", () => { sale.Begin(amount.Text); ShowDemo(); });
            var help = Note("Try losing a reply to see how a double charge is avoided.");
            amount.TextChanged += (_, _) =>
            {
                begin.IsEnabled = Checkout.Valid(amount.Text);
                help.Text = begin.IsEnabled ? "Try losing a reply to see how a double charge is avoided." : "Use a positive amount with up to two decimals.";
            };
            demo.Children.Add(Row(Heading("NOK"), amount, begin));
            demo.Children.Add(help);
            return;
        }
        demo.Children.Add(Row(Heading($"NOK {sale.Amount:F2}"), Note($"Attempt {sale.Attempt}")));
        Button Result(string text, Stage stage) => ActionButton(text, () => { sale.Resolve(stage); ShowDemo(); });
        demo.Children.Add(sale.Status switch
        {
            Stage.Pending => Row(Result("Approve", Stage.Approved), Result("Decline", Stage.Declined), Result("Lose reply", Stage.Unknown)),
            Stage.Unknown => Row(Heading("Unknown • Retry blocked"), Result("Late approval", Stage.Approved), Result("Late decline", Stage.Declined)),
            _ => Row(Heading(sale.Status == Stage.Approved ? "Simulated approval" : "Simulated decline"),
                     ActionButton("New demo", () => { sale = new(); ShowDemo(); }))
        });
    }
}
