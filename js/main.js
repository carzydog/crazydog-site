// ===== 설정 =====
const API = "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1";
const SEASON_START = new Date("2026-08-01T00:00:00Z");
const SEASON_END = new Date("2027-07-01T00:00:00Z");
const PAGE_SIZE = 9;

// 영어 팀 이름 → [한글 이름, 검색용 별명]
const TEAM_NAMES = {
  "Arsenal": ["아스널", "아스날"],
  "Aston Villa": ["애스턴 빌라", "아스톤빌라", "빌라"],
  "Bournemouth": ["본머스"],
  "Brentford": ["브렌트퍼드", "브렌트포드"],
  "Brighton & Hove Albion": ["브라이턴", "브라이튼", "Brighton"],
  "Chelsea": ["첼시"],
  "Coventry City": ["코번트리", "코벤트리"],
  "Crystal Palace": ["크리스털 팰리스", "크리스탈 팰리스", "팰리스"],
  "Everton": ["에버턴", "에버튼"],
  "Fulham": ["풀럼"],
  "Hull City": ["헐 시티", "헐"],
  "Ipswich Town": ["입스위치"],
  "Leeds United": ["리즈", "리즈 유나이티드"],
  "Liverpool": ["리버풀"],
  "Manchester City": ["맨체스터 시티", "맨시"],
  "Manchester United": ["맨체스터 유나이티드", "맨유"],
  "Newcastle United": ["뉴캐슬"],
  "Nottingham Forest": ["노팅엄 포리스트", "노팅엄"],
  "Sunderland": ["선덜랜드"],
  "Tottenham Hotspur": ["토트넘", "스퍼스", "Tottenham"]
};

// 앞 세 글자가 겹치는 팀의 약자
const SHORT_NAMES = { "Manchester City": "MCI", "Manchester United": "MUN" };

// 인스타 버튼에 쓰는 아이콘 파일 (다른 아이콘을 쓰려면 이 경로만 바꾸기)
const INSTA_ICON = "images/camera.svg";

// 각 구단 공식 인스타그램 계정
const TEAM_INSTAGRAM = {
  "Arsenal": "arsenal", "Aston Villa": "astonvilla", "Bournemouth": "afcb", "Brentford": "brentfordfc",
  "Brighton & Hove Albion": "officialbhafc", "Chelsea": "chelseafc", "Coventry City": "coventrycityfc",
  "Crystal Palace": "cpfc", "Everton": "everton", "Fulham": "fulhamfc", "Hull City": "hullcity",
  "Ipswich Town": "ipswichtown", "Leeds United": "leedsunited", "Liverpool": "liverpoolfc",
  "Manchester City": "mancity", "Manchester United": "manutd", "Newcastle United": "nufc",
  "Nottingham Forest": "officialnffc", "Sunderland": "sunderlandafc", "Tottenham Hotspur": "spursofficial"
};

// 화면 상태
const state = {
  matches: [],
  teams: {}, // 팀 이름 → 마크 주소, 약자
  isBackup: false,
  tab: "results",
  visible: PAGE_SIZE,
  tickerItems: [],
  tickerIndex: 0,
  tickerId: null,
  tickerPaused: false,
  toastId: null,
  lineupRequest: 0,
  refreshTimer: null,
  refreshBusy: false
};

const FAVORITES_KEY = "matchday-favorite-teams";
const NOTIFIED_KEY = "matchday-notified-fixtures";
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
let favoriteTeams = readStorage(FAVORITES_KEY, []);
let notificationEnabled = readStorage("matchday-notifications", false);
let notifiedFixtures = readStorage(NOTIFIED_KEY, []);
function saveFavorites() {
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteTeams)); } catch {}
}
function toggleFavorite(teamName) {
  favoriteTeams = favoriteTeams.includes(teamName) ? favoriteTeams.filter((name) => name !== teamName) : [...favoriteTeams, teamName];
  saveFavorites(); renderTable(); renderFavoriteTeams();
}
function renderFavoriteTeams() {
  const area = $("#favoriteTeams");
  if (!area) return;
  const teams = favoriteTeams.filter((name) => getTeamNames().includes(name));
  if (!teams.length) {
    area.replaceChildren(createElement("p", "empty", "아직 관심 구단이 없습니다. 순위표에서 ☆ 버튼을 눌러 추가하세요."));
    return;
  }
  area.replaceChildren(...teams.map((name) => {
    const record = summarize(name, state.matches);
    const card = createElement("article", "favorite-team");
    const top = createElement("div", "favorite-team__top");
    top.append(teamLabel(name));
    const remove = createElement("button", "favorite-team__remove", "×");
    remove.type = "button"; remove.setAttribute("aria-label", `${koreanName(name)} 관심 구단 해제`);
    remove.addEventListener("click", () => toggleFavorite(name));
    top.append(remove);
    const rank = getStandings().findIndex((item) => item.name === name) + 1;
    card.append(top, createElement("strong", "favorite-team__rank", rank ? `${rank}위 · ${record.points}점` : "순위 정보 없음"), createElement("small", "", `${record.played}경기 · ${record.win}승 ${record.draw}무 ${record.loss}패`));
    const next = state.matches.find((m) => (m.status === "scheduled" || m.status === "live") && (m.home.name === name || m.away.name === name));
    if (next) card.append(createElement("small", "favorite-team__next", `다음 경기 · ${formatDate(next.date)} · ${koreanName(next.home.name)} vs ${koreanName(next.away.name)}`));
    return card;
  }));
}

