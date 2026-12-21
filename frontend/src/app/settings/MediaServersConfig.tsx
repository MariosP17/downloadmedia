"use client";

import { useState, useEffect } from "react";
import ComponentLoader from "../componentLoader";
import OptionType from "./OptionType";
import { toast } from "react-hot-toast";
import * as MediaServersConfig from "../Actions/MediaServersConfig";
import { API_URL } from "../Actions/ApiUrl";
import UsersComponent from "../components/UsersComponent";
import { User, UsersOrigin } from "../../../Props";
import test from "node:test";
const basepath = process.env.NEXT_PUBLIC_BASE_PATH || "";

export type Configuration = {
  [key: string]: any;
};


export default function RestApiConfiguration() {
    const [loadedPlexConfig, setLoadedPlexConfig] = useState<Configuration>({});
    const [plexConfig, setPlexConfig] = useState<Configuration>({});
    const [disabledPlexSave, setDisabledPlexSave] = useState(true);
    const [loadedJellyfinConfig, setLoadedJellyfinConfig] = useState<Configuration>({});
    const [jellyfinConfig, setJellyfinConfig] = useState<Configuration>({});
    const [disabledJellyfinSave, setDisabledJellyfinSave] = useState(true);
    const [plexloading, setPlexLoading] = useState(true);
    const [jellyfinloading, setJellyfinLoading] = useState(true);
    const [manageJellyfinUsers, setManageJellyfinUsers] = useState(false);
    const [jellyfinApiKey, setJellyfinApiKey] = useState<string>("");
    const [plexApiKey, setPlexApiKey] = useState<string>("");
    const [jellyfinHasApiKey, setJellyfinHasApiKey] = useState<boolean>(false);
    const [plexHasApiKey, setPlexHasApiKey] = useState<boolean>(false);

    useEffect(() => {
        const fetchPlexApiKeyStatus = async () => {
                const response = await MediaServersConfig.plexApiKeyExists();
                setPlexHasApiKey(response);
        }
        const fetchJellyfinApiKeyStatus = async () => {
                const response = await MediaServersConfig.jellyfinApiKeyExists();
                setJellyfinHasApiKey(response);
        };
        fetchPlexApiKeyStatus();
        fetchJellyfinApiKeyStatus();
        }, []);

    useEffect(() => {
        setDisabledPlexSave(JSON.stringify(plexConfig) === JSON.stringify(loadedPlexConfig) && plexApiKey.trim() === "");
        setDisabledJellyfinSave(JSON.stringify(jellyfinConfig) === JSON.stringify(loadedJellyfinConfig) && jellyfinApiKey.trim() === "");
    }, [jellyfinConfig, loadedJellyfinConfig, plexConfig, loadedPlexConfig, jellyfinApiKey, plexApiKey]);
    
    const getPlex = async () => {
        const response = await MediaServersConfig.getPlexConfig();
        if (response.PLEX_SELECTION === "remote" && response.PLEX_URL && response.PLEX_URL.trim() !== "") {
            return { "plex_installed": response.PLEX_INSTALLED, "plex_selection": response.PLEX_SELECTION, "plex_url": response.PLEX_URL, "plex_url_port": response.PLEX_PORT || 32400, "plex_http_protocol": response.PLEX_HTTP_PROTOCOL || "http" };
        }
        else{
            return { "plex_installed": response.PLEX_INSTALLED, "plex_selection": "local", "plex_url": `${await MediaServersConfig.getPlexUrl(window.location.hostname)}`, "plex_url_port": response.PLEX_PORT || 32400, "plex_http_protocol": response.PLEX_HTTP_PROTOCOL || "http" };
        }
    };

    const getJellyfin = async () => {
        const response = await MediaServersConfig.getJellyfinConfig();
        if (response.JELLYFIN_SELECTION === "remote" && response.JELLYFIN_URL && response.JELLYFIN_URL.trim() !== "") {
            return { "jellyfin_installed": response.JELLYFIN_INSTALLED, "jellyfin_selection": response.JELLYFIN_SELECTION, "jellyfin_url": response.JELLYFIN_URL, "jellyfin_url_port": response.JELLYFIN_PORT || 8096, "jellyfin_http_protocol": response.JELLYFIN_HTTP_PROTOCOL || "http" };
        }
        else{
            return { "jellyfin_installed": response.JELLYFIN_INSTALLED, "jellyfin_selection": "local", "jellyfin_url": `${await MediaServersConfig.getJellyfinUrl(window.location.hostname)}`, "jellyfin_url_port": response.JELLYFIN_PORT || 8096, "jellyfin_http_protocol": response.JELLYFIN_HTTP_PROTOCOL || "http" };
        }
    };

    const savePlex = async () => {
        try{
        setPlexLoading(true);
        const { plex_installed: plexinstalled, plex_selection: plexoption, plex_url: plexurl, plex_url_port: plexurlport, plex_http_protocol: plexhttpprotocol } = plexConfig;
        if (plexinstalled == true)
        {
            const plexUrl = plexoption === "remote" && plexurl && plexurl.trim() !== ""
                ? plexurl.trim().replace(/\/+$/, "")
                : `${plexhttpprotocol}://${window.location.hostname}:${plexurlport || 32400}`;
            const healthController = new AbortController();
            const healthTimeout = setTimeout(() => {
                healthController.abort();
            }, 2000);
            try {
                // const healthResponse = await fetch(`${plexUrl}/identity`, {
                const healthResponse = await fetch(`${await API_URL}/checkPlex?url=${encodeURIComponent(plexUrl)}`, {
                    signal: healthController.signal,
                });
                if (!healthResponse.ok) {
                    throw new Error(`Plex check failed with status ${healthResponse.status}`);
                }
            }
            finally {
                clearTimeout(healthTimeout);
            }
        }
        if(plexoption === "remote" && plexurl && plexurl.trim() !== ""){
            const respone = await MediaServersConfig.savePlexConfig(plexoption, plexurl, null , null, plexinstalled);
            if (!respone.success) {
                throw new Error(respone.error || "Failed to save Plex configuration");
            }
        }
        else{
            const respone = await MediaServersConfig.savePlexConfig(plexoption, null, plexurlport, plexhttpprotocol, plexinstalled);
            if (!respone.success) {
                throw new Error(respone.error || "Failed to save Plex configuration");
            }
        }
        toast.success("Plex configuration saved successfully");
        if (plexApiKey.trim() !== "") {
            try {
                const pass = await checkPlexApiKey(plexApiKey);
                if (!pass) {
                    throw new Error("Invalid Plex API Key");
                }
                const apiKeyResponse = await MediaServersConfig.savePlexApiKey(plexApiKey);
                if (!apiKeyResponse.success) {
                    throw new Error(apiKeyResponse.error || "Failed to save Plex API Key");
                }
                setPlexHasApiKey(true);
                toast.success("Plex API Key saved successfully");
            }
            catch (error) {
                console.error("Error saving Plex API Key:", error);
                toast.error(`Could not save Plex API Key. ${error instanceof Error ? error.message : ""}`);
            }
            finally {
                setPlexApiKey("");
            }
        }
        
        setLoadedPlexConfig(plexConfig);
    } catch (error) {
        console.error("Error saving Plex configuration:", error);
        toast.error("Could not connect to Plex. Please check your Plex configuration.");
    } finally {
        setPlexLoading(false);
    }
    };

    const testPlexConfig = async () => {
        const id = toast.loading("Testing Plex configuration...");
        try{
            setPlexLoading(true);
            const { plex_installed: plexinstalled, plex_selection: plexoption, plex_url: plexurl, plex_url_port: plexurlport, plex_http_protocol: plexhttpprotocol } = plexConfig;
            const plexUrl = plexoption === "remote" && plexurl && plexurl.trim() !== ""
                ? plexurl.trim().replace(/\/+$/, "")
                : `${plexhttpprotocol}://${window.location.hostname}:${plexurlport || 7000}`;
            const healthController = new AbortController();
            const healthTimeout = setTimeout(() => {
                healthController.abort();
            }, 2000);
            try {
                const healthResponse = await fetch(`${await API_URL}/checkPlex?url=${encodeURIComponent(plexUrl)}`, {
                    signal: healthController.signal,
                });
                if (!healthResponse.ok) {
                    throw new Error(`Plex check failed with status ${healthResponse.status}`);
                }
            }
            catch (error) {
                console.error("Error testing Plex configuration:", error);
                toast.error("Could not connect to Plex. Please check your Plex configuration." , { id });
                return;
            }
            finally {
                clearTimeout(healthTimeout);
            }
            toast.success("Plex configuration test successful", { id });
        }
        catch(error){
            console.error("Error testing Plex configuration:", error);
        }
        finally{
            setPlexLoading(false);
        }
    }

    const checkPlexApiKey = async (apiKey: string): Promise<boolean> => {
     try {
            const response = await fetch(`${await API_URL}/checkPlexApiKey`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ apiKey })
            });
            const data = await response.json();
            return data.valid || false;
        } catch (error) {
            console.error("Error checking Plex API Key:", error);
            return false;
        }
    };

    const saveJellyfin = async () => {
        try{
        setJellyfinLoading(true);
        const { jellyfin_installed: jellyfininstalled, jellyfin_selection: jellyfinoption, jellyfin_url: jellyfinurl, jellyfin_url_port: jellyfinurlport, jellyfin_http_protocol: jellyfinhttpprotocol } = jellyfinConfig;
        if (jellyfininstalled == true)
        {
            const jellyfinUrl = jellyfinoption === "remote" && jellyfinurl && jellyfinurl.trim() !== ""
                ? jellyfinurl.trim().replace(/\/+$/, "")
                : `${jellyfinhttpprotocol}://${window.location.hostname}:${jellyfinurlport || 8096}`;
            const healthController = new AbortController();
            const healthTimeout = setTimeout(() => {
                healthController.abort();
            }, 2000);
            try {
                // const healthResponse = await fetch(`${jellyfinUrl}/System/Ping`, {
                    const healthResponse = await fetch(`${await API_URL}/checkJellyfin?url=${encodeURIComponent(jellyfinUrl)}`, {
                    signal: healthController.signal,
                });
                if (!healthResponse.ok) {
                    throw new Error(`Jellyfin check failed with status ${healthResponse.status}`);
                }
            }
            finally {
                clearTimeout(healthTimeout);
            }
        }
        if(jellyfinoption === "remote" && jellyfinurl && jellyfinurl.trim() !== ""){
            const respone = await MediaServersConfig.saveJellyfinConfig(jellyfinoption, jellyfinurl, null , null, jellyfininstalled);
            if (!respone.success) {
                throw new Error(respone.error || "Failed to save Jellyfin configuration");
            }
        }
        else{
            const respone = await MediaServersConfig.saveJellyfinConfig(jellyfinoption, null, jellyfinurlport, jellyfinhttpprotocol, jellyfininstalled);
            if (!respone.success) {
                throw new Error(respone.error || "Failed to save Jellyfin configuration");
            }
        }
        toast.success("Jellyfin configuration saved successfully");
        if (jellyfinApiKey.trim() !== "") {
            try {
                const pass = await checkJellyfinApiKey(jellyfinApiKey);
                if (!pass) {
                    throw new Error("Invalid Jellyfin API Key");
                }
                const apiKeyResponse = await MediaServersConfig.saveJellyfinApiKey(jellyfinApiKey);
                if (!apiKeyResponse.success) {
                    throw new Error(apiKeyResponse.error || "Failed to save Jellyfin API Key");
                }
                setJellyfinHasApiKey(true);
                toast.success("Jellyfin API Key saved successfully");
            }
            catch (error) {
                console.error("Error saving Jellyfin API Key:", error);
                toast.error(`Could not save Jellyfin API Key. ${error instanceof Error ? error.message : ""}`);
            }
            finally {
                setJellyfinApiKey("");
            }
        }
        setLoadedJellyfinConfig(jellyfinConfig);
    } catch (error) {
        console.error("Error saving Jellyfin configuration:", error);
        toast.error("Could not connect to Jellyfin. Please check your Jellyfin configuration.");
    } finally {
        setJellyfinLoading(false);
    }
    };

    const testJellyfinConfig = async () => {
        const id = toast.loading("Testing Jellyfin configuration...");
        try{
            setJellyfinLoading(true);
            const { jellyfin_installed: jellyfininstalled, jellyfin_selection: jellyfinoption, jellyfin_url: jellyfinurl, jellyfin_url_port: jellyfinurlport, jellyfin_http_protocol: jellyfinhttpprotocol } = jellyfinConfig;
            const jellyfinUrl = jellyfinoption === "remote" && jellyfinurl && jellyfinurl.trim() !== ""
                ? jellyfinurl.trim().replace(/\/+$/, "")
                : `${jellyfinhttpprotocol}://${window.location.hostname}:${jellyfinurlport || 7000}`;
            const healthController = new AbortController();
            const healthTimeout = setTimeout(() => {
                healthController.abort();
            }, 2000);
            try {
                const healthResponse = await fetch(`${await API_URL}/checkJellyfin?url=${encodeURIComponent(jellyfinUrl)}`, {
                    signal: healthController.signal,
                });
                if (!healthResponse.ok) {
                    throw new Error(`Jellyfin check failed with status ${healthResponse.status}`);
                }
            }
            catch (error) {
                console.error("Error testing Jellyfin configuration:", error);
                toast.error("Could not connect to Jellyfin. Please check your Jellyfin configuration." , { id });
                return;
            }
            finally {
                clearTimeout(healthTimeout);
            }
            toast.success("Jellyfin configuration test successful", { id });
        }
        catch(error){
            console.error("Error testing Jellyfin configuration:", error);
        }
        finally{
            setJellyfinLoading(false);
        }
    }

    const checkJellyfinApiKey = async (apiKey: string): Promise<boolean> => {
        try {
            const response = await fetch(`${await API_URL}/checkJellyfinApiKey`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ apiKey })
            });
            const data = await response.json();
            return data.valid || false;
        } catch (error) {
            console.error("Error checking Jellyfin API Key:", error);
            return false;
        }
    };

    const onUpdatePlexConfig = async (newValue : string) => {
            try{
                setPlexLoading(true);
                const respone = await MediaServersConfig.getPlexConfig();
                if (newValue == "remote"){

                    setPlexConfig({"plex_installed": plexConfig["plex_installed"], "plex_selection": newValue, "plex_url": respone.PLEX_URL, "plex_url_port": plexConfig["plex_url_port"], "plex_http_protocol": plexConfig["plex_http_protocol"] });
                }
                else{
                    setPlexConfig({"plex_installed": plexConfig["plex_installed"], "plex_selection": newValue, "plex_url": `${await MediaServersConfig.getPlexUrlForLocalSelection(window.location.hostname, plexConfig["plex_url_port"], plexConfig["plex_http_protocol"])}`, "plex_url_port": plexConfig["plex_url_port"], "plex_http_protocol": plexConfig["plex_http_protocol"] });
                }
            }
            catch(error){
                console.error("Error updating Plex configuration:", error);
                toast.error("Error updating Plex configuration: " + (error instanceof Error ? error.message : ""));
            }
            finally{
                setPlexLoading(false);
            }
    }

    const onUpdateJellyfinConfig = async (newValue : string) => {
            try{
                setJellyfinLoading(true);
                const respone = await MediaServersConfig.getJellyfinConfig();
                if (newValue == "remote"){

                    setJellyfinConfig({"jellyfin_installed": jellyfinConfig["jellyfin_installed"], "jellyfin_selection": newValue, "jellyfin_url": respone.JELLYFIN_URL, "jellyfin_url_port": jellyfinConfig["jellyfin_url_port"], "jellyfin_http_protocol": jellyfinConfig["jellyfin_http_protocol"] });
                }
                else{
                    setJellyfinConfig({"jellyfin_installed": jellyfinConfig["jellyfin_installed"], "jellyfin_selection": newValue, "jellyfin_url": `${await MediaServersConfig.getJellyfinUrlForLocalSelection(window.location.hostname, jellyfinConfig["jellyfin_url_port"], jellyfinConfig["jellyfin_http_protocol"])}`, "jellyfin_url_port": jellyfinConfig["jellyfin_url_port"], "jellyfin_http_protocol": jellyfinConfig["jellyfin_http_protocol"] });
                }
            }
            catch(error){
                console.error("Error updating Jellyfin configuration:", error);
                toast.error("Error updating Jellyfin configuration: " + (error instanceof Error ? error.message : ""));
            }
            finally{
                setJellyfinLoading(false);
            }
    }

    const onUpdatePlexPort = async (newValue : number) => {
        try{
            setPlexConfig({"plex_installed": plexConfig["plex_installed"], "plex_selection": "local", "plex_url": `${await MediaServersConfig.getPlexUrlForLocalSelection(window.location.hostname, newValue, plexConfig["plex_http_protocol"])}`, "plex_url_port": newValue.toString(), "plex_http_protocol": plexConfig["plex_http_protocol"] });
        }
        catch(error){
            console.error("Error updating Plex configuration port:", error);
            toast.error("Error updating Plex configuration port: " + (error instanceof Error ? error.message : ""));
        }
    }

    const onUpdateJellyfinPort = async (newValue : number) => {
        try{
            setJellyfinConfig({"jellyfin_installed": jellyfinConfig["jellyfin_installed"], "jellyfin_selection": "local", "jellyfin_url": `${await MediaServersConfig.getJellyfinUrlForLocalSelection(window.location.hostname, newValue, jellyfinConfig["jellyfin_http_protocol"])}`, "jellyfin_url_port": newValue.toString(), "jellyfin_http_protocol": jellyfinConfig["jellyfin_http_protocol"] });
        }
        catch(error){
            console.error("Error updating Jellyfin configuration port:", error);
            toast.error("Error updating Jellyfin configuration port: " + (error instanceof Error ? error.message : ""));
        }
    }

    const onUpdatePlexProtocol= async (newValue : string) => 
    {
        try{
            setPlexLoading(true);
            if (plexConfig["plex_selection"] == "remote") return;
            setPlexConfig({"plex_installed": plexConfig["plex_installed"], "plex_selection": plexConfig["plex_selection"], "plex_url": `${await MediaServersConfig.getPlexUrlForLocalSelection(window.location.hostname,plexConfig["plex_url_port"], newValue)}`, "plex_url_port": plexConfig["plex_url_port"], "plex_http_protocol": newValue });
        }
        catch(error){
            console.error("Error updating Plex configuration:", error);
            toast.error("Error updating Plex configuration: " + (error instanceof Error ? error.message : ""));
        }
        finally{
            setPlexLoading(false);
        }
    }

    const onUpdateJellyfinProtocol= async (newValue : string) => 
    {
        try{
            setJellyfinLoading(true);
            if (jellyfinConfig["jellyfin_selection"] == "remote") return;
            setJellyfinConfig({"jellyfin_installed": jellyfinConfig["jellyfin_installed"], "jellyfin_selection": jellyfinConfig["jellyfin_selection"], "jellyfin_url": `${await MediaServersConfig.getJellyfinUrlForLocalSelection(window.location.hostname,jellyfinConfig["jellyfin_url_port"], newValue)}`, "jellyfin_url_port": jellyfinConfig["jellyfin_url_port"], "jellyfin_http_protocol": newValue });
        }
        catch(error){
            console.error("Error updating Jellyfin configuration:", error);
            toast.error("Error updating Jellyfin configuration: " + (error instanceof Error ? error.message : ""));
        }
        finally{
            setJellyfinLoading(false);
        }
    }

    useEffect(() => {
        const fetchPlexConfig = async () => {
            setPlexLoading(true);
            try{
                const plexConfig = await getPlex();
                setLoadedPlexConfig(plexConfig);
                setPlexConfig(plexConfig);
            }
            catch(error){
                console.error("Error fetching Plex configuration:", error);
                toast.error("Error fetching Plex configuration: " + (error instanceof Error ? error.message : ""));
            }
            finally{
                setPlexLoading(false);
            }
        }
        const fetchJellyfinConfig = async () => {
            setJellyfinLoading(true);
            try{
                const jellyfinConfig = await getJellyfin();
                setLoadedJellyfinConfig(jellyfinConfig);
                setJellyfinConfig(jellyfinConfig);
            }
            catch(error){
                console.error("Error fetching Jellyfin configuration:", error);
                toast.error("Error fetching Jellyfin configuration: " + (error instanceof Error ? error.message : ""));
            }
            finally{
                setJellyfinLoading(false);
            }
        }
        fetchJellyfinConfig();
        fetchPlexConfig();
    }, []);

    const getJellyfinUsers : () => Promise<User[]> = async () => {
        try {
            const response = await `${await API_URL}/getJellyfinUsers`;
            const users = await fetch(response);
            if (!users.ok) {
                throw new Error((await users.json()).error || "Failed to fetch Jellyfin users");
            }
            return (await users.json()).map((user: any) => ({
                id: user.Id,
                name: user.Name,
                type: user.Policy.IsAdministrator ? "Admin" : "User",
                username: user.Name,
                password: "", // Passwords are not retrievable for security reasons
            }));
        } catch (error) {
            console.error("Error fetching Jellyfin users:", error);
            toast.error("Error fetching Jellyfin users: " + (error instanceof Error ? error.message : ""));
            return [];
        }
    };





    const AddJellyfinUser : (username: string, password: string) => Promise<void> = async (username, password) => {
        try {
            const response = await fetch(`${await API_URL}/addJellyfinUser`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ Name: username, password: password}),
            });
            if (!response.ok) {
                throw new Error(`Failed to add Jellyfin user: ${response.statusText}`);
            }
            toast.success(`User ${username} added successfully.`);
        } catch (error) {
            console.error("Error adding Jellyfin user:", error);
            toast.error("Error adding Jellyfin user: " + (error instanceof Error ? error.message : ""));
        }
    };

    const DeleteJellyfinUser : (id: string) => Promise<void> = async (id) => {
        try {
            const response = await fetch(`${await API_URL}/deleteJellyfinUser/${id}`, {
                method: "DELETE",
                headers: {
                    "Content-Type": "application/json",
                },
            });
            if (!response.ok) {
                throw new Error(`Failed to delete Jellyfin user: ${response.statusText}`);
            }
            toast.success(`User ${id} deleted successfully.`);
        } catch (error) {
            console.error("Error deleting Jellyfin user:", error);
            toast.error("Error deleting Jellyfin user: " + (error instanceof Error ? error.message : ""));
        }
    };

    const EditJellyfinUser : (id: string, name: string, password: string) => Promise<void> = async (id, name, password) => {
        try {
            const response = await fetch(`${await API_URL}/updateJellyfinUser/${id}`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ name: name}),
            });
            if (!response.ok) {
                throw new Error(`Failed to edit Jellyfin user: ${response.statusText}`);
            }
            if (password && password.trim() !== "") {
                const passwordResponse = await fetch(`${await API_URL}/updateJellyfinUserPassword/${id}`, {
                    method: "PUT",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({ password: password}),
                });
                if (!passwordResponse.ok) {
                    throw new Error(`Failed to update Jellyfin user password: ${passwordResponse.statusText}`);
                }
            }
            toast.success(`User ${name} edited successfully.`);
        } catch (error) {
            console.error("Error editing Jellyfin user:", error);
            toast.error("Error editing Jellyfin user: " + (error instanceof Error ? error.message : ""));
        }
    };

    return (
    <div className="flex flex-col gap-4">
        <div className="relative">
            <div className="flex justify-between items-center mt-4 mb-4">
                <h2 className="text-l font-bold text-zinc-100">Jellyfin Configuration</h2>
                <OptionType mb4={false} typeKey="jellyfin_installed" value={jellyfinConfig?.jellyfin_installed || false} type="<boolean>" onChange={(newValue) => setJellyfinConfig((prev) => ({ ...prev, "jellyfin_installed": newValue }))} />
            </div>
            {jellyfinConfig?.jellyfin_installed && (
            <div className="relative pl-8 flex flex-col">
                <OptionType typeKey="jellyfin_selection" value={jellyfinConfig?.jellyfin_selection || "local"} type="<dropdown>" options={[{key: "local", value: "Local"}, {key: "remote", value: "Remote" }] } onChange={async (newValue) => {await onUpdateJellyfinConfig(newValue); setJellyfinConfig((prev) => ({ ...prev, "jellyfin_selection": newValue } ))}} />
                {jellyfinConfig["jellyfin_selection"] === "local" && (
                    <>
                    <OptionType typeKey="jellyfin_http_protocol" value={jellyfinConfig["jellyfin_http_protocol"] || ""} type="<dropdown>" options={[{key: "http", value: "HTTP"}, {key: "https", value: "HTTPS" }] } onChange={(newValue) => {onUpdateJellyfinProtocol(newValue); setJellyfinConfig((prev) => ({ ...prev, "jellyfin_http_protocol": newValue }))}} />
                    <OptionType asNumber={true} typeKey="jellyfin_url_port" value={jellyfinConfig["jellyfin_url_port"] || ""} type="<string>" onChange={async (newValue) => {await onUpdateJellyfinPort(newValue); setJellyfinConfig((prev) => ({ ...prev, "jellyfin_url_port": parseInt(newValue) }))}} />
                    </>
                )}
                <OptionType disabled={jellyfinConfig["jellyfin_selection"] !== "remote"} typeKey="jellyfin_url" value={jellyfinConfig["jellyfin_url"] || ""} type="<string>" onChange={(newValue) => setJellyfinConfig((prev) => ({ ...prev, "jellyfin_url": newValue }))} />
                {loadedJellyfinConfig["jellyfin_installed"] && (
                <OptionType typeKey="manage_jellyfin_users" type="<button>" value={null} onClick={async () => {setManageJellyfinUsers(true);}} icon={ `${basepath}/manager-users.svg` } iconClassName="w-5 h-5 ml-0.5" />
                )}
                <OptionType typeKey="jellyfin_api_key" asPassword value={jellyfinApiKey || ""} type="<string>" onChange={(newValue) => setJellyfinApiKey(newValue)} />
                    <div className="mb-4 flex min-w-0 items-center justify-end gap-4">
                        {jellyfinApiKey.trim() != "" && (
                        <span className="text-sm text-zinc-400">
                            API Key will be updated after saving the configuration.
                        </span>
                        )}
                        {jellyfinHasApiKey ? (
                            <div className="flex items-center gap-1">
                                <span className="text-sm text-green-600">
                                API Key set
                                </span>
                                <img src={ `${basepath}/check.svg` } className="w-4 h-4 ml-1" alt="API Key Set" />
                            </div>
                        )
                        :
                            <div className="flex items-center gap-1">
                                <span className="text-sm text-red-500">
                                No API Key set
                                </span>
                                <img src={ `${basepath}/cross.svg` } className="w-4 h-4 ml-1" alt="No API Key Set" />
                            </div>
                        }
                    </div>
            </div>
            )}
            <div className="flex justify-end">
                <div className="flex gap-2">
                    <button onClick={testJellyfinConfig} disabled={jellyfinloading || !jellyfinConfig?.jellyfin_installed || ( jellyfinConfig?.jellyfin_selection === "local" && (!jellyfinConfig?.jellyfin_url || !jellyfinConfig?.jellyfin_url_port) ) || ( jellyfinConfig?.jellyfin_selection === "remote" && !jellyfinConfig?.jellyfin_rest_api_url )} className="bg-green-700 cursor-pointer enabled:hover:bg-green-900 text-white font-bold py-2 px-4 rounded disabled:opacity-50 disabled:cursor-not-allowed">Test</button>
                    <button onClick={saveJellyfin} disabled={disabledJellyfinSave} className="bg-blue-700 cursor-pointer enabled:hover:bg-blue-900 text-white font-bold py-2 px-4 rounded disabled:opacity-50 disabled:cursor-not-allowed">Save</button>
                </div>
            </div>
            {jellyfinloading && (
                <ComponentLoader  name="Jellyfin Configuration"/>
            )}
            
        </div>

        <div className="relative">
            <div className="flex justify-between items-center mt-4 mb-4">
                <h2 className="text-l font-bold text-zinc-100">Plex Configuration</h2>
                <OptionType mb4={false} typeKey="plex_installed" value={plexConfig?.plex_installed || false} type="<boolean>" onChange={(newValue) => setPlexConfig((prev) => ({ ...prev, "plex_installed": newValue }))} />
            </div>
            {plexConfig?.plex_installed && (
            <div className="relative pl-8 flex flex-col">
                <OptionType typeKey="plex_selection" value={plexConfig?.plex_selection || "local"} type="<dropdown>" options={[{key: "local", value: "Local"}, {key: "remote", value: "Remote" }] } onChange={async (newValue) => {await onUpdatePlexConfig(newValue); setPlexConfig((prev) => ({ ...prev, "plex_selection": newValue } ))}} />
                {plexConfig["plex_selection"] === "local" && (
                <>
                    <OptionType typeKey="plex_http_protocol" value={plexConfig["plex_http_protocol"] || ""} type="<dropdown>" options={[{key: "http", value: "HTTP"}, {key: "https", value: "HTTPS" }] } onChange={(newValue) => {onUpdatePlexProtocol(newValue); setPlexConfig((prev) => ({ ...prev, "plex_http_protocol": newValue }))}} />
                    <OptionType asNumber={true} typeKey="plex_url_port" value={plexConfig["plex_url_port"] || ""} type="<string>" onChange={async (newValue) => {await onUpdatePlexPort(newValue); setPlexConfig((prev) => ({ ...prev, "plex_url_port": parseInt(newValue) }))}} />
                </>
                )}
                <OptionType disabled={plexConfig["plex_selection"] !== "remote"} typeKey="plex_url" value={plexConfig["plex_url"] || ""} type="<string>" onChange={(newValue) => setPlexConfig((prev) => ({ ...prev, "plex_url": newValue }))} />
                <OptionType typeKey="plex_api_key" asPassword value={plexApiKey || ""} type="<string>" onChange={(newValue) => setPlexApiKey(newValue)} />
                {(plexApiKey.trim() != "" || plexHasApiKey) && (
                    <div className="mb-4 flex min-w-0 items-center justify-end gap-4">
                        {plexApiKey.trim() != "" && (
                        <span className="text-sm text-zinc-400">
                            API Key will be updated after saving the configuration.
                        </span>
                        )}
                        {plexHasApiKey && (
                        <div className="flex items-center gap-1">
                            <span className="text-sm text-green-600">
                            API Key set
                            </span>
                            <img src={ `${basepath}/check.svg` } className="w-4 h-4 ml-1" alt="API Key Set" />
                        </div>
                        )}
                    </div>
                )}
            </div>
            )}
            <div className="flex justify-end">
                <div className="flex gap-2">
                    <button onClick={testPlexConfig} disabled={plexloading || !plexConfig?.plex_installed || ( plexConfig?.plex_selection === "local" && (!plexConfig?.plex_url || !plexConfig?.plex_url_port) ) || ( plexConfig?.plex_selection === "remote" && !plexConfig?.plex_rest_api_url )} className="bg-green-700 cursor-pointer enabled:hover:bg-green-900 text-white font-bold py-2 px-4 rounded disabled:opacity-50 disabled:cursor-not-allowed">Test</button>
                    <button onClick={savePlex} disabled={disabledPlexSave} className="bg-blue-700 cursor-pointer enabled:hover:bg-blue-900 text-white font-bold py-2 px-4 rounded disabled:opacity-50 disabled:cursor-not-allowed">Save</button>
                </div>
            </div>
            {plexloading && (
                <ComponentLoader name="Plex Configuration"/>
            )}
            
        </div>
    {manageJellyfinUsers && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-5 backdrop-blur-sm" onClick={() => setManageJellyfinUsers(false)}>
            <div className="bg-zinc-900 p-3 rounded-lg w-[calc(100vw-2.5rem)] sm:w-3/4 max-w-3xl max-h-[calc(100vh-2.5rem)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-between items-center mb-4">
                    <h2 className="text-xl font-bold">Manage Jellyfin Users</h2>
                    <button 
                        onClick={() => setManageJellyfinUsers(false)}
                        className="text-zinc-400 hover:text-white font-bold cursor-pointer text-sm"
                    >
                        ✕
                    </button>
                </div>
                
                <UsersComponent GetUsers={getJellyfinUsers} DeleteUser={DeleteJellyfinUser} AddUser={AddJellyfinUser} EditUser={EditJellyfinUser} origin={UsersOrigin.Jellyfin} /> 
            </div>
        </div>
    )}
    </div>
    );
}