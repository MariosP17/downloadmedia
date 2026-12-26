from typing import List

from backend.Abstract.AbstractDBHandler import DBHandler, get_connection, close_connection, execute_query, fetch_query
from backend.FileBasicData.FileBasicData import FileBasicData

class FBDDBHandler(DBHandler):
    def __init__(self, conn):
        self.conn = conn

    def close(self):
        close_connection(self.conn)

    def execute(self, query, params=None):
        execute_query(self.conn, query, params)
    
    def fetch(self, query, params=None):
        return fetch_query(self.conn, query, params)

def add_file_basic_data(conn, file_basic_data: FileBasicData):
    try:
        query = """
        INSERT INTO FileBasicData (path, ttid, title, poster, seriesTitle, episodeSeason, episodeNumber, episodeTtid, seriesPoster)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
        params = (file_basic_data.path, file_basic_data.ttid, file_basic_data.title, file_basic_data.poster, file_basic_data.seriesTitle, file_basic_data.episodeSeason, file_basic_data.episodeNumber, file_basic_data.episodeTtid, file_basic_data.seriesPoster)
        execute_query(conn, query, params)
    except Exception as e:
        print(f"Failed to add file basic data: {e}")
        raise e
    finally:
        close_connection(conn)

def get_file_basic_data(conn, path: str) -> FileBasicData | None:
    try:
        query = "SELECT path, ttid, title, poster, seriesTitle, episodeSeason, episodeNumber, episodeTtid, seriesPoster FROM FileBasicData WHERE path = %s"
        result = fetch_query(conn, query, (path,))
        if result:
           row = result[0]
           return FileBasicData(*row)
    except Exception as e:
        print(f"Failed to get file basic data: {e}")
        raise e
    finally:
        close_connection(conn)

def get_file_basic_data_by_ttid(conn, ttid: str) -> FileBasicData | None:
    try:
        query = "SELECT path, ttid, title, poster, seriesTitle, episodeSeason, episodeNumber, episodeTtid, seriesPoster FROM FileBasicData WHERE ttid = %s"
        result = fetch_query(conn, query, (ttid,))
        if result:
            row = result[0]
            return FileBasicData(*row)
    except Exception as e:
        print(f"Failed to get file basic data by ttid: {e}")
        raise e
    finally:
        close_connection(conn)

def get_file_basic_data_direct_parent(conn, path: str) -> FileBasicData | None:
    try:
        descendant_pattern = _descendant_pattern(path)
        indirect_descendant_pattern = _indirect_descendant_pattern(path)
        query = """
            SELECT path, ttid, title, poster, seriesTitle, episodeSeason, episodeNumber, episodeTtid, seriesPoster
            FROM FileBasicData
            WHERE path LIKE %s ESCAPE '!'
            AND path NOT LIKE %s ESCAPE '!'
        """
        result = fetch_query(conn, query, (descendant_pattern, indirect_descendant_pattern))
        if result:
            row = result[0]
            return FileBasicData(*row)
    except Exception as e:
        print(f"Failed to find children of {path}: {e}")
        raise e
    finally:
        close_connection(conn)

def get_file_basic_data_indirect_parent(conn, path: str) -> FileBasicData | None:
    try:
        descendant_pattern = _descendant_pattern(path)
        query = """
            SELECT path, ttid, title, poster, seriesTitle, episodeSeason, episodeNumber, episodeTtid, seriesPoster
            FROM FileBasicData
            WHERE path LIKE %s ESCAPE '!'
        """
        result = fetch_query(conn, query, (descendant_pattern,))
        if result:
            row = result[0]
            return FileBasicData(*row)
    except Exception as e:
        print(f"Failed to find children of {path}: {e}")
        raise e
    finally:
        close_connection(conn)

def delete_file_basic_data(conn, path: str):
    try:
        query = "DELETE FROM FileBasicData WHERE path = %s"
        execute_query(conn, query, (path,))
    except Exception as e:
        print(f"Failed to delete file basic data: {e}")
        raise e
    finally:
        close_connection(conn)

def _descendant_pattern(path: str) -> tuple[str, str]:
    clean_path = path.rstrip("/")
    escaped = clean_path.replace("!", "!!").replace("%", "!%").replace("_", "!_")
    return f"{escaped}/%"

def _indirect_descendant_pattern(path: str) -> tuple[str, str]:
    clean_path = path.rstrip("/")
    escaped = clean_path.replace("!", "!!").replace("%", "!%").replace("_", "!_")
    return f"{escaped}/%/%"


def find_children(conn, path: str) -> List[str]:
    try:
        descendant_pattern = _descendant_pattern(path)
        query = """
            SELECT path
            FROM FileBasicData
            WHERE path LIKE %s ESCAPE '!'
        """
        result = fetch_query(conn, query, (descendant_pattern,))
        return [row[0] for row in result] if result else []
    except Exception as e:
        print(f"Failed to find children of {path}: {e}")
        raise e
    finally:
        close_connection(conn)

def rename_file_basic_data(conn, old_path: str, new_path: str):
    try:
        query = "UPDATE FileBasicData SET path = %s WHERE path = %s"
        execute_query(conn, query, (new_path, old_path))
    except Exception as e:
        print(f"Failed to rename file basic data from {old_path} to {new_path}: {e}")
        raise e
    finally:
        close_connection(conn)

def get_media_ids(conn, media_type: str) -> List[str]:
    try:
        if media_type == "movies":
            query = "SELECT ttid FROM FileBasicData WHERE seriesTitle IS NULL"
        elif media_type == "episodes":
            query = "SELECT ttid FROM FileBasicData WHERE seriesTitle IS NOT NULL"
        else:
            query = "SELECT ttid FROM FileBasicData"

        result = fetch_query(conn, query)
        if result:
            return [row[0] for row in result]
        else:
            return []
    except Exception as e:
        print(f"Failed to get media IDs for type {media_type}: {e}")
        raise e
    finally:
        close_connection(conn)