function updateNotificationButton() {
  const button = $("#notifyButton");
  const status = $("#notifyStatus");
  if (!button || !status) return;
  button.textContent = notificationEnabled ? "경기 알림 켜짐" : "경기 알림 켜기";
  status.textContent = notificationEnabled
    ? "관심 구단 경기 시작 약 15분 전에 알림을 시도합니다. 브라우저가 열려 있어야 합니다."
    : "알림은 브라우저가 열려 있고 알림 권한을 허용한 경우에만 작동합니다.";
}

async function enableNotifications() {
  if (!("Notification" in window)) { showToast("이 브라우저는 알림을 지원하지 않아요."); return; }
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") { showToast("브라우저 알림 권한을 허용해 주세요."); return; }
  notificationEnabled = !notificationEnabled;
  try { localStorage.setItem("matchday-notifications", JSON.stringify(notificationEnabled)); } catch {}
  updateNotificationButton();
  showToast(notificationEnabled ? "관심 구단 경기 알림을 켰어요" : "경기 알림을 껐어요");
  checkFavoriteKickoffs();
  window.MATCHDAYAutoLineup?.();
}
function checkFavoriteKickoffs() {
  if (!notificationEnabled || !window.Notification || Notification.permission !== "granted") return;
  const now = Date.now();
  state.matches.filter((m) => m.status === "scheduled" && favoriteTeams.some((name) => name === m.home.name || name === m.away.name))
    .filter((m) => m.date.getTime() - now > 0 && m.date.getTime() - now <= 15 * 60 * 1000)
    .forEach((m) => {
      if (notifiedFixtures.includes(m.id)) return;
      const other = favoriteTeams.includes(m.home.name) ? m.away.name : m.home.name;
      new Notification("MATCHDAY · 경기 시작 임박", { body: `${koreanName(m.home.name)} vs ${koreanName(m.away.name)} · 상대 ${koreanName(other)}` });
      notifiedFixtures.push(m.id);
    });
  try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(notifiedFixtures.slice(-100))); } catch {}
}

function scheduleAutoRefresh() {
  clearInterval(state.refreshTimer);
  state.refreshTimer = setInterval(async () => {
    if (document.hidden || state.refreshBusy) return;
    state.refreshBusy = true;
    try {
      const fresh = await loadLiveMatches();
      const changed = fresh.length !== state.matches.length || fresh.some((m) => {
        const old = state.matches.find((item) => item.id === m.id);
        return !old || old.status !== m.status || old.home.score !== m.home.score || old.away.score !== m.away.score;
      });
      if (changed) {
        const currentTab = state.tab;
        state.matches = fresh; state.isBackup = false;
        state.matches.sort((a, b) => a.date - b.date);
        state.teams = {};
        state.matches.flatMap((m) => [m.home, m.away]).forEach((t) => { state.teams[t.name] = { logo: t.logo || state.teams[t.name]?.logo, abbr: t.abbr }; });
        renderMatches(); renderTable(); renderOverview(); renderPrediction(); renderTeamOptions(); renderFavoriteTeams(); startTicker();
        state.tab = currentTab;
        $("#dataUpdated").textContent = `ESPN 경기 데이터 기준 · ${new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" }).format(new Date())} 자동 업데이트`;
      }
    } catch (error) { console.warn("자동 새로고침 실패", error); }
    finally { state.refreshBusy = false; checkFavoriteKickoffs(); }
  }, state.matches.some((m) => m.status === "live") ? 60000 : 300000);
}

