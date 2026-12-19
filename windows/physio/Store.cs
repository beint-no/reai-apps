using System.Text.Json;
using Windows.Security.Cryptography;
using Windows.Security.Cryptography.DataProtection;

namespace ReAI.Physio;

internal static class Store
{
    static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ReAI", "Physio");
    static readonly string FileName = Path.Combine(Folder, "demo-v1.dat");

    public static async Task<Core.Journal> Load()
    {
        if (!File.Exists(FileName)) return Core.Journal.Examples();
        var bytes = await File.ReadAllBytesAsync(FileName);
        var data = await new DataProtectionProvider().UnprotectAsync(CryptographicBuffer.CreateFromByteArray(bytes));
        CryptographicBuffer.CopyToByteArray(data, out var plain);
        return JsonSerializer.Deserialize<Core.Journal>(plain) ?? throw new InvalidDataException();
    }

    public static async Task Save(byte[] snapshot)
    {
        var data = await new DataProtectionProvider("LOCAL=user").ProtectAsync(CryptographicBuffer.CreateFromByteArray(snapshot));
        CryptographicBuffer.CopyToByteArray(data, out var bytes);
        Directory.CreateDirectory(Folder);
        await File.WriteAllBytesAsync(FileName + ".tmp", bytes);
        File.Move(FileName + ".tmp", FileName, true);
    }
}
