'use client';
import FallbackImage from "../components/fallbackimg";
import { useEffect, useState, useRef, useLayoutEffect } from "react";
import { toast } from "react-hot-toast";
import { useSyncedLocalStorage } from "../Utils/useSyncedLocalStorage";
import { useRouter } from "next/navigation";
import Loader from "../loader";
import FolderTree from "../components/FoldersTree";
import { getApiUrl } from "../Actions/RestApiConfig";
import Link from "next/link";
const basepath = process.env.NEXT_PUBLIC_BASE_PATH || "";

type StorageItem = {
  infoHash: string;
  fileIdx: number;
  ttid: string;
  title?: string;
  filename?: string;
  type: string;
  provider?: string;
};

type HydratedItem = StorageItem & {
  posterUrl: string;
  displayName: string;
  itemType: string;
  episodeTitleWithEpisodeInfo: string;
  episodeTitle: string;
  episodeTtid?: string;
  episodeInfo: {season: number, episode: number} | null;
  number: number;
};

type SeriesItem={
  ttid: string;
  posterUrl: string;
  displayName: string;
}



type ServerStatus = "Downloading" | "Failed" | "Completed";


export default function BatchDownloadPage() {
  const router = useRouter();
  const [items, setItems] = useState<HydratedItem[]>([]);
  const [collapsedSeasonsOrTorrents, setCollapsedSeasonsOrTorrents] = useState<Set<string>>(new Set());
  const [checkedItems, setCheckedItems] = useState<Set<string>>(new Set());
  const [pageLoading, setPageLoading] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [bookmarks, setBookmarks] = useSyncedLocalStorage("stream_bookmarks");
  const [seriesTabs, setSeriesTabs] = useState<SeriesItem[]>([]);
  const [serverStatus, setServerStatus] = useState<ServerStatus>("Completed");
  const [serverProgress, setServerProgress] = useState<number>(0);
  const [loadedWidth, setLoadedWidth] = useState<number | null>(null);

  // Bottom action bar & target server tree variables configuration states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCreateFolderModalOpen, setIsCreateFolderModalOpen] = useState(false);
  const [targetPath, setTargetPath] = useState<string>(""); 
  const [temporarySelectedPath, setTemporarySelectedPath] = useState<string>(""); // For temporary selection before confirming
  const [rootFolders, setRootFolders] = useState<{name: string, size: string, numberOfItems: number, numberOfFolders: number, path: string}[]>([]);
  const [newFolderName, setNewFolderName] = useState("");
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [isOn, setIsOn] = useState(false);
  const [globalExists, setGlobalExists] = useState<boolean>(false);
  const [configuration, setConfiguration] = useState<{ [key: string]: any }>({});
  const [options, setOptions] = useState<{ [key: string]: any }[]>([]);
  const [pattern, setPattern] = useState<RegExp | null>(null);
  const folderRoot = pattern ? temporarySelectedPath.match(pattern)?.[0] ?? "" : "";
  const editableFolderPath = temporarySelectedPath.slice(folderRoot.length);

  useEffect(() => {
    const fetchConfiguration = async () => {
      try {
        const res = await fetch(`${await getApiUrl(window.location.hostname)}/getConfiguration`);
        if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch configuration");
        const configData = await res.json();
        if (!configData["MoviesFolder"] || !configData["TVShowsFolder"]) throw new Error("Invalid configuration data");
        setConfiguration(configData);
        setPattern(new RegExp(`^(${[configData["MoviesFolder"], configData["TVShowsFolder"]].map(folder => folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})/`));
      } catch (error) {
        console.error("Error fetching configuration:", error);
        toast.error(`Failed to load media folder configuration. ${error}`);
      }
    };
    const fetchOptions = async () => {
      try {
        const res = await fetch(`${await getApiUrl(window.location.hostname)}/getOptions`);
        if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch options");
        const optionsData = await res.json();
        setOptions(optionsData);
      } catch (error) {
        console.error("Error fetching options:", error);
        toast.error(`Failed to load options. ${error}`);
      }
    };
    fetchOptions();
    fetchConfiguration();
  }, []);

  const intervalRef = useRef<NodeJS.Timeout | null>(null);

  const activeRefreshRef = useRef<{ [path: string]: () => Promise<void> }>({});

  const loadRootFolders = async () => {
    try {
      const res1 = await fetch(`${await getApiUrl(window.location.hostname)}/getItems?folder=${configuration["MoviesFolder"]}&showFiles=false`);
      if (!res1.ok) throw new Error();
      const data1 = await res1.json();
      const res2 = await fetch(`${await getApiUrl(window.location.hostname)}/getItems?folder=${configuration["TVShowsFolder"]}&showFiles=false`);
      if (!res2.ok) throw new Error();
      const data2 = await res2.json();
      const data = [data1 , data2 ];
      setRootFolders(data || []);
    } catch {
      toast.error("Failed to map target media folder pathways.");
    }
  };

  const fetchProgress = async () => {
    try {
    const res = await fetch(`${await getApiUrl(window.location.hostname)}/getBatchProgressStore`);
    if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
    const data = await res.json();
    if (data && Object.keys(data).length > 0) {
      let allTaskIds: string[] = Object.keys(data);
      setTaskIds(allTaskIds);
      if (!intervalRef.current) intervalRef.current = setInterval(async () => await checkBatchProgress(allTaskIds), 1000);
    }
  } catch (err) {
    console.error("Failed to fetch batch progress store:", err);
    toast.error("Error occurred while fetching batch progress store.");
  }
  };
  // 1. Fetch metadata context from Cinemeta and hook into local storage items
  useEffect(() => {
    const loadAndHydrateData = async () => {
      try {
        fetchProgress();
        const rawStorage = bookmarks;
        if (!rawStorage) {
          setItems([]);
          setCheckedItems(new Set<string>());
          return;
        }

        const parsedItems: StorageItem[] = JSON.parse(rawStorage);
        const hydratedList: HydratedItem[] = [];
        const metaCache: { [key: string]: { poster: string; name: string; type: string; videos?: any[] } } = {};
        if (!parsedItems.some(item => item.type === "series")) {
          setSeriesTabs([]);
        }
        let innerseriesTabs : SeriesItem[] = [];
        for (const item of parsedItems) {
          item.ttid = decodeURIComponent(item.ttid); 
          const baseImdbId = item.ttid.split(":")[0];
          let posterUrl = "/no-poster-16-9.jpg"; 
          let displayName = item.title || "Unknown Title";
          let episodeTitleWithEpisodeInfo = "";
          let episodeTitle = "";
          let episodeInfo: {season: number, episode: number} | null = null;
          let itemType = item.type;

          if (!metaCache[baseImdbId]) {
            let metaRes = await fetch(`https://v3-cinemeta.strem.io/meta/${itemType}/${baseImdbId}.json`);
            let metaData = await metaRes.json();

            if (metaData.meta) {
              metaCache[baseImdbId] = {
                poster: metaData.meta.poster || "/no-poster-16-9.jpg",
                name: metaData.meta.name,
                type: metaData.meta.type,
                videos: metaData.meta.videos || []
              };
            }
          }

          if (metaCache[baseImdbId]) {
            const cached = metaCache[baseImdbId];
            posterUrl = cached.poster;
            itemType = cached.type === "series" ? "series" : "movie";

            if (itemType === "series") {
              const matchingVideo = cached.videos?.find(v => 
                v.id === item.ttid || 
                (v.season === parseInt(item.ttid.split(":")[1]) && v.number === parseInt(item.ttid.split(":")[2]))
              );
              if (matchingVideo) {
                displayName = `${cached.name}`;
                episodeTitle = matchingVideo.name || "Episode";
                episodeInfo = {season: matchingVideo.season, episode: matchingVideo.number};
                episodeTitleWithEpisodeInfo = `S${episodeInfo.season.toString().padStart(2, "0")}E${episodeInfo.episode.toString().padStart(2, "0")} ${episodeTitle} `;
                posterUrl = matchingVideo.poster || matchingVideo.thumbnail || posterUrl;
              } else {
                displayName = cached.name;
              }
            } else {
              displayName = cached.name;
            }
          }

          if (itemType === "series") {
            if (innerseriesTabs.filter(tab => tab.ttid === item.ttid.split(':')[0]).length === 0) {
              innerseriesTabs.push({
                ttid: item.ttid.split(':')[0],
                posterUrl : metaCache[baseImdbId]?.poster || "/no-poster-16-9.jpg",
                displayName
              });
            }
          }
          hydratedList.push({
            ...item,
            posterUrl,
            displayName,
            itemType,
            episodeTitleWithEpisodeInfo,
            episodeTitle,
            episodeInfo: episodeInfo,
            number: parseInt(item.ttid.split(":")[2]) || -1
          });
        }
        setSeriesTabs(innerseriesTabs);
        setItems(hydratedList);
        // --- FIXED: Smart check-by-default for new items, preserve unchecks for old ones ---
        setCheckedItems((prevChecked) => {
          // 1. If it's the absolute first load of the page, check everything by default
          // if (prevChecked.size === 0) {
          //   return new Set(hydratedList.map(item => `${item.infoHash}-${item.fileIdx}`));
          // }

          // 2. Build a quick lookup array of items we were already displaying before this tick
          const existingInfoHashesIndexes = new Set(items.map(item => `${item.infoHash}-${item.fileIdx}-${item.ttid}`));
          const updatedSet = new Set<string>();

          hydratedList.forEach((item) => {
            const key = `${item.infoHash}-${item.fileIdx}-${item.ttid}`;

            // 3. If the torrent/movie infoHash is brand new to the list, check it by default!
            if (!existingInfoHashesIndexes.has(key)) {
              updatedSet.add(key);
            } 
            // 4. If it was already on the screen before, strictly respect the user's previous selection
            else if (prevChecked.has(key)) {
              updatedSet.add(key);
            }
          });

          return updatedSet;
        });
      } catch (err) {
        console.error("Failed hydrating batch assets from Cinemeta:", err);
        toast.error("Error building batch tracking details.");
      } finally {
        setTimeout(() => {
          setPageLoading(false);
          setLoadedWidth(document.getElementById("batch-download-container")?.offsetWidth || null);
        }, 200); // Delay to ensure UI updates smoothly
      }
    };

    loadAndHydrateData();
  }, [bookmarks]);

  // This effect focuses 100% on ensuring NO zombie timers survive when leaving the page
useEffect(() => {
  // We leave the setup block empty because we only care about the exit cleanup phase
  
  return () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };
}, []); // Empty brackets ensure this cleanup is securely bound to the page-exit event

