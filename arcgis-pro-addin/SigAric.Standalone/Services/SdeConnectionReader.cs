using System.IO;
using ArcGIS.Core.Data;
using ArcGIS.Desktop.Framework.Threading.Tasks;
using SigAric.Standalone.Models;

namespace SigAric.Standalone.Services;

/// <summary>
/// Lit un fichier de connexion ArcGIS (.sde) PostgreSQL via ArcGIS.Core.Data
/// afin de pré-remplir automatiquement les paramètres de connexion SIG-ARIC Direct.
/// Aucun mot de passe n'est jamais écrit dans les journaux ni affiché en clair.
/// </summary>
public static class SdeConnectionReader
{
    public sealed record SdeReadResult(
        ConnectionSettings Settings,
        bool HasPassword,
        string SafeSummary);

    public static async Task<SdeReadResult> ReadPostgreSqlSdeAsync(string sdeFilePath)
    {
        if (string.IsNullOrWhiteSpace(sdeFilePath) || !File.Exists(sdeFilePath))
            throw new FileNotFoundException("Fichier .sde introuvable.", sdeFilePath);

        return await QueuedTask.Run(() =>
        {
            var connFile = new DatabaseConnectionFile(new Uri(Path.GetFullPath(sdeFilePath)));
            using var gdb = new Geodatabase(connFile);
            if (gdb.GetConnector() is not DatabaseConnectionProperties props)
                throw new InvalidOperationException("Impossible de lire les propriétés de connexion de ce fichier .sde.");

            if (props.DBMS != EnterpriseDatabaseType.PostgreSQL)
            {
                throw new InvalidOperationException(
                    $"Ce fichier .sde cible un SGBD non supporté ({props.DBMS}). Sélectionnez une connexion PostgreSQL / PostGIS.");
            }

            var (host, port) = ParsePostgreSqlInstance(props.Instance);
            var db = (props.Database ?? "").Trim();
            var user = (props.User ?? "").Trim();
            var pwd = props.Password ?? "";
            var isNeon = host.EndsWith(".neon.tech", StringComparison.OrdinalIgnoreCase);

            var settings = new ConnectionSettings
            {
                SdeFilePath = Path.GetFullPath(sdeFilePath),
                DatabaseUrl = "",
                Host = host,
                Port = port,
                Database = string.IsNullOrWhiteSpace(db) ? "neondb" : db,
                Username = user,
                Password = pwd,
                SslMode = isNeon ? "require" : "prefer",
                RejectUnauthorized = isNeon,
            };

            var summary = $"{settings.Database} @ {settings.Host}:{settings.Port} (utilisateur : {(string.IsNullOrWhiteSpace(user) ? "non défini" : user)})";
            return new SdeReadResult(settings, !string.IsNullOrEmpty(pwd), summary);
        }).ConfigureAwait(false);
    }

    private static (string Host, int Port) ParsePostgreSqlInstance(string? rawInstance)
    {
        var raw = (rawInstance ?? "").Trim();
        if (raw.StartsWith("sde:postgresql:", StringComparison.OrdinalIgnoreCase))
            raw = raw["sde:postgresql:".Length..].Trim();

        // Formats courants : "host", "host,5432", "host:5432"
        var host = raw;
        var port = 5432;

        if (raw.Contains(','))
        {
            var parts = raw.Split(',', 2);
            host = parts[0].Trim();
            if (int.TryParse(parts[1].Trim(), out var p) && p > 0) port = p;
        }
        else if (raw.Contains(':') && !raw.StartsWith('['))
        {
            var idx = raw.LastIndexOf(':');
            if (idx > 0 && int.TryParse(raw[(idx + 1)..].Trim(), out var p) && p > 0)
            {
                host = raw[..idx].Trim();
                port = p;
            }
        }

        return (host, port);
    }
}