const $ = (selector) => document.querySelector(selector);

// 태그를 만들고 글자를 안전하게(textContent) 넣는 함수
function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// 팀 마크: 데이터에 이미지가 있으면 사용, 없으면 약자 표시
function createCrest(name, className = "") {
  const info = state.teams[name] || {};
  const makeText = () => {
    const text = createElement("span", `crest crest--text ${className}`, info.abbr || SHORT_NAMES[name] || name.slice(0, 3).toUpperCase());
    text.setAttribute("role", "img");
    text.setAttribute("aria-label", `${koreanName(name)} 표시`);
    return text;
  };
  if (!info.logo) return makeText();
  const image = createElement("img", `crest ${className}`);
  image.src = info.logo;
  image.alt = `${koreanName(name)} 엠블럼`;
  image.width = 32;
  image.height = 32;
  image.loading = "lazy";
  image.decoding = "async";
  image.addEventListener("error", () => image.replaceWith(makeText()));
  return image;
}

function teamLabel(name) {
  const label = createElement("span", "team-label");
  label.append(createCrest(name), createElement("span", "", koreanName(name)));
  return label;
}

function createMatchLine(match) {
  const line = createElement("span", "matchline");
  line.append(teamLabel(match.home.name), createElement("b", "matchline__score", scoreText(match)), teamLabel(match.away.name));
  return line;
}

// ===== 데이터 가져오기 (D1, D2, D3) =====
async function fetchJson(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000); // 10초 넘으면 중단
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

function cleanName(name) {
  return name.replace(/\b(AFC|FC)\b/g, "").trim();
}

function koreanName(name) {
  return TEAM_NAMES[name] ? TEAM_NAMES[name][0] : name;
}

// ESPN 응답을 사이트에서 쓰기 편한 모양으로 바꾸기
function parseEvent(event) {
  const competition = event.competitions[0];
  const side = (homeAway) => competition.competitors.find((c) => c.homeAway === homeAway);
  const toTeam = (c) => ({ name: cleanName(c.team.displayName), logo: c.team.logo || "", abbr: c.team.abbreviation || "", score: Number(c.score) });
  const type = (event.status || competition.status).type;
  let status = "scheduled";
  if (type.state === "in") status = "live";
  else if (type.completed) status = "finished";
  else if (type.state === "post") status = "off"; // 연기·취소
  return { id: event.id, date: new Date(event.date), status, home: toTeam(side("home")), away: toTeam(side("away")) };
}

async function loadLiveMatches() {
  // 시즌이 2026년과 2027년에 걸쳐 있어 두 번 요청
  const results = await Promise.all(
    [2026, 2027].map((year) => fetchJson(`${API}/scoreboard?dates=${year}&limit=500`))
  );
  const byId = new Map();
  results.flatMap((data) => data.events || []).map(parseEvent)
    .filter((m) => m.date >= SEASON_START && m.date < SEASON_END)
    .forEach((m) => byId.set(m.id, m));
  if (byId.size === 0) throw new Error("경기 데이터가 비어 있음");
  return [...byId.values()];
}

async function loadBackupMatches() {
  const data = await fetchJson("data/backup.json");
  return data.matches.map((m) => ({
    id: m.id,
    date: new Date(m.date),
    status: "finished",
    home: { name: m.home, logo: "", score: m.score[0] },
    away: { name: m.away, logo: "", score: m.score[1] }
  }));
}

// D5 오류 처리: 실패하면 안내 메시지 + 백업 데이터
async function init() {
  $("#status").hidden = true;
  $("#matchList").replaceChildren(createElement("li", "empty", "⚽ 경기 정보를 불러오는 중…"));
  try {
    state.matches = await loadLiveMatches();
    state.isBackup = false;
    showToast("최신 경기 정보를 불러왔어요");
  } catch (error) {
    console.error(error);
    try {
      state.matches = await loadBackupMatches();
      state.isBackup = true;
      showStatus("실시간 데이터를 불러오지 못해 백업 데이터(2026-27 1라운드 결과)를 보여드려요. 인터넷 연결을 확인해 주세요.");
    } catch (backupError) {
      console.error(backupError);
      state.matches = [];
      showStatus("경기 데이터를 불러오지 못했어요. 인터넷 연결을 확인하고, 파일은 Live Server나 배포 주소로 열어 주세요.");
    }
  }
  state.matches.sort((a, b) => a.date - b.date);
  state.visible = PAGE_SIZE;
  state.teams = {};
  state.matches.flatMap((m) => [m.home, m.away]).forEach((t) => {
    state.teams[t.name] = { logo: t.logo || state.teams[t.name]?.logo, abbr: t.abbr };
  });
  summaryCache.clear();
  seasonCache.clear();
  state.lineupRequest += 1;
  renderMatches();
  renderTable();
  renderOverview();
  renderPrediction();
  renderTeamOptions();
  $("#recordResult").replaceChildren();
  startTicker();
  renderFavoriteTeams();
  updateNotificationButton();
  scheduleAutoRefresh();
  checkFavoriteKickoffs();
}

