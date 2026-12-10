import { JSX } from "react";
import { MediaItem, isVideoExtension, isSubtitleExtension, getLinkFromItem } from "../../../Props";
import Link from "next/link";

const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";

interface ItemCardProps {
    item: MediaItem;
    openMenuAtRightClick: (e: React.MouseEvent<HTMLDivElement>, item: MediaItem, kind: "season" | "item" | "episode") => void;
    toggleMoreClick: (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem, kind: "season" | "item" | "episode") => void;
    renderActiveMenu: (item: MediaItem, kind: "season" | "item" | "episode") => JSX.Element | null;
}

export default function ItemCard({ item, openMenuAtRightClick, toggleMoreClick, renderActiveMenu }: ItemCardProps) {
    if (isVideoExtension(item.fullpath)) {
        return (
            <Link href={getLinkFromItem(item)} passHref>
                <div
                    key={item.ttid || item.itemname}
                    className={`flex flex-col bg-zinc-800 rounded-lg p-2 gap-1 w-40 ${isVideoExtension(item.itemname) ? "cursor-pointer hover:bg-zinc-700 transition-colors duration-200" : ""}`}
                    onContextMenu={(e) => openMenuAtRightClick(e, item, "item")}
                >
                    <div className="flex items-center justify-between gap-2">
                        {isVideoExtension(item.itemname) ? (
                            <img
                                src={`${baseUrl}/video.png`}
                                alt=""
                                draggable={false}
                                className="w-5 h-5"
                            />
                        ) : isSubtitleExtension(item.itemname) ? (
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
                            <span className="text-sm text-zinc-400">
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
                    <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm">{item.title || "File"}</span>
                        <span className="shrink-0 whitespace-nowrap text-xs text-zinc-400">{item.size}</span>
                    </div>
                    <div className="text-xs text-zinc-400 overflow-x-auto whitespace-nowrap scrollbar-none"> 
                        <h3 className="font-medium text-zinc-500" title={item.itemname}>
                            {item.itemname}
                        </h3>
                    </div>
                    {renderActiveMenu(item, "item")}
                </div>
            </Link>
        )
    }
    else {
        return (
            <div
                key={item.ttid || item.itemname}
                className={`flex flex-col bg-zinc-800 rounded-lg p-2 gap-1 w-40 ${isVideoExtension(item.itemname) ? "cursor-pointer hover:bg-zinc-700 transition-colors duration-200" : ""}`}
                onContextMenu={(e) => openMenuAtRightClick(e, item, "item")}
            >
                <div className="flex items-center justify-between gap-2">
                    {isVideoExtension(item.itemname) ? (
                        <img
                            src={`${baseUrl}/video.png`}
                            alt=""
                            draggable={false}
                            className="w-5 h-5"
                        />
                    ) : isSubtitleExtension(item.itemname) ? (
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
                        <span className="text-sm text-zinc-400">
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
                <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm">{item.title || "File"}</span>
                    <span className="shrink-0 whitespace-nowrap text-xs text-zinc-400">{item.size}</span>
                </div>
                <div className="text-xs text-zinc-400 overflow-x-auto whitespace-nowrap scrollbar-none"> 
                    <h3 className="font-medium text-zinc-500" title={item.itemname}>
                        {item.itemname}
                    </h3>
                </div>
                {renderActiveMenu(item, "item")}
            </div>
        )   
    }
}