using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using ReAI.Physio.Core;
using Windows.Storage.Pickers;

namespace ReAI.Physio;

public sealed partial class MainWindow
{
    private const string Care = "Direct care", Rights = "Patient rights";
    private const string Template = """
        Dato, sted og kontaktform:
        Anamnese, mål og funksjon:
        Smerte og undersøkelse:
        Vurdering:
        Tiltak, informasjon og samtykke:
        Hjemmeøvelser og videre plan:
        """;
    private readonly DispatcherTimer idle = new() { Interval = TimeSpan.FromSeconds(5) };
    private DateTimeOffset active;
    private readonly DispatcherTimer autosave = new() { Interval = TimeSpan.FromSeconds(2) };
    private PracticeStore? disk;
    private ScrollViewer demoView = null!;
    private string purpose = Care, selected = "", section = "Visits", filter = "";
    private StackPanel body = null!;
    private TextBox? draft;
    private bool changed;
    private ContentDialog? activeDialog;
    private TextBlock notice = Text("", 14, true);
    private Practice Data => disk!.Value;
    private Patient Person => Data.People.Single(p => p.Id == selected);
    private static TextBox Input(string hint, string text = "", bool lines = false) => new()
    {
        Header = hint, Text = text, IsSpellCheckEnabled = false, IsTextPredictionEnabled = false,
        AcceptsReturn = lines, TextWrapping = TextWrapping.Wrap, MinHeight = lines ? 100 : 32
    };

    private void InitializePractice()
    {
        autosave.Tick += (_, _) =>
        {
            autosave.Stop();
            if (changed && SaveNote(false)) notice.Text = "Draft saved";
        };
        idle.Tick += (_, _) =>
        {
            if (disk != null && ((DateTimeOffset.UtcNow - active).TotalMinutes >= 5 ||
                Data.Expires <= DateTimeOffset.UtcNow.ToUnixTimeSeconds())) LockPractice();
        };
        if (File.Exists(PracticeStore.Location)) Gate();
    }

    private async Task<string?> Pick(bool folder)
    {
        var window = WinRT.Interop.WindowNative.GetWindowHandle(this);
        if (folder)
        {
            var picker = new FolderPicker();
            picker.FileTypeFilter.Add("*");
            WinRT.Interop.InitializeWithWindow.Initialize(picker, window);
            return (await picker.PickSingleFolderAsync())?.Path;
        }
        var open = new FileOpenPicker();
        open.FileTypeFilter.Add(".rphy");
        WinRT.Interop.InitializeWithWindow.Initialize(open, window);
        return (await open.PickSingleFileAsync())?.Path;
    }

