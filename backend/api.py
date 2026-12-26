from datetime import datetime, timezone
import re
import threading
import os
import mimetypes
import subprocess
from time import time
import pycountry
import requests
from threading import Lock
from flask import Flask, Response, request, jsonify, send_file
from flask_cors import CORS
from pathlib import Path
import shutil
import ffmpeg
import zipfile
import tempfile
import uuid
import json
from collections import defaultdict
from urllib.parse import unquote
from dotenv import load_dotenv, set_key
from werkzeug.utils import secure_filename
import chardet
import hashlib
from backend.Abstract.TestConnection import test_connection_util
from backend.Redis.RedisActions import RedisJSONList, RedisJSONMap
from download_parallel import enqueue_download as enqueue_parallel_download
from download_serial import SerialDownloadDispatcher
import backend.SavedMedia.SavedMediaUtils as smut
import backend.Languages.LanguagesUtils as lut
import backend.Counters.CountersUtils as cut
import backend.FileBasicData.FBDUtils as fbdut
from backend.FileBasicData.FileBasicData import FileBasicData
import backend.Abstract.Responses as resp
from Jellyfin.JellyfinActions import *
from Plex.PlexActions import *
from backend.Utils.Enums import FileType, MediaType

load_dotenv()

app = Flask(__name__)
CORS(app)
embedded_subtitle_cache = {}
embedded_subtitle_locks = defaultdict(Lock)
stream_remux_cache = {}
stream_remux_lock = Lock()

@app.route("/health", methods=["GET"])
def health_check():
    return Response("OK", status=200, mimetype="text/plain")

def is_path_within_configured_roots(path):
    """Check if the given path is within the configured media roots."""
    try:
        absolute_path = Path(path).resolve()
        movies_root = Path(get_configured_media_folder("MoviesFolder", "Movies")).resolve()
        tvshows_root = Path(get_configured_media_folder("TVShowsFolder", "TV-Shows")).resolve()

    except Exception as e:
        print(f"Error occurred while checking path: {e}")
        return False
    return absolute_path == movies_root or absolute_path == tvshows_root or movies_root in absolute_path.parents or tvshows_root in absolute_path.parents

def refresh_all_libraries():
    if not getJellyfinUrl():
        print("Jellyfin not configured. Skipping Jellyfin library refresh.")
    else:
        refresh_jellyfin_libraries()

    if not get_plex_url():
        print("Plex not configured. Skipping Plex library refresh.")
    else:
        refresh_plex_libraries()

def refresh_all_environment_variables():
    global OPEN_SUBTITLES_API_KEY
    global OPEN_SUBTITLES_API_USERNAME
    global OPEN_SUBTITLES_API_PASSWORD
    global OPEN_SUBTITLES_API_CURRENT_JWT
    global OPEN_SUBTITLES_CURRENT_USER_AGENT
    global JELLYFIN_API_KEY
    global PLEX_API_KEY
    global OMDB_API_KEY

    OPEN_SUBTITLES_API_KEY = os.getenv("OPEN_SUBTITLES_API_KEY")
    OPEN_SUBTITLES_API_USERNAME = os.getenv("OPEN_SUBTITLES_API_USERNAME")
    OPEN_SUBTITLES_API_PASSWORD = os.getenv("OPEN_SUBTITLES_API_PASSWORD")
    OPEN_SUBTITLES_API_CURRENT_JWT = os.getenv("OPEN_SUBTITLES_API_CURRENT_JWT")
    OPEN_SUBTITLES_CURRENT_USER_AGENT = os.getenv("OPEN_SUBTITLES_CURRENT_USER_AGENT")
    JELLYFIN_API_KEY = os.getenv("JELLYFIN_API_KEY")
    PLEX_API_KEY = os.getenv("PLEX_API_KEY")
    OMDB_API_KEY = os.getenv("OMDB_API_KEY")

SUBTITLE_EXTENSIONS = tuple(['.srt', '.vtt', '.ass', '.ssa', '.sub', '.idx'])
# Initialize environment variables at startup
refresh_all_environment_variables()

# Global dictionary to keep track of download progress
# Format: { "identifier_idx": percentage_float }
# progress_store = {"dbf2bf8259fcce3c74040f24416b8dad6fbeadf3_5": {"ttid": "tt6741278:2:4", "progress": 12.0},"dbf2bf8259fcce3c74040f24416b8dad6fbeadf3_6": {"ttid": "tt6741278:2:5", "progress": 100},"fc72b75b1275cc5a93f638c552da62d90f9b2853_2": {"ttid": "tt11198330:3:3", "progress": -2.0},"a3882ea6609c0332594ddce04bc462a8c1955574_2": {"ttid": "tt17490712", "progress": 100}}
progress_store = RedisJSONMap("progress_store")
download_cancel_requests = RedisJSONMap("download_cancel_requests")
# batch_progress_store = ["dbf2bf8259fcce3c74040f24416b8dad6fbeadf3_5"]

batch_progress_store = RedisJSONList("batch_progress_store")
archive_jobs = RedisJSONMap("archive_jobs")
# archive_jobs = {"1": {"status": "pending", "progress": 7.0, "total_bytes": 10485760, "processed_bytes": 5242880, "folder_name": "/tmp/archive_1.zip", "error": "hi"}}

# Create a thread lock to ensure safe cross-talk between Flask routes and download threads
progress_lock = threading.RLock()
batch_progress_lock = threading.RLock()
archive_jobs_lock = threading.RLock()
ARCHIVE_JOB_TTL_SECONDS = 3600
ARCHIVE_CHUNK_SIZE = 1024 * 1024
media_metadata_jobs = {}
media_metadata_jobs_lock = threading.Lock()

def remove_archive_temp_file(temp_zip_path, job_id, reason):
    if not temp_zip_path or not os.path.exists(temp_zip_path):
        print(f"job {job_id}: temporary archive already absent during {reason}")
        return True

    try:
        os.remove(temp_zip_path)
        print(f"job {job_id}: temporary archive removed during {reason}")
        return True
    except OSError as error:
        print(f"job {job_id}: failed to remove temporary archive during {reason}: {error}")
        return False

def refresh_login_token():
    """Hits the login route, gets a new token, and saves it straight into the .env file."""
    print("Token missing or invalid. Authenticating with OpenSubtitles...")
    
    url = "https://api.opensubtitles.com/api/v1/login"
    headers = {
        "Content-Type": "application/json",
        "Api-Key": OPEN_SUBTITLES_API_KEY,
        "User-Agent": OPEN_SUBTITLES_CURRENT_USER_AGENT
    }
    payload = {
        "username": OPEN_SUBTITLES_API_USERNAME,
        "password": OPEN_SUBTITLES_API_PASSWORD
    }
    
    response = requests.post(url, json=payload, headers=headers)
    
    if response.status_code != 200:
        raise Exception(f"Login failed ({response.status_code}): {response.text}")
        
    data = response.json()
    new_token = data.get("token")
    
    # Write the new token directly to your disk inside the .env file
    set_key(".env", "OPEN_SUBTITLES_API_CURRENT_JWT", new_token)
    print("New JWT Token securely written to .env file!")
    
    return new_token

@app.route("/getSubtitles", methods=["GET"])
def get_subtitles():
    load_dotenv(override=True)
    refresh_all_environment_variables()
    
    ttid = request.args.get("ttid")
    language = request.args.get("language", "en")
    if not ttid:
        return {"error": "Missing ttid parameter"}, 400
    ttid = unquote(ttid)
    try:
        subs = getSubtitles(ttid, language)
        if not subs:
            return {"error": "Subtitle not found"}, 404
        return {"subtitles": subs}
    except Exception as e:
        return {"error": str(e)}, 500

def getSubtitles(ttid, language="en"):
    """Fetches the subtitles for a given ttid and language."""
    url = f"https://api.opensubtitles.com/api/v1/subtitles?imdb_id={ttid}&languages={language}"
    headers = {
        "Content-Type": "application/json",
        "Api-Key": OPEN_SUBTITLES_API_KEY,
        "Authorization": f"Bearer {OPEN_SUBTITLES_API_CURRENT_JWT}",
        "User-Agent": OPEN_SUBTITLES_CURRENT_USER_AGENT
    }
    
    response = requests.get(url, headers=headers)
    
    if response.status_code != 200:
        raise Exception(f"Subtitle fetch failed ({response.status_code}): {response.text}")
        
    data = response.json()
    subtitles = data.get("data", [])
    
    if not subtitles:
        print(f"No subtitles found for ttid: {ttid} in language: {language}")
        return None
    
    # Return the first subtitle ID found
    return subtitles

@app.route("/downloadSubtitle", methods=["POST"])
def download_subtitle():
    load_dotenv(override=True)
    refresh_all_environment_variables()

    """Downloads the subtitle file and saves it to disk."""
    file_id = request.json.get("file_id")
    filepath = request.json.get("filepath")

    if not file_id or not filepath:
        return {"error": "Missing required parameters"}, 400

    if not is_path_within_configured_roots(filepath):
        return {"error": "Access to the specified file path is not allowed."}, 403
    
    url = "https://api.opensubtitles.com/api/v1/download"
    headers = {
        "Content-Type": "application/json",
        "Api-Key": OPEN_SUBTITLES_API_KEY,
        "Authorization": f"Bearer {OPEN_SUBTITLES_API_CURRENT_JWT}",
        "User-Agent": OPEN_SUBTITLES_CURRENT_USER_AGENT
    }
    payload = {
        "file_id": file_id
    }
    
    print(f"Requesting download link for File ID: {file_id}...")
    response = requests.post(url, json=payload, headers=headers)

    is_invalid_token = False
    if response.status_code != 200:
        try:
            error_data = response.json()
            is_invalid_token = "invalid" in str(error_data).lower()
        except ValueError:
            is_invalid_token = "invalid" in response.text.lower()

    if is_invalid_token:
        print("OpenSubtitles reported an invalid token. Refreshing and retrying...")
        try:
            token = refresh_login_token()
            headers["Authorization"] = f"Bearer {token}"
            response = requests.post(url, json=payload, headers=headers)
        except Exception as e:
            print(f"Failed to refresh OpenSubtitles token: {e}")
            return {"error": "Failed to refresh OpenSubtitles token."}, 500

    # Handle any actual system/network errors
    if response.status_code != 200:
        print(f"Download endpoint error ({response.status_code}): {response.text}")
        return {"error": f"Download endpoint error ({response.status_code}): {response.text}"}, response.status_code

    # Extract and pull down raw subtitle stream data
    download_json = response.json()
    download_url = download_json.get("link")
    remaining_downloads = download_json.get("remaining")
    reset_time = download_json.get("reset_time")
    print(f"Remaining downloads: {remaining_downloads} resets in {reset_time}")
    
    print("Link received. Fetching raw subtitle text...")
    file_content_response = requests.get(download_url)
    
    if file_content_response.status_code == 200:
        filename = os.path.basename(filepath)
        if os.path.exists(filepath):
            base_name, extension = os.path.splitext(filename)
            counter = 1
            
            # Loop until an unused file name is found
            while os.path.exists(filepath):
                filename = f"{base_name}.{counter}{extension}"
                filepath = os.path.join(os.path.dirname(filepath), filename)
                counter += 1

        # Write to the final available path
        with open(filepath, "w", encoding="utf-8") as file:
            file.write(file_content_response.text)
            print(f"Success! Subtitle securely saved to disk as '{filepath}'")
            refresh_all_libraries()  # Refresh libraries after subtitle download
            write_refresh_libraries_log(initiator="file_download")
        return {"name": filename, "size": format_size(os.path.getsize(filepath)), "fullpath": filepath}, 200
    else:
        print("Failed to stream the raw subtitle file from the generated link.")
        return {"error": "Failed to stream the raw subtitle file from the generated link."}, 500

@app.route('/uploadSubtitles', methods=['POST'])
def upload_subtitles():
    form_data = request.form
    files = request.files.getlist("files")
    languages = form_data.getlist("languages")
    folder = form_data.get("folder")
    videoFileName = form_data.get("videoFileName")
    print(f"Received upload request for folder: {folder}, videoFileName: {videoFileName}, languages: {languages}, files: {[file.filename for file in files]}")
    if not folder or not videoFileName or not languages or not files:
        return jsonify({"error": "Missing required parameters"}), 400
    if (len(languages) != len(files)):
        return jsonify({"error": "Mismatch between number of languages and subtitle files"}), 400
    try:
        uploaded_subs = []
        for file, lang in zip(files, languages):
            uploadname = f"{os.path.splitext(videoFileName)[0]}.{lang}{os.path.splitext(file.filename)[1]}"
            retries = 1
            while os.path.exists(os.path.join(folder, uploadname)):
                uploadname = f"{os.path.splitext(videoFileName)[0]}.{lang} ({retries}){os.path.splitext(file.filename)[1]}"
                retries += 1
            if file :
                if not is_path_within_configured_roots(folder):
                    return jsonify({"error": "Access to the specified folder path is not allowed."}), 403
                save_path = os.path.join(folder, uploadname)
                file.save(save_path)
                print(f"Uploaded subtitle saved to: {save_path}")
                uploaded_subs.append({"name": uploadname, "size": format_size(os.path.getsize(save_path)), "fullpath": save_path})
        refresh_all_libraries()  # Refresh libraries after subtitle upload

    except Exception as e:
        print(f"Error occurred while uploading subtitles: {e}")
        return {"error": str(e)}, 500

    return {"success": True, "data": uploaded_subs}, 200

def getSubtitleId(ttid, language="en"):
    """Fetches the subtitle ID for a given ttid and language."""
    load_dotenv(override=True)
    refresh_all_environment_variables()
    
    isMovie = False if ":" in ttid else True
    url = f"https://api.opensubtitles.com/api/v1/subtitles?imdb_id={ttid}&languages={language}" if isMovie else f"https://api.opensubtitles.com/api/v1/subtitles?imdb_id={ttid.split(':')[0]}&languages={language}&season_number={ttid.split(':')[1]}&episode_number={ttid.split(':')[2]}"
    headers = {
        "Content-Type": "application/json",
        "Api-Key": OPEN_SUBTITLES_API_KEY,
        "Authorization": f"Bearer {OPEN_SUBTITLES_API_CURRENT_JWT}",
        "User-Agent": OPEN_SUBTITLES_CURRENT_USER_AGENT
    }
    
    response = requests.get(url, headers=headers)
    
    if response.status_code != 200:
        raise Exception(f"Subtitle fetch failed ({response.status_code}): {response.text}")
        
    data = response.json()
    subtitles = data.get("data", [])
    
    if not subtitles:
        print(f"No subtitles found for ttid: {ttid} in language: {language}")
        return None
    
    # Return the first subtitle ID found
    return subtitles[0].get("attributes", {}).get("files", [{}])[0].get("file_id", None)

def download_and_save_subtitle(file_id, filename="subtitle.srt", is_retry=False):
    """Downloads the subtitle file, validating the disk-persisted .env token."""
    
    # Step 1: Force a reload of the file to ensure we read the latest token value
    load_dotenv(override=True)
    refresh_all_environment_variables()
    token = os.getenv("OPEN_SUBTITLES_API_CURRENT_JWT")
    
    # If no token exists in the .env file yet, go get one
    if not token:
        try:
            token = refresh_login_token()
        except Exception as e:
            print(f"Initial login attempt failed: {e}")
            return

    url = "https://api.opensubtitles.com/api/v1/download"
    headers = {
        "Content-Type": "application/json",
        "Api-Key": OPEN_SUBTITLES_API_KEY,
        "Authorization": f"Bearer {token}",
        "User-Agent": OPEN_SUBTITLES_CURRENT_USER_AGENT
    }
    payload = {
        "file_id": file_id
    }
    
    print(f"Requesting download link for File ID: {file_id}...")
    response = requests.post(url, json=payload, headers=headers)
    
    is_invalid_token = False
    if response.status_code == 401:
        try:
            error_data = response.json()
            # Check if the text "invalid" is in the message or string payload
            if "invalid" in str(error_data).lower():
                is_invalid_token = True
        except ValueError:
            # Fallback if response isn't clean JSON but contains the string
            if "invalid" in response.text.lower():
                is_invalid_token = True

    if is_invalid_token and not is_retry:
        print(" Server reported '401: invalid' token. Token expired! Refreshing...")
        try:
            refresh_login_token()
            # Retry the calculation sequence, flagging is_retry to prevent loops
            return download_and_save_subtitle(file_id, filename, is_retry=True)
        except Exception as e:
            print(f"Failed to refresh token during retry layout: {e}")
            return
    # ---------------------------------------------------------

    # Handle any actual system/network errors
    if response.status_code != 200:
        print(f"Download endpoint error ({response.status_code}): {response.text}")
        return

    # Extract and pull down raw subtitle stream data
    download_json = response.json()
    download_url = download_json.get("link")
    remaining_downloads = download_json.get("remaining")
    reset_time = download_json.get("reset_time")
    print(f"Remaining downloads: {remaining_downloads} resets in {reset_time}")
    
    print("Link received. Fetching raw subtitle text...")
    file_content_response = requests.get(download_url)
    
    if file_content_response.status_code == 200:
        with open(filename, "w", encoding="utf-8") as file:
            file.write(file_content_response.text)
        print(f"Success! Subtitle securely saved to disk as '{filename}'")
    else:
        print("Failed to stream the raw subtitle file from the generated link.")

