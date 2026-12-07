// Tabs: "Weather & ridership", "E-bike vs. classic" (monthly chart) and "Trip map"
// (trip-map/ in an iframe, loaded on first open). Each tab's data-hash gives it a URL
// (#monthly, #map) so it can be linked/bookmarked; the first tab has no hash.
(() => {
  const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
  const frame = document.getElementById("trip-map-frame");
  const panelOf = (t) => t.getAttribute("aria-controls");

  function show(tab, focus = false) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(panelOf(t)).hidden = !on;
      if (on && focus) t.focus();
    }
    if (panelOf(tab) === "tab-map") {
      // set src only once the frame has been laid out with a real size (the heat layer needs it)
      if (!frame.getAttribute("src")) requestAnimationFrame(() => requestAnimationFrame(() => { frame.src = frame.dataset.src; }));
    } else {
      // charts drawn while hidden have zero width; their resize handlers redraw them
      window.dispatchEvent(new Event("resize"));
    }
    const hash = tab.dataset.hash;
    history.replaceState(null, "", hash ? `#${hash}` : location.pathname + location.search);
  }

  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(t));
    t.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      show(tabs[(i + step + tabs.length) % tabs.length], true);
    });
  });

  const fromHash = () => show(tabs.find((t) => t.dataset.hash && `#${t.dataset.hash}` === location.hash) ?? tabs[0]);
  window.addEventListener("hashchange", fromHash);
  if (location.hash) {
    if (document.readyState === "complete") fromHash();
    else window.addEventListener("load", fromHash, { once: true });
  }
})();
