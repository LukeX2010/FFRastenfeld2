namespace FFRastenfeld.Services;

public static class InfoscreenWeather
{
    // WMO codes returned by Open-Meteo. Day/night variants share the same line icon style.
    public static (string Icon, string Label) Describe(int code, bool day) => code switch
    {
        0 => day ? ("sun", "Sonnig") : ("moon", "Klar"),
        1 => day ? ("sun-cloud", "Überwiegend sonnig") : ("moon-cloud", "Überwiegend klar"),
        2 => day ? ("sun-cloud", "Leicht bewölkt") : ("moon-cloud", "Leicht bewölkt"),
        3 => ("overcast", "Bedeckt"),
        45 => ("fog", "Nebel"), 48 => ("fog", "Reifnebel"),
        51 or 53 or 55 => ("drizzle", "Nieselregen"),
        56 or 57 => ("sleet", "Gefrierender Nieselregen"),
        61 => ("rain", "Leichter Regen"), 63 => ("rain", "Regen"), 65 => ("heavy-rain", "Starker Regen"),
        66 or 67 => ("sleet", "Gefrierender Regen"),
        71 => ("snow", "Leichter Schneefall"), 73 => ("snow", "Schneefall"), 75 => ("snow", "Starker Schneefall"),
        77 => ("snow", "Schneegriesel"),
        80 or 81 => day ? ("sun-rain", "Regenschauer") : ("moon-rain", "Regenschauer"),
        82 => ("heavy-rain", "Starke Regenschauer"),
        85 or 86 => ("snow", "Schneeschauer"),
        95 => ("storm", "Gewitter"), 97 => ("storm", "Starkes Gewitter"), 96 or 99 => ("hail", "Gewitter mit Hagel"),
        _ => ("weather-unavailable", "Wetterlage unbekannt")
    };
}
