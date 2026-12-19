using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.Win32;
using ReAI.TerminalCheck.Core;
using Windows.ApplicationModel.DataTransfer;

namespace ReAI.TerminalCheck;

public sealed partial class MainWindow
{
    private readonly StackPanel simulator = new() { Spacing = 12 };
    private readonly Nexi nexi = new();
    private string testAmount = "1000.02";

    private static StackPanel CloudPanel()
    {
        var panel = new StackPanel { Spacing = 14 };
        var services = new ComboBox { ItemsSource = CloudCheck.Services.Keys.ToArray(), SelectedIndex = 0 };
        var host = Note(CloudCheck.Services.First().Value + ":443");
        var result = Note("");
        services.SelectionChanged += (_, _) =>
        {
            if (services.SelectedItem is string service) host.Text = CloudCheck.Services[service] + ":443";
            result.Text = "";
        };
        var check = new Button { Content = "Check TLS" };
        CancellationTokenSource? pending = null;
        check.Click += async (_, _) =>
        {
            if (pending != null) { pending.Cancel(); return; }
            if (services.SelectedItem is not string service) return;
            using var stop = new CancellationTokenSource();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop.Token);
            deadline.CancelAfter(TimeSpan.FromSeconds(10));
            pending = stop;
            services.IsEnabled = false;
            check.Content = "Stop";
            result.Text = "Connecting…";
            try
            {
                await CloudCheck.RunAsync(service, deadline.Token);
                result.Text = "TLS connection verified";
            }
            catch (OperationCanceledException)
            {
                result.Text = stop.IsCancellationRequested ? "" : "No TLS connection within 10 seconds. Check DNS and firewall settings.";
            }
            catch (Exception e) when (e is IOException or System.Net.Sockets.SocketException or System.Security.Authentication.AuthenticationException)
            {
                result.Text = "Connection failed. Check the network and certificate trust.";
            }
            finally
            {
                pending = null;
                services.IsEnabled = true;
                check.Content = "Check TLS";
            }
        };
        panel.Unloaded += (_, _) => pending?.Cancel();
        panel.Children.Add(Heading("Provider connectivity"));
        panel.Children.Add(Note("Check whether this register can reach the selected service over TLS. No sign-in or payment data is sent."));
        panel.Children.Add(services);
        panel.Children.Add(host);
        panel.Children.Add(check);
        panel.Children.Add(result);
        panel.Children.Add(Note("This checks the register’s network only. Ask the supplier to verify terminal support, pairing and merchant access."));
        return panel;
    }

    private StackPanel PrinterPanel(bool drawer)
    {
        var panel = new StackPanel { Spacing = 14 };
        var check = new PrinterCheck();
        var address = new TextBox { Header = "Printer IP", Width = 164, PlaceholderText = "192.168.1.40", MaxLength = 15 };
        var instruction = Note(check.Instruction);
        var levels = Note("");
        var details = Note("");
        details.IsTextSelectionEnabled = true;
        var error = Note("");
        var read = new Button { Content = drawer ? "Read sensor" : "Check printer", IsEnabled = false };
        var reset = new Button { Content = "Reset" };
        var copyStatus = new Button { Content = "Copy report", Visibility = Visibility.Collapsed };
        ToolTipService.SetToolTip(copyStatus, "Copies the status and time without your printer address.");
        copyStatus.Click += (_, _) =>
        {
            if (check.Report(drawer) is not { } result) return;
            try
            {
                var data = new DataPackage();
                data.SetText(result);
                Clipboard.SetContent(data);
                copyStatus.Content = "Copied";
            }
            catch (Exception) { copyStatus.Content = "Clipboard unavailable. Retry"; }
        };
        CancellationTokenSource? reading = null;

        void Render()
        {
            instruction.Text = drawer ? check.Instruction : check.Status?.Summary ?? "";
            details.Text = check.Status is { } status ? $"{status.Detail}\n\nDLE EOT 1–4   {status.Bytes}" : "";
            levels.Text = check.Levels;
            error.Text = check.Error;
            copyStatus.Content = "Copy report";
            copyStatus.Visibility = reading == null && check.Report(drawer) != null ? Visibility.Visible : Visibility.Collapsed;
            read.IsEnabled = reading == null && address.Text.Length > 0;
            reset.Content = reading == null ? "Reset" : "Stop";
            address.IsEnabled = modes.IsEnabled = reading == null;
        }

        address.TextChanged += (_, _) => { check.Reset(); Render(); };
        reset.Click += (_, _) =>
        {
            if (reading != null) reading.Cancel();
            else { check.Reset(); Render(); }
        };
        read.Click += async (_, _) =>
        {
            if (reading != null) return;
            using var stop = new CancellationTokenSource();
            reading = stop;
            var task = check.ReadAsync(address.Text, drawer, stop.Token);
            Render();
            await task;
            reading = null;
            if (!closing) Render();
        };
        panel.Unloaded += (_, _) => reading?.Cancel();
        modes.SelectionChanged += (_, _) =>
        {
            if (reading == null) { check.Reset(); Render(); }
        };
        panel.Children.Add(Heading(drawer ? "Drawer sensor • ESC/POS" : "Receipt printer • ESC/POS"));
        panel.Children.Add(Note(drawer
            ? "Use a dedicated network printer with drawer feedback on pin 3 and no external buzzer. This only reads status. It cannot block checkout or record openings."
            : "Use a dedicated Ethernet or Wi-Fi printer that supports Epson real-time status. This reads the printer once without printing or changing settings."));
        panel.Children.Add(Row(address, Note("TCP 9100")));
        if (drawer) panel.Children.Add(instruction);
        panel.Children.Add(Row(read, reset, levels));
        if (!drawer)
        {
            panel.Children.Add(instruction);
            panel.Children.Add(details);
        }
        panel.Children.Add(error);
        panel.Children.Add(copyStatus);
        return panel;
    }

    private static StackPanel SerialPanel()
    {
        var panel = new StackPanel { Spacing = 14 };
        var ports = Note("");
        ports.IsTextSelectionEnabled = true;
        panel.Children.Add(Heading("Serial adapters"));
        panel.Children.Add(Note("For serial setups such as Ingenico Lane/3000 with Nets Viking. Leave live tills connected. Listing ports won’t open them or send any commands."));
        panel.Children.Add(ActionButton("List serial ports", () =>
        {
            try
            {
                using var map = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DEVICEMAP\SERIALCOMM");
                var names = map?.GetValueNames().Select(name => map.GetValue(name)).OfType<string>().Distinct().Order().ToArray();
                ports.Text = names is { Length: > 0 } ? string.Join("\n", names) : "No serial adapters found";
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException)
            {
                ports.Text = "Cannot list serial ports";
            }
        }));
        panel.Children.Add(Note("A port identifies a possible adapter only. Nets Viking payments require a supplier-enabled integration such as BAXI."));
        panel.Children.Add(ports);
        return panel;
    }

    private Button OnlineButton(string title, Func<Task> run) => ActionButton(title, async () =>
    {
        if (nexi.Busy) return;
        modes.IsEnabled = false;
        simulator.Children.Clear();
        simulator.Children.Add(Note("Waiting for Nexi…"));
        await run();
        if (closing) return;
        modes.IsEnabled = true;
        ShowSimulator();
    });

    private async Task PasteAsync()
    {
        string json;
        try { json = await Clipboard.GetContent().GetTextAsync(); }
        catch (Exception) { json = ""; }
        await nexi.ConnectAsync(json);
    }

    private void ShowSimulator()
    {
        updates.Refresh();
        simulator.Children.Clear();
        var title = Heading("Nexi POS API");
        if (nexi.Terminal == null)
        {
            simulator.Children.Add(title);
            simulator.Children.Add(Note("Test SmartPOS purchases and refunds online without a card. The P300 and N950 use this API. Ingenico Viking uses a separate protocol."));
            simulator.Children.Add(new HyperlinkButton
            {
                Content = "1. Create a simulator on Nexi’s site ↗",
                NavigateUri = new Uri("https://developer.npay.eu/nexi-pos-api/docs/getting-started/#creating-a-simulator")
            });
            simulator.Children.Add(Note("2. Copy the complete JSON block. Keep it private to resume this simulator later."));
            simulator.Children.Add(OnlineButton("Paste JSON and connect", PasteAsync));
            simulator.Children.Add(Note("Only simulator credentials and test requests go to Nexi. Credentials stay in memory. The app saves unfinished test IDs, amounts and decisions locally."));
        }
        else
        {
            simulator.Children.Add(Row(title, Note(nexi.Terminal), ActionButton("Disconnect", () => { nexi.Disconnect(); ShowSimulator(); })));
            if (nexi.Pending == null)
            {
                var amount = new TextBox { Header = "NOK", Text = testAmount, Width = 106, MaxLength = 11 };
                var scenarios = new ComboBox
                {
                    PlaceholderText = "Scenarios", Width = 172,
                    ItemsSource = new[] {
                        "Two-second delay", "Instant approval", "Rejected", "Customer cancelled", "Card removed", "Issuer error",
                        "Internal error", "Network error", "Card refused", "Contactless with PIN", "Verified contactless",
                        "Chip without PIN", "Chip with PIN", "Stripe with signature", "Stripe with PIN", "Alternate chip",
                        "Tip", "Surcharge", "Currency conversion", "30-second delay", "Loyalty"
                    }
                };
                scenarios.SelectionChanged += (_, _) =>
                {
                    if (scenarios.SelectedIndex >= 0) amount.Text = $"1000.{scenarios.SelectedIndex + 1:00}";
                };
                var buy = OnlineButton("Test purchase", () => nexi.PurchaseAsync(testAmount));
                buy.IsEnabled = Checkout.Valid(testAmount);
                amount.TextChanged += (_, _) =>
                {
                    testAmount = amount.Text;
                    buy.IsEnabled = Checkout.Valid(testAmount);
                    if (scenarios.SelectedIndex >= 0 && testAmount != $"1000.{scenarios.SelectedIndex + 1:00}")
                        scenarios.SelectedIndex = -1;
                };
                var actions = Row(amount, scenarios, buy);
                if (nexi.Refundable) actions.Children.Add(OnlineButton("Full refund", nexi.RefundAsync));
                simulator.Children.Add(actions);
            }
            else if (nexi.CanConfirm)
                simulator.Children.Add(Row(OnlineButton("Confirm test", () => nexi.ResumeAsync()),
                    OnlineButton("Cancel test", () => nexi.ResumeAsync(true))));
            else simulator.Children.Add(OnlineButton("Resume test", () => nexi.ResumeAsync()));
            if ((nexi.Pending?.Id ?? nexi.Result?.ExternalId) is string id)
                simulator.Children.Add(new TextBlock { Text = id, IsTextSelectionEnabled = true });
        }
        simulator.Children.Add(Note(nexi.Message));
        if (nexi.Result is not { } result) return;
        if (result.TotalAmount is long total)
        {
            var text = $"Total NOK {total / 100m:F2}";
            if (result.TipAmount is long tip) text += $"   Tip NOK {tip / 100m:F2}";
            if (result.SurchargeAmount is long fee) text += $"   Surcharge NOK {fee / 100m:F2}";
            simulator.Children.Add(Heading(text));
        }
        if (result.PaymentMethodDetails?.CardScheme is string scheme
            && System.Text.RegularExpressions.Regex.IsMatch(scheme, @"\A[A-Z_]{1,32}\z"))
            simulator.Children.Add(Note("Simulated card network • " + (scheme == "BANKAXEPT" ? "BankAxept" : scheme)));
        if (result.PaymentMethodDetails?.PinRetryLimitExceeded == true)
            simulator.Children.Add(Note("PIN retry limit reached. Check the mandatory text on the customer receipt."));
        if (result.ReceiptDetailsCustomer != null)
            simulator.Children.Add(new TextBlock { Text = result.ReceiptDetailsCustomer, IsTextSelectionEnabled = true,
                FontFamily = new Microsoft.UI.Xaml.Media.FontFamily("Consolas"), TextWrapping = TextWrapping.Wrap });
    }
}
