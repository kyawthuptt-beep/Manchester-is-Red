
/* =========================================
   FOOTBALL WORLD
   ONE WORLD. ONE GAME.
   Main Application
========================================= */

const $ = s => document.querySelector(s);

const API_BASE = 'https://manchester-is-red-1.onrender.com/api';

let lang = localStorage.getItem('mir-lang') || 'my';
let stories = [];
let saved = JSON.parse(localStorage.getItem('mir-saved') || '[]');
let followedTeams = JSON.parse(localStorage.getItem('fw-following') || '[]');
let followedPlayers = JSON.parse(
  localStorage.getItem('fw-following-players') || '[]'
);
let allMatches = [];
let currentStandings = [];
let activeTeamProfile = '';
let currentLeague = 'PL';
// MATCH FILTER SETTINGS
let currentMatchType = 'ALL';
let currentMatchLeague = '';
let currentMatchSeason = '';
let currentMatchTeam = '';
let matchFiltersInitialized = false;
let selectedDate = todayKey();
let scoreRefreshBusy = false;

const demoStories = [
  {
    id: 'official-news',
    category: 'official',
    title: 'Official football news',
    my: 'တရားဝင်ဘောလုံးသတင်းများ',
    desc: 'Official club announcements and football news.',
    mydesc: 'ကလပ်အသင်းများ၏ တရားဝင်ကြေညာချက်များနှင့် ဘောလုံးသတင်းများ။',
    source: 'Official Football News',
    url: 'https://www.fifa.com/'
  }
];


/* =========================================
   LANGUAGE
========================================= */

function t(my, en) {
  return lang === 'my' ? my : en;
}

function setLang(v) {
  lang = v;

  localStorage.setItem('mir-lang', v);
  document.documentElement.lang = v;

  document.querySelectorAll('[data-my][data-en]').forEach(e => {
    e.textContent = e.dataset[v];
  });

  const langBtn = $('#langBtn');

  if (langBtn) {
    langBtn.textContent = v === 'my' ? 'EN' : 'မြန်မာ';
  }

  renderStories();
  renderSaved();
  renderFollowing();
  renderPlayerFollowing();
}
if ($('#langBtn')) {
  $('#langBtn').addEventListener('click', () => {
    setLang(lang === 'my' ? 'en' : 'my');
  });
}


/* =========================================
   HELPERS
========================================= */

function esc(v = '') {
  return String(v).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);
}

function safeUrl(u) {
  try {
    const x = new URL(u);

    return x.protocol === 'https:' ? x.href : '#';

  } catch {
    return '#';
  }
}

function isOfflineError(error) {
  return !navigator.onLine || error instanceof TypeError;
}

function offlineMessage() {
  return t(
    'အင်တာနက်ချိတ်ဆက်မှု မရှိပါ။ အင်တာနက်ပြန်ရရှိပါက အလိုအလျောက် ပြန်လည်ရယူပါမည်။',
    'No internet connection. Data will reload when you are back online.'
  );
}

function label(c) {
  return c === 'official'
    ? 'OFFICIAL'
    : c === 'reported'
      ? 'REPORTED'
      : 'RUMOUR';
}

function stamp() {
  const el = $('#lastChecked');

  if (!el) return;

  const d = new Date();

  el.textContent = d.toLocaleString();
  el.title = d.toISOString();
}

function localClock() {
  const el = $('#localTime');

  if (el) {
    const d = new Date();

    el.textContent = d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  setTimeout(localClock, 30000);
}


/* =========================================
   NEWS
========================================= */

function card(s) {
  const date = s.pubDate
    ? new Date(s.pubDate).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Yangon'
      }) + ' (MMT)'
    : '';

  const isSaved = saved.some(x => String(x.id) === String(s.id));

  return `
    <article class="story">

      <div class="story-top">
        <span class="tag ${esc(s.category)}">
          ${label(s.category)}
        </span>

        <span class="small muted">
          ${esc(s.source || 'Source')}
        </span>
      </div>

      <h3>${esc(lang === 'my' ? (s.my || s.title) : s.title)}</h3>

      <p>
        ${esc(lang === 'my'
          ? (s.mydesc || s.desc || '')
          : (s.desc || ''))}
      </p>

      <div class="small muted">
        ${esc(date)}
      </div>

      <div class="story-foot">

        <a href="${safeUrl(s.url)}"
           target="_blank"
           rel="noopener noreferrer">
          OPEN SOURCE ↗
        </a>

        <button class="save" data-save="${esc(s.id)}">
          ${isSaved ? '★ SAVED' : '☆ SAVE'}
        </button>

      </div>
    </article>
  `;
}


function renderStories() {
  const list = $('#newsList');

  if (!list) return;

  const search = ($('#newsSearch')?.value || '').toLowerCase();
  const filter = $('#newsFilter')?.value || 'all';

  const filtered = stories.filter(s => {
    const matchesFilter =
      filter === 'all' || s.category === filter;

    const text = `
      ${s.title}
      ${s.my || ''}
      ${s.desc || ''}
      ${s.mydesc || ''}
      ${s.source || ''}
    `.toLowerCase();

    return matchesFilter && text.includes(search);
  });

  list.innerHTML = filtered.length
    ? filtered.map(card).join('')
    : '<div class="empty">No matching stories / သတင်းမတွေ့ပါ။</div>';
}



async function loadOfficialNews() {
  const list = $('#newsList');

  if (list) {
    list.innerHTML =
      '<div class="empty">ဘောလုံးသတင်းများ ရယူနေသည်... / Loading news...</div>';
  }

  try {
    const r = await fetch(API_BASE + '/news', {
      cache: 'no-store'
    });

    if (!r.ok) {
      throw Error('News API: ' + r.status);
    }

    const j = await r.json();

    if (j.mode !== 'live' || !Array.isArray(j.news)) {
      throw Error('News unavailable');
    }

    stories = j.news.map(n => ({
      id: n.id,
      category: 'official',
      title: n.title,
      my: n.myTitle || n.title,
      desc: n.description || '',
      mydesc: n.myDescription || n.description || '',
      source: n.source || 'Football News',
      url: n.link,
      pubDate: n.pubDate
    }));

    renderStories();
    renderSaved();

  } catch (e) {
    console.error('News loading error:', e);

    if (list) {
      list.innerHTML = isOfflineError(e)
        ? '<div class="empty">' + esc(offlineMessage()) + '</div>'
        : '<div class="empty">သတင်းရယူမှု မအောင်မြင်ပါ။ ခဏနေ ပြန်စမ်းကြည့်ပါ။ / News unavailable.</div>';
    }
  }
}



