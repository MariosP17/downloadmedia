"use client";
import {useState,useEffect} from "react";
import ComponentLoader from "../componentLoader";
import OptionType from "./OptionType";
import { toast } from "react-hot-toast";
import { API_URL } from "../Actions/ApiUrl";
import {DatabaseConfig} from "../../../Props";
import ConnectionStringBuilder from "../components/ConnectionStringBuilder";



export default function DatabaseComponent() {
    const [loadedConfig, setLoadedConfig] = useState<DatabaseConfig>({host: "", port: 5432, user: "", password: "", database: ""});
    const [DBConfig, setDBConfig] = useState<DatabaseConfig>({host: "", port: 5432, user: "", password: "", database: ""});
    const [disabledSave, setDisabledSave] = useState(true);
    const [loading, setLoading] = useState(true);
    
    
    useEffect(() => {
        setDisabledSave(JSON.stringify(DBConfig) === JSON.stringify(loadedConfig) || (DBConfig?.host || "") === "" || (DBConfig?.port || "") === "");
    }, [DBConfig, loadedConfig]);

    useEffect(() => {
        const fetchConfiguration = async () => {
            setLoading(true); 
            try{
                const res = await fetch(await API_URL + "/getDBConfiguration");
                const data = await res.json();
                setLoadedConfig(data);
                setDBConfig(data);
            }
            catch(error){
                console.error("Error fetching database configuration:", error);
                toast.error("Error fetching database configuration: " + (error instanceof Error ? error.message : ""));
            }
            finally{
                setLoading(false);
            }
        }
        fetchConfiguration();
    }, []);
    
    const saveConfiguration = async () => {
        if (disabledSave) return;
        if (!DBConfig || Object.keys(DBConfig).length === 0) return;
        
        try{
            setLoading(true);
            try{
                const testResponse = await fetch(await API_URL + "/testDBConnection", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify(DBConfig)
                });
                if (!testResponse.ok) {
                    throw new Error((await testResponse.json()).error || "Failed to test database connection");
                }
            }
            catch(error){
                console.error("Error testing database connection before saving:", error);
                toast.error("Error testing database connection before saving: " + (error instanceof Error ? error.message : ""));
                return;
            }
            const response = await fetch(await API_URL + "/updateDBConfiguration", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(DBConfig)
            });
            if (!response.ok) {
                throw new Error((await response.json()).error || "Failed to save database configuration");
            }
            setLoadedConfig(DBConfig);
        }
        catch(error){
            console.error("Error saving database configuration:", error);
            toast.error("Error saving database configuration: " + (error instanceof Error ? error.message : ""));
        }    
        finally{
                setLoading(false);
        }
    };

    const testDatabaseConnection = async () => {
        if (!DBConfig || Object.keys(DBConfig).length === 0) return;
        
        try{
            setLoading(true);
            const response = await fetch(await API_URL + "/testDBConnection", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(DBConfig)
            });
            if (!response.ok) {
                throw new Error((await response.json()).error || "Failed to test database connection");
            }
            toast.success("Database connection test successful");
        }
        catch(error){
            console.error("Error testing database connection:", error);
            toast.error("Error testing database connection: " + (error instanceof Error ? error.message : ""));
        }
        finally{
            setLoading(false);
        }
    };

    return (
        <div className="relative mt-4 flex flex-col">
            <OptionType typeKey="database_host" value={DBConfig?.host || ""} type="<string>" onChange={(newValue) => setDBConfig((prev) => ({ ...prev, host: newValue }))} />
            <OptionType typeKey="database_port" value={DBConfig?.port || 5432} type="<number>" onChange={(newValue) => setDBConfig((prev) => ({ ...prev, port: newValue }))} />
            <OptionType typeKey="database_user" value={DBConfig?.user || ""} type="<string>" onChange={(newValue) => setDBConfig((prev) => ({ ...prev, user: newValue }))} />
            <OptionType typeKey="database_password" value={DBConfig?.password || ""} asPassword type="<string>" onChange={(newValue) => setDBConfig((prev) => ({ ...prev, password: newValue }))} />
            <OptionType typeKey="database_database" value={DBConfig?.database || ""} type="<string>" onChange={(newValue) => setDBConfig((prev) => ({ ...prev, database: newValue }))} />
            {DBConfig && <ConnectionStringBuilder dbConfig={DBConfig} />}
            <div className="flex justify-end">
                <div className="flex gap-2">
                    <button onClick={testDatabaseConnection} disabled={loading || !DBConfig?.host } className="bg-green-700 cursor-pointer enabled:hover:bg-green-900 text-white font-bold py-2 px-4 rounded disabled:opacity-50 disabled:cursor-not-allowed">Test Connection</button>
                    <button onClick={saveConfiguration} disabled={disabledSave} className="bg-blue-700 cursor-pointer enabled:hover:bg-blue-900 text-white font-bold py-2 px-4 rounded disabled:opacity-50 disabled:cursor-not-allowed">Save</button>
                </div>
            {loading && <ComponentLoader name="Configuration" />}
            </div>
        </div>
    );
}