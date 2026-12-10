"use client"

import { MetadataNames } from "../../../Props";
import {FileType, MediaItem} from "../../../Props";

interface MetadataWindowProps {
    item: MediaItem;
    onClose: () => void;
}

export default function MetadataWindow({ item, onClose }: MetadataWindowProps) {

    return (
        <div onClick={() => onClose()} className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
            <div onClick={(e) => e.stopPropagation()} className="bg-zinc-900 border border-zinc-800 w-full max-w-md rounded-xl p-5 flex flex-col shadow-2xl">
                <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-zinc-200">{item.title}</h2>
                <button 
                    onClick={() => onClose()}
                    className="text-zinc-400 hover:text-red-500 font-bold cursor-pointer text-sm"
                >
                    ✕
                </button>
            </div>
            <div className="flex flex-col gap-2">
                <div className="flex items-center gap-4">
                    {item.poster && (
                        <img src={item.poster} alt={item.title} className="max-w-24 object-cover rounded-md" />
                    )}
                
                    <table className="w-fit text-sm text-left mt-4">    
                        <tbody>
                            {Object.entries(item).filter(([key]) => key !== 'poster' && key !== 'title' && key !== 'type' && key !== 'episodeInfo').map(([key, value]) => (
                                <tr key={key}>
                                    <td className="px-2 py-1 border-b border-zinc-700">{MetadataNames[key] || key}</td>
                                    <td className="px-2 py-1 border-b border-zinc-700">{value}</td>
                                </tr>
                            ))}
                            {item.episodeInfo && Object.entries(item.episodeInfo).map(([key, value]) => (
                                <tr key={key}>
                                    <td className="px-2 py-1 border-b border-zinc-700">{MetadataNames[`episodeInfo.${key}`] || key}</td>
                                    <td className="px-2 py-1 border-b border-zinc-700">{value}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    </div>
    );
}