function showStatus(message) {
  $("#statusText").textContent = message;
  $("#status").hidden = false;
}

// U4 setTimeout: 3초 뒤 알림 숨기기
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("toast--show");
  clearTimeout(state.toastId);
  state.toastId = setTimeout(() => toast.classList.remove("toast--show"), 3000);
}

// ===== 일정·결과 (D4 DOM 생성) =====
function formatDate(date) {
  return date.toLocaleString("ko-KR", {
    timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short",
    hour: "2-digit", minute: "2-digit", hour12: false
  });
}

function scoreText(match) {
  if (match.status === "scheduled") return "VS";
  if (match.status === "off") return "연기";
  return `${match.home.score} : ${match.away.score}`;
}

function createTeam(team) {
  const box = createElement("div", "card__team");
  box.append(createCrest(team.name, "card__logo"), createElement("span", "", koreanName(team.name)));
  return box;
}

function createCard(match) {
  const item = createElement("li", "card");
  const live = match.status === "live" ? " · 🔴 경기 중" : "";
  item.append(createElement("p", "card__date", formatDate(match.date) + live));

  const title = createElement("h3", "card__teams");
  title.append(createTeam(match.home), createElement("span", "card__score", scoreText(match)), createTeam(match.away));

  const button = createElement("button", "button card__button", "라인업 보기");
  button.type = "button";
  const kind = match.status === "scheduled" ? "예상 라인업" : "라인업 보기";
  button.setAttribute("aria-label", `${koreanName(match.home.name)} 대 ${koreanName(match.away.name)} ${kind}`);
  button.addEventListener("click", () => { window.MATCHDAYNavigate?.("lineup"); showLineup(match); });

  const actions = createElement("div", "card__actions");
  if (match.status === "scheduled") button.textContent = "예상 라인업";
  actions.append(button);
  if (canPredict(match)) {
    const predict = createElement("button", "button button--accent", "승부예측");
    predict.type = "button";
    predict.addEventListener("click", () => { window.MATCHDAYNavigate?.("predict"); selectPrediction(match); });
    actions.append(predict);
  }
  item.append(title, actions);
  return item;
}

function renderMatches() {
  const isResults = state.tab === "results";
  let list = state.matches.filter((m) => (isResults ? m.status === "finished" : m.status === "live" || m.status === "scheduled"));
  if (isResults) list = list.slice().reverse(); // 최신 결과부터

  const cards = list.slice(0, state.visible).map(createCard);
  if (cards.length === 0) {
    cards.push(createElement("li", "empty", isResults ? "아직 끝난 경기가 없어요." : "표시할 예정 경기가 없어요."));
  }
  $("#matchList").replaceChildren(...cards);
  $("#moreButton").hidden = list.length <= state.visible;
}

// ===== 순위·전적 계산 =====
function summarize(teamName, matches) {
  const record = { name: teamName, played: 0, win: 0, draw: 0, loss: 0, goalsFor: 0, goalsAgainst: 0, points: 0 };
  matches.forEach((m) => {
    if (m.status !== "finished") return;
    const isHome = m.home.name === teamName;
    if (!isHome && m.away.name !== teamName) return;
    const mine = isHome ? m.home.score : m.away.score;
    const other = isHome ? m.away.score : m.home.score;
    record.played += 1;
    record.goalsFor += mine;
    record.goalsAgainst += other;
    if (mine > other) { record.win += 1; record.points += 3; }
    else if (mine === other) { record.draw += 1; record.points += 1; }
    else record.loss += 1;
  });
  record.difference = record.goalsFor - record.goalsAgainst;
  return record;
}

