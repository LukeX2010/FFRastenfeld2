const wastlKey = "ffr-infoscreen-wastl";

export function wastlEnabled() {
    try {
        return localStorage.getItem(wastlKey) === "1";
    } catch {
        return false;
    }
}

export function setWastl(enabled) {
    try {
        if (enabled) localStorage.setItem(wastlKey, "1");
        else localStorage.removeItem(wastlKey);
    } catch {
        // The current view still works if this browser blocks local storage.
    }
}
