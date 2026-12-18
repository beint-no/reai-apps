using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace ReAI.Updates;

internal sealed class UpdateControl
{
    public Button Button { get; } = new();
    public TextBlock Message { get; } = new() { TextWrapping = TextWrapping.Wrap, Visibility = Visibility.Collapsed };

    private readonly Version version;
    private readonly Updater updater;
    private readonly Func<bool> idle;
    private readonly Action quit;
    private readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromMinutes(15) };
    private readonly CancellationTokenSource lifetime = new();
    private DateTimeOffset nextCheck;
    private string? staged;
    private bool checking;

    public UpdateControl(Window window, string app, string product, Func<bool> idle, Action quit)
    {
        this.idle = idle;
        this.quit = quit;
        var assembly = typeof(UpdateControl).Assembly.GetName().Version!;
        version = new(assembly.Major, assembly.Minor, assembly.Build);
        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ReAI", app, "update");
        updater = new Updater(app, product, version, folder);
        Button.Click += async (_, _) => await Check(manual: true);
        Refresh();
        if (version == new Version(0, 0, 0)) return;

        window.Closed += (_, _) =>
        {
            lifetime.Cancel();
            timer.Stop();
            if (staged == null || !idle()) return;
            try { Updater.Apply(staged, relaunch: false); }
            catch (Exception) { /* Keep the download for the next launch. */ }
        };
        timer.Tick += async (_, _) => await Check(manual: false);
        window.DispatcherQueue.TryEnqueue(async () =>
        {
            if (lifetime.IsCancellationRequested) return;
            timer.Start();
            await Check(manual: false);
        });
    }

    public void Refresh()
    {
        Button.Content = staged != null ? "Restart to update" : checking ? "Checking for updates…" : "Check for updates";
        Button.IsEnabled = version != new Version(0, 0, 0) && !checking && idle();
    }

    private void Show(string text)
    {
        Message.Text = text;
        Message.Visibility = text.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
    }

    private async Task Check(bool manual)
    {
        if (checking || lifetime.IsCancellationRequested || !idle()) return;
        try
        {
            if (staged != null)
            {
                if (!manual) return;
                Updater.Apply(staged, relaunch: true);
                staged = null;
                quit();
                return;
            }
            if (!manual && DateTimeOffset.UtcNow < nextCheck) return;
            checking = true;
            Refresh();
            updater.Clean();
            staged = updater.Staged;
            if (staged == null)
            {
                if (!manual && DateTime.Today.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return;
                if (manual) Show("");
                nextCheck = DateTimeOffset.UtcNow.AddDays(1);
                await updater.Download(lifetime.Token);
                if (lifetime.IsCancellationRequested) return;
                staged = updater.Staged;
            }
            if (staged != null) Show("Update ready. Restart now or install when you quit the app.");
            else if (manual) Show($"You have the latest version ({version}).");
        }
        catch (Exception)
        {
            if (manual && !lifetime.IsCancellationRequested)
                Show("Could not update the app. Check your connection and folder permissions, or download it from apps.reai.no.");
        }
        finally
        {
            checking = false;
            if (!lifetime.IsCancellationRequested) Refresh();
        }
    }
}