/* =========================================
   MATCH DATE HELPERS
========================================= */


function getMatchDate(value) {
  if (!value) return null;

  const d = new Date(value);

  return Number.isNaN(d.getTime()) ? null : d;
}

function formatMatchDate(value) {
  const d = getMatchDate(value);

  if (!d) return value || 'Date TBC';

  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}




function dateKey(d) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0')
  ].join('-');
}

function todayKey() {
  return dateKey(new Date());
}




function updateDateLabel() {
  const el = $('#selectedMatchDate');
  if (!el) return;

  const d = new Date(selectedDate + 'T12:00:00');
  const today = todayKey();

  let label = d.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });

  if (selectedDate === today) {
    label = 'Today • ' + label;
  }

  el.textContent = label;
}

function renderDateStrip() {
  const strip = $('#matchDateStrip');
  if (!strip) return;

  const selected = new Date(selectedDate + 'T12:00:00');
  const today = todayKey();

  strip.innerHTML = '';

  for (let i = -3; i <= 3; i++) {
    const d = new Date(selected);
    d.setDate(d.getDate() + i);

    const key = dateKey(d);

    let dayLabel = d.toLocaleDateString('en-GB', {
      weekday: 'short'
    });

    if (key === today) dayLabel = 'Today';
    else if (key === dateKey(new Date(
      new Date().setDate(new Date().getDate() - 1)
    ))) dayLabel = 'Yesterday';
    else if (key === dateKey(new Date(
      new Date().setDate(new Date().getDate() + 1)
    ))) dayLabel = 'Tomorrow';

    const button = document.createElement('button');

    button.type = 'button';
    button.className =
      'match-date-item' +
      (key === selectedDate ? ' active' : '');

    button.dataset.date = key;

    button.innerHTML = `
      <span>${dayLabel}</span>
      <strong>
        ${d.toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short'
        })}
      </strong>
    `;

    strip.appendChild(button);
  }
}

function changeMatchDate(amount) {
  const d = new Date(selectedDate + 'T12:00:00');
  d.setDate(d.getDate() + amount);

  selectedDate = dateKey(d);

  updateDateLabel();
  renderDateStrip();
  loadMatches(API_BASE);
}

// DATE STRIP CLICK
const matchDateStrip = $('#matchDateStrip');

if (matchDateStrip) {
  matchDateStrip.addEventListener('click', e => {
    const button = e.target.closest('[data-date]');
    if (!button) return;

    selectedDate = button.dataset.date;

    updateDateLabel();
    renderDateStrip();
    loadMatches(API_BASE);
  });
}

// PREVIOUS DATE
const datePrevBtn = $('#datePrevBtn');

if (datePrevBtn) {
  datePrevBtn.addEventListener('click', () => {
    changeMatchDate(-1);
  });
}

// TODAY
const dateTodayBtn = $('#dateTodayBtn');

if (dateTodayBtn) {
  dateTodayBtn.addEventListener('click', () => {
    selectedDate = todayKey();

    updateDateLabel();
    renderDateStrip();
    loadMatches(API_BASE);
  });
}

// NEXT DATE
const dateNextBtn = $('#dateNextBtn');

if (dateNextBtn) {
  dateNextBtn.addEventListener('click', () => {
    changeMatchDate(1);
  });
}

/* =========================================
   MATCHES
========================================= */

function isLiveMatch(m) {
  return [
    'IN_PLAY',
    'PAUSED',
    'HALF_TIME',
    'LIVE'
  ].includes(String(m.status || '').toUpperCase());
}


function isFinishedMatch(m) {
  return String(m.status || '').toUpperCase() === 'FINISHED';
}

function isPostponedMatch(m) {
  return String(m.status || '').toUpperCase() === 'POSTPONED';
}

function isSuspendedMatch(m) {
  return String(m.status || '').toUpperCase() === 'SUSPENDED';
}

function isInterruptedMatch(m) {
  return isPostponedMatch(m) || isSuspendedMatch(m);
}


function isFollowed(name) {
  return followedTeams.some(
    x => x.toLowerCase() === String(name).toLowerCase()
  );
}



