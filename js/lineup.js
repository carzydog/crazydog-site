// ===== 라인업 · 경기 기록 · 선수 기록 =====
const summaryCache = new Map(); // 끝난 경기 기록은 한 번만 요청
const seasonCache = new Map();  // 팀별 시즌 선수 기록
const GROUPS = ["공격", "미드필더", "수비", "골키퍼", "기타"];

function fetchSummary(match) {
  if (summaryCache.has(match.id)) return summaryCache.get(match.id);
  const request = fetchJson(`${API}/summary?event=${encodeURIComponent(match.id)}`).then(parseSummary);
  if (match.status === "finished") {
    summaryCache.set(match.id, request);
    request.catch(() => summaryCache.delete(match.id));
  }
  return request;
}

// ESPN 응답에서 명단과 득점·교체·카드 기록만 골라내기
function parseSummary(data) {
  const rosters = (data.rosters || []).filter((r) => r.roster && r.roster.length);
  const teams = rosters.map((r) => ({
    id: String(r.team.id), name: cleanName(r.team.displayName), homeAway: r.homeAway,
    formation: r.formation || "", roster: r.roster.filter((p) => p.athlete)
  }));
  const starters = new Set(teams.flatMap((t) => t.roster.filter((p) => p.starter).map((p) => String(p.athlete.id))));

  const events = [];
  (data.keyEvents || []).forEach((e) => {
    if (e.shootout) return;
    const type = `${e.type?.type || ""} ${e.type?.text || ""}`.toLowerCase();
    const players = (e.participants || []).filter((p) => p.athlete)
      .map((p) => ({ id: String(p.athlete.id), name: p.athlete.displayName }));
    const team = teams.find((t) => t.id === String(e.team?.id))?.name || cleanName(e.team?.displayName || "");
    const minute = e.clock?.displayValue || (e.clock?.value ? `${Math.ceil(e.clock.value / 60)}'` : "");

    let kind = null;
    const looksLikeGoal = /goal|penalty.*scored/.test(type) && !/kick|disallow|no goal|miss|saved/.test(type);
    if (type.includes("substitution")) kind = "sub";
    else if (e.scoringPlay ?? looksLikeGoal) kind = /own.?goal/.test(type) ? "ownGoal" : "goal";
    else if (/red.?card/.test(type)) kind = "red";
    else if (/yellow.?card/.test(type)) kind = "yellow";
    if (!kind || !players.length) return;

    // 교체: 보통 [들어온 선수, 나간 선수] 순서. 선발 선수가 앞에 있으면 뒤집기
    if (kind === "sub" && players[1] && starters.has(players[0].id) && !starters.has(players[1].id)) players.reverse();
    events.push({ kind, minute, team, players, penalty: type.includes("penalty") });
  });
  // 시간 순서로 정렬 ("45'+2'" → 45.02)
  const order = (e) => {
    const [base = 0, added = 0] = (e.minute.match(/\d+/g) || []).map(Number);
    return base + added / 100;
  };
  events.sort((a, b) => order(a) - order(b));
  // 팀 통계(점유율, 슈팅 등)와 경기 정보
  const stats = {};
  (data.boxscore?.teams || []).forEach((t) => {
    stats[cleanName(t.team?.displayName || "")] = Object.fromEntries((t.statistics || []).map((x) => [x.name, Number(x.value ?? x.displayValue)]));
  });
  const info = {
    venue: data.gameInfo?.venue?.fullName || "", attendance: data.gameInfo?.attendance || 0,
    referee: data.gameInfo?.officials?.[0]?.displayName || ""
  };
  return { teams, events, stats, info };
}

// 선수별 한 경기 기록 정리
function playerRecords(events) {
  const records = new Map();
  const get = (id) => {
    if (!records.has(id)) records.set(id, { goals: [], assists: 0, yellow: 0, red: 0, inMinute: null, outMinute: null });
    return records.get(id);
  };
  events.forEach((e) => {
    const [first, second] = e.players;
    if (e.kind === "goal") {
      get(first.id).goals.push(e.minute);
      if (second) get(second.id).assists += 1;
    } else if (e.kind === "sub") {
      get(first.id).inMinute = e.minute;
      if (second) get(second.id).outMinute = e.minute;
    } else if (e.kind === "yellow" || e.kind === "red") {
      get(first.id)[e.kind] += 1;
    }
  });
  return records;
}

