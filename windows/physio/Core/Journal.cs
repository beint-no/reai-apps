using System.Text.Json;

namespace ReAI.Physio.Core;

public record Addendum(DateTimeOffset Date, string Text);

public sealed class Visit
{
    public DateTimeOffset Start { get; set; }
    public string Report { get; set; } = "";
    public string Findings { get; set; } = "";
    public string Assessment { get; set; } = "";
    public string Plan { get; set; } = "";
    public int? Pain { get; set; }
    public int? Function { get; set; }
    public int Patient { get; set; }
    public int Helfo { get; set; }
    public string Payment { get; set; } = "Outstanding";
    public DateTimeOffset? Finalized { get; set; }
    public List<Addendum> Additions { get; init; } = [];

    public bool Ready() => Finalized == null && Start <= DateTimeOffset.Now &&
        !new[] { Report, Findings, Assessment, Plan }.Any(string.IsNullOrWhiteSpace);
}

public record CaseFile(string Name, string Focus, string Goal, List<Visit> Visits);

public record Journal(List<CaseFile> Cases)
{
    public static readonly string[] Methods = ["Card", "Vipps", "Cash", "Outstanding"];

    public static Journal Examples()
    {
        static Visit Note(int days, int hour, int? pain, int? function, string report = "",
            string findings = "", string assessment = "", string plan = "", bool signed = false, string payment = "Card")
        {
            var start = DateTime.Today.AddDays(-days).AddHours(hour);
            if (start > DateTime.Now) start = DateTime.Now;
            return new Visit
            {
                Start = start, Pain = pain, Function = function, Report = report, Findings = findings,
                Assessment = assessment, Plan = plan, Patient = 220, Helfo = 340, Payment = payment,
                Finalized = signed ? start : null
            };
        }

        return new Journal([
            new("Nora Vik", "Left knee", "Walk down two flights of stairs without a pause.", [
                Note(21, 9, 7, 3, "Stops at each landing.", "Left knee flexion 95°.", "Stairs limited by pain.", "Track pauses on the way to work.", true),
                Note(14, 9, 5, 5, "One pause on the way down.", "Flexion 108°. Uses the rail.", "Better control on the first flight.", "Repeat stair test next visit.", true),
                Note(7, 9, 4, 6, "One short pause after work.", "Flexion 115°. Light rail support.", "Fatigue on the last steps.", "Record stairs before and after work.", true, "Vipps"),
                Note(0, 9, 3, 8, "Two flights without a pause this morning.", "Flexion 122°. Ten controlled step-downs.", "First full descent. Still uses the rail after work.", "Review stair diary in one week.")
            ]),
            new("Emil Lund", "Right shoulder", "Reach the top shelf with a full mug.", [
                Note(8, 10, 6, 4, "Avoids overhead reach.", "Active elevation 120°.", "Reach limited under load.", "Record shelf height at home.", true, "Outstanding"),
                Note(0, 10, null, null)
            ]),
            new("Selma Berg", "Ankle", "Run the park loop without stopping.", [
                Note(0, 8, 2, 7, "Completed half the loop.", "Single leg balance 25 s.", "Improved stability on flat ground.", "Review activity log.", true, "Vipps")
            ]),
            new("Jonas Mo", "Lower back", "Sit through a 45-minute commute.", [
                Note(0, 11, null, null, payment: "Outstanding")
            ])
        ]);
    }

    public bool Book(CaseFile person, DateTimeOffset time)
    {
        var draft = person.Visits[^1].Finalized == null ? person.Visits[^1] : null;
        if (person.Visits.Any(v => v != draft && v.Start >= time) ||
            Cases.SelectMany(c => c.Visits).Any(v => v != draft && Math.Abs((v.Start - time).TotalMinutes) < 30)) return false;
        if (draft == null) person.Visits.Add(new Visit { Start = time });
        else draft.Start = time;
        return true;
    }

    public Dictionary<string, int> Totals(DateTime month)
    {
        var visits = Cases.SelectMany(c => c.Visits).Where(v => v.Finalized != null &&
            v.Start.LocalDateTime.Year == month.Year && v.Start.LocalDateTime.Month == month.Month).ToList();
        var result = new Dictionary<string, int> { ["Revenue"] = visits.Sum(v => v.Patient + v.Helfo) };
        foreach (var method in Methods)
            result[method] = visits.Where(v => v.Payment == method).Sum(v => v.Patient);
        result["Helfo receivable"] = visits.Sum(v => v.Helfo);
        return result;
    }

    public string Csv(DateTime month) => "demo_month,category,NOK\n" +
        string.Concat(Totals(month).Select(pair => FormattableString.Invariant($"{month:yyyy-MM},{pair.Key},{pair.Value}\n")));

    public string Export() => JsonSerializer.Serialize(this, new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true });
}