function getTeamNames() {
  return [...new Set(state.matches.flatMap((m) => [m.home.name, m.away.name]))];
}

function getStandings() {
  return getTeamNames()
    .map((name) => summarize(name, state.matches))
    .sort((a, b) => b.points - a.points || b.difference - a.difference || b.goalsFor - a.goalsFor || a.name.localeCompare(b.name));
}

function createInstagramLink(teamName) {
  const link = createElement("a", "insta");
  const icon = createElement("img", "insta__icon");
  icon.src = INSTA_ICON;
  icon.alt = ""; // 링크에 설명(aria-label)이 있는 장식용 아이콘
  link.append(icon);
  link.title = "공식 인스타그램";
  link.href = `https://www.instagram.com/${TEAM_INSTAGRAM[teamName]}/`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", `${koreanName(teamName)} 공식 인스타그램 (새 창)`);
  return link;
}

function renderOverview() {
  const finished = state.matches.filter((m) => m.status === "finished");
  const goals = finished.reduce((sum, m) => sum + (Number(m.home.score) || 0) + (Number(m.away.score) || 0), 0);
  const teams = getTeamNames();
  const next = state.matches.filter((m) => m.status === "scheduled" || m.status === "live")
    .sort((a, b) => a.date - b.date)[0];
  $("#overviewPlayed").textContent = finished.length.toLocaleString("ko-KR");
  $("#overviewGoals").textContent = goals.toLocaleString("ko-KR");
  $("#overviewTeams").textContent = teams.length.toLocaleString("ko-KR");
  $("#overviewNext").textContent = next ? `${koreanName(next.home.name)} vs ${koreanName(next.away.name)}` : "예정 경기 없음";
  $("#overviewNextTime").textContent = next ? `${formatDate(next.date)} · ${next.status === "live" ? "경기 진행 중" : "킥오프 예정"}` : "새로운 일정이 등록되면 표시됩니다";
  // 메인 히어로의 매치 센터 카드
  const feature = $("#heroFeatureMatch");
  const featureLabel = $("#heroFeatureLabel");
  const featureDate = $("#heroFeatureDate");
  if (feature && featureLabel && featureDate) {
    const featured = state.matches.filter((m) => m.status === "live" || m.status === "scheduled").sort((a, b) => a.date - b.date)[0] || next;
    feature.replaceChildren();
    if (featured) {
      featureLabel.textContent = featured.status === "live" ? "LIVE MATCH CENTER" : "UPCOMING FIXTURE";
      const teams = createElement("div", "hero-feature__teams");
      const home = createElement("div", "hero-feature__team");
      home.append(createCrest(featured.home.name, "hero-feature__crest"), createElement("strong", "", koreanName(featured.home.name)));
      const middle = createElement("span", "hero-feature__vs", featured.status === "live" ? `${featured.home.score} : ${featured.away.score}` : "VS");
      const away = createElement("div", "hero-feature__team");
      away.append(createCrest(featured.away.name, "hero-feature__crest"), createElement("strong", "", koreanName(featured.away.name)));
      teams.append(home, middle, away);
      feature.append(teams);
      featureDate.textContent = `${formatDate(featured.date)} · ${featured.status === "live" ? "경기 진행 중" : "킥오프 예정"}`;
    } else {
      featureLabel.textContent = "MATCH CENTER";
      feature.append(createElement("strong", "", "예정된 경기가 없습니다."));
      featureDate.textContent = "새로운 일정이 등록되면 표시됩니다.";
    }
  }
  $("#dataUpdated").textContent = `${state.isBackup ? "백업 데이터 기준" : "ESPN 경기 데이터 기준"} · ${new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" }).format(new Date())} 업데이트`;
}