// 여러 요청을 한꺼번에 너무 많이 보내지 않기 (5개씩)
async function settleInGroups(items, task) {
  const results = [];
  for (let i = 0; i < items.length; i += 5) {
    results.push(...(await Promise.allSettled(items.slice(i, i + 5).map(task))));
  }
  return results;
}

const finishedGames = (teamName) =>
  state.matches.filter((m) => m.status === "finished" && (m.home.name === teamName || m.away.name === teamName));

const wasSubbedIn = (entry) => entry.subbedIn === true || entry.subbedIn?.didSub === true;

// 이번 시즌 끝난 경기를 모두 더해 선수 기록 만들기
function getSeasonStats(teamName) {
  if (seasonCache.has(teamName)) return seasonCache.get(teamName);
  const games = finishedGames(teamName);
  const request = settleInGroups(games, fetchSummary).then((results) => {
    const players = new Map();
    let loaded = 0;
    results.forEach((result) => {
      if (result.status !== "fulfilled") return;
      const team = result.value.teams.find((t) => t.name === teamName);
      if (!team) return;
      loaded += 1;
      const records = playerRecords(result.value.events);
      team.roster.forEach((entry) => {
        const id = String(entry.athlete.id);
        const record = records.get(id);
        if (!entry.starter && !wasSubbedIn(entry) && !record?.inMinute) return; // 출전 안 함
        const total = players.get(id) || { apps: 0, starts: 0, goals: 0, assists: 0, yellow: 0, red: 0 };
        // 명단에 통계가 있으면 우선 사용하고, 없으면 경기 기록에서 계산
        const stat = (name, fallback) => Number(entry.stats?.find((s) => s.name === name)?.value ?? fallback);
        total.apps += 1;
        total.starts += entry.starter ? 1 : 0;
        total.goals += stat("totalGoals", record?.goals.length || 0);
        total.assists += stat("goalAssists", record?.assists || 0);
        total.yellow += stat("yellowCards", record?.yellow || 0);
        total.red += stat("redCards", record?.red || 0);
        players.set(id, total);
      });
    });
    if (loaded < games.length) seasonCache.delete(teamName); // 빠진 경기가 있으면 다음에 다시 시도
    if (games.length && !loaded) throw new Error("선수 기록 요청 실패");
    return { players, loaded, total: games.length };
  });
  seasonCache.set(teamName, request);
  request.catch(() => seasonCache.delete(teamName));
  return request;
}

// 자체 평점: 기본 6.0 + 공격포인트 + 선발 비율 - 카드 (공식 평점이 아님)
function calculateRating(s) {
  const score = 6 + ((s.goals * 1.2 + s.assists * 0.8) / s.apps) * 1.5
    + (s.starts / s.apps) * 0.5 - (s.yellow * 0.3 + s.red * 1.5) / s.apps;
  return Math.min(10, Math.max(4, score)).toFixed(1);
}

// ===== 선수 사진: images/players 폴더에 넣은 파일을 사용 =====
const missingPhotos = new Set(); // 없는 사진은 다시 찾지 않기

// "Martin Ødegaard" → "martin-odegaard"
function photoFileName(name) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/ø/g, "o").replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/đ/g, "d").replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// 사진이 없을 때 보여줄 등번호 그림
function createAvatar(entry) {
  const avatar = createElement("span", "avatar avatar--number", entry.jersey || "?");
  avatar.setAttribute("role", "img");
  avatar.setAttribute("aria-label", `${entry.athlete.displayName} 등번호`);
  return avatar;
}

function createPortrait(entry) {
  const file = photoFileName(entry.athlete.displayName);
  if (missingPhotos.has(file)) return createAvatar(entry);
  const image = createElement("img", "avatar");
  image.src = `images/players/${file}.jpg`;
  image.alt = `${entry.athlete.displayName} 초상화`;
  image.width = 64;
  image.height = 64;
  image.loading = "lazy";
  image.decoding = "async";
  image.addEventListener("error", () => {
    missingPhotos.add(file);
    image.replaceWith(createAvatar(entry));
  });
  return image;
}

// ===== 선수 이름 위에 마우스를 올리면 뜨는 정보창 =====
let tooltipAnchor = null;

