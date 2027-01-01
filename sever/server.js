
require("dotenv").config();
const crypto = require("crypto");
const KICKOFF_API_KEY = process.env.KICKOFF_API_KEY;
const express = require("express");
const cors = require("cors");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const app = express();

app.use(cors());
app.use(express.json());

const ADMIN_DIAGNOSTIC_TOKEN = process.env.ADMIN_DIAGNOSTIC_TOKEN;

// Protect diagnostic and registry endpoints. Fail closed if token is unset.
app.use((req, res, next) => {
  const isDiagnostic =
    /^\/api\/(?:test-|phase1-|registry\/)/.test(req.path);

  if (!isDiagnostic) return next();

  if (!ADMIN_DIAGNOSTIC_TOKEN) {
    return res.status(503).json({
      ok: false,
      error: "Diagnostic access is disabled"
    });
  }

  const suppliedToken = req.get("x-admin-token") || "";
  const expected = Buffer.from(ADMIN_DIAGNOSTIC_TOKEN);
  const supplied = Buffer.from(suppliedToken);

  if (
    supplied.length !== expected.length ||
    !crypto.timingSafeEqual(supplied, expected)
  ) {
    return res.status(401).json({
      ok: false,
      error: "Unauthorized"
    });
  }

  next();
});

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

const supabase =
  SUPABASE_URL && SUPABASE_SECRET_KEY
    ? createClient(
        SUPABASE_URL,
        SUPABASE_SECRET_KEY,
        {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false
          }
        }
      )
    : null;
const TOKEN = process.env.FOOTBALL_DATA_TOKEN;
const API_FOOTBALL_KEY = process.env.API_FOOTBALL_KEY;
const API_NINJAS_KEY = process.env.API_NINJAS_KEY;
const NEWS_FEEDS = [
  {
    name: "BBC Sport",
    url: "https://feeds.bbci.co.uk/sport/football/rss.xml"
  },
  {
    name: "Sky Sports",
    url: "https://www.skysports.com/rss/11095"
  }
];

// API-FOOTBALL CONNECTION TEST
app.get("/api/test-football-api", async (req, res) => {
  try {
    if (!API_FOOTBALL_KEY) {
      return res.status(500).json({
        ok: false,
        message: "API_FOOTBALL_KEY is missing"
      });
    }

    const response = await fetch(
      "https://v3.football.api-sports.io/status",
      {
        headers: {
          "x-apisports-key": API_FOOTBALL_KEY
        }
      }
    );

    const data = await response.json();

    res.status(response.status).json({
      ok: response.ok,
      provider: "API-Football",
      response: data
    });

  } catch (error) {
    res.status(500).json({
      ok: false,
      message: error.message
    });
  }
});

// API-FOOTBALL LIVE MATCH TEST
app.get("/api/test-live-football-api", async (req, res) => {
  try {
    if (!API_FOOTBALL_KEY) {
      return res.status(500).json({
        ok: false,
        message: "API_FOOTBALL_KEY is missing"
      });
    }

    const response = await fetch(
      "https://v3.football.api-sports.io/fixtures?live=all",
      {
        headers: {
          "x-apisports-key": API_FOOTBALL_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json();

    const hasErrors =
      data.errors &&
      Object.keys(data.errors).length > 0;

    res.status(response.status).json({
      ok: response.ok && !hasErrors,
      provider: "API-Football",
      totalLiveMatches: data.results ?? 0,
      errors: data.errors || [],
      matches: (data.response || [])
        .slice(0, 10)
        .map(item => ({
          id: item.fixture?.id,
          league: item.league?.name || "Unknown",
          country: item.league?.country || "",
          home: item.teams?.home?.name || "TBC",
          away: item.teams?.away?.name || "TBC",
          score:
            `${item.goals?.home ?? 0} - ${item.goals?.away ?? 0}`,
          status: item.fixture?.status?.short || "",
          statusText: item.fixture?.status?.long || "",
          minute: item.fixture?.status?.elapsed ?? null,
          date: item.fixture?.date || ""
        }))
    });

  } catch (error) {
    res.status(500).json({
      ok: false,
      provider: "API-Football",
      message: error.message
    });
  }
});

// API-FOOTBALL SEARCH / FIXTURE FILTER DIAGNOSTICS
// Protected by the ADMIN_DIAGNOSTIC_TOKEN middleware above.
// This endpoint is read-only and intended only for controlled provider verification.
app.get("/api/test-football-search", async (req, res) => {
  try {
    if (!API_FOOTBALL_KEY) {
      return res.status(503).json({
        ok: false,
        provider: "API-Football",
        error: "API_FOOTBALL_KEY is missing"
      });
    }

    const type = String(req.query.type || "").trim().toLowerCase();
    const q = String(req.query.q || "").trim();
    const allowedTypes = new Set(["teams", "leagues", "players", "fixtures"]);

    if (!allowedTypes.has(type)) {
      return res.status(400).json({
        ok: false,
        error: "type must be teams, leagues, players, or fixtures"
      });
    }

    const params = new URLSearchParams();
    let endpoint = "";
    let minimumLength = 0;

    if (type === "teams") {
      minimumLength = 3;
      endpoint = "/teams";
      if (q.length < minimumLength) {
        return res.status(400).json({
          ok: false,
          error: "Team search requires q with at least 3 characters"
        });
      }
      params.set("search", q);
    } else if (type === "leagues") {
      minimumLength = 3;
      endpoint = "/leagues";
      if (q.length < minimumLength) {
        return res.status(400).json({
          ok: false,
          error: "League search requires q with at least 3 characters"
        });
      }
      params.set("search", q);
    } else if (type === "players") {
      minimumLength = 4;
      endpoint = "/players/profiles";
      if (q.length < minimumLength) {
        return res.status(400).json({
          ok: false,
          error: "Player profile search requires q with at least 4 characters"
        });
      }
      params.set("search", q);
      params.set("page", "1");
    } else {
      endpoint = "/fixtures";
      const team = String(req.query.team || "").trim();
      const league = String(req.query.league || "").trim();
      const date = String(req.query.date || "").trim();
      const season = String(req.query.season || "").trim();

      if (!team && !league && !date) {
        return res.status(400).json({
          ok: false,
          error: "Fixture lookup requires at least one of team, league, or date"
        });
      }
      if (team && !/^\d+$/.test(team)) {
        return res.status(400).json({ ok: false, error: "team must be a numeric provider ID" });
      }
      if (league && !/^\d+$/.test(league)) {
        return res.status(400).json({ ok: false, error: "league must be a numeric provider ID" });
      }
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ ok: false, error: "date must use YYYY-MM-DD" });
      }
      if (season && !/^\d{4}$/.test(season)) {
        return res.status(400).json({ ok: false, error: "season must use YYYY" });
      }

      if (team) params.set("team", team);
      if (league) params.set("league", league);
      if (date) params.set("date", date);
      if (season) params.set("season", season);
      params.set("page", "1");
    }

    const response = await fetch(
      "https://v3.football.api-sports.io" + endpoint + "?" + params.toString(),
      {
        headers: { "x-apisports-key": API_FOOTBALL_KEY },
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json();
    const hasErrors = data.errors && Object.keys(data.errors).length > 0;

    res.status(response.status).json({
      ok: response.ok && !hasErrors,
      provider: "API-Football",
      test: type,
      request: {
        endpoint,
        parameters: Object.fromEntries(params.entries())
      },
      quota: {
        requestsLimit: response.headers.get("x-ratelimit-requests-limit"),
        requestsRemaining: response.headers.get("x-ratelimit-requests-remaining"),
        rateLimitLimit: response.headers.get("x-ratelimit-limit"),
        rateLimitRemaining: response.headers.get("x-ratelimit-remaining")
      },
      results: data.results ?? 0,
      paging: data.paging || null,
      errors: data.errors || [],
      sample: (Array.isArray(data.response) ? data.response : [])
        .slice(0, 5)
        .map(item => {
          if (type === "teams") {
            return {
              id: item.team?.id ?? null,
              name: item.team?.name || "",
              country: item.team?.country || "",
              logo: item.team?.logo || ""
            };
          }
          if (type === "leagues") {
            return {
              id: item.league?.id ?? null,
              name: item.league?.name || "",
              country: item.country?.name || "",
              seasons: (item.seasons || []).map(season => season.year).slice(-3)
            };
          }
          if (type === "players") {
            return {
              id: item.player?.id ?? null,
              name: item.player?.name || "",
              nationality: item.player?.nationality || "",
              position: item.player?.position || "",
              photo: item.player?.photo || ""
            };
          }
          return {
            id: item.fixture?.id ?? null,
            date: item.fixture?.date || "",
            status: item.fixture?.status?.short || "",
            league: item.league?.name || "",
            home: item.teams?.home?.name || "",
            away: item.teams?.away?.name || "",
            homeGoals: item.goals?.home ?? null,
            awayGoals: item.goals?.away ?? null
          };
        })
    });
  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "API-Football",
      error: error.message
    });
  }
});

const demoMatches = [
  {
    date: "Demo data",
    competition: "Premier League",
    home: "Manchester United",
    away: "Opponent",
    score: "Connect API for live fixtures",
    status: "Preview"
  },
  {
    date: "Demo data",
    competition: "Premier League",
    home: "Opponent",
    away: "Manchester United",
    score: "Connect API for live fixtures",
    status: "Preview"
  }
];

const demoTable = [
  {
    position: 1,
    team: "Team data unavailable",
    played: "—",
    won: "—",
    drawn: "—",
    lost: "—",
    goalsFor: "—",
    goalsAgainst: "—",
    goalDifference: "—",
    points: "—"
  },
  {
    position: 2,
    team: "Manchester United",
    played: "—",
    won: "—",
    drawn: "—",
    lost: "—",
    goalsFor: "—",
    goalsAgainst: "—",
    goalDifference: "—",
    points: "—"
  }
];

// DATE HELPER
function formatDate(date) {
  return date.toISOString().slice(0, 10);
}


// FOOTBALL DATA API
async function football(pathname) {
  const headers = {
    "X-Auth-Token": TOKEN
  };

  // MATCH EVENTS
  if (pathname.includes("/matches")) {
    headers["X-Unfold-Bookings"] = "true";
    headers["X-Unfold-Goals"] = "true";
  }

  const response = await fetch(
    "https://api.football-data.org/v4" + pathname,
    {
      headers
    }
  );

  const body = await response.text();

  if (!response.ok) {
    let detail = body;

    try {
      const data = JSON.parse(body);
      detail = data.message || data.error || body;
    } catch (error) {}

    throw new Error(
      "football-data.org returned " +
      response.status + ": " + detail
    );
  }

  return JSON.parse(body);
}


