import {DatabaseConfig} from "../../../Props";
type ConnectionStringBuilderProps = {
    dbConfig: DatabaseConfig;
};


export default function ConnectionStringBuilder({dbConfig}: ConnectionStringBuilderProps) {

return (
    <div className="text-sm text-zinc-400 border border-zinc-700 rounded-md p-2 bg-zinc-900 mb-4">
        <span>
            postgres://
        </span>
        <span>
            {dbConfig.user?.toString() !== "" && dbConfig.password?.toString() !== "" && (
                <span>
                    <span className="text-green-400">
                        {dbConfig.user?.toString()}
                    </span>
                    :
                    <span className="text-red-400">
                        {dbConfig.password?.toString()}
                    </span>
                    @
                </span>
            )}
            <span className="text-sm text-blue-400">
                {dbConfig.host.toString()}
            </span>
        :
        <span className="text-sm text-yellow-400">
            {dbConfig.port?.toString() || "5432"}
        </span>
        /
        <span className="text-sm text-purple-400">
            {dbConfig.database?.toString() || "{default}"}
        </span>
    </span>
    </div>
    );
}