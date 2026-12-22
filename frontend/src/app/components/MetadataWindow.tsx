"use client"

import { MediaType, MetadataNames } from "../../../Props";
import { MediaItem, applyBreak} from "../../../Props";

interface MetadataWindowProps {
    item: MediaItem;
    onClose: () => void;
}


export default function MetadataWindow({ item, onClose }: MetadataWindowProps) {
    const hiddenMetadata = [
        "type",
        "poster",
        "episodeInfo",
        "mediaType",
        "seriesTitle"
    ];

    return (
        <div onClick={() => onClose()} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-zinc-200">{item.mediaType == MediaType.season && item.episodeInfo?.seriesTitle && `${item.episodeInfo.seriesTitle} `}{item.title}</h2>
                <button 
                    onClick={() => onClose()}
                    className="text-zinc-400 hover:text-red-500 font-bold cursor-pointer text-sm"
                >
                    ✕
                </button>
            </div>
            <div className="flex items-center gap-4">
                {item.mediaType == MediaType.episode ? (
                    <div>
                        <div className="flex items-center gap-5">
                            {item.poster && (
                                <img src={item.poster} alt={item.title} className="max-h-30 object-cover rounded-md" />
                            )}
                            <div className="flex flex-col gap-1">
                                <p className="text-sm text-zinc-400">Season: <span className="text-zinc-200">{item.episodeInfo?.season}</span></p>
                                <p className="text-sm text-zinc-400">Episode: <span className="text-zinc-200">{item.episodeInfo?.episode}</span></p>
                                <p className="text-sm text-zinc-400">Series: <span className={`text-zinc-200 ${applyBreak(item.episodeInfo?.seriesTitle || '')}`}>{item.episodeInfo?.seriesTitle}</span></p>
                                <p className="text-sm text-zinc-400">Series TTID: <span className="text-zinc-200">{item.episodeInfo?.seriesTtid}</span></p>
                            </div>
                        </div>
                        <table className="w-fit text-sm text-left mt-4">    
                            <tbody>
                                {Object.entries(item).filter(([key]) => !hiddenMetadata.includes(key)).map(([key, value]) => (
                                    <tr key={key}>
                                        <td className="px-2 py-1 border-b border-zinc-700">{MetadataNames[key] || key}</td>
                                        <td className={`px-2 py-1 border-b border-zinc-700 ${applyBreak(value.toString())}`}>{value}</td>
                                    </tr>
                                    
                                ))}
                            </tbody>
                        </table>
                    </div>
                    
                    ) : (
                    <div className="flex items-center gap-4">
                        {item.poster && (
                            <img src={item.poster} alt={item.title} className="max-w-24 object-cover rounded-md" />
                        )}
                    
                        <table className="w-fit text-sm text-left mt-4">    
                            <tbody>
                                {Object.entries(item).filter(([key]) => !hiddenMetadata.includes(key)).map(([key, value]) => (
                                    <tr key={key}>
                                        <td className="px-2 py-1 border-b border-zinc-700">{MetadataNames[key] || key}</td>
                                        <td className={`px-2 py-1 border-b border-zinc-700 ${applyBreak(value.toString())}`}>{value}</td>
                                    </tr>
                                    
                                ))}
                                {item.episodeInfo && Object.entries(item.episodeInfo).filter(([key]) => !hiddenMetadata.includes(key)).map(([key, value]) => (
                                    <tr key={key}>
                                        <td className="px-2 py-1 border-b border-zinc-700">{MetadataNames[`episodeInfo.${key}`] || key}</td>
                                        <td className={`px-2 py-1 border-b border-zinc-700 ${applyBreak(value.toString())}`}>{value}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    )
                }
                </div>
            </div>
        </div>
    );
}
