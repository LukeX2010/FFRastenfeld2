export function initialize(root, dotnet) {
    let disposed = false;
    let wakeLock;
    let previousFocus;
    const calendarChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("ffr-infoscreen") : null;
    const scrollLists = [...(root.querySelectorAll?.("[data-v2-scroll-panel]") ?? [])].map(panel => {
        const list = panel.querySelector("[data-v2-scroll-list]");
        const rows = list.querySelector(".v2-scroll-rows");
        const up = panel.querySelector('[data-v2-scroll-step="-1"]');
        const down = panel.querySelector('[data-v2-scroll-step="1"]');
        const update = () => {
            up.disabled = list.scrollTop <= 1;
            down.disabled = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
        };
        const step = direction => {
            const rowHeight = list.clientHeight / Number(list.dataset.v2ScrollList);
            if (!rowHeight) return;
            const row = Math.round(list.scrollTop / rowHeight) + direction;
            list.scrollTo({ top: row * rowHeight, behavior: "auto" });
        };
        const previous = () => step(-1);
        const next = () => step(1);
        const observer = new ResizeObserver(update);
        observer.observe(list);
        observer.observe(rows);
        list.addEventListener("scroll", update, { passive: true });
        up.addEventListener("click", previous);
        down.addEventListener("click", next);
        update();

        return () => {
            observer.disconnect();
            list.removeEventListener("scroll", update);
            up.removeEventListener("click", previous);
            down.removeEventListener("click", next);
        };
    });

    function setPhotoFormat(image) {
        if (!image.matches("[data-v2-hero-photo]") || !image.naturalWidth) return;
        image.parentElement.dataset.format = image.naturalWidth >= image.naturalHeight ? "landscape" : "portrait";
    }

    const onPhotoLoad = event => setPhotoFormat(event.target);
    root.addEventListener?.("load", onPhotoLoad, true);
    root.querySelectorAll?.("[data-v2-hero-photo]").forEach(setPhotoFormat);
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
        if (!["f", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Escape", "?"].includes(key)) return;
        if ((key === "ArrowUp" || key === "ArrowDown") && (dialog || event.target.closest(".v2-calendar"))) return;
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
        showIncident(heading) {
            heading.focus({ preventScroll: true });
            const card = heading.closest(".v2-latest");
            if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "start" });
        },
        revealArchiveSelection() {
            const list = root.querySelector("#v2-history-list");
            const selected = list?.querySelector('[aria-current="true"]');
            if (!selected) return;

            const visible = list.getBoundingClientRect();
            const row = selected.getBoundingClientRect();
            const offset = row.top < visible.top ? row.top - visible.top : Math.max(0, row.bottom - visible.bottom);
            if (Math.abs(offset) > 1) list.scrollTop += offset;
            if (list.contains(document.activeElement) && document.activeElement.matches(".v2-history-row")) {
                selected.focus({ preventScroll: true });
            }
        },
        async dispose() {
            disposed = true;
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", onOnline);
            window.removeEventListener("offline", onOffline);
            root.removeEventListener?.("load", onPhotoLoad, true);
            scrollLists.forEach(disposeList => disposeList());
            calendarChannel?.close();
            if (wakeLock) await wakeLock.release().catch(() => {});
        }
    };
}