@app.route('/getOpenSubtitlesInfo', methods=['GET'])
def getOpenSubtitlesInfo(is_retry=False):
    """ Gets remaining available subtitle downloads from the OpenSubtitles API. """
    # Step 1: Force a reload of the file to ensure we read the latest token value
    load_dotenv(override=True)
    refresh_all_environment_variables()
    
    token = os.getenv("OPEN_SUBTITLES_API_CURRENT_JWT")
    # If no token exists in the .env file yet, go get one
    if not token:
        try:
            token = refresh_login_token()
        except Exception as e:
            print(f"Initial login attempt failed: {e}")
            return jsonify({"error": "Failed to authenticate with OpenSubtitles."}), 500

    url = "https://api.opensubtitles.com/api/v1/infos/user"
    headers = {
        "Content-Type": "application/json",
        "Api-Key": OPEN_SUBTITLES_API_KEY,
        "Authorization": f"Bearer {token}",
        "User-Agent": OPEN_SUBTITLES_CURRENT_USER_AGENT
    }
    
    response = requests.get(url, headers=headers)
    
    is_invalid_token = False
    if response.status_code != 200:
        try:
            error_data = response.json()
            # Check if the text "invalid" is in the message or string payload
            if "invalid" in str(error_data).lower():
                is_invalid_token = True
        except ValueError:
            # Fallback if response isn't clean JSON but contains the string
            if "invalid" in response.text.lower():
                is_invalid_token = True

    if is_invalid_token and not is_retry:
        print(" Server reported 'invalid' token. Token expired! Refreshing...")
        try:
            refresh_login_token()
            # Retry the calculation sequence, flagging is_retry to prevent loops
            return getOpenSubtitlesInfo(is_retry=True)
        except Exception as e:
            print(f"Failed to refresh token during retry layout: {e}")
            return jsonify({"error": "Failed to refresh token during retry."}), 500
    # ---------------------------------------------------------

    # Handle any actual system/network errors
    if response.status_code != 200:
        print(f"Download endpoint error ({response.status_code}): {response.text}")
        return jsonify({"error": f"Download endpoint error ({response.status_code})"}), response.status_code

    subtitle_info = response.json()
    return subtitle_info, 200

def checkForSubsAndDownload(filename, ttid):
    # Check for subtitle files in the media metadata ussing ffmpeg or similar tools, and download them if available.
    has_subs = check_for_subtitles(filename)

    if has_subs is False:
        dirname = os.path.dirname(filename)
        base_name = os.path.splitext(os.path.basename(filename))[0]
        language =  getOptions().get("default_subtitles_language", "en")
        subtitle_filename = os.path.join(dirname, base_name + f".{language}.srt")
        if not os.path.exists(subtitle_filename):
            print(f"Subtitle file not found for {filename}. Attempting to download subtitles for ttid: {ttid} with language: {language}.")
            try:
                subtitle_id = getSubtitleId(ttid, language=language)
                if subtitle_id:
                    download_and_save_subtitle(subtitle_id, subtitle_filename)
                else:
                    print(f"No subtitles available for {filename} (ttid: {ttid}).")
            except Exception as e:
                print(f"Error occurred while fetching subtitle ID for {ttid}: {e}")
        else:
            print(f"Subtitle file already exists for {filename}. Skipping download.")
    elif has_subs is True:
        print(f"Subtitles already present in {filename}. No download needed.")
    else:
        print(f"Could not determine subtitle presence for {filename}. Skipping subtitle download.")

def check_for_subtitles(filename):
    try:
        # Probe the video file to extract its stream architecture
        probe = ffmpeg.probe(filename)
        
        # Filter the streams to look specifically for a subtitle track
        subtitle_streams = [stream for stream in probe['streams'] if stream['codec_type'] == 'subtitle']
    
        return len(subtitle_streams) > 0
    except ffmpeg.Error as e:
        print(f"Error probing file: {e.stderr.decode()}")
        return None

def checkIfDoneAndRefreshLibraries():
    """
    Checks if all downloads have completed and refreshes the media libraries if so.
    """
    isDownloading = False
    
    with progress_lock:
        # If there are no tasks tracked, we aren't downloading anything
        if not progress_store:
            isDownloading = False
        else:
            # STILL downloading if ANY task is active (between 0.0 and 100.0)
            # and NOT in an idle/failed state (-1.0, -2.0)
            isDownloading = any(
                0.0 <= progress_store.get(task_id, {}).get("progress", 0.0) < 100.0
                and progress_store.get(task_id, {}).get("progress", 0.0) not in (-1.0, -2.0)
                for task_id in progress_store
            )

    if not isDownloading:  
        print("All downloads completed (or cleared). Refreshing media libraries...")
        try:
            refresh_all_libraries()  # Refresh both Jellyfin and Plex libraries
            write_refresh_libraries_log(initiator='file_download')
        except Exception as e:
            print(f"Error occurred while refreshing libraries: {e}")
    else:
        print("Downloads still in progress...")

def get_configured_media_folder(configuration_key, default_name):
    configuration = getConfigurationInternal()
    folder_name = configuration.get(configuration_key, default_name)
    return folder_name


def _update_download_record(task_key, **updates):
    with progress_lock:
        if task_key not in progress_store:
            progress_store[task_key] = updates
            return

        task = progress_store[task_key]
        for field, value in updates.items():
            task[field] = value


def _is_download_cancelled(task_key):
    with progress_lock:
        return (
            download_cancel_requests.get(task_key, False)
            or progress_store.get(task_key, {}).get("progress") == -1.0
        )


def _finish_cancelled_download(task_key, filename):
    if os.path.exists(filename):
        os.remove(filename)

    with progress_lock:
        progress_store.pop(task_key, None)
        download_cancel_requests.pop(task_key, None)
        with batch_progress_lock:
            if task_key in batch_progress_store:
                batch_progress_store.remove(task_key)

    checkIfDoneAndRefreshLibraries()

def download_stream_task(identifier: str, idx: str, path: str = None, name: str = "", ttid: str = "",add: bool = True, poster: str = None, episodeTtid: str = None):
    task_key = f"{identifier}_{idx}"
    if path is None:
        raise ValueError("The 'path' parameter cannot be None. Please provide a valid download path.")
    if ttid is None or ttid.strip() == "":
        raise ValueError("The 'ttid' parameter cannot be None. Please provide a valid ttid for the media.")
    if not is_path_within_configured_roots(path):
        raise PermissionError(f"Access to the specified path '{path}' is not allowed. It must be within the configured media roots.")
    if add:
        with progress_lock:
            download_cancel_requests.pop(task_key, None)
        _update_download_record(task_key, ttid=ttid, progress=0.0)
        
    print(f"Initiating download task for {task_key} with path: {path} and name: {name}\n")
    url = f"http://127.0.0.1:11470/{identifier}/{idx}?external=1&download=1"
    target = (name if Path(name).suffix else f"{name}.mp4") if name else f"{task_key}.mp4"
    filename = os.path.join(path, target)
    
    try:
        os.makedirs(path, exist_ok=True)
        # Use a balanced timeout matrix to allow quick interruptions
        with requests.get(url, stream=True, timeout=(5, 30)) as response:
            response.raise_for_status()
        
            total_size = response.headers.get('content-length')
            
            with open(filename, 'wb') as f:
                if total_size is None:
                    # Balanced chunk size gives Flask breathing room to process requests under the GIL
                    for chunk in response.iter_content(chunk_size=32768): 
                        # Read the state safely under a lock window
                        if _is_download_cancelled(task_key):
                            print(f"Download {task_key} cancelled mid-flight (No content length).")
                            f.close()
                            _finish_cancelled_download(task_key, filename)
                            return 

                        if chunk:
                            f.write(chunk)
                    f.flush()
                    os.fsync(f.fileno())
                    print(f"Download completed successfully for {task_key}")
                    # with progress_lock:
                    #     progress_store[task_key] = { "ttid": ttid, "progress": 100.0 }
                    #     checkForSubsAndDownload(filename,unquote(ttid)) 
                else:
                    total_size = int(total_size)
                    downloaded_bytes = 0
                    
                    # Reduced from 128KB to 32KB to create frequent cancellation checks
                    for chunk in response.iter_content(chunk_size=32768):
                        if _is_download_cancelled(task_key):
                            print(f"Download {task_key} cancelled mid-flight.")
                            f.close()
                            _finish_cancelled_download(task_key, filename)
                            return 

                        if chunk:
                            f.write(chunk)
                            downloaded_bytes += len(chunk)
                            percentage = round((downloaded_bytes / total_size) * 100, 2)
                            _update_download_record(task_key, progress=percentage)
                    f.flush()
                    os.fsync(f.fileno())
                    addBasicMediaDataOnSuccessfulDownload(unquote(ttid),filename,poster=poster,episodeTtid=episodeTtid)                
                    print(f"Download completed successfully for {task_key}")
        if _is_download_cancelled(task_key):
            print(f"Download {task_key} cancelled before completion.")
            _finish_cancelled_download(task_key, filename)
            return

        with progress_lock:
            _update_download_record(task_key, progress=100.0)
        if _is_download_cancelled(task_key):
            print(f"Download {task_key} cancelled before completion.")
            _finish_cancelled_download(task_key, filename)
            return

        auto_download = getOptions().get("auto_download_subs", False)
        print(f"Auto-download subtitles setting is {'enabled' if auto_download else 'disabled'}.")
        if auto_download:
            checkForSubsAndDownload(filename,unquote(ttid))  # Check for subtitles after download
        checkIfDoneAndRefreshLibraries()  # Refresh libraries after download completion

    except Exception as e:
        if _is_download_cancelled(task_key):
            _finish_cancelled_download(task_key, filename)
            return
        else:
            print(f"Error downloading {task_key}: {e}")
            _update_download_record(task_key, ttid=ttid, progress=-2.0, status=str(e))
            with progress_lock:
                download_cancel_requests.pop(task_key, None)
        
        checkIfDoneAndRefreshLibraries()
        if os.path.exists(filename):
            try: os.remove(filename)
            except: pass

def _discard_queued_task(task_key):
    with progress_lock:
        progress_store.pop(task_key, None)
        download_cancel_requests.pop(task_key, None)
    with batch_progress_lock:
        if task_key in batch_progress_store:
            batch_progress_store.remove(task_key)

serial_download_dispatcher = SerialDownloadDispatcher(
    download_stream_task,
    _is_download_cancelled,
    _discard_queued_task,
)

def enqueue_download(identifier, idx, path, name, ttid, poster=None, episodeTtid=None):
    """Dispatch a download using the configured mode, defaulting to parallel."""
    task_key = f"{identifier}_{idx}"
    with progress_lock:
        download_cancel_requests.pop(task_key, None)
        _update_download_record(task_key, ttid=ttid, progress=0.0)

    mode = getOptions().get("download_mode", "parallel")
    print(f"Dispatching download in {mode} mode for task {task_key}")
    if mode == "serial":
        serial_download_dispatcher.enqueue(identifier, idx, path, name, ttid, poster=poster, episodeTtid=episodeTtid)
    else:
        enqueue_parallel_download(download_stream_task, identifier, idx, path, name, ttid, poster=poster, episodeTtid=episodeTtid)

def addBasicMediaDataOnSuccessfulDownload(ttid, filename, poster=None, episodeTtid=NotImplementedError):
    """
    Adds basic media data to the system after a successful download.
    """
    try:
        if not os.path.exists(filename):
            print(f"File {filename} does not exist. Cannot add media data.")
            return
        if not ttid:
            print(f"TTID is missing for {filename}. Cannot add media data.")
            return

        db_config = getDatabaseConfig()
        if not db_config:
            print("DB connection is not configured. Cannot add basic media data.")
            return

        poster, episodeTtid, episodeSeason, episodeNumber, seriesTitle, seriesPoster, title = fetch_basic_media_data(ttid, poster, episodeTtid)

        fbdut.addBasicMediaData(
            db_config,
            FileBasicData(
                ttid=ttid,
                path=filename,
                title=title,
                poster=poster,
                seriesTitle=seriesTitle,
                episodeSeason=episodeSeason,
                episodeNumber=episodeNumber,
                episodeTtid=episodeTtid,
                seriesPoster=seriesPoster,
            ),
        )
        print(f"Successfully added basic media data for {filename} (ttid: {ttid})")
    except Exception as e:
        print(f"Error adding basic media data for {filename} (ttid: {ttid}): {e}")

def fetch_basic_media_data(ttid, poster, episodeTtid):
    episodeSeason = int(ttid.split(":")[1]) if ":" in ttid else None
    episodeNumber = int(ttid.split(":")[2]) if ":" in ttid else None
    seriesTitle = None
    seriesPoster = None
    cinemeta_data = get_cinemeta_data(ttid)
    title = cinemeta_data.get("name")
    if not title:
        print(f"Title not found for {ttid}. Cannot add media data.")
        return
    if (":" in ttid):
        seriesTitle = title
        seriesPoster = cinemeta_data.get("poster") or omdb_data.get("Poster")
        video_data = [video for video in cinemeta_data.get("videos", []) if video.get("season") == episodeSeason and video.get("episode") == episodeNumber][0] if cinemeta_data.get("videos") else None
        title = video_data.get("name") if video_data else title
        cinemetaPoster = video_data.get("thumbnail") if video_data else None
        if cinemetaPoster:
            poster = cinemetaPoster
        if not episodeTtid or not poster:
            omdb_data = get_omdb_data_internal(ttid, episodeSeason, episodeNumber)
            episodeTtid = omdb_data.get("imdbID")
            poster = poster or omdb_data.get("Poster")
    else:
        if not poster:
            poster = cinemeta_data.get("poster")
            if not poster:
                omdb_data = get_omdb_data_internal(ttid, None, None)
                poster = omdb_data.get("Poster")
    return poster,episodeTtid,episodeSeason,episodeNumber,seriesTitle,seriesPoster,title

def generateMetadata(item):
    """
    Generates metadata for a given media item.
    """
    fullpath = item.get("fullpath")
    itemname = item.get("itemname")
    mediatype = get_mediatype(fullpath)
    metadata = {}
    try:
        if mediatype == "movie":
            metadata = generate_movie_metadata(fullpath, itemname)
        elif mediatype == "series":
            metadata = generate_episode_metadata(fullpath, itemname)
        else:
            print(f"Unsupported media type for {fullpath}. Skipping metadata generation.")
            return None
        return FileBasicData(**metadata)
    except Exception as e:
        print(f"Error generating metadata for {fullpath}: {e}")
        return None

def generate_movie_metadata(fullpath, itemname):
    data = extract_data_from_omdb(fullpath.split("/")[-2], MediaType.movie)
    ttid = data.get("imdbID")
    if not ttid:
        print(f"TTID not found for {itemname}. Cannot generate movie metadata.")
        return None
    cinemeta_data = get_cinemeta_data(ttid)
    metadata = {
        "title": cinemeta_data.get("name"),
        "poster": cinemeta_data.get("poster"),
        "ttid": ttid,
        "path": fullpath,
        "seriesTitle": None,
        "episodeSeason": None,
        "episodeNumber": None,
        "episodeTtid": None,
        "seriesPoster": None
    }
    print(f"Generated movie metadata for {itemname}: {metadata}")
    return metadata

def generate_episode_metadata(fullpath, itemname):
    if fullpath.replace(getConfigurationInternal().get("TVShowsFolder", "TV-Shows"), "").count("/") < 4:
        print(f"Path {fullpath} does not contain enough segments to extract series and episode information.")
        return None
    data = extract_data_from_omdb(fullpath.split("/")[-2], MediaType.episode, seriesName=fullpath.split("/")[-4])
    ttid = data.get("imdbID")
    seriesID = data.get("seriesID")
    if not ttid or not seriesID:
        print(f"TTID or seriesID not found for {itemname}. Cannot generate movie metadata.")
        return None
    season = int(data.get("Season", 0))
    episode = int(data.get("Episode", 0))
    cinemeta_data = get_cinemeta_data(f"{seriesID}:{season}:{episode}")
    episode_data = next((video for video in cinemeta_data.get("videos", []) if video.get("season") == season and video.get("episode") == episode), None)
    if not episode_data:
        print(f"Episode data not found for seriesID: {seriesID}, season: {season}, episode: {episode}. Cannot generate episode metadata.")
        return None
    metadata = {
        "title": episode_data.get("name"),
        "poster": episode_data.get("thumbnail") or cinemeta_data.get("poster"),
        "ttid": ":".join([data.get("seriesID", "tt"), str(season), str(episode)]),
        "path": fullpath,
        "seriesTitle": cinemeta_data.get("name"),
        "episodeSeason": season,
        "episodeNumber": episode,
        "episodeTtid": ttid,
        "seriesPoster": cinemeta_data.get("poster")
    }
    return metadata
        
def extractNameAndYearFromName(name):
    """
    Extracts the name and year from a given string.
    Example: "Inception (2010)" -> ("Inception", "2010")
    """
    match = re.match(r"^(.*?)(?:\s*\((\d{4})\))?$", name)
    if match:
        extracted_name = match.group(1).strip()
        extracted_year = match.group(2) if match.group(2) else None
        return extracted_name, extracted_year
    return name, None

def extract_season_episode_from_name(name):
    """
    Extracts season and episode numbers from a given string.
    Example: "Show Name S01E02" -> (1, 2)
    """
    match = re.search(r"S(\d{1,2})E(\d{1,2})", name, re.IGNORECASE)
    if match:
        season = int(match.group(1))
        episode = int(match.group(2))
        return season, episode
    return None, None

def extract_data_from_omdb(name, mediaType, seriesName = None):
    if mediaType == MediaType.episode:
        extname, year = extractNameAndYearFromName(seriesName)
        season, episode = extract_season_episode_from_name(name.split(" ")[0])
        if not extname and not year:
            print(f"Could not extract name and year from {seriesName}. Cannot query OMDB.")
            return None
        if not season or not episode:
            print(f"Could not extract season and episode from {name}. Cannot query OMDB.")
            return None
        try:
            response = requests.get(f"http://www.omdbapi.com/?t={extname}&y={year}&Season={season}&Episode={episode}&apikey={OMDB_API_KEY}")
            response.raise_for_status()
            incrementOMDBCounter()  # Increment the OMDB API call counter
            return response.json()
        except requests.RequestException as e:
            return None
    else:
        extname, year = extractNameAndYearFromName(name)
        if not extname and not year:
            print(f"Could not extract name and year from {name}. Cannot query OMDB.")
            return None
        try:
            response = requests.get(f"http://www.omdbapi.com/?t={extname}&y={year}&apikey={OMDB_API_KEY}")
            response.raise_for_status()
            incrementOMDBCounter()  # Increment the OMDB API call counter
            return response.json()
        except requests.RequestException as e:
            print(f"Error querying OMDB for {name}: {e}")
            return {}

def get_cinemeta_data(ttid):
    try:
        # Attempt to get series poster from OMDB if available
        response = requests.get(f"https://v3-cinemeta.strem.io/meta/{"series" if len(ttid.split(':')) > 1 else "movie"}/{ttid.split(':')[0]}.json")
        response.raise_for_status()
        data = response.json().get("meta", {})
    except Exception as e:
        print(f"Error getting cinemeta data for {ttid}: {e}")
    return data

