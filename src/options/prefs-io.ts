"use strict";

export interface GrantRecord {
    op: string;
    txt?: string;
    rules?: string;
    opts?: string;
    url?: string;
}

const rgxNewLine = /[\r\n]+/;
const rgxGrant = /^(?:(;.+)|([!~]{1,2}):(.+))/;

/**
 * Pure serialization/parsing helpers for options textareas (zero DOM/chrome dependencies).
 */
export function formatSendToHosts(hosts: string[][]): string {
    return hosts.map((pair) => pair.join("|")).join("\n");
}

export function parseSendToHosts(text: string): string[][] {
    const lines = text.trim().split(rgxNewLine);
    const list: string[][] = [];
    for (let index = 0; index < lines.length; ++index) {
        const pair = lines[index].split("|");
        if (pair.length === 2) list.push(pair);
    }
    return list;
}

export function formatGrantEntries(entries: GrantRecord[]): string {
    return entries
        .map((grant) =>
            grant.op === ";"
                ? ";" + grant.txt
                : grant.op + (grant.rules || grant.opts || "") + ":" + grant.url
        )
        .join("\n");
}

export function parseGrantEntries(text: string): GrantRecord[] {
    if (text === "") return [];
    const lines = text.trim().split(rgxNewLine);
    const parsed: GrantRecord[] = [];
    for (let index = 0; index < lines.length; ++index) {
        const match = rgxGrant.exec(lines[index].trim());
        if (!match) continue;
        if (match[1]) {
            const txt = match[1].trim();
            parsed.push({ op: ";", txt: txt.slice(1) });
        } else {
            const url = match[3].trim();
            if (match[2].length === 2) {
                // Validate regex syntax; allow SyntaxError to propagate to save UI.
                new RegExp(url, "i");
            }
            parsed.push({ op: match[2], url });
        }
    }
    return parsed;
}
