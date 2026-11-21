// Use the original WASTL map geometry, without the surrounding mobile app.
window.WastlMobile = { colors: ["#344653", "#66ff00", "#ffcc00", "#ff0000"] };
if (new URLSearchParams(location.search).get("theme") === "v2") document.documentElement.classList.add("map-v2");
