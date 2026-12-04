// ===== 경기 상세: 요약 · 라인업(원형 선수 마커) · 통계 =====
const STAT_ROWS = [
  ["possessionPct", "점유율(%)"], ["totalShots", "슈팅"], ["shotsOnTarget", "유효 슈팅"], ["accuratePasses", "패스 성공"],
  ["wonCorners", "코너킥"], ["foulsCommitted", "파울"], ["offsides", "오프사이드"], ["totalTackles", "태클"],
  ["interceptions", "인터셉트"], ["saves", "선방"], ["yellowCards", "경고"], ["redCards", "퇴장"]
];

const statOf = (entry, name, fallback = 0) => Number(entry.stats?.find((s) => s.name === name)?.value ?? fallback);
const ratingClass = (value) => (value >= 7.5 ? "md-rating--high" : value >= 6.5 ? "md-rating--mid" : "md-rating--low");

function lineOf(entry) {
  const base = positionCode(entry).split("-")[0];
  if (base === "G" || base === "GK") return "gk";
  if (["CD", "CB", "D", "SW", "LB", "RB", "LWB", "RWB"].includes(base)) return "def";
  return "other";
}

// 한 경기 자체 평점(공식 평점이 아님): 6.0에서 시작해 골·도움·슈팅·선방·실점·카드·승패로 가감 (포지션별로 다르게)
function matchRating(entry, record, goalsFor, goalsAgainst) {
  const line = lineOf(entry);
  const goals = statOf(entry, "totalGoals", record?.goals.length || 0);
  const assists = statOf(entry, "goalAssists", record?.assists || 0);
  const conceded = statOf(entry, "goalsConceded", goalsAgainst);
  let score = 6.0 + goals * 1.0 + assists * 0.7
    + statOf(entry, "shotsOnTarget") * 0.15
    + Math.max(0, statOf(entry, "totalShots") - statOf(entry, "shotsOnTarget")) * 0.03
    - statOf(entry, "yellowCards", record?.yellow || 0) * 0.3 - statOf(entry, "redCards", record?.red || 0) * 1.5
    - statOf(entry, "ownGoals") - Math.max(0, statOf(entry, "foulsCommitted") - 2) * 0.1;
  if (line === "gk") score += statOf(entry, "saves") * 0.3 - conceded * 0.4 + (conceded === 0 ? 0.8 : 0);
  else if (line === "def") score += conceded === 0 ? 0.6 : -conceded * 0.25;
  else score += conceded === 0 ? 0.2 : -conceded * 0.1;
  score += goalsFor > goalsAgainst ? 0.3 : goalsFor < goalsAgainst ? -0.2 : 0;
  return Math.min(10, Math.max(4, score));
}

function createMatchDetail({ match, summary, teams, records, predicted, isScheduled }) {
  const root = createElement("section", "md");
  const info = summary.info || {};
  const meta = [info.venue, info.attendance ? `관중 ${info.attendance.toLocaleString("ko-KR")}명` : "", info.referee ? `주심 ${info.referee}` : ""].filter(Boolean);
  if (meta.length) root.append(createElement("p", "md__meta", meta.join(" · ")));

  // 자체 평점 계산 + 최고 평점 선수
  const ratings = new Map();
  let best = null;
  if (!isScheduled) {
    teams.forEach((team) => {
      const mine = team.name === match.home.name ? [match.home.score, match.away.score] : [match.away.score, match.home.score];
      team.roster.forEach((entry) => {
        entry.teamFormation = team.formation;
        const record = records.get(String(entry.athlete.id));
        const appeared = entry.starter || wasSubbedIn(entry) || record?.inMinute;
        if (!appeared) return;
        const rating = matchRating(entry, record, mine[0], mine[1]);
        ratings.set(String(entry.athlete.id), rating);
        if (!best || rating > best.rating) best = { entry, rating };
      });
    });
  }

  const tabs = isScheduled ? [["lineup", "예상 라인업"]] : [["summary", "요약"], ["lineup", "라인업"], ["stats", "통계"]];
  const bar = createElement("div", "md__tabs");
  bar.setAttribute("role", "tablist");
  const panel = createElement("div", "md__panel");
  const ctx = { match, summary, teams, records, ratings, best, predicted, isScheduled };
  let current = isScheduled ? "lineup" : (window.MATCHDAYDetailTab || "lineup");

  const draw = () => {
    hideTooltip();
    [...bar.children].forEach((b) => {
      b.classList.toggle("md__tab--active", b.dataset.tab === current);
      b.setAttribute("aria-selected", b.dataset.tab === current);
    });
    panel.replaceChildren(current === "summary" ? renderSummary(ctx) : current === "stats" ? renderStats(ctx) : renderLineup(ctx));
  };
  tabs.forEach(([id, label]) => {
    const b = createElement("button", "md__tab", label);
    b.type = "button";
    b.dataset.tab = id;
    b.setAttribute("role", "tab");
    b.addEventListener("click", () => { current = id; window.MATCHDAYDetailTab = id; draw(); });
    bar.append(b);
  });
  root.append(bar, panel);
  draw();
  teams.forEach((t) => getSeasonStats(t.name).catch(() => {})); // 선수 정보창이 바로 뜨도록 미리 받아 두기
  return root;
}

