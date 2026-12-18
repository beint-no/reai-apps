using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ReAI.TerminalCheck.Core;

namespace ReAI.TerminalCheck;

public sealed partial class MainWindow
{
    private StackPanel SmartPOSPanel()
    {
        var panel = new StackPanel { Spacing = 12 };
        var register = registerServer;
        var code = new PasswordBox { PlaceholderText = "Register pairing code", MaxLength = 340 };
        var refresh = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        refresh.Tick += async (_, _) =>
        {
            if (register.Busy || closing) return;
            refresh.Stop();
            modes.IsEnabled = false;
            await register.SendAsync("current");
            if (!closing) { modes.IsEnabled = true; Render(); }
        };
        Closed += (_, _) => refresh.Stop();

        Button Send(string label, string action, bool pair = false) => ActionButton(label, async () =>
        {
            if (register.Busy) return;
            var input = pair ? code.Password : null;
            code.Password = "";
            refresh.Stop();
            modes.IsEnabled = false;
            panel.Children.Clear();
            panel.Children.Add(Note("Checking register…"));
            await register.SendAsync(action, input);
            if (!closing)
            {
                modes.IsEnabled = true;
                Render();
            }
        });

        void Render()
        {
            updates.Refresh();
            refresh.Stop();
            if (register.Order?.Phase is "pending" or "settling" or "verifying") refresh.Start();
            panel.Children.Clear();
            panel.Children.Add(Heading("Nets SmartPOS • Pilot"));
            if (register.Host == null)
            {
                panel.Children.Add(Note("Use a pairing code from a trusted server. A paired physical terminal can move real money. Never paste provider keys here."));
                panel.Children.Add(code);
                panel.Children.Add(Row(Send("Connect", "current", true), new HyperlinkButton
                {
                    Content = "Server setup ↗",
                    NavigateUri = new Uri("https://github.com/beint-no/reai-apps/tree/main/tools/terminal-check")
                }));
            }
            else
            {
                panel.Children.Add(Note(register.Host));
                var actions = Row();
                if (register.Order is { } order)
                {
                    panel.Children.Add(Heading($"{(order.Live ? "LIVE" : "SIMULATION")} • {order.Terminal}   {order.Scheme}"));
                    if (order.Amount is long ore)
                        panel.Children.Add(Heading($"{order.Operation} • NOK {ore / 100}.{ore % 100:D2} • {order.Reference}"));
                    panel.Children.Add(Note(order.Headline));
                    if (order.Customer != null || order.Merchant != null)
                    {
                        var receipt = new TextBlock
                        {
                            Text = (order.Customer == null ? "" : "Customer\n" + order.Customer)
                                + (order.Merchant == null ? "" : "\nMerchant\n" + order.Merchant),
                            FontFamily = new FontFamily("Consolas"), IsTextSelectionEnabled = true
                        };
                        panel.Children.Add(new ScrollViewer { Content = receipt, MaxHeight = 136 });
                    }
                    if (order.Phase == "ready")
                        actions.Children.Add(Send(order.Live ? $"Start live {order.Operation}" : "Start simulation", "start"));
                    if (order.Phase == "review")
                    {
                        var recorded = new CheckBox { Content = "Order recorded and receipt issued" };
                        var confirm = Send("Confirm", "confirm");
                        confirm.IsEnabled = false;
                        recorded.Checked += (_, _) => confirm.IsEnabled = true;
                        recorded.Unchecked += (_, _) => confirm.IsEnabled = false;
                        panel.Children.Add(recorded);
                        actions.Children.Add(confirm);
                    }
                    if (order.Phase is "ready" or "pending" or "unsupported" or "review")
                        actions.Children.Add(Send("Cancel order", "cancel"));
                }
                bool pending = register.Order?.Phase == "pending";
                actions.Children.Add(Send(pending ? "Check result" : "Refresh", pending ? "check" : "current"));
                actions.Children.Add(ActionButton("Disconnect", () =>
                {
                    if (register.Busy) return;
                    register.Disconnect();
                    Render();
                }));
                panel.Children.Add(actions);
            }
            if (register.Error.Length > 0) panel.Children.Add(Note(register.Error));
        }

        modes.SelectionChanged += (_, _) => { register.Disconnect(); code.Password = ""; Render(); };
        Render();
        return panel;
    }
}
