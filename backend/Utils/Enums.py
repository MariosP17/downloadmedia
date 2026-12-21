from enum import Enum

class FileType(Enum):
    file = 1
    folder = 2

class MediaType(Enum):
    movie = 1
    series = 2
    season = 3
    episode = 4