// ----- 요약 -----
function renderSummary({ match, summary, teams, ratings, best }) {
  const wrap = createElement("div", "md__summary");
  wrap.append(createElement("h4", "md__title", "경기 기록"));
  const list = createElement("ol", "md-events");
  summary.events.forEach((e) => {
    const [first, second] = e.players;
    const isHome = e.team === match.home.name;
    let icon = "🔁", main = `▲ ${first.name}`, sub = second ? `▼ ${second.name}` : "";
    if (e.kind === "goal") { icon = "⚽"; main = first.name + (e.penalty ? " (PK)" : ""); sub = second ? `도움 ${second.name}` : ""; }
    else if (e.kind === "ownGoal") { icon = "⚽"; main = `${first.name} (자책골)`; sub = ""; }
    else if (e.kind === "yellow") { icon = "🟨"; main = first.name; sub = "경고"; }
    else if (e.kind === "red") { icon = "🟥"; main = first.name; sub = "퇴장"; }
    const side = createElement("div", `md-events__side md-events__side--${isHome ? "home" : "away"}`);
    side.append(createElement("span", "md-events__icon", icon), createElement("strong", "", main));
    if (sub) side.append(createElement("span", "md-events__sub", sub));
    const row = createElement("li", `md-events__row${e.kind === "goal" || e.kind === "ownGoal" ? " md-events__row--goal" : ""}`);
    row.append(isHome ? side : createElement("div"), createElement("span", "md-events__minute", e.minute), isHome ? createElement("div") : side);
    list.append(row);
  });
  if (!summary.events.length) list.append(createElement("li", "empty", "표시할 득점·교체·카드 기록이 없어요."));
  wrap.append(list);
  if (best) {
    const who = createElement("p", "md__best");
    who.append("★ 경기 최고 평점  ", createElement("strong", "", `${best.entry.athlete.displayName} ${best.rating.toFixed(1)}`),
      createElement("span", "md__hint", "  (골·도움·슈팅·선방·카드로 계산한 자체 수치, 공식 평점 아님)"));
    wrap.append(who);
  }
  return wrap;
}

// ----- 라인업 (원형 마커) -----
function createMarker(entry, team, ctx) {
  const id = String(entry.athlete.id);
  const record = ctx.records.get(id);
  const rating = ctx.ratings.get(id);
  const marker = createElement("button", "md-marker");
  marker.type = "button";
  const disc = createElement("span", "md-marker__disc");
  disc.append(createPortrait(entry));
  if (rating !== undefined) {
    const isBest = ctx.best?.entry.athlete.id === entry.athlete.id;
    disc.append(createElement("span", `md-badge md-badge--rating ${ratingClass(rating)}${isBest ? " md-badge--best" : ""}`, `${isBest ? "★" : ""}${rating.toFixed(1)}`));
  }
  const goals = record?.goals.length || 0;
  if (goals) disc.append(createElement("span", "md-badge md-badge--goal", goals > 1 ? `⚽${goals}` : "⚽"));
  if (record?.red) disc.append(createElement("span", "md-badge md-badge--card md-badge--red"));
  else if (record?.yellow) disc.append(createElement("span", "md-badge md-badge--card"));
  if (record?.outMinute) disc.append(createElement("span", "md-badge md-badge--out", `▼${record.outMinute}`));
  const last = entry.athlete.lastName || entry.athlete.displayName.split(" ").pop();
  marker.append(disc, createElement("span", "md-marker__name", last));
  marker.setAttribute("aria-label", `${entry.athlete.displayName}, ${positionName(entry)}${rating !== undefined ? `, 평점 ${rating.toFixed(1)}` : ""}`);
  attachMarkerTooltip(marker, entry, team.name);
  return marker;
}

function attachMarkerTooltip(element, entry, teamName) {
  const show = () => showTooltip(element, entry, teamName);
  element.addEventListener("mouseenter", show);
  element.addEventListener("focus", show);
  element.addEventListener("click", show);
  element.addEventListener("mouseleave", hideTooltip);
  element.addEventListener("blur", hideTooltip);
}

function createHalf(team, isHome, ctx) {
  const rows = buildPitchRows(team);
  const ordered = isHome ? rows : rows.slice().reverse(); // 홈은 아래쪽 골문, 원정은 위쪽 골문
  const half = createElement("div", `md-half md-half--${isHome ? "home" : "away"}`);
  applyClubKit(half, team.name);
  ordered.forEach((row) => {
    const line = createElement("div", "md-half__row");
    row.players.forEach((p) => line.append(createMarker(p, team, ctx)));
    half.append(line);
  });
  return half;
}

