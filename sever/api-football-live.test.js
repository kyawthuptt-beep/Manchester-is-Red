const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");

process.env.API_FOOTBALL_KEY = "mock-api-football-key";

const upstreamUrl = "https://v3.football.api-sports.io/fixtures?live=all";
const originalFetch = global.fetch;
const originalDateNow = Date.now;
const currentUtcDay = new Date().toISOString().slice(0, 10);
let mockNow = Date.parse(currentUtcDay + "T00:01:00.000Z");
Date.now = () => mockNow;

let upstreamCalls = 0;
let upstreamHandler;
let server;
let baseUrl;

const successPayload = {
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
};

const successResponse = () => new Response(JSON.stringify(successPayload), {
  status: 200,
  headers: { "content-type": "application/json" }
});

global.fetch = async (input, options) => {
  const url = typeof input === "string" ? input : input.url;

  if (url === upstreamUrl) {
    upstreamCalls += 1;
    assert.equal(options.headers["x-apisports-key"], "mock-api-football-key");
    return upstreamHandler();
  }

  return originalFetch(input, options);
};

upstreamHandler = async () => successResponse();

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
  Date.now = originalDateNow;
  if (server) {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
});

const getLiveMatches = () => originalFetch(`${baseUrl}/api/live-football`);

test("GET /api/live-football handles mapping, cache, upstream errors, concurrent requests and the daily soft limit", async () => {
  // Successful response and fixture mapping.
  const firstResponse = await getLiveMatches();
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

  // A fresh cache must avoid another upstream request.
  const cachedResponse = await getLiveMatches();
  assert.equal(cachedResponse.status, 200);
  const cached = await cachedResponse.json();
  assert.equal(cached.cached, true);
  assert.equal(cached.total, 1);
  assert.equal(upstreamCalls, 1);

  // An upstream HTTP error must become a controlled 502 response.
  mockNow += 15 * 60 * 1000 + 1;
  upstreamHandler = async () => new Response(JSON.stringify({
    errors: { token: "mock invalid token" },
    response: []
  }), {
    status: 403,
    headers: { "content-type": "application/json" }
  });

  const errorResponse = await getLiveMatches();
  assert.equal(errorResponse.status, 502);
  const errorBody = await errorResponse.json();
  assert.equal(errorBody.mode, "error");
  assert.equal(errorBody.source, "API-Football");
  // On upstream failure, keep the last known good cache available as fallback.
  assert.deepEqual(errorBody.matches, first.matches);

  // A successful HTTP response with an invalid payload must fail safely.
  mockNow += 15 * 60 * 1000 + 1;
  upstreamHandler = async () => new Response(JSON.stringify({ errors: {}, response: null }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
  const invalidPayloadResponse = await getLiveMatches();
  assert.equal(invalidPayloadResponse.status, 502);
  const invalidPayloadBody = await invalidPayloadResponse.json();
  assert.equal(invalidPayloadBody.mode, "error");
  assert.deepEqual(invalidPayloadBody.matches, first.matches);

  // Network failures must become controlled 502 responses.
  mockNow += 15 * 60 * 1000 + 1;
  upstreamHandler = async () => { throw new Error("mock network failure"); };
  const networkErrorResponse = await getLiveMatches();
  assert.equal(networkErrorResponse.status, 502);
  const networkErrorBody = await networkErrorResponse.json();
  assert.equal(networkErrorBody.mode, "error");
  assert.match(networkErrorBody.error, /mock network failure/);
  assert.deepEqual(networkErrorBody.matches, first.matches);

  // Concurrent requests share one upstream request and one counter increment,
  // including when that shared upstream request fails.
  mockNow += 15 * 60 * 1000 + 1;
  let signalStarted;
  let releaseFailure;
  const upstreamStarted = new Promise(resolve => {
    signalStarted = resolve;
  });
  const failureGate = new Promise(resolve => {
    releaseFailure = resolve;
  });
  upstreamHandler = async () => {
    signalStarted();
    await failureGate;
    return new Response(JSON.stringify({
      errors: { token: "mock concurrent failure" },
      response: []
    }), {
      status: 403,
      headers: { "content-type": "application/json" }
    });
  };

  const pendingFirst = getLiveMatches();
  await upstreamStarted;
  const pendingSecond = getLiveMatches();
  // Allow the second HTTP request to reach Express and join the in-flight promise.
  await new Promise(resolve => setTimeout(resolve, 100));
  releaseFailure();

  const [concurrentFirst, concurrentSecond] = await Promise.all([
    pendingFirst,
    pendingSecond
  ]);
  assert.equal(concurrentFirst.status, 502);
  assert.equal(concurrentSecond.status, 502);
  const concurrentFirstBody = await concurrentFirst.json();
  const concurrentSecondBody = await concurrentSecond.json();
  assert.deepEqual(concurrentFirstBody.matches, first.matches);
  assert.deepEqual(concurrentSecondBody.matches, first.matches);

  // The two concurrent requests must have caused only one upstream call.
  assert.equal(upstreamCalls, 5);

  // Advance just beyond the cache TTL for each successful upstream request.
  // Starting from one counted success, both failures should have been rolled
  // back, leaving the counter at one before this loop.
  upstreamHandler = successResponse;
  let lastSuccess;
  for (let i = 0; i < 89; i += 1) {
    mockNow += 15 * 60 * 1000 + 1;
    const response = await getLiveMatches();
    assert.equal(response.status, 200, `request ${i + 1} should remain under the limit`);
    lastSuccess = await response.json();
    assert.equal(lastSuccess.cached, false);
  }

  assert.equal(lastSuccess.dailyRequests, 90);
  assert.equal(lastSuccess.dailySoftLimit, 90);

  // Once the cache expires, the next upstream request must be blocked.
  mockNow += 15 * 60 * 1000 + 1;
  const limitedResponse = await getLiveMatches();
  assert.equal(limitedResponse.status, 429);
  const limited = await limitedResponse.json();
  assert.equal(limited.mode, "rate_limited");
  assert.equal(limited.dailyRequests, 90);
  assert.equal(limited.dailyLimit, 90);
  assert.equal(upstreamCalls, 94);
});
