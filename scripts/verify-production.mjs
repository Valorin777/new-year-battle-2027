/** Checks the published static subpath against a separate, real live server. */
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, webkit } from "@playwright/test";

const root = resolve("dist");
const prefix = "/new-year-battle-2027/";
const output = resolve(".verification/production-smoke");
const resultSnapshot = process.env.NYB_RESULT_SNAPSHOT
  ? JSON.parse(await readFile(resolve(process.env.NYB_RESULT_SNAPSHOT), "utf8"))
  : null;
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
const frontend = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!pathname.startsWith(prefix)) {
      res.writeHead(404).end();
      return;
    }
    const path = resolve(
      root,
      decodeURIComponent(pathname.slice(prefix.length)) || "index.html",
    );
    if (!path.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    const bytes = await readFile(path);
    res.writeHead(200, {
      "Content-Type": mime[extname(path)] || "application/octet-stream",
    });
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => frontend.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${frontend.address().port}${prefix}`;
await mkdir(output, { recursive: true });

async function bootBackend() {
  const source = `
    import {createShowServer} from './server/index.ts';
    import {rehearsalScenario} from './engine/rehearsal-content.ts';
    import {mkdtempSync,mkdirSync} from 'node:fs';
    import {resolve} from 'node:path';
    import {recycle} from './server/recycle.ts';
    mkdirSync('.verification',{recursive:true});
    const directory=mkdtempSync(resolve('.verification/static-live-'));
    const scenario=structuredClone(rehearsalScenario);
    const round=scenario.rounds[0]; const question=round.questions[0];
    question.durations=[3,5,8,12,18]; round.questions=[question]; round.introSeconds=2;
    scenario.rounds=[round]; scenario.reserves=[]; scenario.tieBreakers=[];
    Object.assign(scenario.settings,{autopilot:true,golden:false,countdownSeconds:1,answerSeconds:2,revealSeconds:1,breakSeconds:1});
    process.env.NYB_PUBLIC_URL=${JSON.stringify(url)};
    const show=createShowServer({dataDir:directory,quiet:true,scenario,adminPassword:'static-check-only',joinCode:'727272'});
    const address=await show.start(0,'127.0.0.1');process.send({port:address.port});
    process.once('SIGTERM',async()=>{await show.close();recycle(directory,resolve('.verification'));process.exit(0)});
  `;
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", source],
    { cwd: process.cwd(), stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  const address = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Live verification server did not start.")),
      30000,
    );
    child.once("error", reject);
    child.once("exit", (code) =>
      reject(new Error(`Live verification server exited: ${code}`)),
    );
    child.once("message", (data) => {
      clearTimeout(timer);
      resolve(`http://127.0.0.1:${data.port}`);
    });
  });
  return {
    child,
    address,
    async close() {
      if (child.exitCode !== null) return;
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
    },
  };
}
function wav() {
  const rate = 16000,
    frames = rate * 45,
    bytes = Buffer.alloc(44 + frames * 2);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    bytes.writeInt16LE(
      Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 6500),
      44 + i * 2,
    );
  return bytes;
}
const report = {
  date: new Date().toISOString(),
  scope:
    "Built static subpath with real live REST/Socket.IO server, three browser-emulated phones and actual Web Audio. One-question fixture; full 36-question coverage is test:e2e. No simulation route or virtual TV. Physical devices and Wi-Fi are outside this check.",
  browsers: [],
};
try {
  for (const [name, type] of [
    ["chromium", chromium],
    ["webkit", webkit],
  ]) {
    console.log(`Checking live static production in ${name}`);
    const backend = await bootBackend();
    let browser;
    try {
      const login = await fetch(backend.address + "/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "admin",
          password: "static-check-only",
          name: "Production check",
        }),
      });
      const auth = await login.json();
      assert(auth.token);
      const headers = {
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "application/json",
      };
      const api = async (path, method = "GET", data) => {
        const response = await fetch(backend.address + path, {
          method,
          headers,
          ...(data ? { body: JSON.stringify(data) } : {}),
        });
        const result = await response.json();
        assert(response.ok, result.error);
        return result;
      };
      const mediaForm = new FormData();
      mediaForm.set(
        "file",
        new Blob([wav()], { type: "audio/wav" }),
        "original-production-control.wav",
      );
      const media = await (
        await fetch(backend.address + "/api/admin/media", {
          method: "POST",
          headers: { Authorization: headers.Authorization },
          body: mediaForm,
        })
      ).json();
      assert(media.id);
      await api("/api/admin/media/" + media.id, "PATCH", {
        duration: 45,
        peaks: Array(256).fill(0.1984),
        valid: true,
      });
      const scenario = await api("/api/admin/scenario");
      scenario.rounds[0].questions[0].mediaId = media.id;
      await api("/api/admin/scenario", "PUT", { scenario });
      browser = await type.launch();
      const errors = [],
        contexts = [];
      const make = async (mobile) => {
        const context = await browser.newContext({
          viewport: mobile
            ? { width: 390, height: 844 }
            : { width: 1440, height: 900 },
          reducedMotion: "reduce",
          ...(mobile ? { isMobile: true, hasTouch: true } : {}),
        });
        contexts.push(context);
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        return page;
      };
      const host = await make(name === "webkit");
      await host.goto(url + "#/?server=" + encodeURIComponent(backend.address));
      await host.locator(".show-home").waitFor();
      await host.evaluate(() => document.fonts.ready);
      assert.equal(
        await host.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      assert.equal(
        await host.getByRole("button", { name: /репетиц/i }).count(),
        0,
      );
      assert.equal(
        await host
          .locator('a[href*="rehearsal"],a[href*="design-lab"]')
          .count(),
        0,
      );
      await host.screenshot({
        path: `${output}/home-${name}.png`,
        fullPage: true,
      });
      await host
        .getByRole("button", { name: "Управление игрой", exact: true })
        .click();
      assert.equal(
        await host.locator("[role=dialog] input:visible").count(),
        1,
      );
      await host
        .getByLabel("Код организатора", { exact: true })
        .fill("static-check-only");
      await host
        .getByRole("button", { name: "Войти в управление", exact: true })
        .click();
      await host.locator(".simple-setup").waitFor();
      await host.goto(url + "#/host");
      await host.locator(".simple-host").waitFor();
      const phoneLink = await host
        .getByRole("link", { name: "Ссылка для телефонов ↗", exact: true })
        .getAttribute("href");
      assert(phoneLink.startsWith(url));
      assert(phoneLink.includes("server="));
      const phones = [],
        narrowChecks = [];
      for (let i = 0; i < 3; i++) {
        const phone = await make(true);
        phones.push(phone);
        await phone.goto(phoneLink);
        await phone.locator(".show-team-choice").first().waitFor();
        assert.equal(await phone.locator(".show-team-choice").count(), 3);
        assert.equal(
          await phone
            .locator(
              "input[name=game-code]:visible,input[name=server-url]:visible",
            )
            .count(),
          0,
        );
        await phone
          .getByLabel("Как вас зовут?", { exact: true })
          .fill(`Друг ${i + 1}`);
        await phone.locator(".show-team-choice").nth(i).tap();
        if (i === 0) {
          for (const width of [320, 360, 390]) {
            await phone.setViewportSize({ width, height: 844 });
            assert.equal(
              await phone.evaluate(
                () => document.documentElement.scrollWidth > innerWidth,
              ),
              false,
            );
            const action = await phone
              .getByRole("button", { name: "Войти в команду", exact: true })
              .boundingBox();
            assert(action && action.y + action.height <= 844);
            narrowChecks.push({
              surface: "join",
              width,
              actionBottom: action.y + action.height,
              overflow: false,
            });
          }
        }
        await phone
          .getByRole("button", { name: "Войти в команду", exact: true })
          .tap();
        await phone.locator(".show-play-page").waitFor();
      }
      const tvLink = host.getByRole("link", {
        name: "Открыть ТВ ↗",
        exact: true,
      });
      await tvLink.waitFor();
      const staffSession = await host.evaluate(() =>
        localStorage.getItem("nyb2027.staff-session.v2"),
      );
      const tv = await host.context().newPage();
      tv.on("pageerror", (e) => errors.push(e.message));
      await tv.setViewportSize({ width: 1920, height: 1080 });
      await tv.goto(await tvLink.getAttribute("href"));
      await tv
        .getByRole("button", { name: "Включить звук", exact: true })
        .click();
      await tv.locator(".tv-audio-gate").waitFor({ state: "hidden" });
      assert.equal(
        await host.evaluate(() =>
          localStorage.getItem("nyb2027.staff-session.v2"),
        ),
        staffSession,
      );
      await host.reload();
      await host.locator(".simple-host").waitFor();
      await host.getByText("ТВ подключён", { exact: true }).waitFor();
      await host
        .getByRole("button", { name: "▶ Начать шоу", exact: true })
        .click();
      let answered = false,
        board = false;
      const started = Date.now();
      while (true) {
        const state = await api("/api/view");
        if (state.phase === "results") break;
        assert.notEqual(
          state.phase,
          "technical-pause",
          state.events.at(-1)?.text,
        );
        assert(
          Date.now() - started < 180000,
          "Mini live show did not finish automatically.",
        );
        if (state.phase === "buzz-open") {
          await phones[0].locator(".show-real-buzzer").tap();
        } else if (state.phase === "answering" && !answered) {
          const viewport = host.viewportSize();
          for (const width of [320, 360, 390]) {
            await host.setViewportSize({ width, height: 844 });
            assert.equal(
              await host.evaluate(
                () => document.documentElement.scrollWidth > innerWidth,
              ),
              false,
            );
            const decision = await host
              .locator(".simple-decisions")
              .boundingBox();
            const pause = await host
              .locator(".simple-main-button")
              .boundingBox();
            assert(
              decision &&
                pause &&
                Math.max(
                  decision.y + decision.height,
                  pause.y + pause.height,
                ) <= 844,
            );
            narrowChecks.push({
              surface: "host-answering",
              width,
              actionBottom: Math.max(
                decision.y + decision.height,
                pause.y + pause.height,
              ),
              overflow: false,
            });
          }
          await host.setViewportSize(viewport);
          const box = await host
            .getByRole("button", { name: "✓ Верно", exact: true })
            .boundingBox();
          assert(box && box.y + box.height <= host.viewportSize().height);
          await host
            .getByRole("button", { name: "✓ Верно", exact: true })
            .click();
          answered = true;
        } else if (state.phase === "question-results" && !board) {
          await tv
            .locator('.tv-stage[data-phase="question-results"]')
            .waitFor();
          await tv.screenshot({ path: `${output}/question-board-${name}.png` });
          board = true;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert(answered && board);
      if (resultSnapshot) {
        await api("/api/admin/snapshot", "POST", { snapshot: resultSnapshot });
        const resumed = await api("/api/command", "POST", {
          id: randomUUID(),
          command: { type: "resume" },
        });
        assert(resumed.ok, resumed.error);
        const restored = await api("/api/view");
        assert.equal(restored.phase, "results");
        assert.deepEqual(
          restored.teams.map((team) => team.score),
          resultSnapshot.state.teams.map((team) => team.score),
        );
      }
      await host.goto(url + "#/results");
      await host.locator(".show-results").waitFor();
      const pending = host.waitForEvent("download");
      await host
        .getByRole("button", { name: "Сохранить карточку PNG", exact: true })
        .click();
      const download = await pending;
      assert.match(download.suggestedFilename(), /\.png$/);
      const stream = await download.createReadStream(),
        chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const png = Buffer.concat(chunks);
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), 1600);
      assert.equal(png.readUInt32BE(20), 1000);
      assert(png.length > 20000);
      await writeFile(`${output}/card-${name}.png`, png);
      assert.equal(
        await host.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      await host.screenshot({
        path: `${output}/results-${name}.png`,
        fullPage: true,
      });
      await tv.emulateMedia({ reducedMotion: "reduce" });
      const runningAnimations = await tv.evaluate(
        () =>
          document.getAnimations().filter((a) => a.playState === "running")
            .length,
      );
      assert.equal(runningAnimations, 0);
      assert.deepEqual(errors, []);
      report.browsers.push({
        name,
        subpath: true,
        threePhones: true,
        realTV: true,
        sharedBrowserStaffSessionPreserved: true,
        hostReload: true,
        singleStart: true,
        automaticQuestionResults: true,
        automaticFinale: true,
        png: true,
        restoredFullGameResult: Boolean(resultSnapshot),
        pngDimensions: { width: 1600, height: 1000, bytes: png.length },
        narrowChecks,
        overflow: false,
        reducedMotionRunningAnimations: runningAnimations,
        elapsedSeconds: (Date.now() - started) / 1000,
        pageErrors: errors,
      });
      for (const context of contexts) await context.close();
    } finally {
      await browser?.close();
      await backend.close();
    }
  }
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await new Promise((r) => frontend.close(r));
}
