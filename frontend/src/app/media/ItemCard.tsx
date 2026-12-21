import { JSX } from "react";
import { MediaItem, isVideoExtension, isSubtitleExtension, getLinkFromItem, cleanExtension } from "../../../Props";
import LinkWrapper from "../components/LinkWrapper";
import { div } from "framer-motion/m";

const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";

interface ItemCardProps {
    item: MediaItem;
    openMenuAtRightClick: (e: React.MouseEvent<HTMLDivElement>, item: MediaItem, kind: "season" | "item" | "episode") => void;
    toggleMoreClick: (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem, kind: "season" | "item" | "episode") => void;
    renderActiveMenu: (item: MediaItem, kind: "season" | "item" | "episode") => JSX.Element | null;
}

export default function ItemCard({ item, openMenuAtRightClick, toggleMoreClick, renderActiveMenu }: ItemCardProps) {
    const link = getLinkFromItem(item);
    const handleHorizontalWheel = (e: React.WheelEvent<HTMLDivElement>) => {
        if (e.deltaY === 0 || e.currentTarget.scrollWidth <= e.currentTarget.clientWidth) {
            return;
        }

        e.currentTarget.scrollLeft += e.deltaY;
        e.preventDefault();
    };

    if (isVideoExtension(item.itemname)) {
        return (
            <LinkWrapper href={link} passHref className="w-full min-w-0">
                <div
                    key={item.ttid || item.itemname}
                    className="flex min-w-0 flex-col bg-zinc-800 rounded-lg p-2 gap-1 w-full cursor-pointer hover:bg-zinc-700 transition-colors duration-200 h-fit"
                    onContextMenu={(e) => openMenuAtRightClick(e, item, "item")}
                >
                    <div className="flex items-center justify-between gap-2">
                        <img
                            src={`${baseUrl}/video.png`}
                            alt=""
                            draggable={false}
                            className="w-5 h-5"
                        />
                        {item.episodeInfo?.episode && (
                            <span className="min-w-0 truncate text-sm text-zinc-400">
                                Episode {item.episodeInfo.episode}
                            </span>
                        )}
                        <button
                        type="button"
                        aria-label="More options"
                        data-media-menu-trigger
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) =>{ e.preventDefault();  toggleMoreClick(e, item, "item")}}
                        className="z-10 p-1 rounded-full bg-black/60 hover:bg-black/80 cursor-pointer"
                        >
                            <img
                                src={`${baseUrl}/more.svg`}
                                alt=""
                                draggable={false}
                                className="w-5 h-5"
                            />
                        </button>
                    </div>
                    <div onWheel={handleHorizontalWheel} className="flex items-center overflow-x-auto whitespace-nowrap scrollbar-none">
                        <span className="w-max min-w-full shrink-0 text-sm" title={item.title || "File"}>{item.title || "File"}</span>
                    </div>
                    <div onWheel={handleHorizontalWheel} className="min-w-0 overflow-x-auto scrollbar-none whitespace-nowrap text-xs text-zinc-400">
                        <h3 className="w-max min-w-full font-medium text-zinc-500" title={item.itemname}>
                            {item.itemname}
                        </h3>
                    </div>
                    <div className="flex items-center justify-end">
                        <span className="shrink-0 text-xs text-zinc-400">{item.size}</span>
                    </div>
                    {renderActiveMenu(item, "item")}
                </div>
            </LinkWrapper>
        )
    }
    else {
        return (
            <div
                key={item.ttid || item.itemname}
                className="flex min-w-0 flex-col bg-zinc-800 rounded-lg p-2 gap-1 w-full h-fit"
                onContextMenu={(e) => openMenuAtRightClick(e, item, "item")}
            >
                <div className="flex items-center justify-between gap-2">
                    {isSubtitleExtension(item.itemname) ? (
                        <img
                            src={`${baseUrl}/document.png`}
                            alt=""
                            draggable={false}
                            className="w-5 h-5"
                        />
                    ) : (
                        <img
                            src={`${baseUrl}/unknown.png`}
                            alt=""
                            draggable={false}
                            className="w-5 h-5"
                        />
                    )}
                    {item.episodeInfo?.episode && (
                        <span className="min-w-0 truncate text-sm text-zinc-400">
                            Episode {item.episodeInfo.episode}
                        </span>
                    )}
                    <button
                    type="button"
                    aria-label="More options"
                    data-media-menu-trigger
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => toggleMoreClick(e, item, "item")}
                    className="z-10 p-1 rounded-full bg-black/60 hover:bg-black/80 cursor-pointer"
                    >
                        <img
                            src={`${baseUrl}/more.svg`}
                            alt=""
                            draggable={false}
                            className="w-5 h-5"
                        />
                    </button>
                </div>
                <div onWheel={handleHorizontalWheel} className="flex items-center justify-between gap-2">
                    <span className=" whitespace-nowrap overflow-x-auto scrollbar-none shrink-0 text-sm" title={item.title || "File"}>{item.title || "File"}</span>
                    {(() => {
                        const match = cleanExtension(item.itemname).match(/[.-]([a-z]{2})(?:\s*(\(\d+\)))?$/i);
                        return (
                        match && (
                            <span className="text-xs text-zinc-400">
                            {[match[1], match[2]].filter(Boolean).join(" ")}
                            </span>
                        )
                        );
                    })()}
                </div>
                <div onWheel={handleHorizontalWheel} className="min-w-0 overflow-x-auto whitespace-nowrap scrollbar-none text-xs text-zinc-400">
                    <h3 className="w-max min-w-full font-medium text-zinc-500" title={item.itemname}>
                        {item.itemname}
                    </h3>
                </div>
                <div className="flex items-center justify-end">
                    <span className="shrink-0 text-xs text-zinc-400">{item.size}</span>
                </div>
                {renderActiveMenu(item, "item")}
            </div>
        )   
    }
}