function placeTooltip() {
  const tooltip = $("#tooltip");
  if (!tooltipAnchor) return;
  const anchor = tooltipAnchor.getBoundingClientRect();
  const box = tooltip.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - box.width / 2), width - box.width - 8);
  let top = anchor.top - box.height - 10;
  if (top < 80) top = anchor.bottom + 10;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function hideTooltip() {
  tooltipAnchor?.removeAttribute("aria-describedby");
  tooltipAnchor = null;
  $("#tooltip").classList.remove("tooltip--show");
}

async function showTooltip(anchor, entry, teamName) {
  if (tooltipAnchor === anchor) return;
  hideTooltip();
  tooltipAnchor = anchor;
  anchor.setAttribute("aria-describedby", "tooltip");
  const tooltip = $("#tooltip");
  const name = createElement("div", "tooltip__head");
  const who = createElement("div", "tooltip__who");
  who.append(createElement("strong", "tooltip__name", entry.athlete.displayName), createElement("span", "tooltip__position", positionName(entry)));
  name.append(createPortrait(entry), who);
  tooltip.replaceChildren(name, createElement("p", "tooltip__note", "시즌 기록 불러오는 중…"));
  tooltip.classList.add("tooltip--show");
  placeTooltip();

  try {
    const season = await getSeasonStats(teamName);
    if (tooltipAnchor !== anchor) return;
    const s = season.players.get(String(entry.athlete.id));
    const list = createElement("dl", "tooltip__list");
    [
      ["자체 평점", s ? calculateRating(s) : "-"],
      ["골", s?.goals || 0],
      ["어시스트", s?.assists || 0],
      ["출전(선발)", s ? `${s.apps}(${s.starts})` : "0(0)"]
    ].forEach(([label, value]) => {
      const item = createElement("div", "tooltip__item");
      item.append(createElement("dt", "", label), createElement("dd", "", value));
      list.append(item);
    });
    const range = season.loaded < season.total ? `${season.total}경기 중 ${season.loaded}경기만 반영` : `${season.loaded}경기 반영`;
    tooltip.replaceChildren(name, list, createElement("p", "tooltip__note", `이번 시즌 리그 · ${range}`));
  } catch (error) {
    console.error(error);
    if (tooltipAnchor !== anchor) return;
    tooltip.replaceChildren(name, createElement("p", "tooltip__note", "선수 기록을 불러오지 못했어요. 다시 올려 보세요."));
  }
  placeTooltip();
}

function createPlayer(entry, teamName, record, className) {
  const button = createElement("button", `player ${className}`);
  button.type = "button";
  if (className === "pitch__player") {
    button.append(createElement("span", "player__number", entry.jersey || "—"));
    button.append(createElement("span", "player__pitch-name", entry.athlete.displayName));
  } else {
    button.append(createElement("span", "", `${entry.jersey || ""} ${entry.athlete.displayName}`.trim()));
  }
  const marks = [];
  if (record?.goals.length) marks.push("⚽".repeat(record.goals.length));
  if (record?.yellow) marks.push("🟨");
  if (record?.red) marks.push("🟥");
  if (record?.inMinute) marks.push(`▲${record.inMinute}`);
  else if (wasSubbedIn(entry)) marks.push("▲투입");
  if (record?.outMinute) marks.push(`▼${record.outMinute}`);
  if (marks.length) button.append(createElement("small", "player__mark", marks.join(" ")));
  ["mouseenter", "focus", "click"].forEach((type) => button.addEventListener(type, () => showTooltip(button, entry, teamName)));
  ["mouseleave", "blur"].forEach((type) => button.addEventListener(type, hideTooltip));
  return button;
}

// ===== 포지션 =====
// 약자 → [한글 이름, 줄(0=맨 위 공격 … 4=골키퍼)]
const POSITION_INFO = {
  G: ["골키퍼", 4], GK: ["골키퍼", 4],
  CD: ["센터백", 3], CB: ["센터백", 3], D: ["수비수", 3], SW: ["스위퍼", 3],
  LB: ["왼쪽 풀백", 3], RB: ["오른쪽 풀백", 3], LWB: ["왼쪽 윙백", 3], RWB: ["오른쪽 윙백", 3],
  DM: ["수비형 미드필더", 2], CDM: ["수비형 미드필더", 2], CM: ["중앙 미드필더", 2], M: ["미드필더", 2],
  AM: ["공격형 미드필더", 1], CAM: ["공격형 미드필더", 1], LM: ["왼쪽 미드필더", 1], RM: ["오른쪽 미드필더", 1],
  LW: ["왼쪽 윙어", "wing"], RW: ["오른쪽 윙어", "wing"],
  F: ["공격수", 0], CF: ["센터 포워드", 0], ST: ["스트라이커", 0], SS: ["세컨드 스트라이커", 0],
  LF: ["왼쪽 공격수", 0], RF: ["오른쪽 공격수", 0], S: ["공격수", 0]
};
const LINE_NAMES = ["공격", "2선 (공격형·측면)", "중원", "수비", "골키퍼", "기타"];

