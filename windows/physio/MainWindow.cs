using System.Text.Json;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using ReAI.Physio.Core;
using Windows.Graphics;
using Windows.Storage;
using Windows.Storage.Pickers;
using Windows.UI;

namespace ReAI.Physio;

public sealed partial class MainWindow : Window
{
    private readonly StackPanel list = Stack(6);
    private readonly StackPanel page = Stack(15);
    private readonly TextBox search = new() { PlaceholderText = "Find a case" };
    private readonly TextBlock state = Text("On this PC", 13);
    private Button finish = null!;
    private Journal journal = Journal.Examples();
    private CaseFile current = null!;
    private int index;
    private Visit Note => current.Visits[index];
    private DateTime month = DateTime.Today;
    private bool temporary, saving, dirty, closing;

    public MainWindow()
    {
        Title = "ReAI Physio";
        SystemBackdrop = new MicaBackdrop();
        var area = DisplayArea.GetFromWindowId(AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
        var width = Math.Min(1190, area.Width);
        var height = Math.Min(860, area.Height - 20);
        AppWindow.MoveAndResize(new RectInt32(area.X + (area.Width - width) / 2,
            area.Y + (area.Height - height) / 2, width, height));
        AppWindow.SetIcon(Path.Combine(AppContext.BaseDirectory, "Assets", "physio.ico"));
        var left = Stack(14);
        left.Width = 246;
        left.Padding = new Thickness(20);
        var brand = Text("Physio", 28, true);
        brand.Foreground = Teal();
        left.Children.Add(brand);
        left.Children.Add(search);
        left.Children.Add(Text("CASELOAD", 12, true));
        left.Children.Add(list);
        left.Children.Add(ActionButton("Private practice…", () => { if (!saving) Gate(); }));
        left.Children.Add(ActionButton("Monthly summary", Summary));
        left.Children.Add(ActionButton("Export journal…", async () => await Export(false)));
        left.Children.Add(ActionButton("Reset demo…", Reset));
        left.Children.Add(state);
        var right = Stack(14);
        right.Padding = new Thickness(24, 16, 24, 24);
        right.Children.Add(Text("Preview   •   Fictional cases only. Never enter real patient data.", 14, true));
        right.Children.Add(page);
        var layout = new Grid { MinWidth = 940 };
        layout.ColumnDefinitions.Add(new() { Width = GridLength.Auto });
        layout.ColumnDefinitions.Add(new());
        layout.Children.Add(left);
        Grid.SetColumn(right, 1);
        layout.Children.Add(right);
        var viewer = new ScrollViewer { Content = layout, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto };
        demoView = viewer;
        Content = viewer;
        viewer.SizeChanged += (_, _) => layout.Width = Math.Max(940, viewer.ActualWidth - 18);
        viewer.IsEnabled = false;
        layout.Loaded += async (_, _) =>
        {
            if (current != null) return;
            try { journal = await Store.Load(); }
            catch { temporary = true; state.Text = "Could not open saved demo. This session is temporary. Files left untouched."; }
            Select(journal.Cases[0]);
            viewer.IsEnabled = true;
        };
        search.TextChanged += (_, _) => Cases();
        AppWindow.Closing += (_, args) =>
        {
            if (disk != null) LockPractice();
            if (!saving) return;
            closing = true;
            viewer.IsEnabled = false;
            args.Cancel = true;
        };
        InitializePractice();
    }

    private Button FinishButton()
    {
        var button = ActionButton("Finalize visit");
        button.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        button.Click += async (_, _) =>
        {
            if (!Note.Ready()) return;
            if (!await Confirm("Finalize this demo visit?", "The original note and amounts will be locked. You can append a dated correction.", "Finalize")) return;
            Note.Finalized = DateTimeOffset.Now;
            Changed();
            ShowVisit();
        };
        return button;
    }

    private async void Changed()
    {
        finish.IsEnabled = Note.Ready();
        if (temporary) return;
        dirty = true;
        if (saving) return;
        saving = true;
        state.Text = "Saving…";
        try
        {
            while (dirty)
            {
                dirty = false;
                await Store.Save(JsonSerializer.SerializeToUtf8Bytes(journal));
            }
            state.Text = "On this PC";
        }
        catch
        {
            state.Text = "Save failed. Export before quitting.";
            closing = false;
            if (Content is ScrollViewer viewer) viewer.IsEnabled = true;
        }
        finally { saving = false; }
        if (closing) Close();
    }

    private void Cases()
    {
        list.Children.Clear();
        foreach (var c in journal.Cases.Where(c => (c.Name + " " + c.Focus).Contains(search.Text, StringComparison.OrdinalIgnoreCase)))
        {
            var button = ActionButton(c.Name, () => Select(c));
            var label = Stack(3);
            label.Children.Add(Text(c.Name, 15, true));
            label.Children.Add(Text(c.Focus + (c.Visits[^1].Finalized == null ? "   ·   Draft" : ""), 13));
            button.Content = label;
            button.Padding = new Thickness(12, 10, 12, 10);
            if (c == current) button.BorderBrush = Teal();
            list.Children.Add(button);
        }
    }

    private void Select(CaseFile person)
    {
        current = person;
        index = current.Visits.Count - 1;
        ShowVisit();
    }

    private void ShowVisit()
    {
        Cases();
        page.Children.Clear();
        finish = FinishButton();
        var v = Note;
        var locked = v.Finalized != null;
        var title = Stack(3);
        var focus = Text(current.Focus.ToUpperInvariant(), 12, true);
        focus.Foreground = Teal();
        title.Children.Add(focus);
        title.Children.Add(Text(current.Name, 28, true));
        title.Children.Add(Text(current.Goal, 16));
        var book = ActionButton(locked ? "+ New visit" : "Reschedule", Book);
        book.IsEnabled = !locked || current.Visits[^1].Finalized != null;
        if (!book.IsEnabled) ToolTipService.SetToolTip(book, "Finalize the current visit before booking another.");
        page.Children.Add(Columns(title, book, 3));
        page.Children.Add(Columns(Metric("Pain", x => x.Pain, n => v.Pain = n),
            Metric("Function", x => x.Function, n => v.Function = n)));
        var history = new ComboBox
        {
            ItemsSource = current.Visits.Select((x, i) => $"Visit {i+1}   ·   {x.Start.LocalDateTime:g}   ·   {(x.Finalized == null ? "Draft" : "Final")}").ToArray(),
            SelectedIndex = index
        };
        history.SelectionChanged += (_, _) =>
        {
            if (history.SelectedIndex < 0 || index == history.SelectedIndex) return;
            index = history.SelectedIndex;
            ShowVisit();
        };
        page.Children.Add(history);
        if (index > 0) page.Children.Add(Text("Previous plan    " + current.Visits[index - 1].Plan, 14));
        var fields = Stack(12);
        fields.Children.Add(Columns(Field("Symptoms & activity", v.Report, s => v.Report = s),
            Field("Examination", v.Findings, s => v.Findings = s)));
        fields.Children.Add(Columns(Field("Assessment", v.Assessment, s => v.Assessment = s),
            Field("Plan & home exercises", v.Plan, s => v.Plan = s)));
        var fees = Row();
        fees.Children.Add(Amount("Patient (kr)", v.Patient, n => v.Patient = n));
        fees.Children.Add(Amount("Helfo (kr)", v.Helfo, n => v.Helfo = n));
        var payment = new ComboBox { Header = "Patient payment", ItemsSource = Journal.Methods, SelectedItem = v.Payment, IsEnabled = !locked };
        payment.SelectionChanged += (_, _) =>
        {
            if (payment.SelectedItem is string method && !locked) { v.Payment = method; Changed(); }
        };
        fees.Children.Add(payment);
        fields.Children.Add(fees);
        page.Children.Add(Card(fields));
        if (!locked)
        {
            finish.IsEnabled = v.Ready();
            var caption = v.Start > DateTimeOffset.Now ? "Scheduled visit" : "Complete all four fields. Finalizing locks the original note.";
            page.Children.Add(Columns(Text(caption, 13), finish, 3));
        }
        else
        {
            page.Children.Add(Text($"Finalized {v.Finalized:g}   ·   Demo therapist", 14, true));
            foreach (var a in v.Additions) page.Children.Add(Text($"{a.Date:g}   ·   {a.Text}", 14));
            var add = new TextBox { PlaceholderText = "Dated correction or addition", TextWrapping = TextWrapping.Wrap, AcceptsReturn = true };
            page.Children.Add(Columns(add, ActionButton("Add note", () =>
            {
                if (string.IsNullOrWhiteSpace(add.Text)) return;
                v.Additions.Add(new(DateTimeOffset.Now, add.Text));
                Changed();
                ShowVisit();
            }), 4));
        }
    }

    private Border Metric(string label, Func<Visit, int?> read, Action<int?> write)
    {
        var body = Stack(8);
        var history = current.Visits.Take(index).Select(v => read(v)?.ToString() ?? "–").TakeLast(6);
        var title = Text($"{label}   {read(Note)?.ToString() ?? "–"} / 10", 15, true);
        title.Foreground = Teal();
        body.Children.Add(Columns(title, Text("Prior   " + string.Join(" → ", history), 13), 1));
        var choices = new Grid { ColumnSpacing = 2 };
        for (int i = 0; i <= 10; i++)
        {
            int number = i;
            choices.ColumnDefinitions.Add(new());
            var button = ActionButton(i.ToString(), () =>
            {
                write(read(Note) == number ? null : number);
                Changed();
                ShowVisit();
            });
            button.IsEnabled = Note.Finalized == null;
            button.MinWidth = 0;
            button.Padding = new Thickness(1, 5, 1, 5);
            button.HorizontalContentAlignment = HorizontalAlignment.Center;
            if (i == read(Note)) button.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
            Grid.SetColumn(button, i);
            choices.Children.Add(button);
        }
        body.Children.Add(choices);
        return Card(body);
    }

    private TextBox Field(string title, string content, Action<string> write)
    {
        var box = new TextBox { Header = title, Text = content, MinHeight = 82, IsReadOnly = Note.Finalized != null,
            TextWrapping = TextWrapping.Wrap, AcceptsReturn = true, IsSpellCheckEnabled = false, IsTextPredictionEnabled = false };
        box.TextChanged += (_, _) => { if (!box.IsReadOnly) { write(box.Text); Changed(); } };
        return box;
    }

    private TextBox Amount(string title, int value, Action<int> write)
    {
        var box = new TextBox { Header = title, Text = value.ToString(), IsReadOnly = Note.Finalized != null, Width = 115, MaxLength = 5 };
        box.BeforeTextChanging += (_, e) => e.Cancel = e.NewText.Any(c => !char.IsAsciiDigit(c));
        box.TextChanged += (_, _) => { if (!box.IsReadOnly) { write(int.TryParse(box.Text, out int n) ? n : 0); Changed(); } };
        return box;
    }

    private async void Book()
    {
        var initial = Note.Finalized == null ? Note.Start.LocalDateTime : DateTime.Today.AddDays(7).AddHours(9);
        var date = new CalendarDatePicker { Date = initial };
        var time = new TimePicker { ClockIdentifier = "24HourClock", MinuteIncrement = 5, Time = new TimeSpan(initial.Hour, initial.Minute / 5 * 5, 0) };
        var body = Stack(12);
        body.Children.Add(date);
        body.Children.Add(time);
        if (!await Confirm("Visit · 30 min", body, "Save time") || date.Date is not { } day) return;
        var start = day.Date + time.Time;
        if (TimeZoneInfo.Local.IsInvalidTime(start) || !journal.Book(current, start))
        {
            await Message("Choose a free 30-minute slot after the last visit.");
            return;
        }
        Select(current);
        Changed();
    }

    private void Summary()
    {
        page.Children.Clear();
        page.Children.Add(Text("Monthly summary", 28, true));
        var navigation = Row();
        navigation.Children.Add(ActionButton("Previous", () => { month = month.AddMonths(-1); Summary(); }));
        navigation.Children.Add(Text(month.ToString("MMMM yyyy"), 18, true));
        navigation.Children.Add(ActionButton("Next", () => { month = month.AddMonths(1); Summary(); }));
        page.Children.Add(navigation);
        page.Children.Add(Text("Finalized demo visits by treatment month. Payments are assumed to occur at the visit. No claims or entries are sent.", 15));
        var totals = Stack(16);
        foreach (var (name, value) in journal.Totals(month))
            totals.Children.Add(Columns(Text(name, 16, name == "Revenue"), Text($"{value} kr", 16, true), 3));
        page.Children.Add(Card(totals));
        page.Children.Add(ActionButton("Export totals as CSV…", async () => await Export(true)));
        page.Children.Add(Text("Only month, category and amount. No names or notes.", 13));
    }

    private async Task Export(bool totals)
    {
        try
        {
            if (!totals && !await Confirm("Export the entire demo?", "The JSON file includes all notes as plain text.", "Export")) return;
            var picker = new FileSavePicker { SuggestedFileName = totals ? "Physio-summary" : "Physio-demo" };
            WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(this));
            picker.FileTypeChoices.Add(totals ? "Summary" : "Journal", new[] { totals ? ".csv" : ".json" });
            if (await picker.PickSaveFileAsync() is { } file)
                await FileIO.WriteTextAsync(file, totals ? journal.Csv(month) : journal.Export());
        }
        catch { await Message("Could not export this file."); }
    }

