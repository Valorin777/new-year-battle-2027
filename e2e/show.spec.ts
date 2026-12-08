import {
  test,
  expect,
  request as createRequest,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { rehearsalScenario } from "../engine/rehearsal-content";
import type { GameView, Scenario } from "../shared/model";

const BASE = "http://127.0.0.1:4267";
const output = ".verification/live-e2e";
// Long soak runs use explicit transport/audio checkpoints instead of recording
// every polling response and frame for half an hour.
test.use({ trace: "off" });
let api: APIRequestContext;
let adminToken = "";
const headers = () => ({ Authorization: `Bearer ${adminToken}` });
async function view(): Promise<GameView> {
  return await (await api.get("/api/view", { headers: headers() })).json();
}
function audio() {
  const rate = 16000,
    length = rate * 45,
    buffer = Buffer.alloc(44 + length * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(length * 2, 40);
  for (let i = 0; i < length; i++)
    buffer.writeInt16LE(
      Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 6500),
      44 + i * 2,
    );
  return buffer;
}
async function command(command: unknown) {
  const response = await api.post("/api/command", {
    headers: headers(),
    data: { id: randomUUID(), command },
  });
  const result = await response.json();
  expect(result.ok, result.error).toBe(true);
  return result;
}
async function login(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Управление игрой", exact: true })
    .click();
  await expect(page.locator("[role=dialog] input:visible")).toHaveCount(1);
  await page.getByLabel("Код организатора", { exact: true }).fill("e2e-admin");
  await page
    .getByRole("button", { name: "Войти в управление", exact: true })
    .click();
  await expect(page.locator(".simple-setup")).toBeVisible();
  await page.goto("/#/host");
  await expect(page.locator(".simple-host")).toBeVisible();
}
async function insideViewport(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
}

test.beforeAll(async () => {
  api = await createRequest.newContext({ baseURL: BASE });
  adminToken = (
    await (
      await api.post("/api/login", {
        data: {
          role: "admin",
          password: "e2e-admin",
          name: "Контроль живой игры",
        },
      })
    ).json()
  ).token;
  const media = await (
    await api.post("/api/admin/media", {
      headers: headers(),
      multipart: {
        file: {
          name: "original-control-sound.wav",
          mimeType: "audio/wav",
          buffer: audio(),
        },
      },
    })
  ).json();
  expect(media.id).toBeTruthy();
  expect(
    (
      await api.patch(`/api/admin/media/${media.id}`, {
        headers: headers(),
        data: {
          duration: 45,
          peaks: Array.from({ length: 256 }, () => 0.1984),
          valid: true,
        },
      })
    ).ok(),
  ).toBe(true);
  const scenario: Scenario = structuredClone(rehearsalScenario);
  scenario.title = "Ёлки, это баттл! — проверка живой игры";
  Object.assign(scenario.settings, {
    countdownSeconds: 1,
    answerSeconds: 2,
    breakSeconds: 1,
    revealSeconds: 1,
    autopilot: true,
    golden: false,
    motion: 0.3,
  });
  for (const round of scenario.rounds) {
    round.introSeconds = 2;
    for (const q of round.questions) {
      q.durations = [3, 5, 8, 12, 18];
      if (q.kind !== "quote") q.mediaId = media.id;
    }
  }
  for (const q of [...scenario.reserves, ...scenario.tieBreakers])
    if (q.kind !== "quote") q.mediaId = media.id;
  const kinds = [
    "speed",
    "speed",
    "sound",
    "cartoon",
    "game",
    "instrumental",
    "voice",
    "song",
  ] as const;
  scenario.rounds[4]!.questions.forEach((q, i) => {
    q.kind = kinds[i]!;
    q.mediaId = media.id;
    q.playbackRate = i === 0 ? 1.35 : i === 1 ? 0.75 : 1;
  });
  expect(
    (
      await api.put("/api/admin/scenario", {
        headers: headers(),
        data: { scenario },
      })
    ).ok(),
  ).toBe(true);
  await command({ type: "reset" });
  await mkdir(output, { recursive: true });
});
test.afterAll(async () => {
  await api.dispose();
});

test("one Start runs all 36 live questions, scoreboards and finale with three phones, TV and two hosts", async ({
  browser,
}) => {
  test.setTimeout(30 * 60_000);
  const contexts: BrowserContext[] = [],
    errors: string[] = [],
    staffCommands: string[] = [];
  const started = Date.now();
  let tvPage: Page | undefined;
  const make = async (label: string, mobile = false) => {
    const context = await browser.newContext({
      viewport: mobile
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: "reduce",
    });
    contexts.push(context);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${label}: ${error.message}`));
    if (label.startsWith("host"))
      page.on("websocket", (socket) =>
        socket.on("framesent", (event) => {
          try {
            const raw = String(event.payload),
              at = raw.indexOf("[");
            if (!raw.startsWith("42") || at < 0) return;
            const message = JSON.parse(raw.slice(at));
            if (message[0] === "command")
              staffCommands.push(message[1].command.type);
          } catch {
            /* Non-command transport frames. */
          }
        }),
      );
    return page;
  };
  try {
    const host = await make("host-main"),
      host2 = await make("host-second");
    await login(host);
    await login(host2);
    await insideViewport(host, ".simple-main-button");
    expect(
      await host.getByRole("button", { name: "✓ Верно", exact: true }).count(),
    ).toBe(0);
    expect(
      await host
        .getByRole("button", { name: "✕ Неверно", exact: true })
        .count(),
    ).toBe(0);
    const phones: Page[] = [];
    for (let i = 0; i < 3; i++) {
      const phone = await make(`phone-${i + 1}`, true);
      phones.push(phone);
      await phone.goto("/#/join?code=202727");
      await expect(phone.locator(".show-team-choice")).toHaveCount(3);
      expect(
        await phone
          .locator(
            "input[name=game-code]:visible,input[name=server-url]:visible",
          )
          .count(),
      ).toBe(0);
      expect(await phone.getByRole("checkbox").count()).toBe(0);
      await phone
        .getByLabel("Как вас зовут?", { exact: true })
        .fill(`Друг ${i + 1}`);
      await phone.locator(".show-team-choice").nth(i).tap();
      await phone
        .getByRole("button", { name: "Войти в команду", exact: true })
        .tap();
      await expect(phone.locator(".show-play-page")).toBeVisible();
    }
    await expect
      .poll(
        async () => (await view()).teams.filter((team) => team.ready).length,
        { timeout: 20_000 },
      )
      .toBe(3);
    await expect.poll(async () => (await view()).health.captainCount).toBe(3);
    const session = await (
      await api.post("/api/tv-session", { headers: headers() })
    ).json();
    const tv = await make("tv");
    tvPage = tv;
    await tv.setViewportSize({ width: 1920, height: 1080 });
    await tv.addInitScript(() => {
      const transport: unknown[] = [];
      Object.assign(window, { __transport: transport });
      const NativeSocket = window.WebSocket;
      window.WebSocket = class extends NativeSocket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          this.addEventListener("close", (event) =>
            transport.push({
              at: Date.now(),
              type: "close",
              code: event.code,
              reason: event.reason,
              clean: event.wasClean,
              visibility: document.visibilityState,
              online: navigator.onLine,
            }),
          );
          this.addEventListener("error", () =>
            transport.push({
              at: Date.now(),
              type: "error",
              visibility: document.visibilityState,
              online: navigator.onLine,
            }),
          );
        }
      };
      const starts: { rate: number; duration?: number; context: string }[] = [];
      Object.assign(window, { __musicStarts: starts });
      const original = AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource = function () {
        const source = original.call(this),
          start = source.start.bind(source);
        source.start = (...args: [number?, number?, number?]) => {
          if (source.buffer && source.buffer.duration > 10)
            starts.push({
              rate: source.playbackRate.value,
              duration: args[2],
              context: source.context.state,
            });
          start(...args);
        };
        return source;
      };
    });
    await tv.goto(
      `/#/tv?token=${encodeURIComponent(session.token)}&server=${encodeURIComponent(BASE)}`,
    );
    await tv
      .getByRole("button", { name: "Включить звук", exact: true })
      .click();
    await expect(tv.locator(".tv-audio-gate")).toHaveCount(0);
    await expect.poll(async () => (await view()).health.tvConnected).toBe(true);
    await tv.screenshot({ path: `${output}/tv-start.png` });
    await host
      .getByRole("button", { name: "▶ Начать шоу", exact: true })
      .click();
    await expect.poll(async () => (await view()).startedAt).not.toBeNull();

    const completed = new Set<string>(),
      boards = new Set<string>(),
      roundIds = new Set<string>();
    const expectedScores: Record<string, number> = {
      polar: 0,
      citrus: 0,
      midnight: 0,
    };
    let wrong = false,
      paused = false,
      reloaded = false,
      race = false,
      longAnswer = false;
    let lastPhase = "",
      expectedMusicStarts = 0;
    while (true) {
      const state = await view();
      if (state.phase === "technical-pause")
        throw new Error(
          `Unexpected technical pause: ${state.events.at(-1)?.text || state.events.at(-1)?.type}`,
        );
      if (state.phase !== lastPhase) {
        lastPhase = state.phase;
        if (
          ["round-intro", "question-results", "winner", "results"].includes(
            state.phase,
          )
        )
          console.log(
            `Live UI: ${state.phase}; ${completed.size}/36 accepted; ${boards.size}/36 boards`,
          );
      }
      if (state.phase === "results") break;
      if (state.phase === "round-intro" && state.round)
        roundIds.add(state.round.id);
      if (state.phase === "buzz-open" && state.question) {
        if (!reloaded && completed.size === 3) {
          await phones[2]!.reload();
          await expect(phones[2]!.locator(".show-real-buzzer")).toBeVisible();
          const before = (await view()).teams.find(team => team.id === "midnight")!;
          let repeatedJoins = 0;
          phones[2]!.on("request", request => {
            if (request.method() === "POST" && new URL(request.url()).pathname === "/api/join") repeatedJoins++;
          });
          await phones[2]!.goto("/#/join?code=202727");
          await expect(phones[2]!).toHaveURL(/#\/play$/);
          await expect(phones[2]!.locator(".show-real-buzzer")).toBeVisible();
          await expect(phones[2]!.locator(".show-join-form")).toHaveCount(0);
          const identity = await phones[2]!.evaluate(() => {
            const session = JSON.parse(localStorage.getItem("nyb2027.player-session.v2") || "null");
            return { id: session?.actor.id, role: session?.actor.role };
          });
          expect(identity).toEqual({ id: before.captainId, role: "captain" });
          const after = (await view()).teams.find(team => team.id === "midnight")!;
          expect(after.captainId).toBe(before.captainId);
          expect(after.members).toHaveLength(before.members.length);
          expect(repeatedJoins).toBe(0);
          reloaded = true;
        }
        if (!race && completed.size === 2) {
          await Promise.all(
            phones.map((phone) =>
              phone.locator(".show-real-buzzer").tap({ force: true }),
            ),
          );
          race = true;
        } else {
          const index = state.blockedTeamIds.includes("polar") ? 1 : 0;
          await expect(
            phones[index]!.locator(".show-real-buzzer"),
          ).toBeEnabled();
          await phones[index]!.locator(".show-real-buzzer").tap();
        }
        await expect.poll(async () => (await view()).phase).toBe("answering");
      } else if (state.phase === "answering" && state.question) {
        const decision = completed.size % 2 ? host2 : host;
        if (!longAnswer) {
          await decision.waitForTimeout(2400);
          expect((await view()).phase).toBe("answering");
          longAnswer = true;
        }
        await insideViewport(decision, ".simple-decisions");
        await insideViewport(decision, ".simple-main-button");
        if (!wrong) {
          await host.screenshot({
            path: `${output}/host-decision.png`,
            fullPage: true,
          });
          await decision
            .getByRole("button", { name: "✕ Неверно", exact: true })
            .click();
          wrong = true;
          await expect
            .poll(async () => (await view()).phase)
            .not.toBe("answering");
          expect((await view()).teams.every((team) => team.score === 0)).toBe(
            true,
          );
        } else {
          const teamId = state.capturedTeamId!;
          expectedScores[teamId] =
            (expectedScores[teamId] || 0) + state.question.points;
          await decision
            .getByRole("button", { name: "✓ Верно", exact: true })
            .click();
          await expect
            .poll(async () => (await view()).phase)
            .not.toBe("answering");
          completed.add(state.question.id);
        }
      } else if (
        state.phase === "question-results" &&
        state.question &&
        !boards.has(state.question.id)
      ) {
        boards.add(state.question.id);
        if (
          state.privateQuestion?.kind !== "quote" ||
          state.privateQuestion?.mediaId
        )
          expectedMusicStarts += 2;
        const actualStarts = await tv.evaluate(
          () =>
            (window as unknown as { __musicStarts: unknown[] }).__musicStarts
              .length,
        );
        expect(actualStarts).toBeGreaterThanOrEqual(expectedMusicStarts);
        await writeFile(
          `${output}/progress.json`,
          JSON.stringify(
            {
              at: new Date().toISOString(),
              completed: completed.size,
              boards: boards.size,
              rounds: roundIds.size,
              musicStarts: actualStarts,
              expectedMusicStarts,
              phase: state.phase,
            },
            null,
            2,
          ),
        );
        await expect(tv.locator(".tv-stage")).toHaveAttribute(
          "data-phase",
          "question-results",
        );
        expect(
          Object.fromEntries(state.teams.map((team) => [team.id, team.score])),
        ).toEqual(expectedScores);
        if (boards.size === 1)
          await tv.screenshot({ path: `${output}/question-board.png` });
        if (!paused && boards.size === 4) {
          await host
            .getByRole("button", { name: "Ⅱ Пауза", exact: true })
            .click();
          await expect.poll(async () => (await view()).phase).toBe("paused");
          await host.waitForTimeout(400);
          expect((await view()).phase).toBe("paused");
          await host
            .getByRole("button", { name: "▶ Продолжить шоу", exact: true })
            .click();
          await expect
            .poll(async () => (await view()).phase)
            .toBe("question-results");
          paused = true;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const final = await view();
    expect(completed.size).toBe(36);
    expect(boards.size).toBe(36);
    expect(roundIds.size).toBe(5);
    expect(wrong && paused && reloaded && race && longAnswer).toBe(true);
    expect(
      Object.fromEntries(final.teams.map((team) => [team.id, team.score])),
    ).toEqual(expectedScores);
    expect(final.winnerIds).toEqual(["polar"]);
    expect(staffCommands.filter((type) => type === "start")).toHaveLength(1);
    expect(
      staffCommands.filter(
        (type) => !["start", "answer", "pause", "resume"].includes(type),
      ),
    ).toEqual([]);
    const musicStarts = await tv.evaluate(
      () =>
        (
          window as unknown as {
            __musicStarts: { rate: number; context: string }[];
          }
        ).__musicStarts,
    );
    expect(musicStarts.length).toBeGreaterThanOrEqual(60);
    expect(musicStarts.every((start) => start.context === "running")).toBe(
      true,
    );
    expect(
      musicStarts.some((start) => Math.abs(start.rate - 1.35) < 0.0001),
    ).toBe(true);
    expect(
      musicStarts.some((start) => Math.abs(start.rate - 0.75) < 0.0001),
    ).toBe(true);
    await expect(tv.locator(".tv-stage")).toHaveAttribute(
      "data-phase",
      "results",
    );
    await expect(tv.locator(".tv-audio-error")).toHaveCount(0);
    await tv.screenshot({ path: `${output}/tv-finish.png` });
    await host.screenshot({
      path: `${output}/host-finish.png`,
      fullPage: true,
    });
    await host.goto("/#/results");
    await expect(host.locator(".show-results")).toBeVisible();
    const downloadPromise = host.waitForEvent("download");
    await host
      .getByRole("button", { name: "Сохранить карточку PNG", exact: true })
      .click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    const png = Buffer.concat(chunks);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.readUInt32BE(16)).toBe(1600);
    expect(png.readUInt32BE(20)).toBe(1000);
    expect(png.length).toBeGreaterThan(20_000);
    await writeFile(`${output}/final-card.png`, png);
    expect(errors).toEqual([]);
    await writeFile(
      `${output}/report.json`,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          scope:
            "Actual local live server, Chromium mobile emulation, real Web Audio, no simulation API, one Start and verdicts only",
          elapsedSeconds: (Date.now() - started) / 1000,
          questions: completed.size,
          perQuestionBoards: boards.size,
          rounds: roundIds.size,
          scores: expectedScores,
          staffCommandCounts: Object.fromEntries(
            [...new Set(staffCommands)].map((type) => [
              type,
              staffCommands.filter((value) => value === type).length,
            ]),
          ),
          musicStarts: musicStarts.length,
          wrongAnswer: wrong,
          answerWaitPastDeadline: longAnswer,
          pauseResume: paused,
          phoneReload: reloaded,
          threePhoneRace: race,
          png: { bytes: png.length, width: 1600, height: 1000 },
          jsErrors: errors,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    const state = await view().catch(() => null);
    const diagnostics = await tvPage
      ?.evaluate(() => ({
        transport: (window as unknown as { __transport: unknown[] })
          .__transport,
        musicStarts: (window as unknown as { __musicStarts: unknown[] })
          .__musicStarts,
      }))
      .catch(() => null);
    await writeFile(
      `${output}/failure.json`,
      JSON.stringify(
        {
          at: new Date().toISOString(),
          error: error instanceof Error ? error.message : String(error),
          phase: state?.phase,
          question: state?.question?.id,
          scores: state?.teams.map((team) => ({
            id: team.id,
            score: team.score,
            correct: team.correctAnswers,
          })),
          events: state?.events.slice(-8),
          diagnostics,
          jsErrors: errors,
        },
        null,
        2,
      ),
    );
    const snapshot = await api.get("/api/admin/snapshot", {
      headers: headers(),
    });
    if (snapshot.ok())
      await writeFile(`${output}/failure-snapshot.json`, await snapshot.body());
    throw error;
  } finally {
    for (const context of contexts) await context.close();
  }
});
