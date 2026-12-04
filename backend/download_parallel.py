import threading





def start_download(download_task, identifier, idx, path, name, ttid, poster=None, episodeTtid=None):
    """Start one download in its own background thread."""
    thread = threading.Thread(
        target=download_task,
        args=(identifier, idx, path, name, ttid, False, poster, episodeTtid),
        daemon=True,
    )
    thread.start()



def enqueue_download(download_task, identifier, idx, path, name, ttid, poster=None, episodeTtid=None):
    """Dispatch a download using the parallel strategy."""
    start_download(download_task, identifier, idx, path, name, ttid, poster, episodeTtid)