function renderMatch(m) {
  const home = String(m.home || 'TBC');
  const away = String(m.away || 'TBC');

  const status = String(m.status || 'SCHEDULED').toUpperCase();

  const liveMinute = isLiveMatch(m) && m.minute != null
    ? `${m.minute}${m.injuryTime ? `+${m.injuryTime}` : ''}′`
    : '';

  const statusClass = isLiveMatch(m)
    ? 'live'
    : isFinishedMatch(m)
      ? 'finished'
      : isPostponedMatch(m)
        ? 'postponed'
        : isSuspendedMatch(m)
          ? 'suspended'
          : 'scheduled';

  // EVENT MINUTE
  function eventMinute(event) {
    if (event.minute == null) return '';

    return `${event.minute}${
      event.injuryTime ? `+${event.injuryTime}` : ''
    }′`;
  }

  // GOAL EVENTS
  const goals = Array.isArray(m.goals) ? m.goals : [];

  const goalEvents = goals.map(goal => {
    const minute = eventMinute(goal);
    const scorer = goal.scorer || 'Unknown';
    const team = goal.team || '';

    const goalType = String(goal.type || '').toUpperCase();

    const typeLabel = goalType === 'PENALTY'
      ? ' (P)'
      : goalType === 'OWN'
        ? ' (OG)'
        : '';

    return `
      <div class="match-event goal-event">
        <span class="event-icon">⚽</span>
        <span class="event-minute">${esc(minute)}</span>
        <span class="event-player">${esc(scorer + typeLabel)}</span>
        <span class="event-team">${esc(team)}</span>
      </div>
    `;
  }).join('');

  // RED CARD EVENTS ONLY
  const redCards = Array.isArray(m.redCards)
    ? m.redCards
    : [];

  const redCardEvents = redCards.map(card => {
    const minute = eventMinute(card);
    const player = card.player || 'Unknown';
    const team = card.team || '';

    return `
      <div class="match-event red-card-event">
        <span class="event-icon">🟥</span>
        <span class="event-minute">${esc(minute)}</span>
        <span class="event-player">${esc(player)}</span>
        <span class="event-team">${esc(team)}</span>
      </div>
    `;
  }).join('');

  const matchEvents = goalEvents + redCardEvents;

  return `
    <article class="match match-clickable" data-match-id="${esc(m.id || '')}" tabindex="0" aria-label="${esc(`Open ${home} vs ${away} match details`)}">

      <div class="match-head">
        <span>${esc(m.competition || 'MATCH')}</span>

        <span class="${statusClass}">
          ${esc(status)}
          ${liveMinute ? ' • ' + esc(liveMinute) : ''}
        </span>
      </div>

      
<div class="match-teams">

  <button
    type="button"
    class="match-team team-profile-link match-team-button"
    data-open-team="${esc(home)}">

    ${m.homeLogo ? `
      <img
        src="${safeUrl(m.homeLogo)}"
        alt="${esc(home)}"
        class="team-logo">
    ` : ''}

    <b>${esc(home)}</b>
  </button>

  <span class="score">
    ${esc(m.score || '—')}
  </span>

  <button
    type="button"
    class="match-team team-profile-link match-team-button"
    data-open-team="${esc(away)}">

    ${m.awayLogo ? `
      <img
        src="${safeUrl(m.awayLogo)}"
        alt="${esc(away)}"
        class="team-logo">
    ` : ''}

    <b>${esc(away)}</b>
  </button>

</div>


      ${matchEvents ? `
        <div class="match-events">
          ${matchEvents}
        </div>
      ` : ''}

      <small>${esc(formatMatchDate(m.utcDate || m.date))}</small>

      <div>

    </article>
  `;
}



function renderMatches() {
  const list = $('#matchList');

  if (!list) return;

  let arr = [...allMatches];

  // OPTIONAL MATCH TYPE FILTER. By default, all statuses remain together by date.
  if (currentMatchType === 'LIVE') {
    arr = arr.filter(isLiveMatch);
  } else if (currentMatchType === 'FINISHED') {
    arr = arr.filter(isFinishedMatch);
  } else if (currentMatchType === 'UPCOMING') {
    arr = arr.filter(m =>
      !isLiveMatch(m) &&
      !isFinishedMatch(m) &&
      !isInterruptedMatch(m)
    );
  }

  // DAILY VIEW: non-season mode is restricted to the selected local calendar day.
  if (selectedDate && !currentMatchSeason) {
    arr = arr.filter(m => {
      const d = getMatchDate(m.utcDate || m.date);
      return d && dateKey(d) === selectedDate;
    });
  }

  if (!arr.length) {
    list.innerHTML = `
      <div class="empty match-empty">
        <span>⚽</span>
        <p>${currentMatchSeason
          ? 'ဤရာသီအတွက် ပြသရန်ပွဲစဉ် မရှိသေးပါ။ / No matches found for this season.'
          : 'ဤနေ့အတွက် ပွဲစဉ်မရှိသေးပါ။ / No matches for this date.'}</p>
      </div>
    `;
    return;
  }

  // Group every status (finished, live, postponed, upcoming) under its local match date.
  const byDate = new Map();

  arr.forEach(match => {
    const d = getMatchDate(match.utcDate || match.date);
    const key = d ? dateKey(d) : 'date-tbc';

    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(match);
  });

  const dateKeys = [...byDate.keys()].sort((a, b) => {
    if (a === 'date-tbc') return 1;
    if (b === 'date-tbc') return -1;
    return a.localeCompare(b);
  });

  function renderLeagueGroups(matches) {
    const groups = new Map();

    matches.forEach(match => {
      const league = match.competition || 'OTHER MATCHES';
      if (!groups.has(league)) groups.set(league, []);
      groups.get(league).push(match);
    });

    return [...groups.entries()].map(([league, leagueMatches]) => `
      <section class="match-group">
        <h3>${esc(league)}</h3>
        ${leagueMatches.map(renderMatch).join('')}
      </section>
    `).join('');
  }

  list.innerHTML = dateKeys.map(key => {
    const matches = byDate.get(key).sort((a, b) => {
      const aTime = getMatchDate(a.utcDate || a.date)?.getTime() ?? 0;
      const bTime = getMatchDate(b.utcDate || b.date)?.getTime() ?? 0;
      return aTime - bTime;
    });

    const date = key === 'date-tbc'
      ? 'DATE TO BE CONFIRMED'
      : new Date(key + 'T12:00:00').toLocaleDateString(undefined, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric'
        });

    return `
      <section class="match-day" data-match-date="${esc(key)}">
        <h2 class="match-day-heading">${esc(date)}</h2>
        ${renderLeagueGroups(matches)}
      </section>
    `;
  }).join('');
}

async function loadTeamFilterOptions() {
  const teamFilter = $('#teamFilter');

  if (!teamFilter) return;

  try {
    const response = await fetch(API_BASE + '/teams', {
      cache: 'no-store'
    });

    if (!response.ok) {
      throw new Error('Teams API: ' + response.status);
    }

    const result = await response.json();

    if (result.mode !== 'live' || !Array.isArray(result.teams)) {
      throw new Error('Invalid teams data');
    }

    const teams = [...result.teams].sort((a, b) =>
      String(a.name).localeCompare(String(b.name))
    );

    teamFilter.innerHTML =
      '<option value="">All Teams</option>' +
      teams.map(team => `
        <option value="${esc(team.id)}">
          ${esc(team.name)}
        </option>
      `).join('');

  } catch (error) {
    console.error('Team Filter:', error);
  }
}


