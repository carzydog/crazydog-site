// ===== 승부예측 =====
const PICKS_KEY = "matchday-picks";

function loadPicks() {
  try { return JSON.parse(localStorage.getItem(PICKS_KEY)) || {}; } catch (error) { return {}; }
}
let picks = loadPicks();

function savePicks() {
  try { localStorage.setItem(PICKS_KEY, JSON.stringify(picks)); } catch (error) { /* 저장 불가 환경 */ }
}

const canPredict = (match) => match.status === "scheduled" && match.date > new Date();

// 시즌 득점·실점으로 예상 득점을 구하고, 푸아송 분포로 확률 계산
function calculateOdds(match) {
  const finished = state.matches.filter((m) => m.status === "finished");
  const average = (side, fallback) =>
    finished.length ? finished.reduce((sum, m) => sum + m[side].score, 0) / finished.length : fallback;
  const homeAverage = average("home", 1.5) || 1.5;
  const awayAverage = average("away", 1.2) || 1.2;
  const teamAverage = (homeAverage + awayAverage) / 2;
  // 경기 수가 적을 때 극단적인 값이 나오지 않게 평균 3경기를 섞기
  const strength = (name) => {
    const r = summarize(name, state.matches);
    const rate = (goals) => (goals + teamAverage * 3) / (r.played + 3) / teamAverage;
    const recent = state.matches
      .filter((m) => m.status === "finished" && (m.home.name === name || m.away.name === name))
      .sort((a, b) => b.date - a.date).slice(0, 5);
    let recentFor = 0, recentAgainst = 0;
    recent.forEach((m) => {
      const isHome = m.home.name === name;
      recentFor += isHome ? m.home.score : m.away.score;
      recentAgainst += isHome ? m.away.score : m.home.score;
    });
    const seasonAttack = rate(r.goalsFor);
    const seasonDefense = rate(r.goalsAgainst);
    const recentAttack = recent.length ? ((recentFor / recent.length) / teamAverage) : seasonAttack;
    const recentDefense = recent.length ? ((recentAgainst / recent.length) / teamAverage) : seasonDefense;
    // 최근 5경기 흐름을 30%, 시즌 누적 기록을 70% 반영하고 작은 표본은 시즌 평균으로 완충
    const recentWeight = Math.min(0.30, recent.length * 0.06);
    return {
      attack: seasonAttack * (1 - recentWeight) + recentAttack * recentWeight,
      defense: seasonDefense * (1 - recentWeight) + recentDefense * recentWeight,
      recentPlayed: recent.length
    };
  };
  const home = strength(match.home.name);
  const away = strength(match.away.name);
  const homeGoals = homeAverage * home.attack * away.defense;
  const awayGoals = awayAverage * away.attack * home.defense;

  const poisson = (mean, k) => {
    let p = Math.exp(-mean);
    for (let i = 1; i <= k; i += 1) p *= mean / i;
    return p;
  };
  const sums = [0, 0, 0]; // 홈 승, 무, 원정 승
  let best = { p: 0, home: 0, away: 0 };
  for (let h = 0; h <= 10; h += 1) {
    for (let a = 0; a <= 10; a += 1) {
      const p = poisson(homeGoals, h) * poisson(awayGoals, a);
      sums[h > a ? 0 : h === a ? 1 : 2] += p;
      if (p > best.p) best = { p, home: h, away: a };
    }
  }
  const total = sums[0] + sums[1] + sums[2];
  const percent = sums.map((v) => Math.round((v / total) * 100));
  percent[percent.indexOf(Math.max(...percent))] += 100 - percent[0] - percent[1] - percent[2]; // 합계 100%
  return { percent, best };
}

function renderOdds() {
  const match = state.matches.find((m) => m.id === $("#predictMatch").value);
  const area = $("#odds");
  if (!match) return area.replaceChildren();

  const { percent, best } = calculateOdds(match);
  const labels = [`${koreanName(match.home.name)} 승`, "무승부", `${koreanName(match.away.name)} 승`];
  const bar = createElement("div", "odds__bar");
  bar.setAttribute("aria-hidden", "true");
  const legend = createElement("ul", "odds__legend");
  percent.forEach((value, index) => {
    const part = createElement("span", `odds__part odds__part--${index}`);
    part.style.width = `${value}%`;
    bar.append(part);
    const item = createElement("li", `odds__item odds__item--${index}`);
    item.append(createElement("span", "", labels[index]), createElement("strong", "", `${value}%`));
    legend.append(item);
  });
  const title = createElement("h3", "odds__title");
  title.append(createMatchLine(match));
  const finishedCount = state.matches.filter((m) => m.status === "finished").length;
  const homeRecord = summarize(match.home.name, state.matches);
  const awayRecord = summarize(match.away.name, state.matches);
  const method = createElement("div", "odds-method");
  method.append(createElement("strong", "", "예측 근거"));
  const factors = createElement("div", "odds-method__factors");
  [
    [`${koreanName(match.home.name)}`, `${homeRecord.played}경기 · ${homeRecord.goalsFor}득점 / ${homeRecord.goalsAgainst}실점`],
    [`${koreanName(match.away.name)}`, `${awayRecord.played}경기 · ${awayRecord.goalsFor}득점 / ${awayRecord.goalsAgainst}실점`],
    ["표본", `${finishedCount}경기 결과 · 최근 5경기 흐름 가중 반영`]
  ].forEach(([label, value]) => {
    const factor = createElement("div", "odds-method__factor");
    factor.append(createElement("span", "", label), createElement("b", "", value));
    factors.append(factor);
  });
  method.append(factors);
  area.replaceChildren(title, bar, legend, createElement("p", "odds__scoreline", `가장 가능성 높은 스코어 · ${best.home} : ${best.away}`), method,
    createElement("p", "section__note", "시즌 득점·실점(70%)과 최근 최대 5경기 흐름(최대 30%)을 반영한 푸아송 기반 MATCHDAY 자체 추정치입니다. 최근 경기 표본이 적으면 가중치를 낮춥니다. 공식 배당률이나 실제 결과를 보장하지 않습니다."));

  const pick = picks[match.id];
  $("#homeScore").value = pick ? pick.home : "";
  $("#awayScore").value = pick ? pick.away : "";
  $("#homeScoreLabel").textContent = `${koreanName(match.home.name)} 득점`;
  $("#awayScoreLabel").textContent = `${koreanName(match.away.name)} 득점`;
}

