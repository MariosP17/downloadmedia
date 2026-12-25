"use client"

import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { MediaType, formatFileSize, isVideoExtension, isSubtitleExtension } from "../../../Props";
import { API_URL } from "../Actions/ApiUrl";

type Language = {
    id: number;
    name: string;
    code: string;
};

type SelectedMediaFile = {
    file: File;
    language: string;
};

type AddMediaModalProps = {
    mediaType: MediaType | null;
    folder: string | null;
    refreshParent: () => Promise<void>;
    onClose: () => void;
};

export default function AddMediaModal({ mediaType, folder, refreshParent, onClose }: AddMediaModalProps) {
    const [loading, setLoading] = useState<boolean>(false);
    const [mediaData, setMediaData] = useState<{ name: string; year: number, seasons: string | null, episode: number | null, seasonFolder: string | null }>({ name: "", year: new Date().getFullYear(), seasons: null, episode: null, seasonFolder: null });
    const [selectedFiles, setSelectedFiles] = useState<SelectedMediaFile[]>([]);
    const [languages, setLanguages] = useState<Language[]>([]);
    const [loadingLanguages, setLoadingLanguages] = useState(true);
    const [isDragging, setIsDragging] = useState(false);
    const [generateMetadataAfterUpload, setGenerateMetadataAfterUpload] = useState<boolean>(true);

    useEffect(() => {
        const bodyOverflow = document.body.style.overflow;
        const rootOverflow = document.documentElement.style.overflow;
        const header = document.querySelector("#top-bar") as HTMLElement | null;
        const headerDisplay = header?.style.display;

        document.body.style.overflow = "hidden";
        document.documentElement.style.overflow = "hidden";
        if (header) header.style.display = "none";

        return () => {
            document.body.style.overflow = bodyOverflow;
            document.documentElement.style.overflow = rootOverflow;
            if (header) header.style.display = headerDisplay || "";
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        const fetchLanguages = async () => {
            try {
                const response = await fetch(`${await API_URL}/getLanguages`);
                const result: { success?: boolean; message?: string; data?: Language[] } = await response.json();
                if (!response.ok || result.success === false) {
                    throw new Error(result.message || "Failed to fetch languages");
                }
                if (!cancelled) {
                    setLanguages(result.data || []);
                }
            } catch (error) {
                if (!cancelled) {
                    console.error("Error fetching subtitle languages:", error);
                    toast.error(error instanceof Error ? error.message : "Failed to fetch languages");
                }
            } finally {
                if (!cancelled) {
                    setLoadingLanguages(false);
                }
            }
        };

        void fetchLanguages();
        return () => {
            cancelled = true;
        };
    }, []);

    const addFiles = (files: FileList | File[]) => {
        const incomingFiles = Array.from(files);
        let videoFiles = incomingFiles.filter((file) => {
            return isVideoExtension(file.name);
        });
        if (videoFiles.length > 1) {
            toast.error("Only one video file can be uploaded. Keeping the first video file and skipping the rest.");
            videoFiles = videoFiles.slice(0, 1);
        }
        const subtitleFiles = incomingFiles.filter((file) => {
            return isSubtitleExtension(file.name);
        });
        const allowedFiles = [...videoFiles, ...subtitleFiles];
        const rejectedFiles = incomingFiles.filter((file) => !isVideoExtension(file.name) && !isSubtitleExtension(file.name));
    
        if (allowedFiles.length > 0) {
          setSelectedFiles((currentFiles) => [
            ...currentFiles,
            ...allowedFiles.map((file) => ({ file, language: "" }))]);
        }
    
        if (rejectedFiles.length > 0) {
          toast.error(
            `Skipped unsupported file(s): ${rejectedFiles.map((file) => file.name).join(", ")}. Allowed: ${[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm",".srt", ".sub", ".ass", ".vtt"].join(", ")}`
          );
        }
      };
    
      const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        if (event.currentTarget.files) {
          addFiles(event.currentTarget.files);
        }
        event.currentTarget.value = "";
      };
    
      const handleDrop = (event: React.DragEvent<HTMLLabelElement>) => {
        event.preventDefault();
        setIsDragging(false);
        if (event.dataTransfer.files.length === 0) return;
        addFiles(event.dataTransfer.files);
      };

      const uploadSelectedFiles = async (
        apiUrl: string,
        targetFolderPath: string,
        files: SelectedMediaFile[],
        shouldGenerateMetadata: boolean,
        mediaType: MediaType = MediaType.movie
      ) => {
        const toastId = toast.loading("Uploading files... 0%");
        const formData = new FormData();
        files.forEach(({ file, language }) => {
            formData.append("files", file);
            if (isSubtitleExtension(file.name)) {
                formData.append("languages", language);
            }
        });
        formData.append("folderPath", targetFolderPath);
        formData.append("generateMetadataAfterUpload", shouldGenerateMetadata.toString());
        formData.append("mediaType", mediaType.toString());

        try {
            let lastReportedPercentage = 0;
            const xhr = await new Promise<XMLHttpRequest>((resolve, reject) => {
                const request = new XMLHttpRequest();
                request.open("POST", `${apiUrl}/uploadMedia`);
                request.responseType = "text";
                request.upload.addEventListener("progress", (event) => {
                    if (!event.lengthComputable) {
                        return;
                    }
                    const percentage = Math.round((event.loaded / event.total) * 100);
                    if (percentage !== lastReportedPercentage) {
                        lastReportedPercentage = percentage;
                        toast.loading(`Uploading files... ${percentage}%`, { id: toastId });
                    }
                });
                request.addEventListener("load", () => resolve(request));
                request.addEventListener("error", () => reject(new Error("Network error while uploading files")));
                request.addEventListener("abort", () => reject(new Error("File upload was cancelled")));
                request.send(formData);
            });
            let result: { error?: string; metadataJobId?: string | null };
            try {
                result = JSON.parse(xhr.responseText);
            } catch {
                throw new Error("The server returned an invalid upload response");
            }
            if (xhr.status < 200 || xhr.status >= 300) {
                throw new Error(result.error || "Failed to upload files");
            }

            try {
                await refreshParent();
            } catch (error) {
                console.error("Error refreshing items after upload:", error);
                toast.error("Upload complete, but the list could not be refreshed");
            }

            if (typeof result.metadataJobId === "string") {
                toast.loading("Upload complete. Generating metadata...", { id: toastId });
                while (true) {
                    await new Promise((resolve) => setTimeout(resolve, 2000));
                    const statusResponse = await fetch(`${apiUrl}/mediaMetadataStatus/${result.metadataJobId}`);
                    const status: { error?: string; status?: string } = await statusResponse.json();
                    if (!statusResponse.ok) {
                        throw new Error(status.error || "Failed to check metadata status");
                    }
                    if (status.status === "failed") {
                        throw new Error(status.error || "Metadata generation failed");
                    }
                    if (status.status === "completed") {
                        break;
                    }
                }
                toast.success("Upload and metadata generation complete", { id: toastId });
                try {
                    await refreshParent();
                } catch (error) {
                    console.error("Error refreshing items after metadata generation:", error);
                    toast.error("Metadata generated, but the list could not be refreshed");
                }
            } else {
                toast.success("Files uploaded successfully", { id: toastId });
            }
        } catch (error) {
            console.error("Error uploading files:", error);
            toast.error(error instanceof Error ? error.message : "Failed to upload files", { id: toastId });
        }
      };

      const addMovie = async () => {
        setLoading(true);
        const hasUnselectedSubtitle = selectedFiles.some(
            ({ file, language }) => isSubtitleExtension(file.name) && !language
        );  
        if (hasUnselectedSubtitle) {
            toast.error("Select a language for every subtitle");
            setLoading(false);
            return;
        }
        if (
            selectedFiles.some(({ file }) => isSubtitleExtension(file.name)) &&
            !selectedFiles.some(({ file }) => isVideoExtension(file.name))
        ) {
            toast.error("Select a video file to name the subtitles");
            setLoading(false);
            return;
        }
        if (mediaData.name.trim() === "" || (mediaData.year || 0) < 1800) {
            toast.error("Please provide a valid name and year for the movie.");
            setLoading(false);
            return;
        }

        try {
            const apiUrl = await API_URL;
            const response = await fetch(`${apiUrl}/addMedia`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: mediaData.name.trim(),
                    year: mediaData.year,
                    mediaType: MediaType.movie,
                }),
            });
            const result: { error?: string; folderPath?: string } = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Failed to add movie");
            }
            if (!result.folderPath) {
                throw new Error("The server did not return the movie folder path");
            }

            toast.success(`${mediaData.name.trim()} added successfully`);
            if (selectedFiles.length > 0) {
                void uploadSelectedFiles(
                    apiUrl,
                    result.folderPath,
                    selectedFiles,
                    generateMetadataAfterUpload,
                );
            }
            onClose();
            void refreshParent().catch((error) => {
                console.error("Error refreshing movies after adding:", error);
                toast.error("Movie added, but the list could not be refreshed");
            });
        } catch (error) {
            console.error("Error adding media:", error);
            toast.error(`Failed to add ${mediaData.name}: ${error instanceof Error ? error.message : "Unknown error"}`);
        } finally {
            setLoading(false);
        }
    }

    const addEpisode = async () => {
        setLoading(true);
        const hasUnselectedSubtitle = selectedFiles.some(
            ({ file, language }) => isSubtitleExtension(file.name) && !language
        );  
        if (hasUnselectedSubtitle) {
            toast.error("Select a language for every subtitle");
            setLoading(false);
            return;
        }
        if (
            selectedFiles.some(({ file }) => isSubtitleExtension(file.name)) &&
            !selectedFiles.some(({ file }) => isVideoExtension(file.name))
        ) {
            toast.error("Select a video file to name the subtitles");
            setLoading(false);
            return;
        }
        if ((mediaData.episode || 0) < 1) {
            toast.error("Please provide a valid episode number for the episode.");
            setLoading(false);
            return;
        }

        try {
            const apiUrl = await API_URL;
            const response = await fetch(`${apiUrl}/addMedia`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: folder?.split("/").slice(-2)[0],
                    year: mediaData.year,
                    mediaType: MediaType.episode,
                    episode: mediaData.episode,
                    seasonFolder: folder?.split("/").slice(-2).join("/") || null,
                }),
            });
            const result: { error?: string; folderPath?: string } = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Failed to add episode");
            }
            if (!result.folderPath) {
                throw new Error("The server did not return the episode folder path");
            }

            toast.success(`${mediaData.name.trim()} added successfully`);
            if (selectedFiles.length > 0) {
                void uploadSelectedFiles(
                    apiUrl,
                    result.folderPath,
                    selectedFiles,
                    generateMetadataAfterUpload,
                    MediaType.episode
                );
            }
            onClose();
            void refreshParent().catch((error) => {
                console.error("Error refreshing items after adding:", error);
                toast.error("Episode added, but the list could not be refreshed");
            });
        } catch (error) {
            console.error("Error adding media:", error);
            toast.error(`Failed to add ${mediaData.name}: ${error instanceof Error ? error.message : "Unknown error"}`);
        } finally {
            setLoading(false);
        }
    }

    const addSeries = async () => {
        setLoading(true);
        if (mediaData.name.trim() === "" || (mediaData.year || 0) < 1800) {
            toast.error("Please provide a valid name and year for the series.");
            setLoading(false);
            return;
        }

        try {
            const apiUrl = await API_URL;
            const response = await fetch(`${apiUrl}/addMedia`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: mediaData.name.trim(),
                    year: mediaData.year,
                    mediaType: MediaType.series,
                    seasons: mediaData.seasons,
                }),
            });
            const result: { error?: string; folderPath?: string } = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Failed to add series");
            }
            if (!result.folderPath) {
                throw new Error("The server did not return the series folder path");
            }

            toast.success(`${mediaData.name.trim()} added successfully with its seasons`);
            
            onClose();
            void refreshParent().catch((error) => {
                console.error("Error refreshing series after adding:", error);
                toast.error("Series added, but the list could not be refreshed");
            });
        } catch (error) {
            console.error("Error adding series:", error);
            toast.error(`Failed to add ${mediaData.name}: ${error instanceof Error ? error.message : "Unknown error"}`);
        } finally {
            setLoading(false);
        }
    }

    if (!mediaType || (mediaType !== MediaType.movie && mediaType !== MediaType.series && mediaType !== MediaType.episode)) {
        toast.error("Media type is required");
    }
    else if (mediaType === MediaType.movie) {
        return (
            <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80">
                <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 p-6 rounded-lg w-full max-w-md">
                    <h2 className="text-xl font-semibold mb-4 text-zinc-300">Add Movie</h2>
                    <label
                        htmlFor="movieName"
                        className="block mb-2 text-sm font-medium text-zinc-400"
                    >
                        Movie Name
                    </label>
                    <input id="movieName" value={mediaData.name} type="text" onChange={(e) => setMediaData({...mediaData, name: e.target.value})} className="w-full p-2 mb-4 rounded bg-zinc-800 text-white border border-zinc-700" />
                    <label
                        htmlFor="movieYear"
                        className="block mb-2 text-sm font-medium text-zinc-400"
                    >
                        Release Year
                    </label>
                    <input id="movieYear" value={mediaData.year} type="number" min={1800} onChange={(e) => setMediaData({...mediaData, year: parseInt(e.target.value) || 0})} className="w-full p-2 mb-4 rounded bg-zinc-800 text-white border border-zinc-700" />
                    {selectedFiles.length === 0 && (
                    <div>
                        <p className="mb-2 text-sm text-zinc-400">Optional: Upload a file</p>
                        <label
                        onDragOver={(event) => {
                            event.preventDefault();
                            setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={handleDrop}
                        className={`mb-4 flex min-h-48 cursor-pointer items-center justify-center rounded-lg border border-dashed p-4 text-center transition-colors ${
                            isDragging ? "border-blue-500 bg-zinc-800" : "border-zinc-700 hover:bg-zinc-800"
                        }`}
                        >
                        <input
                            type="file"
                            multiple
                            accept={[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm",".srt", ".sub", ".ass", ".vtt"].join(",")}
                            onChange={handleFileChange}
                            className="sr-only"
                        />
                        <span className="text-zinc-400">
                            Click or drag and drop to upload files
                            <span className="mt-2 block text-xs text-zinc-500">
                            Allowed: {[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm",".srt", ".sub", ".ass", ".vtt"].join(", ")}
                            </span>
                        </span>
                        </label>
                    </div>
                    )}

                    {selectedFiles.length > 0 && (
                    <div className="mb-4 max-h-48 space-y-2 overflow-y-auto search-scrollbar">
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-medium text-zinc-400">
                            Selected files ({selectedFiles.length})
                            </h3>
                            <button
                            type="button"
                            aria-label={`Remove all selected files`}
                            onClick={() =>
                                setSelectedFiles([])
                            }
                            className="shrink-0 mr-1.5 text-sm text-red-400 hover:text-red-300 cursor-pointer transition-colors"
                            >
                            Remove All
                            </button>
                        </div>
                        {selectedFiles.map(({ file, language }, index) => (
                        <div
                            key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                            className="flex min-w-0 items-center justify-between gap-3 rounded bg-zinc-800 px-3 py-2"
                        >
                            <div className="min-w-0">
                            <p className="truncate text-sm text-zinc-200" title={file.name}>
                                {file.name}
                            </p>
                            <p className="text-xs text-zinc-400">
                                {file.type || file.name.slice(file.name.lastIndexOf(".")).toLowerCase()} ·{" "}
                                {formatFileSize(file.size)}
                            </p>
                            {isSubtitleExtension(file.name) && (
                                <select
                                    value={language}
                                    onChange={(event) =>
                                        setSelectedFiles((currentFiles) =>
                                            currentFiles.map((selectedFile, fileIndex) =>
                                                fileIndex === index
                                                    ? { ...selectedFile, language: event.target.value }
                                                    : selectedFile
                                            )
                                        )
                                    }
                                    aria-label={`Language for ${file.name}`}
                                    className="mt-2 max-w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 [color-scheme:dark]"
                                    disabled={loadingLanguages || languages.length === 0}
                                >
                                    <option value="">
                                        {loadingLanguages ? "Loading languages..." : "Select language"}
                                    </option>
                                    {languages.map((option) => (
                                        <option key={option.id} value={option.code}>
                                            {option.name}
                                        </option>
                                    ))}
                                </select>
                            )}
                            </div>
                            <button
                            type="button"
                            aria-label={`Remove ${file.name}`}
                            onClick={() =>
                                setSelectedFiles((currentFiles) =>
                                currentFiles.filter((_, fileIndex) => fileIndex !== index)
                                )
                            }
                            className="shrink-0 text-sm text-red-400 hover:text-red-300 cursor-pointer transition-colors"
                            >
                            Remove
                            </button>
                        </div>
                        ))}
                        {selectedFiles.length > 0 && (
                            <div className="flex items-center justify-between">
                                <p className="text-sm text-zinc-400">
                                    Generate metadata after upload
                                </p>
                                <input
                                    type="checkbox"
                                    checked={generateMetadataAfterUpload}
                                    onChange={(e) => setGenerateMetadataAfterUpload(e.target.checked)}
                                    className="media-checkbox h-4 w-4"
                                />
                            </div>
                        )}
                    </div>
                    )}
                    <div className="flex justify-end space-x-2">
                        <button
                            onClick={onClose}
                            className="px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700 cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            disabled={
                                mediaData?.name.trim() === "" ||
                                (mediaData?.year || 0) < 1800 ||
                                loading ||
                                selectedFiles.some(({ file, language }) =>
                                    isSubtitleExtension(file.name) && !language
                                ) ||
                                (
                                    selectedFiles.some(({ file }) => isSubtitleExtension(file.name)) &&
                                    !selectedFiles.some(({ file }) => isVideoExtension(file.name))
                                )
                            }
                            onClick={addMovie}
                            className="px-4 py-2 bg-blue-600 text-white rounded enabled:hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                            Add
                        </button>
                    </div>
                </div>
            </div>
        );
    }
    else if (mediaType === MediaType.series) {
        return (
            <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80">
                <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 p-6 rounded-lg w-full max-w-md">
                    <h2 className="text-xl font-semibold mb-4 text-zinc-300">Add Series</h2>
                    <label
                        htmlFor="movieName"
                        className="block mb-2 text-sm font-medium text-zinc-400"
                    >
                        Series Name
                    </label>
                    <input id="movieName" value={mediaData.name} type="text" onChange={(e) => setMediaData({...mediaData, name: e.target.value})} className="w-full p-2 mb-4 rounded bg-zinc-800 text-white border border-zinc-700" />
                    <label
                        htmlFor="movieYear"
                        className="block mb-2 text-sm font-medium text-zinc-400"
                    >
                        Release Year
                    </label>
                    <input id="movieYear" value={mediaData.year} type="number" min={1800} onChange={(e) => setMediaData({...mediaData, year: parseInt(e.target.value) || 0})} className="w-full p-2 mb-4 rounded bg-zinc-800 text-white border border-zinc-700" />
                    <div className="mb-4">
                        <label
                            htmlFor="seriesSeasons"
                            className="block mb-2 text-sm font-medium text-zinc-400"
                        >
                            Pick seasons (comma separated, e.g., 1,2,3 or 1-3 for range)
                        </label>
                        <input
                            id="seriesSeasons"
                            type="text"
                            value={mediaData.seasons || ""}
                            onChange={(e) => {
                                const input = e.target.value;
                                setMediaData((prev) => ({ ...prev, seasons: input }));
                            }}
                            className="w-full p-2 rounded bg-zinc-800 text-white border border-zinc-700"
                            placeholder="e.g., 1,2,3 or 1-3"
                        />
                    </div>
                    <div className="flex justify-end gap-2 mt-4">
                        <button
                            onClick={onClose}
                            className="px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700 cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            disabled={
                                mediaData?.name.trim() === "" ||
                                (mediaData?.year || 0) < 1800 ||
                                mediaData?.seasons === null ||
                                mediaData?.seasons.trim() === "" ||
                                loading
                            }
                            onClick={addSeries}
                            className="px-4 py-2 bg-blue-600 text-white rounded enabled:hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                            Add
                        </button>
                    </div>
                </div>
            </div>
        );
    }
    else if (mediaType === MediaType.episode) {
        return (
            <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80">
                <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 p-6 rounded-lg w-full max-w-md">
                    <h2 className="text-xl font-semibold mb-4 text-zinc-300">Add Episode</h2>
                    <label
                        htmlFor="movieYear"
                        className="block mb-2 text-sm font-medium text-zinc-400"
                    >
                        Episode Number
                    </label>
                    <input id="movieYear" value={mediaData.episode || ""} type="number" min={1} max={9999} onChange={(e) => setMediaData({...mediaData, episode: parseInt(e.target.value) || 0})} className="w-full p-2 mb-4 rounded bg-zinc-800 text-white border border-zinc-700" />
                    {selectedFiles.length === 0 && (
                    <div>
                        <p className="mb-2 text-sm text-zinc-400">Optional: Upload a file</p>
                        <label
                        onDragOver={(event) => {
                            event.preventDefault();
                            setIsDragging(true);
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDrop={handleDrop}
                        className={`mb-4 flex min-h-48 cursor-pointer items-center justify-center rounded-lg border border-dashed p-4 text-center transition-colors ${
                            isDragging ? "border-blue-500 bg-zinc-800" : "border-zinc-700 hover:bg-zinc-800"
                        }`}
                        >
                        <input
                            type="file"
                            multiple
                            accept={[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm",".srt", ".sub", ".ass", ".vtt"].join(",")}
                            onChange={handleFileChange}
                            className="sr-only"
                        />
                        <span className="text-zinc-400">
                            Click or drag and drop to upload files
                            <span className="mt-2 block text-xs text-zinc-500">
                            Allowed: {[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm",".srt", ".sub", ".ass", ".vtt"].join(", ")}
                            </span>
                        </span>
                        </label>
                    </div>
                    )}

                    {selectedFiles.length > 0 && (
                    <div className="mb-4 max-h-48 space-y-2 overflow-y-auto search-scrollbar">
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-medium text-zinc-400">
                            Selected files ({selectedFiles.length})
                            </h3>
                            <button
                            type="button"
                            aria-label={`Remove all selected files`}
                            onClick={() =>
                                setSelectedFiles([])
                            }
                            className="shrink-0 mr-1.5 text-sm text-red-400 hover:text-red-300 cursor-pointer transition-colors"
                            >
                            Remove All
                            </button>
                        </div>
                        {selectedFiles.map(({ file, language }, index) => (
                        <div
                            key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                            className="flex min-w-0 items-center justify-between gap-3 rounded bg-zinc-800 px-3 py-2"
                        >
                            <div className="min-w-0">
                            <p className="truncate text-sm text-zinc-200" title={file.name}>
                                {file.name}
                            </p>
                            <p className="text-xs text-zinc-400">
                                {file.type || file.name.slice(file.name.lastIndexOf(".")).toLowerCase()} ·{" "}
                                {formatFileSize(file.size)}
                            </p>
                            {isSubtitleExtension(file.name) && (
                                <select
                                    value={language}
                                    onChange={(event) =>
                                        setSelectedFiles((currentFiles) =>
                                            currentFiles.map((selectedFile, fileIndex) =>
                                                fileIndex === index
                                                    ? { ...selectedFile, language: event.target.value }
                                                    : selectedFile
                                            )
                                        )
                                    }
                                    aria-label={`Language for ${file.name}`}
                                    className="mt-2 max-w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 [color-scheme:dark]"
                                    disabled={loadingLanguages || languages.length === 0}
                                >
                                    <option value="">
                                        {loadingLanguages ? "Loading languages..." : "Select language"}
                                    </option>
                                    {languages.map((option) => (
                                        <option key={option.id} value={option.code}>
                                            {option.name}
                                        </option>
                                    ))}
                                </select>
                            )}
                            </div>
                            <button
                            type="button"
                            aria-label={`Remove ${file.name}`}
                            onClick={() =>
                                setSelectedFiles((currentFiles) =>
                                currentFiles.filter((_, fileIndex) => fileIndex !== index)
                                )
                            }
                            className="shrink-0 text-sm text-red-400 hover:text-red-300 cursor-pointer transition-colors"
                            >
                            Remove
                            </button>
                        </div>
                        ))}
                        {selectedFiles.length > 0 && (
                            <div className="flex items-center justify-between">
                                <p className="text-sm text-zinc-400">
                                    Generate metadata after upload
                                </p>
                                <input
                                    type="checkbox"
                                    checked={generateMetadataAfterUpload}
                                    onChange={(e) => setGenerateMetadataAfterUpload(e.target.checked)}
                                    className="media-checkbox h-4 w-4"
                                />
                            </div>
                        )}
                    </div>
                    )}
                    <div className="flex justify-end space-x-2">
                        <button
                            onClick={onClose}
                            className="px-4 py-2 bg-gray-600 text-white rounded hover:bg-gray-700 cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            disabled={
                                (mediaData?.episode || 0) < 1 ||
                                loading ||
                                selectedFiles.some(({ file, language }) =>
                                    isSubtitleExtension(file.name) && !language
                                ) ||
                                (
                                    selectedFiles.some(({ file }) => isSubtitleExtension(file.name)) &&
                                    !selectedFiles.some(({ file }) => isVideoExtension(file.name))
                                )
                            }
                            onClick={addEpisode}
                            className="px-4 py-2 bg-blue-600 text-white rounded enabled:hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                            Add
                        </button>
                    </div>
                </div>
            </div>
        );
    }
}