    private void Gate(string? source = null, string message = "")
    {
        var exists = File.Exists(PracticeStore.Location);
        var create = !exists && source == null;
        string? folder = null;
        var panel = Stack(12);
        panel.Width = 580;
        panel.Padding = new(30);
        panel.Children.Add(Text("Private practice", 30, true));
        panel.Children.Add(Text("Single practitioner · Evaluation only. Use invented data until clinical readiness is verified.", 15));
        var name = Input("Therapist · full name and HPR number");
        var clinic = Input("Clinic · name, organisation number and contact details");
        if (create) { panel.Children.Add(name); panel.Children.Add(clinic); }
        if (source != null) panel.Children.Add(Text("Restore from " + Path.GetFileName(source), 14));
        var pass = new PasswordBox { Header = "Passphrase · at least 16 characters" };
        var repeat = new PasswordBox { Header = "Repeat passphrase" };
        panel.Children.Add(pass);
        if (create) panel.Children.Add(repeat);
        var destination = Text(exists ? "Use saved location" : "Select a separate protected drive", 14);
        panel.Children.Add(ActionButton("Backup folder…", async () =>
        {
            try { if (await Pick(true) is { } chosen) destination.Text = folder = chosen; }
            catch { destination.Text = "Unable to choose this folder."; }
        }));
        panel.Children.Add(destination);
        panel.Children.Add(Text("Each change refreshes today's encrypted copy. Keep older days offline. Store your passphrase separately. A lost passphrase cannot be recovered. Restore to an empty workspace with a fresh backup folder.", 14));
        var renew = new CheckBox { Content = Text("I am the authorised practitioner. Grant or renew access for one year if needed.", 14) };
        panel.Children.Add(renew);
        var status = Text(message, 14, true);
        panel.Children.Add(status);
        var buttons = Row();
        buttons.Children.Add(ActionButton(create ? "Create workspace" : source != null ? "Restore & open" : "Unlock", () =>
        {
            if (pass.Password.Trim().Length < 16 || (!exists && folder == null) ||
                (create && (renew.IsChecked != true || name.Text.Trim().Length == 0 || clinic.Text.Trim().Length == 0 ||
                pass.Password != repeat.Password)))
            { status.Text = "Check all fields, passphrase and authority."; return; }
            try
            {
                var fresh = create ? new Practice { Actor = name.Text.Trim(), Clinic = clinic.Text.Trim(), Backup = folder! } : null;
                disk = new PracticeStore(pass.Password, fresh, source);
                var operation = create ? "Created · authorised" : source != null ? "Restored backup" : "Unlocked";
                bool expired = Data.Expires <= DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                if (expired && renew.IsChecked != true) throw new UnauthorizedAccessException();
                disk.Commit(operation + (expired ? " · renewed" : ""), "Practice administration", "Patient directory · names and identifiers", change: d =>
                {
                    if (folder != null) d.Backup = folder;
                    if (expired) d.Expires = DateTimeOffset.UtcNow.AddDays(365).ToUnixTimeSeconds();
                });
                active = DateTimeOffset.UtcNow;
                idle.Start();
                Desk();
            }
            catch
            {
                disk?.Dispose(); disk = null;
                try
                {
                    File.AppendAllText(PracticeStore.Location + ".access", Practice.Stamp() + " · Workspace unlock or recovery failed\n");
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                status.Text = "Cannot open. Check passphrase, authority, file and backup drive. Recover into a fresh backup folder.";
            }
            finally { pass.Password = repeat.Password = ""; }
        }));
        if (!exists) buttons.Children.Add(ActionButton(source == null ? "Restore backup…" : "Cancel restore", async () =>
        {
            try { if (source != null) Gate(); else if (await Pick(false) is { } path) Gate(path); }
            catch { status.Text = "Could not select a backup."; }
        }));
        buttons.Children.Add(ActionButton("Return to demo", () => Content = demoView));
        panel.Children.Add(buttons);
        Content = new ScrollViewer { Content = panel };
    }

    private void LockPractice()
    {
        if (disk == null) return;
        idle.Stop(); autosave.Stop();
        activeDialog?.Hide();
        var ok = !changed || SaveNote(false);
        ok &= Commit("Locked", "End of session", "Workspace");
        disk.Dispose(); disk = null;
        purpose = Care; selected = filter = ""; section = "Visits";
        changed = false; draft = null; body = null!;
        notice.Text = "";
        Gate(ok ? "" : "Save failed before lock. Check your journal and backup drive.");
    }

    private bool Commit(string operation, string basis, string scope, string patient = "*", Action<Practice>? change = null)
    {
        if (disk == null) return false;
        try { disk.Commit(operation, basis, scope, patient, change); notice.Text = ""; return true; }
        catch { notice.Text = "Action blocked. Check backup drive, space and authority. Verify the newest backup before recovery."; return false; }
    }

    private bool CanLeave()
    {
        if (!changed) return true;
        notice.Text = "Save the draft before leaving this record.";
        return false;
    }

    private void Desk()
    {
        draft = null;
        var left = Stack(12);
        left.Padding = new(18);
        left.Width = 276;
        var title = Text("Physio", 28, true);
        title.Foreground = Teal();
        left.Children.Add(title);
        left.Children.Add(Text(Data.Actor, 15, true));
        left.Children.Add(Text(Data.Clinic, 13));
        var reason = new ComboBox { Header = "Purpose", ItemsSource = new[] { Care, Rights, "Audit review" }, SelectedItem = purpose };
        reason.SelectionChanged += (_, _) =>
        {
            if (reason.SelectedItem is not string choice || purpose == choice) return;
            if (!CanLeave()) { reason.SelectedItem = purpose; return; }
            purpose = choice; selected = ""; section = "Visits"; Desk();
        };
        left.Children.Add(reason);
        var find = Input("Name or patient identifier", filter);
        left.Children.Add(find);
        var add = ActionButton("Register patient", () =>
        {
            if (!CanLeave()) return;
            selected = ""; section = "Register"; Desk();
        });
        add.IsEnabled = purpose == Care;
        left.Children.Add(add);
        var people = Stack(6);
        void Refresh()
        {
            people.Children.Clear();
            foreach (var p in Data.People.Where(p => (p.Name + " " + p.Reference).Contains(filter, StringComparison.OrdinalIgnoreCase)))
            {
                var button = ActionButton(p.Name + (p.Blocked ? " · Restricted" : "") + "\n" + p.Reference, () => OpenPatient(p.Id));
                if (p.Id == selected) button.BorderBrush = Teal();
                people.Children.Add(button);
            }
        }
        find.TextChanged += (_, _) => { filter = find.Text; Refresh(); };
        Refresh();
        left.Children.Add(new ScrollViewer { Content = people, MaxHeight = 295 });
        left.Children.Add(ActionButton("Audit & recovery", () =>
        {
            if (!CanLeave() || !Commit("Reviewed audit", "Internal control", "Full event log")) return;
            selected = ""; section = "Audit"; Desk();
        }));
        left.Children.Add(ActionButton("Lock now", LockPractice));
        body = Stack(14);
        body.Padding = new(24);
        body.Children.Add(Text("Evaluation · Fictional details only    ·    Encrypted    ·    5 min lock", 14, true));
        notice = Text("", 14, true);
        body.Children.Add(notice);
        if (section == "Register") Profile(null);
        else if (section == "Audit") AuditView();
        else if (selected != "") PatientView();
        else body.Children.Add(Text("Choose your purpose before opening a record. Each access is logged. Use Patient rights to handle requests or review restrictions.", 16));
        var layout = new Grid { MinWidth = 940 };
        layout.ColumnDefinitions.Add(new() { Width = GridLength.Auto });
        layout.ColumnDefinitions.Add(new());
        layout.Children.Add(left); Grid.SetColumn(body, 1); layout.Children.Add(body);
        var viewer = new ScrollViewer { Content = layout, HorizontalScrollBarVisibility = ScrollBarVisibility.Auto };
        viewer.SizeChanged += (_, _) => layout.Width = Math.Max(940, viewer.ActualWidth - 18);
        viewer.AddHandler(UIElement.KeyDownEvent, new KeyEventHandler((_, _) => active = DateTimeOffset.UtcNow), true);
        viewer.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, _) => active = DateTimeOffset.UtcNow), true);
        viewer.AddHandler(UIElement.PointerWheelChangedEvent, new PointerEventHandler((_, _) => active = DateTimeOffset.UtcNow), true);
        Content = viewer;
    }

    private void OpenPatient(string id)
    {
        if (!CanLeave()) return;
        var p = Data.People.Single(p => p.Id == id);
        bool allowed = !p.Blocked || purpose == Rights;
        if (!Commit(allowed ? "Opened record" : "Denied restricted record", purpose,
            allowed ? (p.Blocked ? "Profile and requests" : $"Profile, {p.Entries.Count} notes and requests") : "No notes", p.Id)) return;
        if (!allowed) { notice.Text = "Restricted. Use Patient rights to review."; return; }
        selected = id; section = purpose == Rights ? Rights : "Visits"; Desk();
    }

    private void Profile(Patient? existing)
    {
        body.Children.Add(Text(existing == null ? "Register patient" : "Correct identity", 26, true));
        var name = Input("Full name", existing?.Name ?? "");
        var reference = Input("Unique patient identifier · verify identity", existing?.Reference ?? "");
        var contact = Input("Contact details", existing?.Contact ?? "");
        var alerts = Input("Critical alerts, GP and other relevant information", existing?.Alerts ?? "");
        var grounds = Input("Grounds for correction");
        foreach (var field in new[] { name, reference, contact, alerts }) body.Children.Add(field);
        if (existing != null) body.Children.Add(grounds);
        static string Normalize(string text) => new string(text.Where(char.IsLetterOrDigit).ToArray()).ToLowerInvariant();
        body.Children.Add(ActionButton(existing == null ? "Create & open record" : "Correct verified identity", () =>
        {
            var key = Normalize(reference.Text);
            if (key.Length == 0 || name.Text.Trim().Length == 0 || contact.Text.Trim().Length == 0 ||
                (existing != null && grounds.Text.Trim().Length == 0) ||
                Data.People.Any(p => p.Id != existing?.Id && Normalize(p.Reference) == key))
            { notice.Text = "Check identity, uniqueness, contact details and grounds."; return; }
            var id = existing?.Id ?? Guid.NewGuid().ToString().ToUpperInvariant();
            if (!Commit(existing == null ? "Registered and opened" : "Correct identity", purpose, "Profile", id, d =>
            {
                var p = existing == null ? new Patient { Id = id } : d.People.Single(p => p.Id == id);
                if (existing == null) d.People.Add(p);
                else p.Requests.Add($"{Practice.Stamp()} · {d.Actor} · Previous details · {p.Name} · {p.Reference} · {p.Contact} · {p.Alerts}\n{grounds.Text}");
                p.Name = name.Text.Trim(); p.Reference = reference.Text.Trim(); p.Contact = contact.Text.Trim(); p.Alerts = alerts.Text.Trim();
            })) return;
            selected = id; section = existing == null ? "Visits" : Rights; filter = ""; Desk();
        }));
    }

    private async Task<bool> Approve(string title)
    {
        var session = disk;
        activeDialog = new ContentDialog { XamlRoot = Content.XamlRoot, Title = title, PrimaryButtonText = "Confirm", CloseButtonText = "Cancel",
            Content = title.StartsWith("Delete entry", StringComparison.Ordinal)
                ? "Verify the legal grounds. This removes the note from the current file. Handle older backups separately."
                : "Check patient and authority. Signed notes are locked and corrections are recorded separately." };
        try { return await activeDialog.ShowAsync() == ContentDialogResult.Primary && disk != null && session == disk; }
        finally { activeDialog = null; }
    }

    private void PatientView()
    {
        var p = Person;
        body.Children.Add(Text(p.Name, 28, true));
        body.Children.Add(Text(p.Reference + "   ·   " + p.Contact, 15));
        if (!p.Blocked && p.Alerts != "") body.Children.Add(Text(p.Alerts, 16, true));
        if (p.Blocked) body.Children.Add(Text("Restricted · review only", 16, true));
        var tabs = Row();
        foreach (var option in new[] { "Visits", Rights, "Access log" })
        {
            var tab = ActionButton(option, () =>
            {
                if (!CanLeave() || !Commit("Viewed " + option, purpose, option, p.Id)) return;
                section = option; Desk();
            });
            if (option == section) tab.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
            tabs.Children.Add(tab);
        }
        body.Children.Add(tabs);
        if (section == "Visits")
        {
            if (p.Blocked) { body.Children.Add(Text("Review the restriction under Patient rights.", 15)); return; }
            if (purpose == Care)
            {
                var note = Input("Consultation · include date, place and type of contact",
                    p.Entries.LastOrDefault() is { Signed.Length: 0 } last ? last.Text : "", true);
                note.MinHeight = 210; draft = note;
                note.TextChanged += (_, _) => { if (note == draft) { changed = true; notice.Text = "Unsaved draft"; autosave.Stop(); autosave.Start(); } };
                body.Children.Add(note);
                var buttons = Row();
                buttons.Children.Add(ActionButton("Insert template", () => { if (note.Text == "") note.Text = Template; }));
                buttons.Children.Add(ActionButton("Save draft", () => { if (SaveNote(false)) notice.Text = "Draft saved"; }));
                buttons.Children.Add(ActionButton("Sign note", async () =>
                {
                    if (note.Text.Trim().Length == 0 || note.Text.Trim() == Template.Trim()) { notice.Text = "Complete the note first."; return; }
                    if (await Approve($"Sign as {Data.Actor} for {p.Name}?") && SaveNote(true)) Desk();
                }));
                body.Children.Add(buttons);
            }
            foreach (var e in p.Entries.Where(e => e.Signed != "").Reverse())
                body.Children.Add(Card(Text($"Note {e.Number} · {e.Signed} · {Data.Actor}\n" +
                    (e.Removed ? "Deleted by recorded decision" : e.Text + "\n" + string.Join("\n", e.Corrections)), 15)));
            return;
        }
        if (purpose == Rights) Decisions(p);
        else if (section == Rights) body.Children.Add(Text("Choose Patient rights as your purpose and reopen this record.", 14));
        if (section == "Access log") Events(Data.History(p));
        else foreach (var request in p.Requests.AsEnumerable().Reverse()) body.Children.Add(Card(Text(request, 14)));
    }

    private bool SaveNote(bool sign)
    {
        if (disk == null || draft == null || purpose != Care || Person.Blocked) return false;
        var content = draft.Text;
        var number = Person.Entries.Count + (Person.Entries.LastOrDefault()?.Signed == "" ? 0 : 1);
        if (!Commit(sign ? "Signed" : "Saved draft", purpose, "Note " + number, selected, data =>
        {
            var list = data.People.Single(p => p.Id == selected).Entries;
            if (list.LastOrDefault()?.Signed == "") list.RemoveAt(list.Count - 1);
            list.Add(new(number, content, sign ? Practice.Stamp() : ""));
        })) return false;
        changed = false;
        return true;
    }

    private void Decisions(Patient p)
    {
        var verified = new CheckBox { Content = Text("I verified identity, authority and the information to disclose.", 14) };
        body.Children.Add(verified);
        bool log = section == "Access log";
        var export = ActionButton(log ? "Save access log…" : "Save signed notes…", async () =>
        {
            var session = disk;
            if (verified.IsChecked != true || p.Blocked) { notice.Text = "Confirm identity and check restrictions first."; return; }
            try
            {
                var picker = new FileSavePicker { SuggestedFileName = log ? "Access" : "Journal" };
                picker.FileTypeChoices.Add("Unencrypted text", new[] { ".txt" });
                WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(this));
                if (await picker.PickSaveFileAsync() is not { } file || session != disk || selected != p.Id || Person.Blocked ||
                    !Commit("Authorised plain-text export", Rights, log ? "Access log" : "Signed notes and profile", p.Id)) return;
                if (!Path.GetExtension(file.Path).Equals(".txt", StringComparison.OrdinalIgnoreCase)) throw new IOException();
                File.WriteAllText(file.Path, Data.Copy(p, log));
                Commit("Saved patient copy", purpose, log ? "Access log" : "Profile and signed notes", p.Id);
                verified.IsChecked = false;
            }
            catch { notice.Text = "Could not write the copy."; }
        });
        export.IsEnabled = !p.Blocked;
        body.Children.Add(export);
        body.Children.Add(Text("Unencrypted copy for this patient only. Save to a protected destination and record the disclosure separately.", 13));
        if (log) return;
        var operation = new ComboBox { Header = "Request or decision", ItemsSource = new[] {
            "Access request", "Correction request", "Restriction request", "Deletion request", "Record disclosure",
            "Refuse with appeal details", "Close request", "Restrict access", "Lift restriction", "Correct identity",
            "Delete entry under §§ 43–44", "Append signed correction" }, SelectedIndex = 0 };
        var notes = p.Entries.Where(e => !e.Removed).ToList();
        var entry = new ComboBox { Header = "Note to correct or delete", ItemsSource = notes.Select(e => $"Note {e.Number} · {(e.Signed == "" ? "Draft" : e.Signed)}").ToArray() };
        var detail = Input("Request, grounds, recipient, period and outcome. For refusal include appeal guidance.", lines: true);
        operation.SelectionChanged += (_, _) => verified.IsChecked = false;
        body.Children.Add(Columns(operation, entry));
        body.Children.Add(detail);
        body.Children.Add(ActionButton("Record decision", async () =>
        {
            if (verified.IsChecked != true || operation.SelectedItem is not string op) { notice.Text = "Verify identity and authority."; return; }
            if (op == "Correct identity") { body.Children.Clear(); body.Children.Add(notice); Profile(p); return; }
            bool amend = op.StartsWith("Append", StringComparison.Ordinal), remove = op.StartsWith("Delete entry", StringComparison.Ordinal);
            var target = (amend || remove) && entry.SelectedIndex >= 0 ? notes[entry.SelectedIndex] : null;
            if ((p.Blocked && (amend || remove)) || detail.Text.Trim() == "" || ((amend || remove) && target == null) || (amend && target?.Signed == ""))
            { notice.Text = "Enter grounds and select a suitable note for deletion or correction."; return; }
            if (!await Approve(op + " · " + p.Name + "?")) return;
            if (Commit(op, purpose, target == null ? Rights : "Note " + target.Number, p.Id, d =>
            {
                var person = d.People.Single(x => x.Id == p.Id);
                var info = $"{Practice.Stamp()} · {d.Actor} · {op}\n{detail.Text.Trim()}";
                if (target != null)
                {
                    var i = person.Entries.FindIndex(e => e.Number == target.Number);
                    if (remove) person.Entries[i] = new Entry(target.Number, "", Practice.Stamp()) { Removed = true };
                    else person.Entries[i].Corrections.Add(info);
                }
                if (op == "Restrict access") person.Blocked = true;
                if (op == "Lift restriction") person.Blocked = false;
                person.Requests.Add(amend ? $"{Practice.Stamp()} · Correction to note {target!.Number}" : info + (target == null ? "" : " · Note " + target.Number));
            })) Desk();
        }));
    }

    private void AuditView()
    {
        body.Children.Add(Text("Audit & recovery", 28, true));
        body.Children.Add(Text($"Daily encrypted copy · {Data.Backup}\nAuthority through {DateTimeOffset.FromUnixTimeSeconds(Data.Expires):u}", 14));
        body.Children.Add(ActionButton("Verify backup…", async () =>
        {
            var session = disk;
            try
            {
                if (await Pick(false) is not { } file || disk == null || disk != session) return;
                var copy = disk.Verify(file);
                if (Commit("Verified backup", "Recovery check", "Encrypted archive"))
                    notice.Text = $"Verified {copy.People.Count} records and {copy.Events.Count} events. Last event {copy.Events.LastOrDefault()?.At}. No records replaced.";
            }
            catch { notice.Text = "Invalid backup or different workspace."; }
        }));
        Events(Data.Events);
    }

    private void Events(IEnumerable<Audit> events)
    {
        foreach (var e in events.Reverse())
        {
            var who = Data.People.FirstOrDefault(p => p.Id == e.Patient);
            body.Children.Add(Card(Text(e.Line() + (who == null ? "" : $"\n{who.Name} · {who.Reference}"), 14)));
        }
    }
}
