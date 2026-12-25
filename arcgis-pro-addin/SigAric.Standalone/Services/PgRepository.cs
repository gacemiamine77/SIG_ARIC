using System.Globalization;
using System.Text.Json;
using Npgsql;
using SigAric.Standalone.Models;
using SigAric.Standalone.Security;

namespace SigAric.Standalone.Services;

/// <summary>
/// Accès direct et autonome à PostgreSQL / PostGIS (Neon.tech ou serveur local) avec rôle administrateur.
/// Toutes les requêtes sont strictement paramétrées. Aucun identifiant n'est codé en dur.
/// </summary>
public sealed class PgRepository : IDisposable
{
    private NpgsqlDataSource? _dataSource;
    private string _activeConnectionSummary = "Non connecté";

    public bool IsConnected => _dataSource is not null;
    public string ConnectionSummary => _activeConnectionSummary;

    public async Task ConnectAsync(ConnectionSettings settings)
    {
        var cs = BuildConnectionString(settings, out var summary);
        var ds = NpgsqlDataSource.Create(cs);
        try
        {
            await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
            await using var cmd = new NpgsqlCommand("SELECT 1", conn);
            await cmd.ExecuteScalarAsync().ConfigureAwait(false);

            // Vérifier la présence des schémas SIG-ARIC
            await using var chk = new NpgsqlCommand(
                "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name IN ('governance','territorial','inventory','network','spatial')",
                conn);
            var schemaCount = Convert.ToInt32(await chk.ExecuteScalarAsync().ConfigureAwait(false));
            if (schemaCount < 5)
            {
                await ds.DisposeAsync().ConfigureAwait(false);
                throw new InvalidOperationException(
                    "Connexion réussie, mais les schémas SIG-ARIC sont absents. Exécutez d’abord database/migrations/001 à 006 sur votre base PostgreSQL/Neon.");
            }

            // Assurer la table clé-valeur compatible avec la plateforme web
            await using var kv = new NpgsqlCommand(
                """
                CREATE TABLE IF NOT EXISTS governance.web_kv_store (
                  key TEXT PRIMARY KEY,
                  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
                  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
                """, conn);
            await kv.ExecuteNonQueryAsync().ConfigureAwait(false);

            Dispose();
            _dataSource = ds;
            _activeConnectionSummary = summary;
        }
        catch
        {
            await ds.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    private NpgsqlDataSource RequireDs() =>
        _dataSource ?? throw new InvalidOperationException("Base PostgreSQL non connectée.");

    public static string BuildConnectionString(ConnectionSettings s, out string safeSummary)
    {
        var builder = new NpgsqlConnectionStringBuilder
        {
            Timeout = 20,
            CommandTimeout = 45,
            KeepAlive = 10,
            MaxPoolSize = 10,
            Pooling = true,
        };

        var rawUrl = (s.DatabaseUrl ?? "").Trim().Trim('"', '\'');
        if (!string.IsNullOrWhiteSpace(rawUrl))
        {
            var uri = new Uri(rawUrl);
            if (!uri.Scheme.Equals("postgres", StringComparison.OrdinalIgnoreCase) &&
                !uri.Scheme.Equals("postgresql", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("DATABASE_URL doit commencer par postgres:// ou postgresql://");
            }

            builder.Host = uri.Host;
            builder.Port = uri.Port > 0 ? uri.Port : 5432;
            builder.Database = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));
            var userInfo = uri.UserInfo.Split(':', 2);
            if (userInfo.Length >= 1 && !string.IsNullOrEmpty(userInfo[0]))
                builder.Username = Uri.UnescapeDataString(userInfo[0]);
            if (userInfo.Length == 2)
                builder.Password = Uri.UnescapeDataString(userInfo[1]);

            var q = ParseQueryString(uri.Query);
            var isNeon = uri.Host.EndsWith(".neon.tech", StringComparison.OrdinalIgnoreCase);
            var sslParam = q.TryGetValue("sslmode", out var sm) && !string.IsNullOrWhiteSpace(sm)
                ? sm.ToLowerInvariant()
                : (isNeon ? "require" : "prefer");
            if (isNeon && sslParam == "prefer") sslParam = "require";

            builder.SslMode = ParseSslMode(sslParam);
        }
        else
        {
            if (string.IsNullOrWhiteSpace(s.Host) || string.IsNullOrWhiteSpace(s.Database) || string.IsNullOrWhiteSpace(s.Username))
                throw new InvalidOperationException("Renseignez soit DATABASE_URL, soit Hôte / Base / Utilisateur.");

            builder.Host = s.Host.Trim();
            builder.Port = s.Port > 0 ? s.Port : 5432;
            builder.Database = s.Database.Trim();
            builder.Username = s.Username.Trim();
            builder.Password = s.Password ?? "";
            var isNeon = builder.Host.EndsWith(".neon.tech", StringComparison.OrdinalIgnoreCase);
            var rawSsl = (s.SslMode ?? "").Trim().ToLowerInvariant();
            if (string.IsNullOrWhiteSpace(rawSsl)) rawSsl = isNeon ? "require" : "prefer";
            if (isNeon && rawSsl is "prefer" or "disable") rawSsl = "require";
            builder.SslMode = ParseSslMode(rawSsl);
        }

        safeSummary = $"{builder.Database} @ {builder.Host}:{builder.Port} (TLS: {builder.SslMode})";
        return builder.ConnectionString;
    }

    private static SslMode ParseSslMode(string mode) => mode.Trim().ToLowerInvariant() switch
    {
        "disable" => SslMode.Disable,
        "allow" => SslMode.Allow,
        "prefer" => SslMode.Prefer,
        "verify-ca" => SslMode.VerifyCA,
        "verify-full" => SslMode.VerifyFull,
        _ => SslMode.Require,
    };

    private static Dictionary<string, string> ParseQueryString(string query)
    {
        var dict = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var clean = query.TrimStart('?');
        if (string.IsNullOrWhiteSpace(clean)) return dict;
        foreach (var pair in clean.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = pair.Split('=', 2);
            dict[Uri.UnescapeDataString(kv[0])] = kv.Length == 2 ? Uri.UnescapeDataString(kv[1]) : "";
        }
        return dict;
    }

    public async Task<DatabaseSnapshot> LoadAllAsync()
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        var snap = new DatabaseSnapshot { LoadedAt = DateTime.Now };

        // 1. Secteurs
        await using (var cmd = new NpgsqlCommand(
            "SELECT code, name_fr, color_hex, display_order FROM taxonomy.sectors WHERE is_active = TRUE ORDER BY display_order ASC, code ASC", conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                snap.Sectors.Add(new SectorRecord(
                    rd.GetString(0),
                    rd.GetString(1),
                    rd.IsDBNull(2) ? "#475569" : rd.GetString(2),
                    rd.IsDBNull(3) ? 99 : rd.GetInt32(3)));
            }
        }

        // 2. Wilayas (+ limites simplifiées)
        await using (var cmd = new NpgsqlCommand("""
            SELECT w.code, w.name_fr, w.name_ar, r.code, w.metric_crs_epsg,
                   COALESCE(w.population_est, 0), COALESCE(w.area_km2, 1500),
                   ST_X(b.centroid), ST_Y(b.centroid),
                   ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.001), 5)
            FROM territorial.wilayas w
            JOIN territorial.regions r ON r.id = w.region_id
            LEFT JOIN territorial.administrative_boundaries b ON b.level = 'WILAYA' AND b.entity_id = w.id
            ORDER BY w.code ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                snap.Wilayas.Add(new WilayaRecord(
                    rd.GetString(0),
                    rd.GetString(1),
                    rd.IsDBNull(2) ? null : rd.GetString(2),
                    rd.GetString(3),
                    rd.IsDBNull(4) ? 32631 : rd.GetInt32(4),
                    rd.IsDBNull(5) ? 0 : rd.GetInt32(5),
                    rd.IsDBNull(6) ? 1500 : Convert.ToDouble(rd.GetValue(6), CultureInfo.InvariantCulture),
                    rd.IsDBNull(7) ? 3.08 : rd.GetDouble(7),
                    rd.IsDBNull(8) ? 36.74 : rd.GetDouble(8),
                    rd.IsDBNull(9) ? null : rd.GetString(9)));
            }
        }

        // 3. Communes
        await using (var cmd = new NpgsqlCommand("""
            SELECT c.code, w.code, c.name_fr, c.name_ar, COALESCE(c.population_est, 0),
                   ST_X(b.centroid), ST_Y(b.centroid),
                   ST_AsGeoJSON(ST_SimplifyPreserveTopology(b.geom, 0.001), 5)
            FROM territorial.communes c
            JOIN territorial.wilayas w ON w.id = c.wilaya_id
            LEFT JOIN territorial.administrative_boundaries b ON b.level = 'COMMUNE' AND b.entity_id = c.id
            ORDER BY c.code ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                snap.Communes.Add(new CommuneRecord(
                    rd.GetString(0),
                    rd.GetString(1),
                    rd.GetString(2),
                    rd.IsDBNull(3) ? null : rd.GetString(3),
                    rd.IsDBNull(4) ? 0 : rd.GetInt32(4),
                    rd.IsDBNull(5) ? 3.08 : rd.GetDouble(5),
                    rd.IsDBNull(6) ? 36.74 : rd.GetDouble(6),
                    rd.IsDBNull(7) ? null : rd.GetString(7)));
            }
        }

        // 4. Infrastructures
        await using (var cmd = new NpgsqlCommand("""
            SELECT i.id::text, i.code, i.name, s.code, cat.name_fr, typ.name_fr, o.name,
                   w.code, c.code, c.name_fr, i.classification::text, i.validation_status::text,
                   i.is_synthetic, COALESCE(i.commissioning_year, 2020), ds.code,
                   COALESCE(st.state::text, 'OPERATIONAL'), COALESCE(st.performance_ratio, 1.0),
                   ST_X(ST_Centroid(g.geom)), ST_Y(ST_Centroid(g.geom)),
                   COALESCE(q.overall_score, 0.88)
            FROM inventory.infrastructures i
            JOIN taxonomy.sectors s ON s.id = i.sector_id
            JOIN taxonomy.infrastructure_categories cat ON cat.id = i.category_id
            JOIN taxonomy.infrastructure_types typ ON typ.id = i.type_id
            JOIN inventory.infrastructure_owners o ON o.id = i.owner_id
            JOIN territorial.communes c ON c.id = i.commune_id
            JOIN territorial.wilayas w ON w.id = c.wilaya_id
            JOIN governance.data_sources ds ON ds.id = i.source_id
            LEFT JOIN inventory.infrastructure_status st ON st.infrastructure_id = i.id AND st.is_current = TRUE
            LEFT JOIN spatial.infrastructure_geometries g ON g.infrastructure_id = i.id AND g.is_primary = TRUE
            LEFT JOIN LATERAL (
                SELECT overall_score FROM governance.data_quality dq
                WHERE dq.entity_schema = 'inventory' AND dq.entity_table = 'infrastructures' AND dq.entity_id = i.id
                ORDER BY dq.checked_at DESC LIMIT 1
            ) q ON TRUE
            ORDER BY i.code ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                var cls = rd.GetString(10);
                var syn = rd.GetBoolean(12);
                snap.Infrastructures.Add(new InfrastructureRecord
                {
                    Id = rd.GetString(0),
                    Code = rd.GetString(1),
                    Name = rd.GetString(2),
                    SectorCode = rd.GetString(3),
                    CategoryName = rd.GetString(4),
                    TypeName = rd.GetString(5),
                    OwnerName = rd.GetString(6),
                    WilayaCode = rd.GetString(7),
                    CommuneCode = rd.GetString(8),
                    CommuneName = rd.GetString(9),
                    Classification = cls,
                    ValidationStatus = rd.GetString(11),
                    IsSynthetic = syn,
                    CommissioningYear = rd.GetInt32(13),
                    SourceCode = rd.GetString(14),
                    CurrentState = rd.GetString(15),
                    PerformanceRatio = Convert.ToDouble(rd.GetValue(16), CultureInfo.InvariantCulture),
                    Lon = rd.IsDBNull(17) ? 0 : rd.GetDouble(17),
                    Lat = rd.IsDBNull(18) ? 0 : rd.GetDouble(18),
                    QualityOverall = Convert.ToDouble(rd.GetValue(19), CultureInfo.InvariantCulture),
                    Criticality = cls == "N3_CRITICAL" ? 0.90 : cls == "N2_SENSITIVE" ? 0.72 : 0.55,
                    Risk = cls == "N3_CRITICAL" ? 0.65 : 0.42,
                });
            }
        }

        // 5. Services
        await using (var cmd = new NpgsqlCommand("""
            SELECT sv.id::text, sv.code, sv.infrastructure_id::text, i.code, s.code, w.code,
                   sv.name, COALESCE(sv.capacity_unit, st.unit), st.essentiality_tier,
                   sv.vital_threshold, COALESCE(sv.nominal_capacity, 100),
                   COALESCE(sv.served_population, 0), COALESCE(sv.autonomy_hours, 0),
                   COALESCE(sv.degraded_mode_ratio, 0), sv.aggregation_logic::text,
                   sv.confidence::text, sv.is_synthetic
            FROM inventory.infrastructure_services sv
            JOIN inventory.infrastructures i ON i.id = sv.infrastructure_id
            JOIN taxonomy.sectors s ON s.id = i.sector_id
            JOIN territorial.communes c ON c.id = i.commune_id
            JOIN territorial.wilayas w ON w.id = c.wilaya_id
            JOIN taxonomy.service_types st ON st.id = sv.service_type_id
            ORDER BY sv.code ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                snap.Services.Add(new ServiceRecord
                {
                    Id = rd.GetString(0),
                    Code = rd.GetString(1),
                    InfrastructureId = rd.GetString(2),
                    InfrastructureCode = rd.GetString(3),
                    SectorCode = rd.GetString(4),
                    WilayaCode = rd.GetString(5),
                    Name = rd.GetString(6),
                    Unit = rd.GetString(7),
                    EssentialityTier = rd.GetInt32(8),
                    VitalThreshold = Convert.ToDouble(rd.GetValue(9), CultureInfo.InvariantCulture),
                    NominalCapacity = Convert.ToDouble(rd.GetValue(10), CultureInfo.InvariantCulture),
                    ServedPopulation = rd.GetInt32(11),
                    AutonomyHours = Convert.ToDouble(rd.GetValue(12), CultureInfo.InvariantCulture),
                    DegradedModeRatio = Convert.ToDouble(rd.GetValue(13), CultureInfo.InvariantCulture),
                    AggregationLogic = rd.GetString(14),
                    Confidence = rd.GetString(15),
                    IsSynthetic = rd.GetBoolean(16),
                });
            }
        }

        // Lier autonomie secours principale
        var svcByInfra = snap.Services.GroupBy(x => x.InfrastructureId).ToDictionary(g => g.Key, g => g.First());
        foreach (var inf in snap.Infrastructures)
        {
            if (svcByInfra.TryGetValue(inf.Id, out var sv))
                inf.AutonomyHours = sv.AutonomyHours;
        }
        var svcById = snap.Services.ToDictionary(s => s.Id);

        // 6. Dépendances
        await using (var cmd = new NpgsqlCommand("""
            SELECT d.id::text, d.upstream_service_id::text, d.downstream_service_id::text,
                   dt.code, dt.name_fr, dt.nature::text, d.intensity, d.threshold,
                   d.temporal_lag_min, d.autonomy_hours, d.substitutability,
                   d.transfer_function::text, d.confidence::text, d.validation_status::text,
                   d.is_synthetic, COALESCE(d.rationale, '')
            FROM network.service_dependencies d
            JOIN network.dependency_types dt ON dt.id = d.dependency_type_id
            ORDER BY d.created_at ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                var upId = rd.GetString(1);
                var dnId = rd.GetString(2);
                snap.Dependencies.Add(new ServiceDependency
                {
                    Id = rd.GetString(0),
                    UpstreamServiceId = upId,
                    DownstreamServiceId = dnId,
                    UpstreamCode = svcById.TryGetValue(upId, out var u) ? u.InfrastructureCode : upId,
                    DownstreamCode = svcById.TryGetValue(dnId, out var d) ? d.InfrastructureCode : dnId,
                    TypeCode = rd.GetString(3),
                    TypeNameFr = rd.GetString(4),
                    Nature = rd.GetString(5),
                    Intensity = Convert.ToDouble(rd.GetValue(6), CultureInfo.InvariantCulture),
                    Threshold = Convert.ToDouble(rd.GetValue(7), CultureInfo.InvariantCulture),
                    TemporalLagMin = rd.GetInt32(8),
                    AutonomyHours = Convert.ToDouble(rd.GetValue(9), CultureInfo.InvariantCulture),
                    Substitutability = Convert.ToDouble(rd.GetValue(10), CultureInfo.InvariantCulture),
                    TransferFunction = rd.GetString(11),
                    Confidence = rd.GetString(12),
                    ValidationStatus = rd.GetString(13),
                    IsSynthetic = rd.GetBoolean(14),
                    Rationale = rd.GetString(15),
                });
            }
        }

        // 7. Alternatives
        await using (var cmd = new NpgsqlCommand("""
            SELECT id::text, primary_service_id::text, alternative_service_id::text,
                   max_substitution_ratio, activation_delay_min,
                   COALESCE(sustainable_duration_hours, 24), priority_rank, COALESCE(notes, '')
            FROM network.alternative_services ORDER BY priority_rank ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                snap.Alternatives.Add(new AlternativeServiceRecord(
                    rd.GetString(0),
                    rd.GetString(1),
                    rd.GetString(2),
                    Convert.ToDouble(rd.GetValue(3), CultureInfo.InvariantCulture),
                    rd.GetInt32(4),
                    Convert.ToDouble(rd.GetValue(5), CultureInfo.InvariantCulture),
                    rd.GetInt32(6),
                    rd.GetString(7)));
            }
        }

        // 8. Mesures de continuité (si présentes)
        try
        {
            await using var cmd = new NpgsqlCommand("""
                SELECT m.id::text, m.code, m.title, COALESCE(s.code, 'MULTI'), COALESCE(w.code, 'ALL'),
                       m.status, COALESCE(m.autonomy_gain_hours, 0), COALESCE(m.estimated_cost_mdzd, 0)
                FROM resilience.continuity_measures m
                LEFT JOIN taxonomy.sectors s ON s.id = m.sector_id
                LEFT JOIN territorial.wilayas w ON w.id = m.wilaya_id
                ORDER BY m.code ASC
                """, conn);
            await using var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false);
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                snap.ContinuityMeasures.Add(new ContinuityMeasureRecord(
                    rd.GetString(0),
                    rd.GetString(1),
                    rd.GetString(2),
                    rd.GetString(3),
                    rd.GetString(4),
                    rd.IsDBNull(5) ? "PLANNED" : rd.GetString(5),
                    Convert.ToDouble(rd.GetValue(6), CultureInfo.InvariantCulture),
                    Convert.ToDouble(rd.GetValue(7), CultureInfo.InvariantCulture)));
            }
        }
        catch
        {
            // Table facultative si non renseignée.
        }

        // 9. Utilisateurs (compatibles scrypt Node.js)
        await using (var cmd = new NpgsqlCommand("""
            SELECT u.id::text, u.email, u.full_name, u.password_hash, u.is_active, u.created_at,
                   COALESCE(r.code, 'AUDITOR'), w.code
            FROM governance.users u
            LEFT JOIN LATERAL (
                SELECT role_id, scope_wilaya_id FROM governance.user_role_scopes urs
                WHERE urs.user_id = u.id ORDER BY urs.valid_from DESC LIMIT 1
            ) sc ON TRUE
            LEFT JOIN governance.roles r ON r.id = sc.role_id
            LEFT JOIN territorial.wilayas w ON w.id = sc.scope_wilaya_id
            WHERE u.password_hash LIKE 'scrypt:%'
            ORDER BY u.created_at ASC
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                var parts = rd.GetString(3).Split(':');
                if (parts.Length != 3 || parts[0] != "scrypt") continue;
                var email = rd.GetString(1);
                var username = email.EndsWith("@sigaric.local", StringComparison.OrdinalIgnoreCase)
                    ? email[..^"@sigaric.local".Length]
                    : email;
                snap.Users.Add(new ManagedUserRecord
                {
                    Id = rd.GetString(0),
                    Username = username,
                    DisplayName = rd.GetString(2),
                    SaltHex = parts[1],
                    HashHex = parts[2],
                    Active = rd.GetBoolean(4),
                    CreatedAt = rd.GetDateTime(5).ToString("O"),
                    Role = rd.GetString(6),
                    WilayaScope = rd.IsDBNull(7) ? null : rd.GetString(7),
                });
            }
        }

        // 10. Journal d'audit (150 dernières entrées)
        await using (var cmd = new NpgsqlCommand("""
            SELECT id::text, occurred_at, action, module_code, COALESCE(entity_table, 'system'),
                   COALESCE(classification::text, 'N1_RESTRICTED'), outcome, COALESCE(details::text, '{}')
            FROM governance.audit_logs
            ORDER BY occurred_at DESC
            LIMIT 150
            """, conn))
        await using (var rd = await cmd.ExecuteReaderAsync().ConfigureAwait(false))
        {
            while (await rd.ReadAsync().ConfigureAwait(false))
            {
                var role = "ADMIN_SEC";
                string? wScope = null;
                var summary = rd.GetString(2);
                try
                {
                    using var doc = JsonDocument.Parse(rd.GetString(7));
                    if (doc.RootElement.TryGetProperty("role", out var rp)) role = rp.GetString() ?? role;
                    if (doc.RootElement.TryGetProperty("wilayaScope", out var wp) && wp.ValueKind == JsonValueKind.String) wScope = wp.GetString();
                    if (doc.RootElement.TryGetProperty("summary", out var sp)) summary = sp.GetString() ?? summary;
                }
                catch { }
                snap.AuditLogs.Add(new AuditLogRecord(
                    rd.GetString(0),
                    rd.GetDateTime(1).ToString("yyyy-MM-dd HH:mm:ss"),
                    role, wScope,
                    rd.GetString(2), rd.GetString(3), rd.GetString(4),
                    rd.GetString(5), rd.GetString(6), summary));
            }
        }

        // 11. Empreinte admin principale persistée (clé partagée avec la plateforme web)
        await using (var cmd = new NpgsqlCommand(
            "SELECT payload::text FROM governance.web_kv_store WHERE key = 'admin_credential' LIMIT 1", conn))
        {
            var raw = await cmd.ExecuteScalarAsync().ConfigureAwait(false) as string;
            if (!string.IsNullOrWhiteSpace(raw))
            {
                using var doc = JsonDocument.Parse(raw);
                var root = doc.RootElement;
                if (root.TryGetProperty("username", out var u) &&
                    root.TryGetProperty("saltHex", out var s) &&
                    root.TryGetProperty("hashHex", out var h))
                {
                    snap.AdminCredential = new AdminCredentialRecord(
                        u.GetString() ?? "admin",
                        s.GetString() ?? "",
                        h.GetString() ?? "");
                }
            }
        }

        return snap;
    }

    public async Task UpsertInfrastructureAsync(InfrastructureRecord infra, string? serviceName = null)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);

        try
        {
            var sectorId = await EnsureSectorAsync(conn, tx, infra.SectorCode).ConfigureAwait(false);
            var (catId, typeId) = await EnsureCategoryAndTypeAsync(conn, tx, sectorId, infra.SectorCode, infra.CategoryName, infra.TypeName).ConfigureAwait(false);
            var ownerId = await EnsureOwnerAsync(conn, tx, infra.OwnerName).ConfigureAwait(false);
            var communeId = await EnsureTerritorialAsync(conn, tx, infra.WilayaCode, infra.CommuneCode, infra.CommuneName).ConfigureAwait(false);
            var sourceId = await EnsureDataSourceAsync(conn, tx, infra.SourceCode, infra.IsSynthetic).ConfigureAwait(false);

            string infraId;
            await using (var cmd = new NpgsqlCommand("""
                INSERT INTO inventory.infrastructures (
                    code, name, sector_id, category_id, type_id, owner_id, commune_id, source_id,
                    classification, validation_status, is_synthetic, commissioning_year
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                          $9::governance.security_classification, $10::governance.validation_status, $11, $12)
                ON CONFLICT (code) DO UPDATE SET
                    name = EXCLUDED.name,
                    sector_id = EXCLUDED.sector_id,
                    category_id = EXCLUDED.category_id,
                    type_id = EXCLUDED.type_id,
                    owner_id = EXCLUDED.owner_id,
                    commune_id = EXCLUDED.commune_id,
                    classification = EXCLUDED.classification,
                    validation_status = EXCLUDED.validation_status,
                    commissioning_year = EXCLUDED.commissioning_year
                RETURNING id::text
                """, conn, tx))
            {
                cmd.Parameters.AddWithValue(Trunc(infra.Code, 50));
                cmd.Parameters.AddWithValue(Trunc(infra.Name, 200));
                cmd.Parameters.AddWithValue(sectorId);
                cmd.Parameters.AddWithValue(catId);
                cmd.Parameters.AddWithValue(typeId);
                cmd.Parameters.AddWithValue(ownerId);
                cmd.Parameters.AddWithValue(communeId);
                cmd.Parameters.AddWithValue(sourceId);
                cmd.Parameters.AddWithValue(infra.Classification);
                cmd.Parameters.AddWithValue(infra.ValidationStatus);
                cmd.Parameters.AddWithValue(infra.IsSynthetic);
                cmd.Parameters.AddWithValue(infra.CommissioningYear);
                infraId = (string)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
            }

            var infraGuid = Guid.Parse(infraId);
            await using (var del = new NpgsqlCommand(
                "DELETE FROM spatial.infrastructure_geometries WHERE infrastructure_id = $1 AND is_primary = TRUE", conn, tx))
            {
                del.Parameters.AddWithValue(infraGuid);
                await del.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await using (var insG = new NpgsqlCommand("""
                INSERT INTO spatial.infrastructure_geometries (infrastructure_id, geom_role, geom, is_primary, source_id)
                VALUES ($1, 'PRIMARY_LOCATION'::spatial.geometry_role, ST_SetSRID(ST_MakePoint($2, $3), 4326), TRUE, $4)
                """, conn, tx))
            {
                insG.Parameters.AddWithValue(infraGuid);
                insG.Parameters.AddWithValue(infra.Lon);
                insG.Parameters.AddWithValue(infra.Lat);
                insG.Parameters.AddWithValue(sourceId);
                await insG.ExecuteNonQueryAsync().ConfigureAwait(false);
            }

            await using (var updS = new NpgsqlCommand(
                "UPDATE inventory.infrastructure_status SET is_current = FALSE, valid_to = NOW() WHERE infrastructure_id = $1 AND is_current = TRUE", conn, tx))
            {
                updS.Parameters.AddWithValue(infraGuid);
                await updS.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await using (var insS = new NpgsqlCommand("""
                INSERT INTO inventory.infrastructure_status (infrastructure_id, state, performance_ratio, is_current)
                VALUES ($1, $2::inventory.operational_state, $3, TRUE)
                """, conn, tx))
            {
                insS.Parameters.AddWithValue(infraGuid);
                insS.Parameters.AddWithValue(infra.CurrentState);
                insS.Parameters.AddWithValue(infra.PerformanceRatio);
                await insS.ExecuteNonQueryAsync().ConfigureAwait(false);
            }

            // Assurer un service primaire associé (nécessaire pour les dépendances & simulations)
            var svcTypeId = await EnsureServiceTypeAsync(conn, tx, sectorId, infra.SectorCode, "u").ConfigureAwait(false);
            var svcCode = $"SRV-{Trunc(infra.Code, 54)}";
            await using (var insSvc = new NpgsqlCommand("""
                INSERT INTO inventory.infrastructure_services (
                    code, infrastructure_id, service_type_id, name, is_essential, vital_threshold,
                    nominal_capacity, capacity_unit, served_population, autonomy_hours,
                    degraded_mode_ratio, aggregation_logic, confidence, is_synthetic
                ) VALUES ($1, $2, $3, $4, TRUE, 0.55, 100, 'u', 50000, $5, 0.25,
                          'WEIGHTED_SUM'::network.aggregation_logic, 'EXPERT_NORMATIVE'::governance.confidence_level, $6)
                ON CONFLICT (code) DO UPDATE SET
                    name = EXCLUDED.name,
                    autonomy_hours = EXCLUDED.autonomy_hours
                """, conn, tx))
            {
                insSvc.Parameters.AddWithValue(svcCode);
                insSvc.Parameters.AddWithValue(infraGuid);
                insSvc.Parameters.AddWithValue(svcTypeId);
                insSvc.Parameters.AddWithValue(Trunc(serviceName ?? $"Service {infra.Name}", 180));
                insSvc.Parameters.AddWithValue(Math.Max(0, infra.AutonomyHours));
                insSvc.Parameters.AddWithValue(infra.IsSynthetic);
                await insSvc.ExecuteNonQueryAsync().ConfigureAwait(false);
            }

            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch
        {
            await tx.RollbackAsync().ConfigureAwait(false);
            throw;
        }
    }

    public async Task DeleteInfrastructureAsync(string code)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var cmd = new NpgsqlCommand("DELETE FROM inventory.infrastructures WHERE code = $1", conn);
        cmd.Parameters.AddWithValue(code);
        await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
    }

    public async Task UpdateInfraValidationAsync(string code, string status)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var cmd = new NpgsqlCommand(
            "UPDATE inventory.infrastructures SET validation_status = $1::governance.validation_status WHERE code = $2", conn);
        cmd.Parameters.AddWithValue(status);
        cmd.Parameters.AddWithValue(code);
        await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
    }

    public async Task UpsertDependencyAsync(ServiceDependency dep)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            Guid dtId;
            await using (var dt = new NpgsqlCommand("""
                INSERT INTO network.dependency_types (code, name_fr, nature, default_lag_min)
                VALUES ($1, $2, $3::network.dependency_nature, $4)
                ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
                RETURNING id
                """, conn, tx))
            {
                dt.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(dep.TypeCode) ? dep.Nature : dep.TypeCode, 35));
                dt.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(dep.TypeNameFr) ? dep.Nature : dep.TypeNameFr, 140));
                dt.Parameters.AddWithValue(dep.Nature);
                dt.Parameters.AddWithValue(dep.TemporalLagMin);
                dtId = (Guid)(await dt.ExecuteScalarAsync().ConfigureAwait(false))!;
            }

            await using (var cmd = new NpgsqlCommand("""
                INSERT INTO network.service_dependencies (
                    upstream_service_id, downstream_service_id, dependency_type_id,
                    intensity, threshold, temporal_lag_min, autonomy_hours, substitutability,
                    transfer_function, confidence, validation_status, is_synthetic, rationale
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
                          $9::network.transfer_function_type, $10::governance.confidence_level,
                          $11::governance.validation_status, $12, $13)
                ON CONFLICT (upstream_service_id, downstream_service_id, dependency_type_id) DO UPDATE SET
                    intensity = EXCLUDED.intensity,
                    threshold = EXCLUDED.threshold,
                    temporal_lag_min = EXCLUDED.temporal_lag_min,
                    autonomy_hours = EXCLUDED.autonomy_hours,
                    substitutability = EXCLUDED.substitutability,
                    transfer_function = EXCLUDED.transfer_function,
                    confidence = EXCLUDED.confidence,
                    validation_status = EXCLUDED.validation_status,
                    rationale = EXCLUDED.rationale
                """, conn, tx))
            {
                cmd.Parameters.AddWithValue(Guid.Parse(dep.UpstreamServiceId));
                cmd.Parameters.AddWithValue(Guid.Parse(dep.DownstreamServiceId));
                cmd.Parameters.AddWithValue(dtId);
                cmd.Parameters.AddWithValue(Math.Clamp(dep.Intensity, 0.05, 1.0));
                cmd.Parameters.AddWithValue(Math.Clamp(dep.Threshold, 0.10, 0.95));
                cmd.Parameters.AddWithValue(Math.Clamp(dep.TemporalLagMin, 0, 1440));
                cmd.Parameters.AddWithValue(Math.Clamp(dep.AutonomyHours, 0, 168));
                cmd.Parameters.AddWithValue(Math.Clamp(dep.Substitutability, 0, 1.0));
                cmd.Parameters.AddWithValue(dep.TransferFunction);
                cmd.Parameters.AddWithValue(dep.Confidence);
                cmd.Parameters.AddWithValue(dep.ValidationStatus);
                cmd.Parameters.AddWithValue(dep.IsSynthetic);
                cmd.Parameters.AddWithValue(Trunc(dep.Rationale ?? "", 240));
                await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
            }

            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch
        {
            await tx.RollbackAsync().ConfigureAwait(false);
            throw;
        }
    }

    public async Task UpdateDependencyValidationAsync(string depId, string status)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var cmd = new NpgsqlCommand(
            "UPDATE network.service_dependencies SET validation_status = $1::governance.validation_status WHERE id::text = $2", conn);
        cmd.Parameters.AddWithValue(status);
        cmd.Parameters.AddWithValue(depId);
        await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
    }

    public async Task DeleteDependencyAsync(string depId)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var cmd = new NpgsqlCommand(
            "DELETE FROM network.service_dependencies WHERE id::text = $1", conn);
        cmd.Parameters.AddWithValue(depId);
        await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
    }

    public async Task UpdateDependencyByIdAsync(ServiceDependency dep)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            Guid dtId;
            await using (var dt = new NpgsqlCommand("""
                INSERT INTO network.dependency_types (code, name_fr, nature, default_lag_min)
                VALUES ($1, $2, $3::network.dependency_nature, $4)
                ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr, nature = EXCLUDED.nature
                RETURNING id
                """, conn, tx))
            {
                dt.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(dep.TypeCode) ? dep.Nature : dep.TypeCode, 35));
                dt.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(dep.TypeNameFr) ? dep.Nature : dep.TypeNameFr, 140));
                dt.Parameters.AddWithValue(dep.Nature);
                dt.Parameters.AddWithValue(Math.Clamp(dep.TemporalLagMin, 0, 1440));
                dtId = (Guid)(await dt.ExecuteScalarAsync().ConfigureAwait(false))!;
            }

            await using var cmd = new NpgsqlCommand("""
                UPDATE network.service_dependencies SET
                    upstream_service_id = $2,
                    downstream_service_id = $3,
                    dependency_type_id = $4,
                    intensity = $5,
                    threshold = $6,
                    temporal_lag_min = $7,
                    autonomy_hours = $8,
                    substitutability = $9,
                    transfer_function = $10::network.transfer_function_type,
                    confidence = $11::governance.confidence_level,
                    validation_status = $12::governance.validation_status,
                    rationale = $13
                WHERE id::text = $1
                """, conn, tx);
            cmd.Parameters.AddWithValue(dep.Id);
            cmd.Parameters.AddWithValue(Guid.Parse(dep.UpstreamServiceId));
            cmd.Parameters.AddWithValue(Guid.Parse(dep.DownstreamServiceId));
            cmd.Parameters.AddWithValue(dtId);
            cmd.Parameters.AddWithValue(Math.Clamp(dep.Intensity, 0.05, 1.0));
            cmd.Parameters.AddWithValue(Math.Clamp(dep.Threshold, 0.10, 0.95));
            cmd.Parameters.AddWithValue(Math.Clamp(dep.TemporalLagMin, 0, 1440));
            cmd.Parameters.AddWithValue(Math.Clamp(dep.AutonomyHours, 0, 168));
            cmd.Parameters.AddWithValue(Math.Clamp(dep.Substitutability, 0, 1.0));
            cmd.Parameters.AddWithValue(dep.TransferFunction);
            cmd.Parameters.AddWithValue(dep.Confidence);
            cmd.Parameters.AddWithValue(dep.ValidationStatus);
            cmd.Parameters.AddWithValue(Trunc(dep.Rationale ?? "", 240));
            await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch
        {
            await tx.RollbackAsync().ConfigureAwait(false);
            throw;
        }
    }

    public async Task UpsertWilayaAsync(WilayaRecord w)
    {
        var wCode = Trunc(w.Code.Trim().ToUpperInvariant(), 10);
        if (string.IsNullOrWhiteSpace(wCode)) throw new InvalidOperationException("Code wilaya obligatoire.");
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            var regionId = await EnsureRegionAsync(conn, tx, string.IsNullOrWhiteSpace(w.RegionCode) ? "DZ-GEN" : w.RegionCode).ConfigureAwait(false);
            await using var cmd = new NpgsqlCommand("""
                INSERT INTO territorial.wilayas (region_id, code, name_fr, name_ar, metric_crs_epsg, population_est, area_km2)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                ON CONFLICT (code) DO UPDATE SET
                    region_id = EXCLUDED.region_id,
                    name_fr = EXCLUDED.name_fr,
                    name_ar = COALESCE(EXCLUDED.name_ar, territorial.wilayas.name_ar),
                    metric_crs_epsg = EXCLUDED.metric_crs_epsg,
                    population_est = COALESCE(EXCLUDED.population_est, territorial.wilayas.population_est),
                    area_km2 = COALESCE(EXCLUDED.area_km2, territorial.wilayas.area_km2)
                """, conn, tx);
            cmd.Parameters.AddWithValue(regionId);
            cmd.Parameters.AddWithValue(wCode);
            cmd.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(w.NameFr) ? $"Wilaya {wCode}" : w.NameFr, 120));
            cmd.Parameters.AddWithValue(string.IsNullOrWhiteSpace(w.NameAr) ? DBNull.Value : Trunc(w.NameAr, 120));
            cmd.Parameters.AddWithValue(w.MetricCrsEpsg > 0 ? w.MetricCrsEpsg : (wCode == "31" ? 32630 : 32631));
            cmd.Parameters.AddWithValue(w.PopulationEst > 0 ? w.PopulationEst : DBNull.Value);
            cmd.Parameters.AddWithValue(w.AreaKm2 > 0 ? w.AreaKm2 : DBNull.Value);
            await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch { await tx.RollbackAsync().ConfigureAwait(false); throw; }
    }

    public async Task DeleteWilayaAsync(string code)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            await using var wCmd = new NpgsqlCommand("SELECT id FROM territorial.wilayas WHERE code = $1 LIMIT 1", conn, tx);
            wCmd.Parameters.AddWithValue(code.Trim());
            var obj = await wCmd.ExecuteScalarAsync().ConfigureAwait(false);
            if (obj is not Guid wId) { await tx.RollbackAsync().ConfigureAwait(false); return; }

            await using (var chk = new NpgsqlCommand("SELECT COUNT(*) FROM territorial.communes WHERE wilaya_id = $1", conn, tx))
            {
                chk.Parameters.AddWithValue(wId);
                if (Convert.ToInt32(await chk.ExecuteScalarAsync().ConfigureAwait(false)) > 0)
                    throw new InvalidOperationException($"Impossible de supprimer la wilaya {code} : elle contient des communes.");
            }
            await using (var bDel = new NpgsqlCommand("DELETE FROM territorial.administrative_boundaries WHERE level = 'WILAYA' AND entity_id = $1", conn, tx))
            {
                bDel.Parameters.AddWithValue(wId);
                await bDel.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await using (var del = new NpgsqlCommand("DELETE FROM territorial.wilayas WHERE id = $1", conn, tx))
            {
                del.Parameters.AddWithValue(wId);
                await del.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch { await tx.RollbackAsync().ConfigureAwait(false); throw; }
    }

    public async Task UpsertCommuneAsync(CommuneRecord c)
    {
        var cCode = Trunc(c.Code.Trim(), 15);
        var wCode = Trunc(c.WilayaCode.Trim().ToUpperInvariant(), 10);
        if (string.IsNullOrWhiteSpace(cCode) || string.IsNullOrWhiteSpace(wCode))
            throw new InvalidOperationException("Codes commune et wilaya obligatoires.");

        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            Guid wId;
            await using (var wFind = new NpgsqlCommand("SELECT id FROM territorial.wilayas WHERE code = $1 LIMIT 1", conn, tx))
            {
                wFind.Parameters.AddWithValue(wCode);
                var obj = await wFind.ExecuteScalarAsync().ConfigureAwait(false);
                if (obj is Guid g) wId = g;
                else
                {
                    var regionId = await EnsureRegionAsync(conn, tx, "DZ-GEN").ConfigureAwait(false);
                    await using var wIns = new NpgsqlCommand("""
                        INSERT INTO territorial.wilayas (region_id, code, name_fr, metric_crs_epsg)
                        VALUES ($1, $2, $3, $4)
                        ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
                        RETURNING id
                        """, conn, tx);
                    wIns.Parameters.AddWithValue(regionId);
                    wIns.Parameters.AddWithValue(wCode);
                    wIns.Parameters.AddWithValue($"Wilaya {wCode}");
                    wIns.Parameters.AddWithValue(wCode == "31" ? 32630 : 32631);
                    wId = (Guid)(await wIns.ExecuteScalarAsync().ConfigureAwait(false))!;
                }
            }

            await using var cmd = new NpgsqlCommand("""
                INSERT INTO territorial.communes (wilaya_id, code, name_fr, name_ar, population_est)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (code) DO UPDATE SET
                    wilaya_id = EXCLUDED.wilaya_id,
                    name_fr = EXCLUDED.name_fr,
                    name_ar = COALESCE(EXCLUDED.name_ar, territorial.communes.name_ar),
                    population_est = COALESCE(EXCLUDED.population_est, territorial.communes.population_est)
                """, conn, tx);
            cmd.Parameters.AddWithValue(wId);
            cmd.Parameters.AddWithValue(cCode);
            cmd.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(c.NameFr) ? $"Commune {cCode}" : c.NameFr, 140));
            cmd.Parameters.AddWithValue(string.IsNullOrWhiteSpace(c.NameAr) ? DBNull.Value : Trunc(c.NameAr, 140));
            cmd.Parameters.AddWithValue(c.PopulationEst > 0 ? c.PopulationEst : DBNull.Value);
            await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch { await tx.RollbackAsync().ConfigureAwait(false); throw; }
    }

    public async Task DeleteCommuneAsync(string code)
    {
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            await using var cCmd = new NpgsqlCommand("SELECT id FROM territorial.communes WHERE code = $1 LIMIT 1", conn, tx);
            cCmd.Parameters.AddWithValue(code.Trim());
            var obj = await cCmd.ExecuteScalarAsync().ConfigureAwait(false);
            if (obj is not Guid cId) { await tx.RollbackAsync().ConfigureAwait(false); return; }

            await using (var chk = new NpgsqlCommand("SELECT COUNT(*) FROM inventory.infrastructures WHERE commune_id = $1", conn, tx))
            {
                chk.Parameters.AddWithValue(cId);
                if (Convert.ToInt32(await chk.ExecuteScalarAsync().ConfigureAwait(false)) > 0)
                    throw new InvalidOperationException($"Impossible de supprimer la commune {code} : des infrastructures y sont rattachées.");
            }
            await using (var bDel = new NpgsqlCommand("DELETE FROM territorial.administrative_boundaries WHERE level = 'COMMUNE' AND entity_id = $1", conn, tx))
            {
                bDel.Parameters.AddWithValue(cId);
                await bDel.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await using (var del = new NpgsqlCommand("DELETE FROM territorial.communes WHERE id = $1", conn, tx))
            {
                del.Parameters.AddWithValue(cId);
                await del.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch { await tx.RollbackAsync().ConfigureAwait(false); throw; }
    }

    public async Task<int> ImportBoundariesGeoJsonAsync(string level, string geoJsonContent)
    {
        var lvl = level.Equals("COMMUNE", StringComparison.OrdinalIgnoreCase) ? "COMMUNE" : "WILAYA";
        using var doc = JsonDocument.Parse(geoJsonContent);
        if (!doc.RootElement.TryGetProperty("features", out var features) || features.ValueKind != JsonValueKind.Array)
            throw new InvalidOperationException("Le fichier GeoJSON doit contenir un tableau 'features'.");

        var imported = 0;
        foreach (var feat in features.EnumerateArray())
        {
            if (!feat.TryGetProperty("geometry", out var geom) || geom.ValueKind != JsonValueKind.Object) continue;
            var gType = ReadStr(geom, "type", "");
            if (gType != "Polygon" && gType != "MultiPolygon") continue;

            var props = feat.TryGetProperty("properties", out var p) ? p : default;
            var code = ReadStr(props, "code",
                ReadStr(props, lvl == "WILAYA" ? "wilaya_code" : "commune_code",
                ReadStr(props, "CODE", ReadStr(props, "ID", "")))).Trim();
            if (string.IsNullOrWhiteSpace(code)) continue;

            var nameFr = ReadStr(props, "nameFr", ReadStr(props, "name", ReadStr(props, "NOM", $"{lvl} {code}")));
            var nameAr = ReadStr(props, "nameAr", ReadStr(props, "NOM_AR", ""));

            if (lvl == "WILAYA")
            {
                await UpsertWilayaAsync(new WilayaRecord(code, nameFr, string.IsNullOrWhiteSpace(nameAr) ? null : nameAr, "DZ-GEN", code == "31" ? 32630 : 32631, 0, 1500, 3.08, 36.74, null)).ConfigureAwait(false);
            }
            else
            {
                var wCode = ReadStr(props, "wilayaCode", ReadStr(props, "wilaya_code", code.Length >= 2 ? code[..2] : "31"));
                await UpsertCommuneAsync(new CommuneRecord(code, wCode, nameFr, string.IsNullOrWhiteSpace(nameAr) ? null : nameAr, 0, 3.08, 36.74, null)).ConfigureAwait(false);
            }

            var table = lvl == "WILAYA" ? "territorial.wilayas" : "territorial.communes";
            var ds = RequireDs();
            await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
            await using var idCmd = new NpgsqlCommand($"SELECT id FROM {table} WHERE code = $1 LIMIT 1", conn);
            idCmd.Parameters.AddWithValue(code);
            var idObj = await idCmd.ExecuteScalarAsync().ConfigureAwait(false);
            if (idObj is not Guid entityId) continue;

            await using var up = new NpgsqlCommand("""
                INSERT INTO territorial.administrative_boundaries (level, entity_id, geom, is_synthetic, updated_at)
                VALUES ($1::territorial.admin_level, $2, ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($3), 4326)), 3)), FALSE, NOW())
                ON CONFLICT (level, entity_id) DO UPDATE SET geom = EXCLUDED.geom, updated_at = NOW()
                """, conn);
            up.Parameters.AddWithValue(lvl);
            up.Parameters.AddWithValue(entityId);
            up.Parameters.AddWithValue(geom.GetRawText());
            await up.ExecuteNonQueryAsync().ConfigureAwait(false);
            imported++;
        }
        return imported;
    }

    private static async Task<Guid> EnsureRegionAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string regionCode)
    {
        Guid countryId;
        await using (var c = new NpgsqlCommand("""
            INSERT INTO territorial.countries (iso_code, name_fr, name_ar)
            VALUES ('DZ', 'Algérie', 'الجزائر')
            ON CONFLICT (iso_code) DO UPDATE SET name_fr = EXCLUDED.name_fr
            RETURNING id
            """, conn, tx))
            countryId = (Guid)(await c.ExecuteScalarAsync().ConfigureAwait(false))!;

        await using var r = new NpgsqlCommand("""
            INSERT INTO territorial.regions (country_id, code, name_fr)
            VALUES ($1, $2, $3)
            ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
            RETURNING id
            """, conn, tx);
        var rc = Trunc(regionCode.Trim().ToUpperInvariant(), 20);
        r.Parameters.AddWithValue(countryId);
        r.Parameters.AddWithValue(rc);
        r.Parameters.AddWithValue($"Région {rc}");
        return (Guid)(await r.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    public async Task UpsertUserAsync(string username, string displayName, string password, string role, string? wilayaScope, bool active)
    {
        var ds = RequireDs();
        var (salt, hash) = ScryptCrypto.HashPassword(password);
        var email = username.Contains('@') ? username.Trim().ToLowerInvariant() : $"{username.Trim().ToLowerInvariant()}@sigaric.local";

        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);
        try
        {
            var orgId = await EnsureDefaultOrgAsync(conn, tx).ConfigureAwait(false);
            Guid userId;
            await using (var cmd = new NpgsqlCommand("""
                INSERT INTO governance.users (email, full_name, password_hash, organization_id, is_active)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (email) DO UPDATE SET
                    full_name = EXCLUDED.full_name,
                    password_hash = EXCLUDED.password_hash,
                    is_active = EXCLUDED.is_active
                RETURNING id
                """, conn, tx))
            {
                cmd.Parameters.AddWithValue(email);
                cmd.Parameters.AddWithValue(Trunc(displayName, 160));
                cmd.Parameters.AddWithValue($"scrypt:{salt}:{hash}");
                cmd.Parameters.AddWithValue(orgId);
                cmd.Parameters.AddWithValue(active);
                userId = (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
            }

            Guid roleId;
            var maxCls = role == "ADMIN_SEC" ? "N3_CRITICAL" : role == "ANALYST_SIG" ? "N2_SENSITIVE" : "N1_RESTRICTED";
            await using (var r = new NpgsqlCommand("""
                INSERT INTO governance.roles (code, name, max_classification)
                VALUES ($1, $1, $2::governance.security_classification)
                ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
                RETURNING id
                """, conn, tx))
            {
                r.Parameters.AddWithValue(role);
                r.Parameters.AddWithValue(maxCls);
                roleId = (Guid)(await r.ExecuteScalarAsync().ConfigureAwait(false))!;
            }

            Guid? wilayaId = null;
            if (!string.IsNullOrWhiteSpace(wilayaScope))
            {
                await using var wc = new NpgsqlCommand("SELECT id FROM territorial.wilayas WHERE code = $1 LIMIT 1", conn, tx);
                wc.Parameters.AddWithValue(wilayaScope.Trim());
                var obj = await wc.ExecuteScalarAsync().ConfigureAwait(false);
                if (obj is Guid g) wilayaId = g;
            }

            await using (var d = new NpgsqlCommand("DELETE FROM governance.user_role_scopes WHERE user_id = $1", conn, tx))
            {
                d.Parameters.AddWithValue(userId);
                await d.ExecuteNonQueryAsync().ConfigureAwait(false);
            }
            await using (var ins = new NpgsqlCommand("""
                INSERT INTO governance.user_role_scopes (user_id, role_id, scope_wilaya_id, max_classification)
                VALUES ($1, $2, $3, $4::governance.security_classification)
                """, conn, tx))
            {
                ins.Parameters.AddWithValue(userId);
                ins.Parameters.AddWithValue(roleId);
                ins.Parameters.AddWithValue((object?)wilayaId ?? DBNull.Value);
                ins.Parameters.AddWithValue(maxCls);
                await ins.ExecuteNonQueryAsync().ConfigureAwait(false);
            }

            await tx.CommitAsync().ConfigureAwait(false);
        }
        catch
        {
            await tx.RollbackAsync().ConfigureAwait(false);
            throw;
        }
    }

    public async Task DeleteUserAsync(string username)
    {
        var email = username.Contains('@') ? username.Trim().ToLowerInvariant() : $"{username.Trim().ToLowerInvariant()}@sigaric.local";
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var cmd = new NpgsqlCommand("DELETE FROM governance.users WHERE email = $1", conn);
        cmd.Parameters.AddWithValue(email);
        await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
    }

    public async Task AppendAuditLogAsync(string actorRole, string action, string moduleCode, string entityTable, string outcome, string summary)
    {
        try
        {
            var ds = RequireDs();
            var details = JsonSerializer.Serialize(new { role = actorRole, source = "ArcGIS-Pro-Standalone", summary });
            await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
            await using var cmd = new NpgsqlCommand("""
                INSERT INTO governance.audit_logs (action, module_code, entity_table, classification, outcome, details)
                VALUES ($1, $2, $3, 'N1_RESTRICTED'::governance.security_classification, $4, $5::jsonb)
                """, conn);
            cmd.Parameters.AddWithValue(Trunc(action, 80));
            cmd.Parameters.AddWithValue(Trunc(moduleCode, 20));
            cmd.Parameters.AddWithValue(Trunc(entityTable, 80));
            cmd.Parameters.AddWithValue(outcome);
            cmd.Parameters.AddWithValue(details);
            await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
        }
        catch
        {
            // Ne jamais bloquer l'interface si le journal échoue ponctuellement.
        }
    }

    public async Task<Dictionary<string, int>> ResetDatabaseScopesAsync(IEnumerable<string> scopes)
    {
        var set = new HashSet<string>(scopes, StringComparer.OrdinalIgnoreCase);
        var counts = new Dictionary<string, int>();
        var ds = RequireDs();
        await using var conn = await ds.OpenConnectionAsync().ConfigureAwait(false);
        await using var tx = await conn.BeginTransactionAsync().ConfigureAwait(false);

        try
        {
            if (set.Contains("scenarios"))
            {
                counts["scenarios"] =
                    await DeleteTableSafeAsync(conn, tx, "simulation.cascading_effects") +
                    await DeleteTableSafeAsync(conn, tx, "simulation.affected_services") +
                    await DeleteTableSafeAsync(conn, tx, "simulation.simulation_results") +
                    await DeleteTableSafeAsync(conn, tx, "simulation.simulation_runs") +
                    await DeleteTableSafeAsync(conn, tx, "simulation.scenario_events") +
                    await DeleteTableSafeAsync(conn, tx, "simulation.scenario_parameters") +
                    await DeleteTableSafeAsync(conn, tx, "simulation.scenarios") +
                    await DeleteTableSafeAsync(conn, tx, "resilience.restoration_scenarios");
            }

            if (set.Contains("dependencies") || set.Contains("infrastructures"))
            {
                counts["dependencies"] =
                    await DeleteTableSafeAsync(conn, tx, "network.dependency_parameters") +
                    await DeleteTableSafeAsync(conn, tx, "network.service_dependencies") +
                    await DeleteTableSafeAsync(conn, tx, "network.infrastructure_dependencies") +
                    await DeleteTableSafeAsync(conn, tx, "network.alternative_services");
            }

            if (set.Contains("infrastructures"))
            {
                await DeleteTableSafeAsync(conn, tx, "simulation.cascading_effects");
                await DeleteTableSafeAsync(conn, tx, "simulation.affected_services");
                await DeleteTableSafeAsync(conn, tx, "assessment.risk_assessments");
                await DeleteTableSafeAsync(conn, tx, "assessment.exposure_assessments");
                await DeleteTableSafeAsync(conn, tx, "assessment.vulnerability_indicators");
                await DeleteTableSafeAsync(conn, tx, "assessment.criticality_indicators");
                await DeleteTableSafeAsync(conn, tx, "spatial.infrastructure_geometries");
                await DeleteTableSafeAsync(conn, tx, "inventory.infrastructure_capacity");
                await DeleteTableSafeAsync(conn, tx, "inventory.infrastructure_status");
                await DeleteTableSafeAsync(conn, tx, "inventory.infrastructure_components");
                counts["infrastructures"] =
                    await DeleteTableSafeAsync(conn, tx, "inventory.infrastructure_services") +
                    await DeleteTableSafeAsync(conn, tx, "inventory.infrastructures");
            }

            if (set.Contains("continuityMeasures"))
            {
                counts["continuityMeasures"] =
                    await DeleteTableSafeAsync(conn, tx, "resilience.recovery_resources") +
                    await DeleteTableSafeAsync(conn, tx, "resilience.recovery_plans") +
                    await DeleteTableSafeAsync(conn, tx, "resilience.continuity_measures") +
                    await DeleteTableSafeAsync(conn, tx, "resilience.resilience_indicators") +
                    await DeleteTableSafeAsync(conn, tx, "resilience.performance_profiles");
            }

            if (set.Contains("boundaries"))
                counts["boundaries"] = await DeleteTableSafeAsync(conn, tx, "territorial.administrative_boundaries");

            if (set.Contains("communes") || set.Contains("wilayas"))
            {
                await DeleteTableSafeAsync(conn, tx, "territorial.population_distribution");
                counts["communes"] = await DeleteTableSafeAsync(conn, tx, "territorial.communes");
            }

            if (set.Contains("wilayas"))
                counts["wilayas"] = await DeleteTableSafeAsync(conn, tx, "territorial.wilayas");

            if (set.Contains("auditLogs"))
                counts["auditLogs"] = await DeleteTableSafeAsync(conn, tx, "governance.audit_logs");

            await tx.CommitAsync().ConfigureAwait(false);
            return counts;
        }
        catch
        {
            await tx.RollbackAsync().ConfigureAwait(false);
            throw;
        }
    }

    public async Task<(int ImportedInfras, int ImportedDeps)> ImportGeoJsonAsync(string geoJsonContent, bool isSynthetic)
    {
        using var doc = JsonDocument.Parse(geoJsonContent);
        if (!doc.RootElement.TryGetProperty("features", out var features) || features.ValueKind != JsonValueKind.Array)
            throw new InvalidOperationException("Le fichier GeoJSON doit contenir un tableau 'features'.");

        var infraCount = 0;
        var pendingDeps = new List<JsonElement>();

        // Passe 1 : Infrastructures (Points)
        foreach (var feat in features.EnumerateArray())
        {
            var props = feat.TryGetProperty("properties", out var p) ? p : default;
            var geom = feat.TryGetProperty("geometry", out var g) ? g : default;
            if (IsDependencyFeature(props, geom))
            {
                pendingDeps.Add(props.Clone());
                continue;
            }
            if (geom.ValueKind != JsonValueKind.Object ||
                !geom.TryGetProperty("coordinates", out var coords) ||
                coords.ValueKind != JsonValueKind.Array ||
                coords.GetArrayLength() < 2)
                continue;

            var lon = coords[0].GetDouble();
            var lat = coords[1].GetDouble();
            var code = ReadStr(props, "code", $"IMP-{infraCount + 1:000}");
            var name = ReadStr(props, "name", code);
            var wilayaCode = ReadStr(props, "wilayaCode", "31");
            var inf = new InfrastructureRecord
            {
                Code = code,
                Name = name,
                SectorCode = ReadStr(props, "sectorCode", "ENE").ToUpperInvariant(),
                WilayaCode = wilayaCode,
                CommuneCode = ReadStr(props, "communeCode", $"{wilayaCode}01"),
                CommuneName = ReadStr(props, "communeName", $"Commune {wilayaCode}"),
                CategoryName = ReadStr(props, "categoryName", "Actif critique"),
                TypeName = ReadStr(props, "typeName", "Infrastructure"),
                OwnerName = ReadStr(props, "ownerName", "Opérateur public"),
                Classification = ReadStr(props, "classification", "N1_RESTRICTED"),
                AutonomyHours = ReadDbl(props, "autonomyHours", 6),
                Lon = lon,
                Lat = lat,
                IsSynthetic = isSynthetic,
                SourceCode = "SRC-GEOJSON-ARCGIS",
            };
            await UpsertInfrastructureAsync(inf).ConfigureAwait(false);
            infraCount++;
        }

        // Passe 2 : Dépendances (LineStrings)
        var depCount = 0;
        if (pendingDeps.Count > 0)
        {
            var snap = await LoadAllAsync().ConfigureAwait(false);
            foreach (var props in pendingDeps)
            {
                var upRef = ReadStr(props, "upstreamCode", ReadStr(props, "upstreamServiceCode", ""));
                var dnRef = ReadStr(props, "downstreamCode", ReadStr(props, "downstreamServiceCode", ""));
                var upSvc = FindSvc(snap.Services, upRef);
                var dnSvc = FindSvc(snap.Services, dnRef);
                if (upSvc is null || dnSvc is null || upSvc.Id == dnSvc.Id) continue;

                var dep = new ServiceDependency
                {
                    UpstreamServiceId = upSvc.Id,
                    DownstreamServiceId = dnSvc.Id,
                    Nature = ReadStr(props, "nature", "PHYSICAL").ToUpperInvariant(),
                    TypeCode = ReadStr(props, "typeCode", ReadStr(props, "nature", "PHYSICAL")).ToUpperInvariant(),
                    TypeNameFr = ReadStr(props, "typeNameFr", "Flux d’interdépendance"),
                    Intensity = ReadDbl(props, "intensity", 0.70),
                    Threshold = ReadDbl(props, "threshold", 0.50),
                    TemporalLagMin = (int)Math.Round(ReadDbl(props, "temporalLagMin", 15)),
                    AutonomyHours = ReadDbl(props, "autonomyHours", 4),
                    Substitutability = ReadDbl(props, "substitutability", 0.25),
                    TransferFunction = ReadStr(props, "transferFunction", "LINEAR").ToUpperInvariant(),
                    Confidence = ReadStr(props, "confidence", isSynthetic ? "HYPOTHETICAL" : "EXPERT_NORMATIVE").ToUpperInvariant(),
                    ValidationStatus = "PENDING_REVIEW",
                    IsSynthetic = isSynthetic,
                    Rationale = ReadStr(props, "rationale", "Importé depuis ArcGIS Pro (GeoJSON)."),
                };
                await UpsertDependencyAsync(dep).ConfigureAwait(false);
                depCount++;
            }
        }

        return (infraCount, depCount);
    }

    private static ServiceRecord? FindSvc(List<ServiceRecord> services, string refCode)
    {
        if (string.IsNullOrWhiteSpace(refCode)) return null;
        return services.FirstOrDefault(s => s.Id.Equals(refCode, StringComparison.OrdinalIgnoreCase))
            ?? services.FirstOrDefault(s => s.Code.Equals(refCode, StringComparison.OrdinalIgnoreCase))
            ?? services.FirstOrDefault(s => s.InfrastructureCode.Equals(refCode, StringComparison.OrdinalIgnoreCase));
    }

    private static bool IsDependencyFeature(JsonElement props, JsonElement geom)
    {
        if (props.ValueKind != JsonValueKind.Object) return false;
        if (ReadStr(props, "featureType", "").Equals("dependency", StringComparison.OrdinalIgnoreCase)) return true;
        if (!string.IsNullOrWhiteSpace(ReadStr(props, "upstreamCode", "")) && !string.IsNullOrWhiteSpace(ReadStr(props, "downstreamCode", ""))) return true;
        return geom.ValueKind == JsonValueKind.Object && ReadStr(geom, "type", "") == "LineString";
    }

    private static string ReadStr(JsonElement el, string prop, string fallback) =>
        el.ValueKind == JsonValueKind.Object && el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String
            ? (v.GetString() ?? fallback)
            : fallback;

    private static double ReadDbl(JsonElement el, string prop, double fallback)
    {
        if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(prop, out var v)) return fallback;
        return v.ValueKind == JsonValueKind.Number ? v.GetDouble() : fallback;
    }

    private static async Task<int> DeleteTableSafeAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string tableName)
    {
        // Liste blanche stricte (tableName provient uniquement de constantes internes).
        await using var cmd = new NpgsqlCommand($"DELETE FROM {tableName}", conn, tx);
        return await cmd.ExecuteNonQueryAsync().ConfigureAwait(false);
    }

    private static async Task<Guid> EnsureDefaultOrgAsync(NpgsqlConnection conn, NpgsqlTransaction tx)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO governance.organizations (code, name, org_type)
            VALUES ('SIGARIC-WEB', 'Administration SIG-ARIC', 'MINISTRY')
            ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
            RETURNING id
            """, conn, tx);
        return (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    private static async Task<Guid> EnsureDataSourceAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string code, bool isSynthetic)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO governance.data_sources (
                code, name, source_type, original_crs, reference_date, validation_status, classification, is_synthetic
            ) VALUES ($1, $2, $3, 'EPSG:4326', CURRENT_DATE, 'PENDING_REVIEW', 'N1_RESTRICTED', $4)
            ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
            RETURNING id
            """, conn, tx);
        var safe = Trunc(string.IsNullOrWhiteSpace(code) ? "SRC-ARCGIS-PRO" : code, 50);
        cmd.Parameters.AddWithValue(safe);
        cmd.Parameters.AddWithValue($"Source {safe}");
        cmd.Parameters.AddWithValue(isSynthetic ? "SYNTHETIC_DEMO" : "FIELD_SURVEY");
        cmd.Parameters.AddWithValue(isSynthetic);
        return (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    private static async Task<Guid> EnsureSectorAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string code)
    {
        var safe = Trunc(code.Trim().ToUpperInvariant(), 15);
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO taxonomy.sectors (code, name_fr, color_hex, display_order)
            VALUES ($1, $2, '#475569', 99)
            ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
            RETURNING id
            """, conn, tx);
        cmd.Parameters.AddWithValue(safe);
        cmd.Parameters.AddWithValue(safe);
        return (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    private static async Task<(Guid CatId, Guid TypeId)> EnsureCategoryAndTypeAsync(
        NpgsqlConnection conn, NpgsqlTransaction tx, Guid sectorId, string sectorCode, string catName, string typeName)
    {
        Guid catId;
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO taxonomy.infrastructure_categories (sector_id, code, name_fr)
            VALUES ($1, $2, $3)
            ON CONFLICT (sector_id, code) DO UPDATE SET name_fr = EXCLUDED.name_fr
            RETURNING id
            """, conn, tx))
        {
            cmd.Parameters.AddWithValue(sectorId);
            cmd.Parameters.AddWithValue(Trunc($"{sectorCode}-GEN", 25));
            cmd.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(catName) ? $"Catégorie {sectorCode}" : catName, 150));
            catId = (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
        }

        Guid typeId;
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO taxonomy.infrastructure_types (category_id, code, name_fr)
            VALUES ($1, $2, $3)
            ON CONFLICT (category_id, code) DO UPDATE SET name_fr = EXCLUDED.name_fr
            RETURNING id
            """, conn, tx))
        {
            cmd.Parameters.AddWithValue(catId);
            cmd.Parameters.AddWithValue(Trunc($"{sectorCode}-ASSET", 35));
            cmd.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(typeName) ? $"Actif {sectorCode}" : typeName, 160));
            typeId = (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
        }
        return (catId, typeId);
    }

    private static async Task<Guid> EnsureServiceTypeAsync(
        NpgsqlConnection conn, NpgsqlTransaction tx, Guid sectorId, string sectorCode, string unit)
    {
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO taxonomy.service_types (sector_id, code, name_fr, unit, essentiality_tier, default_vital_threshold)
            VALUES ($1, $2, $3, $4, 1, 0.55)
            ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
            RETURNING id
            """, conn, tx);
        cmd.Parameters.AddWithValue(sectorId);
        cmd.Parameters.AddWithValue(Trunc($"ST-{sectorCode}", 35));
        cmd.Parameters.AddWithValue($"Service {sectorCode}");
        cmd.Parameters.AddWithValue(Trunc(unit, 30));
        return (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    private static async Task<Guid> EnsureOwnerAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string ownerName)
    {
        var safe = Trunc(string.IsNullOrWhiteSpace(ownerName) ? "Opérateur public" : ownerName, 160);
        var code = $"OWN-{Math.Abs(safe.GetHashCode()):X8}";
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO inventory.infrastructure_owners (code, name, operator_type)
            VALUES ($1, $2, 'PUBLIC')
            ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
            RETURNING id
            """, conn, tx);
        cmd.Parameters.AddWithValue(Trunc(code, 40));
        cmd.Parameters.AddWithValue(safe);
        return (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    private static async Task<Guid> EnsureTerritorialAsync(
        NpgsqlConnection conn, NpgsqlTransaction tx, string wilayaCode, string communeCode, string communeName)
    {
        var wCode = Trunc(string.IsNullOrWhiteSpace(wilayaCode) ? "31" : wilayaCode.Trim(), 10);
        var cCode = Trunc(string.IsNullOrWhiteSpace(communeCode) ? $"{wCode}01" : communeCode.Trim(), 15);

        Guid countryId;
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO territorial.countries (iso_code, name_fr, name_ar)
            VALUES ('DZ', 'Algérie', 'الجزائر')
            ON CONFLICT (iso_code) DO UPDATE SET name_fr = EXCLUDED.name_fr
            RETURNING id
            """, conn, tx))
            countryId = (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;

        Guid regionId;
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO territorial.regions (country_id, code, name_fr)
            VALUES ($1, 'DZ-GEN', 'Territoire national')
            ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
            RETURNING id
            """, conn, tx))
        {
            cmd.Parameters.AddWithValue(countryId);
            regionId = (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
        }

        Guid wilayaId;
        await using (var cmd = new NpgsqlCommand("""
            INSERT INTO territorial.wilayas (region_id, code, name_fr, metric_crs_epsg)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
            RETURNING id
            """, conn, tx))
        {
            cmd.Parameters.AddWithValue(regionId);
            cmd.Parameters.AddWithValue(wCode);
            cmd.Parameters.AddWithValue(wCode == "31" ? "Oran" : $"Wilaya {wCode}");
            cmd.Parameters.AddWithValue(wCode == "31" ? 32630 : 32631);
            wilayaId = (Guid)(await cmd.ExecuteScalarAsync().ConfigureAwait(false))!;
        }

        await using var cCmd = new NpgsqlCommand("""
            INSERT INTO territorial.communes (wilaya_id, code, name_fr)
            VALUES ($1, $2, $3)
            ON CONFLICT (code) DO UPDATE SET name_fr = EXCLUDED.name_fr
            RETURNING id
            """, conn, tx);
        cCmd.Parameters.AddWithValue(wilayaId);
        cCmd.Parameters.AddWithValue(cCode);
        cCmd.Parameters.AddWithValue(Trunc(string.IsNullOrWhiteSpace(communeName) ? $"Commune {cCode}" : communeName, 140));
        return (Guid)(await cCmd.ExecuteScalarAsync().ConfigureAwait(false))!;
    }

    private static string Trunc(string s, int maxLen) => s.Length <= maxLen ? s : s[..maxLen];

    public void Dispose()
    {
        _dataSource?.Dispose();
        _dataSource = null;
        _activeConnectionSummary = "Non connecté";
    }
}
