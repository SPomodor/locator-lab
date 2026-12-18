// Firefox exposes the Promise-based browser namespace; Chromium uses chrome.
export const extensionAPI = globalThis.browser ?? globalThis.chrome;