function setupMatchFilters() {
  if (matchFiltersInitialized) return;

  const typeFilter = $('#matchTypeFilter');
  const leagueFilter = $('#leagueFilter');
  const seasonFilter = $('#seasonFilter');
  const teamFilter = $('#teamFilter');

  if (typeFilter) {
    typeFilter.addEventListener('change', () => {
      currentMatchType = typeFilter.value;
      loadMatches(API_BASE);
    });
  }

  if (leagueFilter) {
    leagueFilter.addEventListener('change', () => {
      currentMatchLeague = leagueFilter.value;
      currentMatchTeam = '';

      if (teamFilter) teamFilter.value = '';

      currentMatchSeason = '';

      if (seasonFilter) seasonFilter.value = '';

      loadMatches(API_BASE);
    });
  }

  if (seasonFilter) {
    seasonFilter.addEventListener('change', () => {
      if (!currentMatchLeague) {
        seasonFilter.value = '';
        currentMatchSeason = '';
        alert('Please select a league first.');
        return;
      }

      currentMatchSeason = seasonFilter.value;
      loadMatches(API_BASE);
    });
  }

  if (teamFilter) {
    teamFilter.addEventListener('change', () => {
      currentMatchTeam = teamFilter.value;

      if (currentMatchTeam) {
        currentMatchLeague = '';
        currentMatchSeason = '';

        if (leagueFilter) leagueFilter.value = '';
        if (seasonFilter) seasonFilter.value = '';
      }

      loadMatches(API_BASE);
    });
  }

  matchFiltersInitialized = true;
}



async function loadMatches(base) {
  const url = new URL(base + '/matches');

  // FULL SEASON: do not send selected date
  if (!currentMatchSeason && selectedDate) {
    url.searchParams.set('date', selectedDate);
  }

  // LEAGUE FILTER
  if (currentMatchLeague && !currentMatchTeam) {
    url.searchParams.set('competition', currentMatchLeague);
  }

  // FULL SEASON FILTER
  if (currentMatchSeason) {
    url.searchParams.set('season', currentMatchSeason);
  }

  // TEAM FILTER
  if (currentMatchTeam) {
    url.searchParams.set('teamId', currentMatchTeam);
  }

  // DEVICE TIMEZONE OFFSET
  url.searchParams.set(
    'timezoneOffset',
    String(new Date().getTimezoneOffset())
  );

  const r = await fetch(url.toString(), {
    cache: 'no-store'
  });

  if (!r.ok) {
    throw Error('Matches API: ' + r.status);
  }

  const j = await r.json();

  if (j.mode === 'error') {
    throw Error(j.error || 'Matches API error');
  }

  allMatches = Array.isArray(j.matches) ? j.matches : [];

  renderMatches();
}



/* =========================================
   LEAGUE TABLE
========================================= */


async function loadTable(base) {
  const league =
    $('.league-tab.active')?.dataset.league || 'PL';

  const r = await fetch(
    base + '/standings?league=' + encodeURIComponent(league),
    { cache: 'no-store' }
  );

  if (!r.ok) {
    const errorText = await r.text();

    throw Error(
      'Standings API: ' +
      r.status +
      ' - ' +
      errorText
    );
  }

  const j = await r.json();

  if (j.mode !== 'live') {
    currentStandings = [];
    currentLeague = league;

    throw Error(
      j.mode === 'demo'
        ? 'Standings API returned demo data; live standings are unavailable.'
        : 'Standings API did not return live data.'
    );
  }

  const rows = Array.isArray(j.table) ? j.table : [];

  currentStandings = rows;
  currentLeague = league;

  if (!rows.length) {
    $('#tableWrap').innerHTML =
      '<div class="empty">No league table data.</div>';
    return;
  }

  $('#tableWrap').innerHTML = `
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>TEAM</th>
          <th>P</th>
          <th>W</th>
          <th>D</th>
          <th>L</th>
          <th>GF</th>
          <th>GA</th>
          <th>GD</th>
          <th>PTS</th>
        </tr>
      </thead>

      <tbody>
        ${rows.map(x => `
          <tr>
            <td>${esc(x.position)}</td>

            <td>
              <button
                class="team-profile-link"
                data-open-team="${esc(x.team)}">
                ${esc(x.team)}
              </button>
            </td>

            <td>${esc(x.played)}</td>
            <td>${esc(x.won)}</td>
            <td>${esc(x.drawn)}</td>
            <td>${esc(x.lost)}</td>
            <td>${esc(x.goalsFor)}</td>
            <td>${esc(x.goalsAgainst)}</td>
            <td>${esc(x.goalDifference)}</td>
            <td><b>${esc(x.points)}</b></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}


/* =========================================
   API CONNECTION
========================================= */




async function loadLive() {
  setupMatchFilters();
  setupFollowingTabs();
  loadTeamFilterOptions();

$('#matchList').innerHTML =
    '<div class="empty">ပွဲစဉ်များ ရယူနေသည်... / Loading fixtures...</div>';

  $('#tableWrap').innerHTML =
    '<div class="empty">အမှတ်ပေးဇယား ရယူနေသည်... / Loading table...</div>';

  $('#apiDot').classList.remove('ok');
  $('#apiStatus').textContent = 'CHECKING API...';
  $('#dataMode').textContent = 'CHECKING';

  try {
    const r = await fetch(API_BASE + '/health', {
      cache: 'no-store'
    });

    if (!r.ok) {
      throw Error('Health API error: ' + r.status);
    }

    const h = await r.json();

    if (h.mode !== 'live') {
      throw Error('API is not live');
    }

    const results = await Promise.allSettled([
      loadMatches(API_BASE),
      loadTable(API_BASE)
    ]);

    const matchesOK = results[0].status === 'fulfilled';
    const tableOK = results[1].status === 'fulfilled';

    if (matchesOK && tableOK) {
      $('#apiDot').classList.add('ok');
      $('#apiStatus').textContent =
        t('Live Data ချိတ်ဆက်ထားသည်', 'LIVE DATA CONNECTED');
      $('#dataMode').textContent = 'LIVE';

    } else {
      $('#apiDot').classList.remove('ok');
      $('#apiStatus').textContent = 'PARTIAL API ERROR';
      $('#dataMode').textContent = 'PARTIAL';

      if (!matchesOK) {
        const error = results[0].reason;

        $('#matchList').innerHTML =
          '<div class="empty">' +
          esc(isOfflineError(error)
            ? offlineMessage()
            : 'Fixtures unavailable. Please try again.') +
          '</div>';
      }

      if (!tableOK) {
        const error = results[1].reason;

        $('#tableWrap').innerHTML =
          '<div class="empty">' +
          esc(isOfflineError(error)
            ? offlineMessage()
            : 'Standings unavailable. Please try again.') +
          '</div>';
      }
    }

  } catch (e) {
    console.error('API connection error:', e);

    $('#apiDot').classList.remove('ok');

    if (isOfflineError(e)) {
      $('#apiStatus').textContent = 'OFFLINE';
      $('#dataMode').textContent = 'OFFLINE';

      $('#matchList').innerHTML =
        '<div class="empty">' + esc(offlineMessage()) + '</div>';

      $('#tableWrap').innerHTML =
        '<div class="empty">' + esc(offlineMessage()) + '</div>';

    } else {
      $('#apiStatus').textContent = 'API CONNECTION ERROR';
      $('#dataMode').textContent = 'ERROR';

      $('#matchList').innerHTML =
        '<div class="empty">Fixtures unavailable. Please try again.</div>';

      $('#tableWrap').innerHTML =
        '<div class="empty">Standings unavailable. Please try again.</div>';
    }
  }

  stamp();
}


