using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using SigAric.ArcGisPro.Models;

namespace SigAric.ArcGisPro.Services;

/// <summary>
/// Client HTTP typé complet vers l'API REST partagée SIG-ARIC (/api/v1/*).
/// Aucun secret ni mot de passe n'est stocké dans le code ou la configuration.
/// </summary>
public sealed class SigAricApiClient : IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly HttpClient _httpClient;
    private readonly AddInConfig _config;
    private string? _sessionBearerToken;
    private string? _roleOverride;
    private string? _wilayaOverride;

    public SigAricApiClient(AddInConfig config)
    {
        _config = config ?? throw new ArgumentNullException(nameof(config));
        var normalizedBaseUrl = ValidateAndNormalizeBaseUrl(config.ApiBaseUrl);

        _httpClient = new HttpClient
        {
            BaseAddress = new Uri(normalizedBaseUrl),
            Timeout = TimeSpan.FromSeconds(30)
        };
        _httpClient.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    }

    /// <summary>
    /// Stocke temporairement en mémoire le jeton OIDC/JWT de session (jamais écrit sur disque).
    /// </summary>
    public void SetSessionBearerToken(string? bearerToken)
    {
        _sessionBearerToken = string.IsNullOrWhiteSpace(bearerToken) ? null : bearerToken.Trim();
    }

    /// <summary>
    /// Permet de basculer le rôle / périmètre wilaya en mode DEMO depuis le panneau ArcGIS Pro.
    /// </summary>
    public void SetDemoContext(string? roleCode, string? wilayaCode)
    {
        _roleOverride = string.IsNullOrWhiteSpace(roleCode) ? null : roleCode.Trim();
        _wilayaOverride = string.IsNullOrWhiteSpace(wilayaCode) || wilayaCode.Equals("ALL", StringComparison.OrdinalIgnoreCase)
            ? null
            : wilayaCode.Trim();
    }

    public async Task<HealthResponse> GetHealthAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "health");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<HealthResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ReferenceResponse> GetReferenceAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "reference");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ReferenceResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<InfrastructuresResponse> GetInfrastructuresAsync(
        string? sector = null,
        string? wilaya = null,
        string? query = null,
        CancellationToken cancellationToken = default)
    {
        var qs = new List<string>();
        if (!string.IsNullOrWhiteSpace(sector) && !sector.Equals("ALL", StringComparison.OrdinalIgnoreCase))
            qs.Add($"sector={Uri.EscapeDataString(sector.Trim())}");
        if (!string.IsNullOrWhiteSpace(wilaya) && !wilaya.Equals("ALL", StringComparison.OrdinalIgnoreCase))
            qs.Add($"wilaya={Uri.EscapeDataString(wilaya.Trim())}");
        if (!string.IsNullOrWhiteSpace(query))
            qs.Add($"q={Uri.EscapeDataString(query.Trim())}");

        var path = qs.Count > 0 ? $"infrastructures?{string.Join("&", qs)}" : "infrastructures";
        using var request = CreateRequest(HttpMethod.Get, path);
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<InfrastructuresResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<DependenciesResponse> GetDependenciesAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "dependencies");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<DependenciesResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ServiceDependency> CreateDependencyAsync(
        CreateDependencyRequest payload,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(payload);
        using var request = CreateRequest(HttpMethod.Post, "dependencies");
        request.Content = CreateJsonContent(payload);
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ServiceDependency>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ServiceDependency> UpdateDependencyValidationAsync(
        string dependencyId,
        string status,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(dependencyId))
            throw new ArgumentException("Identifiant de dépendance manquant.", nameof(dependencyId));

        ValidateStatusCode(status);
        var escapedId = Uri.EscapeDataString(dependencyId.Trim());
        using var request = CreateRequest(HttpMethod.Patch, $"dependencies/{escapedId}/validation");
        request.Content = CreateJsonContent(new ValidationStatusRequest { Status = status });
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ServiceDependency>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task UpdateInfrastructureValidationAsync(
        string infrastructureId,
        string status,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(infrastructureId))
            throw new ArgumentException("Identifiant d’infrastructure manquant.", nameof(infrastructureId));

        ValidateStatusCode(status);
        var escapedId = Uri.EscapeDataString(infrastructureId.Trim());
        using var request = CreateRequest(HttpMethod.Patch, $"infrastructures/{escapedId}/validation");
        request.Content = CreateJsonContent(new ValidationStatusRequest { Status = status });
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);

        if (!response.IsSuccessStatusCode)
        {
            throw await BuildApiExceptionAsync(response, cancellationToken).ConfigureAwait(false);
        }
    }

    public async Task<SimulationApiResponse> RunSimulationAsync(
        SimulationRunRequest payload,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(payload);
        using var request = CreateRequest(HttpMethod.Post, "simulations/run");
        request.Content = CreateJsonContent(payload);
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<SimulationApiResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<SimulationHistoryResponse> GetSimulationHistoryAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "simulations/history");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<SimulationHistoryResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<AuditLogsResponse> GetAuditLogsAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "audit");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<AuditLogsResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<InfrastructureRecord> CreateInfrastructureAsync(
        CreateInfrastructureRequest payload,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(payload);
        using var request = CreateRequest(HttpMethod.Post, "infrastructures");
        request.Content = CreateJsonContent(payload);
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<InfrastructureRecord>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ImportBatchResponse> ImportInfrastructuresAsync(
        ImportInfrastructuresRequest payload,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(payload);
        using var request = CreateRequest(HttpMethod.Post, "import/infrastructures");
        request.Content = CreateJsonContent(payload);
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ImportBatchResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<string> ExportGeoJsonAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "export/geojson");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw await BuildApiExceptionAsync(response, cancellationToken).ConfigureAwait(false);

        return await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<ContinuityMeasuresResponse> GetContinuityMeasuresAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "continuity-measures");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ContinuityMeasuresResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ContinuityMeasure> UpdateContinuityMeasureStatusAsync(
        string measureId,
        string status,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(measureId))
            throw new ArgumentException("Identifiant de mesure manquant.", nameof(measureId));

        if (status is not ("PROPOSED" or "APPROVED" or "IN_PROGRESS" or "DEPLOYED"))
            throw new ArgumentException("Statut de mesure non pris en charge.", nameof(status));

        var escapedId = Uri.EscapeDataString(measureId.Trim());
        using var request = CreateRequest(HttpMethod.Patch, $"continuity-measures/{escapedId}");
        request.Content = CreateJsonContent(new ValidationStatusRequest { Status = status });
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ContinuityMeasure>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<WmsLayersResponse> GetWmsLayersAsync(CancellationToken cancellationToken = default)
    {
        using var request = CreateRequest(HttpMethod.Get, "gis/layers");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<WmsLayersResponse>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<ExternalWmsLayer> RegisterWmsLayerAsync(
        CreateWmsLayerRequest payload,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(payload);
        using var request = CreateRequest(HttpMethod.Post, "gis/layers");
        request.Content = CreateJsonContent(payload);
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        return await ReadJsonOrThrowAsync<ExternalWmsLayer>(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task DeleteWmsLayerAsync(string layerId, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(layerId))
            throw new ArgumentException("Identifiant de couche manquant.", nameof(layerId));

        var escapedId = Uri.EscapeDataString(layerId.Trim());
        using var request = CreateRequest(HttpMethod.Delete, $"gis/layers/{escapedId}");
        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
            throw await BuildApiExceptionAsync(response, cancellationToken).ConfigureAwait(false);
    }

    public async Task<string> ExportDecisionReportMarkdownAsync(
        string runId,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(runId))
            throw new ArgumentException("Identifiant de simulation manquant.", nameof(runId));

        var escapedRunId = Uri.EscapeDataString(runId.Trim());
        using var request = CreateRequest(HttpMethod.Get, $"reports/decision/{escapedRunId}?format=md");
        request.Headers.Accept.Clear();
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/markdown"));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/plain"));

        using var response = await _httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            throw await BuildApiExceptionAsync(response, cancellationToken).ConfigureAwait(false);
        }

        return await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
    }

    private static void ValidateStatusCode(string status)
    {
        if (status is not ("PENDING_REVIEW" or "VALIDATED" or "REJECTED"))
            throw new ArgumentException("Statut de validation non pris en charge.", nameof(status));
    }

    private HttpRequestMessage CreateRequest(HttpMethod method, string relativePath)
    {
        var request = new HttpRequestMessage(method, relativePath.TrimStart('/'));

        if (!string.IsNullOrWhiteSpace(_sessionBearerToken))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _sessionBearerToken);
        }
        else
        {
            var effectiveRole = _roleOverride ?? _config.DefaultRoleDemoHeader;
            if (!string.IsNullOrWhiteSpace(effectiveRole))
            {
                request.Headers.TryAddWithoutValidation("x-sig-role", effectiveRole.Trim());
            }

            var effectiveWilaya = _wilayaOverride ?? _config.DefaultWilayaScope;
            if (!string.IsNullOrWhiteSpace(effectiveWilaya))
            {
                request.Headers.TryAddWithoutValidation("x-sig-wilaya", effectiveWilaya.Trim());
            }
        }

        return request;
    }

    private static StringContent CreateJsonContent<T>(T value)
    {
        var json = JsonSerializer.Serialize(value, JsonOptions);
        return new StringContent(json, Encoding.UTF8, "application/json");
    }

    private static async Task<T> ReadJsonOrThrowAsync<T>(
        HttpResponseMessage response,
        CancellationToken cancellationToken)
    {
        if (!response.IsSuccessStatusCode)
        {
            throw await BuildApiExceptionAsync(response, cancellationToken).ConfigureAwait(false);
        }

        var body = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        var result = JsonSerializer.Deserialize<T>(body, JsonOptions);
        return result ?? throw new InvalidOperationException("Réponse vide ou invalide reçue depuis l’API SIG-ARIC.");
    }

    private static async Task<InvalidOperationException> BuildApiExceptionAsync(
        HttpResponseMessage response,
        CancellationToken cancellationToken)
    {
        var raw = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
        var detail = ExtractErrorMessage(raw);
        var statusCode = (int)response.StatusCode;

        var message = statusCode switch
        {
            401 => "Authentification requise par l’API SIG-ARIC (401). Connectez-vous au portail ou vérifiez le mode DEMO.",
            403 => string.IsNullOrWhiteSpace(detail)
                ? "Action refusée par le contrôle d’accès SIG-ARIC (403)."
                : $"Action refusée (403) : {detail}",
            404 => string.IsNullOrWhiteSpace(detail)
                ? "Ressource introuvable sur l’API SIG-ARIC (404)."
                : $"Ressource introuvable (404) : {detail}",
            _ => string.IsNullOrWhiteSpace(detail)
                ? $"Erreur API SIG-ARIC ({statusCode} {response.ReasonPhrase})."
                : $"Erreur API SIG-ARIC ({statusCode}) : {detail}"
        };

        return new InvalidOperationException(message);
    }

    private static string ExtractErrorMessage(string rawBody)
    {
        if (string.IsNullOrWhiteSpace(rawBody))
            return string.Empty;

        try
        {
            using var doc = JsonDocument.Parse(rawBody);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                if (doc.RootElement.TryGetProperty("error", out var errorProp) && errorProp.ValueKind == JsonValueKind.String)
                    return errorProp.GetString() ?? string.Empty;

                if (doc.RootElement.TryGetProperty("message", out var msgProp) && msgProp.ValueKind == JsonValueKind.String)
                    return msgProp.GetString() ?? string.Empty;
            }
        }
        catch (JsonException)
        {
            // Fallback sur une troncature texte sûre si le corps n'est pas du JSON.
        }

        return rawBody.Length > 240 ? rawBody[..240] : rawBody;
    }

    private static string ValidateAndNormalizeBaseUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl) || !Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out var uri))
        {
            throw new InvalidOperationException(
                "URL ApiBaseUrl invalide. Renseignez une URL complète dans %LOCALAPPDATA%\\SIG-ARIC\\sigaric-addin.json.");
        }

        var isHttps = uri.Scheme.Equals(Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
        var isLocalHttp = uri.Scheme.Equals(Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && (uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
                || uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase));

        if (!isHttps && !isLocalHttp)
        {
            throw new InvalidOperationException(
                "Pour des raisons de sécurité, ApiBaseUrl doit utiliser HTTPS (HTTP autorisé uniquement sur localhost ou 127.0.0.1).");
        }

        return uri.AbsoluteUri.EndsWith('/') ? uri.AbsoluteUri : $"{uri.AbsoluteUri}/";
    }

    public void Dispose()
    {
        _httpClient.Dispose();
    }
}
