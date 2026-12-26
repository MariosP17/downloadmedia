export const qualityPriority: Record<string, number> = {
  "Torrentio\n4k DV | HDR10+ | HDR": 1,
  "Torrentio\n4k DV | HDR10+": 2,
  "Torrentio\n4k DV | HDR": 3,
  "Torrentio\n4k HDR10+ | HDR": 4,
  "Torrentio\n4k HDR10+": 5,
  "Torrentio\n4k HDR": 6,
  "Torrentio\n4k DV": 7,
  "Torrentio\n4k": 8,
  "Torrentio\n20160p": 9,
  "Torrentio\n1080p HDR": 10,
  "Torrentio\n1080p": 11,
  "Torrentio\n1078p": 12,
  "Torrentio\n720p": 13,
  "Torrentio\n480p": 14,
  "Torrentio\nBluRay": 15,
  "Torrentio\nWEB-DL": 16,
  "Torrentio\nWEBRip": 17,
};

export const initiator: Record<string, string> = {
  "settings": "Settings",
  "file_download": "File Download",
  "folder_delete": "Folder Delete",
  "folder_rename": "Folder Rename",
  "file_delete": "File Delete",
  "file_rename": "File Rename"
};

export const OptionsNames : Record<string, string> = 
{
    "sticky_media_info" : "Media Info panel to stick on top",
    "logs_page_size" : "Number of logs to display per page",
    "download_mode" : "Download mode",
    "subtitle_languages" : "Subtitle languages",
    "auto_download_subs" : "Automatically download subtitles if they're missing",
    "default_subtitles_language" : "Default subtitles language",
    "MoviesFolder" : "Movies Folder",
    "TVShowsFolder" : "TV Shows Folder",
    "StremioFolder" : "Stremio Data Folder",
    "DBConnectionString" : "Database Connection String",
    "sticky_streams_scroller" : "Show streams scroller",
    "show_embedded" : "Show embedded subtitles in the subs modal",
    "sort_streams_by_size" : "Sort streams by size",
    "rest_api_selection" : "Rest API location",
    "rest_api_url" : "Rest API URL",
    "rest_api_url_port" : "Local Rest API Port",
    "rest_api_http_protocol" : "Local Rest API Protocol",
    "rest_api_service_name" : "Rest API Service Name",
    "batchSizeThreshold" : "Batch Size Threshold for batch bookmarking",
    "BatchSize" : "Batch Size for batch bookmarking",
    "plex_selection" : "Plex location",
    "plex_url" : "Plex URL",
    "plex_url_port" : "Local Plex Port",
    "plex_installed" : "Plex Installed",
    "plex_http_protocol" : "Local Plex Protocol",
    "jellyfin_selection" : "Jellyfin location",
    "jellyfin_url" : "Jellyfin URL",
    "jellyfin_url_port" : "Local Jellyfin Port",
    "jellyfin_installed" : "Jellyfin Installed",
    "jellyfin_http_protocol" : "Local Jellyfin Protocol",
    "manage_jellyfin_users" : "Manage Jellyfin Users",
    "jellyfin_api_key" : "Jellyfin API Key",
    "plex_api_key" : "Plex API Key",
    "subtitleDelayStep" : "Subtitle Delay Step (seconds)",
    "database_host" : "Database Host",
    "database_port" : "Database Port",
    "database_user" : "Database User",
    "database_password" : "Database Password",
    "database_database" : "Database Name"

};

export const MetadataNames : Record<string, string> =
{
    "itemname" : "Item Name",
    "fullpath" : "Full Path",
    "numberOfFolders" : "Number of Folders",
    "numberOfItems" : "Number of Items",
    "size" : "Size",
    "ttid" : "TTID",
    "title" : "Title",
    "poster" : "Poster",
    "episodeInfo.seriesTtid" : "Series TTID",
    "episodeInfo.season" : "Season",
    "episodeInfo.episode" : "Episode",
    "episodeInfo.seriesTitle" : "Series Title"
};

export const isVideoExtension = (fileName: string) => {
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const videoExtensions = ["mp4", "mkv", "avi", "mov", "wmv", "flv", "webm"];
    return videoExtensions.includes(ext);
};

