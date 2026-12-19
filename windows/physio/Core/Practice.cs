using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ReAI.Physio.Core;

public sealed class Patient
{
    public string Id { get; set; } = Guid.NewGuid().ToString().ToUpperInvariant();
    public string Name { get; set; } = "";
    public string Reference { get; set; } = "";
    public string Contact { get; set; } = "";
    public string Alerts { get; set; } = "";
    public bool Blocked { get; set; }
    public List<Entry> Entries { get; set; } = [];
    public List<string> Requests { get; set; } = [];
}

public sealed record Entry(int Number, string Text, string Signed)
{
    public List<string> Corrections { get; init; } = [];
    public bool Removed { get; init; }
}

public sealed record Audit(string At, string Session, string Patient, string Action, string Basis,
    string Scope, string Actor, string Clinic)
{
    public string Line() => $"{At}   {Actor} · {Clinic}\n{Action}  ·  {Basis}  ·  {Scope}";
}

public sealed class Practice
{
    public static string Stamp() => DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
    public string Id { get; set; } = Guid.NewGuid().ToString().ToUpperInvariant();
    public required string Actor { get; set; }
    public required string Clinic { get; set; }
    public required string Backup { get; set; }
    public long Expires { get; set; } = DateTimeOffset.UtcNow.AddDays(365).ToUnixTimeSeconds();
    public List<Patient> People { get; set; } = [];
    public List<Audit> Events { get; set; } = [];

    public IEnumerable<Audit> History(Patient person) =>
        Events.SkipWhile(e => e.Patient != person.Id).Where(e => e.Patient == person.Id || e.Patient == "*");

    public string Copy(Patient person, bool log)
    {
        var lines = new List<string> { Clinic, Actor, person.Name, person.Reference, Stamp() };
        if (log)
        {
            lines.Add("Tilgangslogg · UTC");
            lines.AddRange(History(person).Select(e => e.Line()));
        }
        else
        {
            lines.AddRange([person.Contact, person.Alerts, "Journal · UTC"]);
            foreach (var entry in person.Entries.Where(e => !e.Removed && e.Signed.Length > 0))
            {
                lines.AddRange([$"Notat {entry.Number} · {entry.Signed} · {Actor}", entry.Text]);
                lines.AddRange(entry.Corrections);
            }
        }
        return string.Join("\n\n", lines);
    }
}

// Match the authenticated RPHY01 envelope on macOS. Never deserialize unauthenticated data.
public sealed class Archive : IDisposable
{
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    readonly byte[] header;
    readonly AesGcm cipher;

    public Archive(string password, byte[]? existing = null)
    {
        if (password.Normalize().EnumerateRunes().Count() < 16) throw new ArgumentException(nameof(password));
        if (existing != null && (existing.Length < 50 || !existing.AsSpan().StartsWith("RPHY01"u8))) throw new InvalidDataException();
        header = existing == null ? [.. "RPHY01"u8, .. RandomNumberGenerator.GetBytes(16)] : existing[..22];
        var key = Rfc2898DeriveBytes.Pbkdf2(password.Normalize(), header.AsSpan(6), 600_000, HashAlgorithmName.SHA256, 32);
        try { cipher = new AesGcm(key, 16); }
        finally { CryptographicOperations.ZeroMemory(key); }
    }

    public void Dispose() => cipher.Dispose();

    public static Practice Snapshot(Practice data) =>
        JsonSerializer.Deserialize<Practice>(JsonSerializer.SerializeToUtf8Bytes(data, Json), Json) ?? throw new InvalidDataException();

    public byte[] Seal(Practice data)
    {
        byte[] plain = JsonSerializer.SerializeToUtf8Bytes(data, Json);
        var bytes = new byte[50 + plain.Length];
        header.CopyTo(bytes, 0);
        var nonce = bytes.AsSpan(22, 12);
        RandomNumberGenerator.Fill(nonce);
        try { cipher.Encrypt(nonce, plain, bytes.AsSpan(34, plain.Length), bytes.AsSpan(bytes.Length - 16), header); }
        finally { CryptographicOperations.ZeroMemory(plain); }
        return bytes;
    }

