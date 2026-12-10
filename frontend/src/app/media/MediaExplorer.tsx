"use client"

import React, { useEffect, useLayoutEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { toast } from "react-hot-toast";
import FallbackImage  from "../components/fallbackimg";
import Loader from "../loader";
import { FileType, MediaItem } from "../../../Props";
import ComponentLoader from "../componentLoader";
import { API_URL } from "../Actions/ApiUrl";
import MetadataWindow from "../components/MetadataWindow";
import FileExplorerWindow from "./FileExplorerWindow";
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
    const scrollMoviesRef = useRef<HTMLDivElement>(null);
    const scrollTVShowsRef = useRef<HTMLDivElement>(null);
    const isDown = useRef(false);
    const hasDragged = useRef(false);
    const startX = useRef(0);
    const scrollLeft = useRef(0);
    const lastX = useRef(0);
    const lastTime = useRef(0);
    const velocity = useRef(0);
    const rafId = useRef<number | null>(null);
    const [isGrabbing, setIsGrabbing] = useState(false);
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

    const archivePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);

    const MOVIES_FOLDER = config?.MoviesFolder;
    const TVSHOWS_FOLDER = config?.TVShowsFolder;

    useEffect(() => {
        setMenuPortalTarget(document.body);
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
                setFilteredMoviesItems(data);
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
                setFilteredTVShowsItems(data);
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
        if (loading) return;

        const handleWheel = (event: WheelEvent) => {
            const element = event.currentTarget;
            if (
                !(element instanceof HTMLElement) ||
                element.scrollWidth <= element.clientWidth
            ) {
                return;
            }

            event.preventDefault();
            const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
                ? event.deltaX
                : event.deltaY;
            element.scrollLeft += delta;
        };
        const movies = scrollMoviesRef.current;
        const tvShows = scrollTVShowsRef.current;

        movies?.addEventListener("wheel", handleWheel, { passive: false });
        tvShows?.addEventListener("wheel", handleWheel, { passive: false });

        return () => {
            movies?.removeEventListener("wheel", handleWheel);
            tvShows?.removeEventListener("wheel", handleWheel);
        };
    }, [loading]);

    const stopMomentum = () => {
        if (rafId.current !== null) {
            cancelAnimationFrame(rafId.current);
            rafId.current = null;
        }
    };

    useEffect(() => {
        return () => stopMomentum();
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
        const closeMenuOnScroll = () => setActiveMenu(null);

        document.addEventListener("pointerdown", closeMenuOnOutsidePointer);
        document.addEventListener("scroll", closeMenuOnScroll, true);
        return () => {
            document.removeEventListener("pointerdown", closeMenuOnOutsidePointer);
            document.removeEventListener("scroll", closeMenuOnScroll, true);
        };
    }, []);

    const handleMouseDownMovies = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !scrollMoviesRef.current) return;
    stopMomentum();
    isDown.current = true;
    hasDragged.current = false;
    setIsGrabbing(true);
    startX.current = e.clientX;
    lastX.current = e.clientX;
    lastTime.current = performance.now();
    velocity.current = 0;
    scrollLeft.current = scrollMoviesRef.current.scrollLeft;
    };

    const handleMouseMoveMovies = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!isDown.current || !scrollMoviesRef.current) return;
        e.preventDefault();

        const walk = e.clientX - startX.current;
        if (Math.abs(walk) > 5) {
            hasDragged.current = true;
        }
        scrollMoviesRef.current.scrollLeft = scrollLeft.current - walk;

        const now = performance.now();
        const dt = now - lastTime.current;
        const dx = e.clientX - lastX.current;

        if (dt > 60) {
            velocity.current = 0;
        }
        if (dt > 0) {
            const instantVelocity = (-dx / Math.max(dt, 8)) * 16;
            velocity.current = velocity.current * 0.4 + instantVelocity * 0.6;
        }

        lastX.current = e.clientX;
        lastTime.current = now;
    };

    const stopDraggingMovies = () => {
        if (!isDown.current) return;
        isDown.current = false;
        setIsGrabbing(false);

        // Skip coasting if the pointer was held still before release
        if (performance.now() - lastTime.current > 60) return;

        let currentVel = velocity.current;
        if (Math.abs(currentVel) < 0.8) return;

        let prevFrameTime = performance.now();

        const step = (now: number) => {
            const el = scrollMoviesRef.current;
            if (!el) return;

            const frameDt = Math.min(now - prevFrameTime, 50);
            prevFrameTime = now;

            el.scrollLeft += currentVel * (frameDt / 16);
            currentVel *= Math.pow(0.90, frameDt / 16);

            if (Math.abs(currentVel) >= 0.3) {
                rafId.current = requestAnimationFrame(step);
            } else {
                rafId.current = null;
            }
        };

        rafId.current = requestAnimationFrame(step);
    };

    const handleMouseDownSeries = (e: React.MouseEvent<HTMLDivElement>) => {
        if (e.button !== 0 || !scrollTVShowsRef.current) return;
        stopMomentum();
        isDown.current = true;
        hasDragged.current = false;
        setIsGrabbing(true);
        startX.current = e.clientX;
        lastX.current = e.clientX;
        lastTime.current = performance.now();
        velocity.current = 0;
        scrollLeft.current = scrollTVShowsRef.current.scrollLeft;
    };

    const handleMouseMoveSeries = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!isDown.current || !scrollTVShowsRef.current) return;
        e.preventDefault();

        const walk = e.clientX - startX.current;
        if (Math.abs(walk) > 5) {
            hasDragged.current = true;
        }
        scrollTVShowsRef.current.scrollLeft = scrollLeft.current - walk;

        const now = performance.now();
        const dt = now - lastTime.current;
        const dx = e.clientX - lastX.current;

        if (dt > 60) {
            velocity.current = 0;
        }
        if (dt > 0) {
            const instantVelocity = (-dx / Math.max(dt, 8)) * 16;
            velocity.current = velocity.current * 0.4 + instantVelocity * 0.6;
        }

        lastX.current = e.clientX;
        lastTime.current = now;
    };

    const stopDraggingSeries = () => {
        if (!isDown.current) return;
        isDown.current = false;
        setIsGrabbing(false);

        // Skip coasting if the pointer was held still before release
        if (performance.now() - lastTime.current > 60) return;

        let currentVel = velocity.current;
        if (Math.abs(currentVel) < 0.8) return;

        let prevFrameTime = performance.now();

        const step = (now: number) => {
            const el = scrollTVShowsRef.current;
            if (!el) return;

            const frameDt = Math.min(now - prevFrameTime, 50);
            prevFrameTime = now;

            el.scrollLeft += currentVel * (frameDt / 16);
            currentVel *= Math.pow(0.90, frameDt / 16);

            if (Math.abs(currentVel) >= 0.3) {
                rafId.current = requestAnimationFrame(step);
            } else {
                rafId.current = null;
            }
        };

        rafId.current = requestAnimationFrame(step);
    };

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

  

        return createPortal(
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
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => {setMetadataItem(activeMenu.item); setShowMetadata(true); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/metadata.svg`} alt="" className="inline w-4 h-4 mr-2" />
                    Folder Metadata
                </button>
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => { setOpenFileExplorer({isOpen: true, folderPath: activeMenu.item.fullpath}); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/view.svg`} alt="" className="inline w-4 h-4 mr-2" />
                    View Files
                </button>
                <Link href={`/${activeMenu.kind}/${activeMenu.item.ttid}/${encodeURIComponent(activeMenu.item.title)}`} passHref
                className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                onClick={() => {setActiveMenu(null);}}
                >
                
                    <img src={`${baseUrl}/link.svg`} alt="" className="inline w-4 h-4 mr-2" />
                    Go to {activeMenu.kind} page
                </Link>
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
                <div id="movies-section" className="p-5 pb-2 bg-zinc-900 rounded-lg">
                    <h2 className="text-xl font-bold text-zinc-400 text-center mb-3">Movies</h2>
                    <div
                        ref={scrollMoviesRef}
                        onMouseDown={handleMouseDownMovies}
                        onMouseUp={stopDraggingMovies}
                        onMouseLeave={stopDraggingMovies}
                        onMouseMove={handleMouseMoveMovies}
                        onDragStart={(e) => e.preventDefault()}
                        onClickCapture={(e) => {
                                if (hasDragged.current) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    hasDragged.current = false; // Prevents blocking subsequent keyboard Enter clicks
                                }
                        }}
                        className={`flex gap-4 overflow-x-auto pb-2 select-none search-scrollbar min-h-50 relative ${
                            isGrabbing ? "cursor-grabbing" : "cursor-grab"
                        }`} 
                    >
                        {!moviesLoading && filteredMoviesItems?.map((item) => (
                            <div
                                key={item.ttid || item.itemname}
                                className="shrink-0 w-45 relative"
                                onContextMenu={(e) => openMenuAtRightClick(e, item, "movie")}
                            >
                                <FallbackImage
                                    className="max-h-65 w-full object-cover rounded"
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
                                    <h3 className="truncate font-medium text-zinc-500" title={item.itemname}>
                                        {item.itemname}
                                    </h3>
                                </div>
                                {renderActiveMenu(item, "movie")}
                            </div>
                        ))}
                        {filteredMoviesItems.length === 0 && !moviesLoading && (
                            <div className="flex flex-col items-center justify-center w-full h-65">
                                <p className="text-center text-gray-500">No movies found</p>
                            </div>
                        )}
                        {moviesLoading && (
                            < ComponentLoader name="Movies" />
                        )}
                    </div>
                </div>

                <div id="tvshows-section" className="p-5 pb-2 bg-zinc-900 rounded-lg mt-6">
                    <h2 className="text-xl font-bold text-zinc-400 text-center mb-3">TV Shows</h2>
                    <div 
                    ref={scrollTVShowsRef}
                        onMouseDown={handleMouseDownSeries}
                        onMouseUp={stopDraggingSeries}
                        onMouseLeave={stopDraggingSeries}
                        onMouseMove={handleMouseMoveSeries}
                        onDragStart={(e) => e.preventDefault()}
                        onClickCapture={(e) => {
                                if (hasDragged.current) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    hasDragged.current = false; // Prevents blocking subsequent keyboard Enter clicks
                                }
                        }}
                        className={`flex gap-4 overflow-x-auto pb-2 select-none search-scrollbar min-h-50 relative ${
                            isGrabbing ? "cursor-grabbing" : "cursor-grab"
                        }`} 
                    >
                        {!tvShowsLoading && filteredTVShowsItems?.map((item) => (
                            <div
                                key={item.ttid || item.itemname}
                                className="shrink-0 w-45 relative"
                                onContextMenu={(e) => openMenuAtRightClick(e, item, "series")}
                            >
                                <FallbackImage
                                    className="max-h-65 w-full object-cover rounded"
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
                                    <h3 className="truncate font-medium text-zinc-500" title={item.itemname}>
                                        {item.itemname}
                                    </h3>
                                </div>
                                {renderActiveMenu(item, "series")}
                            </div>
                        ))}
                        {filteredTVShowsItems.length === 0 && !tvShowsLoading && (
                            <div className="flex flex-col items-center justify-center w-full h-65">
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
                <FileExplorerWindow folderPath={openFileExplorer.folderPath} options={options} config={config} onClose={() => setOpenFileExplorer({ isOpen: false, folderPath: null })} updateParentSize={async () => {await updateFolderSize(openFileExplorer.folderPath)}} />
            )}
        </div>
    );
}