def get_omdb_data_internal(ttid, season, episode):
    try:
        # Attempt to parse season and episode from ttid if available
        response = requests.get(f"http://www.omdbapi.com/?t={ttid.split(':')[0]}&Season={season}&Episode={episode}&apikey={OMDB_API_KEY}")
        response.raise_for_status()
        data = response.json()
        incrementOMDBCounter()  # Increment the OMDB API call counter
    except Exception as e:
        print(f"Error getting OMDB data for {ttid}: {e}")
    return data

@app.route('/download', methods=['POST'])
def start_download():
    """
    POST Endpoint: Receives JSON payload and spins up a background thread.
    """
    data = request.get_json() or {}
    identifier = data.get('identifier')
    idx = data.get('idx')
    path = data.get('path', None)
    name = data.get('name', "")
    ttid = data.get('ttid', "") 
    episodeTtid = data.get('episodeTtid', None)
    poster = data.get('poster', None)

    if not identifier or not idx or not path:
        return jsonify({"error": "All of 'identifier', 'idx' and 'path' are required parameters."}), 400
    if not is_path_within_configured_roots(path):
        return jsonify({"error": "Access to the specified path is not allowed. It must be within the configured media roots."}), 403
    task_key = f"{identifier}_{idx}"
    
    # Check if download is already running or completed
    with progress_lock:
        if task_key in progress_store and progress_store[task_key].get("progress") >= 0 and progress_store[task_key].get("progress") < 100:
            return jsonify({"message": "Download already in progress", "task_id": task_key}), 200

    enqueue_download(identifier, idx, path, name, ttid, poster=poster, episodeTtid=episodeTtid)
    
    return jsonify({
        "status": "Started", 
        "task_id": task_key,
        "message": "Download initiated in background thread."
    }), 202

@app.route("/batchDownload", methods=["POST"])
def batch_download():
    """
    POST Endpoint: Receives JSON payload for batch downloads and spins up background threads.
    """
    data = request.get_json() or {}
    items = data.get("items", [])
    # media_root = get_media_root()
    path = data.get("path", None)
    if not path:
        return jsonify({"error": "A valid path is required."}), 400
    if not items or not isinstance(items, list):
        return jsonify({"error": "A list of items is required."}), 400
    if not path:
        return jsonify({"error": "A valid path is required."}), 400
        
    if os.path.abspath(path) == get_configured_media_folder("StremioFolder", "stremio-server"):
        return jsonify({"error": "Cannot download to protected folder"}), 403
        
    if not os.path.exists(path):
        return jsonify({"error": "Specified path does not exist"}), 404
    if not is_path_within_configured_roots(path):
        return jsonify({"error": "Access to the specified path is not allowed. It must be within the configured media roots."}), 403

    task_ids = []
    local_task_ids = []

    for item in items:
        identifier = item.get('identifier')
        # --- FIXED: Explicit Parameter Falling-Back Validation Mapping ---
        # Coerce idx vs fileIdx safely, and guarantee strings aren't treated as 'not idx'
        idx = item.get('idx') if item.get('idx') is not None else item.get('fileIdx')
        name = item.get('name', "") or item.get('filename', "") or item.get('title', "")
        ttid = item.get('ttid', "")
        folder_name = item.get('folderName', None)
        poster = item.get('poster', None)
        episodeTtid = item.get('episodeTtid', None)

        item_path = os.path.join(path, folder_name) if folder_name else path
        print(f"Preparing to download: identifier={identifier}, idx={idx}, name={name}, ttid={ttid}, path={item_path}\n")
        
        # Safe truthiness check allowing string/integer 0 or "0" to pass through cleanly
        if identifier is None or identifier == "" or idx is None or idx == "":
            print(f"Skipping invalid item: {item}\n")
            continue 

        task_key = f"{identifier}_{idx}"
        
        with progress_lock:
            task_exists = task_key in progress_store
            current_progress = progress_store[task_key].get("progress", 0.0) if task_exists else None

        # Check if download is already actively running or staging
        if task_exists and current_progress is not None and 0.0 <= current_progress < 100.0:
            task_ids.append(task_key)
            continue
        
        local_task_ids.append({"identifier": identifier, "idx": str(idx),"path": item_path, "name": name, "ttid": ttid})
        with batch_progress_lock:
            batch_progress_store.append(task_key)
        enqueue_download(identifier, str(idx), item_path, name, ttid, poster=poster, episodeTtid=episodeTtid)
        task_ids.append(task_key)

    return jsonify({
        "status": "Batch download initiated",
        "task_ids": task_ids,
        "message": f"Successfully initiated background download threads for {len(task_ids)} items."
    }), 202

@app.route('/downloadFileToClient', methods=['POST'])
def download_file_to_client():
    """
    POST Endpoint: Streams the requested file to the client browser 
    saving it cleanly using just the file's basename.
    """
    # --- FIXED: Changed from .get_json() to .form to accept standard form POST data ---
    file_path = request.form.get('filePath', None)  

    if not file_path:
        return jsonify({"error": "The 'filePath' parameter is required.", "status": "Failed"}), 400
    if not is_path_within_configured_roots(file_path):
        return jsonify({"error": "Access to the specified file path is not allowed. It must be within the configured media roots."}), 403

    # Clean and resolve the absolute system path
    absolute_path = file_path
    if not os.path.exists(absolute_path) or os.path.isdir(absolute_path):
        return jsonify({"error": "Target file path not found on server.", "status": "Failed"}), 404

    clean_file_name = os.path.basename(absolute_path)

    try:
        return send_file(
            absolute_path,
            as_attachment=True,
            download_name=clean_file_name 
        )
    except Exception as e:
        return jsonify({"error": f"Failed to stream file payload: {str(e)}", "status": "Failed"}), 500

def cleanup_archive_jobs(force=False):
    now = time()
    with archive_jobs_lock:
        expired = [
            job_id for job_id, job in archive_jobs.items()
            if job.get("status") in {"ready", "cancelled", "failed"}
        ] if force else [
            job_id for job_id, job in archive_jobs.items()
            if job.get("status") in {"ready", "cancelled", "failed"}
            and now - job.get("updated_at", now) > ARCHIVE_JOB_TTL_SECONDS
        ]
        for job_id in expired:
            temp_zip_path = archive_jobs[job_id].get("temp_zip_path")
            remove_archive_temp_file(temp_zip_path, job_id, "expiry cleanup")
            del archive_jobs[job_id]
            print(f"expired job {job_id}")


def resolve_archive_folder(folder_path):
    print(f"resolving folder path: {folder_path!r}")
    # media_root = Path(get_media_root()).resolve()
    # absolute_path = (media_root / str(folder_path).lstrip("/\\")).resolve()
    absolute_path = Path(folder_path).resolve()
    if not absolute_path.is_dir():
        print(f"rejected missing or non-directory path: {absolute_path}")
        return None
    if not is_path_within_configured_roots(str(absolute_path)):
        print(f"rejected path outside configured roots: {absolute_path}")
        return None
    print(f"resolved folder: {absolute_path}")
    return absolute_path


def archive_job_snapshot(job_id):
    with archive_jobs_lock:
        job = archive_jobs.get(job_id)
        if not job:
            print(f"status requested for unknown job {job_id}")
            return None
        snapshot = {
            "job_id": job_id,
            "status": job["status"],
            "progress": job["progress"],
            "total_bytes": job["total_bytes"],
            "processed_bytes": job["processed_bytes"],
            "folder_name": job["folder_name"],
            "error": job.get("error"),
        }
    print(f"status {job_id}: {snapshot['status']} ({snapshot['progress']}%)")
    return snapshot


def archive_job_cancelled(job_id):
    with archive_jobs_lock:
        return archive_jobs.get(job_id, {}).get("status") in {"cancelling", "cancelled"}


def create_archive_job(job_id, absolute_path, temp_zip_path):
    print(f"worker started for job {job_id}: {absolute_path}")
    try:
        files = []
        total_bytes = 0
        with archive_jobs_lock:
            archive_jobs[job_id]["status"] = "scanning"
            archive_jobs[job_id]["updated_at"] = time()
        print(f"job {job_id}: scanning files")

        for root, dirs, filenames in os.walk(absolute_path, followlinks=False):
            dirs[:] = [directory for directory in dirs if not Path(root, directory).is_symlink()]
            for filename in filenames:
                source_path = Path(root, filename)
                if source_path.is_symlink() or not source_path.is_file():
                    continue
                file_size = source_path.stat().st_size
                files.append((source_path, os.path.relpath(source_path, absolute_path)))
                total_bytes += file_size

        with archive_jobs_lock:
            archive_jobs[job_id]["total_bytes"] = total_bytes
            archive_jobs[job_id]["status"] = "zipping"
            archive_jobs[job_id]["updated_at"] = time()
        print(f"job {job_id}: found {len(files)} files ({total_bytes} bytes); packaging without compression")

        with zipfile.ZipFile(temp_zip_path, "w", zipfile.ZIP_STORED,allowZip64=True) as zip_file:
            for source_path, archive_name in files:
                if archive_job_cancelled(job_id):
                    raise InterruptedError("Archive creation cancelled")
                print(f"job {job_id}: adding {archive_name}")
                zip_info = zipfile.ZipInfo.from_file(source_path, archive_name)
                with source_path.open("rb") as source, zip_file.open(zip_info, "w", force_zip64=True) as destination:
                    while True:
                        chunk = source.read(ARCHIVE_CHUNK_SIZE)
                        if not chunk:
                            break
                        destination.write(chunk)
                        with archive_jobs_lock:
                            job = archive_jobs[job_id]
                            job["processed_bytes"] += len(chunk)
                            job["progress"] = round(
                                job["processed_bytes"] / total_bytes * 100, 2
                            ) if total_bytes else 100.0
                            job["updated_at"] = time()
                        if archive_job_cancelled(job_id):
                            raise InterruptedError("Archive creation cancelled")
                print(f"job {job_id}: added {archive_name}")

        with archive_jobs_lock:
            archive_jobs[job_id]["status"] = "ready"
            archive_jobs[job_id]["progress"] = 100.0
            archive_jobs[job_id]["updated_at"] = time()
        print(f"job {job_id}: ready at {temp_zip_path}")
    except InterruptedError:
        remove_archive_temp_file(temp_zip_path, job_id, "cancellation")
        with archive_jobs_lock:
            archive_jobs[job_id]["status"] = "cancelled"
            archive_jobs[job_id]["updated_at"] = time()
            print(f"job {job_id}: cancelled and temporary archive removed")
    except Exception as error:
        remove_archive_temp_file(temp_zip_path, job_id, "failure cleanup")
        with archive_jobs_lock:
            archive_jobs[job_id]["status"] = "failed"
            archive_jobs[job_id]["error"] = str(error)
            archive_jobs[job_id]["updated_at"] = time()
        print(f"job {job_id}: failed: {error}")


@app.route('/downloadFolderToClient', methods=['POST'])
def download_folder_to_client():
    print("archive creation requested")
    cleanup_archive_jobs()
    data = request.get_json(silent=True) or request.form
    folder_path = data.get('filePath')
    absolute_path = resolve_archive_folder(folder_path) if folder_path else None
    if absolute_path is None:
        print("archive request rejected: folder not found")
        return jsonify({"error": "Target folder path not found on server.", "status": "Failed"}), 404
    folder_name= absolute_path.name
    job_id = uuid.uuid4().hex
    temp_zip_path = os.path.join(tempfile.gettempdir(), f"downloader-{job_id}-[{folder_name}].zip")
    with open(temp_zip_path, "xb"):
        pass
    with archive_jobs_lock:
        archive_jobs[job_id] = {
            "status": "queued", "progress": 0.0, "total_bytes": 0,
            "processed_bytes": 0, "folder_name": absolute_path.name,
            "temp_zip_path": temp_zip_path, "updated_at": time(), "error": None,
        }
    thread = threading.Thread(target=create_archive_job, args=(job_id, absolute_path, temp_zip_path), daemon=True)
    thread.start()
    print(f"job {job_id}: queued for {absolute_path} with temporary archive {temp_zip_path}")
    return jsonify({"status": "queued", "job_id": job_id , "folder_name": folder_name}), 202


@app.route('/folderDownloadProgress/<job_id>', methods=['GET'])
def folder_download_progress(job_id):
    print(f"progress endpoint called for job {job_id}")
    cleanup_archive_jobs()
    snapshot = archive_job_snapshot(job_id)
    if snapshot is None:
        return jsonify({"error": "Archive job not found"}), 404
    return jsonify(snapshot), 200


@app.route('/cancelFolderDownload/<job_id>', methods=['POST'])
def cancel_folder_download(job_id):
    print(f"cancel requested for job {job_id}")
    with archive_jobs_lock:
        job = archive_jobs.get(job_id)
        if job is None:
            print(f"cancel rejected for unknown job {job_id}")
            return jsonify({"error": "Archive job not found"}), 404
        if job["status"] in {"queued", "scanning", "zipping"}:
            job["status"] = "cancelling"
            job["updated_at"] = time()
            print(f"job {job_id}: marked cancelling")
        else:
            print(f"job {job_id}: cancel ignored in status {job['status']}")
    return jsonify({"status": "cancelling", "job_id": job_id}), 202


@app.route('/downloadFolderToClient/<job_id>', methods=['GET'])
def download_folder_archive(job_id):
    print(f"download requested for job {job_id}")
    with archive_jobs_lock:
        job = archive_jobs.get(job_id)
        if job is None:
            print(f"download rejected for unknown job {job_id}")
            return jsonify({"error": "Archive job not found"}), 404
        if job["status"] != "ready":
            print(f"download rejected for job {job_id}: status {job['status']}")
            return jsonify({"error": f"Archive is {job['status']}"}), 409
        temp_zip_path = job["temp_zip_path"]
        download_name = f"{job['folder_name']}.zip"
        archive_size = os.path.getsize(temp_zip_path)

    def stream_archive():
        try:
            with open(temp_zip_path, "rb") as archive_file:
                while True:
                    chunk = archive_file.read(ARCHIVE_CHUNK_SIZE)
                    if not chunk:
                        break
                    yield chunk
        finally:
            remove_archive_temp_file(temp_zip_path, job_id, "download cleanup")
            with archive_jobs_lock:
                archive_jobs.pop(job_id, None)
            print(f"job {job_id}: download stream closed and temporary archive removed")

    response = Response(stream_archive(), mimetype="application/zip", direct_passthrough=True)
    response.headers["Content-Disposition"] = f'attachment; filename="{download_name}"'
    response.headers["Content-Length"] = str(archive_size)
    return response

@app.route("/archiveJobs", methods=["GET"])
def list_archive_jobs():
    cleanup_archive_jobs()
    with archive_jobs_lock:
        jobs_snapshot = [
            {
                "job_id": job_id,
                "status": job["status"],
                "progress": job["progress"],
                "total_bytes": job["total_bytes"],
                "processed_bytes": job["processed_bytes"],
                "folder_name": job["folder_name"],
                "error": job.get("error"),
            }
            for job_id, job in archive_jobs.items()
        ]
    return jsonify(jobs_snapshot), 200

@app.route('/cleanupArchiveJobs', methods=['POST'])
def cleanup_archive_jobs_endpoint():
    cleanup_archive_jobs(True)  # Force cleanup of all completed, cancelled, or failed jobs
    return jsonify({"status": "Cleanup completed"}), 200

@app.route('/cancel', methods=['POST'])
def cancel_download():
    data = request.get_json() or {}
    identifier = data.get('identifier')
    idx = data.get('idx')

    if not identifier or not idx:
        return jsonify({"error": "Both 'identifier' and 'idx' are required."}), 400

    task_key = f"{identifier}_{idx}"

    with progress_lock:
        if task_key in progress_store:
            current_progress = progress_store[task_key].get("progress", 0.0)
            if current_progress in (100.0, -2.0):
                return jsonify({"message": "Download is no longer active.", "task_id": task_key}), 200
            download_cancel_requests[task_key] = True
            return jsonify({"message": "Download cancellation requested.", "task_id": task_key}), 200
        
    return jsonify({"error": "Task active reference track not found."}), 404

@app.route('/cancelBatch', methods=['POST'])
def cancel_batch_download():
    """
    POST Endpoint: Receives JSON payload and cancels the batch download.
    """
    data = request.get_json() or {}
    task_ids = data.get('task_ids', [])

    if not task_ids or not isinstance(task_ids, list):
        return jsonify({"error": "A list of task_ids is required.", "status": "Failed"}), 400

    cancelled_tasks = []

    with progress_lock:
        for task_key in task_ids:
            if task_key in progress_store:
                current_progress = progress_store[task_key].get("progress", 0.0)
                if current_progress in (100.0, -2.0):
                    continue
                download_cancel_requests[task_key] = True
                cancelled_tasks.append(task_key)

    return jsonify({
        "status": "Success",
        "message": f"Batch download cancellation requested for {len(cancelled_tasks)} active tasks.", 
        "task_ids": cancelled_tasks
    }), 200

@app.route('/progress/<identifier>/<idx>', methods=['GET'])
def get_progress(identifier, idx):
    """
    GET Endpoint: Frontend polls this method to get the percentage.
    """
    task_key = f"{identifier}_{idx}"
    
    with progress_lock:
        if task_key not in progress_store:
            return jsonify({"progress": 0.0, "status": "Not started or task not found"}), 404
    with progress_lock:
        current_progress = progress_store[task_key].to_dict()  # Safely convert to a standard dictionary for JSON serialization
        cancellation_requested = download_cancel_requests.get(task_key, False)
    if cancellation_requested or current_progress.get("progress") == -1.0:
        return jsonify({
            "progress": current_progress.get("progress", 0.0),
            "status": "Cancelling"
        }), 200
    if current_progress.get("progress") == -2.0:
        with progress_lock:
            progress_store.pop(task_key, None) # Clean up failed task
            download_cancel_requests.pop(task_key, None)
            with batch_progress_lock:
                if task_key in batch_progress_store: batch_progress_store.remove(task_key)
        return jsonify({"progress": 0.0, "status": "Failed"}), 500
    elif current_progress.get("progress") == 100.0:
        with progress_lock:
            progress_store.pop(task_key, None) # Clean up completed task
            download_cancel_requests.pop(task_key, None)
            with batch_progress_lock:
                if task_key in batch_progress_store: batch_progress_store.remove(task_key)
        return jsonify({"progress": 100.0, "status": "Completed"}), 200
        
    return jsonify({"progress": current_progress.get("progress"), "status": "Downloading"}), 200