function renderTable() {
  const rows = getStandings().map((team, index) => {
    const row = createElement("tr");
    const nameCell = createElement("td", "table__team");
    const link = createElement("button", "table__link");
    link.append(teamLabel(team.name));
    link.type = "button";
    link.addEventListener("click", () => {
      $("#teamInput").value = koreanName(team.name);
      $("#rivalInput").value = "";
      $("#searchForm").requestSubmit();
      window.MATCHDAYNavigate?.("record");
    });
    const box = createElement("div", "table__club");
    box.append(link);
    const favorite = createElement("button", `favorite-toggle${favoriteTeams.includes(team.name) ? " is-favorite" : ""}`, favoriteTeams.includes(team.name) ? "★" : "☆");
    favorite.type = "button";
    favorite.title = favoriteTeams.includes(team.name) ? "관심 구단 해제" : "관심 구단 추가";
    favorite.setAttribute("aria-label", `${koreanName(team.name)} ${favoriteTeams.includes(team.name) ? "관심 구단 해제" : "관심 구단 추가"}`);
    favorite.addEventListener("click", () => toggleFavorite(team.name));
    box.append(favorite);
    const best = createElement("button", "best-link", "베스트11");
    best.type = "button";
    best.title = `${koreanName(team.name)} 베스트 일레븐 보기`;
    best.setAttribute("aria-label", `${koreanName(team.name)} 베스트 일레븐 보기`);
    best.addEventListener("click", () => { showBestEleven(team.name); window.MATCHDAYNavigate?.("lineup"); });
    box.append(best);
    if (TEAM_INSTAGRAM[team.name]) box.append(createInstagramLink(team.name));
    nameCell.append(box);
    const difference = team.difference > 0 ? `+${team.difference}` : team.difference;
    const recent = state.matches
      .filter((m) => m.status === "finished" && (m.home.name === team.name || m.away.name === team.name))
      .sort((a, b) => b.date - a.date).slice(0, 5).reverse();
    const formCell = createElement("td", "table__form");
    const formTrack = createElement("div", "form-track");
    recent.forEach((match) => {
      const isHome = match.home.name === team.name;
      const mine = isHome ? match.home.score : match.away.score;
      const theirs = isHome ? match.away.score : match.home.score;
      const result = mine > theirs ? "W" : mine === theirs ? "D" : "L";
      const dot = createElement("span", `form-dot form-dot--${result}`, result);
      dot.title = `${koreanName(isHome ? match.away.name : match.home.name)} ${mine}-${theirs}`;
      dot.setAttribute("aria-label", result === "W" ? "승리" : result === "D" ? "무승부" : "패배");
      formTrack.append(dot);
    });
    if (!recent.length) formTrack.append(createElement("span", "history__sub", "기록 없음"));
    formCell.append(formTrack);
    row.append(
      createElement("td", "", index + 1), nameCell, createElement("td", "", team.played),
      createElement("td", "table__optional", team.win), createElement("td", "table__optional", team.draw),
      createElement("td", "table__optional", team.loss), createElement("td", "", difference),
      createElement("td", "", team.points), formCell
    );
    return row;
  });
  $("#tableBody").replaceChildren(...rows);
}

function renderTeamOptions() {
  const options = getTeamNames().map((name) => {
    const option = createElement("option");
    option.value = koreanName(name);
    return option;
  });
  $("#teamOptions").replaceChildren(...options);
}

// 입력한 글자(한글·영어·별명)로 팀 찾기
function findTeam(keyword) {
  const normalize = (text) => text.toLowerCase().replace(/\s/g, "");
  const target = normalize(keyword);
  return getTeamNames().find((name) =>
    [name, ...(TEAM_NAMES[name] || [])].some((alias) => normalize(alias) === target)
  );
}

function showFormError(input, message) {
  $("#formError").textContent = message;
  input.classList.add("search__input--error");
  input.setAttribute("aria-invalid", "true");
  input.focus();
}

function handleSearch(event) {
  event.preventDefault();
  const teamInput = $("#teamInput");
  const rivalInput = $("#rivalInput");
  [teamInput, rivalInput].forEach((input) => {
    input.classList.remove("search__input--error");
    input.removeAttribute("aria-invalid");
  });
  $("#formError").textContent = "";
  $("#recordResult").replaceChildren();

  // U7 유효성 검사
  if (teamInput.value.trim() === "") return showFormError(teamInput, "⚠ 팀 이름을 입력해 주세요.");
  const team = findTeam(teamInput.value);
  if (!team) return showFormError(teamInput, "⚠ 해당 팀을 찾을 수 없어요. 목록에서 골라 주세요.");

  let rival = null;
  if (rivalInput.value.trim() !== "") {
    rival = findTeam(rivalInput.value);
    if (!rival) return showFormError(rivalInput, "⚠ 상대 팀을 찾을 수 없어요.");
    if (rival === team) return showFormError(rivalInput, "⚠ 서로 다른 팀을 입력해 주세요.");
  }
  renderRecord(team, rival);
}

