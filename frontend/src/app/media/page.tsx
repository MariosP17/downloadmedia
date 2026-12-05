"use client";

import { useEffect, useState,useRef } from "react";
import { toast } from "react-hot-toast";
import MediaExplorer from "./MediaExplorer";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { getApiUrl } from "../Actions/RestApiConfig";
import { parseSizeToBytes } from "../../../Props";


export type Config = {
  [key: string]: any;
};

export default function MediaExplorerPage() {
  const [loading, setLoading] = useState(true);
  const [usageStats, setUsageStats] = useState<{ total: string; used: string; usedStremio: string }>({ total: "0 B", used: "0 B", usedStremio: "0 B" });
  const [config, setConfig] = useState<Config>({});
  const [options, setOptions] = useState<{ [key: string]: any }[]>([]);

  useEffect(() => {
    fetchUsageStats();
    fetchConfig();
    fetchOptions();
  }, []);
  
  const fetchUsageStats = async () => {
    try {
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/getUsageStats`);
      if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch usage stats");
      const data = await res.json();
      setUsageStats(data);
    } catch (error) {
      console.error("Error fetching usage stats:", error);
      toast.error(`Failed to fetch usage stats. ${error}`);
    }
  };

  const fetchConfig = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/getConfiguration`);
      if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch config");
      const data = await res.json();
      setConfig(data);
    } catch (error) {
      console.error("Error fetching config:", error);
      toast.error(`Failed to fetch config. ${error}`);
    }
    finally {
      setLoading(false);
    }
  };

  const fetchOptions = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${await getApiUrl(window.location.hostname)}/getOptions`);
      if (!res.ok) throw new Error((await res.json()).error || "Failed to fetch options");
      const data = await res.json();
      setOptions(data || []);
    } catch (error) {
      console.error("Error fetching options:", error);
      toast.error(`Failed to fetch options. ${error}`);
    }
    finally {
      setLoading(false);
    }
  };


  const usagePercent = usageStats ? (() => {
    const totalBytes = parseSizeToBytes(usageStats.total);
    const usedBytes = parseSizeToBytes(usageStats.used);
    if (!totalBytes) return 0;
    return Math.max(0, Math.min(100, (usedBytes / totalBytes) * 100));
  })() : 0;

  return (
    <main className="min-h-screen bg-zinc-950 text-white p-6 sm:p-12">
      <div className="max-w-4xl mx-auto">

        <div className="flex items-end justify-end z-50 text-zinc-100 pb-4">
          <div className="flex items-center gap-3">
            {!loading && usageStats ? (
              <div className="flex items-center gap-3 rounded-xl py-2">
                <div className="flex flex-col text-left">
                  <span className="text-xs text-zinc-400"><AnimatedNumber value={Number(usageStats.used.split(' ')[0] || 0)} />{usageStats.used.split(' ')[1] || ''} /<span className="text-white"><AnimatedNumber value={Number(usageStats.total.split(' ')[0] || 0)} /> {usageStats.total.split(' ')[1] || ''}</span></span>
                </div>
                <div className="relative h-16 w-16">
                  <svg className="h-16 w-16 -rotate-90" viewBox="0 0 36 36">
                    <circle
                      cx="18"
                      cy="18"
                      r="15.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      className="text-zinc-800"
                    />
                    <circle
                      cx="18"
                      cy="18"
                      r="15.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray={`${usagePercent} ${100 - usagePercent}`}
                      className="text-green-500 transition-all duration-700 ease-out"
                      style={{ strokeDasharray: `${usagePercent} 100` }}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
                    <span className="text-[11px] text-zinc-400">
                      <AnimatedNumber value={Number(usagePercent)} />%
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div />
            )}
          </div>
        </div>
        {/* Main section */}
        <div>
          <MediaExplorer config={config} options={options} />
          {loading && (
                <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center">
                <span className="loader"></span>
                <span className="ml-4 text-lg">Loading...</span>
                </div>
            )}
        </div>
      </div>
    </main>
  );
}