@app.route('/batchProgress', methods=['POST'])
def get_batch_progress():
    """
    POST Endpoint: Frontend polls this method to get the aggregated progress of all batch downloads.
    """
    data = request.get_json() or {}
    task_ids = data.get("task_ids", [])
    
    if not task_ids:
        return jsonify({"progress": 0.0, "status": "Empty queue layout"}), 200

    try:
        active_count = 0
        cancelled_count = 0
        failed_count = 0
        completed_count = 0
        accumulated_progress = 0.0
        
        # Track how many requested tasks actually still exist in volatile memory store
        found_in_store_count = 0 

        with progress_lock:
            for task_id in task_ids:
                if task_id in progress_store:
                    found_in_store_count += 1
                    task_val = progress_store[task_id].get("progress", 0.0)
                    
                    if download_cancel_requests.get(task_id, False) or task_val == -1.0:
                        cancelled_count += 1
                    elif task_val == -2.0:
                        failed_count += 1
                        # Force active count increments even for failed items so we can capture individual failure ticks
                        with progress_lock:
                            progress_store.pop(task_id, None)
                            download_cancel_requests.pop(task_id, None)
                            with batch_progress_lock:
                                if task_id in batch_progress_store: batch_progress_store.remove(task_id)
                        active_count += 1 
                    elif task_val == 100.0:
                        completed_count += 1
                        accumulated_progress += 100.0
                        active_count += 1
                    else:
                        accumulated_progress += task_val
                        active_count += 1

        # 1. --- FIXED: If all tasks have vanished cleanly from the memory store ---
        # It means the active threads ran their cleanup routines. Since they aren't here anymore,
        # it means they completed successfully. Return Completed with a clean 200 status.
        if found_in_store_count == 0:
            return jsonify({"progress": 100.0, "status": "Not Found"}), 200

        # 2. Check if the ENTIRE batch was explicitly cancelled
        if cancelled_count == found_in_store_count:
            return jsonify({"progress": 0.0, "status": "Cancelled"}), 200

        if cancelled_count and completed_count + cancelled_count == found_in_store_count:
            return jsonify({"progress": 0.0, "status": "Cancelled"}), 200

        # 3. Check if *every single remaining item* crashed hard organically
        if failed_count == found_in_store_count:
            with progress_lock:
                for task_id in task_ids: 
                    progress_store.pop(task_id, None)
                    download_cancel_requests.pop(task_id, None)
                    with batch_progress_lock:
                        if task_id in batch_progress_store: batch_progress_store.remove(task_id)
            return jsonify({"progress": 0.0, "status": "Failed"}), 500

        # 4. Compute true average math safely
        divisor = active_count - failed_count
        total_progress = round(accumulated_progress / divisor, 2) if divisor > 0 else 0.0

        # 5. Check if everything currently tracked in memory has completed successfully
        if completed_count == found_in_store_count or total_progress >= 100.0:
            with progress_lock:
                for task_id in task_ids:
                    progress_store.pop(task_id, None) 
                    download_cancel_requests.pop(task_id, None)
                    with batch_progress_lock:
                        if task_id in batch_progress_store: batch_progress_store.remove(task_id)
            return jsonify({"progress": 100.0, "status": "Completed"}), 200

        # 6. Default progression frame
        return jsonify({
            "progress": total_progress, 
            "status": "Downloading"
        }), 200

    except Exception as e:
        print(f"Batch processing error exception layer raised: {e}")
        return jsonify({"error": str(e), "status": "Failed"}), 500
    
@app.route('/getProgressStore', methods=['GET'])
def get_progress_store():
    try:
        with progress_lock:
            return jsonify(progress_store.to_dict()), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/clearProgressStore', methods=['POST'])
def clear_progress_store():
    with progress_lock:
        cleared_count = len(progress_store)
        progress_store.clear()
        download_cancel_requests.clear()
    print(f"Cleared {cleared_count} download progress store entries")
    return jsonify({"status": "Progress store cleared", "cleared": cleared_count}), 200

@app.route('/getBatchProgressStore', methods=['GET'])
def get_batch_progress_store():
    try:
        with batch_progress_lock:
            batch_ids = set(batch_progress_store)  # Convert to set for faster lookup

            with progress_lock:
            # Filter the dictionary
                filtered_store = {
                task_id: dict(data) for task_id, data in progress_store.items() if task_id in batch_ids
                }
        return jsonify(filtered_store), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/clearBatchProgressStore', methods=['POST'])
def clear_batch_progress_store():
    with batch_progress_lock:
        cleared_count = len(batch_progress_store)
        batch_progress_store.clear()
    print(f"Cleared {cleared_count} batch progress store entries")
    return jsonify({"status": "Batch progress store cleared", "cleared": cleared_count}), 200

EPISODE_REGEX = re.compile(r'\b(?:S(\d{1,2})E|(\d{1,2})X)(\d{1,2})\b', re.IGNORECASE)
def extract_season_episode(filename):
    """
    Extracts (season, episode) as integers for sorting.
    If no match is found, returns a high fallback tuple so unparsed files sort to the bottom.
    """
    match = EPISODE_REGEX.search(filename)
    if match:
        # group(1) is S(__)E, group(2) is (__)X, group(3) is the episode number
        season = match.group(1) or match.group(2)
        episode = match.group(3)
        return (int(season), int(episode))
    
    # Fallback for files matching no regex rules (sorted alphabetically at the end)
    return (9999, 9999, filename)

def format_size(size_bytes):
    if size_bytes >= 1073741824:  # 1024^3
        return f"{size_bytes / 1073741824:.2f} GB"
    elif size_bytes >= 1048576:    # 1024^2
        return f"{size_bytes / 1048576:.2f} MB"
    elif size_bytes >= 1024:
        return f"{size_bytes / 1024:.2f} KB"
    else:
        return f"{size_bytes} B"
    
@app.route('/getSuperFolderInfo', methods=['POST'])
def get_super_folder_info():
    """
    GET Endpoint: Retrieve information about a specific folder and its subfolders.
    """
    try:
        folder_path = request.json.get('path', None)
        if not folder_path:
            return jsonify({"error": "Folder parameter is required"}), 400
        

        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404

        folders = [
    {
        "key": os.path.join(folder_path, entry.name),
        "title": entry.name,
        "isLeaf": not has_subfolders(entry.path),
    }
    for entry in os.scandir(folder_path)
    if entry.is_dir(follow_symlinks=False)
]
        number_of_folders = len(folders)
        return jsonify({
            "name": os.path.basename(folder_path),
            "numberOfFolders": number_of_folders,
            "path": folder_path,
            "folders": folders
        }), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

def has_subfolders(path):
    try:
        with os.scandir(path) as entries:
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        return True
                except OSError:
                    continue
    except OSError:
        # Unknown accessibility should remain expandable rather than hidden.
        return True

    return False

