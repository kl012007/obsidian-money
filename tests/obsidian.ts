// Stands in for Obsidian. The tested files hardly use it, but some import something that does.
let language = "en";
export const getLanguage = (): string => language;
export const setLanguage = (to: string): void => void (language = to);
