/* System Package */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME_CANDIDATES = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
];

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* A headless browser with a throwaway profile, driven over the DevTools protocol. */
export async function openBrowser(port) {
    const executable = CHROME_CANDIDATES.find((path) => path && existsSync(path));
    if (!executable) throw new Error("Chrome not found. Set CHROME_PATH.");

    const profile = mkdtempSync(join(tmpdir(), "request-count-"));
    const child = spawn(executable, [
        "--headless=new",
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--window-size=1440,900",
        "about:blank",
    ], { stdio: "ignore" });
    const exited = new Promise((resolve) => child.once("exit", resolve));

    let target;
    for (let attempt = 0; attempt < 60 && !target; attempt++) {
        await sleep(250);
        const targets = await fetch(`http://127.0.0.1:${port}/json`).then((res) => res.json()).catch(() => []);
        target = targets.find((entry) => entry.type === "page");
    }
    if (!target) {
        child.kill();
        throw new Error("Chrome did not start.");
    }

    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));

    const pending = new Map();
    const requestedUrls = [];
    let nextId = 0;

    socket.addEventListener("message", (event) => {
        const message = JSON.parse(event.data);
        if (message.id) {
            pending.get(message.id)?.(message.result ?? {});
            pending.delete(message.id);
        } else if (message.method === "Network.requestWillBeSent") {
            requestedUrls.push(message.params.request.url);
        }
    });

    const send = (method, params = {}) => new Promise((resolve) => {
        nextId += 1;
        pending.set(nextId, resolve);
        socket.send(JSON.stringify({ id: nextId, method, params }));
    });

    await send("Page.enable");
    await send("Network.enable");

    return {
        send,
        requestedUrls,
        goto: (url) => send("Page.navigate", { url }),
        evaluate: async (expression) => {
            const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
            if (exceptionDetails) throw new Error(`Page script failed: ${expression}`);
            return result?.value;
        },
        close: async () => {
            void send("Browser.close");
            await Promise.race([exited, sleep(5_000).then(() => child.kill())]);
            rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        },
    };
}
