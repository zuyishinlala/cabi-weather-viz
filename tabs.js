// Tabs: "Weather & ridership" (charts) and "Trip map" (trip-map/ in an iframe, loaded on first open).
// The URL hash #map opens the map tab directly, so it can be linked/bookmarked.
(() => {
  const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
  const frame = document.getElementById("trip-map-frame");

  function show(panelId, focus = false) {
    for (const t of tabs) {
      const on = t.getAttribute("aria-controls") === panelId;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      if (on && focus) t.focus();
    }
    if (panelId === "tab-map") {
      // set src only once the frame has been laid out with a real size (the heat layer needs it)
      if (!frame.getAttribute("src")) requestAnimationFrame(() => requestAnimationFrame(() => { frame.src = frame.dataset.src; }));
      history.replaceState(null, "", "#map");
    } else {
      // charts drawn while hidden have zero width; their resize handlers redraw them
      window.dispatchEvent(new Event("resize"));
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(t.getAttribute("aria-controls")));
    t.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      show(tabs[(i + step + tabs.length) % tabs.length].getAttribute("aria-controls"), true);
    });
  });

  const fromHash = () => show(location.hash === "#map" ? "tab-map" : "tab-weather");
  window.addEventListener("hashchange", fromHash);
  if (location.hash === "#map") {
    if (document.readyState === "complete") fromHash();
    else window.addEventListener("load", fromHash, { once: true });
  }
})();
