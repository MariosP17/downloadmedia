"use client";
import { useState, useEffect, useRef } from "react";
import { toast } from "react-hot-toast";
import Loader from "../../../loader";
import FolderTree from "../../../components/FoldersTree";
import { getApiUrl } from "../../../Actions/RestApiConfig";
const basepath = process.env.NEXT_PUBLIC_BASE_PATH || "";

type Props = {
  hash: string;
  filename?: string;
  title?: string;
  id: string;
  ttid: string;
  itemTitle: string;
  data: { progress: number; status: string };
  opts: { [key: string]: any }[];
  config: any;
  omdbData?: any;
};

type ServerDownloadState = "idle" | "loading" | "downloading" | "completed" | "failed" | "cancelling";


// Main Downloader Component Module
export default function StreamActions({ hash, filename, title, id, ttid,itemTitle,data,opts,config,omdbData }: Props) {
  const [copiedServer, setCopiedServer] = useState(false);
  const [copiedDevice, setCopiedDevice] = useState(false);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  // Server download components/states
  const [serverState, _setServerState] = useState<ServerDownloadState>("idle");
  const [serverProgress, setServerProgress] = useState<number>(0);
  
  // Custom Selection Window / Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isModalCreateFolderOpen, setIsModalCreateFolderOpen] = useState(false);
  const [rootFolders, setRootFolders] = useState<{ name: string; size: string; numberOfItems: number; numberOfFolders: number, path: string }[]>([]);
  const [targetPath, setTargetPath] = useState(""); 
  const [seriesTitle, setSeriesTitle] = useState<string | null>(null);
  const [targetName, setTargetName] = useState(filename || title || "");
  const [newFolderName, setNewFolderName] = useState("");
  const [exists, setExists] = useState(false);
  const [configuration, setConfiguration] = useState<any>(config);
  const [options, setOptions] = useState<{ [key: string]: any }[]>(opts);
  
  const pattern = new RegExp(`^(${configuration.MoviesFolder}|${configuration.TVShowsFolder})/`);
  const folderRoot = targetPath.match(pattern)?.[0] ?? "";
  const editableFolderPath = targetPath.slice(folderRoot.length);
  

  const serverStateRef = useRef<ServerDownloadState>("idle");
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const getCinemetaData = async () => {
    const cinemetaUrl = `https://v3-cinemeta.strem.io/meta/${decodeURIComponent(ttid).split(":").length > 1 ? "series" : "movie"}/${decodeURIComponent(ttid).split(":")[0]}.json`;
    try{
      const res = await fetch(cinemetaUrl);
      const data = await res.json();
      return data;
    }
    catch(e){
      return null;
    }
  }

  const setServerState = (newState: ServerDownloadState) => {
    serverStateRef.current = newState;
    _setServerState(newState);
  };
  const activeRefreshRef = useRef<{ [path: string]: () => Promise<void> }>({});
  const getlink = (target: "server" | "device") => {
    const domain = target != "device" ? window.location.hostname + ":11470/" : "127.0.0.1:11470/";
    return "http://" + domain + hash + "/" + id + "?external=1&download=1";
  };

  const copy = async (target: "server" | "device") => {
    const text = getlink(target);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      if (target === "server") setCopiedServer(true);
      else setCopiedDevice(true);
      setTimeout(() => {
        setCopiedServer(false);
        setCopiedDevice(false);
      }, 1500);
      toast.success("Link copied to clipboard!");
    } catch (e) {
      toast.error("Failed to copy link.");
    }
  };

  const loadRootFolders = async () => {
    try {
      const res1 = await fetch(`${await getApiUrl(window.location.hostname)}/getFolderInfo?folder=${config["MoviesFolder"]}`);
      if (!res1.ok) throw new Error((await res1.json()).error || `Failed to get items from server`);
      const data1 = await res1.json();

      const res2 = await fetch(`${await getApiUrl(window.location.hostname)}/getFolderInfo?folder=${config["TVShowsFolder"]}`);
      if (!res2.ok) throw new Error((await res2.json()).error || `Failed to get items from server`);
      const data2 = await res2.json();
      const data = [data1,data2]
      setRootFolders(data || []);
      scrollToSelectedPath();
    } catch (err : any) {
      toast.error(`Failed to map target media folder pathways. ${err.message || ""}`);
    }
  };

  const checkServerProgress = async () => {
    const currentLiveState = serverStateRef.current;
    try {
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/progress/${hash}/${id}`);
      if (res.status === 404 && serverStateRef.current === "cancelling") {
        setServerState("idle");
        setServerProgress(0);
        if (intervalRef.current) clearInterval(intervalRef.current);
        return;
      }
      if (!res.ok) throw new Error("Progress unavailable");
      const data = await res.json();

      if (data.status === "Cancelling") {
        return;
      } else if (data.status === "Downloading" && serverStateRef.current !== "cancelling") {
        setServerState("downloading");
        if (data.progress >= 0 && data.progress <= 100) {
        setServerProgress(data.progress);
        }
        else if (data.progress == -2.0) {
          setServerState("failed");
          setServerProgress(0);
          if (intervalRef.current) clearInterval(intervalRef.current);
          toast.error("Download failed on server. Try another torrent");
        }
      } else if (data.status === "Completed") {
        setServerState("completed");
        setServerProgress(100);
        setTimeout(() => {
          setServerState("idle");
          setServerProgress(0);
        }, 3000);
        if (intervalRef.current) clearInterval(intervalRef.current);
      }
    } catch (error) {
      const stateOnFailure = serverStateRef.current;
      if (stateOnFailure !== "cancelling" && stateOnFailure !== "completed" && stateOnFailure !== "idle") {
        setServerState("failed");
      }
      if (stateOnFailure !== "cancelling" && intervalRef.current) clearInterval(intervalRef.current);
    }
  };
  const openSelectionModal = async () => {
    try {
    setLoading(true);
    const initialPath = await getInitialPath();
    setTargetPath(initialPath); // Starts with base root directory path selected
    const existsRes = await fetch(`${await getApiUrl(window.location.hostname)}/destinationExists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ destination: initialPath })
    })
    if (!existsRes.ok) {
        const existsError = (await existsRes.json()).error || "";
        toast.error(`Failed to check destination existence. ${existsError}`);
        setIsModalOpen(true);
        await loadRootFolders();
        return;
    }
    const existsData = await existsRes.json();
    const newexists = existsData.exists;
    setExists(existsData.exists);
    if (!newexists) {
      setIsModalCreateFolderOpen(true);
    }
    else{
      setIsModalOpen(true);
      await loadRootFolders();
    }
  } 
  // catch (err: any) {
  //   toast.error(`Failed to open selection modal. ${err.message || ""}`);
  // }
  finally {
    setLoading(false);
  }
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return;
    
    // The relative path for the new folder
    const pathValue = targetPath ? `${targetPath}/${newFolderName.trim()}` : newFolderName.trim();

    try {
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/createFolder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: pathValue })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Directory assembly aborted");

      toast.success("Folder created!");
      setNewFolderName("");

      // --- THE FIX ---
      // If we are inside a subfolder, trigger that subfolder's specific refresh function.
      // If we are at the root level (""), trigger the root folder loader.
      if (targetPath && activeRefreshRef.current[targetPath]) {
        await activeRefreshRef.current[targetPath]();
      } else {
        await loadRootFolders();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed creating folder.");
    }
  };

  const createFolderAndContinue = async () => {
    if (!editableFolderPath.trim()) return;

    try {
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/createFolder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: targetPath })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Directory assembly aborted");
      setExists(true);
      setIsModalCreateFolderOpen(false);
      setIsModalOpen(true);
      await loadRootFolders();
    } catch (err: any) {
      toast.error(err.message || "Failed creating folder.");
    }
  }

  const scrollToSelectedPath = () => {
    setTimeout(() => {
      const selectedElement = document.querySelector(".selected-path");
      if (selectedElement) {
        selectedElement.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 600); // Delay to ensure the modal content is rendered
  };

  const triggerCancellationTask = async () => {
    setServerState("cancelling");
    try {
      const cancelResponse = await fetch(`${await getApiUrl(window.location.hostname)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: hash, idx: String(id) }),
      });
      if (!cancelResponse.ok) throw new Error();
      toast.success("Cancel request sent!");
    } catch {
      toast.error("Failed to cancel process.");
      setServerState("downloading");
    }
  };

  const executeServerDownloadPipeline = async () => {
    // Both tracking fields are required
    if (!targetPath || !targetName.trim()) return;

    setIsModalOpen(false);
    setServerState("loading");
    setServerProgress(0);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    // Compute explicit absolute mounting location
    const destinationFolder = targetPath;

    try {
      let episodeTtid: string | null = null;
      if (decodeURIComponent(ttid).split(":").length > 2) {
        if (omdbData && omdbData.imdbID) {
          episodeTtid = omdbData.imdbID;
        } else {
          try{
            const omdbRet = await fetch(`${await getApiUrl(window.location.hostname)}/getOmdbData?t=${decodeURIComponent(ttid).split(":")[0]}&season=${decodeURIComponent(ttid).split(":")[1]}&episode=${decodeURIComponent(ttid).split(":")[2]}`, {
              method: "GET",
              headers: { "Content-Type": "application/json" }
            });
            const omdbData = await omdbRet.json();
            if (omdbData && omdbData.imdbID) {
              episodeTtid = omdbData.imdbID;
            }
          } catch (error) {
            console.error("Failed to fetch OMDB data:", error);
          }
        }
      }
      const response = await fetch(`${await getApiUrl(window.location.hostname)}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ttid: ttid,
          identifier: hash,
          idx: String(id),
          path: destinationFolder,
          name: targetName.trim() ,// Strip manual trailing extension string if appended
          title: decodeURIComponent(itemTitle),
          seriesTitle: seriesTitle || null,
          episodeSeason: decodeURIComponent(ttid).split(":").length > 2 ? parseInt(decodeURIComponent(ttid).split(":")[1]) : null,
          episodeNumber: decodeURIComponent(ttid).split(":").length > 2 ? parseInt(decodeURIComponent(ttid).split(":")[2]) : null,
          episodeTtid: episodeTtid
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      if (!response.ok) throw new Error();

      toast.success("Download started on your remote server!");
      intervalRef.current = setInterval(checkServerProgress, 1000);
    } catch (error: any) {
      clearTimeout(timeoutId);
      toast.error(error.name === "AbortError" ? "Server connections timed out." : "Failed to initiate server pipeline.");
      if (serverStateRef.current !== "cancelling") setServerState("failed");
    }
  };

  useEffect(() => {
    const checkInitialServerState = async () => {
      try {

        // If the server tells us it's downloading or already has progress cached
        if (data.status === "Downloading") {
          setServerState("downloading");
          setServerProgress(data.progress || 0);

          // Fire up the polling interval immediately so the UI stays synced
          if (!intervalRef.current) {
            intervalRef.current = setInterval(checkServerProgress, 1000);
          }
        } else if (data.status === "Completed") {
          setServerState("completed");
          setServerProgress(100);
          setTimeout(() => {
          setServerState("idle");
          setServerProgress(0);
        }, 3000);
        }
      } catch (error) {
        console.error("Failed to sync initial server state on load:", error);
      }
    };

    checkInitialServerState();

    // Cleanup: Clear interval when the component unmounts to prevent memory leaks
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [hash, id]);
  useEffect(() => {
    if (isModalOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    
    // Safety fallback cleanup block
    return () => {
      document.body.style.overflow = "";
    };
  }, [isModalOpen]);
  
  const getInitialPath = async () => {
    let path = "";
    const data = await getCinemetaData();
    if (data && data.meta && data.meta.name && data.meta.year && data.meta.type) {
      path = `${data.meta.type === "series" ? configuration["TVShowsFolder"] : configuration["MoviesFolder"]}/${data.meta.name} (${data.meta.year.toString().split("–")[0]})`;
      if (data.meta.type === "series" && decodeURIComponent(ttid).split(":").length > 1) {
        setSeriesTitle(data.meta.name);
        path += (decodeURIComponent(ttid).split(":")[1] != "0" ? `/Season ${decodeURIComponent(ttid).split(":")[1].padStart(2, "0")}` : "/Specials")+`/S${decodeURIComponent(ttid).split(":")[1].padStart(2, "0")}E${decodeURIComponent(ttid).split(":")[2].padStart(2, "0")} ${((data.meta.videos.filter((video: any) => (video.season !== null && video.season !== undefined) && video.season == decodeURIComponent(ttid).split(":")[1] && (video.episode !== null && video.episode !== undefined) && video.episode == decodeURIComponent(ttid).split(":")[2])[0]?.name) || "Episode")}`;
      }
    }
    return path;
  };

  const checkLocalhostAvailability = async (url : string) => {
    setLoading(true);
    try {
      const response = await fetch(url, { method: "HEAD" });
      return response.ok;
    } catch {
      return false;
    }
    finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 w-full">
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 w-full">
        {/* Server Block Controls */}
        <div className="flex-1 flex flex-col items-stretch">
          <div className="text-xs text-zinc-400 mb-2 text-center sm:text-left">Server</div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={() => copy("server")}
              className="flex-1 px-3 py-2 rounded bg-zinc-700 hover:bg-zinc-600 cursor-pointer text-sm text-center text-zinc-200"
            >
              {copiedServer ? "Copied" : "Copy Link"}
            </button>
            <button
              onClick={serverState === "downloading" ? triggerCancellationTask : openSelectionModal}
              disabled={serverState === "loading" || serverState === "completed" || serverState === "cancelling"}
              className={`flex-1 px-3 py-2 rounded text-sm text-white text-center transition-colors font-medium ${
                serverState === "completed"
                  ? "bg-blue-600 cursor-not-allowed"
                  : serverState === "loading" || serverState === "cancelling"
                  ? "bg-zinc-800 cursor-wait text-zinc-500"
                  : serverState === "downloading"
                  ? "bg-red-600 hover:bg-red-700 cursor-pointer"
                  : "bg-green-600 hover:bg-green-700 cursor-pointer"
              }`}
            >
              {serverState === "idle" && "Download"}
              {serverState === "loading" && "Starting..."}
              {serverState === "completed" && "Finished"}
              {serverState === "failed" && "Retry Download"}
              {serverState === "downloading" && "Cancel"}
              {serverState === "cancelling" && "Canceling..."}
            </button>
          </div>
        </div>

        <div className="border-t border-zinc-800 sm:border-l sm:border-t-0 sm:h-12 my-2 sm:my-0" />

        {/* Local Device Elements */}
        <div className="flex-1 flex flex-col items-stretch">
          <div className="text-xs text-zinc-400 mb-2 text-center sm:text-left">Your Device</div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={() => copy("device")}
              className="flex-1 px-3 py-2 rounded bg-zinc-700 hover:bg-zinc-600 cursor-pointer text-sm text-center text-zinc-200"
            >
              {copiedDevice ? "Copied" : "Copy Link"}
            </button>
            <button
              onClick={async () => {
                const url = getlink("device");
                setDeviceLoading(true);
                try {
                  if(!await checkLocalhostAvailability(url)) {
                    toast.error("Please ensure your device is running Stremio in the background.");
                    return;
                  }
                  await fetch(url, { method: "HEAD" });
                  window.location.href = url;
                } catch {
                  window.location.href = url;
                } finally {
                  setDeviceLoading(false);
                }
              }}
              className="flex-1 px-3 py-2 rounded bg-blue-600 hover:bg-blue-700 cursor-pointer text-sm text-white text-center"
              disabled={deviceLoading}
            >
              {deviceLoading ? "Starting..." : "Download"}
            </button>
          </div>
        </div>
      </div>
      {/* <div className="border-t border-zinc-800 sm:border-l sm:border-t-0 sm:h-12 my-2 sm:my-0" /> */}

      {/* Progress Bar Display Render Segment */}
      {(serverState === "downloading" || serverState === "cancelling") && (
        <div className="w-full transition-all">
          <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden">
            <div
              className="bg-green-500 h-full transition-all duration-300 ease-out"
              style={{ width: `${serverProgress}%` }}
            />
          </div>
          <div className="text-xs text-zinc-400 mt-1.5 font-medium">
            {serverState === "cancelling" ? "Halting download pipelines..." : `Downloading... ${serverProgress}%`}
          </div>
        </div>
      )}

      {/* MODAL CONFIGURATION DIALOG LAYER */}
      {isModalOpen && (
        <div onClick={() => setIsModalOpen(false)} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-xl rounded-xl p-5 flex flex-col shadow-2xl max-h-[85vh] search-scrollbar">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-white">Select Server Target Destination</h3>
              <button 
                onClick={() => setIsModalOpen(false)} 
                className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            {/* Tree View Scrolling Container */}
            <div className="flex-1 overflow-y-auto bg-zinc-950 p-3 rounded-lg border border-zinc-800 space-y-1 max-h-[40vh]">
              <div 
                onClick={() => setTargetPath("")}
                className={`flex items-center gap-2 py-1.5 px-2 rounded cursor-pointer transition-all font-semibold ${
                  targetPath === "" ? "bg-green-600 text-white" : "hover:bg-zinc-800 text-zinc-200"
                }`}
              >
                <img src={ `${basepath}/folder.png` } alt="" className="w-4 h-4 object-contain" />
                <span className="text-sm">Libraries</span>
              </div>
              
              <div className="pl-3 border-l border-zinc-800 ml-2 space-y-0.5">
                {rootFolders.map(({ name, size, numberOfItems, numberOfFolders,path }) => (
                  <FolderTree
                    key={name}
                    name={name}
                    size={size}
                    numberOfItems={numberOfItems}
                    numberOfFolders={numberOfFolders}
                    currentPath={path}
                    isroot={true}
                    selectedPath={targetPath}
                    onSelectPath={setTargetPath}
                    onRefreshParent={loadRootFolders}
                    activeRefreshRef={activeRefreshRef}
                    expandedFolders={targetPath.split("/").length > 0 ? targetPath.split("/").slice(0, -1).join("/") : undefined}
                    exists = {exists}
                    config={configuration}
                    opts={options}
                  />
                ))}
              </div>
            </div>

            {/* Inline Folder Creation Utility */}
            <div className="flex gap-2 mt-3 mb-4">
              <input
                type="text"
                placeholder="New subdirectory name..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 text-xs text-white outline-none focus:border-zinc-700"
              />
              <button
                onClick={handleCreateFolder}
                disabled={!newFolderName.trim()}
                className="bg-zinc-800 hover:bg-zinc-700 hover:cursor-pointer text-zinc-200 px-3 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-all"
              >
                + Create
              </button>
            </div>

            {/* Form Configuration Inputs Footer Block */}
            <div className="space-y-2 border-t border-zinc-800 pt-3">
              <div>
                <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Target Path</label>
                <input
                  type="text"
                  readOnly
                  value={`${targetPath}`}
                  className="w-full bg-zinc-950/60 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-400 outline-none select-all"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-zinc-400 uppercase mb-1">Filename</label>
                <input
                  type="text"
                  placeholder="Provide explicit valid output name..."
                  value={targetName}
                  onChange={(e) => setTargetName(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-green-600 transition-colors"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={executeServerDownloadPipeline}
                  disabled={!targetPath || !targetName.trim()}
                  className="px-4 py-2 bg-green-600 hover:bg-green-700 hover:cursor-pointer disabled:bg-zinc-800 text-white disabled:text-zinc-600 font-bold text-xs rounded-lg disabled:cursor-not-allowed transition-colors"
                >
                  Start Download
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isModalCreateFolderOpen && (
        <div onClick={() => setIsModalCreateFolderOpen(false)} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
            <div className="flex items-center justify-end border-b border-zinc-800 pb-3 mb-4">
              <button 
                onClick={() => setIsModalCreateFolderOpen(false)} 
                className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-bold text-zinc-400 tracking-wider mb-1">Suggested folder for this item doesn't exist. Do you want to create it before proceeding?</label>
              <div className="flex items-center text-sm font-bold bg-black tracking-wider p-1 mb-1 w-full">
                <span className="shrink-0 text-zinc-500 select-none">{folderRoot}</span>
                <input
                  aria-label="Folder path within media category"
                  className="min-w-0 flex-1 bg-transparent text-green-400 tracking-wider outline-none"
                  value={editableFolderPath}
                  onChange={(e) => setTargetPath(`${folderRoot}${e.target.value}`)}
                />
              </div>

            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={createFolderAndContinue}
                disabled={!editableFolderPath.trim()}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 hover:cursor-pointer disabled:bg-zinc-800 text-white disabled:text-zinc-600 font-bold text-xs rounded-lg disabled:cursor-not-allowed transition-colors"
              >
                Yes
              </button>
              <button
                onClick={() => {setIsModalCreateFolderOpen(false); setIsModalOpen(true); setTargetPath(""); loadRootFolders();}}
                className="px-4 py-2 bg-red-700 hover:bg-red-600 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
              >
                No
              </button>
              <button
                onClick={() => setIsModalCreateFolderOpen(false)}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {loading && <div className="absolute"> <Loader /> </div>}
    </div>
  );
}