/* =========================================
   AUTO REFRESH
========================================= */

async function autoRefreshScores() {
  if (scoreRefreshBusy) return;

  scoreRefreshBusy = true;

  try {
    await loadMatches(API_BASE);

    console.log('FOOTBALL WORLD: SCORES UPDATED');

  } catch (e) {
    console.error('Score refresh error:', e);

  } finally {
    scoreRefreshBusy = false;
  }
}

setInterval(() => {
  if (!document.hidden) {
    autoRefreshScores();
  }
}, 60000);



/* =========================================
   FOLLOWING TABS
========================================= */

let followingTabsInitialized = false;


function setupFollowingTabs() {
  if (followingTabsInitialized) return;

  const tabs = document.querySelectorAll(
    '[data-following-tab]'
  );

  const teamsPanel = $('#followingTeamsPanel');
  const playersPanel = $('#followingPlayersPanel');

  if (!tabs.length || !teamsPanel || !playersPanel) {
    return;
  }

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const selected = tab.dataset.followingTab;

      tabs.forEach(item => {
        item.classList.toggle(
          'active',
          item === tab
        );
      });

      teamsPanel.hidden = selected !== 'teams';
      playersPanel.hidden = selected !== 'players';

      if (selected === 'teams') {
        renderFollowing();
      }

      if (selected === 'players') {
        renderPlayerFollowing();
      }
    });
  });

  followingTabsInitialized = true;
}


/* =========================================
   FOLLOWING TEAMS
========================================= */

function saveFollowing() {
  localStorage.setItem(
    'fw-following',
    JSON.stringify(followedTeams)
  );
}


function toggleFollowing(team) {
  team = String(team).trim();

  if (!team || team === 'TBC') return;

  const index = followedTeams.findIndex(
    x => x.toLowerCase() === team.toLowerCase()
  );

  if (index >= 0) {
    followedTeams.splice(index, 1);
  } else {
    followedTeams.push(team);
  }

  saveFollowing();

  renderMatches();
renderFollowing();

if (activeTeamProfile) {
  renderTeamProfileFollow(activeTeamProfile);
}
}

function renderFollowing() {
  const container = $('#following .feature-placeholder');

  if (!container) return;

  if (!followedTeams.length) {
    container.innerHTML = `
      <div class="feature-icon">⭐</div>

      <h3>
        ${t('သင်နှစ်သက်သော အသင်းများ', 'Your Favourite Teams')}
      </h3>

      <p>
        ${t(
       'အသင်းတစ်သင်းရဲ့ Profile ထဲဝင်ပြီး Follow လုပ်နိုင်ပါတယ်။',
          'Open a Team Profile to follow your favourite teams.'
        )}
      </p>
    `;

    return;
  }

  container.innerHTML = `
    <div class="feature-icon">⭐</div>

    <h3>
      ${t('Follow လုပ်ထားသော အသင်းများ', 'Your Following Teams')}
    </h3>

    <div class="following-list">
      ${followedTeams.map(team => `
        <div class="following-team">

          <button
            class="team-profile-link"
            data-open-team="${esc(team)}">
            ⚽ ${esc(team)}
            <span>›</span>
          </button>

          <button
            class="save"
            data-unfollow="${esc(team)}">
            ${t('မလိုက်တော့ပါ', 'Unfollow')}
          </button>

        </div>
      `).join('')}
    </div>
  `;
}

/* =========================================
   TEAM PROFILE
========================================= */

function renderTeamProfileFollow(team) {

  const nameEl = $('#teamProfileName');

  if (!nameEl) return;

  let wrap = $('#teamProfileFollowWrap');

  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'teamProfileFollowWrap';

    nameEl.insertAdjacentElement('afterend', wrap);
  }

  wrap.innerHTML = `
    <button
      type="button"
      class="save"
      data-follow="${esc(team)}">

      ${isFollowed(team)
        ? '★ Following'
        : '+ Follow'}

    </button>
  `;
}