// 점수까지 맞히면 3점, 승·무·패만 맞히면 1점
function pickPoints(pick, match) {
  if (pick.home === match.home.score && pick.away === match.away.score) return 3;
  return Math.sign(pick.home - pick.away) === Math.sign(match.home.score - match.away.score) ? 1 : 0;
}

function renderPicks() {
  let points = 0;
  let judged = 0;
  let correct = 0;
  const items = state.matches.filter((m) => picks[m.id]).reverse().map((match) => {
    const pick = picks[match.id];
    let result = match.status === "live" ? "경기 중" : "결과 대기";
    if (match.status === "finished") {
      const earned = pickPoints(pick, match);
      points += earned;
      judged += 1;
      correct += earned > 0 ? 1 : 0;
      result = `${earned === 3 ? "점수 적중" : earned === 1 ? "승패 적중" : "실패"} +${earned}`;
    }
    const info = createElement("div", "history__info");
    const actual = match.status === "finished" ? ` · 실제 ${scoreText(match)}` : "";
    info.append(createMatchLine(match), createElement("small", "history__sub", `내 예측 ${pick.home} : ${pick.away}${actual}`));
    const side = createElement("div", "history__side");
    side.append(createElement("span", "badge", result));
    if (canPredict(match)) {
      const remove = createElement("button", "button button--small", "삭제");
      remove.type = "button";
      remove.addEventListener("click", () => {
        delete picks[match.id];
        savePicks();
        renderPicks();
        renderOdds();
      });
      side.append(remove);
    }
    const item = createElement("li", "history__item");
    item.append(info, side);
    return item;
  });
  if (!items.length) items.push(createElement("li", "empty", "아직 저장한 예측이 없어요. 경기를 고르고 점수를 맞혀 보세요."));
  $("#pickList").replaceChildren(...items);
  const rate = judged ? `${Math.round((correct / judged) * 100)}%` : "-";
  $("#pickScore").textContent = `내 점수 ${points}점 · 승패 적중률 ${rate}`;
}

function renderPrediction() {
  const upcoming = state.matches.filter(canPredict).slice(0, 20);
  const options = upcoming.map((m) => {
    const option = createElement("option", "", `${koreanName(m.home.name)} vs ${koreanName(m.away.name)} · ${formatDate(m.date)}`);
    option.value = m.id;
    return option;
  });
  const first = createElement("option", "", upcoming.length ? "경기를 선택하세요" : "예측할 예정 경기가 없어요");
  first.value = "";
  $("#predictMatch").replaceChildren(first, ...options);
  $("#predictMessage").textContent = "";
  $("#homeScoreLabel").textContent = "홈 팀 득점";
  $("#awayScoreLabel").textContent = "원정 팀 득점";
  renderOdds();
  renderPicks();
}

function selectPrediction(match) {
  const select = $("#predictMatch");
  if (![...select.options].some((o) => o.value === match.id)) {
    const option = createElement("option", "", `${koreanName(match.home.name)} vs ${koreanName(match.away.name)} · ${formatDate(match.date)}`);
    option.value = match.id;
    select.append(option);
  }
  select.value = match.id;
  $("#predictMessage").textContent = "";
  renderOdds();
  $("#predict").scrollIntoView();
  $("#homeScore").focus({ preventScroll: true });
}

function handlePredict(event) {
  event.preventDefault();
  const message = $("#predictMessage");
  const inputs = [$("#predictMatch"), $("#homeScore"), $("#awayScore")];
  inputs.forEach((input) => {
    input.classList.remove("search__input--error");
    input.removeAttribute("aria-invalid");
  });
  const fail = (input, text) => {
    message.textContent = `⚠ ${text}`;
    message.classList.add("search__error--on");
    input.classList.add("search__input--error");
    input.setAttribute("aria-invalid", "true");
    input.focus();
  };
  message.textContent = "";
  message.classList.remove("search__error--on");

  const [select, homeInput, awayInput] = inputs;
  const match = state.matches.find((m) => m.id === select.value);
  if (!match) return fail(select, "경기를 선택해 주세요.");
  if (!canPredict(match)) return fail(select, "이미 시작한 경기는 예측할 수 없어요.");
  for (const input of [homeInput, awayInput]) {
    const value = Number(input.value);
    if (input.value.trim() === "" || !Number.isInteger(value) || value < 0 || value > 20) {
      return fail(input, "점수는 0~20 사이의 정수로 입력해 주세요.");
    }
  }
  picks[match.id] = { home: Number(homeInput.value), away: Number(awayInput.value) };
  savePicks();
  renderPicks();
  showToast("예측을 저장했어요");
}

$("#predictMatch").addEventListener("change", () => {
  $("#predictMessage").textContent = "";
  renderOdds();
});
$("#predictForm").addEventListener("submit", handlePredict);

init(); // 모든 스크립트를 읽은 뒤 시작