function createBench(team, ctx) {
  const box = createElement("section", "md-bench");
  box.append(createElement("h4", "md__title", ctx.predicted ? `${koreanName(team.name)} 그 외 선수` : `${koreanName(team.name)} 교체 명단`));
  const list = createElement("ul", "md-bench__list");
  team.roster.filter((p) => !p.starter).forEach((p) => {
    const record = ctx.records.get(String(p.athlete.id));
    const rating = ctx.ratings.get(String(p.athlete.id));
    const item = createElement("li");
    const button = createElement("button", "md-bench__item");
    button.type = "button";
    button.append(createElement("span", "md-bench__num", p.jersey || "-"), createElement("span", "md-bench__name", p.athlete.displayName));
    const extra = [];
    if (record?.inMinute) extra.push(`▲${record.inMinute}`);
    if (record?.goals.length) extra.push("⚽".repeat(record.goals.length));
    if (extra.length) button.append(createElement("span", "md-bench__extra", extra.join(" ")));
    if (rating !== undefined) button.append(createElement("span", `md-badge md-badge--inline ${ratingClass(rating)}`, rating.toFixed(1)));
    p.teamFormation = team.formation;
    attachMarkerTooltip(button, p, team.name);
    item.append(button);
    list.append(item);
  });
  if (!list.children.length) list.append(createElement("li", "empty", "교체 명단이 없어요."));
  box.append(list);
  return box;
}

function renderLineup(ctx) {
  const wrap = createElement("div", "md__lineup");
  const home = ctx.teams.find((t) => t.name === ctx.match.home.name) || ctx.teams.find((t) => t.homeAway === "home");
  const away = ctx.teams.find((t) => t.name === ctx.match.away.name) || ctx.teams.find((t) => t.homeAway === "away");
  if (!home || !away) {
    wrap.append(createElement("p", "empty", home || away ? "한 팀의 라인업만 있어요." : "이 경기의 라인업 정보가 아직 없어요."));
    const only = home || away;
    if (!only) return wrap;
    const pitch = createElement("div", "md-pitch md-pitch--single");
    pitch.append(createHalf(only, true, ctx));
    wrap.append(pitch);
    return wrap;
  }
  if (!ctx.isScheduled) wrap.append(createElement("p", "md__hint", "선수 위 숫자는 이 경기 자체 평점이에요. 선수를 올리거나 누르면 시즌 기록이 보여요."));
  const heads = createElement("div", "md__heads");
  [away, home].forEach((t) => {
    const head = createElement("p", "md__head");
    head.append(teamLabel(t.name), createElement("span", "md__formation", t.formation || ""));
    heads.append(head);
  });
  const pitch = createElement("div", "md-pitch");
  pitch.append(createHalf(away, false, ctx), createElement("div", "md-pitch__middle"), createHalf(home, true, ctx));
  const benches = createElement("div", "md__benches");
  benches.append(createBench(home, ctx), createBench(away, ctx));
  wrap.append(heads, pitch, benches);
  return wrap;
}

// ----- 통계 -----
function renderStats({ match, summary }) {
  const wrap = createElement("div", "md__stats");
  const nameOf = (side, fallback) => (summary.stats?.[fallback] ? fallback : summary.teams.find((t) => t.homeAway === side)?.name);
  const h = summary.stats?.[nameOf("home", match.home.name)];
  const a = summary.stats?.[nameOf("away", match.away.name)];
  if (!h || !a) { wrap.append(createElement("p", "empty", "이 경기의 통계가 아직 없어요.")); return wrap; }
  const head = createElement("div", "md__heads");
  [match.home, match.away].forEach((t) => head.append(teamLabel(t.name)));
  wrap.append(head);
  const list = createElement("ul", "md-stats");
  STAT_ROWS.forEach(([key, label]) => {
    if (!Number.isFinite(h[key]) && !Number.isFinite(a[key])) return;
    const hv = h[key] || 0, av = a[key] || 0, total = hv + av;
    const fmt = (v) => (key === "possessionPct" ? v.toFixed(1) : v);
    const top = createElement("div", "md-stats__top");
    top.append(createElement("strong", "", fmt(hv)), createElement("span", "", label), createElement("strong", "", fmt(av)));
    const bar = createElement("div", "md-stats__bar");
    bar.setAttribute("aria-hidden", "true");
    const left = createElement("span", `md-stats__fill md-stats__fill--home${hv > av ? " md-stats__fill--lead" : ""}`);
    const right = createElement("span", `md-stats__fill md-stats__fill--away${av > hv ? " md-stats__fill--lead" : ""}`);
    left.style.width = total ? `${(hv / total) * 100}%` : "50%";
    right.style.width = total ? `${(av / total) * 100}%` : "50%";
    bar.append(left, right);
    const row = createElement("li", "md-stats__row");
    row.append(top, bar);
    list.append(row);
  });
  wrap.append(list);
  return wrap;
}