async function openTeamProfile(team) {

  const followingSection = $('#following');
  const profileSection = $('#teamProfile');

  if (!followingSection || !profileSection) return;

  const teamName = String(team || '').trim();

  activeTeamProfile = teamName;

$('#teamProfileName').textContent = teamName;

renderTeamProfileFollow(teamName);

  $('#teamProfileInfo').textContent =
    'FOOTBALL WORLD • Team Profile';

  const normalize = value =>
    String(value || '').trim().toLowerCase();
// TEAM PROFILE API CONNECTION

const teamLogo = $('#teamProfileLogo');

try {

  // LOAD TEAM DIRECTORY
  if (!openTeamProfile.teamDirectory) {

    const response = await fetch(
      `${API_BASE}/teams`
    );

    const result = await response.json();

    if (!response.ok || result.mode !== 'live') {
      throw new Error('Could not load teams');
    }

    openTeamProfile.teamDirectory =
      result.teams || [];
  }

  // FIND TEAM ID
  const cleanName = value =>
  normalize(value).replace(/\s+fc$/i, '');


const teamData = openTeamProfile.teamDirectory.find(x => {
  const names = [
    x.name,
    x.shortName,
    x.tla
  ].map(value => normalize(value));

  const selectedName = normalize(teamName);

  return names.includes(selectedName) ||
    names.some(name =>
      name.replace(/\s+fc$/i, '') ===
      selectedName.replace(/\s+fc$/i, '')
    );
});


  if (!teamData) {
    throw new Error('Team not found');
  }

  // LOAD FULL TEAM PROFILE
  const response = await fetch(
    `${API_BASE}/team/${teamData.id}`
  );

  const result = await response.json();

  if (!response.ok || result.mode !== 'live') {
    throw new Error('Could not load team profile');
  }

  const profile = result.team;

  // TEAM LOGO
  if (teamLogo) {
    teamLogo.src = safeUrl(
      profile.crest || teamData.crest
    );
    teamLogo.hidden = false;
  }

  // TEAM INFORMATION
  $('#teamProfileInfo').innerHTML = `
    <p>Founded: ${esc(profile.founded || 'N/A')}</p>
    <p>Stadium: ${esc(profile.venue || 'N/A')}</p>
    <p>Manager: ${esc(profile.coach || 'N/A')}</p>
    <p>Club Colors: ${esc(profile.clubColors || 'N/A')}</p>
  `;

} catch (error) {

  console.error('Team Profile:', error);

  if (teamLogo) {
    teamLogo.hidden = true;
  }

  $('#teamProfileInfo').textContent =
    'Error: ' + error.message;
}
  // TEAM MATCHES
  const teamMatches = allMatches.filter(m =>
    normalize(m.home) === normalize(teamName) ||
    normalize(m.away) === normalize(teamName)
  );

  const pastMatches = teamMatches.filter(isFinishedMatch);

  const upcomingMatches = teamMatches.filter(m =>
    !isFinishedMatch(m)
  );

  // UPCOMING FIXTURES
  $('#teamUpcomingMatches').innerHTML =
    upcomingMatches.length
      ? upcomingMatches.map(renderMatch).join('')
      : '<p>No upcoming fixtures available.</p>';

  // PAST RESULTS
  $('#teamPastResults').innerHTML =
    pastMatches.length
      ? pastMatches.map(renderMatch).join('')
      : '<p>No past results available.</p>';

  // LEAGUE POSITION
  const standing = currentStandings.find(x =>
    normalize(x.team) === normalize(teamName)
  );

  $('#teamLeaguePosition').innerHTML =
    standing
      ? `
        <strong>${esc(teamName)}</strong>
        <p>
          Position: ${esc(standing.position)} |
          Points: ${esc(standing.points)}
        </p>
        <p>League: ${esc(currentLeague)}</p>
      `
      : '<p>League position is not available in the currently selected league.</p>';

  // TEAM NEWS
  const teamStories = stories.filter(s => {
    const content = [
      s.title,
      s.my,
      s.desc,
      s.description
    ].join(' ');

    return normalize(content).includes(normalize(teamName));
  });

  $('#teamNews').innerHTML =
    teamStories.length
      ? teamStories.slice(0, 5).map(s => `
          <div class="team-news-item">
            <strong>${esc(s.title || s.my || 'Football News')}</strong>
            <p>${esc(s.desc || s.description || '')}</p>
          </div>
        `).join('')
      : '<p>No matching team news available.</p>';

  followingSection.hidden = true;
  profileSection.hidden = false;

  profileSection.scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}


// CLOSE TEAM PROFILE
function closeTeamProfile() {

  $('#teamProfile').hidden = true;
  $('#following').hidden = false;

  $('#following').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });

}
/* =========================================
   PLAYER FOLLOWING
========================================= */

function saveFollowingPlayers() {
  localStorage.setItem(
    'fw-following-players',
    JSON.stringify(followedPlayers)
  );
}

function togglePlayerFollowing(player) {
  player = String(player).trim();

  if (!player || player === 'TBC') return;

  const index = followedPlayers.findIndex(
    x => x.toLowerCase() === player.toLowerCase()
  );

  if (index >= 0) {
    followedPlayers.splice(index, 1);
  } else {
    followedPlayers.push(player);
  }

  saveFollowingPlayers();
  renderPlayerFollowing();
}

function renderPlayerFollowing() {
  const container = $('#playerFollowingList');

  if (!container) return;

  if (!followedPlayers.length) {
    container.innerHTML = `
      <div class="feature-icon">⚽</div>

      <h3>
        ${t('ကစားသမား မရွေးချယ်ရသေးပါ', 'No Players Followed Yet')}
      </h3>

      <p>
        ${t(
          'နှစ်သက်သော ကစားသမားများကို Follow လုပ်နိုင်ပါမယ်။',
          'Follow your favourite football players.'
        )}
      </p>
    `;

    return;
  }

  container.innerHTML = `
    <div class="feature-icon">⚽</div>

    <h3>
      ${t('Follow လုပ်ထားသော ကစားသမားများ', 'Your Favourite Players')}
    </h3>

    <div class="following-list">
      ${followedPlayers.map(player => `
        <div class="following-team">
          <strong>${esc(player)}</strong>

          <button
            class="save"
            data-unfollow-player="${esc(player)}">
            ${t('မလိုက်တော့ပါ', 'Unfollow')}
          </button>
        </div>
      `).join('')}
    </div>
  `;
}


/* =========================================
   SAVED STORIES
========================================= */

function renderSaved() {
  const list = $('#savedList');

  if (!list) return;

  list.innerHTML = saved.length
    ? saved.map(s => card(s)).join('')
    : '<div class="empty">သိမ်းထားသောသတင်း မရှိသေးပါ။ / No saved stories yet.</div>';
}


function toggleSaved(id) {
  const story = stories.find(
    s => String(s.id) === String(id)
  );

  const index = saved.findIndex(
    s => String(s.id) === String(id)
  );

  if (index >= 0) {
    saved.splice(index, 1);

  } else if (story) {
    saved.push(story);

  } else {
    return;
  }

  localStorage.setItem(
    'mir-saved',
    JSON.stringify(saved)
  );

  renderStories();
  renderSaved();
}



/* =========================================
   BOTTOM NAVIGATION
   FOOTBALL WORLD
========================================= */

const navItems = document.querySelectorAll('.nav-item');

function setActiveNav(id) {
  navItems.forEach(item => {
    const isActive = item.getAttribute('href') === '#' + id;

    item.classList.toggle('active', isActive);
  });
}

