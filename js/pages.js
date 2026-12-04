(() => {
  const validPages = new Set(["home", "matches", "standings", "record", "predict", "lineup"]);
  const views = [...document.querySelectorAll("[data-page-view]")];
  const links = [...document.querySelectorAll("[data-page]")];

  // 라인업 화면을 바로 열면 가장 최근에 끝난 경기를 자동으로 보여 줌
  function autoLineup() {
    if (typeof state === "undefined" || !state.matches?.length || typeof showLineup !== "function") return;
    if (document.querySelector("#lineupResult .lineup__title")) return;
    const finished = state.matches.filter((m) => m.status === "finished");
    const latest = finished[finished.length - 1] || state.matches.find((m) => m.status === "scheduled");
    if (latest) showLineup(latest);
  }
  window.MATCHDAYAutoLineup = () => { if (location.hash === "#lineup") autoLineup(); };

  function showPage(page, updateHash = true) {
    if (!validPages.has(page)) page = "home";
    views.forEach((view) => {
      const active = view.dataset.pageView === page;
      view.hidden = !active;
      view.classList.toggle("page-view--active", active);
    });
    links.forEach((link) => {
      const active = link.dataset.page === page;
      if (link.classList.contains("nav__link")) {
        link.classList.toggle("nav__link--active", active);
        if (active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
    });
    if (page === "lineup") autoLineup();
    if (updateHash && location.hash !== `#${page}`) history.pushState({ page }, "", `#${page}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
    document.title = `MATCHDAY · ${({home:"EPL 매치센터",matches:"일정·결과",standings:"리그 순위",record:"팀 전적 분석",predict:"승부예측",lineup:"선수 라인업"})[page]}`;
    const nav = document.getElementById("nav");
    const menu = document.getElementById("menuButton");
    if (nav && menu) {
      nav.classList.remove("nav--open");
      menu.setAttribute("aria-expanded", "false");
      menu.textContent = "메뉴";
    }
  }

  window.MATCHDAYNavigate = showPage;
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-page]");
    if (!link) return;
    event.preventDefault();
    showPage(link.dataset.page);
  });
  window.addEventListener("popstate", () => showPage(location.hash.slice(1) || "home", false));
  window.addEventListener("hashchange", () => showPage(location.hash.slice(1) || "home", false));
  showPage(location.hash.slice(1) || "home", false);
})();