export const cleanExtension = (fileName: string) => {
    return fileName.replace(/\.[^/.]+$/, "");
};

export const isSubtitleExtension = (fileName: string) => {
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const subtitleExtensions = ["srt", "sub", "ass", "vtt"];
    return subtitleExtensions.includes(ext);
}

export enum MediaType {
    movie = 1,
    series = 2,
    season = 3,
    episode = 4
}

export enum FileType{
    file = 1,
    folder = 2
}

export type User = {
    id: string;
    name: string;
    type: string;
    username: string;
    password: string;
};

export enum UsersOrigin {
    Jellyfin = 1,
    Plex = 2,
    Local = 3,
    RestAPI = 4
}

export const formatFileSize = (size: number) => {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  };

export const parseSizeToBytes = (value: string) => {
  const match = value.trim().match(/^([\d.]+)\s*(B|KB|MB|GB|TB)$/i);
  if (!match) return 0;

  const amount = Number.parseFloat(match[1]);
  if (!Number.isFinite(amount)) return 0;

  const unit = match[2].toUpperCase();
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  };

  return amount * (multipliers[unit] ?? 0);
};

export type records = {
    [key: string]: any;
}

export interface MediaItem {
  itemname: string;
  fullpath: string;
  numberOfFolders?: number;
  numberOfItems?: number;
  size: string;
  ttid: string;
  title: string;
  mediaType: MediaType;
  poster?: string;
  type: FileType;
  episodeInfo?: {
    seriesTtid?: string;
    season: number;
    episode: number;
    seriesTitle?: string;
  };
}

export interface ExistingSubtitle {
	name: string;
	size: string;
	fullpath: string;
};

export function applyBreak(name: string): string {
    if (name.split(" ").some(word => word.length > 20)) {
        return "break-all";
    }
    return "break-words";
};

export function getLinkFromItem(item: MediaItem): string | undefined {
    if (!item.ttid) return undefined;
    return `/${item.mediaType === MediaType.movie ? 'movie' : 'series'}/${encodeURIComponent(item.episodeInfo?.seriesTtid ? [item.episodeInfo?.seriesTtid, item.episodeInfo?.season, item.episodeInfo?.episode].join(':') : item.ttid.split(':')[0])}/${encodeURIComponent(item.ttid.split(":").length === 2 ? item.episodeInfo?.seriesTitle || item.title : item.title)}${item.ttid.split(":").length === 2 ? `?season=${item.ttid.split(':')[1]}` : ''}`;
}

export function getMediaType(fullpath: string, config: any): MediaType | undefined {
    const lowerPath = fullpath.toLowerCase();
    if (lowerPath.startsWith(config.MoviesFolder.toLowerCase())) {
        return MediaType.movie;
    } else if (lowerPath.startsWith(config.TVShowsFolder.toLowerCase())) {
        const replacedPath = lowerPath.replace(config.TVShowsFolder.toLowerCase()+"/", "");
        if (replacedPath.split("/").length === 1) {
            return MediaType.series;
        } else if (replacedPath.split("/").length === 2) {
            return MediaType.season;
        } else if (replacedPath.split("/").length === 3) {
            return MediaType.episode;
        }
    }
    return undefined;
}

export type DatabaseConfig = {
    host: string;
    port: number;
    user?: string;
    password?: string;
    database?: string;
};

export function extractNameAndYearFromTitle(title?: string): { name: string; year?: number } {
    if (!title) {
        return { name: "" };
    }
    const regex = /(.*?)(?:\s*\((\d{4})\))?$/;
    const match = title.match(regex);
    if (match) {
        const name = match[1].trim();
        const year = match[2] ? parseInt(match[2], 10) : undefined;
        return { name, year };
    }
    return { name: title };
}

export interface JellyfinConfig
    { JELLYFIN_SELECTION: string | null; JELLYFIN_URL: string | null; JELLYFIN_PORT: number | null; JELLYFIN_INSTALLED: boolean; JELLYFIN_HTTP_PROTOCOL: string | null }

    export interface PlexConfig 
    {PLEX_SELECTION: string | null; PLEX_URL: string | null; PLEX_PORT: number | null; PLEX_INSTALLED: boolean; PLEX_HTTP_PROTOCOL: string | null}
