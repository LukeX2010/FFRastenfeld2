using System.Net.Http.Json;
using Microsoft.AspNetCore.Components;

namespace FFRastenfeld.Services;

/// <summary>Uses the deployed API, or the read-only local companion in a standalone Blazor preview.</summary>
public sealed class InfoscreenClient(HttpClient http, NavigationManager navigation)
{
    private Uri? apiOrigin;

    public async Task<T?> GetAsync<T>(string path, CancellationToken cancellation)
    {
        var origin = new Uri(navigation.BaseUri);
        var local = origin.IsLoopback && origin.Scheme == "http" && origin.Port != 5051;
        var candidates = apiOrigin is not null ? new[] { apiOrigin } : local
            ? new[] { origin, new Uri("http://127.0.0.1:5051/") } : new[] { origin };
        foreach (var candidate in candidates)
        {
            using var response = await http.GetAsync(new Uri(candidate, path), cancellation);
            // The standalone DevServer answers unknown /api paths with index.html and HTTP 200.
            // Only that missing-route case should switch to the local companion.
            var json = response.Content.Headers.ContentType?.MediaType is "application/json" or "application/problem+json";
            if (!json && local && candidate == origin && candidates.Length > 1) continue;
            response.EnsureSuccessStatusCode();
            if (!json) throw new HttpRequestException("Der Infoscreen-Endpunkt liefert keine JSON-Daten.");
            var value = await response.Content.ReadFromJsonAsync<T>(cancellationToken: cancellation);
            apiOrigin = candidate;
            return value;
        }
        throw new HttpRequestException("Keine Infoscreen-API erreichbar.");
    }
}