// 구단 전통 홈 컬러를 라인업 전용 테마로 사용
const CLUB_KITS = {
  "Arsenal": ["#EF0107", "#FFFFFF", "#8F0010"],
  "Aston Villa": ["#670E36", "#95BFE5", "#3C1028"],
  "Bournemouth": ["#DA291C", "#111111", "#78130F"],
  "Brentford": ["#E30613", "#FFFFFF", "#8F0710"],
  "Brighton & Hove Albion": ["#0057B8", "#FFFFFF", "#00356F"],
  "Chelsea": ["#034694", "#FFFFFF", "#022B5C"],
  "Coventry City": ["#75BFE9", "#FFFFFF", "#174A78"],
  "Crystal Palace": ["#1B458F", "#C41230", "#102B5C"],
  "Everton": ["#003399", "#FFFFFF", "#001F66"],
  "Fulham": ["#FFFFFF", "#111111", "#D8DEE8"],
  "Hull City": ["#F5A623", "#111111", "#9B5C08"],
  "Ipswich Town": ["#0054A6", "#FFFFFF", "#00366D"],
  "Leeds United": ["#FFFFFF", "#FFCD00", "#DCE5F0"],
  "Liverpool": ["#C8102E", "#FFFFFF", "#79091D"],
  "Manchester City": ["#6CABDD", "#FFFFFF", "#28618D"],
  "Manchester United": ["#DA291C", "#FBE122", "#8B111A"],
  "Newcastle United": ["#111111", "#FFFFFF", "#000000"],
  "Nottingham Forest": ["#DD0000", "#FFFFFF", "#8E0000"],
  "Sunderland": ["#EB172B", "#FFFFFF", "#9C0D1D"],
  "Tottenham Hotspur": ["#132257", "#FFFFFF", "#091331"]
};

function applyClubKit(element, teamName) {
  const [primary, secondary, deep] = CLUB_KITS[teamName] || ["#315A85", "#FFFFFF", "#17324F"];
  element.style.setProperty("--kit-primary", primary);
  element.style.setProperty("--kit-secondary", secondary);
  element.style.setProperty("--kit-deep", deep);
  element.dataset.club = teamName;
}

// "Center Left Midfielder" 같은 영어 이름을 약자로 바꾸기
function codeFromName(text) {
  const t = text.toLowerCase();
  const side = /left/.test(t) ? "L" : /right/.test(t) ? "R" : "";
  const sided = (base) => (side ? `${base}-${side}` : base);
  if (/goalkeeper/.test(t)) return "G";
  if (/wing.?back/.test(t)) return side ? `${side}WB` : "LWB";
  if (/(center|centre).*(back|defender)|central defender/.test(t)) return sided("CD");
  if (/back/.test(t)) return side === "L" ? "LB" : side === "R" ? "RB" : "CD";
  if (/defender/.test(t)) return side === "L" ? "LB" : side === "R" ? "RB" : "CD";
  if (/defensive mid/.test(t)) return sided("DM");
  if (/attacking mid/.test(t)) return sided("AM");
  if (/(center|centre|central).*mid/.test(t)) return sided("CM");
  if (/midfield/.test(t)) return side ? `${side}M` : "CM";
  if (/winger|wing/.test(t)) return side ? `${side}W` : "LW";
  if (/forward|striker/.test(t)) return /center|centre/.test(t) ? sided("CF") : side ? `${side}F` : "F";
  return "";
}

function positionCode(entry) {
  const abbreviation = (entry.position?.abbreviation || "").toUpperCase();
  if (POSITION_INFO[abbreviation.split("-")[0]]) return abbreviation;
  return codeFromName(entry.position?.displayName || entry.position?.name || "") || abbreviation;
}