// Navigation Click
navItems.forEach(item => {

  item.addEventListener('click', () => {

    const targetId = item.getAttribute('href').slice(1);

    const target = document.getElementById(targetId);

    if (!target) return;

    setActiveNav(targetId);

  });

});

// Automatic Active Navigation on Scroll
if ('IntersectionObserver' in window) {

  const navObserver = new IntersectionObserver(entries => {

    const visible = entries
      .filter(entry => entry.isIntersecting)
      .sort((a, b) =>
        b.intersectionRatio - a.intersectionRatio
      );

    if (visible.length) {
      setActiveNav(visible[0].target.id);
    }

  }, {
    root: null,
    rootMargin: '-15% 0px -55% 0px',
    threshold: [0, 0.1, 0.25, 0.5]
  });

  navItems.forEach(item => {

    const id = item.getAttribute('href').slice(1);
    const section = document.getElementById(id);

    if (section) {
      navObserver.observe(section);
    }

  });

}
/* =========================================
   MATCH DETAILS
========================================= */

function ensureMatchDetailsModal() {
  let modal = $('#matchDetailsModal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'matchDetailsModal';
  modal.className = 'match-details-modal';
  modal.hidden = true;
  modal.innerHTML = `
    <div class="match-details-backdrop" data-close-match-details></div>
    <section class="match-details-dialog" role="dialog" aria-modal="true" aria-labelledby="matchDetailsTitle">
      <header class="match-details-header">
        <div>
          <small>FOOTBALL WORLD</small>
          <h2 id="matchDetailsTitle">Match Details</h2>
        </div>
        <button type="button" class="match-details-close" data-close-match-details aria-label="Close match details">×</button>
      </header>
      <div id="matchDetailsBody" class="match-details-body">
        <p class="empty">Loading match details...</p>
      </div>
    </section>
  `;

  document.body.appendChild(modal);
  modal.addEventListener('click', event => {
    if (event.target.closest('[data-close-match-details]')) {
      closeMatchDetails();
    }
  });

  return modal;
}

function closeMatchDetails() {
  const modal = $('#matchDetailsModal');
  if (modal) modal.hidden = true;
}

function renderMatchDetailEvents(events, kind) {
  if (!events.length) {
    return '<p class="match-detail-empty">No event records were returned by the data provider.</p>';
  }

  return events.map(event => {
    const minute = event.minute == null
      ? '—'
      : `${event.minute}${event.injuryTime ? '+' + event.injuryTime : ''}′`;
    const player = event.scorer || event.player || 'Unknown player';
    const team = event.team || '';
    const type = String(event.type || event.card || '').toUpperCase();
    const icon = kind === 'goal'
      ? '⚽'
      : type === 'YELLOW'
        ? '🟨'
        : type === 'YELLOW_RED'
          ? '🟨🟥'
          : type === 'RED'
            ? '🟥'
            : '⚪';
    const suffix = kind === 'goal'
      ? (type === 'PENALTY' ? ' (P)' : type === 'OWN' ? ' (OG)' : '')
      : '';
    const assist = kind === 'goal' && event.assist
      ? `<small class="match-detail-assist">Assist: ${esc(event.assist)}</small>`
      : '';

    return `
      <div class="match-detail-event">
        <span class="match-detail-event-icon">${icon}</span>
        <span class="match-detail-minute">${esc(minute)}</span>
        <span class="match-detail-player">${esc(player + suffix)}${assist}</span>
        <span class="match-detail-event-team">${esc(team)}</span>
      </div>
    `;
  }).join('');
}

async function openMatchDetails(matchId) {
  if (!/^\d+$/.test(String(matchId || ''))) return;

  const modal = ensureMatchDetailsModal();
  const body = $('#matchDetailsBody');
  const title = $('#matchDetailsTitle');

  modal.hidden = false;
  title.textContent = 'Match Details';
  body.innerHTML = '<p class="empty">Loading match details...</p>';

  try {
    const response = await fetch(
      `${API_BASE}/matches/${encodeURIComponent(matchId)}`,
      { cache: 'no-store' }
    );
    const payload = await response.json();

    if (!response.ok || payload.mode !== 'live' || !payload.match) {
      throw new Error(payload.error || 'Match details are unavailable.');
    }

    const match = payload.match;
    const fullTime = match.score?.fullTime || {};
    const halfTime = match.score?.halfTime || {};
    const hasFullTime = fullTime.home != null && fullTime.away != null;
    const hasHalfTime = halfTime.home != null && halfTime.away != null;
    const score = hasFullTime
      ? `${fullTime.home} - ${fullTime.away}`
      : hasHalfTime
        ? `${halfTime.home} - ${halfTime.away}`
        : '—';
    const halfTimeText = hasHalfTime
      ? `${halfTime.home} - ${halfTime.away}`
      : 'Not available';
    const goals = Array.isArray(match.goals) ? match.goals : [];
    const bookings = Array.isArray(match.bookings) ? match.bookings : [];
    const referees = Array.isArray(match.referees) ? match.referees : [];
    const eventSort = (a, b) =>
      (a.minute ?? 999) - (b.minute ?? 999) ||
      (a.injuryTime ?? 0) - (b.injuryTime ?? 0);
    goals.sort(eventSort);
    bookings.sort(eventSort);

    const kickoff = match.utcDate
      ? new Date(match.utcDate).toLocaleString()
      : 'Date unavailable';

    title.textContent = `${match.home} vs ${match.away}`;

    body.innerHTML = `
      <div class="match-detail-scoreboard">
        <p class="match-detail-competition">${esc(match.competition || 'Competition')}${match.matchday ? ' · Matchday ' + esc(match.matchday) : ''}</p>
        <div class="match-detail-teams">
          <div class="match-detail-team">
            ${match.homeLogo ? `<img src="${safeUrl(match.homeLogo)}" alt="">` : ''}
            <strong>${esc(match.home || 'TBC')}</strong>
          </div>
          <strong class="match-detail-score">${esc(score)}</strong>
          <div class="match-detail-team">
            ${match.awayLogo ? `<img src="${safeUrl(match.awayLogo)}" alt="">` : ''}
            <strong>${esc(match.away || 'TBC')}</strong>
          </div>
        </div>
        <p class="match-detail-status">${esc(match.status || 'UNKNOWN')} · ${esc(kickoff)}</p>
        <p class="match-detail-halftime">Half-time: ${esc(halfTimeText)}</p>
      </div>

      <section class="match-detail-section">
        <h3>Goals</h3>
        ${renderMatchDetailEvents(goals, 'goal')}
      </section>

      <section class="match-detail-section">
        <h3>Cards</h3>
        <div class="match-detail-card-legend"><span>🟨 Yellow</span><span>🟥 Red</span><span>🟨🟥 Second yellow / red</span></div>
        ${renderMatchDetailEvents(bookings, 'card')}
      </section>

      <section class="match-detail-section">
        <h3>Officials</h3>
        ${referees.length
          ? referees.map(referee => `<p class="match-detail-official">${esc(referee.type || 'Official')}: ${esc(referee.name || 'Name unavailable')}${referee.nationality ? ' · ' + esc(referee.nationality) : ''}</p>`).join('')
          : '<p class="match-detail-empty">Official information is not available.</p>'}
      </section>

      <p class="match-detail-source">Source: football-data.org · ${payload.cacheHit ? 'Cached' : 'Live response'}</p>
    `;

  } catch (error) {
    console.error('Match details:', error);
    body.innerHTML = `
      <div class="empty">
        <p>Match details could not be loaded.</p>
        <p>${esc(error.message || 'Please try again later.')}</p>
      </div>
    `;
  }
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeMatchDetails();
    return;
  }

  const card = event.target.closest?.('.match-clickable[data-match-id]');
  if (
    card &&
    (event.key === 'Enter' || event.key === ' ') &&
    !event.target.closest('button,a')
  ) {
    event.preventDefault();
    openMatchDetails(card.dataset.matchId);
  }
});


