using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using FFRastenfeld.Models;
using FFRastenfeld.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FFRastenfeld.Pages;

public partial class InfoscreenV2
{
    [Inject] private DataService Data { get; set; } = default!;
    [Inject] private InfoscreenClient Api { get; set; } = default!;
    [Inject] private IJSRuntime Js { get; set; } = default!;

    private const string WastlHistory = "https://www.feuerwehr-krems.at/CodePages/Wastl/WastlMain/Land_EinsatzHistorie.asp";
    private const int EventPageSize = 3;
    private const int RegionalPageSize = 3;
    private static readonly CultureInfo Austrian = new("de-AT");
    private static readonly TimeZoneInfo Vienna = TimeZoneInfo.FindSystemTimeZoneById("Europe/Vienna");
    private readonly CancellationTokenSource stopped = new();
    private readonly HashSet<string> failedPhotos = [];
    private List<Post> incidents = [];
    private ScreenContent board = new();
    private ScreenEntry[] upcoming = [], notices = [];
    private RegionalItem[] regional = [];
    private ScreenPhoto[] photos = [];
    private Weather? weather;
    private MapFeed? map;
    private DateTime now = ViennaNow();
    private DateTimeOffset weatherUpdated, nextPhoto, nextPage, nextNotice;
    private int photoIndex, eventPage, regionPage, noticeIndex;
    private bool boardLoaded, boardFailed, weatherFailed, mapFailed, regionFailed, regionLoaded;
    private bool paused, refreshing, showHelp, online = true, focusDialog;
    private ScreenEntry? selectedEvent;
    private ElementReference screen, dialog;
    private IJSObjectReference? module, browser;
    private DotNetObjectReference<InfoscreenV2>? callback;
    private Task? clockLoop, refreshLoop, boardLoop, boardRequest;
    private bool WeatherFresh => weather is not null && DateTimeOffset.UtcNow - weatherUpdated < TimeSpan.FromMinutes(30);
    private bool MapFresh => map is not null && DateTimeOffset.UtcNow - map.UpdatedAt < TimeSpan.FromMinutes(5);
    private int EventPages => Math.Max(1, (upcoming.Length + EventPageSize - 1) / EventPageSize);
    private int RegionPages => Math.Max(1, (regional.Length + RegionalPageSize - 1) / RegionalPageSize);
    private IEnumerable<ScreenEntry> VisibleEvents => upcoming.Skip(eventPage * EventPageSize).Take(EventPageSize);
    private IEnumerable<RegionalItem> VisibleRegional => regional.Skip(regionPage * RegionalPageSize).Take(RegionalPageSize);
    private static DateTime ViennaNow() => ViennaTime(DateTimeOffset.UtcNow);
    private static DateTime ViennaTime(DateTimeOffset value) => TimeZoneInfo.ConvertTime(value, Vienna).DateTime;

