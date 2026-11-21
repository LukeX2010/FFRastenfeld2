export function initialize(root, dotnet) {
    let disposed = false;
    let wakeLock;
    let previousFocus;
    const calendarChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("ffr-infoscreen") : null;
    const invoke = (name, ...args) => {
        if (!disposed) return dotnet.invokeMethodAsync(name, ...args).catch(() => {});
    };

    async function keepAwake() {
        if (disposed || document.visibilityState !== "visible" || !navigator.wakeLock || wakeLock) return;
        try {
            const lock = await navigator.wakeLock.request("screen");
            if (disposed) { await lock.release(); return; }
            wakeLock = lock;
            lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = undefined; });
        } catch { /* A browser may require an active power source or foreground tab. */ }
    }

    function onKey(event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest("input, textarea, select, [contenteditable=true]")) return;
        const dialog = root.querySelector('[role="dialog"]');
        if (dialog && event.key === "Tab") {
            const controls = [...dialog.querySelectorAll('button:not(:disabled), a[href], [tabindex="0"]')];
            const first = controls[0], last = controls.at(-1);
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
            return;
        }
        if (event.key === " " && event.target.closest("button, a")) return;
        const key = event.key.length === 1 && event.key !== " " ? event.key.toLowerCase() : event.key;
        if (!["f", " ", "ArrowLeft", "ArrowRight", "Escape", "?"].includes(key)) return;
        event.preventDefault();
        void invoke("HandleKey", key);
    }

    async function onVisible() {
        if (document.visibilityState === "visible") { await keepAwake(); await invoke("RefreshNow"); }
    }
    function onOnline() { void invoke("SetOnline", true); void invoke("RefreshNow"); }
    function onOffline() { void invoke("SetOnline", false); }
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    if (calendarChannel) calendarChannel.onmessage = event => {
        if (event.data?.type === "calendar-saved") void invoke("RefreshCalendar");
    };
    void invoke("SetOnline", navigator.onLine);
    void keepAwake();

    return {
        async toggleFullscreen() {
            try {
                if (document.fullscreenElement) await document.exitFullscreen();
                else if (root.requestFullscreen) await root.requestFullscreen();
            } catch { /* The browser's native fullscreen command remains available. */ }
        },
        focusDialog(dialog) { previousFocus = document.activeElement; dialog.focus(); },
        restoreFocus() { if (previousFocus?.isConnected) previousFocus.focus(); previousFocus = undefined; },
        async dispose() {
            disposed = true;
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", onOnline);
            window.removeEventListener("offline", onOffline);
            calendarChannel?.close();
            if (wakeLock) await wakeLock.release().catch(() => {});
        }
    };
}
