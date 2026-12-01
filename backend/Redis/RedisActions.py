import json
import os
from collections.abc import MutableMapping, MutableSequence
from typing import Any

from redis import Redis


redis_client: Redis | None = None


def get_redis_client() -> Redis:
    global redis_client
    if redis_client is None:
        redis_client = Redis(
            host="localhost",
            port=6379,
            username=os.getenv("REDIS_USERNAME"),
            password=os.getenv("REDIS_PASSWORD"),
            decode_responses=True,
        )
    return redis_client

_MAP_UPDATE_SCRIPT = """
local root = cjson.decode(redis.call('GET', KEYS[1]) or '{}')
local action = ARGV[1]
if action == 'clear' then
    redis.call('SET', KEYS[1], '{}')
    return 1
else
    local path = cjson.decode(ARGV[2])
    local parent = root
    for i = 1, #path - 1 do
        if type(parent[path[i]]) ~= 'table' then
            parent[path[i]] = {}
        end
        parent = parent[path[i]]
    end
    if action == 'set' then
        parent[path[#path]] = cjson.decode(ARGV[3])
    else
        parent[path[#path]] = nil
    end
end
redis.call('SET', KEYS[1], cjson.encode(root))
return 1
"""

_LIST_UPDATE_SCRIPT = """
local values = cjson.decode(redis.call('GET', KEYS[1]) or '[]')
local action = ARGV[1]
if action == 'clear' then
    values = {}
elseif action == 'append' then
    table.insert(values, cjson.decode(ARGV[2]))
elseif action == 'remove' then
    local target = ARGV[2]
    for i, value in ipairs(values) do
        if cjson.encode(value) == target then
            table.remove(values, i)
            break
        end
    end
elseif action == 'set' then
    values[tonumber(ARGV[2]) + 1] = cjson.decode(ARGV[3])
elseif action == 'delete' then
    table.remove(values, tonumber(ARGV[2]) + 1)
elseif action == 'insert' then
    table.insert(values, tonumber(ARGV[2]) + 1, cjson.decode(ARGV[3]))
end
local encoded = cjson.encode(values)
if #values == 0 then
    encoded = '[]'
end
redis.call('SET', KEYS[1], encoded)
return 1
"""


class RedisJSONMap(MutableMapping[str, Any]):
    def __init__(
        self,
        key: str,
        path: tuple[str, ...] = (),
        client: Redis | None = None,
    ) -> None:
        self.key = key
        self.path = path
        self.client = client if client is not None else get_redis_client()
        if not path:
            self.client.set(self.key, "{}", nx=True)

    def _read_root(self) -> dict[str, Any]:
        value = self.client.get(self.key)
        if value is None:
            self.client.set(self.key, "{}")
            return {}
        result = json.loads(value)
        if not isinstance(result, dict):
            raise TypeError(f"Redis key {self.key!r} does not contain a JSON object")
        return result

    def _read_current(self) -> dict[str, Any]:
        result = self._read_root()
        for component in self.path:
            result = result[component]
        if not isinstance(result, dict):
            raise TypeError(f"Value at {self.path!r} is not a JSON object")
        return result

    def __getitem__(self, item: str) -> Any:
        value: Any = self._read_current()[item]
        if isinstance(value, dict):
            return RedisJSONMap(self.key, self.path + (item,), self.client)
        return value

    def __setitem__(self, item: str, value: Any) -> None:
        path = json.dumps(self.path + (item,))
        self.client.eval(
            _MAP_UPDATE_SCRIPT,
            1,
            self.key,
            "set",
            path,
            json.dumps(value),
        )

    def __delitem__(self, item: str) -> None:
        if item not in self._read_current():
            raise KeyError(item)
        self.client.eval(
            _MAP_UPDATE_SCRIPT,
            1,
            self.key,
            "delete",
            json.dumps(self.path + (item,)),
        )

    def __iter__(self):
        return iter(tuple(self._read_current()))

    def __len__(self) -> int:
        return len(self._read_current())

    def to_dict(self) -> dict[str, Any]:
        return self._read_current()

    def clear(self) -> None:
        if self.path:
            for item in tuple(self):
                del self[item]
        else:
            self.client.eval(_MAP_UPDATE_SCRIPT, 1, self.key, "clear")


class RedisJSONList(MutableSequence[Any]):
    def __init__(self, key: str, client: Redis | None = None) -> None:
        self.key = key
        self.client = client if client is not None else get_redis_client()
        self.client.set(self.key, "[]", nx=True)

    def _read(self) -> list[Any]:
        value = self.client.get(self.key)
        if value is None:
            self.client.set(self.key, "[]")
            return []
        result = json.loads(value)
        if not isinstance(result, list):
            raise TypeError(f"Redis key {self.key!r} does not contain a JSON list")
        return result

    def __getitem__(self, index):
        return self._read()[index]

    def __setitem__(self, index, value) -> None:
        values = self._read()
        if isinstance(index, slice):
            values[index] = value
            self.client.set(self.key, json.dumps(values))
            return
        if index < 0:
            index += len(values)
        self.client.eval(_LIST_UPDATE_SCRIPT, 1, self.key, "set", index, json.dumps(value))

    def __delitem__(self, index) -> None:
        values = self._read()
        if isinstance(index, slice):
            del values[index]
            self.client.set(self.key, json.dumps(values))
            return
        if index < 0:
            index += len(values)
        self.client.eval(_LIST_UPDATE_SCRIPT, 1, self.key, "delete", index)

    def __len__(self) -> int:
        return len(self._read())

    def insert(self, index: int, value: Any) -> None:
        length = len(self)
        if index < 0:
            index = max(0, length + index)
        else:
            index = min(index, length)
        self.client.eval(_LIST_UPDATE_SCRIPT, 1, self.key, "insert", index, json.dumps(value))

    def append(self, value: Any) -> None:
        self.client.eval(_LIST_UPDATE_SCRIPT, 1, self.key, "append", json.dumps(value))

    def remove(self, value: Any) -> None:
        if value not in self._read():
            raise ValueError(f"{value!r} is not in list")
        self.client.eval(_LIST_UPDATE_SCRIPT, 1, self.key, "remove", json.dumps(value))

    def clear(self) -> None:
        self.client.eval(_LIST_UPDATE_SCRIPT, 1, self.key, "clear")