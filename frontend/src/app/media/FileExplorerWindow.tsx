"use client";

import { useEffect, useLayoutEffect, useState, useRef} from "react";
import { createPortal } from "react-dom";
import { API_URL } from "../Actions/ApiUrl";
import { toast } from "react-hot-toast";
import { FileType, getMediaType, isSubtitleExtension,isVideoExtension, records, applyBreak, MediaItem, getLinkFromItem, MediaType, JellyfinConfig, PlexConfig, extractNameAndYearFromTitle } from "../../../Props";
import { getJellyfinConfig, getPlexConfig } from "../Actions/MediaServersConfig";
import Link from "next/link";
import MetadataWindow from "../components/MetadataWindow";
import FallbackImage from "../components/fallbackimg";
import EditSubtitlesModal from "../components/EditSubtitlesModal";
import SubsModal from "../components/SubsModal";
import ComponentLoader from "../../app/componentLoader";
import Loader from "../../app/loader";
import Breadcrumb from "../components/Breadcrumb";
import ArtPlayer from "../components/ArtPlayer";
import ItemCard from "./ItemCard";
import AddMediaModal from "./AddMediaModal";
import ReplaceVideoModal from "../components/ReplaceVideoModal";

const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";

interface FileExplorerWindowProps {
    folderPath: string;
    config: records;
    options: records;
    onClose: () => void;
    updateParentSize(): Promise<void>;
    updateParentMetadata(): Promise<void>;
}

type ArchiveJob = {
  job_id: string;
  folder_name: string;
  status: "queued" | "scanning" | "zipping" | "cancelling" | "cancelled" | "ready" | "failed";
  progress: number;
  error?: string | null;
};