// 한글 포지션 이름 (왼쪽/오른쪽 표시가 붙은 약자 CM-L, CD-R 등도 처리)
function positionName(entry) {
  const code = positionCode(entry);
  if (!code || code === "SUB") return "교체 선수";
  const info = POSITION_INFO[code.split("-")[0]];
  if (!info) return code;
  if (/^[35]-/.test(entry.teamFormation || "") && (code === "LM" || code === "RM")) return code === "LM" ? "왼쪽 윙백" : "오른쪽 윙백";
  const side = code.endsWith("-L") ? "왼쪽 " : code.endsWith("-R") ? "오른쪽 " : "";
  return /^(왼쪽|오른쪽)/.test(info[0]) ? info[0] : side + info[0];
}

// 가로 정렬용: 왼쪽 → 가운데 → 오른쪽
function sideOrder(entry) {
  const code = positionCode(entry);
  if (/^(LB|LWB|LM|LW|LF)/.test(code)) return 0;
  if (code.endsWith("-L")) return 1;
  if (/^(RB|RWB|RM|RW|RF)/.test(code)) return 4;
  if (code.endsWith("-R")) return 3;
  return 2;
}

// 선발 11명을 줄별로 나누기 (윙어는 공격형 미드필더가 없으면 공격 줄에 합침)
function buildLines(starters) {
  const hasAttackingMid = starters.some((p) => POSITION_INFO[positionCode(p).split("-")[0]]?.[1] === 1);
  const lines = LINE_NAMES.map(() => []);
  starters.forEach((p) => {
    let line = POSITION_INFO[positionCode(p).split("-")[0]]?.[1];
    if (line === "wing") line = hasAttackingMid ? 1 : 0;
    lines[line === undefined ? 5 : line].push(p);
  });
  lines.forEach((list) => list.sort((a, b) => sideOrder(a) - sideOrder(b)));
  return lines;
}

// 포메이션 숫자(예: 3-4-2-1)대로 줄을 나눈다.
// ESPN의 포지션 표시는 느슨해서(윙백이 LM/RM 등) 포지션만으로는 줄이 어긋나기 때문에,
// 선수를 "수비 → 공격" 깊이 순서로 세운 뒤 포메이션 인원수대로 잘라서 줄을 만든다.
function positionDepth(entry, wideAhead) {
  const code = positionCode(entry);
  const base = code.split("-")[0];
  if (["LWB", "RWB"].includes(base)) return 1;
  if (["LM", "RM", "LW", "RW"].includes(base)) return base.endsWith("W") ? 5 : wideAhead ? 3.5 : 3;
  if (base === "F") return 5.5; // 최전방 한 명
  const depths = { CD: 1, CB: 1, D: 1, SW: 1, LB: 1, RB: 1, DM: 2.5, CDM: 2.5, CM: 3, M: 3, AM: 4, CAM: 4, CF: 5, ST: 5.5, SS: 4.8, LF: 5, RF: 5, S: 5.5 };
  return depths[base];
}

function buildFormationRows(team, starters) {
  const counts = (team.formation || "").split("-").map(Number);
  if (counts.length < 2 || counts.some((n) => !n) || counts.reduce((a, b) => a + b, 0) !== 10) return null;
  const isKeeper = (p) => ["G", "GK"].includes(positionCode(p));
  const keepers = starters.filter(isKeeper);
  const field = starters.filter((p) => !isKeeper(p));
  if (keepers.length !== 1 || field.length !== 10) return null;

  const wideAhead = counts.length - 2 >= 2; // 중원이 두 줄 이상이면 LM/RM은 중앙 미드필더보다 앞
  if (field.some((p) => positionDepth(p, wideAhead) === undefined)) return null;
  const sorted = field.slice().sort((a, b) => positionDepth(a, wideAhead) - positionDepth(b, wideAhead));

  const middleNames = { 1: ["중원"], 2: ["중원", "공격형 중원"], 3: ["수비형 중원", "중원", "공격형 중원"] };
  const names = ["수비", ...(middleNames[counts.length - 2] || counts.slice(1, -1).map(() => "중원")), "공격"];
  let start = 0;
  const lines = counts.map((count, index) => {
    const players = sorted.slice(start, start + count).sort((a, b) => sideOrder(a) - sideOrder(b));
    start += count;
    return { name: names[index], players };
  });
  lines.reverse(); // 화면 위쪽이 공격
  lines.push({ name: "골키퍼", players: keepers });
  return lines;
}

function buildPitchRows(team) {
  const starters = team.roster.filter((p) => p.starter);
  starters.forEach((p) => { p.teamFormation = team.formation || ""; });
  const byFormation = buildFormationRows(team, starters);
  if (byFormation) return byFormation;
  return buildLines(starters).map((players, index) => ({ name: LINE_NAMES[index], players })).filter((line) => line.players.length);
}

