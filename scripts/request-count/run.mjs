/*
 * Counts the API requests each main user flow makes, against a production build
 * and a mock API. Usage: node scripts/request-count/run.mjs
 *
 * The app is built from a temporary copy without any .env file, so the real
 * .next folder and configuration are never touched. The copy lives inside the
 * project so it can use the installed node_modules, and is removed afterwards.
 */

/* System Package */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/* Application Package */
import { openBrowser, sleep } from "./browser.mjs";
import { startMockApi } from "./mock-api.mjs";

const API_PORT = 4999;
const APP_PORT = 3199;
const BROWSER_PORT = 9444;
const API = `http://localhost:${API_PORT}`;
const APP = `http://localhost:${APP_PORT}`;

/* A flow is over once the API has been silent for this long. */
const QUIET_MS = 1_200;
const MAX_WAIT_MS = 10_000;

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "../..");
const buildDir = join(projectDir, ".request-count");
const nextBin = join(projectDir, "node_modules/next/dist/bin/next");
const COPIED = ["src", "public", "package.json", "next.config.ts", "postcss.config.mjs", "tsconfig.json"];

const env = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_API_PROD: `${API}/api`,
    NEXT_PUBLIC_URL: APP,
};

function build() {
    rmSync(buildDir, { recursive: true, force: true });
    mkdirSync(buildDir);
    for (const name of COPIED) {
        const source = join(projectDir, name);
        if (existsSync(source)) cpSync(source, join(buildDir, name), { recursive: true });
    }

    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [nextBin, "build"], { cwd: buildDir, env });
        let output = "";
        child.stdout.on("data", (chunk) => (output += chunk));
        child.stderr.on("data", (chunk) => (output += chunk));
        child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Build failed:\n${output}`))));
    });
}

async function waitForApp() {
    for (let attempt = 0; attempt < 60; attempt++) {
        if (await fetch(`${APP}/me`).then((res) => res.ok).catch(() => false)) return;
        await sleep(250);
    }
    throw new Error("The app did not start.");
}

const readLog = (clear = false) => fetch(`${API}/_log${clear ? "?clear" : ""}`).then((res) => res.json());

/* Waits for the flow to finish, prints its API calls and clears the log. */
async function report(title) {
    const startedAt = Date.now();
    let seen = -1;
    let changedAt = startedAt;

    while (Date.now() - startedAt < MAX_WAIT_MS) {
        const { length } = await readLog();
        if (length !== seen) {
            seen = length;
            changedAt = Date.now();
        } else if (Date.now() - changedAt >= QUIET_MS) {
            break;
        }
        await sleep(100);
    }

    const calls = await readLog(true);
    console.log(`\n${title}: ${calls.length}`);
    for (const call of calls) console.log(`  ${call}`);
}

const setVisitor = (isMember) => fetch(`${API}/_mode?member=${isMember ? 1 : 0}`);

async function measure(browser) {
    const click = (selector) => browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);

    await setVisitor(false);
    await browser.goto(`${APP}/`);
    await report("Guest opens /");
    await click(".song-card");
    await report("Guest clicks a trending song");
    await browser.goto(`${APP}/me`);
    await report("Guest opens /me");
    await browser.goto(`${APP}/song/song1`);
    await report("Guest opens a song page");

    await setVisitor(true);
    await browser.goto(`${APP}/`);
    await report("Member opens /");
    await click(".song-card");
    await report("Member clicks a trending song");
    await browser.evaluate("history.back()");
    await report("Member goes Back to /");
    await browser.goto(`${APP}/me`);
    await report("Member opens /me");
    await click("#profile-tab-favorites");
    await report("Member opens the favorites tab");
    await click("#profile-tab-history");
    await report("Member returns to the history tab");
    await click('ul a[href^="/song/"]');
    await report("Member opens a song from history");

    const { status } = await fetch(`${APP}/song/missing`);
    console.log(`\nMissing song page status: ${status}`);

    const icons = browser.requestedUrls.filter((url) => url.includes("api.iconify.design")).length;
    console.log(`Requests to api.iconify.design: ${icons}`);
}

let api;
let app;
let browser;

try {
    api = await startMockApi(API_PORT);
    console.log("Building...");
    await build();
    app = spawn(process.execPath, [nextBin, "start", "-p", String(APP_PORT)], { cwd: buildDir, env, stdio: "ignore" });
    await waitForApp();
    browser = await openBrowser(BROWSER_PORT);
    await measure(browser);
} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    await browser?.close();
    if (app && app.exitCode === null) {
        const exited = new Promise((resolve) => app.once("exit", resolve));
        app.kill();
        await exited;
    }
    api?.closeAllConnections();
    api?.close();
    rmSync(buildDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
