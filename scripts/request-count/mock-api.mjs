/* System Package */
import http from "node:http";

/*
 * Stand-in for the backend: same routes and envelope, canned data, and a log of
 * every call it receives. `/_mode` selects the visitor, `/_log` reads and
 * clears the log, and `songDelayMs` on `/_mode` slows the song page down to
 * inspect its pending state by hand. Both sit outside `/api` so they never appear in it.
 */

const RESPONSE_DELAY_MS = 80;
const COVER = "https://i.scdn.co/image/ab67616d0000b2738863bc11d2aa12b54f5aeb36";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

const song = (id) => ({
    id: String(id),
    title: `Bài hát ${id}`,
    artist: `Nghệ sĩ ${id}`,
    album: "Album",
    imageUrl: COVER,
    spotifyUrl: "https://open.spotify.com/track/x",
    previewUrl: null,
});

const songs = (from, count) => Array.from({ length: count }, (_, i) => song(`song${from + i}`));

const analysis = (id) => ({
    id: `analysis-${id}`,
    song: song(id),
    vibe: "Buồn, day dứt",
    overview: "Tổng quan bài hát.",
    coreMessage: "Thông điệp của bài hát.",
    fullLyrics: Array(40).fill("Một dòng lời bài hát").join("\n"),
    syncedLyrics: null,
    analysis: Array.from({ length: 7 }, (_, i) => ({
        section: `Verse ${i + 1}`,
        lyricsQuote: "Một dòng lời bài hát",
        content: "Nội dung phân tích. ".repeat(10),
    })),
    metaphors: [{ phrase: "Ẩn dụ", meaning: "Ý nghĩa của ẩn dụ." }],
});

const USER = { id: "u1", name: "Test", email: "test@example.com", role: "USER", created_at: "2026-01-01T00:00:00Z" };
const HISTORY_TOTAL = 20;
const TRENDING_TOTAL = 14;

/* Returns [status, data, extra envelope fields] for one API call. */
function respond(method, path, query, isMember) {
    const id = decodeURIComponent(path.split("/").pop());
    const limit = Number(query.get("limit") ?? 10);
    const offset = Number(query.get("offset") ?? 0);
    const pageOf = (total) => songs(offset + 1, Math.max(Math.min(limit, total - offset), 0));

    if (path === "/auth/me") {
        return [200, isMember
            ? { user: USER, accessTokenExpiresAt: Date.now() + SESSION_MS }
            : { user: null, accessTokenExpiresAt: null }];
    }
    if (path === "/auth/refresh") return [401, { retryable: false }];
    if (path === "/analysis/trending") return [200, pageOf(TRENDING_TOTAL), { hasMore: offset + limit < TRENDING_TOTAL }];
    if (path === "/analysis/search") return [200, { items: songs(1, 10), total: 10, page: 1, limit: 10, totalPages: 1 }];
    if (path === "/analysis/analyze") return [200, { ...analysis("song1"), fromCache: true, isFavorited: false }];
    if (path.startsWith("/analysis/songs/")) return id === "missing" ? [404, null] : [200, analysis(id)];

    if (!isMember) return [401, null];
    if (path === "/analysis/history") {
        const items = pageOf(HISTORY_TOTAL).map((item) => ({ ...item, viewedAt: "2026-01-01T00:00:00Z" }));
        return [200, { items, total: HISTORY_TOTAL, hasMore: offset + items.length < HISTORY_TOTAL }];
    }
    if (path.startsWith("/analysis/history/")) return [200, { id }];
    if (path === "/favorites") {
        return [200, { items: songs(1, 3).map((item) => ({ ...item, favoritedAt: "2026-01-01T00:00:00Z" })), total: 3, hasMore: false }];
    }
    if (path.startsWith("/favorites/")) return [200, { songId: id, isFavorited: method === "POST" }];
    return [404, null];
}

export function startMockApi(port) {
    let isMember = false;
    let songDelayMs = 0;
    let log = [];

    const server = http.createServer((req, res) => {
        const url = new URL(req.url, "http://localhost");

        if (url.pathname === "/_mode") {
            isMember = url.searchParams.get("member") === "1";
            songDelayMs = Number(url.searchParams.get("songDelayMs") ?? 0);
            log = [];
            return res.end();
        }
        if (url.pathname === "/_log") {
            const body = JSON.stringify(log);
            if (url.searchParams.has("clear")) log = [];
            return res.end(body);
        }

        const path = url.pathname.replace(/^\/api/, "");
        /* Browsers send Origin cross-origin; the Next.js server does not. */
        const source = req.headers.origin ? "browser" : "server ";
        log.push(`${source} ${req.method} ${path}${url.search}`);

        res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE");
        res.setHeader("Access-Control-Allow-Headers", "content-type");
        if (req.method === "OPTIONS") {
            res.statusCode = 204;
            return res.end();
        }

        const [statusCode, data, extra] = respond(req.method, path, url.searchParams, isMember);
        const delay = path.startsWith("/analysis/songs/") ? RESPONSE_DELAY_MS + songDelayMs : RESPONSE_DELAY_MS;
        setTimeout(() => {
            res.statusCode = statusCode;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ statusCode, message: "mock", data, ...extra }));
        }, delay);
    });

    return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, () => resolve(server));
    });
}