// ===== 화면 그리기 =====
function positionGroup(abbreviation = "") {
  const code = abbreviation.toUpperCase().split("-")[0];
  if (code === "G" || code === "GK") return "골키퍼";
  if (["D", "CD", "CB", "LB", "RB", "LWB", "RWB", "SW"].includes(code)) return "수비";
  if (["M", "CM", "DM", "AM", "LM", "RM", "CDM", "CAM"].includes(code)) return "미드필더";
  if (["F", "ST", "CF", "LF", "RF", "LW", "RW", "S"].includes(code)) return "공격";
  return "기타";
}

function createLineupTeam(team, records, isPredicted, label) {
  const box = createElement("article", "lineup__team");
  applyClubKit(box, team.name);
  const heading = createElement("h4", "lineup__name");
  heading.append(teamLabel(team.name));
  heading.append(createElement("span", `lineup__status ${isPredicted ? "lineup__status--predicted" : "lineup__status--official"}`, label || (isPredicted ? "예상" : "공식")));
  if (team.formation) heading.append(createElement("span", "lineup__formation", team.formation));

  const pitch = createElement("div", "pitch");
  buildPitchRows(team).forEach(({ name: group, players }) => {
    const row = createElement("div", "pitch__row");
    const list = createElement("ul", "pitch__players");
    players.forEach((p) => {
      const item = createElement("li");
      item.append(createPlayer(p, team.name, records.get(String(p.athlete.id)), "pitch__player"));
      list.append(item);
    });
    row.append(createElement("p", "pitch__position", group), list);
    pitch.append(row);
  });

  const bench = createElement("ul", "lineup__bench");
  team.roster.filter((p) => !p.starter).forEach((p) => {
    const item = createElement("li");
    item.append(createPlayer(p, team.name, records.get(String(p.athlete.id)), "lineup__sub"));
    bench.append(item);
  });
  box.append(heading, pitch, createElement("h5", "lineup__bench-title", label ? "후보 (출전이 많은 순)" : isPredicted ? "그 외 선수" : "교체 명단"), bench);
  return box;
}

function createTimeline(events) {
  const box = createElement("section", "timeline");
  box.append(createElement("h4", "timeline__title", "득점 · 교체 · 카드"));
  const list = createElement("ol", "timeline__list");
  events.forEach((e) => {
    const [first, second] = e.players;
    let icon = "🔁";
    let text = `투입 ${first.name}${second ? ` / 아웃 ${second.name}` : ""}`;
    if (e.kind === "goal") {
      icon = "⚽";
      text = `골! ${first.name}${e.penalty ? " (페널티킥)" : ""}${second ? ` · 도움 ${second.name}` : ""}`;
    } else if (e.kind === "ownGoal") { icon = "⚽"; text = `자책골 ${first.name}`; }
    else if (e.kind === "yellow") { icon = "🟨"; text = `경고 ${first.name}`; }
    else if (e.kind === "red") { icon = "🟥"; text = `퇴장 ${first.name}`; }
    const isGoal = e.kind === "goal" || e.kind === "ownGoal";
    const item = createElement("li", "timeline__item" + (isGoal ? " timeline__item--goal" : ""));
    item.append(createElement("span", "timeline__minute", e.minute), createElement("span", "", icon));
    if (e.team) item.append(createCrest(e.team));
    item.append(createElement("span", "timeline__text", text));
    list.append(item);
  });
  if (!events.length) list.append(createElement("li", "empty", "아직 표시할 경기 기록이 없어요."));
  box.append(list);
  return box;
}

