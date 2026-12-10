"use client";

import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { API_URL } from "../Actions/ApiUrl";
import { toast } from "react-hot-toast";
import { FileType, parseSizeToBytes, isSubtitleExtension,isVideoExtension, records, applyBreak, MediaItem } from "../../../Props";
import MetadataWindow from "../components/MetadataWindow";
import FallbackImage from "../components/fallbackimg";
import EditSubtitlesModal from "../components/EditSubtitlesModal";
import SubsModal from "../components/SubsModal";
import ComponentLoader from "../../app/componentLoader";
import Loader from "../../app/loader";
import Breadcrumb from "../components/Breadcrumb";
import ArtPlayer from "../components/ArtPlayer";

const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";

interface FileExplorerWindowProps {
    folderPath: string;
    config: records;
    options: records;
    onClose: () => void;
    updateParentSize(): Promise<void>;
}

type ArchiveJob = {
  job_id: string;
  folder_name: string;
  status: "queued" | "scanning" | "zipping" | "cancelling" | "cancelled" | "ready" | "failed";
  progress: number;
  error?: string | null;
};

export default function FileExplorerWindow({ folderPath, options,config, onClose, updateParentSize }: FileExplorerWindowProps) {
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

    useEffect(() => {
        const topbar = document.getElementById("top-bar");
        const topbarVisibility = topbar ? topbar.style.visibility : null;
        const documentoverflow = document.body.style.overflow;
        if (topbar) topbar.style.visibility = "hidden";
        if (document.body) document.body.style.overflow = "hidden";
        fetchFiles();
        setMenuPortalTarget(document.body);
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
    

    const fetchFiles = async () => {
        try {
            setLoading(true);
            const res = await fetch(`${await API_URL}/getItemsWithData?folder=${encodeURIComponent(folderPath)}`);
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
                <div className={`flex items-center text-sm px-1 font-medium truncate mb-1 ${kind === "item" ? "justify-end" : "justify-between"}`}>
                    <span className="flex-shrink-0 max-w-25 truncate">
                        {kind != "item" && (activeMenu.item.title || activeMenu.item.itemname)} 
                    </span>
                    <span className="text-xs text-zinc-400">&nbsp;({activeMenu.item.size})</span>
                </div>
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => {handleDownload(e, activeMenu.item); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/download.png`} alt="" className="inline w-4 h-4 mr-2" />
                    Download
                </button>
                {item.type == FileType.file && isVideoExtension(item.itemname) && (
                <button
                  onClick={(e) => {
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
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={() => {setRenamingItem(activeMenu.item); setOldItemName(activeMenu.item.itemname); setRenameModalOpen(true); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/edit.png`} alt="" className="inline w-4 h-4 mr-2" />
                    Rename
                </button>
                {item.type === FileType.folder && (
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={(e) => {setMetadataItem(activeMenu.item); setShowMetadata(true); setActiveMenu(null);}}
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
                            onClick={(e) => {setEditSubtitleModal({open: true, item: activeMenu.item}); setActiveMenu(null);}}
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
                        onClick={(e) => {setEditSubtitlesModal({open: true, item: activeMenu.item}); setActiveMenu(null);}}
                    >
                        <img src={`${baseUrl}/subs.svg`} alt="" className="inline w-4 h-4 mr-2" />
                        Edit Subtitles
                    </button>
                )}
                <button
                    type="button"
                    className="block w-full text-left flex items-center text-sm px-2 py-1 rounded hover:bg-zinc-700 cursor-pointer"
                    onClick={() => {setDeletingItem(activeMenu.item); setDeleteModalOpen(true); setActiveMenu(null);}}
                >
                    <img src={`${baseUrl}/delete.png`} alt="" className="inline w-4 h-4 mr-2" />
                    Delete
                </button>
            </div>,
            menuPortalTarget
        );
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

    return (
        <div onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
        }} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-4xl rounded-xl p-5 flex flex-col shadow-2xl">
                <div className="flex items-center justify-between">
                    <Breadcrumb folderPath={path} onChangeFolder={async (path) => await changeFolder(path)} config={config} />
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
                    <div className="overflow-y-auto max-h-96 search-scrollbar">
                        <div className="mt-4">
                            <div className="relative p-2">
                                {innerLoading ? (
                                    <div className="h-30">
                                        <ComponentLoader name="Files" />
                                    </div>
                                ) : (   
                                    <div className="flex flex-wrap gap-4 justify-center">
                                        {items.length === 0 ? (
                                            <div className="text-center text-zinc-500">
                                                <p>No items found</p>
                                            </div>
                                        ) : (
                                            items.map((item) => (
                                                item.type === FileType.folder ? (
                                                <div
                                                    key={item.ttid || item.itemname}
                                                    className="shrink-0 relative min-w-25 max-w-35 items-center justify-center"
                                                    onContextMenu={(e) => openMenuAtRightClick(e, item, item.itemname.toLowerCase().includes("season") ? "season" : "episode")}
                                                >
                                                <FallbackImage
                                                    className={`max-h-47 object-cover rounded ${ item.type === FileType.folder && "cursor-pointer" }`}
                                                    src={item.poster || ""}
                                                    alt={item.title || item.itemname}
                                                    onClick={() => {
                                                        if (item.type === FileType.folder) {
                                                            changeFolder(item.fullpath);
                                                        }
                                                    }}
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
                                                <div
                                                    key={item.ttid || item.itemname}
                                                    className="flex flex-col bg-zinc-800 rounded-lg p-2 gap-1 w-55"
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
                                                        <span className="text-xs text-zinc-400">{item.size}</span>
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
                                                    <div className="text-xs text-zinc-400"> 
                                                        <h3 className="truncate font-medium text-zinc-500" title={item.itemname}>
                                                            {item.itemname}
                                                        </h3>
                                                    </div>
                                                    {renderActiveMenu(item, "item")}
                                                </div>
                                            )
                                        )
                                    ))}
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
        </div>
    );
}