function renderRecord(team, rival) {
  const involves = (m, name) => m.home.name === name || m.away.name === name;
  const games = state.matches.filter((m) => involves(m, team) && (!rival || involves(m, rival)));
  const record = summarize(team, games);
  const home = summarize(team, games.filter((m) => m.home.name === team));
  const away = summarize(team, games.filter((m) => m.away.name === team));
  const toText = (r) => `${r.win}승 ${r.draw}무 ${r.loss}패`;

  const heading = createElement("h3", "record__title");
  heading.append(teamLabel(team));
  if (rival) heading.append(createElement("span", "", "vs"), teamLabel(rival));
  heading.append(createElement("span", "record__caption", rival ? "이번 시즌 맞대결" : "2026-27 시즌 전적"));

  const stats = createElement("ul", "stats");
  const rank = getStandings().findIndex((r) => r.name === team) + 1;
  [
    ["전적", toText(record)],
    ["득점 / 실점", `${record.goalsFor} / ${record.goalsAgainst}`],
    rival ? ["승점", `${record.points}점`] : ["현재 순위", `${rank}위 · ${record.points}점`],
    ["홈", toText(home)],
    ["원정", toText(away)],
    ["승률", record.played ? `${Math.round((record.win / record.played) * 100)}%` : "-"]
  ].forEach(([label, value]) => {
    const item = createElement("li", "stats__item");
    item.append(createElement("span", "stats__label", label), createElement("strong", "stats__value", value));
    stats.append(item);
  });

  const finished = games.filter((m) => m.status === "finished").reverse().slice(0, 5);
  const upcoming = games.filter((m) => m.status === "scheduled").slice(0, rival ? 2 : 3);
  const history = createElement("ul", "history");
  [...upcoming.reverse(), ...finished].forEach((m) => {
    let label = "예정";
    let modifier = "";
    if (m.status === "finished") {
      const diff = (m.home.score - m.away.score) * (m.home.name === team ? 1 : -1);
      label = diff > 0 ? "승" : diff < 0 ? "패" : "무";
      modifier = diff > 0 ? " badge--win" : diff < 0 ? " badge--loss" : "";
    }
    const item = createElement("li", "history__item");
    const info = createElement("div", "history__info");
    info.append(createElement("small", "history__sub", formatDate(m.date)), createMatchLine(m));
    item.append(info, createElement("span", "badge" + modifier, label));
    history.append(item);
  });
  if (!history.children.length) history.append(createElement("li", "empty", "표시할 경기가 없어요."));

  // 최근 경기 흐름과 득점 생산성을 그래프로 시각화
  const chartWrap = createElement("section", "record-chart");
  const chartTitle = createElement("div", "record-chart__head");
  chartTitle.append(createElement("h4", "", "팀 퍼포먼스"), createElement("span", "record-chart__caption", "불러온 경기 기준"));
  chartWrap.append(chartTitle);
  const metrics = [
    { label: "경기당 득점", value: record.played ? record.goalsFor / record.played : 0, max: 3.5, suffix: "골" },
    { label: "경기당 실점", value: record.played ? record.goalsAgainst / record.played : 0, max: 3.5, suffix: "골" },
    { label: "승률", value: record.played ? (record.win / record.played) * 100 : 0, max: 100, suffix: "%" }
  ];
  const metricGrid = createElement("div", "record-chart__grid");
  metrics.forEach((metric, index) => {
    const item = createElement("div", "metric-bar");
    const top = createElement("div", "metric-bar__top");
    top.append(createElement("span", "", metric.label), createElement("strong", "", `${metric.value.toFixed(index === 2 ? 0 : 2)}${metric.suffix}`));
    const track = createElement("div", "metric-bar__track");
    const fill = createElement("span", `metric-bar__fill metric-bar__fill--${index}`);
    fill.style.width = `${Math.min(100, Math.max(0, metric.value / metric.max * 100))}%`;
    track.append(fill);
    item.append(top, track);
    metricGrid.append(item);
  });
  chartWrap.append(metricGrid);
  const recentTitle = createElement("h4", "record-chart__recent-title", "최근 경기 흐름");
  const recentStrip = createElement("div", "record-chart__recent");
  const lastGames = games.filter((m) => m.status === "finished").sort((a, b) => a.date - b.date).slice(-5);
  lastGames.forEach((m) => {
    const isHome = m.home.name === team;
    const mine = isHome ? m.home.score : m.away.score;
    const theirs = isHome ? m.away.score : m.home.score;
    const resultCode = mine > theirs ? "W" : mine === theirs ? "D" : "L";
    const pill = createElement("div", `recent-result recent-result--${resultCode}`);
    pill.append(createElement("strong", "", resultCode), createElement("span", "", `${mine}-${theirs}`), createElement("small", "", koreanName(isHome ? m.away.name : m.home.name)));
    recentStrip.append(pill);
  });
  if (!lastGames.length) recentStrip.append(createElement("p", "empty", "분석할 종료 경기가 아직 없습니다."));
  chartWrap.append(recentTitle, recentStrip);

  $("#recordResult").replaceChildren(
    heading, stats, chartWrap,
    createElement("h3", "record__title", "다음 경기와 최근 경기 기록"), history
  );
}

