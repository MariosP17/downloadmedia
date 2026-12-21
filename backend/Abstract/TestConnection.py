from backend.Abstract.AbstractDBHandler import close_connection, get_connection

def test_connection_util(db_config: object) -> bool:
    conn = get_connection(db_config)
    try:
        # Perform a simple query to test the connection
        with conn.cursor() as cursor:
            cursor.execute("SELECT 1")
            result = cursor.fetchone()
            return result is not None and result[0] == 1
    except Exception as e:
        print(f"Failed to test database connection: {e}")
        raise e
    finally:
        close_connection(conn)