const handleRemoveItems = (e: React.MouseEvent<HTMLButtonElement>, itemsToRemove: HydratedItem[]) => {
  e.preventDefault();
  e.stopPropagation();

  // 1. Filter against localStorage for the persistent backend sync data
  const updatedStorage = JSON.parse(bookmarks || "[]").filter(
    (i: any) => !itemsToRemove.some(item => item.infoHash === i.infoHash && item.fileIdx === i.fileIdx && decodeURIComponent(item.ttid) === decodeURIComponent(i.ttid))
  );

  // 2. Filter CURRENT hydrated items state array so you don't lose Cinemeta meta details
  const updatedHydratedItems = items.filter(
    (currentItem) => !itemsToRemove.some(target => target.infoHash === currentItem.infoHash && target.fileIdx === currentItem.fileIdx && decodeURIComponent(target.ttid) === decodeURIComponent(currentItem.ttid))
  );
  setItems(updatedHydratedItems);
  
  setCheckedItems((prevChecked) => {
    const updatedSet = new Set(prevChecked);
    itemsToRemove.forEach((item) => {
      updatedSet.delete(`${item.infoHash}-${item.fileIdx}-${decodeURIComponent(item.ttid)}`);
    });
    return updatedSet;
  });
  
  setBookmarks(JSON.stringify(updatedStorage));
  toast.success("Selected items cleared from batch queue.");
};