@app.route('/getItems', methods=['GET'])
def get_items():
    """
    GET Endpoint: Retrieve items from a specific folder, sorting matching files by Season/Episode.
    """
    try:
        folder = request.args.get('folder', "")
        show_files = request.args.get('showFiles', 'true').lower() == 'true'
        only_subs = request.args.get('onlySubs', 'false').lower() == 'true'
        # folder_path = os.path.join(get_media_root(), folder)
        folder_path = folder
        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404
        if not is_path_within_configured_roots(folder_path):
            return jsonify({"error": "Access to the specified folder is not allowed. It must be within the configured media roots."}), 403

        folders = []
        files_matching = []
        files_other = []

        for filename in os.listdir(folder_path):
            filepath = os.path.join(folder_path, filename)

            if only_subs and not filename.lower().endswith(('.srt', '.sub', '.vtt' , '.ass')):
                continue

            if os.path.isdir(filepath):
                if filename != "stremio-server":
                    total_size = 0
                    for root, dirs, files in os.walk(filepath):
                        for f in files:
                            fp = os.path.join(root, f)
                            if os.path.exists(fp):
                                total_size += os.path.getsize(fp)

                    folders.append({
                        "name": filename + "/",
                        "size": format_size(total_size), 
                        "numberOfItems": len(os.listdir(filepath)),
                        "numberOfFolders": len([d for d in os.listdir(filepath) if os.path.isdir(os.path.join(filepath, d))]),
                    })
                    
            elif os.path.isfile(filepath) and show_files:
                # Check if file matches the Season/Episode regex pattern
                if EPISODE_REGEX.search(filename) and filename.lower().endswith(('.mp4', '.mkv', '.avi', '.mov', '.wmv')):
                    files_matching.append({"name": filename, "size": format_size(os.path.getsize(filepath))})
                else:
                    files_other.append({"name": filename, "size": format_size(os.path.getsize(filepath)), "fullpath": filepath})

        # 1. Sort the matching files cleanly by Season number, then Episode number
        files_matching.sort(key=lambda x: extract_season_episode(x['name'] if isinstance(x, dict) else x))
        
        # 2. Sort other files and folders alphabetically
        folders.sort(key=lambda x: x['name'].lower())
        files_other.sort(key=lambda x: x['name'].lower())

        # Combine them: Folders first, then beautifully ordered episodes, then misc files
        combined_items = folders + files_matching + files_other
        
        return jsonify({"items": combined_items}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

def isSeriesFolder(folder_path):
    """
    Determines if a folder path indicates it is a series folder.
    """
    return len(folder_path.replace(get_configured_media_folder("TVShowsFolder", "")+"/", "").split("/")) == 1

def isSeasonsFolder(folder_path):
    """
    Determines if a folder path indicates it is a seasons folder.
    """
    return len(folder_path.replace(get_configured_media_folder("TVShowsFolder", "")+"/", "").split("/")) == 2 and os.path.basename(folder_path).lower().startswith("season")

def isMoviesFolder(folder_path):
    """
    Determines if a folder path indicates it is a movies folder.
    """
    return len(folder_path.replace(get_configured_media_folder("MoviesFolder", "")+"/", "").split("/")) == 1

def isEpisodeFolder(folder_path):
    """
    Determines if a folder path indicates it is an episode folder.
    """
    return len(folder_path.replace(get_configured_media_folder("TVShowsFolder", "")+"/", "").split("/")) == 3

def getSeasonPosterFromTVMaze(ttid):
    """
    Fetches the season poster from TVMaze API based on the provided ttid.
    """
    try:
        response1 = requests.get(f"https://api.tvmaze.com/lookup/shows?imdb={ttid.split(':')[0]}")
        if response1.status_code == 200:
            data = response1.json()
            tvmaze_id = data.get("id", None)
            if tvmaze_id and isinstance(tvmaze_id, int):
                response2 = requests.get(f"https://api.tvmaze.com/shows/{tvmaze_id}/seasons")
                if response2.status_code == 200:
                    data2 = response2.json()
                    season_number = int(ttid.split(':')[1]) 
                    video_data = next((season for season in data2 if season.get("number") == season_number), None)
                    if video_data:
                        return video_data.get("image", {}).get("original", None)
    except Exception as e:
        print(f"Error fetching season poster from TVMaze: {e}")
    return None

def getItemsWithDataInternal(folder_path :str):
    db_config = getDatabaseConfig()
    if not db_config:
        raise Exception("Database configuration not found.")

    if not os.path.exists(folder_path):
        raise Exception("Folder not found.")
    if not is_path_within_configured_roots(folder_path):
        raise Exception("Access to the specified folder is not allowed. It must be within the configured media roots.")

    folders = []
    files = []

    for pathname in os.listdir(folder_path):
        path = os.path.join(folder_path, pathname)

        if pathname != "stremio-server" and os.path.isdir(path):
            total_size = 0
            num_items = 0
            num_folders = 0

            for i, (root, dirs, filenames) in enumerate(os.walk(path)):
                if i == 0:
                    num_folders = len(dirs)
                    num_items = num_folders + len(filenames)
                for f in filenames:
                    try:
                        total_size += os.path.getsize(os.path.join(root, f))
                    except OSError:
                        pass

            folderentry = {
                "itemname": pathname,
                "size": format_size(total_size),
                "numberOfItems": num_items,
                "numberOfFolders": num_folders,
                "fullpath": path,
                "type": FileType.folder.value
            }

            if isSeriesFolder(path):
                basic_data = fbdut.getBasicMediaDataIndirectParent(db_config, path)
                if basic_data:
                    folderentry.update({
                        "ttid": basic_data.ttid.split(":")[0],
                        "title": basic_data.seriesTitle,
                        "poster": basic_data.seriesPoster,
                        "mediaType": MediaType.series.value
                    })

            if isSeasonsFolder(path):
                basic_data = fbdut.getBasicMediaDataIndirectParent(db_config, path)
                if basic_data:
                    folderentry.update({
                        "ttid": ":".join(basic_data.ttid.split(":")[0:2]),
                        "title": os.path.basename(path),
                        "poster": getSeasonPosterFromTVMaze(basic_data.ttid),
                        "mediaType": MediaType.season.value
                    })
                    folderentry["episodeInfo"] = {
                        "seriesTitle": basic_data.seriesTitle,
                    }

            if isMoviesFolder(path):
                basic_data = fbdut.getBasicMediaDataDirectParent(db_config, path)
                if basic_data:
                    folderentry.update({
                        "ttid": basic_data.ttid,
                        "title": basic_data.title,
                        "poster": basic_data.poster,
                        "mediaType": MediaType.movie.value
                    })
            
            if isEpisodeFolder(path):
                basic_data = fbdut.getBasicMediaDataDirectParent(db_config, path)
                if basic_data:
                    folderentry.update({
                        "ttid": basic_data.episodeTtid,
                        "title": basic_data.title,
                        "poster": basic_data.poster,
                        "mediaType": MediaType.episode.value
                    })

                    series_ttid = (
                        basic_data.ttid.split(":", 1)[0]
                        if basic_data.ttid and ":" in basic_data.ttid
                        else None
                    )
                    
                    if series_ttid or basic_data.episodeSeason is not None or basic_data.episodeNumber is not None or basic_data.seriesTitle is not None:
                        folderentry["episodeInfo"] = {
                            "seriesTtid": series_ttid,
                            "season": basic_data.episodeSeason,
                            "episode": basic_data.episodeNumber,
                            "seriesTitle": basic_data.seriesTitle,
                        }
            folders.append(folderentry)
                
        else:
            entry = {
            "itemname": pathname,
            "size": format_size(os.path.getsize(path)),
            "fullpath": path,
            "type": FileType.file.value
            }

            basic_data = fbdut.getBasicMediaData(db_config, path)
            if basic_data:
                entry.update({
                    "ttid": basic_data.episodeTtid or basic_data.ttid,
                    "title": basic_data.title,
                    "poster": basic_data.poster,
                })

                series_ttid = (
                    basic_data.ttid.split(":", 1)[0]
                    if basic_data.ttid and ":" in basic_data.ttid
                    else None
                )

                entry["mediaType"] = MediaType.episode.value if basic_data.seriesTitle else MediaType.movie.value

                if series_ttid or basic_data.episodeSeason is not None or basic_data.episodeNumber is not None or basic_data.seriesTitle is not None:
                    entry["episodeInfo"] = {
                        "seriesTtid": series_ttid,
                        "season": basic_data.episodeSeason,
                        "episode": basic_data.episodeNumber,
                        "seriesTitle": basic_data.seriesTitle,
                    }

            files.append(entry)
    
    # 2. Sort other files and folders alphabetically
    folders.sort(key=lambda x: x['itemname'].lower())
    files.sort(key=lambda x: x['itemname'].lower())

    # Combine them: Folders first, then beautifully ordered episodes, then misc files
    combined_items = folders + files
    
    return combined_items

@app.route('/getItemsWithData', methods=['GET'])
def get_items_with_data():
    """
    GET Endpoint: Retrieve items from a specific folder, sorting matching files by Season/Episode.
    """
    try:
        db_config = getDatabaseConfig()
        if not db_config:
            return jsonify({"error": "DB connection is not configured."}), 500

        folder_path = request.args.get('folder', "")
        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404
        if not is_path_within_configured_roots(folder_path):
            return jsonify({"error": "Access to the specified folder is not allowed. It must be within the configured media roots."}), 403

        folders = []
        files = []

        for pathname in os.listdir(folder_path):
            path = os.path.join(folder_path, pathname)

            if pathname != "stremio-server" and os.path.isdir(path):
                total_size = 0
                num_items = 0
                num_folders = 0

                for i, (root, dirs, filenames) in enumerate(os.walk(path)):
                    if i == 0:
                        num_folders = len(dirs)
                        num_items = num_folders + len(filenames)
                    for f in filenames:
                        try:
                            total_size += os.path.getsize(os.path.join(root, f))
                        except OSError:
                            pass

                folderentry = {
                    "itemname": pathname,
                    "size": format_size(total_size),
                    "numberOfItems": num_items,
                    "numberOfFolders": num_folders,
                    "fullpath": path,
                    "type": FileType.folder.value
                }

                if isSeriesFolder(path):
                    basic_data = fbdut.getBasicMediaDataIndirectParent(db_config, path)
                    if basic_data:
                        folderentry.update({
                            "ttid": basic_data.ttid.split(":")[0],
                            "title": basic_data.seriesTitle,
                            "poster": basic_data.seriesPoster,
                            "mediaType": MediaType.series.value
                        })

                if isSeasonsFolder(path):
                    basic_data = fbdut.getBasicMediaDataIndirectParent(db_config, path)
                    if basic_data:
                        folderentry.update({
                            "ttid": ":".join(basic_data.ttid.split(":")[0:2]),
                            "title": os.path.basename(path),
                            "poster": getSeasonPosterFromTVMaze(basic_data.ttid),
                            "mediaType": MediaType.season.value
                        })
                        folderentry["episodeInfo"] = {
                            "seriesTitle": basic_data.seriesTitle,
                        }

                if isMoviesFolder(path):
                    basic_data = fbdut.getBasicMediaDataDirectParent(db_config, path)
                    if basic_data:
                        folderentry.update({
                            "ttid": basic_data.ttid,
                            "title": basic_data.title,
                            "poster": basic_data.poster,
                            "mediaType": MediaType.movie.value
                        })
                
                if isEpisodeFolder(path):
                    basic_data = fbdut.getBasicMediaDataDirectParent(db_config, path)
                    if basic_data:
                        folderentry.update({
                            "ttid": basic_data.episodeTtid,
                            "title": basic_data.title,
                            "poster": basic_data.poster,
                            "mediaType": MediaType.episode.value
                        })

                        series_ttid = (
                            basic_data.ttid.split(":", 1)[0]
                            if basic_data.ttid and ":" in basic_data.ttid
                            else None
                        )
                        
                        if series_ttid or basic_data.episodeSeason is not None or basic_data.episodeNumber is not None or basic_data.seriesTitle is not None:
                            folderentry["episodeInfo"] = {
                                "seriesTtid": series_ttid,
                                "season": basic_data.episodeSeason,
                                "episode": basic_data.episodeNumber,
                                "seriesTitle": basic_data.seriesTitle,
                            }
                folders.append(folderentry)
                    
            else:
                entry = {
                "itemname": pathname,
                "size": format_size(os.path.getsize(path)),
                "fullpath": path,
                "type": FileType.file.value
                }

                basic_data = fbdut.getBasicMediaData(db_config, path)
                if basic_data:
                    entry.update({
                        "ttid": basic_data.episodeTtid or basic_data.ttid,
                        "title": basic_data.title,
                        "poster": basic_data.poster,
                    })

                    series_ttid = (
                        basic_data.ttid.split(":", 1)[0]
                        if basic_data.ttid and ":" in basic_data.ttid
                        else None
                    )

                    entry["mediaType"] = MediaType.episode.value if basic_data.seriesTitle else MediaType.movie.value

                    if series_ttid or basic_data.episodeSeason is not None or basic_data.episodeNumber is not None or basic_data.seriesTitle is not None:
                        entry["episodeInfo"] = {
                            "seriesTtid": series_ttid,
                            "season": basic_data.episodeSeason,
                            "episode": basic_data.episodeNumber,
                            "seriesTitle": basic_data.seriesTitle,
                        }

                files.append(entry)
        
        # 2. Sort other files and folders alphabetically
        folders.sort(key=lambda x: x['itemname'].lower())
        files.sort(key=lambda x: x['itemname'].lower())

        # Combine them: Folders first, then beautifully ordered episodes, then misc files
        combined_items = folders + files
        
        return jsonify({"items": combined_items}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getItemWithData', methods=['GET'])
def get_item_with_data():
    """
    GET Endpoint: Retrieve items from a specific folder, sorting matching files by Season/Episode.
    """
    try:
        db_config = getDatabaseConfig()
        if not db_config:
            return jsonify({"error": "DB connection is not configured."}), 500

        item_path = request.args.get('path', "")
        if not os.path.exists(item_path):
            return jsonify({"error": "Item not found"}), 404
        if not is_path_within_configured_roots(item_path):
            return jsonify({"error": "Access to the specified item is not allowed. It must be within the configured media roots."}), 403

        final_entry = None

        if item_path != "stremio-server" and os.path.isdir(item_path):
            total_size = 0
            num_items = 0
            num_folders = 0

            for i, (root, dirs, filenames) in enumerate(os.walk(item_path)):
                if i == 0:
                    num_folders = len(dirs)
                    num_items = num_folders + len(filenames)
                for f in filenames:
                    try:
                        total_size += os.path.getsize(os.path.join(root, f))
                    except OSError:
                        pass

            final_entry = {
                "itemname": os.path.basename(item_path),
                "size": format_size(total_size),
                "numberOfItems": num_items,
                "numberOfFolders": num_folders,
                "fullpath": item_path,
                "type": FileType.folder.value
            }

            if isSeriesFolder(item_path):
                basic_data = fbdut.getBasicMediaDataIndirectParent(db_config, item_path)
                if basic_data:
                    final_entry.update({
                        "ttid": basic_data.ttid.split(":")[0],
                        "title": basic_data.seriesTitle,
                        "poster": basic_data.seriesPoster,
                        "mediaType": MediaType.series.value,
                    })

            if isSeasonsFolder(item_path):
                basic_data = fbdut.getBasicMediaDataIndirectParent(db_config, item_path)
                if basic_data:
                    final_entry.update({
                        "ttid": ":".join(basic_data.ttid.split(":")[0:2]),
                        "title": os.path.basename(item_path),
                        "poster": getSeasonPosterFromTVMaze(basic_data.ttid),
                        "mediaType": MediaType.season.value,
                    })
                    final_entry["episodeInfo"] = {
                        "seriesTitle": basic_data.seriesTitle,
                    }

            if isMoviesFolder(item_path):
                basic_data = fbdut.getBasicMediaDataDirectParent(db_config, item_path)
                if basic_data:
                    final_entry.update({
                        "ttid": basic_data.ttid,
                        "title": basic_data.title,
                        "poster": basic_data.poster,
                        "mediaType": MediaType.movie.value,
                    })
            
            if isEpisodeFolder(item_path):
                basic_data = fbdut.getBasicMediaDataDirectParent(db_config, item_path)
                if basic_data:
                    final_entry.update({
                        "ttid": basic_data.episodeTtid,
                        "title": basic_data.title,
                        "poster": basic_data.poster,
                        "mediaType": MediaType.episode.value,
                    })

                    series_ttid = (
                        basic_data.ttid.split(":", 1)[0]
                        if basic_data.ttid and ":" in basic_data.ttid
                        else None
                    )
                    
                    if series_ttid or basic_data.episodeSeason is not None or basic_data.episodeNumber is not None or basic_data.seriesTitle is not None:
                        final_entry["episodeInfo"] = {
                            "seriesTtid": series_ttid,
                            "season": basic_data.episodeSeason,
                            "episode": basic_data.episodeNumber,
                            "seriesTitle": basic_data.seriesTitle,
                        }
                
        else:
            final_entry = {
            "itemname": os.path.basename(item_path),
            "size": format_size(os.path.getsize(item_path)),
            "fullpath": item_path,
            "type": FileType.file.value
            }

            basic_data = fbdut.getBasicMediaData(db_config, item_path)
            if basic_data:
                final_entry.update({
                    "ttid": basic_data.episodeTtid or basic_data.ttid,
                    "title": basic_data.title,
                    "poster": basic_data.poster,
                })

                series_ttid = (
                    basic_data.ttid.split(":", 1)[0]
                    if basic_data.ttid and ":" in basic_data.ttid
                    else None
                )
                final_entry["mediaType"] = MediaType.episode.value if basic_data.seriesTitle else MediaType.movie.value
                
                if series_ttid or basic_data.episodeSeason is not None or basic_data.episodeNumber is not None or basic_data.seriesTitle is not None:
                    final_entry["episodeInfo"] = {
                        "seriesTtid": series_ttid,
                        "season": basic_data.episodeSeason,
                        "episode": basic_data.episodeNumber,
                        "seriesTitle": basic_data.seriesTitle,
                    }
    
        
        return jsonify(final_entry), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getFolderInfo', methods=['GET'])
def get_folder_info():
    """
    GET Endpoint: Retrieve information about a specific folder.
    """
    try:
        folder = request.args.get('folder', "")
        folder_path = folder

        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404
        if not is_path_within_configured_roots(folder):
            return jsonify({"error": "Access to the specified folder is not allowed. It must be within the configured media roots."}), 403

        total_size = get_folder_size(folder_path)
        number_of_items = len([f for f in os.listdir(folder_path) if os.path.isfile(os.path.join(folder_path, f))])
        number_of_folders = len([d for d in os.listdir(folder_path) if os.path.isdir(os.path.join(folder_path, d))])

        return jsonify({
            "name": os.path.basename(folder_path),
            "size": format_size(total_size),
            "numberOfItems": number_of_items,
            "numberOfFolders": number_of_folders,
            "path": folder_path
        }), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getEmbeddedSubtitles', methods=['POST'])
def get_embedded_subtitles():
    """
    POST Endpoint: Retrieve subtitle files embedded in a video file.
    """
    try:
        file = request.get_json().get('file', "")
        if not file or file.strip() == "":
            return jsonify({"error": "File parameter is required"}), 400
        if not is_path_within_configured_roots(file):
            return jsonify({"error": "Access to the specified file is not allowed. It must be within the configured media roots."}), 403
        file_path =  file
        print(f"Fetching subtitles for file: {file_path}")
        if not os.path.exists(file_path):
            return jsonify({"error": "File not found"}), 404
        if not os.path.isfile(file_path):
            return jsonify({"error": "Specified path is not a file"}), 400


        # Probe the video file to extract its stream architecture
        probe = ffmpeg.probe(file_path)
        
        # Filter the streams to look specifically for a subtitle track
        subtitle_streams = [stream for stream in probe['streams'] if stream['codec_type'] == 'subtitle']

        subtitles = []
        for stream in subtitle_streams:
            tags = stream.get('tags', {})
            lang_code = tags.get('language', 'unknown')
            # Translate the code using pycountry
            full_language_name = 'unknown'
            if lang_code != 'unknown':
                try:
                    # .lookup() works for both 2-letter and 3-letter codes (e.g., 'en', 'eng')
                    full_language_name = pycountry.languages.lookup(lang_code).name
                except LookupError:
                    # If pycountry doesn't recognize the code, fallback to the raw code
                    full_language_name = lang_code
            title = tags.get('title', 'unknown')
            subtitles.append(
                title if title != 'unknown' and title.strip() != '' else full_language_name + "."+ str(stream.get('codec_name'))
            )
    
        return jsonify({"subtitles": subtitles}), 200
    except ffmpeg.Error as e:
        return jsonify({"error": str(e)}), 500
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getFolderSize', methods=['GET'])
def get_folder_size_endpoint():
        """Calculates total size of a specific directory in bytes."""
        folder = request.args.get('folder', "")
        folder_path = folder
        total_size = 0
        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404
        if not is_path_within_configured_roots(folder):
            return jsonify({"error": "Access to the specified folder is not allowed."}), 403
        for root, dirs, files in os.walk(folder_path):
            for f in files:
                fp = os.path.join(root, f)
                if os.path.exists(fp):
                    total_size += os.path.getsize(fp)
        return jsonify({"size": format_size(total_size)}), 200

def get_folder_size(folder_path):
    """Calculates total size of a specific directory in bytes."""
    total_size = 0
    if not os.path.exists(folder_path):
        return 0
    for root, dirs, files in os.walk(folder_path):
        for f in files:
            fp = os.path.join(root, f)
            if os.path.exists(fp):
                total_size += os.path.getsize(fp)
    return total_size

@app.route('/getUsageStats', methods=['GET'])
def get_usage_stats():
    try:
        # Drive-wide stats come from shutil (based on the root partition)
        total, _, _ = shutil.disk_usage("/")
        
        # Specific folder sizes must be calculated manually
        movie_folder = get_configured_media_folder("MoviesFolder", "Movies")
        tv_folder = get_configured_media_folder("TVShowsFolder", "TV-Shows")
        used_media = get_folder_size(movie_folder) + get_folder_size(tv_folder)
        used_stremio = get_folder_size(get_configured_media_folder("StremioFolder", "stremio-server"))
        
        return jsonify({
            "total": format_size(total),
            "used": format_size(used_media),
            "usedStremio": format_size(used_stremio)
        }), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/deleteFolder', methods=['POST'])
def delete_folder():
    data = request.get_json() or {}
    folder = data.get('folder')

    if not folder:
        return jsonify({"error": "Folder name is required"}), 400

    if not is_path_within_configured_roots(folder):
        return jsonify({"error": "Access to the specified folder is not allowed."}), 403

    try:
        # media_root = get_media_root()
        protected_folders = {
            os.path.abspath(get_configured_media_folder("StremioFolder", "stremio-server")),
            # os.path.abspath(media_root),
            os.path.abspath(get_configured_media_folder("MoviesFolder", "Movies")),
            os.path.abspath(get_configured_media_folder("TVShowsFolder", "TV-Shows")),
        }
        # folder_path = os.path.join(media_root, folder)
        folder_path = folder
        if os.path.abspath(folder_path) in protected_folders:
            return jsonify({"error": "Cannot delete protected folder"}), 403
        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404
        db_config = getDatabaseConfig()
        if not db_config:
            return jsonify(resp.error_response("DB connection is not configured")), 500 
        if os.path.isdir(folder_path) and not os.listdir(folder_path):
            try:
                children = fbdut.findChildren(db_config, folder_path)
                for child in children:
                    fbdut.deleteBasicMediaData(db_config, child)
            except Exception as e:
                return jsonify({"error": f"Failed to delete folder from database: {str(e)}"}), 500
            os.rmdir(folder_path)  # Only works for empty directories
            return jsonify({"message": "Folder deleted successfully"}), 200
        elif os.path.isdir(folder_path):
            try:
                children = fbdut.findChildren(db_config, folder_path)
                for child in children:
                    fbdut.deleteBasicMediaData(db_config, child)
            except Exception as e:
                return jsonify({"error": f"Failed to delete folder from database: {str(e)}"}), 500
            shutil.rmtree(folder_path)  # Recursively delete non-empty directories
            return jsonify({"message": "Folder and its contents deleted successfully"}), 200
        else:
            return jsonify({"error": "Specified path is not a folder"}), 400
    except OSError as e:
        return jsonify({"error": str(e)}), 500 
    finally:
        refresh_all_libraries()
        write_refresh_libraries_log(initiator='folder_delete')



@app.route('/deleteFile', methods=['POST'])
def delete_file():
    data = request.get_json() or {}
    file_path = data.get('filePath')

    if not file_path:
        return jsonify({"error": "File path is required"}), 400

    if not is_path_within_configured_roots(file_path):
        return jsonify({"error": "Access to the specified file is not allowed."}), 403

    # full_file_path = os.path.join(get_media_root(), file_path)
    full_file_path = file_path
    if not os.path.exists(full_file_path):
        return jsonify({"error": "File not found"}), 404
    db_connection_string = getDatabaseConfig()
    if not db_connection_string:
        return jsonify(resp.error_response("DB connection string is not configured")), 500 
    try:
        if (fbdut.exists(db_connection_string, full_file_path)):
            fbdut.deleteBasicMediaData(db_connection_string, full_file_path)
        os.remove(full_file_path)
        return jsonify({"message": "File deleted successfully"}), 200
    except OSError as e:
        return jsonify({"error": str(e)}), 500
    finally:
        refresh_all_libraries()
        write_refresh_libraries_log(initiator='file_delete')


@app.route('/renameFolder', methods=['POST'])
def rename_folder():
    data = request.get_json() or {}
    folder = data.get('folder')
    newName = data.get('newName')

    connection_string = getDatabaseConfig()
    if not connection_string:
        return jsonify({"error": "DB connection string is not configured"}), 500

    if not folder or not newName:
        return jsonify({"error": "Both 'folder' and 'newName' are required"}), 400
    if not is_path_within_configured_roots(folder):
        return jsonify({"error": "Access to the specified folder is not allowed."}), 403
    try:
        # media_root = get_media_root()
        protected_folders = {
            os.path.abspath(get_configured_media_folder("StremioFolder", "stremio-server")),
            # os.path.abspath(media_root),
            os.path.abspath(get_configured_media_folder("MoviesFolder", "Movies")),
            os.path.abspath(get_configured_media_folder("TVShowsFolder", "TV-Shows")),
        }
        folder_path = folder
        if os.path.abspath(folder_path) in protected_folders:
            return jsonify({"error": "Cannot rename protected folder"}), 403
        parent_dir = os.path.dirname(folder_path)
        new_folder_path = os.path.join(parent_dir, newName)

        if not os.path.exists(folder_path):
            return jsonify({"error": "Folder not found"}), 404

        if os.path.exists(new_folder_path):
            return jsonify({"error": "A folder with that name already exists"}), 400

        os.rename(folder_path, new_folder_path)
        children = fbdut.findChildren(connection_string, folder_path)
        for child in children:
            new_child_path = child.replace(folder_path, new_folder_path, 1)
            performAction(fbdut.renameBasicMediaData, old_path=child, new_path=new_child_path)
        return jsonify({"message": "Folder renamed successfully"}), 200
    except OSError as e:
        return jsonify({"error": str(e)}), 500
    finally:
        refresh_all_libraries()
        write_refresh_libraries_log(initiator='folder_rename')


@app.route('/renameFile', methods=['POST'])
def rename_file():
    data = request.get_json() or {}
    filePath = data.get('filePath')
    newName = data.get('newName')

    if not filePath or not newName:
        return jsonify({"error": "Both 'filePath' and 'newName' are required"}), 400

    if not is_path_within_configured_roots(filePath):
        return jsonify({"error": "Access to the specified file is not allowed."}), 403

    
    # full_file_path = os.path.join(get_media_root(), filePath)
    full_file_path = filePath
    parent_dir = os.path.dirname(full_file_path)
    new_file_path = os.path.join(parent_dir, newName)

    if not os.path.exists(full_file_path):
        return jsonify({"error": "File not found"}), 404

    if os.path.exists(new_file_path):
        return jsonify({"error": "A file with that name already exists"}), 400

    try:
        os.rename(full_file_path, new_file_path)
        if (fbdut.exists(getDatabaseConfig(), full_file_path)):
            performAction(fbdut.renameBasicMediaData, old_path=full_file_path, new_path=new_file_path)
        return jsonify({"message": "File renamed successfully"}), 200
    except OSError as e:
        return jsonify({"error": str(e)}), 500
    finally:
        refresh_all_libraries()
        write_refresh_libraries_log(initiator='file_rename')


@app.route('/createFolder', methods=['POST'])
def create_folder():
    data = request.get_json() or {}
    folder = data.get('folder')

    if not folder:
        return jsonify({"error": "Folder name is required"}), 400

    if not is_path_within_configured_roots(folder):
        return jsonify({"error": "Access to the specified folder is not allowed."}), 403

    # folder_path = os.path.join(get_media_root(), folder)
    folder_path = folder
    if os.path.exists(folder_path):
        return jsonify({"error": "Folder already exists"}), 400

    try:
        os.makedirs(folder_path)
        return jsonify({"message": "Folder created successfully"}), 200
    except OSError as e:
        return jsonify({"error": str(e)}), 500

def _cleanup_media_metadata_jobs():
    cutoff = time() - ARCHIVE_JOB_TTL_SECONDS
    with media_metadata_jobs_lock:
        expired_jobs = [
            job_id
            for job_id, job in media_metadata_jobs.items()
            if job["status"] in ("completed", "failed") and job["updated_at"] < cutoff
        ]
        for job_id in expired_jobs:
            del media_metadata_jobs[job_id]

def _generate_uploaded_media_metadata(job_id, file_path, media_type):
    with media_metadata_jobs_lock:
        media_metadata_jobs[job_id]["status"] = "running"
        media_metadata_jobs[job_id]["updated_at"] = time()

    try:
        db_config = getDatabaseConfig()
        if not db_config:
            raise RuntimeError("Database connection is not configured")

        if media_type == MediaType.movie.value:
            metadata = generate_movie_metadata(file_path, os.path.basename(file_path))
        else:
            metadata = generate_episode_metadata(file_path, os.path.basename(file_path))

        if not metadata:
            raise RuntimeError("Could not generate media metadata")

        fbdut.addBasicMediaData(db_config, FileBasicData(**metadata))
        with media_metadata_jobs_lock:
            media_metadata_jobs[job_id].update(status="completed", updated_at=time())
    except Exception as error:
        print(f"Metadata generation failed for {file_path}: {error}")
        with media_metadata_jobs_lock:
            media_metadata_jobs[job_id].update(
                status="failed",
                error=str(error),
                updated_at=time(),
            )

    try:
        refresh_all_libraries()
    except Exception as error:
        print(f"Library refresh failed after uploading {file_path}: {error}")

def _refresh_libraries_after_upload(file_path):
    try:
        refresh_all_libraries()
    except Exception as error:
        print(f"Library refresh failed after uploading {file_path}: {error}")

def extract_season_from_folder_name(folder_name):
    lowered_name = folder_name.split("/")[-1].lower()
    if "season" in lowered_name:
        return int(lowered_name.replace("season ", "").strip())
    else: return 0  # Default to season 0 if not specified

def parseSeasons(seasons):
    if "," in seasons:
        try:
            parsed_seasons = [int(season.strip()) for season in seasons.split(",")]
        except ValueError:
            raise ValueError("Seasons must be a list of positive integers")
    elif "-" in seasons:
        try:
            start, end = map(int, seasons.split("-"))
            parsed_seasons = list(range(start, end + 1))
        except ValueError:
            raise ValueError("Seasons must be a list of positive integers")
    else:
        try:
            parsed_seasons = [int(seasons.strip())]
        except ValueError:
           raise ValueError("Seasons must be a list of positive integers")
    if not isinstance(parsed_seasons, list):
        raise ValueError("Seasons must be a list of positive integers")
    if any(season < 0 for season in parsed_seasons):
        raise ValueError("Seasons must be a list of positive integers")
    return parsed_seasons

@app.route('/addMedia', methods=['POST'])
def add_media():
    data = request.get_json(silent=True) or {}
    if not isinstance(data, dict):
        return jsonify({"error": "Media data must be a JSON object"}), 400
    name = data.get("name")
    year_value = data.get("year")
    media_type = data.get("mediaType")
    seasons = data.get("seasons")
    episode = data.get("episode")
    season_folder = data.get("seasonFolder")

    parsed_seasons = []
    if not media_type or not isinstance(media_type, (int, str)):
        return jsonify({"error": "Media type is required"}), 400
    media_type = int(media_type)
    if not isinstance(name, str) or not name.strip():
        return jsonify({"error": f"{'A media name is required' if media_type != MediaType.episode.value else 'A media name is required for the episode'}"}), 400
    if (media_type == MediaType.movie.value or media_type == MediaType.series.value) and (isinstance(year_value, bool) or not isinstance(year_value, (int, str))):
        return jsonify({"error": "A valid movie year is required"}), 400
    if media_type == MediaType.series.value and not seasons:
        return jsonify({"error": "Seasons is required for series"}), 400
    elif media_type == MediaType.series.value and seasons:
        try:
            parsed_seasons = parseSeasons(seasons)
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
    if media_type == MediaType.episode.value and (not episode or not season_folder):
        return jsonify({"error": "Episode and season folder are required for episodes"}), 400
    if media_type == MediaType.episode.value:
        try:
            season_items = getItemsWithDataInternal(get_configured_media_folder("TVShowsFolder", "TV-Shows") + "/" + season_folder)
        except Exception as e:
            return jsonify({"error": f"Error occurred while fetching season items: {e}"}), 500
        if any((item.get("episodeInfo", {}).get("episode") == episode
                or
                item.get("itemname", "").startswith(f"S{str(extract_season_from_folder_name(season_folder)).zfill(2)}E{str(episode).zfill(2)}")) for item in season_items):
            return jsonify({"error": "An episode with that number already exists in the specified season. Try deleting the existing episode first or replacing it."}), 409
    year = None
    if media_type == MediaType.series.value or media_type == MediaType.movie.value:
        try:
            year = int(year_value)
        except ValueError:
            return jsonify({"error": "A valid movie year is required"}), 400
        if year < 1800 or year > datetime.now().year + 1:
            return jsonify({"error": "Movie year is out of range"}), 400
    if media_type == MediaType.episode.value:
        data = extract_data_from_omdb(f"S{str(extract_season_from_folder_name(season_folder)).zfill(2)}E{str(episode).zfill(2)} {name}", MediaType.episode,name)
        name = data.get("Title")
        if not name:
            return jsonify({"error": "Could not extract episode title from OMDb"}), 400
    clean_name = name.strip()
    if (
        clean_name in (".", "..")
        or "/" in clean_name
        or "\\" in clean_name
        or any(ord(character) < 32 for character in clean_name)
    ):
        return jsonify({"error": "Media name contains invalid path characters"}), 400

    configured_media_root = Path(get_configured_media_folder("MoviesFolder", "Movies")) if media_type == MediaType.movie.value else Path(get_configured_media_folder("TVShowsFolder", "TV-Shows"))
    media_root = configured_media_root.resolve()
    media_folder = configured_media_root / season_folder / f"S{str(extract_season_from_folder_name(season_folder)).zfill(2)}E{str(episode).zfill(2)} {clean_name}" if media_type == MediaType.episode.value else configured_media_root / f"{clean_name} ({year})"
    if media_folder.resolve().parent != media_root and media_type != MediaType.episode.value:
        return jsonify({"error": "Invalid media folder name"}), 400
    elif (
    media_type == MediaType.episode.value
    and season_folder is not None
    and media_folder.resolve().parent != media_root / season_folder
):
        return jsonify({"error": "Invalid media folder name"}), 400

    try:
        configured_media_root.mkdir(parents=True, exist_ok=True)
        media_folder.mkdir()
    except FileExistsError:
        return jsonify({"error": "A media with that data already exists"}), 409
    except OSError as error:
        return jsonify({"error": str(error)}), 500

    if media_type == MediaType.series.value:
        for season in parsed_seasons:
            season_folder = media_folder / f"Season {season}" if season != 0 else media_folder / "Specials"
            try:
                season_folder.mkdir()
            except FileExistsError:
                return jsonify({"error": f"Season {season} already exists"}), 409
            except OSError as error:
                return jsonify({"error": str(error)}), 500

    return jsonify({
        "message": "Media folder created successfully",
        "folderPath": str(media_folder),
    }), 201

@app.route('/uploadMedia', methods=['POST'])
def upload_media():
    folder_path = request.form.get("folderPath")
    files = request.files.getlist("files")
    languages = request.form.getlist("languages")
    media_type = request.form.get("mediaType")
    if not folder_path or not files:
        return jsonify({"error": "A media folder and at least one file are required"}), 400
    if not media_type or not isinstance(media_type, (int, str)):
        return jsonify({"error": "Media type is required"}), 400
    media_type = int(media_type)
    configured_media_root = Path(get_configured_media_folder("MoviesFolder", "Movies")) if media_type == MediaType.movie.value else Path(get_configured_media_folder("TVShowsFolder", "TV-Shows"))
    media_folder = Path(folder_path)
    if (
        (media_folder.resolve().parent != configured_media_root.resolve() and media_type != MediaType.episode.value)
        or (media_type == MediaType.episode.value and media_folder.resolve().parent.parent.parent != configured_media_root.resolve())
        or not media_folder.is_dir()
    ):
        return jsonify({"error": "Upload folder must be an existing direct child of the media folder"}), 403

    video_extensions = {".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm"}
    subtitle_extensions = {".srt", ".sub", ".ass", ".ssa", ".vtt", ".idx"}
    allowed_extensions = video_extensions | subtitle_extensions
    named_files = [file for file in files if file.filename]
    if not named_files:
        return jsonify({"error": "At least one named file is required"}), 400
    if any(Path(file.filename).suffix.lower() not in allowed_extensions for file in named_files):
        return jsonify({"error": "Unsupported media or subtitle file extension"}), 400

    video_files = [file for file in named_files if Path(file.filename).suffix.lower() in video_extensions]
    if len(video_files) > 1:
        return jsonify({"error": "Only one video file can be uploaded per media"}), 400
    subtitle_files = [file for file in named_files if Path(file.filename).suffix.lower() in subtitle_extensions]
    if len(languages) != len(subtitle_files):
        return jsonify({"error": "Select a language for every subtitle file"}), 400
    if subtitle_files and not video_files:
        return jsonify({"error": "A video file is required to name subtitle files"}), 400
    if any(not re.fullmatch(r"[A-Za-z0-9_-]{1,16}", language) for language in languages):
        return jsonify({"error": "Invalid subtitle language code"}), 400

    generate_metadata_value = request.form.get("generateMetadataAfterUpload", "false").lower()
    if generate_metadata_value not in ("true", "false"):
        return jsonify({"error": "generateMetadataAfterUpload must be true or false"}), 400

    prepared_files = []
    subtitle_languages = iter(languages)
    for file in named_files:
        filename = secure_filename(file.filename)
        if not filename:
            return jsonify({"error": "A file has an invalid filename"}), 400
        language = next(subtitle_languages) if Path(filename).suffix.lower() in subtitle_extensions else None
        prepared_files.append((file, filename, language))

    uploaded_files = []
    try:
        reserved_names = set()

        def reserve_target(filename):
            stem, extension = os.path.splitext(filename)
            target_path = media_folder / filename
            suffix = 1
            while target_path.exists() or target_path.name.casefold() in reserved_names:
                target_path = media_folder / f"{stem} ({suffix}){extension}"
                suffix += 1
            reserved_names.add(target_path.name.casefold())
            return target_path

        video_entry = next(
            (entry for entry in prepared_files if Path(entry[1]).suffix.lower() in video_extensions),
            None,
        )
        video_target = reserve_target(video_entry[1]) if video_entry else None
        save_entries = []
        if video_entry and video_target:
            save_entries.append((video_entry[0], video_target))
        for file, filename, language in prepared_files:
            if language is None:
                continue
            subtitle_name = f"{video_target.stem}.{language}{Path(filename).suffix}"
            save_entries.append((file, reserve_target(subtitle_name)))

        for file, target_path in save_entries:
            file.save(target_path)
            uploaded_files.append(str(target_path))
    except OSError as error:
        return jsonify({"error": f"Failed to save uploaded files: {error}"}), 500

    metadata_job_id = None
    if generate_metadata_value == "true" and video_files:
        metadata_job_id = uuid.uuid4().hex
        _cleanup_media_metadata_jobs()
        with media_metadata_jobs_lock:
            media_metadata_jobs[metadata_job_id] = {
                "status": "pending",
                "updated_at": time(),
            }
        video_path = next(
            path for path in uploaded_files
            if Path(path).suffix.lower() in video_extensions
        )
        threading.Thread(
            target=_generate_uploaded_media_metadata,
            args=(metadata_job_id, video_path, media_type),
            daemon=True,
        ).start()
    else:
        threading.Thread(
            target=_refresh_libraries_after_upload,
            args=(uploaded_files[0],),
            daemon=True,
        ).start()

    return jsonify({
        "message": "Files uploaded successfully",
        "files": [Path(path).name for path in uploaded_files],
        "metadataJobId": metadata_job_id,
    }), 201

@app.route('/replaceVideo', methods=['POST'])
def replace_video_file():
    data = request.form
    file = request.files.get('file')
    full_file_path = data.get('fullPath')

    if not file or not full_file_path:
        return jsonify({"error": "Both 'file' and 'fullPath' are required"}), 400
    if not is_path_within_configured_roots(full_file_path):
        return jsonify({"error": "Access to the specified file is not allowed."}), 403
    filename = secure_filename(file.filename or "")
    if not filename:
        return jsonify({"error": "The uploaded file must have a valid filename"}), 400

    backup_path = None
    staging_path = None
    original_moved = False
    try:
        if not os.path.exists(full_file_path):
            return jsonify({"error": "Old file not found"}), 404

        original_path = Path(full_file_path)
        target_path = original_path.with_name(filename)

        backup_fd, backup_path = tempfile.mkstemp(
            prefix=f".{original_path.name}.",
            suffix=".backup",
            dir=original_path.parent,
        )
        os.close(backup_fd)
        os.replace(original_path, backup_path)
        original_moved = True

        staging_fd, staging_path = tempfile.mkstemp(
            prefix=f".{target_path.name}.",
            suffix=".upload",
            dir=target_path.parent,
        )
        os.close(staging_fd)
        try:
            file.save(staging_path)
        except Exception as e:
            raise OSError(f"Upload failed: {e}") from e
        os.replace(staging_path, target_path)
        staging_path = None

        try:
            os.remove(backup_path)
        except OSError as cleanup_error:
            return jsonify({
                "error": (
                    f"Video file was replaced, but the old-file backup "
                    f"could not be deleted: {cleanup_error}. Backup: {backup_path}"
                )
            }), 500
        backup_path = None
        fbdut.renameBasicMediaData(getDatabaseConfig(), str(original_path), str(target_path))
        return jsonify({"message": "Video file replaced successfully"}), 200
    except OSError as e:
        staging_cleanup_error = None
        if staging_path and os.path.exists(staging_path):
            try:
                os.remove(staging_path)
                staging_path = None
            except OSError as cleanup_error:
                staging_cleanup_error = cleanup_error

        restore_error = None
        if original_moved and backup_path:
            try:
                os.replace(backup_path, original_path)
                original_moved = False
                backup_path = None
            except OSError as error:
                restore_error = error
        elif backup_path and os.path.exists(backup_path):
            try:
                os.remove(backup_path)
                backup_path = None
            except OSError as cleanup_error:
                restore_error = cleanup_error

        if restore_error:
            backup_message = (
                f" The original file remains at {backup_path}."
                if original_moved else ""
            )
            staging_message = (
                f" Temporary upload remains at {staging_path}."
                if staging_cleanup_error else ""
            )
            return jsonify({
                "error": (
                    f"Failed to replace video file: {e}. "
                    f"Could not restore or clean up temporary files: {restore_error}."
                    f"{backup_message}{staging_message}"
                )
            }), 500
        if staging_cleanup_error:
            return jsonify({
                "error": (
                    f"Failed to replace video file: {e}. "
                    f"Could not remove temporary upload: {staging_cleanup_error}. "
                    f"Temporary file: {staging_path}"
                )
            }), 500
        return jsonify({"error": str(e)}), 500
    finally:
        refresh_all_libraries()
        write_refresh_libraries_log(initiator='video_replace')

@app.route('/mediaMetadataStatus/<job_id>', methods=['GET'])
def get_media_metadata_status(job_id):
    _cleanup_media_metadata_jobs()
    with media_metadata_jobs_lock:
        job = media_metadata_jobs.get(job_id)
        if not job:
            return jsonify({"error": "Metadata job not found"}), 404
        return jsonify({
            "status": job["status"],
            "error": job.get("error"),
        }), 200

@app.route('/refreshLibraries', methods=['POST'])
def refresh_libraries(initiator='settings'):
    initiator = request.json.get('initiator', initiator)

    try:
        refresh_all_libraries()
        write_refresh_libraries_log(initiator)

        return jsonify({"message": "Libraries refreshed successfully"}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getJellyfinUsers', methods=['GET'])
def get_jellyfin_users_endpoint():
    try:
        users = get_jellyfin_users()
        return jsonify(users), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getPlexUsers', methods=['GET'])
def get_plex_users_endpoint():
    try:
        users = get_plex_users()
        return jsonify(users), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/checkPlex', methods=['GET'])
def check_plex_endpoint():
    try:
        url = request.args.get('url')
        if not url:
            return jsonify({"error": "URL parameter is required"}), 400
        result = check_plex(url)
        return jsonify(result), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getPlexMachineIdentifier', methods=['GET'])
def get_plex_machine_identifier_endpoint():
    try:
        machine_identifier = get_plex_machine_identifier()
        return jsonify({"machineIdentifier": machine_identifier}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/checkPlexApiKey', methods=['POST'])
def check_plex_api_key_endpoint():
    try:
        data = request.get_json() or {}
        api_key = data.get('apiKey')
        if not api_key:
            return jsonify({"error": "API Key is required"}), 400

        is_valid = check_plex_api_key(api_key)
        return jsonify({"valid": is_valid}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getJellyfinUser/<user_id>', methods=['GET'])
def get_jellyfin_user_endpoint(user_id):
    try:
        user = get_jellyfin_user_by_id(user_id)
        return jsonify(user), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/addJellyfinUser', methods=['POST'])
def add_jellyfin_user_endpoint():
    data = request.get_json() or {}
    username = data.get('Name')
    password = data.get('password')

    if not username or not password:
        return jsonify({"error": "Both 'Name' and 'password' are required"}), 400

    try:
        user_id = add_jellyfin_user(data)
        return jsonify({"message": "User added successfully", "user_id": user_id}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    
@app.route('/updateJellyfinUser/<user_id>', methods=['PUT'])
def update_jellyfin_user_endpoint(user_id):
    data = request.get_json() or {}
    name = data.get('name')

    if not name:
        return jsonify({"error": "Field 'name' is required"}), 400

    try:
        user_data = get_jellyfin_user_by_id(user_id)
        if not user_data:
            return jsonify({"error": "User not found"}), 404
        user_data['Name'] = name if name else user_data['Name']
        update_jellyfin_user(user_id, user_data)
        return jsonify({"message": "User updated successfully"}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/updateJellyfinUserPassword/<user_id>', methods=['PUT'])
def update_jellyfin_user_password_endpoint(user_id):
    data = request.get_json() or {}
    password = data.get('password')

    if not password :
        return jsonify({"error": "Field 'password' is required"}), 400

    try:
        update_jellyfin_user_password(user_id, {"NewPw": password})
        return jsonify({"message": "User password updated successfully"}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/deleteJellyfinUser/<user_id>', methods=['DELETE'])
def delete_jellyfin_user_endpoint(user_id):
    try:
        delete_jellyfin_user(user_id)
        return jsonify({"message": "User deleted successfully"}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getJellyfinMediaId', methods=['GET'])
def get_jellyfin_media_id_endpoint():
    try:
        name = request.args.get('name')
        includeType = request.args.get('type', 'movie')  # Default to 'movie' if not provided
        seriesName = request.args.get('seriesName')  # Optional parameter for series name
        year = request.args.get('year')  # Optional parameter for year
        if not name or not includeType:
            return jsonify({"error": "Name and includeType are required"}), 400

        media_id = get_jellyfin_media_id(name, includeType, seriesName, year)
        return jsonify({"media_id": media_id}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getPlexMediaId', methods=['GET'])
def get_plex_media_id_endpoint():
    try:
        name = request.args.get('name')
        media_type = request.args.get('type', MediaType.movie.value)  # Default to 'movie' if not provided
        seriesName = request.args.get('seriesName')  # Optional parameter for series name
        year = request.args.get('year')  # Optional parameter for year
        if not name or not media_type:
            return jsonify({"error": "Name and type are required"}), 400

        media_id = get_plex_media_id(name, media_type, seriesName, year)
        return jsonify({"media_id": media_id}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/checkJellyfin', methods=['GET'])
def check_jellyfin_endpoint():
    try:
        url = request.args.get('url')
        if not url:
            return jsonify({"error": "URL is required"}), 400

        status = check_jellyfin(url)
        return jsonify({"status": status}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/checkJellyfinApiKey', methods=['POST'])
def check_jellyfin_api_key_endpoint():
    try:
        data = request.get_json() or {}
        api_key = data.get('apiKey')
        if not api_key:
            return jsonify({"error": "API Key is required"}), 400

        is_valid = check_jellyfin_api_key(api_key)
        return jsonify({"valid": is_valid}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/destinationExists', methods=['POST'])
def destination_exists():
    try:
        data = request.get_json() or {}
        destination = data.get('destination')

        if not destination:
            return jsonify({"error": "Destination path is required"}), 400

        if not is_path_within_configured_roots(destination):
            return jsonify({"error": "Access to the specified destination is not allowed."}), 403
        # destination_path = os.path.join(get_media_root(), destination)
        destination_path = destination
        return jsonify({"exists": os.path.exists(destination_path)}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getRefreshLibrariesLog', methods=['GET'])
def get_refresh_libraries_log():
    if not os.path.exists('settings.json'):
        return jsonify({"error": "Settings file not found"}), 404

    with open('settings.json', 'r') as log_file:
        log_data = json.load(log_file).get("libraries", {})
    return jsonify(log_data), 200

@app.route('/getOptions', methods=['GET'])
def get_options():
    if not os.path.exists('settings.json'):
        return jsonify({"error": "Settings file not found"}), 404

    with open('settings.json', 'r') as settings_file:
        file_content = json.load(settings_file)
        settings_data = file_content["options"] if "options" in file_content else {}
    return jsonify(settings_data), 200


@app.route('/updateOptions', methods=['POST'])
def update_options():
    data = request.get_json() or {}

    if not data:
        return jsonify({"error": "No options data provided"}), 400

    settings_data = {}
    try:
        with open('settings.json', 'r', encoding='utf-8') as settings_file:
            content = settings_file.read().strip()
            if content:
                settings_data = json.loads(content)
    except (FileNotFoundError, json.JSONDecodeError):
        settings_data = {}

    if not isinstance(settings_data, dict):
        settings_data = {}

    settings_data["options"] = data

    with open('settings.json', 'w', encoding='utf-8') as settings_file:
        json.dump(settings_data, settings_file, indent=2, ensure_ascii=False)

    return jsonify({"message": "Settings updated successfully"}), 200

def getDatabaseConfig():
    if not os.path.exists('settings.json'):
        return {}

    with open('settings.json', 'r') as settings_file:
        file_content = json.load(settings_file)
        settings_data = file_content["database"] if "database" in file_content else {}
    return settings_data

def getConfigurationInternal():
    if not os.path.exists('settings.json'):
        return {}

    with open('settings.json', 'r') as settings_file:
        file_content = json.load(settings_file)
        settings_data = file_content["configuration"] if "configuration" in file_content else {}
    return settings_data

@app.route('/getConfiguration', methods=['GET'])
def get_configuration():
    if not os.path.exists('settings.json'):
        return jsonify({"error": "Settings file not found"}), 404

    with open('settings.json', 'r') as settings_file:
        file_content = json.load(settings_file)
        settings_data = file_content["configuration"] if "configuration" in file_content else {}
    return jsonify(settings_data), 200

@app.route('/updateConfiguration', methods=['POST'])
def update_configuration():
    data = request.get_json() or {}

    if not data:
        return jsonify({"error": "No configuration data provided"}), 400

    settings_data = {}
    try:
        with open('settings.json', 'r', encoding='utf-8') as settings_file:
            content = settings_file.read().strip()
            if content:
                settings_data = json.loads(content)
    except (FileNotFoundError, json.JSONDecodeError):
        settings_data = {}

    if not isinstance(settings_data, dict):
        settings_data = {}

    settings_data["configuration"] = data

    with open('settings.json', 'w', encoding='utf-8') as settings_file:
        json.dump(settings_data, settings_file, indent=2, ensure_ascii=False)

    return jsonify({"message": "Configuration updated successfully"}), 200

@app.route('/getDBConfiguration', methods=['GET'])
def get_DB_configuration():
    if not os.path.exists('settings.json'):
        return jsonify({"error": "Settings file not found"}), 404

    with open('settings.json', 'r') as settings_file:
        file_content = json.load(settings_file)
        settings_data = file_content["database"] if "database" in file_content else {}
    return jsonify(settings_data), 200


@app.route('/updateDBConfiguration', methods=['POST'])
def update_DB_configuration():
    data = request.get_json() or {}

    if not data:
        return jsonify({"error": "No database configuration data provided"}), 400
    host = data.get('host')
    port = data.get('port')
    if not host or not port:
        return jsonify({"error": "Both 'host' and 'port' are required"}), 400
    
    user = data.get('user')
    password = data.get('password')
    dbname = data.get('database')
    built_data = {
        'host': host,
        'port': port
    }
    if  user and password:
        built_data['user'] = user
        built_data['password'] = password
    if dbname:
        built_data['database'] = dbname

    settings_data = {}
    try:
        with open('settings.json', 'r', encoding='utf-8') as settings_file:
            content = settings_file.read().strip()
            if content:
                settings_data = json.loads(content)
    except (FileNotFoundError, json.JSONDecodeError):
        settings_data = {}

    if not isinstance(settings_data, dict):
        settings_data = {}

    settings_data["database"] = built_data

    with open('settings.json', 'w', encoding='utf-8') as settings_file:
        json.dump(settings_data, settings_file, indent=2, ensure_ascii=False)

    return jsonify({"message": "Database configuration updated successfully"}), 200

@app.route('/testDBConnection', methods=['POST'])
def test_DB_connection():
    data = request.get_json() or {}

    if not data:
        return jsonify({"error": "No database configuration data provided"}), 400

    try:
        test_connection_util(data)
        return jsonify({"message": "Database connection successful"}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getOmdbData', methods=['GET'])
def get_omdb_data():
    t = request.args.get('t')
    y = request.args.get('y')
    season = request.args.get('season')
    episode = request.args.get('episode')
    type = request.args.get('type')

    if not t:
        return jsonify({"error": "Title or TTID is required"}), 400

    try:
        response = requests.get(f"http://www.omdbapi.com/?t={t}{f'&y={y}' if y else ''}{f'&type={type}' if type else ''}{f'&Season={season}' if season else ''}{f'&Episode={episode}' if episode else ''}&apikey={OMDB_API_KEY}")
        response.raise_for_status()
        incrementOMDBCounter()  # Increment the OMDB API call counter
        return jsonify(response.json()), 200
    except requests.RequestException as e:
        return jsonify({"error": str(e)}), 500

@app.route("/getEpisodeName", methods=['GET'])
def get_episode_name():
    series_id = request.args.get('ttid')
    season_number = request.args.get('season')
    episode_number = request.args.get('episode')

    if not series_id or not season_number or not episode_number:
        return jsonify({"error": "seriesName, seasonNumber, and episodeNumber are required"}), 400

    try:
        response = requests.get(f"http://www.omdbapi.com/?t={series_id}&Season={season_number}&Episode={episode_number}&apikey={OMDB_API_KEY}")
        response.raise_for_status()
        data = response.json()
        incrementOMDBCounter()  # Increment the OMDB API call counter
        if 'Title' in data:
            return jsonify({"episodeName": data['Title']}), 200
        else:
            return jsonify({"error": "Episode title not found"}), 404
    except requests.RequestException as e:
        return jsonify({"error": str(e)}), 500

@app.route('/getSubtitlesContent', methods=['GET'])
def get_subtitles_content():
    filename = request.args.get('filename')
    if not filename:
        return jsonify({"error": "Filename is required"}), 400
    if not is_path_within_configured_roots(filename):
        return jsonify({"error": "Access to the specified file is not allowed."}), 403
    # filename = os.path.join(get_media_root(), filename)
    if not os.path.exists(filename):
        return jsonify({"error": "File not found"}), 404
    # Implement the logic to fetch subtitles content based on the filename
    try:
        with open(filename, 'r', encoding='utf-8') as f:
            subtitles_content = f.read()
        return jsonify({"content": subtitles_content}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/saveSubtitlesContent', methods=['POST'])
def save_subtitles_content():
    data = request.get_json() or {}
    filename = data.get('filename')
    content = data.get('content')

    if not filename or content is None:
        return jsonify({"error": "Both 'filename' and 'content' are required"}), 400
    if not is_path_within_configured_roots(filename):
        return jsonify({"error": "Access to the specified file is not allowed."}), 403

    # filename = os.path.join(get_media_root(), filename)
    if not os.path.exists(filename):
        return jsonify({"error": "File not found"}), 404
    try:
        with open(filename, 'w', encoding='utf-8') as f:
            f.write(content)
        return jsonify({"message": "Subtitles content saved successfully"}), 200
    except Exception as e:
        return jsonify({"error": str(e)}), 500

EXCLUDED_LOG_ENTRIES = {"/getConfiguration", "/getOptions", "/getRefreshLibrariesLog", "/getLogs", "/getAllLogsLines", "/getProgressStore", "/getBatchProgressStore", "/archiveJobs", "/getOpenSubtitlesInfo"}
@app.route('/getLogs', methods=['GET'])
def get_logs():
    serviccename = request.args.get('service', default=None, type=str)
    if not serviccename:
        return jsonify({"error": "Service name is required"}), 400
    serviccename = serviccename.strip()
    serviccename = serviccename if serviccename.endswith(".service") else serviccename + ".service"
    # Cursor-based pagination: each request walks backwards from where the previous
    # one stopped, so the query cost stays constant instead of growing with page number
    # (as it did when we asked journalctl for `-n page*50` lines every time).
    cursor = request.args.get('cursor', default=None, type=str)
    if cursor in ("null", "undefined", "", "None"):
        cursor = None

    date_str = request.args.get('date', default=None, type=str)
    if date_str in ("null", "undefined", "", "None"):
        date_str = None

    search_term = request.args.get('search', default="", type=str).strip()
    logs_per_page = getOptions().get("logs_page_size", 50)

    cmd = [
        "journalctl",
        "-u", serviccename,
        "--no-pager",
        "-r", "--show-cursor",
    ]

    if len(search_term) >= 3:
        cmd += ["--case-sensitive=no", "--grep", escape_journalctl_search(search_term)]

    target_start_dt = None
    if date_str:
        clean_date = date_str.strip()
        if re.match(r"^\d{4}-\d{2}-\d{2}$", clean_date):
            since_val = f"{clean_date} 00:00:00"
            until_val = f"{clean_date} 23:59:59"
            try:
                target_start_dt = datetime.strptime(since_val, "%Y-%m-%d %H:%M:%S")
            except ValueError:
                pass
        else:
            since_val = clean_date
            until_val = None

        if cursor:
            # journalctl disallows specifying both --since and --cursor at the same time.
            # Using --until with --cursor bounds the upper end safely.
            if until_val:
                cmd += ["--until", until_val]
        else:
            if since_val:
                cmd += ["--since", since_val]
            if until_val:
                cmd += ["--until", until_val]

    if cursor:
        # --cursor re-includes the entry it points at, so fetch one extra to drop it.
        cmd += ["--cursor", cursor, "-n", str(logs_per_page + 1)]
    else:
        cmd += ["-n", str(logs_per_page)]

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=True,
        )
    except subprocess.CalledProcessError as e:
        return jsonify({"error": "Failed to fetch logs", "details": e.stderr}), 500

    lines = result.stdout.splitlines()

    next_cursor = None
    if lines and lines[-1].startswith("-- cursor:"):
        next_cursor = lines[-1].split("-- cursor:", 1)[1].strip()
        lines = lines[:-1]

    if cursor and lines:
        lines = lines[1:]  # drop the duplicate entry --cursor re-included

    # Pagination is based on journal entries read, not the entries shown after filtering.
    lines = [line for line in lines if line != "-- No entries --"]
    has_more = len(lines) == logs_per_page
    lines = [line for line in lines if should_keep(line)]

    # When date filtering with cursor pagination, discard any entries older than the target start date
    if target_start_dt and lines:
        filtered_lines = []
        for line in lines:
            match = re.match(r"^([A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2})", line)
            if match:
                try:
                    line_dt = datetime.strptime(f"{target_start_dt.year} {match.group(1)}", "%Y %b %d %H:%M:%S")
                    if line_dt < target_start_dt:
                        has_more = False
                        next_cursor = None
                        break
                except ValueError:
                    pass
            filtered_lines.append(line)
        lines = filtered_lines

    # journalctl -r returns newest-first; flip back to chronological order for display.
    page_logs = list(reversed(lines))

    return jsonify({
        "logs": page_logs,
        "cursor": next_cursor if has_more else None,
        "hasMore": has_more
    }), 200


def escape_journalctl_search(value: str) -> str:
    regex_special_characters = set(r".\^$*+?{}[]()|")
    return "".join(f"\\{character}" if character in regex_special_characters else character for character in value)


def should_keep(line: str) -> bool:
    pattern = re.compile(r'\\?"(?:GET|POST|PUT|DELETE)\s+([^ "?]+)')
    if line.strip() == "-- No entries --":
        return False

    match = pattern.search(line)
    # If it is an HTTP request and the path is in the excluded set, drop it
    if match and match.group(1) in EXCLUDED_LOG_ENTRIES:
        return False

    return True

@app.route('/getAllLogsLines', methods=['GET'])
def get_all_logs_lines():
    cmd = "journalctl -u stremio-downloader-api.service --no-pager -q | wc -l"

    try:
        count_res = subprocess.run(
            cmd,
            shell=True,
            capture_output=True,
            text=True,
            check=True
        )
        total_lines = int(count_res.stdout.strip() or 0)
    except (subprocess.CalledProcessError, ValueError) as e:
        return jsonify({
            "error": "Failed to fetch total log lines",
            "details": str(e)
        }), 500

    return jsonify({
        "total_lines": total_lines
    }), 200

def getOptions():
    """Reads settings.json and returns the 'options' dictionary."""
    try:
        with open("settings.json", "r", encoding="utf-8") as settings_file:
            content = settings_file.read().strip()
            if content:
                data = json.loads(content)
                if isinstance(data, dict):
                    settings = data.get("options", {})
                    return settings if isinstance(settings, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        pass
    return {}

def write_refresh_libraries_log(initiator):
    log_data = {
        "lastRefreshed": datetime.now(timezone.utc).isoformat(),
        "lastRefreshedBy": initiator
    }
    settings_data = {}

    try:
        with open("settings.json", "r", encoding="utf-8") as log_file:
            content = log_file.read().strip()
            if content:
                settings_data = json.loads(content)
    except (FileNotFoundError, json.JSONDecodeError):
        settings_data = {}

    # Ensure root structure is a dictionary
    if not isinstance(settings_data, dict):
        settings_data = {}

    # 2. Add or update the node
    settings_data["libraries"] = log_data

    # 3. Save (creates file if it didn't exist)
    with open("settings.json", "w", encoding="utf-8") as log_file:
        json.dump(settings_data, log_file, indent=2, ensure_ascii=False)

@app.route('/getAllSavedMedia', methods=['GET'])
def get_all_saved_media():
    return performAction(smut.get_all_saved_media_util)

@app.route('/getSavedMediaIds', methods=['GET'])
def get_saved_media_ids():
    media_type = request.args.get("type", None)
    return performAction(smut.get_all_saved_media_ids_util, media_type=media_type)

@app.route('/getSavedMedia', methods=['GET'])
def get_saved_media():
    ttid = request.args.get("ttid")
    if not ttid:
        return jsonify(resp.error_response("ttid is required")), 400
    return performAction(smut.get_saved_media_util, ttid=ttid)
    
@app.route('/deleteSavedMedia', methods=['DELETE'])
def delete_saved_media():
    ttid = request.form.get("ttid")
    if not ttid:
        return jsonify(resp.error_response("ttid is required")), 400
    return performAction(smut.delete_saved_media_util, ttid=ttid)

@app.route('/updateSavedMedia', methods=['PUT'])
def update_saved_media():
    saved_media = request.get_json()
    if not saved_media:
        return jsonify(resp.error_response("SavedMedia data is required")), 400
    return performAction(smut.update_saved_media_util, SavedMediaJSON=saved_media)

@app.route('/savedMediaExists', methods=['GET'])
def saved_media_exists():
    ttid = request.args.get("ttid")
    if not ttid:
        return jsonify(resp.error_response("ttid is required")), 400
    return performAction(smut.is_saved_media_util, ttid=ttid)

@app.route('/addSavedMedia', methods=['POST'])
def add_saved_media():
    saved_media = request.get_json()
    if not saved_media:
        return jsonify(resp.error_response("SavedMedia data is required")), 400
    if not saved_media.get("ttid") or not saved_media.get("type") or not saved_media.get("name") or not saved_media.get("year"):
        return jsonify(resp.error_response("Fields (ttid, type, name, year) are required")), 400
    return performAction(smut.add_saved_media_util, SavedMediaJSON=saved_media)

@app.route('/clearSavedMedia', methods=['DELETE'])
def clear_saved_media():
    return performAction(smut.delete_all_saved_media_util)

@app.route('/getLanguages', methods=['GET'])
def get_all_languages():
    return performAction(lut.get_all_languages_util)

@app.route('/getLanguage', methods=['GET'])
def get_language():
    language_id = request.args.get("id")
    if not language_id:
        return jsonify(resp.error_response("id is required")), 400
    return performAction(lut.get_language_util, language_id=int(language_id))

@app.route('/addLanguage', methods=['POST'])
def add_language():
    language = request.get_json()
    if not language:
        return jsonify(resp.error_response("Language data is required")), 400
    return performAction(lut.add_language_util, language_json=language)

@app.route('/updateLanguage', methods=['PUT'])
def update_language():
    language = request.get_json()
    if not language:
        return jsonify(resp.error_response("Language data is required")), 400
    return performAction(lut.update_language_util, language_json=language)

@app.route('/deleteLanguage', methods=['DELETE'])
def delete_language():
    language_id = request.form.get("id")
    if not language_id:
        return jsonify(resp.error_response("id is required")), 400
    return performAction(lut.delete_language_util, language_id=int(language_id))

@app.route('/clearLanguages', methods=['DELETE'])
def clear_languages():
    return performAction(lut.delete_all_languages_util)

@app.route('/stream', methods=['GET'])
def stream():
    file_path = request.args.get('filePath', None)
    if not file_path:
        return jsonify(resp.error_response("filePath is required")), 400
    if not is_path_within_configured_roots(file_path):
        return jsonify(resp.error_response("Access to the specified file is not allowed.")), 403
    if not os.path.isfile(file_path):
        return jsonify(resp.error_response("File not found")), 404

    return send_file(
        file_path,
        mimetype=mimetypes.guess_type(file_path)[0] or 'application/octet-stream',
        conditional=True,
        etag=True,
    )

@app.route('/jellyfin-stream/<path:proxy_path>', methods=['GET'])
def jellyfin_stream(proxy_path):
    try:
        upstream = proxy_jellyfin_stream(
            proxy_path,
            request.args.to_dict(flat=False),
            request.headers,
        )
    except JellyfinUnavailableError as error:
        return jsonify(resp.error_response(str(error))), 503
    except ValueError as error:
        return jsonify(resp.error_response(str(error))), 400
    except requests.RequestException as error:
        print(f"Jellyfin stream request failed: {error}")
        return jsonify(resp.error_response("Unable to reach Jellyfin.")), 502

    if not upstream.ok:
        error = upstream.text[:500]
        upstream.close()
        return jsonify(resp.error_response(
            f"Jellyfin stream request failed ({upstream.status_code}): {error}"
        )), upstream.status_code

    response_headers = {}
    for header in ('Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag'):
        value = upstream.headers.get(header)
        if value:
            response_headers[header] = value

    def generate_stream():
        try:
            yield from upstream.iter_content(chunk_size=1024 * 1024)
        finally:
            upstream.close()

    return Response(
        generate_stream(),
        status=upstream.status_code,
        headers=response_headers,
        direct_passthrough=True,
    )

@app.route('/subtitles', methods=['GET'])
def subtitles():
    file_path = request.args.get('filePath', None)
    if not file_path:
        return jsonify(resp.error_response("filePath is required")), 400
    if not is_path_within_configured_roots(file_path):
        return jsonify(resp.error_response("Access to the specified file is not allowed.")), 403
    if not os.path.exists(file_path):
        return jsonify(resp.error_response("File not found")), 404
    try:
        mediatype = get_mediatype(file_path) 
        subtitles = []
        if mediatype == "series":
            # For series, we might want to look for subtitles in the same folder as the video file
            for sub in os.listdir(Path(file_path).parent):
                if os.path.basename(sub).startswith(os.path.splitext(os.path.basename(file_path))[0]):
                    if sub.lower().endswith(SUBTITLE_EXTENSIONS):
                        subtitles.append({"filepath": os.path.join(Path(file_path).parent, sub), "lang": findLangByName(sub), "label": generateLabelFromFilename(sub, False)})
        else:
            # For movies, we might also look for subtitles in the same folder as the video file
            for sub in os.listdir(Path(file_path).parent):
                    if sub.lower().endswith(SUBTITLE_EXTENSIONS):
                        subtitles.append({"filepath": os.path.join(Path(file_path).parent, sub), "lang": findLangByName(sub), "label": generateLabelFromFilename(sub, False)})

        subtitles.extend(get_embedded_subtitles(file_path))
        
        # Return the subtitle file content
        return subtitles, 200
    except Exception as e:
        return jsonify(resp.error_response(f"Error fetching subtitles: {str(e)}")), 500

def get_mediatype(file_path):
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"File not found: {file_path}")
    if file_path.lower().startswith(get_configured_media_folder("MoviesFolder", "Movies").lower()):
        return "movie"
    elif file_path.lower().startswith(get_configured_media_folder("TVShowsFolder", "TV-Shows").lower()):
        return "series"
    else:
        raise ValueError(f"File path does not match any configured media folders: {file_path}")

def findLangByName(filename):
    # Extract the language code from the filename (assuming it's in the format "filename.lang.vtt")
    parts = os.path.splitext(filename)[0].split('-')
    if len(parts) >= 2:
        lang_code = parts[-1].split(' ')[0]
        return lang_code
    return "en"

def generateLabelFromFilename(filename, isEmbed=False):
    lang_code = findLangByName(filename)
    try:
    # lookup() automatically handles 'eng', 'gre', 'en', etc.
        languagename = pycountry.languages.lookup(lang_code).name
    except LookupError:
    # Fallback if the code is truly invalid or missing
        languagename = "English"
    subtype = "Embedded" if isEmbed else "External"
    return f"{languagename} ({subtype})"

def subtitle_response(content):
    """Return subtitle content with optional single-byte-range support."""
    content_length = len(content)
    range_header = request.headers.get('Range')
    response_headers = {'Accept-Ranges': 'bytes'}

    if not range_header:
        response = Response(content, status=200, mimetype='text/vtt')
        response.headers.update(response_headers)
        return response

    match = re.fullmatch(r'bytes=(\d*)-(\d*)', range_header.strip())
    if not match or content_length == 0 or not any(match.groups()):
        response = Response(status=416)
        response.headers['Content-Range'] = f'bytes */{content_length}'
        response.headers.update(response_headers)
        return response

    start_text, end_text = match.groups()
    if start_text:
        start = int(start_text)
        end = int(end_text) if end_text else content_length - 1
    else:
        suffix_length = int(end_text)
        if suffix_length == 0:
            start = content_length
            end = content_length - 1
        else:
            start = max(content_length - suffix_length, 0)
            end = content_length - 1

    if start >= content_length or start > end:
        response = Response(status=416)
        response.headers['Content-Range'] = f'bytes */{content_length}'
        response.headers.update(response_headers)
        return response

    end = min(end, content_length - 1)
    response = Response(content[start:end + 1], status=206, mimetype='text/vtt')
    response.headers['Content-Range'] = f'bytes {start}-{end}/{content_length}'
    response.headers['Content-Length'] = str(end - start + 1)
    response.headers.update(response_headers)
    return response

@app.route('/subtitle', methods=['GET'])
def serve_subtitle():
    subtitle_path = request.args.get('filePath', None)
    if not subtitle_path:   
        return jsonify(resp.error_response("Subtitle path is required")), 400
    if not os.path.exists(subtitle_path):
        return jsonify(resp.error_response("Subtitle file not found")), 404
    if not is_path_within_configured_roots(subtitle_path):
        return jsonify(resp.error_response("Access to the specified subtitle file is not allowed.")), 403

    if not subtitle_path.lower().endswith('.vtt'):
        # Convert anything else to VTT
        vtt_content = convert_subtitle_to_vtt(subtitle_path)
        if isinstance(vtt_content, tuple):
            return vtt_content
        return subtitle_response(vtt_content)
    with open(subtitle_path, 'rb') as subtitle_file:
        return subtitle_response(subtitle_file.read())

@app.route('/subtitle/embedded', methods=['GET'])
def serve_embedded_subtitle():
    video_path = request.args.get('videoPath', None)
    track_index = request.args.get('trackIndex', None)

    if not video_path or track_index is None:
        return {"error": "Both 'videoPath' and 'trackIndex' are required"}, 400
    if not is_path_within_configured_roots(video_path):
        return {"error": "Access to the specified video file is not allowed."}, 403
    if not os.path.exists(video_path):
        return {"error": "Video not found"}, 404

    try:
        track_number = int(track_index)
        if track_number < 0:
            raise ValueError
    except ValueError:
        return {"error": "trackIndex must be a non-negative integer"}, 400

    source_stat = os.stat(video_path)
    cache_key = (os.path.realpath(video_path), source_stat.st_size, source_stat.st_mtime_ns)

    with embedded_subtitle_locks[cache_key]:
        tracks = embedded_subtitle_cache.get(cache_key)
        if tracks is None:
            try:
                probe = subprocess.run(
                    [
                        'ffprobe', '-v', 'error', '-select_streams', 's',
                        '-show_entries', 'stream=index', '-of', 'json', video_path
                    ],
                    capture_output=True, text=True, check=True,
                )
                track_count = len(json.loads(probe.stdout).get('streams', []))
                if track_number >= track_count:
                    return {"error": "Embedded subtitle track not found"}, 404

                with tempfile.TemporaryDirectory(prefix='downloadmedia-subs-') as temp_dir:
                    output_paths = [os.path.join(temp_dir, f'track-{index}.vtt') for index in range(track_count)]
                    command = ['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', video_path]
                    for index, output_path in enumerate(output_paths):
                        command.extend(['-map', f'0:s:{index}', '-f', 'webvtt', output_path])
                    subprocess.run(command, capture_output=True, check=True)

                    tracks = {}
                    for index, output_path in enumerate(output_paths):
                        with open(output_path, 'rb') as subtitle_file:
                            text = subtitle_file.read().decode('utf-8', errors='replace')
                        try:
                            original_bytes = text.encode('latin-1')
                            encoding = chardet.detect(original_bytes).get('encoding') or 'utf-8'
                            if encoding.lower() not in ['ascii', 'utf-8', 'iso-8859-1', 'windows-1252']:
                                text = original_bytes.decode(encoding, errors='replace')
                        except UnicodeEncodeError:
                            pass
                        tracks[index] = text.encode('utf-8')
                    embedded_subtitle_cache[cache_key] = tracks
            except (OSError, subprocess.CalledProcessError, json.JSONDecodeError) as error:
                print(f"Extraction failed for {video_path}: {error}")
                return {"error": "Failed to extract embedded subtitles"}, 500

    content = tracks.get(track_number)
    if content is None:
        return {"error": "Embedded subtitle track not found"}, 404
    response = subtitle_response(content)
    response.content_type = 'text/vtt; charset=utf-8'
    response.headers['Access-Control-Allow-Origin'] = '*'
    return response

def performActionNoErrors(action, *args, **kwargs):
    db_connection_string = getDatabaseConfig()
    if not db_connection_string:
        print("DB connection string is not configured")
    try:
        result = action(db_connection_string, *args, **kwargs)
        print(f"Action performed successfully: {(action.__name__)} {" with result: " + str(result) if result is not None else ""}")
    except Exception as e:
        print(f"Error performing action {(action.__name__)}: {str(e)}")

def performActionNoSuccessResult(action, *args, **kwargs):
    db_config = getDatabaseConfig()
    if not db_config:
        return jsonify(resp.error_response("DB connection is not configured")), 500
    try:
        result = action(db_config, *args, **kwargs)
        print(f"Action performed successfully: {(action.__name__)}")
    except Exception as e:
        return jsonify(resp.error_response(f"{str(e)}")), 500

def performAction(action, *args, **kwargs):
    db_config = getDatabaseConfig()
    if not db_config:
        return jsonify(resp.error_response("DB connection is not configured")), 500
    try:
        result = action(db_config, *args, **kwargs)
        return jsonify(resp.success_response(result)), 200
    except Exception as e:
        return jsonify(resp.error_response(f"{str(e)}")), 500
    
def convert_subtitle_to_vtt(sub_path):
    command = ['ffmpeg', '-i', sub_path, '-f', 'webvtt', '-']
    try:
        # Run FFmpeg and capture the converted WebVTT data
        process = subprocess.run(command, capture_output=True, check=True)
        
        # Just return the raw WebVTT content directly
        return process.stdout
        
    except subprocess.CalledProcessError as e:
        print(f"Subtitle conversion failed: {e.stderr}")
        return {"error": "Failed to convert subtitle"}, 500

def get_embedded_subtitles(file_path):
    try:
        # Added stream_tags=title to catch metadata like "English (Forced)"
        command = [
            'ffprobe', '-v', 'error', '-select_streams', 's', 
            '-show_entries', 'stream=index:stream_tags=language,title', 
            '-of', 'json', file_path
        ]
        result = subprocess.run(command, capture_output=True, text=True, check=True)
        streams_info = json.loads(result.stdout)
        
        embedded_subtitles = []
        
        # Use enumerate to get sub_index (0, 1, 2...) for the ffmpeg -map command
        for sub_index, stream in enumerate(streams_info.get('streams', [])):
            tags = stream.get('tags', {})
            lang_code = tags.get('language', 'en')
            
            try:
                # lookup() automatically handles 'eng', 'gre', 'en', etc.
                lang_name = pycountry.languages.lookup(lang_code).name
            except LookupError:
            # Fallback if the code is truly invalid or missing
                lang_name = "English"
            
            # Or use your custom generator
            clean_label = generateLabelFromFilename(f"{file_path}-embedded-{lang_code}.vtt", isEmbed=True)
            
            embedded_subtitles.append({
                # Keep sub_index available so the frontend can build the extraction URL
                "filepath": f"{file_path}-embedded-{sub_index}.vtt", 
                "lang": lang_code, 
                "label": clean_label, # Passes a clean name like "English (Forced)"
                "index": sub_index 
            })
        
        return embedded_subtitles
    except Exception as e:
        print(f"Error fetching embedded subtitles: {e}")
        return []

def incrementOMDBCounter():
    performActionNoErrors(cut.check_and_increment_or_reset_counter, counter_key=hashlib.sha256(OMDB_API_KEY.encode("utf-8")).hexdigest())

@app.route('/getCounter', methods=['GET'])
def get_omdb_counter():
    key = request.args.get('key')
    if not key:
        return jsonify({"error": "Key is required"}), 400
    return performAction(cut.get_counter_value, counter_key=key)

@app.route('/getOMDBCounter', methods=['GET'])
def get_omdb_counter_value():
    return performAction(cut.get_counter_value, counter_key=hashlib.sha256(OMDB_API_KEY.encode("utf-8")).hexdigest())

@app.route('/incrementCounter', methods=['POST'])
def increment_omdb_counter():
    key = request.json.get('key')
    if not key:
        return jsonify({"error": "Key is required"}), 400
    return performAction(cut.increment_counter_value, counter_key=key)

@app.route('/getLastCounterIncrementTime', methods=['GET'])
def get_last_omdb_counter_increment_time():
    key = request.args.get('key')
    if not key:
        return jsonify({"error": "Key is required"}), 400
    return performAction(cut.get_last_updated_counter, counter_key=key)

@app.route('/getBasicData', methods=['GET'])
def get_basic_data():
    path = request.args.get('path')
    if not path:
        return jsonify({"error": "Path is required"}), 400
    return performAction(fbdut.getBasicMediaData, path=path)

@app.route('/getBasicDataDirectParent', methods=['GET'])
def get_basic_data_direct_parent():
    path = request.args.get('path')
    if not path:
        return jsonify({"error": "Path is required"}), 400
    return performAction(fbdut.getBasicMediaDataDirectParent, path=path)

@app.route('/getBasicDataIndirectParent', methods=['GET'])
def get_basic_data_indirect_parent():
    path = request.args.get('path')
    if not path:
        return jsonify({"error": "Path is required"}), 400
    return performAction(fbdut.getBasicMediaDataIndirectParent, path=path)

@app.route('/generateMetadata', methods=['POST'])
def generate_metadata():
    data = request.get_json()
    if not data:
        return jsonify({"error": "No data provided"}), 400

    fullpath = data.get('fullpath')
    itemname = data.get('itemname')
    if not fullpath or not itemname:
        return jsonify({"error": "Full path and item name are required"}), 400

    db_config = getDatabaseConfig()
    if not db_config:
        return jsonify({"error": "Database connection is not configured"}), 500

    if (fbdut.exists(db_config, path=fullpath)):
        return jsonify({"error": "Metadata is already linked to this media"}), 400

    FileBasicData = generateMetadata(data)
    if not FileBasicData:
        return jsonify({"error": "Couldn't generate metadata for the provided data"}), 500
    performActionNoSuccessResult(fbdut.addBasicMediaData, file_basic_data=FileBasicData)
    return jsonify({"message": "Metadata linked successfully"}), 200

@app.route('/unlinkMetadata', methods=['DELETE'])
def unlink_metadata():
    data = request.get_json()
    if not data:
        return jsonify({"error": "No data provided"}), 400

    fullpath = data.get('fullpath')
    if not fullpath:
        return jsonify({"error": "Full path is required"}), 400

    db_config = getDatabaseConfig()
    if not db_config:
        return jsonify({"error": "Database connection is not configured"}), 500

    if not (fbdut.exists(db_config, path=fullpath)):
        return jsonify({"error": "Metadata is not linked to this media"}), 400

    performActionNoSuccessResult(fbdut.deleteBasicMediaData, path=fullpath)
    return jsonify({"message": "Metadata unlinked successfully"}), 200

@app.route('/existsByTtid', methods=['GET'])
def exists_by_ttid():
    ttid = request.args.get('ttid')
    if not ttid:
        return jsonify({"error": "Ttid is required"}), 400

    return performAction(fbdut.existsByTtid, ttid=ttid)

@app.route('/getDownloadedMediaIds', methods=['GET'])
def get_downloaded_media_ids():
    media_type = request.args.get('type')

    return performAction(fbdut.getMediaIds, type=media_type)

if __name__ == '__main__':
    # Start the Flask app explicitly on Port 7000
    app.run(host='0.0.0.0', port=7000, debug=True)