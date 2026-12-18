using Microsoft.UI.Xaml;

namespace ReAI.TerminalCheck;

public partial class App : Application
{
    private readonly Mutex singleInstance = new(false, "Local\\ReAI.TerminalCheck");
    private MainWindow? window;

    public App() => InitializeComponent();

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        if (ReAI.Updates.Updater.Installed(Environment.GetCommandLineArgs()) || !singleInstance.WaitOne(0)) { Exit(); return; }
        window = new MainWindow();
        window.Activate();
    }
}
