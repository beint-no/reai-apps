using System.Globalization;
using System.Text.RegularExpressions;

namespace ReAI.TerminalCheck.Core;

public enum Stage { Ready, Pending, Unknown, Approved, Declined }

public sealed partial class Checkout
{
    public Stage Status { get; private set; }
    public decimal Amount { get; private set; }
    public string Attempt { get; private set; } = "";

    [GeneratedRegex(@"\A[0-9]{1,8}([.,][0-9]{1,2})?\z")]
    private static partial Regex Format();

    public static bool Valid(string input) => Format().IsMatch(input) &&
        decimal.Parse(input.Replace(',', '.'), CultureInfo.InvariantCulture) > 0;

    public void Begin(string input)
    {
        if (Status != Stage.Ready || !Valid(input)) return;
        Amount = decimal.Parse(input.Replace(',', '.'), CultureInfo.InvariantCulture);
        Attempt = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        Status = Stage.Pending;
    }

    public void Resolve(Stage result)
    {
        if (Status is Stage.Pending or Stage.Unknown) Status = result;
    }
}
