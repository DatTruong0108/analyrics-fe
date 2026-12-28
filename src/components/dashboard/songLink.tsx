'use client';

/* System Package */
import Link, { useLinkStatus } from "next/link";

/* Application Package */
import { ISongMetadata } from "@/types/dashboard/song.interface";
import SongCard from "./songCard";

interface SongLinkProps {
    song: ISongMetadata;
    showArrow?: boolean;
    /* Blocks opening the song, e.g. while it is being removed from the list. */
    isDisabled?: boolean;
}

/* Covers the card from the click until the song page is ready. Must render inside a <Link>. */
function PendingOverlay() {
    const { pending } = useLinkStatus();
    if (!pending) return null;

    return (
        <span
            role="status"
            aria-label="Đang mở bản phân tích"
            className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/50"
        >
            {/* Plain CSS, not an icon: icons load over the network and would arrive after the wait. */}
            <span aria-hidden="true" className="w-6 h-6 rounded-full border-2 border-white/25 border-t-white animate-spin" />
        </span>
    );
}

/*
 * A song card that opens the song's own page, for songs that already have an
 * analysis. The page reads the cached analysis — never a new AI call.
 *
 * Prefetch is off on purpose: the song page is rendered per request, so
 * prefetching a list makes the server load every song's full analysis. The
 * overlay covers the wait instead. Do not add a `loading.tsx` to that route —
 * it turns the 404 of a missing song into a 200.
 */
export default function SongLink({ song, showArrow = true, isDisabled = false }: SongLinkProps) {
    return (
        <Link
            href={`/song/${encodeURIComponent(song.id)}`}
            prefetch={false}
            onClick={(event) => {
                if (isDisabled) event.preventDefault();
            }}
            aria-disabled={isDisabled || undefined}
            tabIndex={isDisabled ? -1 : undefined}
            aria-label={`Xem bản phân tích ${song.title} - ${song.artist}`}
            className={`relative block h-full rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-white/40 transition-opacity ${isDisabled ? "opacity-50 pointer-events-none" : ""}`}
        >
            <SongCard song={song} showArrow={showArrow} />
            <PendingOverlay />
        </Link>
    );
}
