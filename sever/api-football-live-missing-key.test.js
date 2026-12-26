const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

test("GET /api/live-football returns 503 when API_FOOTBALL_KEY is missing", () => {
  const script = [
    "const app = require(\"./server\");",
    "const server = app.listen(0, \"127.0.0.1\", async () => {",
    "  try {",
    "    const response = await fetch(\"http://127.0.0.1:\" + server.address().port + \"/api/live-football\");",
    "    const body = await response.json();",
    "    process.stdout.write(JSON.stringify({ status: response.status, body }));",
    "  } catch (error) { console.error(error); process.exitCode = 1; }",
    "  finally { server.close(); }",
    "});"
  ].join("\\n");
  const env = { ...process.env, API_FOOTBALL_KEY: "" };
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: __dirname,
    encoding: "utf8",
    timeout: 10000,
    env
  });

  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.status, 503);
  assert.equal(output.body.mode, "unavailable");
  assert.equal(output.body.source, "API-Football");
  assert.equal(output.body.error, "API_FOOTBALL_KEY is missing");
  assert.deepEqual(output.body.matches, []);
});
