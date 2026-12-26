from typing import List

from backend.FileBasicData.FileBasicData import FileBasicData
import backend.FileBasicData.FBDDBHandler as fbdb
from backend.Abstract.AbstractDBHandler import close_connection, get_connection

def addBasicMediaData(db_config: object, file_basic_data: FileBasicData):
    conn = get_connection(db_config)
    try:
        fbdb.add_file_basic_data(conn, file_basic_data)
    except Exception as e:
        print(f"Failed to add basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def getBasicMediaData(db_config: object, path: str) -> FileBasicData | None:

    conn = get_connection(db_config)
    try:
        return fbdb.get_file_basic_data(conn, path)
    except Exception as e:
        print(f"Failed to retrieve basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def getBasicMediaDataDirectParent(db_config: object, path: str) -> FileBasicData | None:

    conn = get_connection(db_config)
    try:
        return fbdb.get_file_basic_data_direct_parent(conn, path)
    except Exception as e:
        print(f"Failed to retrieve basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def getBasicMediaDataIndirectParent(db_config: object, path: str) -> FileBasicData | None:

    conn = get_connection(db_config)
    try:
        return fbdb.get_file_basic_data_indirect_parent(conn, path)
    except Exception as e:
        print(f"Failed to retrieve basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def deleteBasicMediaData(db_config: object, path: str):

    conn = get_connection(db_config)
    try:
        fbdb.delete_file_basic_data(conn, path)
        print(f"Deleted basic media data for path: {path}")
    except Exception as e:
        print(f"Failed to delete basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def exists(db_config: object, path: str) -> bool:
    conn = get_connection(db_config)
    try:
        file_basic_data = fbdb.get_file_basic_data(conn, path)
        print(f"Exists check for path '{path}': {'Found' if file_basic_data else 'Not Found'}")
        return file_basic_data is not None
    except Exception as e:
        print(f"Failed to check existence of basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def existsByTtid(db_config: object, ttid: str) -> bool:
    conn = get_connection(db_config)
    try:
        file_basic_data = fbdb.get_file_basic_data_by_ttid(conn, ttid)
        print(f"Exists check for ttid '{ttid}': {'Found' if file_basic_data else 'Not Found'}")
        return file_basic_data is not None
    except Exception as e:
        print(f"Failed to check existence of basic media data by ttid: {e}")
        raise e
    finally:
        close_connection(conn)

def findChildren(db_config: object, path: str) -> List[str]:
    conn = get_connection(db_config)
    try:
        children = fbdb.find_children(conn, path)
        print(f"All children for path '{path}': {', '.join(children) if children else 'No children found'}")
        return children
    except Exception as e:
        print(f"Failed to check existence of basic media data as direct parent: {e}")
        raise e
    finally:
        close_connection(conn)

def renameBasicMediaData(db_config: object, old_path: str, new_path: str):
    conn = get_connection(db_config)
    try:
        fbdb.rename_file_basic_data(conn, old_path, new_path)
        print(f"Renamed basic media data from '{old_path}' to '{new_path}'")
    except Exception as e:
        print(f"Failed to rename basic media data: {e}")
        raise e
    finally:
        close_connection(conn)

def getMediaIds(db_config: object, type: str) -> List[str]:
    conn = get_connection(db_config)
    try:
        media_ids = fbdb.get_media_ids(conn, type)
        return media_ids
    except Exception as e:
        print(f"Failed to retrieve media IDs: {e}")
        raise e
    finally:
        close_connection(conn)