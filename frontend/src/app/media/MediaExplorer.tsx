"use client"

import React, { useEffect, useLayoutEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { toast } from "react-hot-toast";
import FallbackImage  from "../components/fallbackimg";
import Loader from "../loader";
import { FileType, MediaItem, MediaType,extractNameAndYearFromTitle, JellyfinConfig, PlexConfig } from "../../../Props";
import ComponentLoader from "../componentLoader";
import { API_URL } from "../Actions/ApiUrl";
import { getJellyfinConfig, getPlexConfig } from "../Actions/MediaServersConfig";
import MetadataWindow from "../components/MetadataWindow";
import FileExplorerWindow from "./FileExplorerWindow";
import SubsModal from "../components/SubsModal";
import AddMediaModal from "./AddMediaModal";
import Link from "next/link";
const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";


interface MediaExplorerProps {
  config: records;
  options: records;
}

type records = {
    [key: string]: any;
}

type ArchiveJob = {
  job_id: string;
  folder_name: string;
  status: "queued" | "scanning" | "zipping" | "cancelling" | "cancelled" | "ready" | "failed";
  progress: number;
  error?: string | null;
};


export default function MediaExplorer({ config, options }: MediaExplorerProps) {

    const [MoviesItems, setMoviesItems] = useState<MediaItem[]>([]);
    const [TVShowsItems, setTVShowsItems] = useState<MediaItem[]>([]);
    const [filteredMoviesItems, setFilteredMoviesItems] = useState<MediaItem[]>([]);
    const [filteredTVShowsItems, setFilteredTVShowsItems] = useState<MediaItem[]>([]);
    const [searchQuery, setSearchQuery] = useState("");
    const [loading, setLoading] = useState<boolean>(true);
    const [moviesLoading, setMoviesLoading] = useState<boolean>(true);
    const [tvShowsLoading, setTvShowsLoading] = useState<boolean>(true);
    const [activeMenu, setActiveMenu] = useState<{
    kind: "movie" | "series";
    item: MediaItem;
    x: number;
    y: number;
    alignRight: boolean;
    placement: "button" | "pointer";
    anchorTop?: number;
} | null>(null);
    const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null);
    const [menuPortalTarget, setMenuPortalTarget] = useState<HTMLElement | null>(null);
    const [archiveJob, setArchiveJob] = useState<ArchiveJob | null>(null);
    const [renameModalOpen, setRenameModalOpen] = useState(false);
    const [renamingItem, setRenamingItem] = useState<MediaItem | null>(null);
    const [oldItemName, setOldItemName] = useState<string | null>(null);
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [deletingItem, setDeletingItem] = useState<MediaItem | null>(null);
    const [showMetadata, setShowMetadata] = useState(false);
    const [metadataItem, setMetadataItem] = useState<MediaItem | null>(null);
    const [openFileExplorer, setOpenFileExplorer] = useState<{ isOpen: boolean; folderPath: string | null }>({ isOpen: false, folderPath: null });
    const [openAddMediaModal, setOpenAddMediaModal] = useState<{ isOpen: boolean; mediaType: MediaType | null; folderPath: string | null }>({ isOpen: false, mediaType: null, folderPath: null });
    const [editSubtitlesModal, setEditSubtitlesModal] = useState<{open: boolean, item: MediaItem } | null>(null);
    const [JellyfinConfig, setJellyfinConfig] = useState<JellyfinConfig | null>(null);
    const [PlexConfig, setPlexConfig] = useState<PlexConfig | null>(null);
    const [isMediaServersOpen, setIsMediaServersOpen] = useState(false);
    const [mediaServersPosition, setMediaServersPosition] = useState<{top: number; left: number} | null>(null);

    const archivePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const mediaServerRef = useRef<HTMLDivElement | null>(null);
    const mediaServerSubmenuRef = useRef<HTMLDivElement | null>(null);
    const mediaServersCloseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

    const MOVIES_FOLDER = config?.MoviesFolder;
    const TVSHOWS_FOLDER = config?.TVShowsFolder;

    async function getAndSetMediaServerConfigs() {
        setJellyfinConfig(await getJellyfinConfig());
        setPlexConfig(await getPlexConfig());
    }

    useEffect(() => {
        setMenuPortalTarget(document.body);
        getAndSetMediaServerConfigs();
    }, []);

    useEffect(() => {
        function handleOutsideClick(e : PointerEvent) {
        if (
            e.target instanceof Node &&
            !mediaServerRef.current?.contains(e.target) &&
            !mediaServerSubmenuRef.current?.contains(e.target)
        ) {
            clearMediaServersCloseTimeout();
            setIsMediaServersOpen(false);
            setMediaServersPosition(null);
        }
        }
        document.addEventListener("pointerdown", handleOutsideClick);
        return () => {
            document.removeEventListener("pointerdown", handleOutsideClick);
            clearMediaServersCloseTimeout();
        };
    }, []);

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

    const filterMediaItems = (items: MediaItem[], query: string) => items.filter(item =>
        item.title?.toLowerCase().includes(query) || item.itemname?.toLowerCase().includes(query)
    );

    const fetchMovieItems = async (setFiltered: boolean = true) => {
        try {
            setMoviesLoading(true);
            const apiUrl = await API_URL;
            const response = await fetch(`${apiUrl}/getItemsWithData?folder=${encodeURIComponent(MOVIES_FOLDER)}`);
            if (!response.ok) {
                throw new Error((await response.json()).error || "Failed to fetch movies items");
            }
            const data = (await response.json()).items;
            setMoviesItems(data);
            if (setFiltered) {
                setFilteredMoviesItems(filterMediaItems(data, searchQuery));
            }
        } catch (error) {
            console.error("Error fetching movies items:", error);
            toast.error("Error fetching movies items");
        }
        finally {
            setMoviesLoading(false);
        }
    };
    const fetchTVShowsItems = async (setFiltered: boolean = true) => {
        try {
            setTvShowsLoading(true);
            const apiUrl = await API_URL;
            const response = await fetch(`${apiUrl}/getItemsWithData?folder=${encodeURIComponent(TVSHOWS_FOLDER)}`);
            if (!response.ok) {
                throw new Error((await response.json()).error || "Failed to fetch TV shows items");
            }
            const data = (await response.json()).items;
            setTVShowsItems(data);
            if (setFiltered) {
                setFilteredTVShowsItems(filterMediaItems(data, searchQuery));
            }
        } catch (error) {
            console.error("Error fetching TV shows items:", error);
            toast.error("Error fetching TV shows items");
        }
        finally {
            setTvShowsLoading(false);
        }
    };
    useEffect(() => {
        if (MOVIES_FOLDER && TVSHOWS_FOLDER) {
            setLoading(true);
            fetchMovieItems();
            fetchTVShowsItems();
            setTimeout(() => setLoading(false), 1000); // Simulate loading delay
        }
    }, [MOVIES_FOLDER, TVSHOWS_FOLDER]);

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

    const toggleMoreClick = (
        e: React.MouseEvent<HTMLButtonElement>,
        item: MediaItem,
        kind: "movie" | "series"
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

    const openMenuAtRightClick = (
        e: React.MouseEvent<HTMLDivElement>,
        item: MediaItem,
        kind: "movie" | "series"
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

        const handleCancelArchive = async () => {
          if (!archiveJob) return;
          setArchiveJob((current) => current ? { ...current, status: "cancelling" } : current);
          try {
            await fetch(`${await API_URL}/cancelFolderDownload/${archiveJob.job_id}`, { method: "POST" });
          } catch {
            toast.error("Could not cancel archive creation.");
          }
        };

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
                    const updatedMovies = updateRenamedItem(MoviesItems);
                    const updatedTVShows = updateRenamedItem(TVShowsItems);
                    setMoviesItems(updatedMovies);
                    setTVShowsItems(updatedTVShows);
                    setFilteredMoviesItems(filterMediaItems(updatedMovies, searchQuery));
                    setFilteredTVShowsItems(filterMediaItems(updatedTVShows, searchQuery));
                    toast.success("Folder renamed successfully!");
                    
                } catch (err: any) {
                    toast.error(`Could not rename folder: ${err.message || "Name conflict?"}`);
                }
            }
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

            const updatedMovies = MoviesItems.filter((item) => item.fullpath !== deleteItem.fullpath);
            const updatedTVShows = TVShowsItems.filter((item) => item.fullpath !== deleteItem.fullpath);
            setMoviesItems(updatedMovies);
            setTVShowsItems(updatedTVShows);
            setFilteredMoviesItems(filterMediaItems(updatedMovies, searchQuery));
            setFilteredTVShowsItems(filterMediaItems(updatedTVShows, searchQuery));
            toast.success(`${deleteItem.itemname} deleted successfully!`);
            
            // Execute parent structural array sync
            } catch (err: any) {
            toast.error(`Could not delete folder: ${err.message || "Is it empty?"}`);
            }
        };


    const renderActiveMenu = (item: MediaItem, kind: "movie" | "series") => {
        const itemKey = item.ttid || item.itemname;
        if (
            !activeMenu ||
            !menuPortalTarget ||
            activeMenu.kind !== kind ||
            (activeMenu.item.ttid || activeMenu.item.itemname) !== itemKey
        ) {
            return null;
        }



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
        
        return (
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
                <p className="text-sm font-medium truncate mb-1">
                    {activeMenu.item.title || activeMenu.item.itemname} <span className="text-xs text-zinc-400">({activeMenu.item.size})</span>
                </p>
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => {handleFolderDownload(e, activeMenu.item); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/download.png`} alt="" className="inline w-4 h-4 mr-2" />
                    Download
                </button>
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={() => {setRenamingItem(activeMenu.item); setOldItemName(activeMenu.item.itemname); setRenameModalOpen(true); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/edit.png`} alt="" className="inline w-4 h-4 mr-2" />
                    Rename
                </button>
                {(JellyfinConfig?.JELLYFIN_INSTALLED || PlexConfig?.PLEX_INSTALLED) && activeMenu.item.ttid && (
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
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => {setMetadataItem(activeMenu.item); setShowMetadata(true); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/metadata.svg`} alt="" className="inline w-4 h-4 mr-2" />
                    Folder Metadata
                </button>
                {activeMenu.item.mediaType === MediaType.movie && (
                    <button
                        type="button"
                        className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                        onClick={(e) => {e.preventDefault(); setEditSubtitlesModal({open: true, item: activeMenu.item}); setActiveMenu(null);}}
                    >
                        <img src={`${baseUrl}/subs.svg`} alt="" className="inline w-4 h-4 mr-2" />
                        Edit Subtitles
                    </button>
                )}
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => { setOpenFileExplorer({isOpen: true, folderPath: activeMenu.item.fullpath}); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/view.svg`} alt="" className="inline w-4 h-4 mr-2" />
                    View Files
                </button>
                {activeMenu.item.title && activeMenu.item.ttid && (
                <Link href={`/${activeMenu.kind}/${activeMenu.item.ttid}/${encodeURIComponent(activeMenu.item.title)}`} passHref
                className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                onClick={() => {setActiveMenu(null);}}
                >
                
                    <img src={`${baseUrl}/link.svg`} alt="" className="inline w-4 h-4 mr-2" />
                    Go to {activeMenu.kind} page
                </Link>
                )}
                <button
                    type="button"
                    className="block w-full text-red-400 flex items-center text-left text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={() => {setDeletingItem(activeMenu.item); setDeleteModalOpen(true); setActiveMenu(null);}}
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
                                    if (!activeMenu?.item.title || !activeMenu?.item.mediaType) {
                                        toast.error("Jellyfin item ID is unavailable");
                                        return;
                                    }
                                    const jellyfinUrl =JellyfinConfig.JELLYFIN_URL || `${protocol}://${host}:${port}`;
                                    const {name, year} = extractNameAndYearFromTitle(activeMenu.item.itemname);
                                    const itemId = await getJellyfinItemId(name, activeMenu.item.mediaType, activeMenu.item.episodeInfo?.seriesTitle,year);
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
                                    if (!activeMenu?.item.title || !activeMenu?.item.mediaType) {
                                        toast.error("Plex item ID is unavailable");
                                        return;
                                    }
                                    const plexUrl =PlexConfig.PLEX_URL || `${protocol}://${host}:${port}`;
                                    const {name, year} = extractNameAndYearFromTitle(activeMenu.item.itemname);
                                    const machineIdentifier = await getPlexMachineIdentifier();
                                    if (!machineIdentifier) {
                                        return;
                                    } 
                                    const itemId = await getPlexItemId(name, activeMenu.item.mediaType, activeMenu.item.episodeInfo?.seriesTitle,year);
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
        );
    };

    const handleClear = () => {
        setSearchQuery('');
        setFilteredMoviesItems(filterMediaItems(MoviesItems, ''));
        setFilteredTVShowsItems(filterMediaItems(TVShowsItems, ''));
        inputRef.current?.focus(); // Keeps focus in the input after clearing
    };

    const updateFolderSize = async (path: string | null) => {
        if (!path) return;
        try{
            const ret = await fetch(`${await API_URL}/getFolderSize?folder=${encodeURIComponent(path)}`)
            if (!ret.ok) {
                throw new Error((await ret.json()).error || "Failed to fetch folder size");
            }
            const size = (await ret.json()).size;
            const updateSize = (items: MediaItem[]) =>
                items.map(item => item.fullpath === path ? { ...item, size } : item);
            setMoviesItems(updateSize);
            setTVShowsItems(updateSize);
            setFilteredMoviesItems(updateSize);
            setFilteredTVShowsItems(updateSize);
            setActiveMenu(prev =>
                prev?.item.fullpath === path
                    ? { ...prev, item: { ...prev.item, size } }
                    : prev
            );
        
        } catch (error) {
            console.error("Error fetching folder size:", error);
            toast.error("Error fetching folder size");
        }
    };

    const updateFolderMetadata = async (path: string | null) => {
        if (!path) return;
        try{
            const ret = await fetch(`${await API_URL}/getItemWithData?path=${encodeURIComponent(path)}`)
            if (!ret.ok) {
                throw new Error((await ret.json()).error || "Failed to fetch folder metadata");
            }
            const metadata = await ret.json();
            const updateMetadata = (items: MediaItem[]) =>
                items.map(item => item.fullpath === path ? metadata : item);
            setMoviesItems(updateMetadata);
            setTVShowsItems(updateMetadata);
            setFilteredMoviesItems(updateMetadata);
            setFilteredTVShowsItems(updateMetadata);
            setActiveMenu(prev =>
                prev?.item.fullpath === path
                    ? { ...prev, item: metadata }
                    : prev
            );
        
        } catch (error) {
            console.error("Error fetching folder metadata:", error);
            toast.error("Error fetching folder metadata");
        }
    };

    return (
        <div>
            {!loading ? (
            <div>
                <div className="input-wrapper mb-4">
                <input type="text"
                    ref={inputRef}
                    placeholder="Search..."
                    className="w-full p-2 rounded-xl border border-zinc-700 bg-zinc-900 text-white"
                    value={searchQuery}
                    onChange={(e) => {
                        const query = e.target.value.toLowerCase();
                        setSearchQuery(query);
                        setFilteredMoviesItems(filterMediaItems(MoviesItems, query));
                        setFilteredTVShowsItems(filterMediaItems(TVShowsItems, query));
                    }}
                />
                {searchQuery && (
                    <button
                    type="button"
                    onClick={handleClear}
                    className="clear-btn"
                    aria-label="Clear input"
                    >
                    ×
                    </button>
                )}
                </div>
                <div id="movies-section" className="p-5 pb-2 rounded-lg bg-zinc-900">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xl font-bold text-zinc-400">Movies</h2>
                        <button className="flex p-1 rounded-lg border border-zinc-700 cursor-pointer items-center hover:opacity-80 transition-opacity bg-zinc-800 text-zinc-300" onClick={() => setOpenAddMediaModal({ isOpen: true, mediaType: MediaType.movie, folderPath: MOVIES_FOLDER })}>
                            <img src={`${baseUrl}/plus.svg`} alt="Upload" className="w-5 h-5" />
                            Add Movie
                        </button>
                    </div>
                    <div className="grid grid-cols-3 lg:grid-cols-4 gap-4 pb-2 min-h-50 relative">
                        {!moviesLoading && filteredMoviesItems?.map((item) => (
                            <div
                                key={item.ttid || item.itemname}
                                className="min-w-0 relative"
                                onContextMenu={(e) => openMenuAtRightClick(e, item, "movie")}
                            >
                                <FallbackImage
                                    className="sm:max-h-65 max-h-35 w-full object-cover rounded cursor-pointer sm:p-1 sm:hover:p-0 transition-[padding] duration-200"
                                    fallback={`${baseUrl}/no-poster.jpg`}
                                    src={item.poster || ""}
                                    alt={item.title || item.itemname}
                                    onClick={() => {
                                        setOpenFileExplorer({ isOpen: true, folderPath: item.fullpath });
                                    }}
                                />
                                <button
                                    type="button"
                                    aria-label="More options"
                                    data-media-menu-trigger
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => toggleMoreClick(e, item, "movie")}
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
                                    <p className="sm:text-lg text-xs truncate font-medium text-zinc-500" title={item.itemname}>
                                        {item.itemname}
                                    </p>
                                </div>
                                {renderActiveMenu(item, "movie")}
                            </div>
                        ))}
                        {filteredMoviesItems.length === 0 && !moviesLoading && (
                            <div className="col-span-full flex flex-col items-center justify-center w-full h-65">
                                <p className="text-center text-gray-500">No movies found</p>
                            </div>
                        )}
                        {moviesLoading && (
                            < ComponentLoader name="Movies" />
                        )}
                    </div>
                </div>

                <div id="tvshows-section" className="p-5 pb-2 rounded-lg bg-zinc-900 mt-6">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xl font-bold text-zinc-400">TV Shows</h2>
                        <button className="flex p-1 rounded-lg border border-zinc-700 cursor-pointer items-center hover:opacity-80 transition-opacity bg-zinc-800 text-zinc-300" onClick={() => setOpenAddMediaModal({ isOpen: true, mediaType: MediaType.series, folderPath: TVSHOWS_FOLDER })}>
                            <img src={`${baseUrl}/plus.svg`} alt="Upload" className="w-5 h-5" />
                            Add TV Show
                        </button>
                    </div>
                    <div className="grid grid-cols-3 lg:grid-cols-4 gap-4 pb-2 min-h-50 relative">
                        {!tvShowsLoading && filteredTVShowsItems?.map((item) => (
                            <div
                                key={item.ttid || item.itemname}
                                className="min-w-0 relative"
                                onContextMenu={(e) => openMenuAtRightClick(e, item, "series")}
                            >
                                <FallbackImage
                                    className="sm:max-h-65 max-h-35 w-full object-cover rounded cursor-pointer sm:p-1 sm:hover:p-0 transition-[padding] duration-200"
                                    fallback={`${baseUrl}/no-poster.jpg`}
                                    src={item.poster || ""}
                                    alt={item.title || item.itemname}
                                    onClick={() => {
                                        setOpenFileExplorer({ isOpen: true, folderPath: item.fullpath });
                                    }}
                                />
                                <button
                                    type="button"
                                    aria-label="More options"
                                    data-media-menu-trigger
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => toggleMoreClick(e, item, "series")}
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
                                    <p className="sm:text-lg text-xs truncate font-medium text-zinc-500" title={item.itemname}>
                                        {item.itemname}
                                    </p>
                                </div>
                                {renderActiveMenu(item, "series")}
                            </div>
                        ))}
                        {filteredTVShowsItems.length === 0 && !tvShowsLoading && (
                            <div className="col-span-full flex flex-col items-center justify-center w-full h-65">
                                <p className="text-center text-gray-500">No TV shows found</p>
                            </div>
                        )}
                        {tvShowsLoading && (
                            < ComponentLoader name="TV Shows" />
                        )}
                    </div>
                </div>
            </div>
            ):(
                <Loader />
            )}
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
                        handleRenameFolder(e,renamingItem!);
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
                        handleDeleteFolder(e, deletingItem!);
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
            {openFileExplorer.isOpen && openFileExplorer.folderPath && (
                <FileExplorerWindow folderPath={openFileExplorer.folderPath} options={options} config={config} onClose={() => setOpenFileExplorer({ isOpen: false, folderPath: null })} updateParentSize={async () => {await updateFolderSize(openFileExplorer.folderPath)}} updateParentMetadata={async () => {await updateFolderMetadata(openFileExplorer.folderPath)}} />
            )}
            {editSubtitlesModal && editSubtitlesModal.open && (
                <SubsModal
                    item={editSubtitlesModal.item}
                    onClose={() => setEditSubtitlesModal(null)}
                    onChanged={async () => {
                    await updateFolderSize(editSubtitlesModal.item.fullpath);
                    }}
                    options={options}
                    config={config}
                />
            )}
            {openAddMediaModal.isOpen && (
                <AddMediaModal
                    mediaType={openAddMediaModal.mediaType}
                    folder={openAddMediaModal.folderPath}
                    refreshParent={async () => {
                        if (openAddMediaModal.mediaType === MediaType.movie) {
                            await fetchMovieItems();
                        } else if (openAddMediaModal.mediaType === MediaType.series) {
                            await fetchTVShowsItems();
                            
                        }
                    }}
                    onClose={() => setOpenAddMediaModal({ isOpen: false, mediaType: null, folderPath: null })}
                />
            )}
        </div>
    );
}

