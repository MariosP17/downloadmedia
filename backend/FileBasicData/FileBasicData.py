import json
from dataclasses import asdict, dataclass

@dataclass
class FileBasicData:
    path: str
    ttid: str 
    title: str
    seriesTitle: str | None
    episodeSeason: int | None
    episodeNumber: int | None
    episodeTtid: str | None

