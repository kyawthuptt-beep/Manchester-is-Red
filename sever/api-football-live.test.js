const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");

process.env.API_FOOTBALL_KEY = "mock-api-football-key";

const upstreamUrl = "https://v3.football.api-sports.io/fixtures?live=all";
const originalFetch = global.fetch;
let upstreamCalls = 0;
let server;
let baseUrl;

global.fetch = async (input, options) => {
  const url = typeof input === "string" ? input : input.url;

  if (url === upstreamUrl) {
    upstreamCalls += 1;
    assert.equal(options.headers["x-apisports-key"], "mock-api-football-key");

    return new Response(JSON.stringify({
      errors: {},
      results: 1,
      response: [{
        fixture: {
          id: 123456,
          date: "2026-12-27T12:00:00+00:00",
          status: { short: "2H", long: "Second Half", elapsed: 67 }
        },
        league: { name: "Premier League", country: "England" },
        teams: {
          home: { name: "Manchester United", logo: "https://example.test/home.png" },
          away: { name: "Liverpool", logo: "https://example.test/away.png" }
        },
        goals: { home: 2, away: 1 }
      }]
    }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }

  return originalFetch(input, options);
};

const app = require("./server");

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  global.fetch = originalFetch;
  if (server) {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
});

test("GET /api/live-football maps fixtures and serves the second request from cache", async () => {
  const firstResponse = await originalFetch(`${baseUrl}/api/live-football`);
  assert.equal(firstResponse.status, 200);
  const first = await firstResponse.json();

  assert.equal(first.mode, "live");
  assert.equal(first.source, "API-Football");
  assert.equal(first.cached, false);
  assert.equal(first.total, 1);
  assert.equal(first.dailyRequests, 1);
  assert.equal(first.dailySoftLimit, 90);
  assert.deepEqual(first.matches[0], {
    id: 123456,
    date: "2026-12-27T12:00:00+00:00",
    league: "Premier League",
    country: "England",
    home: "Manchester United",
    homeLogo: "https://example.test/home.png",
    away: "Liverpool",
    awayLogo: "https://example.test/away.png",
    homeScore: 2,
    awayScore: 1,
    score: "2 - 1",
    status: "2H",
    statusText: "Second Half",
    minute: 67
  });

  const secondResponse = await originalFetch(`${baseUrl}/api/live-football`);
  assert.equal(secondResponse.status, 200);
  const second = await secondResponse.json();

  assert.equal(second.cached, true);
  assert.equal(second.total, 1);
  assert.equal(upstreamCalls, 1, "cache should prevent a second upstream request");
});