export default function FileExplorerWindow({ folderPath, options,config, onClose, updateParentSize, updateParentMetadata }: FileExplorerWindowProps) {
    const [items, setItems] = useState<MediaItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [path, setPath] = useState(folderPath);

    const [archiveJob, setArchiveJob] = useState<ArchiveJob | null>(null);
        const [renameModalOpen, setRenameModalOpen] = useState(false)
    const [renamingItem, setRenamingItem] = useState<MediaItem | null>(null);
    const [oldItemName, setOldItemName] = useState<string | null>(null);
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [deletingItem, setDeletingItem] = useState<MediaItem | null>(null);
    const [innerLoading, setInnerLoading] = useState(false);
    const [showMetadata, setShowMetadata] = useState(false);
    const [videoPlayer, setVideoPlayer] = useState<{open: boolean, item: MediaItem } | null>(null);
    const [metadataItem, setMetadataItem] = useState<MediaItem | null>(null);
    const [editSubtitleModal, setEditSubtitleModal] = useState<{open: boolean, item: MediaItem } | null>(null);
    const [editSubtitlesModal, setEditSubtitlesModal] = useState<{open: boolean, item: MediaItem } | null>(null);
    const [openAddMediaModal, setOpenAddMediaModal] = useState<{ isOpen: boolean; folderPath: string | null }>({ isOpen: false, folderPath: null });
    const [unlinkMetadataModal, setUnlinkMetadataModal] = useState<{open: boolean, fullpath: string } | null>(null);
    const [replaceVideoModal, setReplaceVideoModal] = useState<{open: boolean, fullPath: string } | null>(null);
    const [JellyfinConfig, setJellyfinConfig] = useState<JellyfinConfig | null>(null);
    const [PlexConfig, setPlexConfig] = useState<PlexConfig | null>(null);
    const [isMediaServersOpen, setIsMediaServersOpen] = useState(false);
    const [mediaServersPosition, setMediaServersPosition] = useState<{top: number; left: number} | null>(null);

    const [breadcrumbs, setBreadcrumbs] = useState<string[]>([]);
    const [pathsItemsDict, setPathsItemsDict] = useState<Map<string, MediaItem>>(new Map());
    const [replacingVideo, setReplacingVideo] = useState(false);

    const [activeMenu, setActiveMenu] = useState<{
        kind: "season" | "item" | "episode";
        item: MediaItem;
        x: number;
        y: number;
        alignRight: boolean;
        placement: "button" | "pointer";
        anchorTop?: number;
    } | null>(null);
        const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null);
        const [menuPortalTarget, setMenuPortalTarget] = useState<HTMLElement | null>(null);

        const menuRef = useRef<HTMLDivElement>(null);
        const archivePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
        const mediaServerRef = useRef<HTMLDivElement | null>(null);
        const mediaServerSubmenuRef = useRef<HTMLDivElement | null>(null);
        const mediaServersCloseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    async function getAndSetMediaServerConfigs() {
        setJellyfinConfig(await getJellyfinConfig());
        setPlexConfig(await getPlexConfig());
    }

    useEffect(() => {
        const topbar = document.getElementById("top-bar");
        const topbarVisibility = topbar ? topbar.style.visibility : null;
        const documentoverflow = document.body.style.overflow;
        if (topbar) topbar.style.visibility = "hidden";
        if (document.body) document.body.style.overflow = "hidden";
        fetchFiles();
        setMenuPortalTarget(document.body);
        getAndSetMediaServerConfigs();
        return () => {
            if (topbar && topbarVisibility !== null) topbar.style.visibility = topbarVisibility;
            if (document.body) document.body.style.overflow = documentoverflow;
        };
    }, []);

    useEffect(() => {
            const closeMenuOnOutsidePointer = (event: PointerEvent) => {
                const target = event.target;
                if (
                    target instanceof Element &&
                    (menuRef.current?.contains(target) || target.closest("[data-media-menu-trigger]"))
                ) {
                    return;
                }
                setActiveMenu(null);
            };
    
            document.addEventListener("pointerdown", closeMenuOnOutsidePointer);
            return () => {
                document.removeEventListener("pointerdown", closeMenuOnOutsidePointer);
            };
        }, []);

    useEffect(() => {
            const hiddenPaths = [config?.TVShowsFolder, config?.MoviesFolder] + config?.TVShowsFolder.split("/") + config?.MoviesFolder.split("/");
            const parts = path.split("/").filter(Boolean);
            const paths: string[] = [];
            let currentPath = "";
            for (const part of parts) {
                currentPath += `/${part}`;
                if (!hiddenPaths.includes(currentPath)) {
                    paths.push(currentPath);
                }
            }
            setBreadcrumbs(paths);
            void Promise.all(paths.map((breadcrumbPath) => getItemWithData(breadcrumbPath, false)));
        }, [path]);

    useLayoutEffect(() => {
            const menu = menuRef.current;
            if (!activeMenu || !menuPortalTarget || !menu) {
                setMenuPosition(null);
                return;
            }
    
            const { width, height } = menu.getBoundingClientRect();
            const margin = 8;
            let left = activeMenu.alignRight ? activeMenu.x - width : activeMenu.x;
            let top = activeMenu.y;
    
            if (top + height > window.innerHeight - margin) {
                top = activeMenu.placement === "button"
                    ? (activeMenu.anchorTop ?? activeMenu.y) - height - 4
                    : activeMenu.y - height;
            }
    
            left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
            top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));
            setMenuPosition({ left, top });
        }, [activeMenu, menuPortalTarget]);
    
    const clearMediaServersCloseTimeout = () => {
        if (mediaServersCloseTimeoutRef.current) {
            clearTimeout(mediaServersCloseTimeoutRef.current);
            mediaServersCloseTimeoutRef.current = null;
        }
    };

    const scheduleMediaServersClose = () => {
        clearMediaServersCloseTimeout();
        mediaServersCloseTimeoutRef.current = setTimeout(() => {
            setIsMediaServersOpen(false);
            setMediaServersPosition(null);
            mediaServersCloseTimeoutRef.current = null;
        }, 100);
    };

    const openMediaServers = (wrapper: HTMLDivElement) => {
        clearMediaServersCloseTimeout();
        const menuRect = menuRef.current?.getBoundingClientRect();
        const wrapperRect = wrapper.getBoundingClientRect();
        const submenuWidth = 176;
        const preferredLeft = menuRect ? menuRect.right + 2 : wrapperRect.right + 2;
        const left = preferredLeft + submenuWidth <= window.innerWidth - 8
            ? preferredLeft
            : Math.max(8, (menuRect?.left ?? wrapperRect.left) - submenuWidth - 4);
        const top = Math.max(8, Math.min(wrapperRect.top, window.innerHeight - 96));
        setMediaServersPosition({top, left});
        setIsMediaServersOpen(true);
    };

    const handlePointerEnter = (e : React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType !== "touch") {
            openMediaServers(e.currentTarget);
        }
    };

    const handlePointerLeave = (e : React.PointerEvent<HTMLDivElement>) => {
        if (
            e.pointerType !== "touch" &&
            !(e.relatedTarget instanceof Node && mediaServerSubmenuRef.current?.contains(e.relatedTarget))
        ) {
            scheduleMediaServersClose();
        }
    };

    const handleClick = (e : React.MouseEvent<HTMLButtonElement>) => {
        if (window.matchMedia("(hover: none)").matches || e.detail === 0) {
            if (isMediaServersOpen) {
                clearMediaServersCloseTimeout();
                setIsMediaServersOpen(false);
                setMediaServersPosition(null);
            } else {
                openMediaServers(e.currentTarget.parentElement as HTMLDivElement);
            }
        }
    };

    const getItemWithData = async (path: string, showError: boolean = true): Promise<MediaItem | null> => {
            try{
                const response = await fetch(`${await API_URL}/getItemWithData?path=${encodeURIComponent(path)}`);
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || "Could not fetch item info");
                const item : MediaItem = data;
                setPathsItemsDict(prev => new Map(prev).set(path, item));
                return item;
            } catch (error) {
                if (showError)
                {
                    console.error("Error fetching item data:", error);
                    toast.error(error instanceof Error ? error.message : "Could not fetch item info");
                }
                return null;
            }
        }

    const fetchFiles = async (path?: string) => {
        try {
            setLoading(true);
            const res = await fetch(`${await API_URL}/getItemsWithData?folder=${encodeURIComponent(path || folderPath)}`);
            if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch files");
            const data = await res.json();
            setItems(data.items || []);
        } catch (error) {
            console.error("Error fetching files:", error);
            toast.error(error instanceof Error ? error.message : "Failed to fetch files");
        } finally {
            setLoading(false);
        }
    }

    const changeFolder = async (path: string) => {
        setItems([]);
        setInnerLoading(true);
        setPath(path);
        fetch(`${await API_URL}/getItemsWithData?folder=${encodeURIComponent(path)}`)
            .then(async (res) => {
                if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch files");
                return res.json();
            })
            .then((data) => {
                setItems(data.items || []);
            })
            .catch((error) => {
                console.error("Error fetching files:", error);
                toast.error(error instanceof Error ? error.message : "Failed to fetch files");
            })
            .finally(() => {
                setInnerLoading(false);
            });
    }

    const toggleMoreClick = (
            e: React.MouseEvent<HTMLButtonElement>,
            item: MediaItem,
            kind: "item" | "season" | "episode"
        ) => {
            e.stopPropagation();
            const itemKey = item.ttid || item.itemname;
            if (
                activeMenu?.kind === kind &&
                (activeMenu.item.ttid || activeMenu.item.itemname) === itemKey
            ) {
                setActiveMenu(null);
                return;
            }
    
            const buttonRect = e.currentTarget.getBoundingClientRect();
            setActiveMenu({
                kind,
                item,
                x: buttonRect.right,
                y: buttonRect.bottom + 4,
                alignRight: true,
                placement: "button",
                anchorTop: buttonRect.top,
            });
        };

    const tryGenerateMetadata = async (item: MediaItem) => {
        const id = toast.loading("Generating metadata...");
        try {
            const response = await fetch(`${await API_URL}/generateMetadata`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(item),
            });

            if (!response.ok) {
                throw new Error((await response.json()).error || "Failed to generate metadata");
            }

            const data = await getItemWithData(item.fullpath);
            if (!data) {
                throw new Error("Failed to fetch updated item data after generating metadata, refresh the page to see the changes");
            }
            setItems((prevItems) => prevItems.map((i) => i.fullpath === data.fullpath ? data : i));
            updateParentMetadata();
            toast.success("Metadata generated successfully", { id });
        } catch (error) {
            console.error("Error generating metadata:", error);
            toast.error(error instanceof Error ? error.message : "Failed to generate metadata", { id });
        }
    };

    const unlinkMetadata = async (fullpath: string) => {
        const id = toast.loading("Unlinking metadata...");
        try {
            const response = await fetch(`${await API_URL}/unlinkMetadata`, {
                method: "DELETE",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ fullpath }),
            });

            if (!response.ok) {
                throw new Error((await response.json()).error || "Failed to unlink metadata");
            }
             const data = await getItemWithData(fullpath);
            if (!data) {
                throw new Error("Failed to fetch updated item data after unlinking metadata, refresh the page to see the changes");
            }
            setItems((prevItems) => prevItems.map((i) => i.fullpath === data.fullpath ? data : i));
            await updateParentMetadata();

            toast.success("Metadata unlinked successfully", { id });
        } catch (error) {
            console.error("Error unlinking metadata:", error);
            toast.error(error instanceof Error ? error.message : "Failed to unlink metadata", { id });
        }
    };

    async function getJellyfinItemId(name: string, mediaType: MediaType, seriesName?: string, year?: number): Promise<string | null> {
        try {
        const apiUrl = await API_URL;
        const includeType = mediaType === MediaType.movie ? "Movie" : mediaType === MediaType.episode ? "Episode" : "Series";
        const response = await fetch(`${apiUrl}/getJellyfinMediaId?name=${encodeURIComponent(name)}&type=${encodeURIComponent(includeType)}${seriesName ? `&seriesName=${encodeURIComponent(seriesName)}` : ""}${year ? `&year=${year}` : ""}`);
        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || "Failed to fetch Jellyfin item ID");
        }
        const data = await response.json();
        return data.media_id || null;
        }
        catch (error) {
            console.error("Error fetching Jellyfin item ID:", error);
            toast.error(`Failed to fetch Jellyfin item ID. ${error}`);
            return null;
        }
    }

    async function getPlexItemId(name: string, mediaType: MediaType, seriesName?: string, year?: number): Promise<string | null> {
        try {
        const apiUrl = await API_URL;
        const response = await fetch(`${apiUrl}/getPlexMediaId?name=${encodeURIComponent(name)}&type=${mediaType}${seriesName ? `&seriesName=${encodeURIComponent(seriesName)}` : ""}${year ? `&year=${year}` : ""}`);
        if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || "Failed to fetch Plex item ID");
        }
        const data = await response.json();
        return data.media_id || null;
        }
        catch (error) {
            console.error("Error fetching Plex item ID:", error);
            toast.error(`Failed to fetch Plex item ID. ${error}`);
            return null;
        }
    }

    async function getPlexMachineIdentifier(): Promise<string | null> {
        try {
            const apiUrl = await API_URL;
            const response = await fetch(`${apiUrl}/getPlexMachineIdentifier`);
            if (!response.ok) {
                const data = await response.json();
                throw new Error(data.error || "Failed to fetch Plex machine identifier");
            }

            const data = await response.json();
            return data.machineIdentifier || null;
        } catch (error) {
            console.error("Error fetching Plex machine identifier:", error);
            toast.error(`Failed to fetch Plex machine identifier. ${error}`);
            return null;
        }
    }

    const renderActiveMenu = (item: MediaItem, kind: "season" | "item" | "episode") => {
        const itemKey = item.ttid || item.itemname;
        if (
            !activeMenu ||
            !menuPortalTarget ||
            activeMenu.kind !== kind ||
            (activeMenu.item.ttid || activeMenu.item.itemname) !== itemKey
        ) {
            return null;
        }
        

        return(
            <>
             {createPortal(
                <div
                    ref={menuRef}
                    className="fixed z-50 bg-zinc-800 text-white rounded shadow-lg p-2 min-w-36 max-w-[calc(100vw-1rem)] max-h-[calc(100vh-1rem)] overflow-y-auto opacity-95"
                    style={{
                        top: menuPosition?.top ?? activeMenu.y,
                        left: menuPosition?.left ?? activeMenu.x,
                        visibility: menuPosition ? "visible" : "hidden",
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="flex items-center text-sm px-1 font-medium truncate mb-1 justify-between">
                        <span className="flex-shrink-0 max-w-25 truncate">
                            {activeMenu.item.title || activeMenu.item.itemname}
                        </span>
                        <span className="text-xs text-zinc-400">&nbsp;({activeMenu.item.size})</span>
                    </div>
                    <button
                        type="button"
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        onClick={(e) => {e.preventDefault(); handleDownload(e, activeMenu.item); setActiveMenu(null);}}
                    >
                        <img src={`${baseUrl}/download.png`} alt="" className="inline w-4 h-4 mr-2" />
                        Download
                    </button>
                    {item.type == FileType.file && isVideoExtension(item.itemname) && !item.ttid && (
                    <button
                    onClick={(e) => {
                        e.preventDefault();
                        tryGenerateMetadata(activeMenu.item);
                        setActiveMenu(null)
                    }}
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    >
                    <img src={ `${baseUrl}/link2.svg` } alt="Generate Metadata" className="inline w-4 h-4 mr-2" />
                    Generate Metadata
                    </button>
                    )}
                    {item.type == FileType.file && isVideoExtension(item.itemname) && (
                        <div>
                        {!replacingVideo && (
                            <button
                            onClick={(e) => {
                                e.preventDefault();
                                setVideoPlayer({open: true, item: activeMenu.item});
                                setActiveMenu(null)
                            }}
                            className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                            >
                            <img src={ `${baseUrl}/play.svg` } alt="Play Video" className="inline w-4 h-4 mr-2" />
                            Play Video
                            </button>
                        )}
                        <button
                        onClick={(e) => {
                            e.preventDefault();
                            setReplaceVideoModal({open: true, fullPath: activeMenu.item.fullpath});
                            setActiveMenu(null)
                        }}
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        >
                        <img src={ `${baseUrl}/replaceVideo.svg` } alt="Replace Video" className="inline w-4 h-4 mr-2" />
                        Replace
                        </button>
                    </div>
                    )}
                    <button
                        type="button"
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        onClick={(e) => {e.preventDefault(); setRenamingItem(activeMenu.item); setOldItemName(activeMenu.item.itemname); setRenameModalOpen(true); setActiveMenu(null);}}
                    >
                        <img src={`${baseUrl}/edit.png`} alt="" className="inline w-4 h-4 mr-2" />
                        Rename
                    </button>
                    {(JellyfinConfig?.JELLYFIN_INSTALLED || PlexConfig?.PLEX_INSTALLED) &&(activeMenu.item.mediaType === MediaType.movie || activeMenu.item.mediaType === MediaType.episode) && activeMenu.item.type === FileType.folder && activeMenu.item.ttid && (
                        <div ref={mediaServerRef}
                            onPointerEnter={handlePointerEnter}
                            onPointerLeave={handlePointerLeave}
                            className="relative"
                            >
                        <button
                            type="button"
                            className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                            onClick={handleClick}
                        >
                            <img src={`${baseUrl}/OpenIn.svg`} alt="" className="inline w-4 h-4 mr-2" />
                            Open in
                        </button>
                        </div>
                    )}
                    {item.type === FileType.folder && (
                    <button
                        type="button"
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        onClick={(e) => {e.preventDefault(); setMetadataItem(activeMenu.item); setShowMetadata(true); setActiveMenu(null);}}
                    >
                        <img src={`${baseUrl}/metadata.svg`} alt="" className="inline w-4 h-4 mr-2" />
                        Folder Metadata
                    </button>
                    )}
                    {item.type === FileType.file && (
                        isSubtitleExtension(activeMenu.item.itemname) && (
                            <button
                                type="button"
                                className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                                onClick={(e) => {e.preventDefault(); setEditSubtitleModal({open: true, item: activeMenu.item}); setActiveMenu(null);}}
                            >
                                <img src={`${baseUrl}/text.svg`} alt="" className="inline w-4 h-4 mr-2" />
                                Edit
                            </button>
                        )
                    )}
                    {(kind == "episode" || (kind === "item" && isVideoExtension(item.itemname))) && (
                        <button
                            type="button"
                            className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                            onClick={(e) => {e.preventDefault(); setEditSubtitlesModal({open: true, item: activeMenu.item}); setActiveMenu(null);}}
                        >
                            <img src={`${baseUrl}/subs.svg`} alt="" className="inline w-4 h-4 mr-2" />
                            Edit Subtitles
                        </button>
                    )}
                    {(activeMenu.item.type == FileType.folder || (activeMenu.item.type == FileType.file && isVideoExtension(activeMenu.item.itemname))) && activeMenu.item.ttid && (
                        <Link href={getLinkFromItem(activeMenu.item) || "#"} passHref
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        onClick={() => {setActiveMenu(null);}}
                    >
                        
                        <img src={`${baseUrl}/link.svg`} alt="" className="inline w-4 h-4 mr-2" />
                        Go to {kind === "item" ? activeMenu.item.episodeInfo ? "episode" : "movie" : kind} page
                    </Link>  
                    )}
                    {item.type == FileType.file && isVideoExtension(item.itemname) && item.ttid && (
                    <button
                        onClick={(e) => {
                        e.preventDefault();
                        setUnlinkMetadataModal({open: true, fullpath: activeMenu.item.fullpath});
                        setActiveMenu(null)
                        }}
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    >
                        <img src={ `${baseUrl}/unlink.svg` } alt="Generate Metadata" className="inline w-4 h-4 mr-2" />
                        Unlink Metadata
                    </button>
                    )}
                    <button
                        type="button"
                        className="block w-full text-left flex items-center text-red-400 text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        onClick={(e) => {e.preventDefault(); setDeletingItem(activeMenu.item); setDeleteModalOpen(true); setActiveMenu(null);}}
                    >
                        <img src={`${baseUrl}/delete.png`} alt="" className="inline w-4 h-4 mr-2" />
                        Delete
                    </button>
                </div>,
                menuPortalTarget
            )}
            {isMediaServersOpen && mediaServersPosition && createPortal(
                <div
                    ref={mediaServerSubmenuRef}
                    className="fixed z-[60] w-44"
                    style={{top: mediaServersPosition.top, left: mediaServersPosition.left}}
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onPointerEnter={clearMediaServersCloseTimeout}
                    onPointerLeave={(e) => {
                        if (
                            e.pointerType !== "touch" &&
                            !(e.relatedTarget instanceof Node && mediaServerRef.current?.contains(e.relatedTarget))
                        ) {
                            scheduleMediaServersClose();
                        }
                    }}
                >
                    <div className="flex w-full flex-col gap-1 rounded border border-zinc-700 bg-zinc-800 p-1 shadow-lg">
                        {JellyfinConfig?.JELLYFIN_INSTALLED && (
                        <button
                            type="button"
                            className="flex w-full items-center rounded px-2 py-1 text-left text-sm cursor-pointer hover:bg-zinc-700"
                            onPointerDown={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={async (e) => {
                                e.stopPropagation();
                                const protocol = JellyfinConfig.JELLYFIN_HTTP_PROTOCOL || "http";
                                const port = JellyfinConfig.JELLYFIN_PORT || 8096;
                                const host = window.location.hostname;
                                if (!host) {
                                    toast.error("Jellyfin URL is not configured");
                                    return;
                                }
                                if (!activeMenu?.item.title || !activeMenu?.item.mediaType || !activeMenu.item.episodeInfo?.seriesTitle) {
                                    toast.error("Jellyfin item ID is unavailable");
                                    return;
                                }
                                const jellyfinUrl =JellyfinConfig.JELLYFIN_URL || `${protocol}://${host}:${port}`;
                                const {name, year} = extractNameAndYearFromTitle(activeMenu.item.fullpath.replace(config?.MoviesFolder || "", "").replace(config?.TVShowsFolder || "", "").split("/").filter(Boolean)[0]);
                                const itemId = await getJellyfinItemId(activeMenu.item.title, activeMenu.item.mediaType, activeMenu.item.episodeInfo.seriesTitle,year);
                                if (!itemId) {
                                    return;
                                }
                                const itemUrl = `${jellyfinUrl}/web/index.html#!/details?id=${itemId}`;
                                window.open(itemUrl, "_blank", "noopener,noreferrer");
                                setIsMediaServersOpen(false);
                                setMediaServersPosition(null);
                            }}
                        >
                                <img src={`${baseUrl}/jellyfin.png`} alt="" className="inline w-4 h-4 mr-2" />
                            Jellyfin
                        </button>
                        )}
                        {PlexConfig?.PLEX_INSTALLED && (
                        <button
                            type="button"
                            className="flex w-full items-center rounded px-2 py-1 text-left text-sm cursor-pointer hover:bg-zinc-700"
                            onPointerDown={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={async (e) => {
                                e.stopPropagation();
                                const protocol = PlexConfig.PLEX_HTTP_PROTOCOL || "http";
                                const port = PlexConfig.PLEX_PORT || 32469;
                                const host = window.location.hostname;
                                if (!host) {
                                    toast.error("Plex URL is not configured");
                                    return;
                                }
                                if (!activeMenu?.item.title || !activeMenu?.item.mediaType || !activeMenu.item.episodeInfo?.seriesTitle) {
                                    toast.error("Plex item ID is unavailable");
                                    return;
                                }
                                const plexUrl =PlexConfig.PLEX_URL || `${protocol}://${host}:${port}`;
                                const {name, year} = extractNameAndYearFromTitle(activeMenu.item.fullpath.replace(config?.MoviesFolder || "", "").replace(config?.TVShowsFolder || "", "").split("/").filter(Boolean)[0]);
                                const machineIdentifier = await getPlexMachineIdentifier();
                                if (!machineIdentifier) {
                                    return;
                                } 
                                const itemId = await getPlexItemId(activeMenu.item.title, activeMenu.item.mediaType, activeMenu.item.episodeInfo.seriesTitle,year);
                                if (!itemId) {
                                    return;
                                }
                                const itemUrl = `${plexUrl}/web/index.html#!/server/${machineIdentifier}/details?key=%2Flibrary%2Fmetadata%2F${itemId}`;
                                window.open(itemUrl, "_blank", "noopener,noreferrer");
                                setIsMediaServersOpen(false);
                                setMediaServersPosition(null);
                            }}
                        >
                                <img src={`${baseUrl}/plex.png`} alt="" className="inline w-4 h-4 mr-2" />
                            Plex
                        </button>
                        )}
                    </div>
                </div>,
                menuPortalTarget
            )}
            </>
        )
    };

    const openMenuAtRightClick = (
            e: React.MouseEvent<HTMLDivElement>,
            item: MediaItem,
            kind: "season" | "item" | "episode"
        ) => {
            e.preventDefault();
            e.stopPropagation();
            setActiveMenu({
                kind,
                item,
                x: e.clientX,
                y: e.clientY,
                alignRight: false,
                placement: "pointer",
            });
        };
    

    const handleDownload = async (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem) => {
        e.stopPropagation();

        if (item.type === FileType.folder) {
            await handleFolderDownload(e, item);
        } else {
            await handleItemDownload(e, item);
        }
    };

    const handleFolderDownload = async (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem) => {
                e.stopPropagation();
                    
                try {
                    const response = await fetch(`${await API_URL}/downloadFolderToClient`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ filePath: item.fullpath }),
                    });
                    const data = await response.json();
                    if (!response.ok) throw new Error(data.error || "Could not start archive creation");
                    setArchiveJob(data);
                    pollArchiveJob(data.job_id);
                    } catch (err) {
                    console.error("Download error:", err);
                    toast.error(err instanceof Error ? err.message : "Failed to initiate archive creation.");
                }
            }

    const handleItemDownload = async (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem) => {
                e.stopPropagation();
                    
                try {
                    // 1. Create a hidden, throwaway HTML form element
                    const form = document.createElement("form");
                    form.method = "POST";
                    form.action = `${await API_URL}/downloadFileToClient`;
                    form.style.display = "none";

                    // 2. Add the filePath parameter to match application/x-www-form-urlencoded
                    const input = document.createElement("input");
                    input.type = "hidden";
                    input.name = "filePath";
                    input.value = item.fullpath; // The variable holding your path
                    form.appendChild(input);

                    // 3. Append to body, trigger the native stream download, and remove immediately
                    document.body.appendChild(form);
                    form.submit();
                    form.remove();

                    // This alert fires instantly now!
                    toast.success("Download started!");
                } catch (err) {
                    console.error("Download error:", err);
                    toast.error("Failed to initiate file download.");
                }
            }

    const handleRename = async (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem) => {
        e.stopPropagation();
        if (item.type === FileType.folder) {
            await handleRenameFolder(e, item);
        } else {
            await handleRenameItem(e, item);
        }
    }

    const handleRenameFolder = async (e: React.MouseEvent, item: MediaItem) => {
        e.stopPropagation();
        const newName = item.itemname.trim();
        if (oldItemName && newName && oldItemName.trim() !== newName) {
            try {
                const res = await fetch(`${await API_URL}/renameFolder`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ folder: item.fullpath, newName })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || "Rename failed");
                
                const separatorIndex = Math.max(item.fullpath.lastIndexOf("/"), item.fullpath.lastIndexOf("\\"));
                const renamedItem = {
                    ...item,
                    itemname: newName,
                    fullpath: `${item.fullpath.slice(0, separatorIndex + 1)}${newName}`
                };
                const updateRenamedItem = (items: MediaItem[]) => items.map(existingItem =>
                    existingItem.fullpath === item.fullpath ? renamedItem : existingItem
                );
                const updatedItems = updateRenamedItem(items);
                setItems(updatedItems);
                toast.success("Folder renamed successfully!");
                
            } catch (err: any) {
                toast.error(`Could not rename folder: ${err.message || "Name conflict?"}`);
            }
        }
    };

    const handleRenameItem = async (e: React.MouseEvent, item: MediaItem) => {
        e.stopPropagation();
        const newItemName = item.itemname.trim();
        if (oldItemName && newItemName.trim() && oldItemName.trim() !== newItemName) {
          try {
            let res;
              res = await fetch(`${await API_URL}/renameFile`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ filePath: item.fullpath, newName: newItemName.trim() })
              });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Rename failed");
            
            const separatorIndex = Math.max(item.fullpath.lastIndexOf("/"), item.fullpath.lastIndexOf("\\"));
                const renamedItem = {
                    ...item,
                    itemname: newItemName.trim(),
                    fullpath: `${item.fullpath.slice(0, separatorIndex + 1)}${newItemName.trim()}`
                };
            const updateRenamedItem = (items: MediaItem[]) => items.map(existingItem =>
                    existingItem.fullpath === item.fullpath ? renamedItem : existingItem
                );
                const updatedItems = updateRenamedItem(items);
                setItems(updatedItems);
            toast.success("File renamed successfully!");
          } catch (err: any) {
            toast.error(`Could not rename file: ${err.message || "Name conflict?"}`);
          }
        }
      };

    const handleCancelArchive = async () => {
            if (!archiveJob) return;
            setArchiveJob((current) => current ? { ...current, status: "cancelling" } : current);
            try {
            await fetch(`${await API_URL}/cancelFolderDownload/${archiveJob.job_id}`, { method: "POST" });
            } catch {
            toast.error("Could not cancel archive creation.");
            }
        };

    const pollArchiveJob = (jobId: string) => {
        const poll = async () => {
        try {
            const response = await fetch(`${await API_URL}/folderDownloadProgress/${jobId}`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Could not retrieve archive progress");
    
            setArchiveJob(data);
            if (data.status === "ready") {
            if (archivePollRef.current) clearInterval(archivePollRef.current);
            archivePollRef.current = null;
            setArchiveJob(null);
            toast.success("Archive ready. Download starting...");
            window.location.href = `${await API_URL}/downloadFolderToClient/${jobId}`;
            } else if (["cancelled", "failed"].includes(data.status)) {
            if (archivePollRef.current) clearInterval(archivePollRef.current);
            archivePollRef.current = null;
            if (data.status === "failed") toast.error(data.error || "Archive creation failed.");
            }
        } catch (error) {
            if (archivePollRef.current) clearInterval(archivePollRef.current);
            archivePollRef.current = null;
            setArchiveJob((current) => current ? { ...current, status: "failed", error: error instanceof Error ? error.message : "Progress request failed" } : current);
        }
        };
    
        void poll();
        archivePollRef.current = setInterval(() => void poll(), 500);
    };

    const handleDelete = async (e: React.MouseEvent<HTMLButtonElement>, item: MediaItem) => {
        e.stopPropagation();
        if (item.type === FileType.folder) {
            await handleDeleteFolder(e, item);
        } else {
            await handleDeleteItem(e, item);
        }

        updateParentSize(); // Call the function to update the parent size after deletion
    };

    const handleDeleteFolder = async (e: React.MouseEvent, deleteItem: MediaItem) => {
        e.stopPropagation();

        try {
            const res = await fetch(`${await API_URL}/deleteFolder`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder: deleteItem.fullpath })
            });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Deletion failed");

        const updatedItems = items.filter((item) => item.fullpath !== deleteItem.fullpath);
        setItems(updatedItems);
        toast.success(`${deleteItem.itemname} deleted successfully!`);
        
        // Execute parent structural array sync
        } catch (err: any) {
        toast.error(`Could not delete folder: ${err.message || "Is it empty?"}`);
        }
    };

    const handleDeleteItem = async (e: React.MouseEvent, deleteItem: MediaItem) => {
        e.stopPropagation();

        try {
            const res = await fetch(`${await API_URL}/deleteFile`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filePath: deleteItem.fullpath })
            });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Deletion failed");

        const updatedItems = items.filter((item) => item.fullpath !== deleteItem.fullpath);
        setItems(updatedItems);
        toast.success(`${deleteItem.itemname} deleted successfully!`);
        
        // Execute parent structural array sync
        } catch (err: any) {
        toast.error(`Could not delete file: ${err.message || "Is it empty?"}`);
        }
    };

    const handleMiddleClick = (e: React.MouseEvent<HTMLImageElement | HTMLDivElement>, item: MediaItem) => {
        if (e.button === 1) {
            e.preventDefault();
            const link = getLinkFromItem(item);
            if (!link) return;
            const url = baseUrl.trim() !== "" ? baseUrl.trim() + "/" + link :  link;
            return window.open(url, "_blank");
        }
    };

    const getFallbackImage = (item: MediaItem) => {
        if (item.mediaType && (item.mediaType === MediaType.episode || item.mediaType === MediaType.movie)) {
            return `${baseUrl}/no-poster-16-9.jpg`;
        }
        const frontendMediaType = getMediaType(item.fullpath, config);
        if (frontendMediaType === MediaType.movie || frontendMediaType === MediaType.episode) {
            return `${baseUrl}/no-poster-16-9.jpg`;
        }
        return `${baseUrl}/no-poster.jpg`;
    };

    return (
        <div onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
        }} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-3xl h-100 rounded-xl p-5 flex flex-col shadow-2xl">
                <div className="flex items-center justify-between gap-2 mb-2">
                    <Breadcrumb breadCrumbs={breadcrumbs} dict={pathsItemsDict} onChangeFolder={async (path) => await changeFolder(path)} config={config} />
                    <button 
                        onClick={() => onClose()}
                        className="text-zinc-400 hover:text-red-500 font-bold cursor-pointer text-sm"
                    >
                        ✕
                    </button>
                </div>
                {loading ? (
                    <Loader />
                ) : (
                    <div className="flex flex-1 min-h-0 flex-col overflow-y-auto max-h-96 search-scrollbar">
                        <div className="mt-1 flex flex-1 flex-col">
                            <div className="relative flex flex-1 p-2">
                                {innerLoading ? (
                                    <div className="h-30">
                                        <ComponentLoader name="Files" />
                                    </div>
                                ) : (
                                    <div className="flex w-full flex-col">
                                        {path.startsWith(config?.TVShowsFolder) && path.replace((config?.TVShowsFolder || "")+ "/", "").split("/").length === 2 && (
                                            <div className="flex justify-end text-zinc-400 mb-2">
                                                <button className="flex p-1 rounded-lg border border-zinc-700 cursor-pointer items-center hover:opacity-80 transition-opacity bg-zinc-800 text-zinc-300" onClick={() => setOpenAddMediaModal({ isOpen: true, folderPath: path })}>
                                                    <img src={`${baseUrl}/plus.svg`} alt="Upload" className="w-5 h-5" />
                                                    Add Episode
                                                </button>
                                            </div>
                                        )}
                                        <div className="flex min-w-0 flex-1 flex-wrap gap-4 lg:pr-2">
                                        {items.length === 0 ? (
                                            <div className="text-center text-zinc-500">
                                                <p>No items found</p>
                                            </div>
                                        ) : (
                                            items.map((item) => (
                                                item.type === FileType.folder ? (
                                                <div
                                                    key={item.ttid || item.itemname}
                                                    className="min-w-0 shrink-0 relative w-[calc((100%_-_1rem)/2)] lg:w-[calc((100%_-_3rem)/4)] hover:p-0 p-1 rounded transition-[padding] duration-200"
                                                    onContextMenu={(e) => openMenuAtRightClick(e, item, item.itemname.toLowerCase().includes("season") ? "season" : "episode")}
                                                >
                                                <FallbackImage
                                                    className={`w-full max-h-55 object-cover rounded ${ item.type === FileType.folder && "cursor-pointer" }`}
                                                    src={item.poster || ""}
                                                    fallback={getFallbackImage(item)}
                                                    alt={item.title || item.itemname}
                                                    onClick={() => {
                                                        if (item.type === FileType.folder) {
                                                            changeFolder(item.fullpath);
                                                        }
                                                    }}
                                                    onMouseDown={(e : React.MouseEvent<HTMLImageElement>) => handleMiddleClick(e, item)}
                                                />
                                                <button
                                                    type="button"
                                                    aria-label="More options"
                                                    data-media-menu-trigger
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onClick={(e) => toggleMoreClick(e, item, item.itemname.toLowerCase().includes("season") ? "season" : "episode")}
                                                    className="absolute top-2 right-2 z-10 p-1 rounded-full bg-black/60 hover:bg-black/80 cursor-pointer"
                                                >
                                                    <img
                                                        src={`${baseUrl}/more.svg`}
                                                        alt=""
                                                        draggable={false}
                                                        className="w-5 h-5"
                                                    />
                                                </button>
                                                <div className="media-item-info mt-2">
                                                    <h3 className="truncate font-medium text-zinc-500" title={item.itemname}>
                                                        {item.itemname}
                                                    </h3>
                                                </div>
                                                {renderActiveMenu(item, item.itemname.toLowerCase().includes("season") ? "season" : "episode")}
                                            </div>
                                            ) : (
                                                <div key={item.ttid || item.itemname} className="min-w-0 w-[calc((100%_-_1rem)/2)] lg:w-[calc((100%_-_3rem)/4)]">
                                                    <ItemCard item={item} openMenuAtRightClick={openMenuAtRightClick} toggleMoreClick={toggleMoreClick} renderActiveMenu={renderActiveMenu} />
                                                </div>
                                            )
                                        )
                                    ))}
                                    </div>
                                </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
            {archiveJob && (
                <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                        <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
                        <label className="block text-sm font-bold text-zinc-400 tracking-wider">Preparing Folder Download</label>
                        {!["queued", "scanning", "zipping", "cancelling"].includes(archiveJob.status) && (
                            <button onClick={() => setArchiveJob(null)} className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm" aria-label="Close archive status">✕</button>
                        )}
                        </div>
                        <p className="text-sm text-zinc-300 break-words mb-4">{archiveJob?.folder_name || "Selected folder"}</p>
                        {archiveJob.status === "failed" ? (
                        <p className="text-sm text-red-400 mb-4">{archiveJob.error || "Archive creation failed."}</p>
                        ) : archiveJob.status === "cancelled" ? (
                        <p className="text-sm text-zinc-400 mb-4">Archive creation cancelled.</p>
                        ) : archiveJob.status === "cancelling" ? (
                        <p className="text-sm text-amber-400 mb-4">Cancelling archive creation...</p>
                        ) : (
                        <>
                            <p className="text-sm text-zinc-400 mb-2">
                            {archiveJob.status === "zipping" ? `Packaging files: ${archiveJob.progress.toFixed(0)}%` : "Scanning folder contents..."}
                            </p>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                            <div
                                className={`h-full rounded-full bg-blue-500 transition-all duration-300 ${archiveJob.status === "zipping" ? "" : "animate-pulse"}`}
                                style={{ width: `${archiveJob.status === "zipping" ? Math.max(archiveJob.progress, 2) : 100}%` }}
                            />
                            </div>
                        </>
                        )}
                        <div className="flex justify-end gap-2 pt-4">
                        {["queued", "scanning", "zipping"].includes(archiveJob.status) && (
                            <button onClick={() => handleCancelArchive()} className="px-3 py-1.5 bg-red-600 hover:bg-red-500 rounded-lg text-sm font-medium text-white transition-colors cursor-pointer">
                            Cancel
                            </button>
                        )}
                        {["cancelled", "failed"].includes(archiveJob.status) && (
                            <button onClick={() => setArchiveJob(null)} className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-medium text-white transition-colors cursor-pointer">
                            Close
                            </button>
                        )}
                        </div>
                    </div>
                </div>
            )}
            {renameModalOpen && (
                <div onClick={() => {setRenameModalOpen(false);}} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                    <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
                    <label className="block text-sm font-bold text-zinc-400 tracking-wider">Rename {renamingItem?.type == FileType.folder ? 'folder' : 'file'}</label>
                    <button 
                        onClick={() => {setRenameModalOpen(false);}}
                        className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
                    >
                        ✕
                    </button>
                    </div>
                    <div className="mb-4">
                    <label className="block text-sm font-bold text-zinc-400 tracking-wider mb-1">New Name</label>
                    <input 
                        type="text" 
                        value={renamingItem?.itemname}
                        onChange={(e) => setRenamingItem((prev) => prev ? { ...prev, itemname: e.target.value } : prev)}
                        className="w-full px-3 py-1.5 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                    <button 
                        onClick={(e) => {
                        setRenameModalOpen(false);
                        handleRename(e,renamingItem!);
                        }} 
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 rounded-lg text-sm font-medium text-white transition-colors cursor-pointer"
                    >
                        Rename
                    </button>
                    <button 
                        onClick={() => {setRenameModalOpen(false);}} 
                        className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-medium transition-colors cursor-pointer"
                    >
                        Cancel
                    </button>
                    </div>
                </div>
                </div>
            )}
            {deleteModalOpen && (
                <div onClick={() => setDeleteModalOpen(false)} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                    <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
                    <label className="block text-sm font-bold text-zinc-400 tracking-wider">Confirm Deletion</label>
                    <button 
                        onClick={() => setDeleteModalOpen(false)}
                        className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
                    >
                        ✕
                    </button>
                    </div>
                    <div className="mb-4">
                    <span className="block text-sm font-bold text-zinc-400 tracking-wider mb-1">Are you sure you want to delete this {deletingItem?.type == FileType.folder ? 'folder and all its contents' : 'file'}?</span>
                    <span className={`block text-sm font-bold bg-black text-red-400 tracking-wider p-1 mb-1 w-full ${deletingItem?.fullpath?.split(" ").some((word: string) => word.length >= 20) ? "break-all" : "break-words"}`}>{deletingItem?.fullpath}</span>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                    <button 
                        onClick={(e) => {
                        setDeleteModalOpen(false);
                        handleDelete(e, deletingItem!);
                        }} 
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-500 rounded-lg text-sm font-medium text-white transition-colors cursor-pointer"
                    >
                        Delete
                    </button>
                    <button 
                        onClick={() => setDeleteModalOpen(false)} 
                        className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-medium transition-colors cursor-pointer"
                    >
                        Cancel
                    </button>
                    </div>
                </div>
                </div>
            )}
            {showMetadata && metadataItem && (
                <MetadataWindow item={metadataItem} onClose={() => {setShowMetadata(false); setMetadataItem(null);}} />
            )}
            {editSubtitleModal && editSubtitleModal.open && (
                <EditSubtitlesModal
                    item={editSubtitleModal.item}
                    onCancel={() => setEditSubtitleModal(null)}
                    onClose={async () => { setEditSubtitleModal(null);await updateParentSize();}}
                />
            )}
            {editSubtitlesModal && editSubtitlesModal.open && (
                <SubsModal
                    item={editSubtitlesModal.item}
                    onClose={() => setEditSubtitlesModal(null)}
                    onChanged={async () => {
                    await fetchFiles();
                    await updateParentSize();
                    }}
                    options={options}
                    config={config}
                />
            )}
            {videoPlayer && videoPlayer.open && ( 
                <div onClick={() => setVideoPlayer(null)} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                    <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
                        <label className={`${applyBreak(videoPlayer.item.itemname)} block text-sm font-bold text-zinc-400 tracking-wider`}>{videoPlayer.item.itemname}</label>
                        <button 
                        onClick={() => {setVideoPlayer(null);}}
                        className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
                        >
                        ✕
                        </button>
                    </div>
                    <div className="mb-4"></div>
                        <ArtPlayer item={videoPlayer.item} opts={options} />
                    </div>
                </div>
            )}
            {openAddMediaModal.isOpen && (
                <AddMediaModal
                    folder={openAddMediaModal.folderPath}
                    mediaType={MediaType.episode}
                    onClose={() => setOpenAddMediaModal({ isOpen: false, folderPath: null })}
                    refreshParent={async () => {
                        await fetchFiles(openAddMediaModal?.folderPath || undefined);
                        await updateParentSize();
                    }}
                />
            )}
            {unlinkMetadataModal && unlinkMetadataModal.open && (
                <div onClick={() => setUnlinkMetadataModal(null)} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                        <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
                            <label className="block text-sm font-bold text-zinc-400 tracking-wider">Unlink Metadata</label>
                            <button 
                                onClick={() => setUnlinkMetadataModal(null)}
                                className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
                            >
                                ✕
                            </button>
                        </div>
                        <p className="text-zinc-400 mb-4">Are you sure you want to unlink the metadata for this item?</p>
                        <div className="flex justify-end space-x-2">
                            <button 
                                onClick={() => setUnlinkMetadataModal(null)}
                                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white rounded-lg cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button 
                                onClick={async () => {
                                    await unlinkMetadata(unlinkMetadataModal.fullpath);
                                    setUnlinkMetadataModal(null);
                                }}
                                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg cursor-pointer"
                            >
                                Unlink
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {replaceVideoModal && replaceVideoModal.open && (
                <ReplaceVideoModal
                    fullPath={replaceVideoModal.fullPath}
                    onClose={() => setReplaceVideoModal(null)}
                    toggleIsReplacing={(isReplacing: boolean) => setReplacingVideo(isReplacing)}
                    refreshParent={async () => {
                        await fetchFiles(replaceVideoModal?.fullPath.split('/').slice(0, -1).join('/') || undefined);
                        await updateParentSize();
                    }}
                />
            )}
        </div>
    );
}