    private async void Reset()
    {
        if (!await Confirm("Reset demo?", "This replaces your local changes with fresh examples. Export first to keep a copy.", "Reset")) return;
        journal = Journal.Examples();
        month = DateTime.Today;
        search.Text = "";
        Select(journal.Cases[0]);
        Changed();
    }

    private async Task<bool> Confirm(string title, object content, string action) =>
        await new ContentDialog { XamlRoot = Content.XamlRoot, Title = title, Content = content,
            PrimaryButtonText = action, CloseButtonText = "Cancel" }.ShowAsync() == ContentDialogResult.Primary;

    private async Task Message(string message) =>
        await new ContentDialog { XamlRoot = Content.XamlRoot, Title = "ReAI Physio", Content = message, CloseButtonText = "OK" }.ShowAsync();

    private static SolidColorBrush Teal() => new(Color.FromArgb(255, 12, 139, 124));
    private static StackPanel Stack(double gap) => new() { Spacing = gap };
    private static StackPanel Row() => new() { Orientation = Orientation.Horizontal, Spacing = 14 };
    private static TextBlock Text(string text, double size, bool bold = false) => new()
    {
        Text = text, FontSize = size, TextWrapping = TextWrapping.Wrap, VerticalAlignment = VerticalAlignment.Center,
        FontWeight = bold ? Microsoft.UI.Text.FontWeights.SemiBold : Microsoft.UI.Text.FontWeights.Normal
    };
    private static Border Card(UIElement content) => new() { Child = content, CornerRadius = new CornerRadius(14),
        Padding = new Thickness(16), Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"] };
    private static Button ActionButton(string title, Action? action = null)
    {
        var button = new Button { Content = title, HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Left };
        if (action != null) button.Click += (_, _) => action();
        return button;
    }

    private static Grid Columns(FrameworkElement left, FrameworkElement right, int weight = 1)
    {
        var grid = new Grid { ColumnSpacing = 16 };
        grid.ColumnDefinitions.Add(new() { Width = new GridLength(weight, GridUnitType.Star) });
        grid.ColumnDefinitions.Add(new());
        Grid.SetColumn(right, 1);
        grid.Children.Add(left);
        grid.Children.Add(right);
        return grid;
    }
}
