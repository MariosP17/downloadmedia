"use client";

import { useEffect, useState } from "react";
import { getApiUrl } from "../Actions/RestApiConfig";
import { toast } from "react-hot-toast";
import { parseSizeToBytes } from "../../../Props";

interface BreadcrumbProps {
    folderPath: string;
    config: { [key: string]: any };
    onChangeFolder: (folderPath: string) => void;
}

export default function Breadcrumb({ folderPath, config, onChangeFolder }: BreadcrumbProps) {
    const [breadcrumbs, setBreadcrumbs] = useState<string[]>([]);
    const [selectedPath, setSelectedPath] = useState<string | null>(null);

    useEffect(() => {
        const hiddenPaths = [config?.TVShowsFolder, config?.MoviesFolder] + config?.TVShowsFolder.split("/") + config?.MoviesFolder.split("/");
        const parts = folderPath.split("/").filter(Boolean);
        const paths: string[] = [];
        let currentPath = "";
        for (const part of parts) {
            currentPath += `/${part}`;
            if (!hiddenPaths.includes(currentPath)) {
                paths.push(currentPath);
            }
        }
        setBreadcrumbs(paths);
        setSelectedPath(paths[paths.length - 1] || null);
    }, [folderPath]);

    function changeFolder (path: string) : string | undefined {
        if (path !== selectedPath) {
            setSelectedPath(path);
            onChangeFolder(path);
            return path;
        }
    }

    return (
        <div className="flex items-center text-sm text-zinc-400">
            {breadcrumbs.map((path, index) => (
                <span key={path} className="items-center">
                    <button
                        onClick={() => {setSelectedPath(path); changeFolder(path);}}
                        className={`hover:text-zinc-200 cursor-pointer ${selectedPath === path ? "font-bold text-zinc-200" : ""}`}
                    >
                        {path.split("/").pop()}
                    </button>
                    {index < breadcrumbs.length - 1 && <span className="mx-1">/</span>}
                </span>
            ))}
        </div>
    );
}