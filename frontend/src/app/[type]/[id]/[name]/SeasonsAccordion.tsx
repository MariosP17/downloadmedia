"use client";
import React, { useRef, useState, useEffect } from "react";
import FallbackImage from "../../../components/fallbackimg";
import { useRouter } from "next/navigation";
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react'
import { toast } from "react-hot-toast";
import { useSyncedLocalStorage } from "../../../Utils/useSyncedLocalStorage";
import CustomContextMenu from "../../../components/CustomContextMenu";
import { MediaType } from "../../../../../Props";
import { getApiUrl } from "../../../Actions/RestApiConfig";
import Link from "next/link";
import { SAVED_MEDIA_CHANNEL_NAME, SavedMediaEvent } from "../../../Utils/savedMediaEvents";
const basepath = process.env.NEXT_PUBLIC_BASE_PATH || "";

type Props = {
  seasons: any[];
  type: string;
  ttid: string;
  series_name: string;
  options: { [key: string]: any }; // Optional prop for additional options
  config: { [key: string]: any }; // Optional prop for additional configuration
  paramsOpenSeason?: string; // Optional prop to open a specific season initially
};

const SvgAddAllIcon = {
 "default": "M120-320v-80h280v80H120Zm0-160v-80h440v80H120Zm0-160v-80h440v80H120Zm520 480v-160H480v-80h160v-160h80v160h160v80H720v160h-80Z",
 "checked": "M120-320v-80h320v80H120Zm0-160v-80h480v80H120Zm0-160v-80h480v80H120Zm534 440L512-342l56-56 86 84 170-170 56 58-226 226Z"
};