// API NINJAS FOOTBALL TEST
app.get("/api/test-api-ninjas", async (req, res) => {
  try {
    if (!API_NINJAS_KEY) {
      return res.status(503).json({
        ok: false,
        message: "API_NINJAS_KEY is missing"
      });
    }

    const league = String(
      req.query.league || "epl"
    ).toLowerCase();

    if (!/^[a-z0-9]+$/.test(league)) {
      return res.status(400).json({
        ok: false,
        message: "Invalid league code"
      });
    }

    const params = new URLSearchParams({
      league
    });

    if (req.query.date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
        return res.status(400).json({
          ok: false,
          message: "Date must use YYYY-MM-DD"
        });
      }

      params.set("date", req.query.date);
    }

    const response = await fetch(
      "https://api.api-ninjas.com/v1/soccermatches?" +
      params.toString(),
      {
        headers: {
          "X-Api-Key": API_NINJAS_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json();

    if (!response.ok || !Array.isArray(data)) {
      return res.status(response.status).json({
        ok: false,
        provider: "API Ninjas",
        league,
        error: data.error || data.message || data
      });
    }

    res.json({
      ok: true,
      provider: "API Ninjas",
      league,
      total: data.length,
      matches: data.slice(0, 20).map(item => ({
        id: item.game_id,
        date: item.date || "",
        startTime: item.start_time || "",
        home: item.home_team?.name || "TBC",
        away: item.away_team?.name || "TBC",
        homeScore: item.home_score ?? null,
        awayScore: item.away_score ?? null,
        status: item.status || "unknown",
        minute: item.clock || null
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "API Ninjas",
      error: error.message
    });
  }
});

// KICKOFF API LEAGUE SEARCH TEST
app.get("/api/test-kickoff", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const search = String(
      req.query.search || "AFCON"
    ).trim();

    if (!search || search.length > 80) {
      return res.status(400).json({
        ok: false,
        message: "Invalid search term"
      });
    }

    const params = new URLSearchParams({
      search,
      limit: "20"
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/leagues?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: data.error || data.message || data
      });
    }

    const leagues = Array.isArray(data.data)
      ? data.data
      : [];

    res.json({
      ok: true,
      provider: "KickoffAPI",
      search,
      total: leagues.length,
      leagues: leagues.map(item => ({
        id: item.id,
        name: item.name,
        country: item.country || ""
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API PREMIER LEAGUE SEASON FIXTURES
app.get("/api/test-kickoff-fixtures", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const league = String(
      req.query.league || "lg_LxmgPz3lWqFz"
    ).trim();

    const season = Number(req.query.season) || 2026;

    const limit = Math.min(
      Math.max(Number(req.query.limit) || 200, 1),
      2000
    );

    const cursor = Math.max(
      Number(req.query.cursor) || 0,
      0
    );

    if (!/^[A-Za-z0-9_-]+$/.test(league)) {
      return res.status(400).json({
        ok: false,
        message: "Invalid league ID"
      });
    }

    const params = new URLSearchParams({
      league,
      season: String(season),
      limit: String(limit),
      cursor: String(cursor)
    });

    const from = req.query.from
      ? String(req.query.from).trim()
      : "";

    const to = req.query.to
      ? String(req.query.to).trim()
      : "";

    const validDate = value =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(value));

    if ((from && !validDate(from)) ||
        (to && !validDate(to))) {
      return res.status(400).json({
        ok: false,
        message: "Date must use YYYY-MM-DD"
      });
    }

    if (Boolean(from) !== Boolean(to)) {
      return res.status(400).json({
        ok: false,
        message: "Both from and to dates are required"
      });
    }

    if (from && to) {
      if (from > to) {
        return res.status(400).json({
          ok: false,
          message: "from date must not be after to date"
        });
      }

      params.set("from", from);
      params.set("to", to);
    }

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/fixtures?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const fixtures = Array.isArray(body.data)
      ? body.data
      : [];

    // FIXTURE DATA DIAGNOSTICS
    const groups = {};

    for (const item of fixtures) {
      const date = String(item.date || "").slice(0, 10);
      const home = String(item.home?.name || "TBC").toLowerCase().trim();
      const away = String(item.away?.name || "TBC").toLowerCase().trim();

      const key = `${date}|${home}|${away}`;

      if (!groups[key]) {
        groups[key] = {
          date,
          home,
          away,
          count: 0,
          ids: [],
          statuses: [],
          leagueIds: []
        };
      }

      groups[key].count++;

      if (item.id) groups[key].ids.push(item.id);

      groups[key].statuses.push(
        item.status?.short || "UNKNOWN"
      );

      if (item.league?.id) {
        groups[key].leagueIds.push(item.league.id);
      }
    }

    const duplicateMatches = Object.values(groups)
      .filter(item => item.count > 1);

    const statusConflicts = Object.values(groups)
      .filter(item => new Set(item.statuses).size > 1);

    const leagueIds = [
      ...new Set(
        fixtures
          .map(item => item.league?.id)
          .filter(Boolean)
      )
    ];

    const diagnostics = {
      totalFixtures: fixtures.length,
      uniqueMatchGroups: Object.keys(groups).length,
      duplicateMatches,
      statusConflicts,
      returnedLeagueIds: leagueIds
    };

        res.json({
      ok: true,
      provider: "KickoffAPI",
      league,
      season,
      total: fixtures.length,

      meta: body.meta || {},

      fixtures: fixtures.map(item => ({
        id: item.id,
        date: item.date || "",

        league: item.league?.name || "",

        homeId: item.home?.id || "",
        home: item.home?.name || "TBC",
        homeLogo: item.home?.logo || "",

        awayId: item.away?.id || "",
        away: item.away?.name || "TBC",
        awayLogo: item.away?.logo || "",

        homeScore: item.score?.home ?? null,
        awayScore: item.score?.away ?? null,

        status: item.status?.short || "UNKNOWN",
        statusLong: item.status?.long || "",
        minute: item.status?.elapsed ?? null,

        source: item.source || ""
      })),

          rawSample: fixtures.slice(0, 3),

      diagnostics
    });
  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});


// KICKOFF API ENGLAND TEAMS TEST
app.get("/api/test-kickoff-teams", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

   const country = req.query.country
  ? String(req.query.country).trim()
  : ""; 

    const limit = Math.min(
      Math.max(Number(req.query.limit) || 200, 1),
      2000
    );

    const cursor = Math.max(
      Number(req.query.cursor) || 0,
      0
    );

    const params = new URLSearchParams({
  limit: String(limit),
  cursor: String(cursor)
});

if (country) {
  params.set("country", country);
}

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/teams?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const teams = Array.isArray(body.data)
      ? body.data
      : [];

    res.json({
      ok: true,
      provider: "KickoffAPI",
      country,
      total: teams.length,
      meta: body.meta || {},
      teams: teams.map(item => ({
        id: item.id || "",
        name: item.name || "",
        country: item.country || "",
        logo: item.logo || ""
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API TEAM SQUAD TEST
app.get("/api/test-kickoff-team-squad/:id", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const teamId = String(req.params.id || "").trim();

    if (!teamId.startsWith("tm_")) {
      return res.status(400).json({
        ok: false,
        message: "Invalid KickoffAPI team ID"
      });
    }

    const response = await fetch(
      `https://api.kickoffapi.com/api/v2/teams/${encodeURIComponent(teamId)}/squad`,
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    res.json({
      ok: true,
      provider: "KickoffAPI",
      teamId,
      meta: body.meta || {},
      squad: Array.isArray(body.data) ? body.data : []
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API RAW TEAM FIELDS DIAGNOSTIC TEST
app.get("/api/test-kickoff-raw-fields", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const params = new URLSearchParams({
      limit: "3",
      cursor: "0"
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/teams?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const teams = Array.isArray(body.data)
      ? body.data
      : [];

    res.json({
      ok: true,
      provider: "KickoffAPI",
      totalReturned: teams.length,
      meta: body.meta || {},

      dataFields: teams.length > 0
        ? Object.keys(teams[0])
        : [],

      sampleTeams: teams

    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API PREMIER LEAGUE STANDINGS TEST
app.get("/api/test-kickoff-standings", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const league = String(
      req.query.league || "lg_LxmgPz3lWqFz"
    ).trim();

    const season = Number(req.query.season) || 2026;

    const params = new URLSearchParams({
      league,
      season: String(season)
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/standings?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const standings = Array.isArray(body.data)
      ? body.data
      : [];

    res.json({
      ok: true,
      provider: "KickoffAPI",
      league,
      season,
      total: standings.length,
      meta: body.meta || {},
      rawSample: standings.slice(0, 5),
      standings
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});
// KICKOFF API LEAGUE DATA SOURCE TEST
app.get("/api/test-kickoff-source", async (req, res) => {
  try {
    const league = "lg_LxmgPz3lWqFz";

    const response = await fetch(
      `https://api.kickoffapi.com/api/v2/leagues/${league}/source`,
      {
        headers: { "x-api-key": KICKOFF_API_KEY },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    res.status(response.status).json({
      ok: response.ok,
      provider: "KickoffAPI",
      data: body
    });
  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

// OPENFOOTBALL ORIGINAL DATA TEST
app.get("/api/test-openfootball", async (req, res) => {
  try {
    const url =
      "https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/en.1.json";

    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
      throw new Error(`OpenFootball HTTP ${response.status}`);
    }

    const body = await response.json();
    const matches = body.matches || [];

    const keys = matches.map(match =>
      `${match.date}|${match.team1}|${match.team2}`.toLowerCase()
    );

    const duplicates = keys.length - new Set(keys).size;

    res.json({
      ok: true,
      source: "OpenFootball",
      league: body.name,
      totalMatches: matches.length,
      duplicateMatches: duplicates,
      firstFiveMatches: matches.slice(0, 5)
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

 // OPENFOOTBALL STANDINGS TEST
app.get("/api/test-openfootball-standings", async (req, res) => {
  try {
    const url =
      "https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/en.1.json";

    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const body = await response.json();
    const matches = body.matches || [];
    const table = {};

    let completedMatches = 0;

    for (const match of matches) {
      const home = match.team1;
      const away = match.team2;
      const score = match.score?.ft;

      if (!home || !away) continue;

      for (const name of [home, away]) {
        if (!table[name]) {
          table[name] = {
            team: name,
            played: 0,
            won: 0,
            drawn: 0,
            lost: 0,
            goalsFor: 0,
            goalsAgainst: 0,
            goalsDiff: 0,
            points: 0
          };
        }
      }

      if (
        !Array.isArray(score) ||
        score.length !== 2 ||
        !score.every(Number.isFinite)
      ) continue;

      const [hg, ag] = score;
      const h = table[home];
      const a = table[away];

      completedMatches++;

      h.played++;
      a.played++;

      h.goalsFor += hg;
      h.goalsAgainst += ag;
      a.goalsFor += ag;
      a.goalsAgainst += hg;

      if (hg > ag) {
        h.won++;
        h.points += 3;
        a.lost++;
      } else if (hg < ag) {
        a.won++;
        a.points += 3;
        h.lost++;
      } else {
        h.drawn++;
        a.drawn++;
        h.points++;
        a.points++;
      }
    }

    const standings = Object.values(table)
      .map(team => ({
        ...team,
        goalsDiff: team.goalsFor - team.goalsAgainst
      }))
      .sort((a, b) =>
        b.points - a.points ||
        b.goalsDiff - a.goalsDiff ||
        b.goalsFor - a.goalsFor
      )
      .map((team, index) => ({
        rank: index + 1,
        ...team
      }));

    res.json({
      ok: true,
      source: "OpenFootball",
      league: body.name,
      totalFixtures: matches.length,
      completedMatches,
      totalTeams: standings.length,
      standings
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

// PHASE 1: FIVE LEAGUES READ-ONLY DATA DIAGNOSTIC
app.get("/api/phase1-five-leagues-check", async (req, res) => {
  const base =
    "https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/";

  const leagues = [
    { id: "EPL", name: "Premier League", file: "en.1.json" },
    { id: "LL", name: "La Liga", file: "es.1.json" },
    { id: "SA", name: "Serie A", file: "it.1.json" },
    { id: "BL", name: "Bundesliga", file: "de.1.json" },
    { id: "L1", name: "Ligue 1", file: "fr.1.json" }
  ];

  try {
    const results = await Promise.all(
      leagues.map(async (league) => {
        try {
          const response = await fetch(base + league.file, {
            signal: AbortSignal.timeout(15000)
          });

          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }

          const data = await response.json();
          const matches = Array.isArray(data.matches)
            ? data.matches
            : [];

          const teams = new Set();
          const seen = new Set();
          let completed = 0;
          let upcoming = 0;
          let duplicates = 0;
          let invalid = 0;

          for (const match of matches) {
            const home = match.team1?.trim();
            const away = match.team2?.trim();
            const date = match.date;

            if (!home || !away || !date) {
              invalid++;
              continue;
            }

            teams.add(home);
            teams.add(away);

            const key = `${date}|${home}|${away}`;
            if (seen.has(key)) duplicates++;
            seen.add(key);

            const ft = match.score?.ft;
            if (
              Array.isArray(ft) &&
              ft.length === 2 &&
              ft.every(Number.isFinite)
            ) {
              completed++;
            } else {
              upcoming++;
            }
          }

          return {
            id: league.id,
            name: league.name,
            ok: true,
            totalMatches: matches.length,
            uniqueTeams: teams.size,
            completedMatches: completed,
            uncompletedMatches: upcoming,
            duplicateMatches: duplicates,
            invalidMatches: invalid
          };
        } catch (error) {
          return {
            id: league.id,
            name: league.name,
            ok: false,
            error: error.message
          };
        }
      })
    );

    res.json({
      ok: results.every(item => item.ok),
      diagnostic: "Phase 1 Five Leagues Read-Only Check",
      mode: "READ_ONLY",
      season: "2026-27",
      competitions: results
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message
    });
  }
});

// RSS XML HELPERS
function xmlValue(block, tag) {
  const re = new RegExp(
    "<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" +
    tag + ">",
    "i"
  );

  const match = block.match(re);

  return match ? match[1].trim() : "";
}

function cleanText(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCodePoint(Number(n))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    )
    .replace(/\s+/g, " ")
    .trim();
}

// NEWS CACHE
let newsCache = null;
let newsCacheTime = 0;

const NEWS_CACHE_MS = 15 * 60 * 1000;

// GET FOOTBALL NEWS
async function getNews() {
  if (
    newsCache &&
    Date.now() - newsCacheTime < NEWS_CACHE_MS
  ) {
    return newsCache;
  }

  const results = await Promise.allSettled(
    NEWS_FEEDS.map(async feed => {
      const response = await fetch(feed.url, {
        headers: {
          "User-Agent": "FOOTBALL-WORLD/1.0"
        },
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        throw new Error(
          feed.name + " RSS returned " + response.status
        );
      }

      const xml = await response.text();

      const items = [
        ...xml.matchAll(
          /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi
        )
      ];

      return items.map(item => {
        const block = item[1];

        return {
          id:
            cleanText(xmlValue(block, "guid")) ||
            cleanText(xmlValue(block, "link")),

          title: cleanText(xmlValue(block, "title")),
          description: cleanText(
            xmlValue(block, "description")
          ),
          link: cleanText(xmlValue(block, "link")),
          pubDate: cleanText(xmlValue(block, "pubDate")),
          source: feed.name
        };
      });
    })
  );

  let news = results
    .filter(result => result.status === "fulfilled")
    .flatMap(result => result.value)
    .filter(item => item.title && item.link)
    .filter(item => item.link.startsWith("https://"));

  news = news.filter((item, index, array) =>
    array.findIndex(
      other => other.link === item.link
    ) === index
  );

  news.sort(
    (a, b) =>
      new Date(b.pubDate).getTime() -
      new Date(a.pubDate).getTime()
  );

  news = news.slice(0, 8);

  if (!news.length) {
    throw new Error(
      "All football news feeds are unavailable"
    );
  }

  for (const item of news) {
    item.myTitle = item.title;
    item.myDescription = item.description || "";
  }

  newsCache = news;
  newsCacheTime = Date.now();

  return news;
}

// HEALTH API
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    mode: TOKEN ? "live" : "demo",
    provider: "football-data.org"
  });
});



// MATCHES API - FOOTBALL-DATA.ORG
const MATCHES_CACHE_TTL = 60 * 1000;
const matchesApiCache = new Map();


/* =========================================
   MATCHES API
   Date / League / Season / Team Fixtures
========================================= */

app.get("/api/matches", async (req, res) => {
  if (!TOKEN) {
    return res.status(503).json({
      mode: "error",
      error: "FOOTBALL_DATA_TOKEN is missing",
      matches: []
    });
  }

  try {
    const {
      date,
      dateFrom: requestedFrom,
      dateTo: requestedTo,
      competition,
      season,
      teamId
    } = req.query;

    const timezoneOffset =
      req.query.timezoneOffset === undefined
        ? 0
        : Number(req.query.timezoneOffset);

    if (
      !Number.isInteger(timezoneOffset) ||
      timezoneOffset < -840 ||
      timezoneOffset > 840
    ) {
      return res.status(400).json({
        mode: "error",
        error: "Invalid timezoneOffset",
        matches: []
      });
    }

    const isValidDate = value =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !isNaN(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value;

    let endpoint = "";

    
    const params = new URLSearchParams();

    if (date && (requestedFrom || requestedTo)) {
      return res.status(400).json({
        mode: "error",
        error: "Use date OR dateFrom/dateTo, not both",
        matches: []
      });
    }

    if (competition && teamId !== undefined) {
      return res.status(400).json({
        mode: "error",
        error: "Use competition OR teamId, not both",
        matches: []
      });
    }

    let dateFrom = null;
    let dateTo = null;

    const hasExplicitDate = Boolean(
      date || requestedFrom || requestedTo
    );

    if (date) {
      if (!isValidDate(date)) {
        return res.status(400).json({
          mode: "error",
          error: "Invalid date format",
          matches: []
        });
      }

      dateFrom = date;
      dateTo = date;

    } else if (requestedFrom || requestedTo) {
      if (
        (requestedFrom && !isValidDate(requestedFrom)) ||
        (requestedTo && !isValidDate(requestedTo))
      ) {
        return res.status(400).json({
          mode: "error",
          error: "Invalid date range",
          matches: []
        });
      }

      dateFrom = requestedFrom || requestedTo;
      dateTo = requestedTo || requestedFrom;

      if (dateFrom > dateTo) {
        return res.status(400).json({
          mode: "error",
          error: "dateFrom cannot be after dateTo",
          matches: []
        });
      }
    }

    if (season !== undefined) {
      if (!/^\d{4}$/.test(String(season))) {
        return res.status(400).json({
          mode: "error",
          error: "Invalid season",
          matches: []
        });
      }

      if (!competition || teamId !== undefined) {
        return res.status(400).json({
          mode: "error",
          error: "Full season requires a competition code",
          matches: []
        });
      }

      params.set("season", String(season));
    }

    if (competition) {
      if (!/^[A-Za-z0-9_-]+$/.test(String(competition))) {
        return res.status(400).json({
          mode: "error",
          error: "Invalid competition code",
          matches: []
        });
      }
    }

    if (hasExplicitDate) {
      const utcStart = Date.parse(dateFrom + "T00:00:00.000Z")
        + timezoneOffset * 60000;
      const utcEnd = Date.parse(dateTo + "T23:59:59.999Z")
        + timezoneOffset * 60000;

      // football-data.org treats dateTo as an exclusive boundary.
      // Advance the UTC end calendar date so the user's final local day is included.
      const exclusiveUtcEnd = new Date(utcEnd);
      exclusiveUtcEnd.setUTCDate(exclusiveUtcEnd.getUTCDate() + 1);

      dateFrom = new Date(utcStart).toISOString().slice(0, 10);
      dateTo = exclusiveUtcEnd.toISOString().slice(0, 10);

      params.set("dateFrom", dateFrom);
      params.set("dateTo", dateTo);

    } else if (season === undefined) {
      const localToday = new Date(
        Date.now() - timezoneOffset * 60000
      );

      const localDateFrom = localToday.toISOString().slice(0, 10);

      const localNextWeek = new Date(localToday);
      localNextWeek.setUTCDate(localNextWeek.getUTCDate() + 7);

      const localDateTo = localNextWeek.toISOString().slice(0, 10);

      const utcStart = Date.parse(localDateFrom + "T00:00:00.000Z")
        + timezoneOffset * 60000;
      const utcEnd = Date.parse(localDateTo + "T23:59:59.999Z")
        + timezoneOffset * 60000;

      // football-data.org treats dateTo as an exclusive boundary.
      // Advance the UTC end calendar date so the user's final local day is included.
      const exclusiveUtcEnd = new Date(utcEnd);
      exclusiveUtcEnd.setUTCDate(exclusiveUtcEnd.getUTCDate() + 1);

      dateFrom = new Date(utcStart).toISOString().slice(0, 10);
      dateTo = exclusiveUtcEnd.toISOString().slice(0, 10);

      params.set("dateFrom", dateFrom);
      params.set("dateTo", dateTo);
    }

    if (teamId !== undefined) {
      if (!/^\d+$/.test(String(teamId))) {
        return res.status(400).json({
          mode: "error",
          error: "Invalid teamId",
          matches: []
        });
      }

      endpoint =
        `/teams/${teamId}/matches?${params.toString()}`;

    } else if (competition) {
      endpoint =
        `/competitions/${encodeURIComponent(competition)}/matches?${params.toString()}`;

    } else {
      endpoint = `/matches?${params.toString()}`;
    }

    const cacheKey = `matches_${endpoint}`;

    let data;
    let cacheHit = false;

    const cached = matchesApiCache.get(cacheKey);

    if (
      cached &&
      Date.now() - cached.time < MATCHES_CACHE_TTL
    ) {
      data = cached.data;
      cacheHit = true;
    } else {
      data = await football(endpoint);

      matchesApiCache.set(cacheKey, {
        time: Date.now(),
        data
      });
    }

    const rawMatches = Array.isArray(data.matches)
      ? [...data.matches]
      : [];

    rawMatches.sort((a, b) =>
      new Date(a.utcDate).getTime() -
      new Date(b.utcDate).getTime()
    );

    const matches = rawMatches.map(item => {
      const status = String(item.status || "SCHEDULED").toUpperCase();

      const scoreData = item.score || {};

      const homeScore =
        status === "FINISHED"
          ? scoreData.fullTime?.home
          : scoreData.fullTime?.home ??
            scoreData.halfTime?.home;

      const awayScore =
        status === "FINISHED"
          ? scoreData.fullTime?.away
          : scoreData.fullTime?.away ??
            scoreData.halfTime?.away;

      const kickoff = item.utcDate
        ? new Date(item.utcDate)
        : null;

      const hasScore =
        homeScore != null && awayScore != null;

      return {
        id: item.id,

        date:
          kickoff && !isNaN(kickoff.getTime())
            ? kickoff.toLocaleString("en-GB", {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "UTC"
              }) + " UTC"
            : "TBC",
        utcDate: kickoff && !isNaN(kickoff.getTime())
          ? kickoff.toISOString()
          : null,

        competition:
          item.competition?.name || "Competition",

        home:
          item.homeTeam?.name || "TBC",

        homeLogo:
          item.homeTeam?.crest || "",

        away:
          item.awayTeam?.name || "TBC",

        awayLogo:
          item.awayTeam?.crest || "",

        score:
          hasScore
            ? `${homeScore} - ${awayScore}`
            : "—",

        
status,
minute: item.minute ?? null,
injuryTime: item.injuryTime ?? null,

// GOAL EVENTS
goals: (item.goals || []).map(goal => ({
  minute: goal.minute ?? null,
  injuryTime: goal.injuryTime ?? null,
  team: goal.team?.name || "",
  scorer: goal.scorer?.name || "",
  type: goal.type || "REGULAR"
})),

// RED CARD EVENTS ONLY
redCards: (item.bookings || [])
  .filter(card =>
    card.card === "RED" ||
    card.card === "YELLOW_RED"
  )
  .map(card => ({
    minute: card.minute ?? null,
    team: card.team?.name || "",
    player: card.player?.name || "",
    card: card.card
  }))

      };
    });

    res.json({
      mode: "live",
      source: "football-data.org",
      dateFrom,
      dateTo,
      season: season ? Number(season) : null,
      competition: competition || null,
      total: matches.length,
      cacheHit,
      matches
    });

  } catch (error) {
    console.error(
      "Football Data Matches error:",
      error.message
    );

    res.status(502).json({
      mode: "error",
      source: "football-data.org",
      error: error.message,
      matches: []
    });
  }
});

// STANDINGS API
app.get("/api/standings", async (req, res) => {
  const leagues = {
    PL: "Premier League",
    PD: "LaLiga",
    SA: "Serie A",
    BL1: "Bundesliga",
    FL1: "Ligue 1"
  };

  const league = String(
    req.query.league || "PL"
  ).toUpperCase();

  if (!leagues[league]) {
    return res.status(400).json({
      mode: "error",
      message: "Invalid league code"
    });
  }

  if (!TOKEN) {
    return res.json({
      mode: "demo",
      league,
      leagueName: leagues[league],
      table: league === "PL" ? demoTable : [],
      message: "Live API token is required"
    });
  }

  try {
    const data = await football(
      `/competitions/${league}/standings?season=2026`
    );

    const standing =
      data.standings?.find(
        item => item.type === "TOTAL"
      ) || data.standings?.[0];

    const rows = standing?.table || [];

    const table = rows.map(item => ({
      position: item.position,
      team: item.team?.name || "TBC",
      played: item.playedGames,
      won: item.won,
      drawn: item.draw,
      lost: item.lost,
      goalsFor: item.goalsFor,
      goalsAgainst: item.goalsAgainst,
      goalDifference: item.goalDifference,
      points: item.points
    }));

    res.json({
      mode: "live",
      league,
      leagueName: leagues[league],
      table
    });

  } catch (error) {
    console.error(
      "Standings error:",
      league,
      error.message
    );

    res.status(500).json({
      mode: "error",
      league,
      leagueName: leagues[league],
      table: [],
      message: "Could not load league standings"
    });
  }
});

// ALL TEAMS API
app.get("/api/teams", async (req, res) => {
  if (!TOKEN) {
    return res.status(503).json({
      mode: "error",
      message: "Football API token is required"
    });
  }

  const leagues = ["PL", "PD", "SA", "BL1", "FL1"];
  const teamMap = new Map();

  try {
    for (const league of leagues) {
      try {
        const data = await football(
          `/competitions/${league}/teams`
        );

        (data.teams || []).forEach(team => {
          teamMap.set(team.id, {
            id: team.id,
            name: team.name || "",
            shortName: team.shortName || "",
            tla: team.tla || "",
            crest: team.crest || "",
            venue: team.venue || "",
            founded: team.founded || null
          });
        });

      } catch (error) {
        console.log(
          "League error:",
          league,
          error.message
        );
      }
    }

    res.json({
      mode: "live",
      count: teamMap.size,
      teams: [...teamMap.values()]
    });

  } catch (error) {
    res.status(502).json({
      mode: "error",
      message: error.message
    });
  }
});

// SINGLE TEAM PROFILE API
app.get("/api/team/:id", async (req, res) => {
  const teamId = Number(req.params.id);

  if (!Number.isInteger(teamId) || teamId <= 0) {
    return res.status(400).json({
      mode: "error",
      message: "Invalid team ID"
    });
  }

  if (!TOKEN) {
    return res.status(503).json({
      mode: "error",
      message: "Football API token is required"
    });
  }

  try {
    const data = await football(
      `/teams/${teamId}`
    );

    res.json({
      mode: "live",

      team: {
        id: data.id,
        name: data.name || "",
        shortName: data.shortName || "",
        tla: data.tla || "",
        crest: data.crest || "",
        address: data.address || "",
        website: data.website || "",
        founded: data.founded || null,
        clubColors: data.clubColors || "",
        venue: data.venue || "",
        coach: data.coach?.name || "Not available",

        squad: (data.squad || []).map(player => ({
          id: player.id,
          name: player.name || "",
          position: player.position || "",
          dateOfBirth: player.dateOfBirth || null,
          nationality: player.nationality || "",
          shirtNumber: player.shirtNumber ?? null
        }))
      }
    });

  } catch (error) {
    console.error(
      "Team profile error:",
      error.message
    );

    res.status(502).json({
      mode: "error",
      message: error.message
    });
  }
});

// FOOTBALL NEWS API
app.get("/api/news", async (req, res) => {
  try {
    const news = await getNews();

    res.json({
      mode: "live",
      source: "Global Football News",
      news
    });

  } catch (error) {
    console.error("News error:", error.message);

    res.status(502).json({
      mode: "error",
      error: "Official news is temporarily unavailable.",
      news: []
    });
  }
});

// KICKOFF API V1 STANDINGS TEST
app.get("/api/test-kickoff-v1-standings", async (req, res) => {
  try {
    const url =
      "https://api.kickoffapi.com/api/v1/standings?league=39&season=2026";

    const response = await fetch(url, {
      headers: { "x-api-key": KICKOFF_API_KEY },
      signal: AbortSignal.timeout(15000)
    });

    const body = await response.json();

    res.status(response.status).json({
      ok: response.ok,
      provider: "KickoffAPI",
      version: "v1",
      league: 39,
      season: 2026,
      total: body.results || 0,
      standings: (body.response || []).map(row => ({
        rank: row.rank,
        team: row.team,
        points: row.points,
        played: row.allPlayed,
        won: row.allWin,
        drawn: row.allDraw,
        lost: row.allLose,
        goalsFor: row.allGoalsFor,
        goalsAgainst: row.allGoalsAgainst,
        goalsDiff: row.goalsDiff,
        form: row.form,
        source: row.source
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

// KICKOFF API V2 FULL STANDINGS TEST
app.get("/api/test-kickoff-v2-standings", async (req, res) => {
  try {
    const league = "lg_LxmgPz3lWqFz";
    const season = 2026;

    const url = new URL(
      "https://api.kickoffapi.com/api/v2/standings"
    );

    url.searchParams.set("league", league);
    url.searchParams.set("season", season);

    const response = await fetch(url, {
      headers: { "x-api-key": KICKOFF_API_KEY },
      signal: AbortSignal.timeout(12000)
    });

    const text = await response.text();

    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { rawResponse: text.slice(0, 2000) };
    }

    res.status(response.status).json({
      ok: response.ok,
      provider: "KickoffAPI",
      version: "v2",
      httpStatus: response.status,
      requestedLeague: league,
      season,
      meta: body.meta || {},
      total: body.data?.length || 0,
      standings: body.data || [],
      error: body.error || null
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API V2 STANDINGS SOURCE TEST
app.get("/api/test-kickoff-v2-source", async (req, res) => {
  try {
    const league = "lg_LxmgPz3lWqFz";

    const url = new URL(
      `https://api.kickoffapi.com/api/v2/leagues/${league}/source`
    );

    const response = await fetch(url, {
      headers: { "x-api-key": KICKOFF_API_KEY },
      signal: AbortSignal.timeout(12000)
    });

    const body = await response.json();

    res.status(response.status).json({
      ok: response.ok,
      provider: "KickoffAPI",
      test: "standings-source",
      httpStatus: response.status,
      sourceData: body.data || null,
      meta: body.meta || {},
      error: body.error || null
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// OPENFOOTBALL SCORE FORMAT VALIDATION TEST
app.get("/api/test-openfootball-score-formats", async (req, res) => {
  try {
    const url =
      "https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/en.1.json";

    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
      throw new Error(`OpenFootball HTTP ${response.status}`);
    }

    const body = await response.json();
    const matches = body.matches || [];

    const stats = {};
    const scoreFormats = {
      ftObject: 0,
      scoreArray: 0,
      missingScore: 0,
      other: 0
    };

    for (const match of matches) {
      for (const team of [match.team1, match.team2]) {
        if (!stats[team]) {
          stats[team] = {
            team,
            played: 0,
            won: 0,
            drawn: 0,
            lost: 0,
            goalsFor: 0,
            goalsAgainst: 0,
            points: 0
          };
        }
      }

      let score = null;
      let format = "missing";

      if (
        Array.isArray(match.score?.ft) &&
        match.score.ft.length === 2
      ) {
        score = match.score.ft;
        format = "ftObject";
      } else if (
        Array.isArray(match.score) &&
        match.score.length === 2 &&
        match.score.every(Number.isFinite)
      ) {
        score = match.score;
        format = "scoreArray";
      } else if (match.score) {
        format = "other";
      }

      scoreFormats[format]++;

      if (!score) continue;

      const [homeGoals, awayGoals] = score;

      const home = stats[match.team1];
      const away = stats[match.team2];

      home.played++;
      away.played++;

      home.goalsFor += homeGoals;
      home.goalsAgainst += awayGoals;

      away.goalsFor += awayGoals;
      away.goalsAgainst += homeGoals;

      if (homeGoals > awayGoals) {
        home.won++;
        home.points += 3;
        away.lost++;
      } else if (homeGoals < awayGoals) {
        away.won++;
        away.points += 3;
        home.lost++;
      } else {
        home.drawn++;
        away.drawn++;
        home.points++;
        away.points++;
      }
    }

    const standings = Object.values(stats)
      .map(team => ({
        ...team,
        goalsDiff: team.goalsFor - team.goalsAgainst
      }))
      .sort((a, b) =>
        b.points - a.points ||
        b.goalsDiff - a.goalsDiff ||
        b.goalsFor - a.goalsFor
      )
      .map((team, index) => ({
        rank: index + 1,
        ...team
      }));

    res.json({
      ok: true,
      source: "OpenFootball",
      season: "2026-27",
      totalFixtures: matches.length,
      scoreFormats,
      calculatedMatches:
        scoreFormats.ftObject + scoreFormats.scoreArray,
      standings,
      warning:
        "Array scores are counted as results for diagnostic comparison; verify their meaning before production use."
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      source: "OpenFootball",
      error: error.message
    });
  }
});

// OPENFOOTBALL ZERO SCORE MATCH INSPECTION
app.get("/api/test-openfootball-zero-score-matches", async (req, res) => {
  try {
    const url =
      "https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/en.1.json";

    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
      throw new Error(`OpenFootball HTTP ${response.status}`);
    }

    const body = await response.json();
    const matches = body.matches || [];

    const zeroScoreMatches = matches.filter(match =>
      Array.isArray(match.score) &&
      match.score.length === 2 &&
      match.score[0] === 0 &&
      match.score[1] === 0
    );

    res.json({
      ok: true,
      source: "OpenFootball",
      season: "2026-27",
      totalZeroScoreMatches: zeroScoreMatches.length,
      matches: zeroScoreMatches
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

// KICKOFF API V2 FIXTURES QUALITY TEST
app.get("/api/test-kickoff-v2-fixtures-quality", async (req, res) => {
  try {
    const league = "lg_LxmgPz3lWqFz";
    const season = 2026;

    const url = new URL(
      "https://api.kickoffapi.com/api/v2/fixtures"
    );

    url.searchParams.set("league", league);
    url.searchParams.set("season", season);
    url.searchParams.set("limit", "200");

    const response = await fetch(url, {
      headers: { "x-api-key": KICKOFF_API_KEY },
      signal: AbortSignal.timeout(15000)
    });

    const text = await response.text();

    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { rawResponse: text.slice(0, 2000) };
    }

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        httpStatus: response.status,
        error: body.error || body.rawResponse || "API request failed"
      });
    }

    const fixtures = body.data || [];

    const statusCounts = {};
    const duplicateGroups = {};
    const issues = [];

    for (const fx of fixtures) {
      const status = fx.status?.short || "UNKNOWN";

      statusCounts[status] = (statusCounts[status] || 0) + 1;

      const home = fx.home?.name || "UNKNOWN";
      const away = fx.away?.name || "UNKNOWN";
      const date = fx.date?.slice(0, 10) || "NO_DATE";

      const key = `${date}|${home}|${away}`;

      if (!duplicateGroups[key]) {
        duplicateGroups[key] = [];
      }

      duplicateGroups[key].push({
        id: fx.id,
        date: fx.date,
        status,
        score: fx.score
      });

      if (fx.league?.id !== league) {
        issues.push({
          type: "WRONG_LEAGUE_ID",
          fixtureId: fx.id,
          actualLeague: fx.league?.id || null
        });
      }

      if (!fx.home?.id || !fx.away?.id) {
        issues.push({
          type: "MISSING_TEAM_ID",
          fixtureId: fx.id,
          home: fx.home?.name,
          away: fx.away?.name
        });
      }

      if (
        ["FT", "AET", "PEN"].includes(status) &&
        (
          !Number.isFinite(fx.score?.home) ||
          !Number.isFinite(fx.score?.away)
        )
      ) {
        issues.push({
          type: "MISSING_FINISHED_SCORE",
          fixtureId: fx.id,
          home,
          away,
          status
        });
      }
    }

    const duplicates = Object.entries(duplicateGroups)
  .filter(([, matches]) => matches.length > 1)
  .map(([key, matches]) => ({
    key,
    count: matches.length,
    matches
  }));

    const completedMatches = fixtures.filter(fx =>
      ["FT", "AET", "PEN"].includes(fx.status?.short)
    );

    res.json({
      ok: true,
      provider: "KickoffAPI",
      test: "v2-fixtures-quality",
      httpStatus: response.status,
      requestedLeague: league,
      season,
      pageSize: 200,
      totalReturned: fixtures.length,
      completedMatches: completedMatches.length,
      meta: body.meta || {},
      statusCounts,
      duplicateGroups: duplicates.length,
      duplicates,
      issueCount: issues.length,
      issues: issues.slice(0, 30),
      sampleFinishedMatches: completedMatches.slice(0, 10).map(fx => ({
        id: fx.id,
        date: fx.date,
        home: fx.home?.name,
        away: fx.away?.name,
        homeId: fx.home?.id || null,
        awayId: fx.away?.id || null,
        score: fx.score,
        status: fx.status?.short,
        source: fx.source || null
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API V2 LEAGUE ID CHECK
app.get("/api/test-kickoff-v2-league-id-check", async (req, res) => {
  try {
    const url = new URL(
      "https://api.kickoffapi.com/api/v2/fixtures"
    );

    url.searchParams.set("league", "lg_APeDpkXheyI1");
    url.searchParams.set("season", "2026");
    url.searchParams.set("limit", "10");

    const response = await fetch(url, {
      headers: { "x-api-key": KICKOFF_API_KEY },
      signal: AbortSignal.timeout(15000)
    });

    const body = await response.json();

    res.status(response.status).json({
      ok: response.ok,
      test: "legacy-league-id-check",
      requestedLeague: "lg_APeDpkXheyI1",
      totalReturned: body.data?.length || 0,
      meta: body.meta || {},
      leagueIdsReturned: [
        ...new Set(
          (body.data || []).map(fx => fx.league?.id || "MISSING")
        )
      ],
      sample: (body.data || []).slice(0, 5).map(fx => ({
        id: fx.id,
        date: fx.date,
        league: fx.league,
        home: fx.home?.name,
        away: fx.away?.name,
        status: fx.status?.short,
        score: fx.score
      })),
      error: body.error || null
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

// KICKOFF API GLOBAL LEAGUES TEST
app.get("/api/test-kickoff-leagues", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        provider: "KickoffAPI",
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const params = new URLSearchParams({
      limit: "2000",
      cursor: "0"
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/leagues?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(20000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const leagues = Array.isArray(body.data)
      ? body.data
      : [];

    const countries = [
      ...new Set(
        leagues
          .map(item => item.country || "")
          .filter(Boolean)
      )
    ];

    const types = [
      ...new Set(
        leagues
          .map(item => item.type || "")
          .filter(Boolean)
      )
    ];

    // LEAGUE ID MAPPING DIAGNOSTIC
    const matchingLeagues = leagues
      .filter(item =>
        String(item.id || "") === "lg_LxmgPz3lWqFz" ||
        String(item.id || "") === "lg_49706223160bbba4" ||
        String(item.legacyId || "") === "39" ||
        String(item.name || "")
          .toLowerCase()
          .includes("premier league")
      )
      .map(item => ({
        id: item.id || null,
        name: item.name || "",
        country: item.country || "",
        type: item.type || "",
        legacyId: item.legacyId || null,
        source: item.source || null,
        logo: item.logo || ""
      }));

    res.json({
      ok: true,
      provider: "KickoffAPI",
      diagnostic: "Global Leagues and ID Mapping",
      total: leagues.length,
      meta: body.meta || {},
      countryCount: countries.length,
      competitionTypes: types,

      dataFields: leagues.length > 0
        ? Object.keys(leagues[0])
        : [],

      sampleLeagues: leagues.slice(0, 3).map(item => ({
        id: item.id || "",
        name: item.name || "",
        country: item.country || "",
        type: item.type || "",
        logo: item.logo || "",
        legacyId: item.legacyId || null
      })),

      matchingLeagues,

      matchingCount: matchingLeagues.length
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

 // KICKOFF API LEAGUE TEAMS RELATIONSHIP TEST
app.get("/api/test-kickoff-league-teams/:leagueId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const leagueId = String(req.params.leagueId || "").trim();

    if (!leagueId.startsWith("lg_")) {
      return res.status(400).json({
        ok: false,
        message: "Invalid KickoffAPI league ID"
      });
    }

    const params = new URLSearchParams({
      league: leagueId,
      limit: "10",
      cursor: "0"
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/teams?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const teams = Array.isArray(body.data)
      ? body.data
      : [];

    res.json({
      ok: true,
      provider: "KickoffAPI",
      requestedLeague: leagueId,
      totalReturned: teams.length,
      meta: body.meta || {},
      dataFields: teams.length > 0
        ? Object.keys(teams[0])
        : [],
      sampleTeams: teams.slice(0, 5)
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API COUNTRY TEAMS FILTER TEST
app.get("/api/test-kickoff-country-teams", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const country = String(
      req.query.country || "Lithuania"
    ).trim();

    const cursor = String(
  req.query.cursor || "0"
).trim();

const params = new URLSearchParams({
  country,
  limit: "10",
  cursor
});

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/teams?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const teams = Array.isArray(body.data)
      ? body.data
      : [];

    res.json({
      ok: true,
      provider: "KickoffAPI",
      requestedCountry: country,
      totalReturned: teams.length,
      meta: body.meta || {},
      returnedCountries: [
        ...new Set(
          teams.map(team => team.country || "MISSING")
        )
      ],
      dataFields: teams.length > 0
        ? Object.keys(teams[0])
        : [],
      sampleTeams: teams.slice(0, 5).map(team => ({
        id: team.id || "",
        name: team.name || "",
        country: team.country || "",
        logo: team.logo || "",
        source: team.source || ""
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API LEAGUE FIXTURES TEST
app.get("/api/test-kickoff-league-fixtures/:leagueId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const leagueId = String(req.params.leagueId || "").trim();
    const season = String(req.query.season || "2026").trim();
    const cursor = String(req.query.cursor || "0").trim();

    const params = new URLSearchParams({
      league: leagueId,
      season,
      limit: "10",
      cursor
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/fixtures?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const fixtures = Array.isArray(body.data)
      ? body.data
      : [];

    const teams = new Map();

    fixtures.forEach(fixture => {
      [fixture.home, fixture.away].forEach(team => {
        if (team && team.id) {
          teams.set(team.id, {
            id: team.id,
            name: team.name || "",
            logo: team.logo || ""
          });
        }
      });
    });

    res.json({
      ok: true,
      provider: "KickoffAPI",
      requestedLeague: leagueId,
      requestedSeason: season,
      totalReturned: fixtures.length,
      meta: body.meta || {},
      dataFields: fixtures.length > 0
        ? Object.keys(fixtures[0])
        : [],
      leagueInfo: fixtures.length > 0
        ? fixtures[0].league || null
        : null,
      uniqueTeamsFound: teams.size,
      sampleTeams: [...teams.values()].slice(0, 10),
      sampleFixtures: fixtures.slice(0, 3).map(fixture => ({
        id: fixture.id || "",
        date: fixture.date || "",
        home: fixture.home || null,
        away: fixture.away || null,
        status: fixture.status || null,
        league: fixture.league || null
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API LEAGUE AGGREGATE AUDIT
app.get("/api/test-kickoff-league-audit/:leagueId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const leagueId = String(req.params.leagueId || "").trim();
    const season = String(req.query.season || "2026").trim();
    const limit = 10;
    const maxPages = Math.min(
  3,
  Math.max(1, Number(req.query.maxPages) || 1)
);

    let cursor = "0";
    let pageCount = 0;
    let stoppedReason = "unknown";

    const fixtures = [];
    const teams = new Map();
    const fixtureIds = new Set();
    const duplicateFixtureIds = [];

    const statusCounts = {};
    let scoreAvailable = 0;
    let scoreMissing = 0;

    while (pageCount < maxPages) {
      const params = new URLSearchParams({
        league: leagueId,
        season,
        limit: String(limit),
        cursor
      });

      const response = await fetch(
        "https://api.kickoffapi.com/api/v2/fixtures?" +
        params.toString(),
        {
          headers: {
            "x-api-key": KICKOFF_API_KEY
          },
          signal: AbortSignal.timeout(15000)
        }
      );

      const body = await response.json();

      if (!response.ok) {
        return res.status(502).json({
          ok: false,
          provider: "KickoffAPI",
          failedPage: pageCount + 1,
          failedCursor: cursor,
          error: body.error || body.message || body
        });
      }

      const pageFixtures = Array.isArray(body.data)
        ? body.data
        : [];

      pageCount++;

      if (pageFixtures.length === 0) {
        stoppedReason = "empty_page";
        break;
      }

      pageFixtures.forEach(fixture => {
        fixtures.push(fixture);

        if (fixture.id) {
          if (fixtureIds.has(fixture.id)) {
            duplicateFixtureIds.push(fixture.id);
          } else {
            fixtureIds.add(fixture.id);
          }
        }

        [fixture.home, fixture.away].forEach(team => {
          if (team && team.id) {
            if (!teams.has(team.id)) {
              teams.set(team.id, {
                id: team.id,
                name: team.name || "",
                logo: team.logo || "",
                appearances: 0
              });
            }

            teams.get(team.id).appearances++;
          }
        });

        const status =
          fixture.status?.short ||
          fixture.status?.long ||
          "UNKNOWN";

        statusCounts[status] =
          (statusCounts[status] || 0) + 1;

        if (
          fixture.score !== null &&
          fixture.score !== undefined
        ) {
          scoreAvailable++;
        } else {
          scoreMissing++;
        }
      });

      const nextCursor = body.meta?.nextCursor;

      if (
        nextCursor === null ||
        nextCursor === undefined ||
        nextCursor === ""
      ) {
        stoppedReason = "nextCursor_null";
        break;
      }

      const currentNumber = Number(cursor);
      const nextNumber = Number(nextCursor);

      if (
        !Number.isFinite(nextNumber) ||
        nextNumber <= currentNumber
      ) {
        stoppedReason = "invalid_nextCursor";
        break;
      }

      cursor = String(nextCursor);
    }

    if (pageCount >= maxPages && stoppedReason === "unknown") {
      stoppedReason = "max_pages_reached";
    }

    const sortedFixtures = [...fixtures].sort(
      (a, b) => new Date(a.date) - new Date(b.date)
    );

    const dates = fixtures
      .map(f => f.date)
      .filter(Boolean)
      .sort();

    const scoreSamples = fixtures
      .filter(f => f.score !== null && f.score !== undefined)
      .slice(0, 10)
      .map(f => ({
        id: f.id,
        date: f.date,
        home: f.home?.name || "",
        away: f.away?.name || "",
        score: f.score
      }));

    const missingScoreSamples = fixtures
      .filter(f => f.score === null || f.score === undefined)
      .slice(0, 10)
      .map(f => ({
        id: f.id,
        date: f.date,
        home: f.home?.name || "",
        away: f.away?.name || "",
        status: f.status || null
      }));

    res.json({
      ok: true,
      provider: "KickoffAPI",
      audit: "league-season-aggregate",
      requestedLeague: leagueId,
      requestedSeason: season,

      summary: {
        totalFixtures: fixtures.length,
        uniqueFixtureIds: fixtureIds.size,
        duplicateFixtureCount: duplicateFixtureIds.length,
        uniqueTeams: teams.size,
        pagesFetched: pageCount,
        pageSize: limit,
        finalCursor: cursor,
        stoppedReason,
        firstFixtureDate: dates[0] || null,
        lastFixtureDate: dates[dates.length - 1] || null
      },

      scoreAudit: {
        scoreAvailable,
        scoreMissing,
        scoreSamples,
        missingScoreSamples
      },

      statusCounts,

      teams: [...teams.values()].sort(
        (a, b) => a.name.localeCompare(b.name)
      ),

      duplicateFixtureIds,

      pagination: {
        completed: stoppedReason === "nextCursor_null",
        stoppedReason,
        maxPages
      }
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      error: error.message
    });
  }
});

// KICKOFF API LEAGUE AGGREGATE DIAGNOSTIC
app.get("/api/test-kickoff-league-aggregate/:leagueId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const leagueId = String(req.params.leagueId || "").trim();
    const season = String(req.query.season || "2026").trim();

    const limit = 100;
const maxPages = Math.min(
  3,
  Math.max(1, Number(req.query.maxPages) || 1)
);

    let cursor = "0";
    let pageCount = 0;
    let nextCursor = null;

    const allFixtures = [];
    const pageSummary = [];
    const teams = new Map();

    while (pageCount < maxPages) {
      const params = new URLSearchParams({
        league: leagueId,
        season,
        limit: String(limit),
        cursor
      });

      const response = await fetch(
        "https://api.kickoffapi.com/api/v2/fixtures?" +
        params.toString(),
        {
          headers: {
            "x-api-key": KICKOFF_API_KEY
          },
          signal: AbortSignal.timeout(20000)
        }
      );

      const body = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          provider: "KickoffAPI",
          failedCursor: cursor,
          error: body.error || body.message || body
        });
      }

      const fixtures = Array.isArray(body.data)
        ? body.data
        : [];

      pageCount++;

      allFixtures.push(...fixtures);

      pageSummary.push({
        page: pageCount,
        cursor,
        returned: fixtures.length,
        nextCursor: body.meta?.nextCursor ?? null
      });

      fixtures.forEach(fixture => {
        [fixture.home, fixture.away].forEach(team => {
          if (team && team.id) {
            teams.set(String(team.id), {
              id: team.id,
              name: team.name || "",
              logo: team.logo || ""
            });
          }
        });
      });

      nextCursor = body.meta?.nextCursor ?? null;

      if (nextCursor === null || fixtures.length === 0) {
        break;
      }

      if (String(nextCursor) === cursor) {
        return res.status(502).json({
          ok: false,
          provider: "KickoffAPI",
          message: "Pagination cursor did not change",
          cursor,
          pagesFetched: pageCount
        });
      }

      cursor = String(nextCursor);
    }

    
const fixtureIds = new Set();
let duplicateCount = 0;

let validScoreCount = 0;
let partialScoreCount = 0;
let missingScoreCount = 0;

const statusCounts = {};
const dates = [];

allFixtures.forEach(fixture => {
  const fixtureId = fixture.id
    ? String(fixture.id)
    : null;

  if (fixtureId) {
    if (fixtureIds.has(fixtureId)) {
      duplicateCount++;
    } else {
      fixtureIds.add(fixtureId);
    }
  }

  const homeScore = fixture.score?.home;
  const awayScore = fixture.score?.away;

  const homeValid =
    typeof homeScore === "number" &&
    Number.isFinite(homeScore);

  const awayValid =
    typeof awayScore === "number" &&
    Number.isFinite(awayScore);

  if (homeValid && awayValid) {
    validScoreCount++;
  } else if (homeValid || awayValid) {
    partialScoreCount++;
  } else {
    missingScoreCount++;
  }

  const status = String(
    fixture.status?.short ||
    fixture.status?.long ||
    "UNKNOWN"
  ).toUpperCase();

  statusCounts[status] =
    (statusCounts[status] || 0) + 1;

  if (fixture.date) {
    dates.push(String(fixture.date));
  }
});

    dates.sort();

    const reachedEnd = nextCursor === null;

    res.json({
      ok: true,
      provider: "KickoffAPI",
      diagnostic: "League Aggregate",
      requestedLeague: leagueId,
      requestedSeason: season,

      pagination: {
        pagesFetched: pageCount,
        pageLimit: limit,
        lastCursor: cursor,
        nextCursor,
        reachedEnd,
        maxPagesReached: pageCount >= maxPages && !reachedEnd
      },

      summary: {
        totalFixtures: allFixtures.length,
        uniqueFixtureIds: fixtureIds.size,
        duplicateFixtures: duplicateCount,
        uniqueTeams: teams.size,
        
scoreValid: validScoreCount,
scorePartial: partialScoreCount,
scoreMissing: missingScoreCount,
scoreCoveragePercent: allFixtures.length
  ? Number(
      (validScoreCount / allFixtures.length * 100).toFixed(2)
    )
  : 0,

        statusCounts,
        firstFixtureDate: dates[0] || null,
        lastFixtureDate: dates[dates.length - 1] || null
      },

      teams: [...teams.values()],

      sampleFixtures: allFixtures.slice(0, 5).map(fixture => ({
        id: fixture.id || "",
        date: fixture.date || "",
        home: fixture.home || null,
        away: fixture.away || null,
        status: fixture.status || null,
        score: fixture.score ?? null,
        league: fixture.league || null
      })),

      pageSummary
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      diagnostic: "League Aggregate",
      error: error.message
    });
  }
});

// KICKOFF API LEAGUE TEAM VALIDATION
app.get("/api/test-kickoff-league-team-validation/:leagueId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const leagueId = String(req.params.leagueId || "").trim();
    const season = String(req.query.season || "2026").trim();

    const limit = 100;
const maxPages = Math.min(
  3,
  Math.max(1, Number(req.query.maxPages) || 1)
);

    let cursor = "0";
    let pageCount = 0;
    let nextCursor = null;

    const teams = new Map();
    const fixtureIds = new Set();
    const issues = [];

    let totalFixtures = 0;
    let missingTeamFixtures = 0;
    let wrongLeagueFixtures = 0;
    let duplicateFixtures = 0;
    let reachedEnd = false;
    let stoppedReason = "unknown";

    while (pageCount < maxPages) {
      const params = new URLSearchParams({
        league: leagueId,
        season,
        limit: String(limit),
        cursor
      });

      const response = await fetch(
        "https://api.kickoffapi.com/api/v2/fixtures?" +
        params.toString(),
        {
          headers: {
            "x-api-key": KICKOFF_API_KEY
          },
          signal: AbortSignal.timeout(20000)
        }
      );

      const body = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          provider: "KickoffAPI",
          failedCursor: cursor,
          error: body.error || body.message || body
        });
      }

      const fixtures = Array.isArray(body.data)
        ? body.data
        : [];

      pageCount++;
      totalFixtures += fixtures.length;

      fixtures.forEach(fixture => {
        const fixtureId = fixture.id
          ? String(fixture.id)
          : null;

        if (fixtureId) {
          if (fixtureIds.has(fixtureId)) {
            duplicateFixtures++;
          } else {
            fixtureIds.add(fixtureId);
          }
        }

        const home = fixture.home;
        const away = fixture.away;

        if (!home?.id || !away?.id) {
          missingTeamFixtures++;

          issues.push({
            type: "MISSING_TEAM",
            fixtureId: fixture.id || null,
            home: home || null,
            away: away || null
          });
        }

        const fixtureLeagueId = fixture.league?.id
          ? String(fixture.league.id)
          : null;

        if (
          fixtureLeagueId &&
          fixtureLeagueId !== leagueId
        ) {
          wrongLeagueFixtures++;

          issues.push({
            type: "WRONG_LEAGUE",
            fixtureId: fixture.id || null,
            expectedLeague: leagueId,
            actualLeague: fixtureLeagueId
          });
        }

        [
          { team: home, side: "home" },
          { team: away, side: "away" }
        ].forEach(({ team, side }) => {
          if (!team?.id) return;

          const id = String(team.id);

          if (!teams.has(id)) {
            teams.set(id, {
              id,
              names: [],
              logos: [],
              homeMatches: 0,
              awayMatches: 0,
              fixtureCount: 0
            });
          }

          const record = teams.get(id);

          if (team.name && !record.names.includes(team.name)) {
            record.names.push(team.name);
          }

          if (team.logo && !record.logos.includes(team.logo)) {
            record.logos.push(team.logo);
          }

          if (side === "home") {
            record.homeMatches++;
          } else {
            record.awayMatches++;
          }

          record.fixtureCount++;
        });
      });

      nextCursor = body.meta?.nextCursor ?? null;

      if (nextCursor === null) {
  reachedEnd = true;
  stoppedReason = "nextCursor_null";
  break;
}

if (fixtures.length === 0) {
  stoppedReason = "empty_page";
  break;
}

      if (String(nextCursor) === cursor) {
        return res.status(502).json({
          ok: false,
          message: "Pagination cursor did not change",
          cursor,
          pagesFetched: pageCount
        });
      }

      cursor = String(nextCursor);
    }

    const teamList = [...teams.values()].map(team => ({
      ...team,
      nameCount: team.names.length,
      logoCount: team.logos.length,
      nameConflict: team.names.length > 1,
      logoConflict: team.logos.length > 1,
      primaryName: team.names[0] || null,
      primaryLogo: team.logos[0] || null
    }));

    const nameConflicts = teamList.filter(
      team => team.nameConflict
    );

    const logoConflicts = teamList.filter(
      team => team.logoConflict
    );

    res.json({
      ok: true,
      provider: "KickoffAPI",
      diagnostic: "League Team Validation",
      requestedLeague: leagueId,
      requestedSeason: season,

      pagination: {
        pagesFetched: pageCount,
        pageLimit: limit,
        nextCursor,
        reachedEnd: nextCursor === null,
        maxPagesReached: pageCount >= maxPages && nextCursor !== null
      },

      summary: {
        totalFixtures,
        uniqueFixtureIds: fixtureIds.size,
        duplicateFixtures,
        uniqueTeams: teamList.length,
        missingTeamFixtures,
        wrongLeagueFixtures,
        nameConflictTeams: nameConflicts.length,
        logoConflictTeams: logoConflicts.length,
        teamsWithoutLogo: teamList.filter(
          team => team.logos.length === 0
        ).length
      },

      teams: teamList,
      issues
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      diagnostic: "League Team Validation",
      error: error.message
    });
  }
});

// KICKOFF API LEAGUE TEAM ANOMALY VALIDATION
app.get("/api/test-kickoff-league-team-anomalies/:leagueId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const leagueId = String(req.params.leagueId || "").trim();
    const season = String(req.query.season || "2026").trim();

    const limit = 100;
    const maxPages = 100;

    let cursor = "0";
    let pageCount = 0;
    let nextCursor = null;

    const allFixtures = [];
    const teams = new Map();
    const fixtureIds = new Set();

    let duplicateFixtures = 0;

    while (pageCount < maxPages) {
      const params = new URLSearchParams({
        league: leagueId,
        season,
        limit: String(limit),
        cursor
      });

      const response = await fetch(
        "https://api.kickoffapi.com/api/v2/fixtures?" +
        params.toString(),
        {
          headers: {
            "x-api-key": KICKOFF_API_KEY
          },
          signal: AbortSignal.timeout(20000)
        }
      );

      const body = await response.json();

      if (!response.ok) {
        return res.status(response.status).json({
          ok: false,
          provider: "KickoffAPI",
          failedCursor: cursor,
          error: body.error || body.message || body
        });
      }

      const fixtures = Array.isArray(body.data)
        ? body.data
        : [];

      pageCount++;
      allFixtures.push(...fixtures);

      fixtures.forEach(fixture => {
        const fixtureId = fixture.id
          ? String(fixture.id)
          : null;

        if (fixtureId) {
          if (fixtureIds.has(fixtureId)) {
            duplicateFixtures++;
          } else {
            fixtureIds.add(fixtureId);
          }
        }

        [
          { team: fixture.home, side: "home" },
          { team: fixture.away, side: "away" }
        ].forEach(({ team, side }) => {
          if (!team?.id) return;

          const id = String(team.id);

          if (!teams.has(id)) {
            teams.set(id, {
              id,
              names: [],
              homeMatches: 0,
              awayMatches: 0,
              matches: []
            });
          }

          const record = teams.get(id);

          if (
            team.name &&
            !record.names.includes(team.name)
          ) {
            record.names.push(team.name);
          }

          if (side === "home") {
            record.homeMatches++;
          } else {
            record.awayMatches++;
          }

          const opponent = side === "home"
            ? fixture.away
            : fixture.home;

           record.matches.push({
            fixtureId: fixture.id || null,
            date: fixture.date || null,
            side,
            opponent: opponent?.name || null,
            opponentId: opponent?.id || null,
            status: fixture.status?.short ||
              fixture.status?.long || "UNKNOWN",
            score: fixture.score || null,
            
            rawFixture: fixture
          });
        });
      });

      nextCursor = body.meta?.nextCursor ?? null;


      if (nextCursor === null || fixtures.length === 0) {
        break;
      }

      if (String(nextCursor) === cursor) {
        return res.status(502).json({
          ok: false,
          message: "Pagination cursor did not change",
          cursor,
          pagesFetched: pageCount
        });
      }

      cursor = String(nextCursor);
    }

    const teamList = [...teams.values()].map(team => ({
      id: team.id,
      names: team.names,
      name: team.names[0] || null,
      homeMatches: team.homeMatches,
      awayMatches: team.awayMatches,
      fixtureCount: team.matches.length,
      matches: team.matches
    }));

    const counts = teamList
      .map(team => team.fixtureCount)
      .sort((a, b) => a - b);

    const middle = Math.floor(counts.length / 2);

    const medianFixtures = counts.length === 0
      ? 0
      : counts.length % 2 === 0
        ? (counts[middle - 1] + counts[middle]) / 2
        : counts[middle];

    const lowThreshold = medianFixtures * 0.5;
    const highThreshold = medianFixtures * 1.5;

    const anomalies = teamList.filter(team =>
      team.fixtureCount < lowThreshold ||
      team.fixtureCount > highThreshold ||
      team.names.length > 1
    );

    const allAppearances = teamList.reduce(
      (sum, team) => sum + team.fixtureCount,
      0
    );

    res.json({
      ok: true,
      provider: "KickoffAPI",
      diagnostic: "League Team Anomaly Validation",
      requestedLeague: leagueId,
      requestedSeason: season,

      pagination: {
        pagesFetched: pageCount,
        pageLimit: limit,
        nextCursor,
        reachedEnd: nextCursor === null,
        maxPagesReached:
          pageCount >= maxPages && nextCursor !== null
      },

      summary: {
        totalFixtures: allFixtures.length,
        uniqueFixtureIds: fixtureIds.size,
        duplicateFixtures,
        uniqueTeams: teamList.length,
        totalTeamAppearances: allAppearances,
        medianFixturesPerTeam: medianFixtures,
        averageFixturesPerTeam: teamList.length
          ? Number(
              (allAppearances / teamList.length).toFixed(2)
            )
          : 0,
        lowThreshold,
        highThreshold,
        anomalyTeams: anomalies.length
      },

      teams: teamList.map(({ matches, ...team }) => team),

      anomalies: anomalies.map(team => ({
        ...team,
        matches: team.matches
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      diagnostic: "League Team Anomaly Validation",
      error: error.message
    });
  }
});

// KICKOFF API TEAM IDENTITY VALIDATION
app.get("/api/test-kickoff-team-identity/:teamId", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY) {
      return res.status(503).json({
        ok: false,
        message: "KICKOFF_API_KEY is missing"
      });
    }

    const teamId = String(req.params.teamId || "").trim();

    if (!teamId) {
      return res.status(400).json({
        ok: false,
        message: "Team ID is required"
      });
    }

    const params = new URLSearchParams({
      limit: "2000",
      cursor: String(req.query.cursor || "0")
    });

    const response = await fetch(

      "https://api.kickoffapi.com/api/v2/teams?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(30000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const allTeams = Array.isArray(body.data)
      ? body.data
      : [];

    const exactIdMatches = allTeams.filter(team =>
      String(team.id) === teamId
    );

    const nameMatches = allTeams.filter(team =>
      String(team.name || "").trim().toLowerCase() === "sveikata"
    );

    res.json({
      ok: true,
      provider: "KickoffAPI",
      diagnostic: "Team Identity Validation",
      requestedTeamId: teamId,

      directory: {
        returnedTeams: allTeams.length,
        totalRows: body.meta?.totalRows ?? null,
        count: body.meta?.count ?? null,
        cursor: body.meta?.cursor ?? null,
        nextCursor: body.meta?.nextCursor ?? null,
        source: body.meta?.source ?? null
      },

      summary: {
        exactIdFound: exactIdMatches.length > 0,
        exactIdMatchCount: exactIdMatches.length,
        sameNameFound: nameMatches.length > 0,
        sameNameCount: nameMatches.length
      },

      exactIdMatches: exactIdMatches.map(team => ({
        id: team.id || null,
        name: team.name || null,
        country: team.country || null,
        website: team.website || null,
        source: team.source || null,
        raw: team
      })),

      sameNameMatches: nameMatches.map(team => ({
        id: team.id || null,
        name: team.name || null,
        country: team.country || null,
        website: team.website || null,
        source: team.source || null
      }))
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      provider: "KickoffAPI",
      diagnostic: "Team Identity Validation",
      error: error.message
    });
  }
});
// SUPABASE CONNECTION TEST
app.get("/api/test-supabase", async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({
        ok: false,
        message: "Supabase environment variables are missing"
      });
    }

    const { data, error } = await supabase
      .from("teams")
      .select("id")
      .limit(1);

    if (error) {
      return res.status(500).json({
        ok: false,
        provider: "Supabase",
        message: error.message
      });
    }

    res.json({
      ok: true,
      provider: "Supabase",
      connected: true,
      table: "teams",
      readable: true,
      returnedRows: data.length
    });

  } catch (error) {
    res.status(500).json({
      ok: false,
      provider: "Supabase",
      message: error.message
    });
  }
});

// SUPABASE ALL TABLES CONNECTION TEST
app.get("/api/test-supabase-tables", async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({
        ok: false,
        message: "Supabase environment variables are missing"
      });
    }

    const tables = [
      "teams",
      "team_provider_ids",
      "team_aliases",
      "unresolved_teams",
      "competitions",
      "competition_provider_ids",
      "team_competitions"
    ];

    const results = await Promise.all(
      tables.map(async (table) => {
        const { data, error } = await supabase
          .from(table)
          .select("id")
          .limit(1);

        return {
          table,
          readable: !error,
          returnedRows: data ? data.length : 0,
          error: error ? error.message : null
        };
      })
    );

    const allReadable = results.every(
      result => result.readable
    );

    res.status(allReadable ? 200 : 500).json({
      ok: allReadable,
      provider: "Supabase",
      diagnostic: "All Tables Connection Test",
      totalTables: tables.length,
      readableTables: results.filter(
        result => result.readable
      ).length,
      failedTables: results.filter(
        result => !result.readable
      ).length,
      results
    });

  } catch (error) {
    res.status(500).json({
      ok: false,
      provider: "Supabase",
      message: error.message
    });
  }
});


// GLOBAL TEAM REGISTRY - UNICODE SAFE NORMALIZATION
function normalizeTeamText(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

// GLOBAL TEAM REGISTRY - BULK SAFE IMPORT PREVIEW
app.get("/api/registry/import-preview", async (req, res) => {
  try {
    if (!KICKOFF_API_KEY || !supabase) {
      return res.status(503).json({
        ok: false,
        message: "KickoffAPI or Supabase configuration is missing"
      });
    }

    
const rawCursor = String(req.query.cursor ?? "0").trim();

if (
  !/^\d+$/.test(rawCursor) ||
  !Number.isSafeInteger(Number(rawCursor))
) {
  return res.status(400).json({
    ok: false,
    message: "Invalid pagination cursor"
  });
}

const cursor = rawCursor;

    const requestedLimit = Number(req.query.limit || 500);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(500, Math.max(1, Math.floor(requestedLimit)))
      : 500;

    const params = new URLSearchParams({
      limit: String(limit),
      cursor
    });

    const response = await fetch(
      "https://api.kickoffapi.com/api/v2/teams?" +
      params.toString(),
      {
        headers: {
          "x-api-key": KICKOFF_API_KEY
        },
        signal: AbortSignal.timeout(60000)
      }
    );

    const body = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        provider: "KickoffAPI",
        error: body.error || body.message || body
      });
    }

    const sourceTeams = Array.isArray(body.data)
      ? body.data
      : [];

    
const validTeams = sourceTeams.filter(team =>
  team &&
  typeof team === "object" &&
  team.id !== null &&
  team.id !== undefined &&
  String(team.id).trim() !== "" &&
  team.name !== null &&
  team.name !== undefined &&
  String(team.name).trim() !== ""
);


    const providerIds = validTeams.map(team =>
      String(team.id)
    );

    const uniqueIds = [...new Set(providerIds)];

    let existing = [];

    if (uniqueIds.length > 0) {
      const { data, error } = await supabase
        .from("team_provider_ids")
        .select("provider_team_id, team_id")
        .eq("provider", "kickoffapi")
        .in("provider_team_id", uniqueIds);

      if (error) {
        return res.status(500).json({
          ok: false,
          provider: "Supabase",
          message: error.message
        });
      }

      existing = data || [];
    }

    const existingMap = new Map(
      existing.map(item => [
        item.provider_team_id,
        item.team_id
      ])
    );

    const seenIds = new Set();

    const preview = validTeams.map(team => {
      const providerId = String(team.id);
      const existingTeamId = existingMap.get(providerId);

      const name = String(team.name).trim();
      const countryName = team.country || null;
      
      
const normalizedName = normalizeTeamText(name);

const normalizedCountry = normalizeTeamText(
  countryName
);
  

      const lowerName = name.toLowerCase();

      let classificationHint = "needs_review";
      let classificationReason = "Insufficient identity evidence";

      // Explicit competition/team identity keywords only.
      const womenPattern =
        /\b(women|woman|ladies|lady|female|feminino|feminina|femenino|femenina|wfc)\b/i;

      const futsalPattern =
        /\bfutsal\b/i;

      const youthPattern =
        /\b(u[-\s]?(?:1[0-9]|2[0-3])|under[-\s]?(?:1[0-9]|2[0-3])|youth|junior|juniors|academy|reserves?|b team)\b/i;

      // Avoid ambiguous indicators such as AC, SC, Sporting or Athletic.
      const strongClubPattern =
        /\b(fc|afc|cf|fk|cd|sv|football club)\b/i;

      if (womenPattern.test(lowerName)) {
        classificationHint = "women_candidate";
        classificationReason = "Explicit women's football keyword detected";
      } else if (futsalPattern.test(lowerName)) {
        classificationHint = "futsal_candidate";
        classificationReason = "Explicit futsal keyword detected";
      } else if (youthPattern.test(lowerName)) {
        classificationHint = "youth_candidate";
        classificationReason = "Explicit youth, junior, academy or reserve keyword detected";
      } else if (
        /\bnational team\b|\bnational football team\b/i.test(lowerName)
      ) {
        classificationHint = "national_candidate";
        classificationReason = "Explicit national team wording detected";
      } else if (
        normalizedCountry &&
        normalizedName === normalizedCountry
      ) {
        classificationHint = "national_candidate";
        classificationReason = "Team name exactly matches country name; manual verification required";
      } else if (strongClubPattern.test(lowerName)) {
        classificationHint = "club_candidate";
        classificationReason = "Strong club-name indicator detected";
      }
 
const duplicateInBatch = seenIds.has(providerId);
seenIds.add(providerId);


      return {
        provider: "kickoffapi",
        providerTeamId: providerId,
        name,
        countryName,
        website: team.website || null,
        source: team.source || null,
        providerType: team.type || team.category || null,
                teamType: "unknown",
        classificationHint,
        classificationReason,
        duplicateInBatch,
        alreadyImported: Boolean(existingTeamId),
        existingMasterTeamId: existingTeamId || null
      };
    });

// COUNT ONLY UNIQUE PROVIDER TEAM IDs
const uniquePreview = preview.filter(
  team => !team.duplicateInBatch
);

const duplicateCount = preview.filter(
  team => team.duplicateInBatch
).length;

const nationalCandidates = uniquePreview.filter(
  team => team.classificationHint === "national_candidate"
).length;

const clubCandidates = uniquePreview.filter(
  team => team.classificationHint === "club_candidate"
).length;

const womenCandidates = uniquePreview.filter(
  team => team.classificationHint === "women_candidate"
).length;

const youthCandidates = uniquePreview.filter(
  team => team.classificationHint === "youth_candidate"
).length;

const futsalCandidates = uniquePreview.filter(
  team => team.classificationHint === "futsal_candidate"
).length;

const needsReview = uniquePreview.filter(
  team => team.classificationHint === "needs_review"
).length;

const alreadyImportedCount = uniquePreview.filter(
  team => team.alreadyImported
).length;

const newTeamsCount = uniquePreview.filter(
  team => !team.alreadyImported
).length;


    res.json({
      ok: true,
      diagnostic: "Global Team Registry Bulk Import Preview",
      mode: "READ_ONLY",
      provider: "KickoffAPI",

      pagination: {
        requestedCursor: cursor,
        requestedLimit: limit,
        returnedTeams: sourceTeams.length,
        nextCursor: body.meta?.nextCursor ?? null,
        hasMore: body.meta?.nextCursor != null
      },

      
summary: {
  sourceTeams: sourceTeams.length,
  validTeams: validTeams.length,
  invalidTeams: sourceTeams.length - validTeams.length,
  uniqueProviderIds: uniqueIds.length,
  duplicateProviderIds: duplicateCount,
  alreadyImported: alreadyImportedCount,
  newTeams: newTeamsCount,
  nationalCandidates,
  clubCandidates,
  womenCandidates,
  youthCandidates,
  futsalCandidates,
  needsReview
},


      classificationNote:
        "Classification hints are preliminary only. All teamType values remain unknown until verified.",

      teams: preview
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      diagnostic: "Global Team Registry Bulk Import Preview",
      error: error.message
    });
  }
});


// PHASE 2 - OPENFOOTBALL TEAM IDENTITY VALIDATION
app.get("/api/registry/phase2-identity-check", async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({
        ok: false,
        mode: "READ_ONLY",
        error: "Supabase configuration is missing"
      });
    }

    const leagues = [
      {
        id: "EPL",
        name: "Premier League",
        country: "England",
        file: "en.1.json"
      },
      {
        id: "LL",
        name: "La Liga",
        country: "Spain",
        file: "es.1.json"
      },
      {
        id: "SA",
        name: "Serie A",
        country: "Italy",
        file: "it.1.json"
      },
      {
        id: "BL",
        name: "Bundesliga",
        country: "Germany",
        file: "de.1.json"
      },
      {
        id: "L1",
        name: "Ligue 1",
        country: "France",
        file: "fr.1.json"
      }
    ];

    const normalize = value =>
      String(value || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]/g, "");

    // READ SUPABASE TABLES ONLY
    async function readAllRows(table) {
      const rows = [];
      const pageSize = 500;
      const maxRows = 10000;

      for (
        let offset = 0;
        offset < maxRows;
        offset += pageSize
      ) {
        const { data, error } = await supabase
          .from(table)
          .select("*")
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw new Error(
            table + ": " + error.message
          );
        }

        const page = data || [];
        rows.push(...page);

        if (page.length < pageSize) {
          return {
            rows,
            truncated: false
          };
        }
      }

      return {
        rows,
        truncated: true
      };
    }

    // FETCH FIVE OPENFOOTBALL FILES
    const leagueResults = await Promise.all(
      leagues.map(async league => {
        const url =
          "https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/" +
          league.file;

        const response = await fetch(url, {
          signal: AbortSignal.timeout(20000)
        });

        if (!response.ok) {
          throw new Error(
            league.name +
            " OpenFootball HTTP " +
            response.status
          );
        }

        const body = await response.json();
        const matches = Array.isArray(body.matches)
          ? body.matches
          : [];

        const names = new Set();

        for (const match of matches) {
          if (match.team1) names.add(match.team1);
          if (match.team2) names.add(match.team2);
        }

        return {
          ...league,
          totalMatches: matches.length,
          teams: [...names]
        };
      })
    );

    // READ REGISTRY DATA
    const [teamResult, aliasResult] =
      await Promise.all([
        readAllRows("teams"),
        readAllRows("team_aliases")
      ]);

    const registryTeams = teamResult.rows;
    const registryAliases = aliasResult.rows;

    
    // BUILD IDENTITY INDEXES
    const canonicalMap = new Map();
    const aliasMap = new Map();

    function addToMap(map, key, id) {
      if (!key || !id) return;

      if (!map.has(key)) {
        map.set(key, new Set());
      }

      map.get(key).add(String(id));
    }

    const teamNames = new Map();
    const teamCountries = new Map();

    for (const team of registryTeams) {
      const id = team.id;
      const name =
        team.name ||
        team.team_name ||
        team.display_name ||
        team.club_name ||
        "";

      if (!id || !name) continue;

      const teamId = String(id);

      teamNames.set(teamId, name);
      teamCountries.set(
        teamId,
        team.country_name || null
      );

      addToMap(
        canonicalMap,
        normalize(name),
        teamId
      );
    }

    for (const alias of registryAliases) {
      const name =
        alias.alias ||
        alias.alias_name ||
        alias.name ||
        "";

      if (!name || !alias.team_id) continue;

      addToMap(
        aliasMap,
        normalize(name),
        alias.team_id
      );
    }

    // VALIDATE EVERY SOURCE TEAM
    const results = leagueResults.map(league => {
      const competitionCountryKey = normalize(
        league.country || ""
      );

      const teams = league.teams.map(name => {
        const key = normalize(name);

        const exactIds = [
          ...(canonicalMap.get(key) || [])
        ];

        const aliasIds = [
          ...(aliasMap.get(key) || [])
        ];

        let status = "unmatched";
        let matchedIds = [];

        if (exactIds.length === 1) {
          status = "exact_name";
          matchedIds = exactIds;

        } else if (exactIds.length > 1) {
          status = "ambiguous";
          matchedIds = exactIds;

        } else if (aliasIds.length === 1) {
          status = "alias";
          matchedIds = aliasIds;

        } else if (aliasIds.length > 1) {
          status = "ambiguous";
          matchedIds = aliasIds;
        }

        // Competition country is only a review hint.
        // It is NOT proof of the source team's country.
        const countryContextCandidates = matchedIds.filter(id => {
          const registryCountryKey = normalize(
            teamCountries.get(id) || ""
          );

          return (
            competitionCountryKey &&
            registryCountryKey &&
            competitionCountryKey === registryCountryKey
          );
        });

        return {
          sourceName: name,
          normalizedName: key,
          status,
          countryContextCandidateTeamId:
            status === "ambiguous" &&
            countryContextCandidates.length === 1
              ? countryContextCandidates[0]
              : null,
          matchedTeams: matchedIds.map(id => ({
            teamId: id,
            name: teamNames.get(id) || null,
            countryName: teamCountries.get(id) || null
          }))
        };
      });

      return {
        id: league.id,
        competition: league.name,
        country: league.country,
        totalMatches: league.totalMatches,
        uniqueTeams: teams.length,
        exactNameMatches: teams.filter(
          t => t.status === "exact_name"
        ).length,
        aliasMatches: teams.filter(
          t => t.status === "alias"
        ).length,
        unmatched: teams.filter(
          t => t.status === "unmatched"
        ).length,
        ambiguous: teams.filter(
          t => t.status === "ambiguous"
        ).length,
        countryContextCandidates: teams.filter(
          t => t.countryContextCandidateTeamId !== null
        ).length,
        teams
      };
    });

    const allTeams = results.flatMap(
      league => league.teams.map(team => ({
        competition: league.competition,
        ...team
      }))
    );

    const summary = {
      competitions: results.length,
      totalMatches: leagueResults.reduce(
        (sum, item) => sum + item.totalMatches,
        0
      ),
      sourceTeams: allTeams.length,
      registryTeams: registryTeams.length,
      registryAliases: registryAliases.length,
      exactNameMatches: allTeams.filter(
        t => t.status === "exact_name"
      ).length,
      aliasMatches: allTeams.filter(
        t => t.status === "alias"
      ).length,
      unmatched: allTeams.filter(
        t => t.status === "unmatched"
      ).length,
      ambiguous: allTeams.filter(
        t => t.status === "ambiguous"
      ).length,
      countryContextCandidates: allTeams.filter(
        t => t.countryContextCandidateTeamId !== null
      ).length
    };

    res.json({
      ok: true,
      diagnostic: "Phase 2 Team Identity Validation",
      mode: "READ_ONLY",
      season: "2026-27",
      databaseModified: false,
      summary,
      pagination: {
        teamsTableTruncated: teamResult.truncated,
        aliasesTableTruncated: aliasResult.truncated
      },
      competitions: results
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      diagnostic: "Phase 2 Team Identity Validation",
      mode: "READ_ONLY",
      databaseModified: false,
      error: error.message
    });
  }
});

// STATIC FRONTEND
app.use(
  express.static(path.join(__dirname, "../public"))
);


// FRONTEND FALLBACK
app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "../public/index.html")
  );
});

// START SERVER — MUST BE LAST
app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `FOOTBALL WORLD listening on ${PORT}`
  );
});
