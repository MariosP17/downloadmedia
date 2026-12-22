"use client";

import { API_URL } from "../Actions/ApiUrl";
import { useState } from "react";
import { toast } from "react-hot-toast";
import { isVideoExtension, formatFileSize } from "../../../Props";


interface ReplaceVideoModalProps {
    fullPath: string;
    onClose: () => void;
    toggleIsReplacing: (isReplacing: boolean) => void;
    refreshParent: () => Promise<void>;
}

export default function ReplaceVideoModal({ fullPath, toggleIsReplacing, onClose, refreshParent }: ReplaceVideoModalProps) {
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [isDragging, setIsDragging] = useState(false);

    const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        if (event.currentTarget.files) {
          addFiles(event.currentTarget.files);
        }
        event.currentTarget.value = "";
      };

    const handleReplaceVideo = async (event: React.MouseEvent<HTMLButtonElement>) => {
        toggleIsReplacing(true);
        const toastId = toast.loading("Replacing video...");
        if (!selectedFile) {
            toast.error("No file selected", { id: toastId });
            return;
        }

        const formData = new FormData();
        formData.append("file", selectedFile);
        formData.append("fullPath", fullPath);

        try {
            const api_url = await API_URL;
            const response = await fetch(`${api_url}/replaceVideo`, {
                method: "POST",
                body: formData,
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to replace video");
            }

            await refreshParent();
            onClose();
            toast.success("Video replaced successfully!", { id: toastId });
        } catch (error) {
            console.error("Error replacing video:", error);
            toast.error(`Error replacing video: ${error}`, { id: toastId });
        } finally {
            toggleIsReplacing(false);
        }
    };

    const addFiles = (files: FileList | File[]) => {
            const incomingFiles = Array.from(files);
            let videoFiles = incomingFiles.filter((file) => {
                return isVideoExtension(file.name);
            });
            if (videoFiles.length > 1) {
                toast.error("Only one video file can be uploaded. Keeping the first video file and skipping the rest.");
                videoFiles = videoFiles.slice(0, 1);
            }
            const allowedFiles = [...videoFiles];
            const rejectedFiles = incomingFiles.filter((file) => !isVideoExtension(file.name) );
        
            if (allowedFiles.length > 0) {
              setSelectedFile(allowedFiles[0]);
            }
        
            if (rejectedFiles.length > 0) {
              toast.error(
                `Skipped unsupported file(s): ${rejectedFiles.map((file) => file.name).join(", ")}. Allowed: ${[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm"].join(", ")}`
              );
            }
          };

          const handleDrop = (event: React.DragEvent<HTMLLabelElement>) => {
        event.preventDefault();
        setIsDragging(false);
        if (event.dataTransfer.files.length === 0) return;
        addFiles(event.dataTransfer.files);
      };
        

    return (
        <div onClick={onClose} className="fixed inset-0 flex items-center justify-center bg-black/80 z-50">
            <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 p-6 rounded-lg shadow-lg w-96">
                <h2 className="text-xl font-semibold mb-4 text-zinc-400">Replace Video</h2>
                <p className="mb-4 text-zinc-400">Select a new video file to replace the existing one.</p>

                {!selectedFile && (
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
                        accept={[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm"].join(",")}
                        onChange={handleFileChange}
                        className="sr-only"
                    />
                    <span className="text-zinc-400">
                        Click or drag and drop to upload files
                        <span className="mt-2 block text-xs text-zinc-500">
                        Allowed: {[".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm"].join(", ")}
                        </span>
                    </span>
                    </label>
                </div>
                )}

                {selectedFile && (
                <div className="mb-4 max-h-48 space-y-2 overflow-y-auto search-scrollbar">
                    <h3 className="text-sm font-medium text-zinc-400">
                    Selected file
                    </h3>
                    <div
                        key={`${selectedFile.name}-${selectedFile.size}-${selectedFile.lastModified}`}
                        className="flex min-w-0 items-center justify-between gap-3 rounded bg-zinc-800 px-3 py-2"
                    >
                        <div className="min-w-0">
                        <p className="truncate text-sm text-zinc-200" title={selectedFile.name}>
                            {selectedFile.name}
                        </p>
                        <p className="text-xs text-zinc-400">
                            {selectedFile.type || selectedFile.name.slice(selectedFile.name.lastIndexOf(".")).toLowerCase()} ·{" "}
                            {formatFileSize(selectedFile.size)}
                        </p>
                        </div>
                        <button
                        type="button"
                        aria-label={`Remove ${selectedFile.name}`}
                        onClick={() =>
                            setSelectedFile(null)
                        }
                        className="shrink-0 text-sm text-red-400 hover:text-red-300 cursor-pointer transition-colors"
                        >
                        Remove
                        </button>
                    </div>
                </div>
                )}
                <div className="flex justify-end mt-4">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white rounded-lg cursor-pointer"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleReplaceVideo}
                        disabled={!selectedFile}
                        className="ml-2 px-4 py-2 text-white rounded-lg cursor-pointer transition-colors bg-blue-700 enabled:hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        Replace
                    </button>
                </div>
            </div>
        </div>
    );
}