export default function SeasonsAccordion({ seasons, type, ttid,series_name, options, config, paramsOpenSeason }: Props) {
  const [seasonsList, setSeasons] = useState<any[]>(seasons || []);
  const [openSeasonId, setOpenSeasonId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [openAddAllModal, setOpenAddAllModal] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [activeSeasonForModal, setActiveSeasonForModal] = useState<any | null>(null);
  const [bookmarks, setBookmarks] = useSyncedLocalStorage(`stream_bookmarks`, "[]");
  const [data, setData] = useState<{ [seasonId: string]: any[] }>({});
  const [loadingPercentage, setLoadingPercentage] = useState(0);
  const [svgPaths, setSvgPaths] = useState<{ [key: string]: string }>(() => {
    const initialPaths: { [key: string]: string } = {};
    
    // Guard clause in case seasons data hasn't arrived yet during initial mount
    if (seasonsList && Array.isArray(seasonsList)) {
      seasonsList.forEach((season) => {
        // SvgAddAllIcon.default can sometimes be a string (base64/url) 
        // or a React Component depending on your bundler config.
        // We string-coerce it just in case to match your type definition.
        initialPaths[String(season.id)] = String(SvgAddAllIcon.default);
      });
    }
    
    return initialPaths;
  });
  const [menu, setMenu] = useState<{
    isOpen: boolean;
    x: number;
    y: number;
    ep: any;
  }>({
    isOpen: false,
    x: 0,
    y: 0,
    ep: null
  });
  const router = useRouter();
  const pointerTypeRef = useRef('');

  const handleSavedMediaAdded = (event: MessageEvent<SavedMediaEvent>) => {
    if (event.data.action !== "saved-media-added") return;
    const { ttid } = event.data;
    if (!ttid) return;
    setSeasons((prevSeasons => prevSeasons.map((s:any) => {
      if (s.number == ttid.split(':')[1]) {
        return {
          ...s,
          episodes: s.episodes.map((e:any) => {
            if (e.id === ttid) {
              return { ...e, isInSaved: true };
            }
            return e;
          })
        };
      }
      return s;
    })));
  };

  const handleSavedMediaDeleted = (event: MessageEvent<SavedMediaEvent>) => {
  if (event.data.action !== "saved-media-deleted") return;
  const { ttid } = event.data;
  if (!ttid) return;
    setSeasons((prevSeasons => prevSeasons.map((s:any) => {
      if (s.number == ttid.split(':')[1]) {
        return {
          ...s,
          episodes: s.episodes.map((e:any) => {
            if (e.id === ttid) {
              return { ...e, isInSaved: false };
            }
            return e;
          })
        };
      }
      return s;
    })));

  };

  const handleSavedMediaDeletedAll = () => {
    seasonsList.forEach((s) => {
      s.episodes.forEach((e: any) => {
        if (e.isInSaved) {
          e.isInSaved = false;
        }
      });
    });
  };


  // 1. On mount: Hydrate open selection from sessionStorage safely
  useEffect(() => {
    // Generate a unique storage key tied to this show's type / first season ID if available
    const storageKey = `accordion_open_season_${ttid}`;
    const savedId = sessionStorage.getItem(storageKey);
    if (savedId) {
      setOpenSeasonId(savedId);
    }
    const channel = new BroadcastChannel(SAVED_MEDIA_CHANNEL_NAME);
    const handleSavedMediaEvent = (event: MessageEvent<SavedMediaEvent>) => {
      if (event.data.action === "saved-media-added") {
        handleSavedMediaAdded(event);
      } else if (event.data.action === "saved-media-deleted") {
        handleSavedMediaDeleted(event);
      } else {
        handleSavedMediaDeletedAll();
      }
    };
    channel.addEventListener('message', handleSavedMediaEvent);

    return () => {
      channel.removeEventListener('message', handleSavedMediaEvent);
      channel.close();
    };
  }, [seasonsList, type]);

  useEffect(() => {
    if (paramsOpenSeason) {
      setOpenSeasonId(paramsOpenSeason);
    }
    const element = document.getElementById(`season-content-${paramsOpenSeason}`);
    if (element) {
      setTimeout(() => {
        element.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 400);
    }
  }, [paramsOpenSeason]);

  useEffect(() => {
    if (openAddAllModal) {
      // Disable background scrolling
      document.body.style.overflow = 'hidden';
    } else {
      // Re-enable background scrolling
      document.body.style.overflow = 'unset';
    }

    // Cleanup function in case the component unmounts while a modal is open
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [openAddAllModal]);

  const addAllEpisodesToBatch = async (key: string) => {
  const toastId = toast.loading(<span>Adding all episodes to batch...</span>);
  const [seasonid,hash,ttid,episodesNum] = key.split(",");
  let episodesadded = 0;
  let infoMessage = "";
  for (let i = 1; i <= parseInt(episodesNum); i++) {
    try {
      const response = await fetch(`https://torrentio.strem.fun/stream/series/${decodeURIComponent(ttid)}:${seasonid}:${i}.json`);
      if (!response.ok) {
        toast.error(`Failed to fetch episode ${i} of season ${seasonid}.`, { id: toastId });
        continue; // Skip to the next episode if this one fails
      }
      const result = await response.json();
      const stream = result.streams.find((stream: any) => stream.infoHash === hash);
      if (!stream) {
        // If no matching stream is found, log a warning and continue to the next episode
        continue;
      }
      const freshBookmarks = JSON.parse(localStorage.getItem("stream_bookmarks") || "[]");
      const bookmarkStream = { infoHash: stream.infoHash, fileIdx: stream.fileIdx, ttid: encodeURIComponent(decodeURIComponent(ttid)+":"+seasonid+":"+i),type: "series", filename: stream.behaviorHints?.filename || "Raw Output Stream", provider: stream.title.match(/⚙️\s*([^\n]+)/)?.[1] ?? "-"};
      if (freshBookmarks.some((b: any) => b.infoHash === bookmarkStream.infoHash && b.fileIdx === bookmarkStream.fileIdx && b.ttid === bookmarkStream.ttid && b.type === bookmarkStream.type && b.filename === bookmarkStream.filename && b.provider === bookmarkStream.provider)) {
        // If the episode is already bookmarked, skip to the next one
        infoMessage = `\nSome episodes were already bookmarked and were skipped.`;
        continue;
      }
      const updatedBookmarks = [...freshBookmarks, bookmarkStream];
      setBookmarks(JSON.stringify(updatedBookmarks));
      toast.loading(`Episode ${i} added to batch!`, { id: toastId });
      episodesadded++;
      } catch (error) {
        console.error("Error adding all episodes to batch:", error);
        toast.error("Error adding episode to batch!", { id: toastId });
      }
    }
    if (episodesadded == parseInt(episodesNum)) {
      toast.success(<div>{episodesadded} episodes added to batch!<br/><Link href="/batch-download" className="text-blue-500 underline" onClick={() => {toast.dismiss(toastId)}}>View Bookmarks</Link></div>, { id: toastId });
      setSvgPaths((prev) => ({
        ...prev,
        [seasonid]: SvgAddAllIcon.checked
      }));
    }
    else 
    {
        toast(<div>{episodesadded} episodes added to batch.{infoMessage}<br/><Link href="/batch-download" className="text-blue-500 underline" onClick={() => {toast.dismiss(toastId)}}>View Bookmarks</Link></div>, {
          id: toastId,
          icon: (<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="#5a96ce"><path d="M444-288h72v-240h-72v240Zm61.5-322.29q10.5-10.29 10.5-25.5t-10.29-25.71q-10.29-10.5-25.5-10.5t-25.71 10.29q-10.5 10.29-10.5 25.5t10.29 25.71q10.29 10.5 25.5 10.5t25.71-10.29ZM480.28-96Q401-96 331-126t-122.5-82.5Q156-261 126-330.96t-30-149.5Q96-560 126-629.5q30-69.5 82.5-122T330.96-834q69.96-30 149.5-30t149.04 30q69.5 30 122 82.5T834-629.28q30 69.73 30 149Q864-401 834-331t-82.5 122.5Q699-156 629.28-126q-69.73 30-149 30Z"/></svg>),
        });
    }
    setOpenAddAllModal(false);
    setActiveSeasonForModal(null);
  };
  // 3. Handle state shifts and save configurations straight to local cache arrays
  const toggle = (id: string) => {
    const storageKey = `accordion_open_season_${ttid}`;
    
    setOpenSeasonId((prev) => {
      const nextState = prev === id ? null : id;
      if (nextState === null) {
        sessionStorage.removeItem(storageKey);
      } else {
        sessionStorage.setItem(storageKey, nextState);
      }
      return nextState;
    });
  };

  const setDataForSeason = async (season : any) => {
    const seasonId = String(season.id);
    if (data[seasonId] && Array.isArray(data[seasonId]) && data[seasonId].length > 0 && data[seasonId][0] !== false) {
      // Data for this season is already fetched and cached
      return;
    }
    let hadErrors = false;
    const unifiedStreams : any[] = [];

    // 1. Keep a map to count how many episodes each infoHash appears in
    const hashCountMap = new Map<string, number>();

    // 2. Keep a dictionary to store the stream objects so we can retrieve them later
    const streamObjects = new Map<string, any>();
    const totalEpisodes = season.episodes.length;
    let notFoundEpisodes = 0;
    setLoadingPercentage(0); // Reset loading percentage at the start
    const episodeIndices = Array.from({ length: totalEpisodes }, (_, idx) => idx + 1);
    let completedCount = 0;
    if (totalEpisodes >= (options["batchSizeThreshold"] || 50)) {
      const BATCH_SIZE = options["batchSize"] || 5; // (lower = safer)

      for (let i = 0; i < episodeIndices.length; i += BATCH_SIZE) {
        // Isolate a small chunk of episodes (e.g., episodes 1 to 5)
        const batch = episodeIndices.slice(i, i + BATCH_SIZE);

        // Execute this batch concurrently and wait for it to complete before moving to the next chunk
        await Promise.all(
          batch.map(async (episodeNum) => {
            let seasontorrenturl = "";
            try {
              const dummyVideoId = season.episodes.find(
                (e: any) => e.season === season.number && e.number === episodeNum
              )?.id;
              
              if (!dummyVideoId) return;

              seasontorrenturl = `https://torrentio.strem.fun/stream/series/${dummyVideoId}.json`;
              const res = await fetch(seasontorrenturl);
              
              if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
              
              const json = await res.json();
              
              if (json && Array.isArray(json.streams)) {
                if (json.streams.length === 0) {
                  notFoundEpisodes++;
                  return;
                }

                const uniqueHashesInEpisode = new Set<string>();

                for (const stream of json.streams) {
                  if (stream.infoHash) {
                    uniqueHashesInEpisode.add(stream.infoHash);
                    if (!streamObjects.has(stream.infoHash)) {
                      streamObjects.set(stream.infoHash, stream);
                    }
                  }
                }

                for (const hash of uniqueHashesInEpisode) {
                  hashCountMap.set(hash, (hashCountMap.get(hash) || 0) + 1);
                }
              }
            } catch (e) {
              console.error(`Failed to fetch series streams from ${seasontorrenturl}:`, e);
            } finally {
              // Keeps progress reporting working perfectly within the chunk layers
              completedCount++;
              setLoadingPercentage(Math.round((completedCount / totalEpisodes) * 100));
            }
          })
        );

        // Optional: Add a brief 200ms breathing window between batches to appease Torrentio's firewall
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    else {
      // 2. Dispatch all fetch execution threads concurrently
      await Promise.all(
        episodeIndices.map(async (i) => {
          let seasontorrenturl = "";
          try {
            const dummyVideoId = season.episodes.find(
              (e: any) => e.season === season.number && e.number === i
            )?.id;
            
            if (!dummyVideoId) return; // Acts like 'continue' inside a map function

            seasontorrenturl = `https://torrentio.strem.fun/stream/series/${dummyVideoId}.json`;
            const res = await fetch(seasontorrenturl);
            if (!res.ok) 
            {
              hadErrors = true;
            }
            
            const json = await res.json();
            
            if (json && Array.isArray(json.streams)) {
              if (json.streams.length === 0) {
                notFoundEpisodes++; // Note: If multiple components edit this concurrently, it's fine in JS thread runtime
                return;
              }

              const uniqueHashesInEpisode = new Set<string>();

              for (const stream of json.streams) {
                if (stream.infoHash) {
                  uniqueHashesInEpisode.add(stream.infoHash);
                  if (!streamObjects.has(stream.infoHash)) {
                    streamObjects.set(stream.infoHash, stream);
                  }
                }
              }

              for (const hash of uniqueHashesInEpisode) {
                hashCountMap.set(hash, (hashCountMap.get(hash) || 0) + 1);
              }
            }
          } catch (e) {
            console.error(`Failed to fetch series streams from ${seasontorrenturl}:`, e);
            hadErrors = true;
          } finally {
            // 3. Thread-safe progress tracking updater 
            completedCount++;
            setLoadingPercentage(Math.round((completedCount / totalEpisodes) * 100));
          }
        })
      );
    }

    // 3. After the loop, find hashes whose count matches totalEpisodes exactly
    for (const [hash, count] of hashCountMap.entries()) {
      if (count === totalEpisodes - notFoundEpisodes) {
        unifiedStreams.push(streamObjects.get(hash));
      }
    }


    setData((prevData) => ({
      ...prevData,
      [seasonId]: hadErrors ? [false] : unifiedStreams,
    }));
  };

  const ShowBasicData = (stream: any,object: boolean = false) => {
    if (!stream) return "Select an option";
    const provider = stream.title.match(/⚙️\s*([^\n]+)/)?.[1] ?? "-";
    const size = stream.title.match(/💾\s*([\d.,]+\s*(?:GB|MB|KB|B))/i)?.[1] ?? (stream.fileSize || "-");
    const roundedSize = size.replace(/([\d.,]+)/, (match : any) => {
      const num = parseFloat(match.replace(/,/g, ''));
      if (isNaN(num)) return match;

      let rounded;
      
      if (num < 100) {
        // For numbers under 100
        rounded = Math.round(num * 2) / 2;
      } else {
        // For larger numbers (like 401, 445, 472), round to the nearest 50 
        rounded = Math.round(num / 50) * 50;
      }
      
      return rounded.toLocaleString();
    });
    if (!object) {
      return `${stream.name}-${provider} (≈${roundedSize})`;
    }
    return {hash: stream.infoHash, name: stream.name, provider: provider, Size: "≈" + roundedSize};
  }

  const handleOpenMenu = async (e: React.MouseEvent, ep: any) => {
    if (pointerTypeRef.current !== 'mouse') return; // Only trigger for mouse events
      e.preventDefault();
      e.stopPropagation();
      
      setMenu({
        isOpen: true,
        x: e.clientX,
        y: e.clientY,
        ep: {
          ...ep,
          series_name: series_name,
        }
      });
    };

    const handlePointerDown = (e: any) => {
    // e.pointerType will be 'mouse', 'touch', or 'pen'
      pointerTypeRef.current = e.pointerType;
    };

  return (
  <div className="space-y-8">
    {/* 1. THE SEASONS LOOP (Clean & Free of Modal DOM Bloat) */}
    {seasonsList.map((season, idx) => {
      const isOpen = openSeasonId === String(season.id);
      return (
        <section id={`season-content-${season.id}`}
          key={season.id}
          onClick={() => toggle(String(season.id))}
          className="relative bg-zinc-900 rounded-xl p-4 hover:bg-zinc-800 transition-colors cursor-pointer"
          style={{ padding: 40 }}
        > 
          <div className="justify-between flex items-center mb-4">
            <button
              type="button"
              className="cursor-pointer hover:bg-zinc-600 active:bg-zinc-700/60 p-1.5 rounded-md transition-colors select-none group focus:outline-none"
              onClick={(e) => {
                e.stopPropagation();
                setDataForSeason(season); // Fetch and set data for the selected season
                // Pass the whole season object (or just season.id) to your state
                setActiveSeasonForModal(season); 
                setOpenAddAllModal(true);
              }}
              title="Add all episodes of this season to batch"
            >
              <svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="#FFFFFF"><path d={svgPaths[season.id]}/></svg>
            </button>
            <div className="text-zinc-400 text-sm">
              {season.episodes.length} {season.episodes.length === 1 ? "episode" : "episodes"}
            </div>
          </div>
          <h2 className="text-xl font-semibold mb-3 text-center">{season.name}</h2>

          <div
            style={{ display: 'grid', gridTemplateRows: isOpen ? '1fr' : '0fr', transition: 'grid-template-rows 300ms ease-in-out' }}
          >
            <div className="overflow-hidden">
              <div className="grid grid-cols-2 md:grid-cols-6 gap-4 mb-4">
                {(season.episodes || []).map((ep: any) => {
                  const eid = ep.id ?? ep._id ?? ep.imdb_id ?? ep.tvdb_id ?? ep.name ?? ep.title;
                  const ename = ep.name ?? ep.title ?? `Episode ${ep.episode ?? ep.number ?? ""}`;
                  return (
                    <div key={eid} className="flex flex-col items-center">
                      <Link href={`/series/${encodeURIComponent(ep.id)}/${encodeURIComponent(ename)}`}>
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          // setLoading(true);
                          // router.push(`/series/${encodeURIComponent(ep.id)}/${encodeURIComponent(ename)}`);
                        }}
                        onPointerDown={handlePointerDown}
                        onContextMenu={(e) => handleOpenMenu(e, ep)}
                        className="rounded-lg overflow-hidden transition-transform transform hover:scale-105 duration-200 cursor-pointer"
                      > 
                        <div className="relative">
                          <FallbackImage src={ep.thumbnail || ep.poster || ep.cover || `${basepath}/no-poster-16-9.jpg`} fallback={`${basepath}/no-poster-16-9.jpg`} alt={ename} />
                          <img src={ `${basepath}/bookmarked.svg` } className={`absolute top-1 right-1 w-5 h-5 ${ep.isInSaved ? 'opacity-100' : 'opacity-0'} transition-opacity duration-200`} />
                          <img src={ `${basepath}/downloaded.svg` } alt="Context Menu" className={`absolute top-2 left-2 w-6 h-6  ${ep.isInDownloaded ? 'opacity-100' : 'opacity-0'} transition-opacity` } />
                        </div>
                      </div>
                      </Link>
                      <p className="mt-2 text-sm font-medium"><span className="text-zinc-500">S{season.number.toString().padStart(2, '0')}E{ep.episode?.toString().padStart(2, '0') ?? ep.number?.toString().padStart(2, '0') ?? ""}</span> {ename}</p>
                      {(ep.description || ep.overview) && <p className="mt-1 text-xs text-zinc-400">{ep.description || ep.overview}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="absolute left-1/2 -translate-x-1/2 bottom-4 text-white rounded-full w-10 h-10 flex items-center justify-center shadow pointer-events-none">
            <svg className={`w-5 h-5 transition-transform duration-200 ${isOpen ? "rotate-180" : "rotate-0"}`} viewBox="0 0 20 20" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
              <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.21 8.29a.75.75 0 01.02-1.08z" clipRule="evenodd" />
            </svg>
          </div>
        </section>
      );
    })}

    {/* 2. THE MODAL (Moved completely outside the loop) */}
    {openAddAllModal && activeSeasonForModal && activeSeasonForModal.id && (
      <div onClick={(e) => {setOpenAddAllModal(false); setActiveSeasonForModal(null); }} className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-md [backdrop-filter:blur(8px)]">
        <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-xl rounded-xl p-5 flex flex-col shadow-2xl max-h-[85vh] search-scrollbar">
          
          {/* Header */}
          <div className="flex items-center justify-between border-b border-zinc-800 pb-3 mb-4">
            <h3 className="text-base font-bold text-white">Select Stream Target ({seasonsList.find((s) => s.id === activeSeasonForModal.id)?.name})</h3>
            <button 
              onClick={() => { setOpenAddAllModal(false); setActiveSeasonForModal(null); }} 
              className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
            >
              ✕
            </button>
          </div>

          {/* FIXED Body Wrapper: Boosted max-height & added grid centering styles */}
          <div className="flex-1 bg-zinc-950 p-6 rounded-lg border border-zinc-800 max-h-[60vh] flex flex-col items-center justify-center ">
            
            {/* Dropdown Container Element */}
            <div className="w-full max-w-s flex flex-col gap-1.5 mx-auto">
              <label className="text-zinc-400 text-xs font-medium pl-1">Stream</label>

              <Menu as={"div" as React.ElementType} className="relative inline-block text-left w-full">
                {/* Trigger Button */}
                <MenuButton onClick={() => {
                    if (data[activeSeasonForModal.id]?.length === 1 && data[activeSeasonForModal.id][0] === false) {
                      setData(prevData => ({
                        ...prevData,
                        [activeSeasonForModal.id]: undefined
                      }));
                      setDataForSeason(activeSeasonForModal)}}
                    } 
                      className="w-full inline-flex justify-between items-center gap-x-1.5 rounded-lg bg-zinc-900 border border-zinc-800 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-zinc-800/80 transition-colors focus:outline-none focus:border-green-600 cursor-pointer">
                    
                  <span>{selectedHash?.split(",")[0] === activeSeasonForModal.id ? ShowBasicData(data[activeSeasonForModal.id]?.find((s: any) => s.infoHash === selectedHash?.split(",")[1])).toString() : "Select an option"}</span>
                  <svg className="h-4 w-4 text-zinc-400" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.168l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z" clipRule="evenodd" />
                  </svg>
                </MenuButton>

                {/* Dropdown Menu Items */}
                <MenuItems
                  transition
                  className="absolute left-0 z-50 mt-1 w-full origin-top-left rounded-lg bg-zinc-900 border border-zinc-800 shadow-xl focus:outline-none py-1 max-h-48 overflow-y-auto search-scrollbar transition ease-out duration-100 data-[closed]:scale-95 data-[closed]:opacity-0"
                >
                  {data[activeSeasonForModal.id] == undefined && (
                    <div className="p-4">
                      <div className="animate-pulse">
                        <div className="h-4 bg-zinc-800 rounded mb-2 w-3/4" />
                        <div className="h-10 bg-zinc-800 rounded mb-2" />
                        <div className="h-10 bg-zinc-800 rounded mb-2" />
                        <p className="text-zinc-400 text-sm mt-2">Fetching streams for this season... {loadingPercentage}%</p>
                      </div>
                    </div>
                  )}
                  {data[activeSeasonForModal.id]?.length === 0 && (
                    <div className="p-4 text-zinc-400 text-sm">
                      No streams available for this season that contain all episodes.
                    </div>
                  )}
                  {data[activeSeasonForModal.id]?.length ==1 && (data[activeSeasonForModal.id])[0] == false && (
                    <div className="p-4 text-zinc-400 text-sm">
                      An error occurred while fetching streams for this season. Please try again after a while.
                    </div>
                  )}
                  {data[activeSeasonForModal.id]?.length > 0 && (data[activeSeasonForModal.id])[0] !== false && data[activeSeasonForModal.id]?.map((stream: any) => (ShowBasicData(stream, true))).map((item: any) => (
                    <MenuItem key={item.hash}>
                      <button
                        type="button"
                        onClick={() => setSelectedHash(`${activeSeasonForModal.id},${item.hash}`)}
                        className={`w-full text-left px-4 py-2 text-sm transition-colors cursor-pointer block
                          ${selectedHash?.split(",")[0] === activeSeasonForModal.id && selectedHash?.split(",")[1] === item.hash 
                            ? "bg-green-600 text-white font-semibold" 
                            : "text-zinc-300 data-[focus]:bg-zinc-800 data-[focus]:text-white"
                          }`}
                      >
                        {item.name} - {item.provider} ({item.Size})
                      </button>
                    </MenuItem>
                  ))}
                </MenuItems>
              </Menu>
            </div>

          </div>

          {/* Footer Controls */}
          <div className="flex justify-end gap-2 pt-4">
            <button
              onClick={() => { setOpenAddAllModal(false); setActiveSeasonForModal(null); }}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-xs font-bold text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={() =>addAllEpisodesToBatch((selectedHash || "")+","+ttid+","+seasonsList.find((s) => s.id === activeSeasonForModal.id)?.episodes.length)}
              disabled={selectedHash === "" || selectedHash === null || selectedHash.split(",")[0] != activeSeasonForModal.id || selectedHash.split(",")[1] === undefined}
              className="px-4 py-2 bg-green-600 hover:bg-green-700 hover:cursor-pointer disabled:bg-zinc-800 text-white disabled:text-zinc-600 font-bold text-xs rounded-lg disabled:cursor-not-allowed transition-colors"
            >
              Add All Episodes to Batch
            </button>
          </div>

        </div>
      </div>
    )}
    {menu.isOpen && <CustomContextMenu x={menu.x} y={menu.y} media={menu.ep} type={MediaType.series} CloseMenu={() => setMenu({isOpen: false, x: 0, y: 0, ep: null})} isInSaved={menu.ep.isInSaved} ChangeMediaSavedStatus={(ttid, status, season) => { setSeasons((prev:any) => prev.map((s:any) => s.number == season ? {...s, episodes: s.episodes.map((e:any) => e.id === ttid ? {...e, isInSaved: status} : e)} : s)) }} />}
    {/* 3. GLOBAL LOADING OVERLAY */}
    {loading && (
      <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center">
        <span className="loader"></span>
        <span className="ml-4 text-lg">Loading...</span>
      </div>
    )}
  </div>
  );
}