/* =========================================
   MAIN CLICK HANDLER
========================================= */

document.addEventListener('click', e => {

  // OPEN MATCH DETAILS. Team buttons inside a match card keep their own action.
  const matchCard = e.target.closest('[data-match-id]');
  if (
    matchCard &&
    matchCard.dataset.matchId &&
    !e.target.closest('button,a,[data-open-team]')
  ) {
    openMatchDetails(matchCard.dataset.matchId);
    return;
  }

  // OPEN TEAM PROFILE
  const teamProfileBtn =
    e.target.closest('[data-open-team]');

  if (teamProfileBtn) {
    openTeamProfile(teamProfileBtn.dataset.openTeam);
    return;
  }

  // CLOSE TEAM PROFILE
  const closeTeamBtn =
    e.target.closest('[data-close-team]');

  if (closeTeamBtn) {
    closeTeamProfile();
    return;
  }

  // SAVE NEWS
  const saveBtn = e.target.closest('[data-save]');

  if (saveBtn) {
    toggleSaved(saveBtn.dataset.save);
    return;
  }

  // FOLLOW TEAM
  const followBtn = e.target.closest('[data-follow]');

  if (followBtn) {
    toggleFollowing(followBtn.dataset.follow);
    return;
  }

  // UNFOLLOW TEAM
  const unfollowBtn = e.target.closest('[data-unfollow]');

  if (unfollowBtn) {
    toggleFollowing(unfollowBtn.dataset.unfollow);
    return;
  }

  // UNFOLLOW PLAYER
  const unfollowPlayerBtn =
    e.target.closest('[data-unfollow-player]');

  if (unfollowPlayerBtn) {
    togglePlayerFollowing(
      unfollowPlayerBtn.dataset.unfollowPlayer
    );
    return;
  }

});
/* =========================================
   LEAGUE TABS
========================================= */

document.querySelectorAll('.league-tab').forEach(tab => {

  tab.addEventListener('click', async () => {

    document.querySelectorAll('.league-tab').forEach(item => {
      item.classList.remove('active');
    });

    tab.classList.add('active');

    $('#tableWrap').innerHTML =
      '<div class="empty">Loading league table...</div>';

    try {
      await loadTable(API_BASE);

    } catch (e) {
      console.error(e);

      $('#tableWrap').innerHTML =
        '<div class="empty">Could not load league table.</div>';
    }

  });

});


/* =========================================
   REFRESH BUTTON
========================================= */

if ($('#refreshBtn')) {
  $('#refreshBtn').addEventListener('click', () => {
    loadLive();
    loadOfficialNews();
  });
}


/* =========================================
   NOTIFICATIONS
========================================= */

if ($('#notifyBtn')) {
  $('#notifyBtn').addEventListener('click', async () => {

    if (!('Notification' in window)) {
      alert('Browser notifications are not supported.');
      return;
    }

    const permission = await Notification.requestPermission();

    alert(
      permission === 'granted'
        ? 'Permission granted. Notifications can be added in a future update.'
        : 'Notification permission not granted.'
    );

  });
}


/* =========================================
   PWA INSTALL
========================================= */

let installPrompt = null;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();

  installPrompt = e;

  $('#installBtn')?.classList.remove('hidden');
});

if ($('#installBtn')) {
  $('#installBtn').addEventListener('click', async () => {

    if (!installPrompt) return;

    installPrompt.prompt();

    await installPrompt.userChoice;

    installPrompt = null;

    $('#installBtn').classList.add('hidden');
  });
}


/* =========================================
   SERVICE WORKER
========================================= */

if (
  'serviceWorker' in navigator &&
  location.protocol.startsWith('http')
) {
  navigator.serviceWorker
    .register('./sw.js')
    .catch(e => console.error('Service Worker:', e));
}


/* =========================================
   APP STARTUP
========================================= */


setLang(lang);
renderStories();
renderSaved();
renderFollowing();
renderPlayerFollowing();

updateDateLabel();
renderDateStrip();
localClock();

loadLive();
loadOfficialNews();

window.addEventListener('online', () => {
  console.log('FOOTBALL WORLD: Internet restored');

  loadLive();
  loadOfficialNews();
});

window.addEventListener('offline', () => {
  $('#apiDot')?.classList.remove('ok');

  if ($('#apiStatus')) {
    $('#apiStatus').textContent = 'OFFLINE';
  }

  if ($('#dataMode')) {
    $('#dataMode').textContent = 'OFFLINE';
  }
});

console.log('FOOTBALL WORLD APP STARTED' );

