"use client";

import { getApiUrl } from "./RestApiConfig";

let apiUrlPromise: Promise<string> | undefined;

function getApiUrlPromise() {
  if (typeof window === "undefined") {
    return Promise.resolve("");
  }
  apiUrlPromise ??= getApiUrl(window.location.hostname);
  return apiUrlPromise;
}

export const API_URL: PromiseLike<string> = {
  then(onfulfilled, onrejected) {
    return getApiUrlPromise().then(onfulfilled, onrejected);
  },
};

export function refreshApiUrl() {
  if (typeof window === "undefined") {
    throw new Error("The API URL can only be refreshed in the browser");
  }
  apiUrlPromise = getApiUrl(window.location.hostname);
  return apiUrlPromise;
}
