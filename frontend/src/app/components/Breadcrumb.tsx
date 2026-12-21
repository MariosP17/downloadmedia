import { getLinkFromItem, MediaItem } from "../../../Props";
const baseUrl = process.env.NEXT_PUBLIC_BASE_PATH || "";

interface BreadcrumbProps {
    breadCrumbs: string[];
    dict: Map<string, MediaItem>;
    config: { [key: string]: any };
    onChangeFolder: (folderPath: string) => void;
}

export default function Breadcrumb({ breadCrumbs, dict, config, onChangeFolder }: BreadcrumbProps) {
    const selectedPath = breadCrumbs[breadCrumbs.length - 1] || null;


    function changeFolder (path: string) : string | undefined {
        if (path !== selectedPath) {
            onChangeFolder(path);
            return path;
        }
    }

    const handleMiddleClick = async (e: React.MouseEvent<HTMLButtonElement>, path: string) => {
        if (e.button === 1) {
            e.preventDefault();
            if (dict.has(path)) {
                const item = dict.get(path)!;
                const link = getLinkFromItem(item);
                if (!link) return;
                const url = baseUrl.trim() !== "" ? baseUrl.trim() + "/" + link :  link;
                return window.open(url, "_blank");
            }
           
        }
    };

    return (
        <div className="flex items-center text-sm text-zinc-400 overflow-x-auto whitespace-nowrap overflow-y-hidden scrollbar-none">
            {breadCrumbs.map((path, index) => (
                <span key={path} className="items-center">
                    <button
                        onClick={() => {changeFolder(path);}}
                        onMouseDown={async (e) => {await handleMiddleClick(e, path);}}
                        className={`hover:text-blue-300 cursor-pointer ${selectedPath === path ? "font-bold text-zinc-200" : ""}`}
                    >
                        {path.split("/").pop()}
                    </button>
                    {index < breadCrumbs.length - 1 && <span className="mx-1">/</span>}
                </span>
            ))}
        </div>
    );
}