// 예상 라인업: 최근 5경기에서 자주(최근일수록 가중치) 선발로 나온 선수
function predictLineup(teamName, summaries) {
  const games = summaries.map((s) => s.teams.find((t) => t.name === teamName))
    .filter((t) => t && t.roster.filter((p) => p.starter).length >= 11); // 최신 경기가 앞
  if (!games.length) return null;

  const latest = games[0];
  const candidates = new Map();
  games.forEach((game, index) => {
    game.roster.filter((p) => p.starter).forEach((p) => {
      const id = String(p.athlete.id);
      const found = candidates.get(id) || { entry: p, score: 0 };
      found.score += games.length - index;
      candidates.set(id, found);
    });
  });
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score);
  const groupOf = (p) => positionGroup(p.position?.abbreviation);

  const picked = [];
  GROUPS.forEach((group) => {
    // 가장 최근 경기의 포지션별 인원수를 그대로 사용
    const count = latest.roster.filter((p) => p.starter && groupOf(p) === group).length;
    picked.push(...ranked.filter((c) => groupOf(c.entry) === group).slice(0, count));
  });
  ranked.filter((c) => !picked.includes(c)).slice(0, 11 - picked.length).forEach((c) => picked.push(c));

  const ids = new Set(picked.map((c) => String(c.entry.athlete.id)));
  const toPlayer = (p, starter) => ({ athlete: p.athlete, jersey: p.jersey, position: p.position, starter });
  const others = latest.roster.filter((p) => !ids.has(String(p.athlete.id)));
  return {
    name: teamName, formation: latest.formation, games: games.length,
    roster: [...picked.map((c) => toPlayer(c.entry, true)), ...others.map((p) => toPlayer(p, false))]
  };
}

async function showLineup(match) {
  const area = $("#lineupResult");
  const title = createElement("h3", "lineup__title");
  title.append(createMatchLine(match));
  const show = (...nodes) => area.replaceChildren(title, createElement("p", "section__note", formatDate(match.date)), ...nodes);
  const requestNumber = ++state.lineupRequest; // 마지막에 누른 경기만 표시
  const isOld = () => requestNumber !== state.lineupRequest;

  hideTooltip();
  $("#lineup").scrollIntoView();
  $("#lineupTitle").focus({ preventScroll: true });

  if (state.isBackup) {
    show(createElement("p", "empty", "백업 데이터에는 라인업이 없어요. 실시간 연결 후 다시 확인해 주세요."));
    return;
  }
  show(createElement("p", "empty", "라인업을 불러오는 중…"));

  try {
    const isScheduled = match.status === "scheduled";
    let summary = { teams: [], events: [] };
    try {
      summary = await fetchSummary(match);
    } catch (error) {
      if (!isScheduled) throw error; // 예정 경기는 예상 라인업으로 계속 진행
    }
    if (isOld()) return;

    const isOfficial = summary.teams.length === 2 && summary.teams.every((t) => t.roster.filter((p) => p.starter).length >= 11);
    let teams = summary.teams;
    const notes = [];

    if (isScheduled && !isOfficial) {
      show(createElement("p", "empty", "최근 경기를 분석해 예상 라인업을 만드는 중…"));
      teams = [];
      for (const side of [match.home, match.away]) {
        const recent = finishedGames(side.name).filter((m) => m.date < match.date).slice(-5).reverse();
        const results = await settleInGroups(recent, fetchSummary);
        const predicted = predictLineup(side.name, results.filter((r) => r.status === "fulfilled").map((r) => r.value));
        if (predicted) teams.push(predicted);
        else notes.push(createElement("p", "empty", `${koreanName(side.name)}의 최근 선발 기록을 불러오지 못했어요.`));
      }
      if (isOld()) return;
      if (teams.length) {
        const used = teams.map((t) => `${koreanName(t.name)} ${t.games}경기`).join(", ");
        notes.unshift(createElement("p", "notice", `예상 라인업입니다. 공식 발표가 아니며, 최근 선발 기록(${used})으로 계산했어요. 부상·징계는 반영되지 않습니다.`));
      }
    } else if (!teams.length) {
      notes.push(createElement("p", "empty", "이 경기의 라인업 정보가 아직 없어요."));
    }

    teams.sort((a, b) => Number(b.name === match.home.name) - Number(a.name === match.home.name));
    const records = playerRecords(isScheduled ? [] : summary.events);
    show(...notes, createMatchDetail({ match, summary, teams, records, predicted: isScheduled && !isOfficial, isScheduled }));
  } catch (error) {
    console.error(error);
    if (isOld()) return;
    const retry = createElement("button", "button", "다시 시도");
    retry.type = "button";
    retry.addEventListener("click", () => showLineup(match));
    show(createElement("p", "empty", "라인업을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."), retry);
  }
}

document.addEventListener("keydown", (event) => { if (event.key === "Escape") hideTooltip(); });
document.addEventListener("click", (event) => { if (!event.target.closest(".player, .md-marker, .md-bench")) hideTooltip(); });
window.addEventListener("scroll", placeTooltip, { passive: true });
window.addEventListener("resize", hideTooltip);
