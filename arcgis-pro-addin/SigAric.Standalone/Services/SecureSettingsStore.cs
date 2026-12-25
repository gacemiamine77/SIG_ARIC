using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SigAric.Standalone.Models;

namespace SigAric.Standalone.Services;

/// <summary>
/// Sauvegarde locale sécurisée des paramètres de connexion PostgreSQL via Windows DPAPI
/// (ProtectedData, lié au compte Windows courant — aucun mot de passe en clair sur disque).
/// </summary>
public sealed class SecureSettingsStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("SIG-ARIC-Standalone-DPAPI-v2");
    private readonly string _settingsPath;

    public SecureSettingsStore()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "SIG-ARIC",
            "Standalone");
        Directory.CreateDirectory(dir);
        _settingsPath = Path.Combine(dir, "connection.dat");
    }

    public ConnectionSettings Load()
    {
        try
        {
            if (File.Exists(_settingsPath))
            {
                var protectedBytes = File.ReadAllBytes(_settingsPath);
                var plainBytes = ProtectedData.Unprotect(protectedBytes, Entropy, DataProtectionScope.CurrentUser);
                var json = Encoding.UTF8.GetString(plainBytes);
                var loaded = JsonSerializer.Deserialize<ConnectionSettings>(json);
                if (loaded is not null) return loaded;
            }
        }
        catch
        {
            // Fichier absent, corrompu ou chiffré sous un autre profil Windows.
        }

        return new ConnectionSettings
        {
            DatabaseUrl = Environment.GetEnvironmentVariable("DATABASE_URL") ?? "",
            Host = Environment.GetEnvironmentVariable("PGHOST") ?? "",
            Port = int.TryParse(Environment.GetEnvironmentVariable("PGPORT"), out var p) ? p : 5432,
            Database = Environment.GetEnvironmentVariable("PGDATABASE") ?? "neondb",
            Username = Environment.GetEnvironmentVariable("PGUSER") ?? "",
            Password = Environment.GetEnvironmentVariable("PGPASSWORD") ?? "",
            SslMode = Environment.GetEnvironmentVariable("PGSSLMODE") ?? "require",
            RejectUnauthorized = Environment.GetEnvironmentVariable("PGSSL_REJECT_UNAUTHORIZED") != "false",
            AdminUsername = Environment.GetEnvironmentVariable("SIGARIC_ADMIN_USERNAME") ?? "admin",
        };
    }

    public void Save(ConnectionSettings settings)
    {
        var json = JsonSerializer.Serialize(settings);
        var plainBytes = Encoding.UTF8.GetBytes(json);
        var protectedBytes = ProtectedData.Protect(plainBytes, Entropy, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(_settingsPath, protectedBytes);
    }

    public void Clear()
    {
        if (File.Exists(_settingsPath))
            File.Delete(_settingsPath);
    }
}