    public Practice Open(byte[] bytes)
    {
        if (bytes.Length < 50 || !bytes.AsSpan().StartsWith(header)) throw new InvalidDataException();
        var plain = new byte[bytes.Length - 50];
        try
        {
            cipher.Decrypt(bytes.AsSpan(22, 12), bytes.AsSpan(34, plain.Length), bytes.AsSpan(bytes.Length - 16), plain, header);
            var data = JsonSerializer.Deserialize<Practice>(plain, Json) ?? throw new InvalidDataException();
            if (string.IsNullOrWhiteSpace(data.Actor) || string.IsNullOrWhiteSpace(data.Clinic) || !Guid.TryParseExact(data.Id, "D", out _) ||
                data.People.Any(p => !Guid.TryParseExact(p.Id, "D", out _)) ||
                data.People.Select(p => p.Id).Distinct().Count() != data.People.Count) throw new InvalidDataException();
            return data;
        }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }
}

public sealed class PracticeStore : IDisposable
{
    public static readonly string Location = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "ReAI", "Physio", "private-v1.rphy");
    public Practice Value { get; private set; }
    readonly string session = Guid.NewGuid().ToString();
    readonly string location;
    readonly FileStream lease;
    readonly Archive archive;
    byte[]? previous;

    public PracticeStore(string password, Practice? create = null, string? restore = null, string? location = null)
    {
        this.location = location ?? Location;
        Directory.CreateDirectory(Path.GetDirectoryName(this.location)!);
        lease = File.Open(this.location + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        try
        {
            if ((create != null || restore != null) && File.Exists(this.location)) throw new IOException();
            var bytes = create == null ? File.ReadAllBytes(restore ?? this.location) : null;
            archive = new Archive(password, bytes);
            Value = create ?? archive.Open(bytes!);
            if (bytes != null && restore == null) previous = SHA256.HashData(bytes);
        }
        catch { lease.Dispose(); archive?.Dispose(); throw; }
    }

    public void Dispose() { lease.Dispose(); archive.Dispose(); }

    public Practice Verify(string path)
    {
        var copy = archive.Open(File.ReadAllBytes(path));
        return copy.Id == Value.Id ? copy : throw new InvalidDataException();
    }

    static void Write(string path, byte[] bytes)
    {
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = File.Open(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(bytes);
                stream.Flush(true);
            }
            File.Move(temporary, path, true);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    public void Commit(string operation, string basis, string scope, string patient = "*", Action<Practice>? change = null)
    {
        var data = Archive.Snapshot(Value);
        change?.Invoke(data);
        if (data.Expires <= DateTimeOffset.UtcNow.ToUnixTimeSeconds()) throw new UnauthorizedAccessException();
        data.Events.Add(new(Practice.Stamp(), session, patient, operation, basis, scope, data.Actor, data.Clinic));
        if (previous == null ? File.Exists(location) : !SHA256.HashData(File.ReadAllBytes(location)).SequenceEqual(previous))
            throw new IOException();
        if (Path.TrimEndingDirectorySeparator(Path.GetFullPath(data.Backup)).Equals(Path.GetDirectoryName(location), StringComparison.OrdinalIgnoreCase))
            throw new IOException();
        var path = Path.Combine(data.Backup, $"Physio-{data.Id}-{Practice.Stamp()[..10]}.rphy");
        if (File.Exists(path))
        {
            if (previous == null || !SHA256.HashData(File.ReadAllBytes(path)).SequenceEqual(previous))
                throw new IOException();
        }
        var bytes = archive.Seal(data);
        Write(path, bytes);
        if (!File.ReadAllBytes(path).SequenceEqual(bytes)) throw new IOException();
        Write(location, bytes);
        previous = SHA256.HashData(bytes);
        Value = data;
    }
}