// 2. Remove an explicit node entry from storage allocations
const handleRemoveItem = (e: React.MouseEvent<HTMLButtonElement>, infoHash: string, fileIdx: number, ttid: string) => {
  e.preventDefault();
  e.stopPropagation();
  // 1. Filter against localStorage for the persistent backend sync data
  const updatedStorage = JSON.parse(bookmarks || "[]").filter(
    (i: any) => !(i.infoHash === infoHash && i.fileIdx === fileIdx && decodeURIComponent(i.ttid) === decodeURIComponent(ttid))
  );
  
  // 2. Filter CURRENT hydrated items state array so you don't lose Cinemeta meta details
  const updatedHydratedItems = items.filter(
    (currentItem) => !(currentItem.infoHash === infoHash && currentItem.fileIdx === fileIdx && decodeURIComponent(currentItem.ttid) === decodeURIComponent(ttid))
  );
  setItems(updatedHydratedItems);
  
  setCheckedItems((prevChecked) => {
    const updatedSet = new Set(prevChecked);
    updatedSet.delete(`${infoHash}-${fileIdx}-${decodeURIComponent(ttid)}`);
    return updatedSet;
  });
  
  setBookmarks(JSON.stringify(updatedStorage));
  toast.success("Item cleared from batch queue.");
};

  
  const checkIfItemsAreFromSameSeriesOrSameMovie = (selectedKeys: Array<string>) : boolean => {
    const parsedItems = selectedKeys.map(key => {
    // Grab the 3rd element (index 2) after splitting by '-'
    const targetPart = key.split('-')[2] || ""; 
    return targetPart.split(':');
    });

    // 2. Safely capture the baseline lengths and values from the first item
    const firstItem = parsedItems[0];
    const firstLength = firstItem ? firstItem.length : 0;

    const isValid = parsedItems.every(parts => {
        // Rule 1: The length of the split(":") must be equal for ALL items
        if (parts.length !== firstLength) return false;
        
        // Rule 2: If length > 1, check if BOTH index 0 and index 1 match the first item
        if (parts.length > 1) {
            return parts[0] === firstItem[0] && parts[1] === firstItem[1];
        }
        
        // Rule 3: If length === 1, check if index 0 matches the first item
        if (parts.length === 1) {
            return parts[0] === firstItem[0];
        }
        
        // Rule 4: Else (length is 0 or invalid)
        return false;
    });

    return isValid;
  };

  const getCinemetaData = async (ttid: string, itemType: string) => {
    const baseImdbId = ttid.split(":")[0];
    const res = await fetch(`https://v3-cinemeta.strem.io/meta/${itemType}/${baseImdbId}.json`);
    const data = await res.json();
    return data;
  };

  const checkExists = async (meta: any, ttid: string) => {
    let pathToCheck = "";
    let season = ttid.split(":").length > 1 ? parseInt(ttid.split(":")[1]) : -1;
    if (meta && meta.type && meta.name && meta.year) {
      pathToCheck = `${meta.type === "series" ? configuration["TVShowsFolder"] : configuration["MoviesFolder"]}/${meta.name} (${meta.year.toString().split("–")[0]})`;
      if (meta.type === "series" && season >= 0){
        pathToCheck += season != 0 ? `/Season ${season.toString().padStart(2, "0")}` : "/Specials";
      }
    }
    if (pathToCheck === "") {
      return { exists: false, path: "" }; // If we couldn't construct a valid path, return false
    }
    try {
      const existsRes = await fetch(`${await getApiUrl(window.location.hostname)}/destinationExists`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination: pathToCheck })
      });
      if (!existsRes.ok) {
        throw new Error((await existsRes.json()).error ||`Failed to check destination existence`);
      }
      const existsData = await existsRes.json();
      return { exists: existsData.exists, path: pathToCheck };
    } 
    catch (err) {
        console.error("Failed to check destination existence:", err);
        return { exists: false, path: `EXISTERROR ${err}` }; // Return the path we tried to check for debugging
    }
  };

  // 3. Load top-level directories configurations
  const openLocationSelectorModal = async () => {
    if (targetPath !== "") {
      setTemporarySelectedPath(targetPath);
    }
    if (Array.from(checkedItems).length > 0 && checkIfItemsAreFromSameSeriesOrSameMovie(Array.from(checkedItems))) {
      const firstCheckedKey = decodeURIComponent(Array.from(checkedItems)[0].split("-")[2]);
      const data = await getCinemetaData(firstCheckedKey, firstCheckedKey.split(":").length > 1 ? "series" : "movie");
      const localExists = await checkExists(data.meta, firstCheckedKey);
      if (localExists.exists) {
        setTemporarySelectedPath(localExists.path);
        await openModal();
      }
      else{
        if (localExists.path.startsWith("EXISTERROR")) {
          toast.error(`Couldn't check if the destination exists. ${localExists.path.replace("EXISTERROR ", "")}`);
          await openModal();
          return;
        }
        setTemporarySelectedPath(localExists.path);
        setIsCreateFolderModalOpen(true);
      }
      setGlobalExists(localExists.exists);
    }
    else{
      await openModal();
    }
    
  };
  
  const openModal = async () => {
    setIsModalOpen(true);
    try {
      const res1 = await fetch(`${await getApiUrl(window.location.hostname)}/getFolderInfo?folder=${configuration["MoviesFolder"]}`);
      if (!res1.ok) {
        throw new Error((await res1.json()).error || `Failed to get items from server`);
      }
      const data1 = await res1.json();
      const res2 = await fetch(`${await getApiUrl(window.location.hostname)}/getFolderInfo?folder=${configuration["TVShowsFolder"]}`);
      if (!res2.ok) {
        throw new Error((await res2.json()).error || `Failed to get items from server`);
      }
      const data2 = await res2.json();
      const data = [data1, data2 ];
      setRootFolders(data || []);
    } catch (err) {
      toast.error(`Failed to get items from server. ${err || ""}`);
    }
    finally {
      scrollToSelectedPath();
    }
  }

  const scrollToSelectedPath = () => {
    setTimeout(() => {
      const selectedElement = document.querySelector(".selected-path");
      if (selectedElement) {
        selectedElement.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 800); // Delay to ensure the modal content is rendered
  };

  const createFolderAndContinue = async () => {
      if (!configuration || !editableFolderPath.trim()) return;
  
      try {
        const res = await fetch(`${await getApiUrl(window.location.hostname)}/createFolder`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folder: temporarySelectedPath })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Directory assembly aborted");
        setGlobalExists(true);
        setIsCreateFolderModalOpen(false);
        await openModal();
      } catch (err: any) {
        toast.error(err.message || "Failed creating folder.");
      }
    }

  // 4. Handle inline custom directory builds inside modal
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

  // 5. Fire all queued downloads sequentially to backend
  const handleBatchDownloadExecute = async () => {
    if (serverStatus === "Completed") {
      if (targetPath === null) return;
      if (checkedItems.size === 0) {
        toast.error("No items selected for batch download.");
        return;
      }

      try{
        const filteredItems : HydratedItem[] = items.filter(item => checkedItems.has(`${item.infoHash}-${item.fileIdx}-${item.ttid}`));
        for (const item of filteredItems) {
          if (item.itemType === "series") {
            const omdbRet = await fetch(`${await getApiUrl(window.location.hostname)}/getOmdbData?t=${decodeURIComponent(item.ttid).split(":")[0]}&season=${decodeURIComponent(item.ttid).split(":")[1]}&episode=${decodeURIComponent(item.ttid).split(":")[2]}`);
            const omdbData = await omdbRet.json();
            if (omdbData && omdbData.imdbID) {
              item.episodeTtid = omdbData.imdbID;
            }
          }
        }
        const res = await fetch(`${await getApiUrl(window.location.hostname)}/batchDownload`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: filteredItems.map(item =>
              ({
              identifier: item.infoHash,
              idx: item.fileIdx,
              name: item.filename ||"Raw Stream Index Output",
              ttid: item.ttid,
              folderName: item.episodeTitleWithEpisodeInfo || null,
              title: item.itemType === "series" ? item.episodeTitle : item.displayName || null,
              seriesTitle: item.itemType === "series" ? item.displayName : null,
              episodeSeason: item.episodeInfo ? item.episodeInfo["season"] : null,
              episodeNumber: item.episodeInfo ? item.episodeInfo["episode"] : null,
              episodeTtid: item.episodeTtid
            })),
            path: targetPath
          })
        });
        if (!res.ok){
        throw new Error(`HTTP error! status: ${res.status}`);
        }  
        const data = await res.json();
        const innertaskIds = data.task_ids || [];
        setTaskIds(innertaskIds);
        // 1. Grab a single, fresh copy of the data directly from local storage
        let freshBookmarks: any[] = [];
        try {
          freshBookmarks = JSON.parse(localStorage.getItem("stream_bookmarks") || "[]");
        } catch {
          freshBookmarks = [];
        }

        // 2. Filter out ALL items that match the checked keys in one single step
        const updatedBookmarks = freshBookmarks.filter((item: any) => {
          const itemKey = `${item.infoHash}-${item.fileIdx}-${decodeURIComponent(item.ttid)}`;
          return !checkedItems.has(itemKey); // Keep it ONLY if it is NOT checked
        });

        // 3. Update all your states exactly ONCE
        setItems(updatedBookmarks);
        setCheckedItems(new Set()); // Clear checked list since they are gone
        setBookmarks(JSON.stringify(updatedBookmarks));

        // 4. Send a single, clean notification toast
        toast.success("Batch download request sent.");
        intervalRef.current = setInterval(async () =>await checkBatchProgress(innertaskIds), 1000);
      } catch (err) {
        console.error("Failed to execute batch download:", err);
        toast.error("Error occurred while executing batch download.");
      }
    }
    else if (serverStatus === "Downloading") {
      try{
        const res = await fetch(`${await getApiUrl(window.location.hostname)}/cancelBatch`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ task_ids: taskIds })
        });
      }
      catch (err) {
        console.error("Failed to cancel batch download:", err);
        toast.error("Error occurred while cancelling batch download.");
      }
    }

  };

  const checkBatchProgress = async (taskIds: string[]) => {
    try {
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/batchProgress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task_ids: taskIds })
      });
      

      if (!res.ok) {
        const activeInterval = intervalRef.current;
        if (activeInterval) {
          clearInterval(activeInterval);
          intervalRef.current = null;
        }
        if (res.status === 404) {
          // --- FIXED: Localized clear strategy protects against null references ---
          setServerStatus("Completed");
          setServerProgress(0);
        }
        else if(res.status === 500) {
          toast.error("Server error while checking batch progress. Please check server logs.");
          setServerStatus("Completed");
          setServerProgress(0);
        }
        return;
      }

      const data = await res.json();

      if (data && data.progress !== undefined && data.status !== undefined) {
        if (data.status === "Downloading") {
          setServerProgress(data.progress);
          setServerStatus("Downloading");
          return;
        }
        
        // Grab a snapshot token immediately so we bypass any parent nullification changes
        const activeInterval = intervalRef.current;
        if (activeInterval) {
          clearInterval(activeInterval);
          intervalRef.current = null; // Clear it out safely *after* the browser stops the loop instance
        }

        if (data.status === "Failed") {
          toast.error("Batch download failed. Please check the server logs for details.");
          setServerStatus("Completed");
          setServerProgress(0);
        } 
        else if (data.status === "Completed") {
          toast.success("Batch download completed successfully.");
          setServerStatus("Completed");
          setServerProgress(0);
        } 
        else if (data.status === "Cancelled" || data.status === "Not Found") {
          toast.success("Batch download cancelled.");
          setServerStatus("Completed");
          setServerProgress(0);
        }
      }
    } catch (err) {
      console.error("Failed to check batch progress:", err);
    }
  };

  const handleCheckboxChange = (infoHash: string, fileIdx: number, ttid: string) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const key = `${infoHash}-${fileIdx}-${ttid}`;
    const updatedSet = new Set(checkedItems);
    if (e.target.checked) {
      updatedSet.add(key);
    } else {
      updatedSet.delete(key);
    }
    setCheckedItems(updatedSet);
  };

  const handleToggle = () => {
    setIsOn(!isOn);
  };

  const expandOrCollapse = (seasonOrTorrent: any, ttid?: string) => { 
    if (typeof seasonOrTorrent === "object" && seasonOrTorrent !== null) {
      seasonOrTorrent = `${seasonOrTorrent.hash}`;
    }
    if (ttid) {
      seasonOrTorrent = `${seasonOrTorrent}-${ttid}`;
    }
    const updatedSet = new Set(collapsedSeasonsOrTorrents);
    if (updatedSet.has(seasonOrTorrent)) {
      updatedSet.delete(seasonOrTorrent);
    } else {
      updatedSet.add(seasonOrTorrent);
    }
    setCollapsedSeasonsOrTorrents(updatedSet);
  };

  const isCollapsed = (seasonOrTorrent : any, ttid?: string) => {
    if (typeof seasonOrTorrent === "object" && seasonOrTorrent !== null) {
      seasonOrTorrent = `${seasonOrTorrent.hash}`;
    }
    if (ttid) {
      seasonOrTorrent = `${seasonOrTorrent}-${ttid}`;
    }
    return collapsedSeasonsOrTorrents.has(seasonOrTorrent);
  };

  return (
    <main className="pt-8 bg-zinc-950 max-w-screen max-h-screen text-white flex flex-col mx-auto relative p-3">
      <div className="mb-6">
        <h1 className="text-2xl font-bold mb-1">Batch Download Dashboard</h1>
        <p className="text-zinc-400 text-sm">Review, purge, or process multiple streaming selections cached inside your client bookmarks.</p>
      </div>

      {pageLoading ? (
        <div className="flex-1 border-2 border-dashed border-zinc-800 rounded-xl p-12 text-center text-zinc-500 my-auto animate-pulse">
          <p className="text-sm font-semibold text-zinc-400">Loading your batch queue...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="flex-1 border-2 border-dashed border-zinc-800 rounded-xl p-12 text-center text-zinc-500 my-auto">
          <p className="text-sm font-semibold text-zinc-400">Your batch queue is currently empty.</p>
          <p className="text-xs text-zinc-600 mt-1">Bookmark streams from the content finder views to stack downloads here.</p>
        </div>
      ) : (
        <>
          {/* Scrollable Container Panel Area mapping list layout dimensions */}
          <div id="batch-download-container" className="overflow-y-auto bg-zinc-900/40 border border-zinc-800 rounded-xl p-4 space-y-3 search-scrollbar" style={{ height: window.innerHeight - 390+"px",width: loadedWidth || '100%' }}>
          {seriesTabs.length > 0 && (
          <div className="grid justify-end gap-4 mb-3">
            <div className="toggle-container">
            <span><b>Group By:</b>&nbsp;&nbsp;Season</span>
            
            <label className="switch">
              {/* Hidden checkbox that holds the actual state */}
              <input 
                type="checkbox" 
                checked={isOn} 
                onChange={handleToggle} 
              />
              {/* The visual slider track and ball */}
              <span className="slider"></span>
            </label>
            
            <span>Torrent</span>
          </div>
        </div>
          )}
          {seriesTabs.map((seriesItem: any, seriesIdx: number) => {
          // Filter your master items queue to isolate only the episodes belonging to this specific series
          const seriesEpisodes = items.filter(
            (item) => item.itemType === "series" && item.displayName === seriesItem.displayName
          );
          const seriesSeasonsorSeriesTorrents = !isOn 
            ? Array.from(new Set(seriesEpisodes.map(ep => ep.ttid.split(':')[1]))).sort((a, b) => parseInt(a) - parseInt(b))
            : seriesEpisodes.map(ep => ({ hash: ep.infoHash, provider: ep.provider })).filter((ep, index, self) => 
                index === self.findIndex(e => e.hash === ep.hash && e.provider === ep.provider)
              );
          const seriesTorrents = Array.from(new Set(seriesEpisodes.map(ep => ep.infoHash)));
          const isAllEpisodesChecked = seriesEpisodes.every(ep => checkedItems.has(`${ep.infoHash}-${ep.fileIdx}`));
          
          const applyBreak = (title: string) : string => {
            if (title.split(" ").some(word => word.length >= 20)) {
              return "break-all";
            }
            return "break-words";
          };

          return (
            <div 
              key={`${seriesItem.displayName}-${seriesItem.posterUrl}-${seriesIdx}`}
              className="bg-zinc-900 rounded-xl transition-colors"
            >
              {/* Show Title Header Block */}
              <div className={`flex items-center p-2 justify-between ${!isCollapsed(seriesItem.ttid) && 'rounded-b-none'} border-zinc-800 hover:bg-zinc-800/60 rounded-lg transition-colors cursor-pointer`}
               onClick={() => expandOrCollapse(seriesItem.ttid)}>
                <div className="flex items-center gap-2 min-w-0">
                <FallbackImage 
                  src={seriesItem.posterUrl} 
                  alt="poster metadata" 
                  fallback="/no-poster-16-9.jpg"
                  className="object-cover w-12 h-18 rounded-lg border border-zinc-800 flex-shrink-0"
                />
                <div className="flex flex-col gap-1 min-w-0">
                {/* Wrap the link so the div handles the flex sizing, letting the anchor act as true inline text */}
                <div>
                    <Link 
                        className={`${applyBreak(seriesItem.displayName)} text-base font-bold text-white hover:cursor-pointer hover:text-blue-400`} 
                        title={seriesItem.displayName}
                        onClick={(e) => {
                            e.stopPropagation();
                        }}
                        href={`/series/${encodeURIComponent(seriesItem.ttid.split(':')[0])}/${encodeURIComponent(seriesItem.displayName)}`}
                    >
                        {seriesItem.displayName}
                    </Link>
                </div>
                <p className="text-xs text-zinc-500 font-medium mt-0.5">
                    <span className="text-white"> {Array.from(checkedItems).filter((item) => item.split("-")[2].split(":")[0] === seriesItem.ttid).length} </span> /{seriesEpisodes.length} {seriesEpisodes.length === 1 ? "Episode" : "Episodes"} queued
                </p>
            </div>
                </div>
                <div className="flex items-center gap-2 sm:w-auto justify-end sm:border-0 pt-3 sm:pt-0">
                  <button
                    type="button"
                    onClick={(e) =>{e.stopPropagation(); handleRemoveItems(e, seriesEpisodes)}}
                    className="px-3 py-1.5 text-xs font-semibold text-zinc-400 hover:text-red-400 hover:bg-red-950/20 rounded-lg transition-colors cursor-pointer"
                  >
                    Remove
                  </button>
                  <input 
                  type="checkbox"
                  // 1. Compute state configurations dynamically
                  checked={seriesEpisodes.every(ep => checkedItems.has(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`))}
                  ref={(el) => {
                    if (el) {
                      const checkedCount = seriesEpisodes.filter(ep => checkedItems.has(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`)).length;
                      // It becomes indeterminate if some are checked, but not all of them
                      el.indeterminate = checkedCount > 0 && checkedCount < seriesEpisodes.length;
                    }
                  }}
                  onChange={(e) => {
                    const updatedSet = new Set(checkedItems);
                    if (e.target.checked) {
                      seriesEpisodes.forEach(ep => updatedSet.add(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`));
                    } else {
                      seriesEpisodes.forEach(ep => updatedSet.delete(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`));
                    }
                    setCheckedItems(updatedSet);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  // 2. CSS updates: Added 'indeterminate:bg-zinc-700' and 'indeterminate:after:content-["-"]'
                  className="appearance-none w-5 h-5 flex-shrink-0 bg-zinc-800 border border-zinc-700 rounded focus:ring-green-500 focus:ring-2 hover:cursor-pointer transition-all relative checked:bg-green-600 indeterminate:bg-yellow-500 flex items-center justify-center after:text-white after:text-xs after:font-bold checked:after:content-['✓'] indeterminate:after:content-['-'] after:leading-none"
                />
                <img src={ `${basepath}/arrow-down.svg` } alt="Expand/Collapse" className={`w-4 h-4 transition-transform duration-300 ease-in-out ${!isCollapsed(seriesItem.ttid) ? "rotate-180" : ""}`} />
                  </div>
              </div>

              {/* Inner Nested Episodes Sub-List Tracking Area */}
              <div className={`grid transition-[grid-template-rows] duration-300 ease-in-out ${isCollapsed(seriesItem.ttid) ? "grid-rows-[0fr]" : "grid-rows-[1fr]"}`}>
              <div className="min-h-0 overflow-hidden">
              <div className="space-y-3 pl-2 pb-3">
                {seriesSeasonsorSeriesTorrents.map((seasonOrTorrent, seasonIdx) => (
                  <div key={`${seriesItem.displayName}-season-${seasonOrTorrent}-${seasonIdx}`} className=" mt-3 mx-3 border border-zinc-800 rounded-lg">
                    <div className={`flex p-2 items-center justify-between sm:gap-4 gap-2 ${!isCollapsed(seasonOrTorrent, seriesItem.ttid) && 'rounded-b-none'} rounded-lg border-zinc-800 hover:bg-zinc-800/60 transition-colors cursor-pointer`}
                    onClick={() => expandOrCollapse(seasonOrTorrent, seriesItem.ttid)}>
                    <div className="flex flex-col mb-2 gap-1 min-w-0">
                    {!isOn ? (
                      <Link className="text-sm w-fit font-semibold text-zinc-300 mt-2 hover:cursor-pointer hover:text-blue-400" 
                      href={`/series/${seriesItem.ttid}/${encodeURIComponent(seriesItem.displayName)}?season=${seasonOrTorrent}`} >
                        {parseInt(seasonOrTorrent.toString()) > 0 ? `Season ${seasonOrTorrent}` : 'Specials'}
                    </Link>
                    ) :(
                      <span className="text-sm w-fit font-semibold text-zinc-300 mt-2 ">
                        {(typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null
                          ? seasonOrTorrent.provider + ` (${seasonOrTorrent.hash.slice(0, 8)}...)`
                          : 'Unknown Provider')}
                      </span>
                    )}
                     <p className="text-xs text-zinc-500 font-medium mt-0.5">
                    <span className="text-white">{Array.from(checkedItems).filter((item) => !isOn ?  item.split("-")[2].split(":").slice(0,-1).join("/") === seriesItem.ttid+"/"+seasonOrTorrent   : item.split("-")[0] === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).length}</span> / {seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).length} {seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).length === 1 ? "Episode" : "Episodes"} queued
                  </p>
                  </div>
                <div className="flex items-center gap-2 sm:w-auto justify-end sm:border-0 pt-3 sm:pt-0 pr-2">
                  <button
                    type="button"
                    onClick={(e) =>{e.stopPropagation();  handleRemoveItems(e, seriesEpisodes.filter( ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")))}}
                    className="px-3 py-1.5 text-xs font-semibold text-zinc-400 hover:text-red-400 hover:bg-red-950/20 rounded-lg transition-colors cursor-pointer"
                  >
                    Remove
                  </button>
                  <input 
                  type="checkbox"
                  // 1. Compute state configurations dynamically
                  checked={seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).every(ep => checkedItems.has(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`))}
                  ref={(el) => {
                    if (el) {
                      const checkedCount = seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).filter(ep => checkedItems.has(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`)).length;
                      // It becomes indeterminate if some are checked, but not all of them
                      el.indeterminate = checkedCount > 0 && checkedCount < seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).length;
                    }
                  }}
                  onChange={(e) => {
                    const updatedSet = new Set(checkedItems);
                    if (e.target.checked) {
                      seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).forEach(ep => updatedSet.add(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`));
                    } else {
                      seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).forEach(ep => updatedSet.delete(`${ep.infoHash}-${ep.fileIdx}-${ep.ttid}`));
                    }
                    setCheckedItems(updatedSet);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  // 2. CSS updates: Added 'indeterminate:bg-zinc-700' and 'indeterminate:after:content-["-"]'
                  className="appearance-none w-5 h-5 flex-shrink-0 bg-zinc-800 border border-zinc-700 rounded focus:ring-green-500 focus:ring-2 hover:cursor-pointer transition-all relative checked:bg-green-600 indeterminate:bg-yellow-500 flex items-center justify-center after:text-white after:text-xs after:font-bold checked:after:content-['✓'] indeterminate:after:content-['-'] after:leading-none"
                />
                <img src={ `${basepath}/arrow-down.svg` } alt="Expand/Collapse" className={`w-4 h-4 transition-transform duration-300 ease-in-out ${!isCollapsed(seasonOrTorrent, seriesItem.ttid) ? "rotate-180" : ""}`} />
                </div>
                </div>
                <div className={` grid transition-[grid-template-rows] duration-300 ease-in-out ${isCollapsed(seasonOrTorrent, seriesItem.ttid) ? "grid-rows-[0fr]" : "grid-rows-[1fr]"}`}>
                <div className="min-h-0 overflow-hidden">
                <div className="space-y-3 pl-2 pr-5" >
                  {seriesEpisodes.filter(ep => !isOn ? ep.ttid.split(':')[1] === seasonOrTorrent : ep.infoHash === (typeof seasonOrTorrent === 'object' && seasonOrTorrent !== null ? seasonOrTorrent.hash : "Hash")).sort((a,b) => a.number - b.number).map((episodeItem, epIdx) => (
                    <div
                      key={`${episodeItem.infoHash}-${episodeItem.fileIdx}-${epIdx}`}
                      className={`my-2 flex flex-col sm:flex-row items-start sm:items-center px-4 justify-between p-3 bg-zinc-950/60 border border-zinc-800/40 rounded-xl gap-4 transition-colors`}
                    >
                      <div className={`w-full flex items-center gap-4 min-w-0`}>
                        {/* Thumbnail Container (Using landscape layout for individual episode clips) */}
                        <div className="w-18 h-12 rounded-lg overflow-hidden bg-zinc-900 flex-shrink-0 relative border border-zinc-800">
                          <FallbackImage 
                            src={episodeItem.posterUrl} 
                            alt="episode metadata" 
                            fallback="/no-poster-16-9.jpg"
                            className="object-cover w-full h-full"
                          />
                        </div>
                          
                        <div className="flex flex-col min-w-0">
                          {isOn ? (
                            <Link
                              href={`/series/${seriesItem.ttid}/${encodeURIComponent(seriesItem.displayName)}?season=${episodeItem.ttid.split(':')[1]}`}
                              className="text-xs text-zinc-400 truncate hover:cursor-pointer hover:text-blue-400"
                              title={episodeItem.filename || episodeItem.title}
                            >
                              {parseInt(episodeItem.ttid.split(':')[1], 10) > 0 ? `Season ${episodeItem.ttid.split(':')[1]}` : "Specials"}
                            </Link>
                          ) : (
                            <span className="text-xs text-zinc-400 truncate" title={episodeItem.filename || episodeItem.title}>
                              {`⚙️ ${episodeItem.provider || "Unknown Provider"}`}
                            </span>
                          )}
                          
                          {episodeItem.episodeTitle && (
                            <Link 
                              className={`${applyBreak(episodeItem.episodeTitle)} text-sm w-fit font-semibold text-zinc-200 mt-0.5 hover:cursor-pointer hover:text-blue-400`} 
                              title={episodeItem.episodeTitle} 
                              href={`/series/${encodeURIComponent(episodeItem.ttid)}/${encodeURIComponent(episodeItem.episodeTitle)}`}
                              // onClick={(e) => {
                              //   e.stopPropagation();
                              //   router.push(`/series/${encodeURIComponent(episodeItem.ttid)}/${encodeURIComponent(seriesItem.displayName)}`);
                              // }}
                            >
                              {episodeItem.episodeTitle}
                            </Link>
                          )}
                          
                          <p className="text-xs text-zinc-500 truncate mt-0.5" title={episodeItem.filename || episodeItem.title}>
                            <span className="text-zinc-600 font-mono">File:</span> {episodeItem.filename || episodeItem.title || "Raw Stream Index Output"}
                          </p>
                          <p className="text-[10px] text-zinc-600 font-mono tracking-tight truncate mt-1">
                            HASH: {episodeItem.infoHash} | IDX: {episodeItem.fileIdx}
                          </p>
                        </div>
                      </div>

                      {/* Interaction Row Controls */}
                      <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                        <button
                          type="button"
                          onClick={(e) => handleRemoveItem(e, episodeItem.infoHash, episodeItem.fileIdx, episodeItem.ttid)}
                          className="px-3 py-1.5 text-xs font-semibold text-zinc-400 hover:text-red-400 hover:bg-red-950/20 rounded-lg transition-colors cursor-pointer"
                        >
                          Remove
                        </button>
                        <input
                          type="checkbox"
                          checked={checkedItems.has(`${episodeItem.infoHash}-${episodeItem.fileIdx}-${episodeItem.ttid}`)}
                          onChange={(e) => handleCheckboxChange(episodeItem.infoHash, episodeItem.fileIdx, episodeItem.ttid)(e)}
                          className="appearance-none mr-2 w-5 h-5 flex-shrink-0 bg-zinc-800 border border-zinc-700 rounded focus:ring-green-500 focus:ring-2 hover:cursor-pointer transition-all relative checked:bg-green-600 flex items-center justify-center after:text-white after:text-xs after:font-bold checked:after:content-['✓']"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              </div>
              </div>
            ))}
            </div>
            </div>
            </div>
            </div>
          );
        })}
          <div>
            {items.filter(item => item.itemType === "movie").map((item, index) => (
              <div
                key={`${item.infoHash}-${item.fileIdx}-${index}`}
                className="flex flex-row justify-between p-2 mb-3 bg-zinc-900 rounded-xl hover:bg-zinc-800/60 transition-colors"
              >
                <div className="w-full flex items-center gap-2 flex-1 min-w-0">
                  <div className={`${item.itemType === "movie" ? "w-12 h-18" : "w-18 h-12"} rounded-lg overflow-hidden bg-zinc-950 flex-shrink-0 relative border border-zinc-800`}>
                    <FallbackImage 
                      src={item.posterUrl} 
                      alt="poster metadata" 
                      fallback="/no-poster-16-9.jpg"
                      className="object-cover w-full h-full"
                    />
                  </div>
                  
                  <div className="flex-1 min-w-0">
                    <Link className="text-base font-bold break-words text-white hover:cursor-pointer hover:text-blue-400" title={item.displayName} onClick={(e) => {
                      e.stopPropagation();
                      
                    }}
                    href={`/${item.itemType}/${encodeURIComponent(item.ttid.split(':')[0])}/${encodeURIComponent(item.displayName)}`}>
                      {item.displayName}
                    </Link>
                    <p className="text-xs text-zinc-400 truncate mt-0.5" title={item.filename || item.title}>
                      <span className="text-zinc-600 font-mono"></span>⚙️ {item.provider}
                    </p>
                    {item.itemType == "series" && (
                      <Link className="text-xs break-all text-zinc-400 truncate mt-0.5 hover:cursor-pointer hover:text-blue-400" title={item.episodeTitle} onClick={(e) => {
                        e.stopPropagation();
                      }}
                      href={`/${item.itemType}/${encodeURIComponent(item.ttid.split(':')[0])}/${encodeURIComponent(item.episodeTitle)}`}
                    >
                        <span className="text-zinc-600 font-mono"></span> {item.episodeTitle}
                      </Link>
                    )}
                    <p className="text-xs text-zinc-400 truncate mt-0.5" title={item.filename || item.title}>
                      <span className="text-zinc-600 break-all font-mono">File:</span> {item.filename || item.title || "Raw Stream Index Output"}
                    </p>
                    <p className="text-[10px] text-zinc-600 font-mono tracking-tight truncate mt-1">
                      HASH: {item.infoHash} | IDX: {item.fileIdx}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 sm:w-auto justify-end sm:border-0 pt-3 sm:pt-0">
                  <button
                    onClick={(e) => handleRemoveItem(e,item.infoHash, item.fileIdx, item.ttid)}
                    className="px-3 py-1.5 text-xs font-semibold text-zinc-400 hover:text-red-400 hover:bg-red-950/20 rounded-lg transition-colors cursor-pointer"
                  >
                    Remove
                  </button>
                  <input
                    type="checkbox"
                    defaultChecked={true}
                    onChange={handleCheckboxChange(item.infoHash, item.fileIdx, item.ttid)}
                    className="appearance-none w-5 h-5 flex-shrink-0 bg-zinc-800 border border-zinc-700 rounded focus:ring-green-500 focus:ring-2 hover:cursor-pointer transition-all relative checked:bg-green-600 flex items-center justify-center after:text-white after:text-xs after:font-bold checked:after:content-['✓']"
                  />
                  <div className="flex h-4 w-4"></div>
                </div>
              </div>
            ))}
            </div>
          </div>

        </>
      )}
          {/* --- BOTTOM TAB ACTION EXECUTIVE BAR --- */}
          {/* (serverStatus === "Downloading" || items.length > 0) &&  */}
        {!pageLoading && (
          <div className="mt-4 bg-zinc-900 border border-zinc-800 rounded-xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 shadow-xl">
            <div className="flex flex-col flex-1 min-w-0">
              <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Target Server Base Directory</span>
              <div className="flex items-center gap-2">
                <div className="flex gap-2 w-full items-center">
                {/* The Input Field */}
                <input
                  type="text"
                  readOnly
                  value={targetPath === "" ? "No target directory path chosen..." : targetPath}
                  className={`w-full bg-zinc-950 border rounded-lg px-3 py-2 text-xs outline-none transition-colors ${
                    targetPath === "" ? "text-zinc-600 border-zinc-800 italic" : "text-green-400 border-green-900/60 font-semibold"
                  }`}
                />

                {/* The Clear Button - Visible only if a path is selected */}
                {targetPath !== "" && (
                  <button
                    type="button"
                    onClick={() => setTargetPath("")} // Keeps state consistent with your null checks
                    className="px-3 py-2 bg-red-600 hover:bg-red-700 text-xs font-bold text-white rounded-lg whitespace-nowrap transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
                <button
                  onClick={async () => { setLoading(true); await openLocationSelectorModal(); setLoading(false); }}
                  className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-zinc-200 rounded-lg whitespace-nowrap transition-colors cursor-pointer"
                >
                  Choose Location
                </button>
              </div>
              <br />
              <div className="flex items-end justify-center pt-2 sm:pt-0">
                <button
                  onClick={handleBatchDownloadExecute}
                  disabled={(targetPath === "" && serverStatus !== "Downloading") || (checkedItems.size === 0 && serverStatus !== "Downloading")}
                  className={`w-full hover:cursor-pointer sm:w-auto px-6 py-3 ${serverStatus === "Completed" ? "bg-green-600 hover:bg-green-700" : serverStatus === "Downloading" ? "bg-red-600 hover:bg-red-700" : "bg-zinc-800"} disabled:bg-zinc-800 text-white disabled:text-zinc-600 font-bold text-sm rounded-xl disabled:cursor-not-allowed transition-all shadow-lg flex items-center justify-center gap-2`}
                >
                  {serverStatus === "Completed" ? `Start Batch Download (${checkedItems.size} items)` : serverStatus === "Downloading" ? "Cancel" : serverStatus === "Failed" ? "Retry Batch Download" : `Start Batch Download (${checkedItems.size} items)`}
                </button>
              </div>
                {(serverStatus === "Downloading") && (
                  <div className="pt-2 w-full transition-all">
                    <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="bg-green-500 h-full transition-all duration-300 ease-out"
                        style={{ width: `${serverProgress}%` }}
                      />
                    </div>
                    <div className="text-center text-sm text-zinc-400">
                      {(serverProgress).toFixed(2)}%
                    </div>
                  </div>
                )}
            </div>

          </div>
        )}

      {loading && <Loader />}

      {/* --- SELECTION DIALOGUE OVERLAY LAYER --- */}
      {isModalOpen && (
        <div onClick={() => {setIsModalOpen(false); setTemporarySelectedPath("")}} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-xl rounded-xl p-5 flex flex-col shadow-2xl max-h-[85vh] search-scrollbar">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-white">Select Server Target Destination</h3>
              <button 
                onClick={() =>{setIsModalOpen(false); setTemporarySelectedPath("")}} 
                className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-zinc-950 p-3 rounded-lg border border-zinc-800 space-y-1 max-h-[40vh]">
              <div 
                onClick={() => setTemporarySelectedPath("")}
                className={`flex items-center gap-2 py-1.5 px-2 rounded cursor-pointer transition-all font-semibold ${
                  temporarySelectedPath === "" ? "bg-green-600 text-white" : "hover:bg-zinc-800 text-zinc-200"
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
                    selectedPath={temporarySelectedPath}
                    onSelectPath={setTemporarySelectedPath}
                    onRefreshParent={loadRootFolders}
                    activeRefreshRef={activeRefreshRef}
                    expandedFolders={temporarySelectedPath.split("/").length > 0 ? temporarySelectedPath.split("/").slice(0, -1).join("/") : undefined}
                    exists={globalExists}
                    config={configuration}
                    opts={options}
                  />
                ))}
              </div>
            </div>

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
            <label className="text-xs text-zinc-400 mb-2">
              Selected Path: <span className="text-green-400 font-semibold">{`${temporarySelectedPath}`}</span>
            </label>
            <div className="flex justify-end gap-2 border-t border-zinc-800 pt-3">
              <button
                onClick={() => {setIsModalOpen(false); setTargetPath(temporarySelectedPath); setTemporarySelectedPath("");}}
                disabled={temporarySelectedPath === ""}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:bg-zinc-800 text-white disabled:text-zinc-600 font-bold text-xs rounded-lg disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                Confirm
              </button>
              <button
                onClick={() => {
                  setIsModalOpen(false);
                  setTemporarySelectedPath("");
                }}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {isCreateFolderModalOpen && (
        <div onClick={() => {setIsCreateFolderModalOpen(false); setTemporarySelectedPath("");}} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
            <div className="flex items-center justify-end border-b border-zinc-800 pb-3 mb-4">
              <button 
                onClick={() => {setIsCreateFolderModalOpen(false); setTemporarySelectedPath("")}} 
                className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>
            
            <div className="mb-4">
              <label className="block text-sm font-bold text-zinc-400 tracking-wider mb-1">Suggested folder for this/these item(s) doesn't exist. Do you want to create it before proceeding?</label>
              <div className="flex items-center text-sm font-bold bg-black tracking-wider p-1 mb-1 w-full">
                <span className="shrink-0 text-zinc-500 select-none">{folderRoot}</span>
                <input
                  aria-label="Folder path within media category"
                  className="min-w-0 flex-1 bg-transparent text-green-400 tracking-wider outline-none disabled:text-zinc-500"
                  value={editableFolderPath}
                  disabled={!configuration}
                  onChange={(e) => setTemporarySelectedPath(`${folderRoot}${e.target.value}`)}
                />
              </div>

            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={createFolderAndContinue}
                disabled={!configuration || !editableFolderPath.trim()}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 hover:cursor-pointer disabled:bg-zinc-800 text-white disabled:text-zinc-600 font-bold text-xs rounded-lg disabled:cursor-not-allowed transition-colors"
              >
                Yes
              </button>
              <button
                onClick={async () => {setIsCreateFolderModalOpen(false); setTemporarySelectedPath("");await openModal();}}
                className="px-4 py-2 bg-red-700 hover:bg-red-600 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
              >
                No
              </button>
              <button
                onClick={() => {setIsCreateFolderModalOpen(false); setTemporarySelectedPath("")}}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}