// ===== 자동 넘김 (U5 setInterval, U6 clearInterval) =====
function showTickerItem() {
  const text = $("#tickerText");
  const item = state.tickerItems[state.tickerIndex];
  if (item) {
    text.replaceChildren(
      createElement("span", "ticker__tag", item.label),
      createMatchLine(item.match),
      createElement("small", "ticker__date", formatDate(item.match.date))
    );
  } else {
    text.textContent = "표시할 경기가 없어요.";
  }
  text.classList.remove("ticker__text--fade");
  void text.offsetWidth; // 애니메이션 다시 시작
  text.classList.add("ticker__text--fade");
}

function stopTicker() {
  clearInterval(state.tickerId);
  state.tickerId = null;
}

function runTicker() {
  stopTicker(); // 타이머가 겹치지 않게
  if (state.tickerPaused || state.tickerItems.length < 2) return;
  state.tickerId = setInterval(() => {
    state.tickerIndex = (state.tickerIndex + 1) % state.tickerItems.length;
    showTickerItem();
  }, 3000);
}

function startTicker() {
  const upcoming = state.matches.filter((m) => m.status === "live" || m.status === "scheduled").slice(0, 5);
  const recent = state.matches.filter((m) => m.status === "finished").slice(-5).reverse();
  state.tickerItems = [
    ...upcoming.map((match) => ({ label: match.status === "live" ? "경기 중" : "예정", match })),
    ...recent.map((match) => ({ label: "결과", match }))
  ];
  state.tickerIndex = 0;
  showTickerItem();
  runTicker();
}

// ===== 이벤트 연결 =====
$("#tickerButton").addEventListener("click", () => {
  state.tickerPaused = !state.tickerPaused;
  const button = $("#tickerButton");
  button.classList.toggle("ticker__button--paused", state.tickerPaused);
  button.setAttribute("aria-label", state.tickerPaused ? "재생" : "일시정지");
  button.title = state.tickerPaused ? "재생" : "일시정지";
  runTicker();
});

document.querySelectorAll(".tabs__button").forEach((button) => {
  button.addEventListener("click", () => {
    state.tab = button.dataset.tab;
    state.visible = PAGE_SIZE;
    document.querySelectorAll(".tabs__button").forEach((b) => {
      const active = b === button;
      b.classList.toggle("tabs__button--active", active);
      b.setAttribute("aria-pressed", active);
    });
    renderMatches();
  });
});

$("#moreButton").addEventListener("click", () => {
  state.visible += PAGE_SIZE;
  renderMatches();
});

$("#searchForm").addEventListener("submit", handleSearch);
$("#retryButton").addEventListener("click", init);
$("#notifyButton").addEventListener("click", enableNotifications);

// U3 classList.toggle: 모바일 메뉴
function toggleMenu(force) {
  const isOpen = $("#nav").classList.toggle("nav--open", force);
  $("#menuButton").setAttribute("aria-expanded", isOpen);
  $("#menuButton").textContent = isOpen ? "닫기" : "메뉴";
}
$("#menuButton").addEventListener("click", () => toggleMenu());
$("#nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) toggleMenu(false);
});

// U3 classList.toggle: 다크 모드
function applyTheme(isLight) {
  document.body.classList.toggle("light", isLight);
  $("#themeButton").textContent = isLight ? "다크 모드" : "라이트 모드";
  $("#themeButton").setAttribute("aria-pressed", isLight);
}
$("#themeButton").addEventListener("click", () => {
  const isLight = !document.body.classList.contains("light");
  applyTheme(isLight);
  try { localStorage.setItem("theme", isLight ? "light" : "dark"); } catch (error) { /* 저장 불가 환경 */ }
});
try { applyTheme(localStorage.getItem("theme") === "light"); } catch (error) { /* 저장 불가 환경 */ }

