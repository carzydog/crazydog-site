// ===== 팀 베스트 일레븐 =====
// 이번 시즌 끝난 경기의 선발 기록으로 만든다.
// 기준: 가장 많이 쓴 포메이션 + 포지션별로 선발 출전이 많은 선수 (같으면 골+도움이 많은 선수)
const bestCache = new Map();

function buildBestEleven(teamName, summaries) {
  const games = summaries.map((s) => s.teams.find((t) => t.name === teamName)).filter((t) => t && t.roster.length);
  if (!games.length) return null;

  const formations = new Map();
  const players = new Map();
  games.forEach((game) => {
    if (game.formation) formations.set(game.formation, (formations.get(game.formation) || 0) + 1);
    game.roster.forEach((entry) => {
      const id = String(entry.athlete.id);
      const stat = (name) => Number(entry.stats?.find((s) => s.name === name)?.value ?? 0);
      const found = players.get(id) || { entry, starts: 0, apps: 0, points: 0, positions: new Map() };
      const appeared = entry.starter || wasSubbedIn(entry);
      if (appeared) found.apps += 1;
      if (entry.starter) {
        found.starts += 1;
        const code = (entry.position?.abbreviation || "").toUpperCase();
        found.positions.set(code, (found.positions.get(code) || 0) + 1);
      }
      found.points += stat("totalGoals") + stat("goalAssists");
      found.entry = entry; // 가장 마지막으로 읽은 정보
      players.set(id, found);
    });
  });

  const formation = [...formations.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  const counts = formation.split("-").map(Number);
  const valid = counts.length >= 3 && counts.every((n) => n > 0) && counts.reduce((a, b) => a + b, 0) === 10;
  const need = valid
    ? { "골키퍼": 1, "수비": counts[0], "미드필더": counts.slice(1, -1).reduce((a, b) => a + b, 0), "공격": counts[counts.length - 1] }
    : { "골키퍼": 1, "수비": 4, "미드필더": 3, "공격": 3 };

  const regulars = [...players.values()].filter((p) => p.starts > 0).map((p) => {
    const code = [...p.positions.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const entry = { ...p.entry, starter: true, position: { abbreviation: code } };
    return { ...p, entry, group: positionGroup(code) };
  }).sort((a, b) => b.starts - a.starts || b.points - a.points);

  const picked = [];
  Object.entries(need).forEach(([group, count]) => picked.push(...regulars.filter((p) => p.group === group).slice(0, count)));
  regulars.filter((p) => !picked.includes(p)).slice(0, 11 - picked.length).forEach((p) => picked.push(p));
  if (picked.length < 11) return null;

  const others = [...players.values()].filter((p) => !picked.some((x) => x.entry.athlete.id === p.entry.athlete.id) && p.apps > 0)
    .sort((a, b) => b.apps - a.apps).slice(0, 7);
  return {
    name: teamName, formation: valid ? formation : "", games: games.length,
    roster: [...picked.map((p) => p.entry), ...others.map((p) => ({ ...p.entry, starter: false, subbedIn: false }))]
  };
}

async function showBestEleven(teamName) {
  const area = $("#lineupResult");
  const request = ++state.lineupRequest;
  const title = createElement("h3", "lineup__title");
  title.append(teamLabel(teamName), document.createTextNode(" 베스트 일레븐"));
  const show = (...nodes) => area.replaceChildren(title, ...nodes);
  hideTooltip();
  if (state.isBackup) return show(createElement("p", "empty", "백업 데이터에는 선수 기록이 없어요. 실시간 연결 후 다시 확인해 주세요."));
  show(createElement("p", "empty", "시즌 선발 기록을 모으는 중…"));

  try {
    let team = bestCache.get(teamName);
    const games = finishedGames(teamName);
    if (!team) {
      const results = await settleInGroups(games, fetchSummary);
      const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
      team = buildBestEleven(teamName, ok);
      if (team) {
        team.loaded = ok.length;
        if (ok.length === games.length) bestCache.set(teamName, team);
      }
    }
    if (request !== state.lineupRequest) return;
    if (!team) return show(createElement("p", "empty", "아직 베스트 일레븐을 만들 선발 기록이 부족해요."));

    const grid = createElement("div", "lineup lineup--single");
    grid.append(createLineupTeam(team, new Map(), false, "베스트"));
    const range = team.loaded < games.length ? `${games.length}경기 중 ${team.loaded}경기만 반영` : `${team.loaded}경기 반영`;
    show(
      createElement("p", "notice", `이번 시즌 리그 ${range}. 가장 많이 쓴 포메이션에서, 포지션별로 선발 출전이 가장 많은 선수(같으면 골+도움)를 뽑았어요. 부상·징계는 반영되지 않습니다.`),
      createElement("p", "section__note", "선수 이름에 마우스를 올리거나 누르면 시즌 기록이 보여요."),
      grid
    );
  } catch (error) {
    console.error(error);
    if (request !== state.lineupRequest) return;
    const retry = createElement("button", "button", "다시 시도");
    retry.type = "button";
    retry.addEventListener("click", () => showBestEleven(teamName));
    show(createElement("p", "empty", "선수 기록을 불러오지 못했어요."), retry);
  }
}
