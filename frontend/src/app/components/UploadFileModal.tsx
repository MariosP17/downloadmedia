"use client"

import { useState, useEffect } from "react";
import { API_URL } from "../Actions/ApiUrl";
import { toast } from "react-hot-toast";
import { MediaItem, ExistingSubtitle, FileType, isVideoExtension } from "../../../Props";
type UploadFileModalProps = {
  item: MediaItem;
  allowedExtensions?: string[];
  allowMultiple?: boolean;
  forSubtitles?: boolean;
  onClose: () => void;
  onUploaded?: (subs: ExistingSubtitle[]) => void;
};

type Language = {
  id: number;
  name: string;
  code: string;
};

type SelectedSubtitle = {
  file: File;
  language: string;
};

export default function UploadFileModal({ item, allowedExtensions, allowMultiple=false,forSubtitles=false, onClose, onUploaded }: UploadFileModalProps) {
  const [selectedFiles, setSelectedFiles] = useState<SelectedSubtitle[]>([]);
  const [languages, setLanguages] = useState<Language[]>([]);
  const [loadingLanguages, setLoadingLanguages] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!item) {
      onClose();
    }
  }, [item, onClose]);

  useEffect(() => {
    let cancelled = false;

    const fetchLanguages = async () => {
      try {
        const response = await fetch(`${await API_URL}/getLanguages`);
        const data = await response.json();
        if (!response.ok || data.success === false) {
          throw new Error(data.message || "Failed to fetch languages");
        }
        if (!cancelled) {
          setLanguages(data.data || []);
        }
      } catch (error) {
        if (!cancelled) {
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
    const allowedFiles = incomingFiles.filter((file) => { 
      const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      return allowedExtensions ? allowedExtensions.includes(extension) : true;
    });
    const rejectedFiles = incomingFiles.filter((file) => !allowedFiles.includes(file));

    if (allowedFiles.length > 0) {
      setSelectedFiles((currentFiles) => [
        ...currentFiles,
        ...allowedFiles.map((file) => ({ file, language: "" })),
      ]);
    }

    if (rejectedFiles.length > 0) {
      toast.error(
        `Skipped unsupported file(s): ${rejectedFiles.map((file) => file.name).join(", ")}. Allowed: ${allowedExtensions?.join(", ") || "All file types"}`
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
    if (allowMultiple) {
      addFiles(event.dataTransfer.files);
    } else {
      if (event.dataTransfer.files.length === 0) return;
      if (event.dataTransfer.files.length > 1) {
        toast.error("Only one file can be uploaded at a time.");
      }
      addFiles([event.dataTransfer.files[0]]);
    }
  };

  const fetchVideoFileName = async (fullpath: string): Promise<string> => {
    try {
      const response = await fetch(`${await API_URL}/getItemsWithData?folder=${encodeURIComponent(fullpath)}`, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        }
      });
      const data = await response.json();
      if (!response.ok || data.success === false) {
        throw new Error(data.message || "Failed to fetch video file name");
      }
      return (data.items || []).find((item: MediaItem) =>item.type === FileType.file && isVideoExtension(item.itemname))?.itemname || "";
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to fetch video file name");
      return "";
    }
  };

  const handleUpload = async () => {
    if (selectedFiles.length === 0 || uploading) return;
    if (selectedFiles.some(({ language }) => !language) && forSubtitles) {
      toast.error("Select a language for every subtitle");
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      for (const { file, language } of selectedFiles) {
        formData.append("files", file);
        if (forSubtitles && language) {
          formData.append("languages", language);
        }
      }
      formData.append(
        "folder",
        item.type === FileType.file ? item.fullpath.split("/").slice(0, -1).join("/") : item.fullpath
      );
      const videoFileName = item.type === FileType.file ? item.itemname : await fetchVideoFileName(item.fullpath);
      if (!videoFileName) {
        throw new Error("Could not determine the video file name for the selected folder");
      }
      formData.append("videoFileName", videoFileName);
      const response = await fetch((await API_URL) + (forSubtitles ? "/uploadSubtitles" : "/uploadFiles"), {
        method: "POST",
        body: formData,
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not upload files");
      }

      toast.success("Files uploaded successfully");
      const newSubtitles: ExistingSubtitle[] = data.data || [];
      onUploaded?.(newSubtitles);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not upload files");
    } finally {
      setUploading(false);
    }
  };

  const formatFileSize = (size: number) => {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-lg border border-zinc-800 bg-zinc-900 p-6">
        <h2 className="mb-4 border-b border-zinc-700 pb-3 text-lg font-semibold text-zinc-200">
          Upload Files
        </h2>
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
            multiple={allowMultiple}
            accept={allowedExtensions?.join(",") || "*"}
            onChange={handleFileChange}
            className="sr-only"
          />
          <span className="text-zinc-400">
            Click or drag and drop to upload files
            <span className="mt-2 block text-xs text-zinc-500">
              Allowed: {allowedExtensions?.join(", ") || "All file types"}
            </span>
          </span>
        </label>

        {selectedFiles.length > 0 && (
          <div className="mb-4 max-h-48 space-y-2 overflow-y-auto search-scrollbar">
            <h3 className="text-sm font-medium text-zinc-300">
              Selected files ({selectedFiles.length})
            </h3>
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
                  {forSubtitles && (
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
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg bg-zinc-700 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-zinc-600"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleUpload}
            disabled={
              selectedFiles.length === 0 ||
              uploading ||
              (forSubtitles &&
                (loadingLanguages ||
                languages.length === 0 ||
                selectedFiles.some(({ language }) => !language))
              )
            }
            className="cursor-pointer rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? "Uploading..." : "Upload"}
          </button>
        </div>
      </div>
    </div>
  );
}