    protected override async Task OnInitializedAsync()
    {
        incidents = Data.GetEinsaetze();
        UpdatePhotos();
        ResetRotation();
        clockLoop = RunClock();
        await RefreshNow();
        if (!stopped.IsCancellationRequested) { refreshLoop = RunRefresh(); boardLoop = RunBoardRefresh(); }
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            module = await Js.InvokeAsync<IJSObjectReference>("import", "/js/infoscreen-v2.js");
            if (stopped.IsCancellationRequested) return;
            callback = DotNetObjectReference.Create(this);
            browser = await module.InvokeAsync<IJSObjectReference>("initialize", screen, callback);
        }
        if (focusDialog && browser is not null)
        {
            focusDialog = false;
            await browser.InvokeVoidAsync("focusDialog", dialog);
        }
    }

    private async Task RunClock()
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        try
        {
            while (await timer.WaitForNextTickAsync(stopped.Token))
            {
                await InvokeAsync(() =>
                {
                    now = ViennaNow();
                    // Remove expired events and notices even when the data source is offline.
                    UpdateEntries();
                    regional = regional.Where(item => RegionalAge(item) < TimeSpan.FromHours(24)).ToArray();
                    regionPage %= RegionPages;
                    if (!paused && !showHelp && selectedEvent is null)
                    {
                        var utc = DateTimeOffset.UtcNow;
                        if (utc >= nextPhoto) NextPhoto();
                        if (utc >= nextPage) { NextEvents(); NextRegion(); }
                        if (utc >= nextNotice)
                        {
                            noticeIndex = (noticeIndex + 1) % Math.Max(1, notices.Length);
                            nextNotice = utc.AddSeconds(board.RotationSeconds);
                        }
                    }
                    StateHasChanged();
                });
            }
        }
        catch (OperationCanceledException) when (stopped.IsCancellationRequested) { }
    }

    private async Task RunRefresh()
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        var minute = 0;
        try
        {
            while (await timer.WaitForNextTickAsync(stopped.Token))
            {
                minute++;
                await InvokeAsync(async () =>
                {
                    if (refreshing) return;
                    refreshing = true;
                    try
                    {
                        await Task.WhenAll(RefreshMap(),
                            RefreshRegion(),
                            minute % 5 == 0 ? RefreshIncidents() : Task.CompletedTask,
                            minute % 15 == 0 || weatherFailed ? RefreshWeather() : Task.CompletedTask);
                    }
                    finally { refreshing = false; }
                    if (!stopped.IsCancellationRequested) StateHasChanged();
                });
            }
        }
        catch (OperationCanceledException) when (stopped.IsCancellationRequested) { }
    }

    private async Task RunBoardRefresh()
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(10));
        try
        {
            while (await timer.WaitForNextTickAsync(stopped.Token))
                await InvokeAsync(RefreshBoard);
        }
        catch (OperationCanceledException) when (stopped.IsCancellationRequested) { }
    }

    [JSInvokable]
    public Task RefreshCalendar() => RefreshBoard();

    [JSInvokable]
    public async Task RefreshNow()
    {
        if (refreshing || stopped.IsCancellationRequested) return;
        refreshing = true;
        try { await Task.WhenAll(RefreshBoard(), RefreshWeather(), RefreshMap(), RefreshRegion(), RefreshIncidents()); }
        finally { refreshing = false; }
        if (!stopped.IsCancellationRequested) StateHasChanged();
    }

    private async Task Load<T>(string path, Action<T> success, Action failure)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stopped.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            var value = await Api.GetAsync<T>(path, timeout.Token);
            if (value is null) throw new JsonException("Leere Antwort");
            if (!stopped.IsCancellationRequested) success(value);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or OperationCanceledException)
        {
            if (!stopped.IsCancellationRequested) failure();
        }
        if (!stopped.IsCancellationRequested) StateHasChanged();
    }

    private Task RefreshBoard() => boardRequest is { IsCompleted: false } ? boardRequest : boardRequest = Load<ScreenContent>("/api/infoscreen", value =>
    {
        board = value with { ArchiveCount = Math.Clamp(value.ArchiveCount, 3, 4), RotationSeconds = Math.Clamp(value.RotationSeconds, 8, 60) };
        boardLoaded = true;
        boardFailed = false;
        UpdateEntries();
    }, () => boardFailed = true);

    private Task RefreshWeather() => Load<Weather>("/api/infoscreen/weather", value =>
    {
        weather = value;
        weatherUpdated = DateTimeOffset.UtcNow;
        weatherFailed = false;
    }, () => weatherFailed = true);

    private Task RefreshMap() => Load<MapFeed>("/api/infoscreen/map", value =>
    {
        map = value;
        mapFailed = false;
    }, () => mapFailed = true);

    private Task RefreshRegion() => Load<RegionalFeed>("/api/infoscreen/region", value =>
    {
        regional = (value.Items ?? []).Where(item => RegionalAge(item) is var age && age >= TimeSpan.Zero && age < TimeSpan.FromHours(24)).ToArray();
        regionPage %= RegionPages;
        regionLoaded = true;
        regionFailed = false;
    }, () => regionFailed = true);

    private async Task RefreshIncidents()
    {
        await Data.RefreshPostsAsync();
        if (stopped.IsCancellationRequested) return;
        incidents = Data.GetEinsaetze();
        failedPhotos.Clear();
        UpdatePhotos();
    }

    private void UpdateEntries()
    {
        var today = DateOnly.FromDateTime(now);
        upcoming = (board.Entries ?? []).Where(item => item.Kind == "event" && (item.Date > today ||
            item.Date == today && (!TimeOnly.TryParse(item.Time, out var time) || time >= TimeOnly.FromDateTime(now))))
            .OrderBy(item => item.Date).ThenBy(item => item.Time).ToArray();
        eventPage %= EventPages;
        notices = (board.Entries ?? []).Where(item => item.Kind == "notice" && item.Date <= today && item.Until >= today).ToArray();
        noticeIndex %= Math.Max(1, notices.Length);
    }

    private void UpdatePhotos()
    {
        var latest = incidents.FirstOrDefault();
        var next = latest is null ? [] : latest.Bilder.Where(image => !string.IsNullOrWhiteSpace(image.Pfad))
            .Select(image => new ScreenPhoto(Data.GetImageSrc(image.Pfad), image.Beschreibung ?? $"Einsatzfoto: {latest.Titel}"))
            .DistinctBy(image => image.Src).ToArray();
        if (next.Length == 0 && latest is not null && !Data.GetMainImageSrc(latest).EndsWith("/keinbild.jpeg", StringComparison.OrdinalIgnoreCase))
            next = [new(Data.GetMainImageSrc(latest), Data.GetMainImageAlt(latest))];
        next = next.Where(photo => !failedPhotos.Contains(photo.Src)).ToArray();
        if (photos.SequenceEqual(next)) return;
        photos = next;
        photoIndex = 0;
    }

    private void PhotoFailed(string src) { failedPhotos.Add(src); UpdatePhotos(); }
    private void SelectPhoto(int index) { photoIndex = index; nextPhoto = DateTimeOffset.UtcNow.AddSeconds(12); }
    private void NextPhoto() => SelectPhoto((photoIndex + 1) % Math.Max(1, photos.Length));
    private void PreviousPhoto() => SelectPhoto((photoIndex + photos.Length - 1) % Math.Max(1, photos.Length));
    private void NextEvents() { eventPage = (eventPage + 1) % EventPages; nextPage = DateTimeOffset.UtcNow.AddSeconds(board.RotationSeconds); }
    private void NextRegion() { regionPage = (regionPage + 1) % RegionPages; nextPage = DateTimeOffset.UtcNow.AddSeconds(board.RotationSeconds); }
    private void PreviousRegion() { regionPage = (regionPage + RegionPages - 1) % RegionPages; nextPage = DateTimeOffset.UtcNow.AddSeconds(board.RotationSeconds); }
    private void ResetRotation() { nextPhoto = DateTimeOffset.UtcNow.AddSeconds(12); nextPage = nextNotice = DateTimeOffset.UtcNow.AddSeconds(board.RotationSeconds); }
    private void TogglePause() { paused = !paused; ResetRotation(); }
    private void OpenHelp() { showHelp = true; selectedEvent = null; focusDialog = true; }
    private void OpenEvent(ScreenEntry entry) { selectedEvent = entry; showHelp = false; focusDialog = true; }
    private async Task CloseDialog()
    {
        showHelp = false;
        selectedEvent = null;
        ResetRotation();
        if (browser is not null) await browser.InvokeVoidAsync("restoreFocus");
    }
    private async Task ToggleFullscreen() { if (browser is not null) await browser.InvokeVoidAsync("toggleFullscreen"); }

    [JSInvokable]
    public async Task HandleKey(string key)
    {
        if (key == "Escape") await CloseDialog();
        else if (!showHelp && selectedEvent is null)
        {
            switch (key) { case "f": await ToggleFullscreen(); break; case " ": TogglePause(); break; case "ArrowLeft": PreviousPhoto(); break; case "ArrowRight": NextPhoto(); break; case "?": OpenHelp(); break; }
        }
        StateHasChanged();
    }

    [JSInvokable]
    public void SetOnline(bool value) { online = value; StateHasChanged(); }

    private static string ClockLabel(string value) => $"{value.Replace("Uhr", "", StringComparison.OrdinalIgnoreCase).Trim()} Uhr";
    private static string CountLabel(int value, string singular, string plural) => $"{value} {(value == 1 ? singular : plural)}";
    private static string EventMeta(ScreenEntry item) => string.Join(" · ", new[] { string.IsNullOrWhiteSpace(item.Time) ? "" : ClockLabel(item.Time), item.Location }.Where(value => !string.IsNullOrWhiteSpace(value)));

    private static TimeSpan RegionalAge(RegionalItem item)
    {
        if (!TimeOnly.TryParse(item.Time, out var time)) return TimeSpan.MaxValue;
        var wallTime = item.Date.ToDateTime(time, DateTimeKind.Unspecified);
        if (Vienna.IsInvalidTime(wallTime)) return TimeSpan.MaxValue;
        if (Vienna.IsAmbiguousTime(wallTime))
        {
            // During the autumn clock change, choose the most recent occurrence already in the past.
            return Vienna.GetAmbiguousTimeOffsets(wallTime)
                .Select(offset => DateTimeOffset.UtcNow - new DateTimeOffset(wallTime, offset))
                .Where(age => age >= TimeSpan.Zero).DefaultIfEmpty(TimeSpan.MaxValue).Min();
        }
        var utc = TimeZoneInfo.ConvertTimeToUtc(wallTime, Vienna);
        return DateTimeOffset.UtcNow - new DateTimeOffset(utc);
    }

    private static string RegionalTime(RegionalItem item)
    {
        var age = RegionalAge(item);
        if (age < TimeSpan.FromMinutes(1)) return "Gerade eben";
        if (age < TimeSpan.FromHours(1)) return $"vor {(int)age.TotalMinutes} Min.";
        return $"{(item.Date == DateOnly.FromDateTime(ViennaNow()) ? "Heute" : "Gestern")} {item.Time} Uhr";
    }

    private static (string Code, string Category, string Kind, string Icon) Alarm(string? type)
    {
        var match = Regex.Match(type ?? "", @"^\s*([A-Z]+\d+)\b", RegexOptions.IgnoreCase);
        if (!match.Success) return ("–", string.IsNullOrWhiteSpace(type) ? "Einsatz" : type.Trim(), "", "siren");
        var code = match.Groups[1].Value.ToUpperInvariant();
        var (category, icon) = code[0] switch { 'B' => ("Brand", "flame"), 'T' => ("Technischer Einsatz", "tool"), 'G' or 'S' => ("Schadstoffeinsatz", "warning"), 'W' => ("Unwettereinsatz", "storm"), _ => ("Einsatz", "siren") };
        return (code, category, code[..1], icon);
    }

    private static (string Icon, string Label) WeatherCondition(Weather value) => InfoscreenWeather.Describe(value.Code, value.IsDay);

    public async ValueTask DisposeAsync()
    {
        await stopped.CancelAsync();
        if (clockLoop is not null) await clockLoop;
        if (refreshLoop is not null) await refreshLoop;
        if (boardLoop is not null) await boardLoop;
        try
        {
            if (browser is not null) { await browser.InvokeVoidAsync("dispose"); await browser.DisposeAsync(); }
            if (module is not null) await module.DisposeAsync();
        }
        catch (JSDisconnectedException) { }
        callback?.Dispose();
        stopped.Dispose();
    }

    private sealed record ScreenPhoto(string Src, string Alt);
    private sealed record ScreenContent(int ArchiveCount = 4, int RotationSeconds = 12) { public ScreenEntry[] Entries { get; init; } = []; }
    private sealed record ScreenEntry(string Id, string Kind, string Title, DateOnly Date, DateOnly? Until, string? Time, string? Location, string? Details);
    private sealed record Weather(double Temperature, int Code, bool IsDay);
    private sealed record MapFeed(DateTimeOffset UpdatedAt, District[] Districts);
    private sealed record District(string Id, string Name, int Level, int Incidents, int Crews);
    private sealed record RegionalFeed(DateOnly Date, RegionalItem[] Items);
    private sealed record RegionalItem(string Id, string Code, string Place, string Title, string Time, string Centre, bool Priority, DateOnly Date);
}
