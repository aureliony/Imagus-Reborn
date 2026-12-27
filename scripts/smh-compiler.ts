"use strict";

export type DnrResourceType =
    | "main_frame"
    | "xmlhttprequest"
    | "image"
    | "media"
    | "sub_frame"
    | "other";

export type DnrHeaderOperation = "set" | "remove";

export interface DnrModifyHeaderInfo {
    header: string;
    operation: DnrHeaderOperation;
    value?: string;
}

export interface DnrModifyHeadersRule {
    id: number;
    priority: number;
    action: {
        type: "modifyHeaders";
        requestHeaders?: DnrModifyHeaderInfo[];
        responseHeaders?: DnrModifyHeaderInfo[];
    };
    condition: {
        urlFilter: string;
        resourceTypes: DnrResourceType[];
    };
}

export interface RawSmhHeaderEntry {
    url_contains: string;
    action: string;
    header_name: string;
    header_value: string;
    comment?: string;
    apply_on: string;
    status: string;
}

export interface RawSmhConfig {
    format_version: string;
    target_page?: string;
    headers: RawSmhHeaderEntry[];
    debug_mode?: boolean;
    show_comments?: boolean;
    use_url_contains: boolean;
}

export interface SmhTargetMapping {
    urlFilters: string[];
    resourceTypes: DnrResourceType[];
    warning?: string;
}

export interface SmhMappings {
    droppedDeadPatterns?: string[];
    orphanedFragmentTags?: string[];
    deferredFragmentTags?: string[];
    streamPatterns?: string[];
    fragmentMappings?: Record<string, SmhTargetMapping>;
    patternOverrides?: Record<string, SmhTargetMapping>;
}

export interface SmhCompileReport {
    input: number;
    skippedDisabled: number;
    cspEntries: number;
    droppedDead: number;
    droppedOrphanedFragments: number;
    deferredFragments: number;
    mappedFragments: number;
    dedupedHeaders: number;
    outputRules: number;
    warnings: string[];
}

export interface SmhCompileResult {
    rules: DnrModifyHeadersRule[];
    report: SmhCompileReport;
}

const DEFAULT_RESOURCE_TYPES: DnrResourceType[] = [
    "xmlhttprequest",
    "image",
    "media",
    "sub_frame",
    "other"
];

const STREAM_RESOURCE_TYPES: DnrResourceType[] = ["xmlhttprequest", "media", "other"];

const DOCUMENT_RESOURCE_TYPES: DnrResourceType[] = ["main_frame", "sub_frame"];

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const NON_ASCII_RE = /[^\x20-\x7e]/;

interface RuleBucket {
    urlFilter: string;
    resourceTypes: DnrResourceType[];
    priority: number;
    requestHeaders: Map<string, DnrModifyHeaderInfo>;
    responseHeaders: Map<string, DnrModifyHeaderInfo>;
}

function validateUrlFilter(urlFilter: string, label: string): void {
    if (!urlFilter) {
        throw new Error(`SMH rule "${label}" produced an empty urlFilter`);
    }
    if (urlFilter.includes("#")) {
        throw new Error(`SMH rule "${label}" contains unmapped URL fragment: ${urlFilter}`);
    }
    if (urlFilter.startsWith("||*")) {
        throw new Error(`SMH rule "${label}" uses invalid DNR prefix "||*": ${urlFilter}`);
    }
    if (NON_ASCII_RE.test(urlFilter)) {
        throw new Error(`SMH rule "${label}" contains non-ASCII urlFilter: ${urlFilter}`);
    }
}

function mapHeaderInfo(
    header: string,
    action: string,
    rawValue: string,
    label: string
): DnrModifyHeaderInfo {
    if (!HEADER_NAME_RE.test(header)) {
        throw new Error(`SMH rule "${label}" has invalid header name: ${JSON.stringify(header)}`);
    }
    const value = rawValue.trim();
    if (CONTROL_CHAR_RE.test(value)) {
        throw new Error(`SMH rule "${label}" has control characters in header value`);
    }

    if (action === "delete") {
        return { header, operation: "remove" };
    }
    if (action !== "modify" && action !== "add") {
        throw new Error(`SMH rule "${label}" has unsupported action: ${JSON.stringify(action)}`);
    }
    if (!value) {
        throw new Error(`SMH rule "${label}" has empty header value for "${action}"`);
    }

    // Matches upstream SimpleModifyHeaders MV3: both `add` and `modify` map to `set`.
    return { header, operation: "set", value };
}

function computePriority(urlFilter: string): number {
    return 1 + urlFilter.length + (urlFilter.includes("?") ? 100 : 0);
}

function buildStreamRegex(patterns?: string[]): RegExp | null {
    if (!patterns?.length) return null;
    return new RegExp(patterns.map((p) => `(?:${p})`).join("|"), "i");
}

function headersEqual(a: DnrModifyHeaderInfo, b: DnrModifyHeaderInfo): boolean {
    return a.header === b.header && a.operation === b.operation && a.value === b.value;
}

/**
 * Compiles a Simple Modify Headers v1.2 JSON config into validated MV3
 * `declarativeNetRequest` `modifyHeaders` rules aligned with upstream SMH v1.9.0.
 *
 * Site-specific fragment mappings, overrides, and stream patterns are supplied
 * externally via `mappings` (e.g. `Imagus-Sieve-RuBoard/smh-mappings.json`).
 */
export function compileSmhRules(
    rawConfig: RawSmhConfig,
    mappings: SmhMappings = {}
): SmhCompileResult {
    if (!rawConfig || typeof rawConfig !== "object") {
        throw new Error("SMH config must be a JSON object");
    }
    if (rawConfig.format_version !== "1.2") {
        throw new Error(
            `Unsupported SMH format_version: ${JSON.stringify(rawConfig.format_version)} (expected "1.2")`
        );
    }
    if (rawConfig.use_url_contains !== true) {
        throw new Error("SMH config must have use_url_contains: true");
    }
    if (!Array.isArray(rawConfig.headers)) {
        throw new Error("SMH config headers must be an array");
    }

    const droppedDeadPatterns = new Set(mappings.droppedDeadPatterns ?? []);
    const orphanedFragmentTags = new Set(mappings.orphanedFragmentTags ?? []);
    const deferredFragmentTags = new Set(mappings.deferredFragmentTags ?? []);
    const fragmentMappings = mappings.fragmentMappings ?? {};
    const patternOverrides = mappings.patternOverrides ?? {};
    const streamRegex = buildStreamRegex(mappings.streamPatterns);

    const inferResourceTypes = (urlFilter: string): DnrResourceType[] =>
        streamRegex?.test(urlFilter) ? STREAM_RESOURCE_TYPES : DEFAULT_RESOURCE_TYPES;

    const report: SmhCompileReport = {
        input: rawConfig.headers.length,
        skippedDisabled: 0,
        cspEntries: 0,
        droppedDead: 0,
        droppedOrphanedFragments: 0,
        deferredFragments: 0,
        mappedFragments: 0,
        dedupedHeaders: 0,
        outputRules: 0,
        warnings: []
    };

    const buckets = new Map<string, RuleBucket>();

    const addHeaderToTarget = (
        urlFilter: string,
        resourceTypes: DnrResourceType[],
        applyOn: "req" | "res",
        info: DnrModifyHeaderInfo,
        label: string
    ) => {
        validateUrlFilter(urlFilter, label);
        const key = `${urlFilter}\0${resourceTypes.join(",")}`;
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = {
                urlFilter,
                resourceTypes: [...resourceTypes],
                priority: computePriority(urlFilter),
                requestHeaders: new Map(),
                responseHeaders: new Map()
            };
            buckets.set(key, bucket);
        }

        const targetMap = applyOn === "req" ? bucket.requestHeaders : bucket.responseHeaders;
        const existing = targetMap.get(info.header);
        if (existing) {
            if (headersEqual(existing, info)) {
                report.dedupedHeaders++;
                return;
            }
            throw new Error(
                `Conflicting SMH header mutation for "${label}" (${applyOn} ${urlFilter} ${info.header}): ${JSON.stringify(existing)} vs ${JSON.stringify(info)}`
            );
        }
        targetMap.set(info.header, info);
    };

    for (let idx = 0; idx < rawConfig.headers.length; idx++) {
        const entry = rawConfig.headers[idx];
        const label = entry.comment?.trim() || `entry#${idx}`;

        if (entry.status !== "on") {
            report.skippedDisabled++;
            continue;
        }

        const headerName = String(entry.header_name ?? "")
            .trim()
            .toLowerCase();
        if (!headerName) {
            throw new Error(`SMH rule "${label}" has empty header_name`);
        }

        const isCsp = headerName === "content-security-policy";
        if (isCsp) {
            report.cspEntries++;
        }

        const applyOn = entry.apply_on;
        if (applyOn !== "req" && applyOn !== "res") {
            throw new Error(`SMH rule "${label}" has invalid apply_on: ${JSON.stringify(applyOn)}`);
        }

        const rawUrl = String(entry.url_contains ?? "").trim();
        if (!rawUrl) {
            throw new Error(`SMH rule "${label}" has empty url_contains`);
        }

        const headerInfo = mapHeaderInfo(
            headerName,
            String(entry.action ?? "").trim(),
            String(entry.header_value ?? ""),
            label
        );

        if (rawUrl.includes("#")) {
            if (orphanedFragmentTags.has(rawUrl)) {
                report.droppedOrphanedFragments++;
                continue;
            }
            if (deferredFragmentTags.has(rawUrl)) {
                report.deferredFragments++;
                continue;
            }
            const mapping = fragmentMappings[rawUrl];
            if (!mapping) {
                throw new Error(
                    `SMH rule "${label}" uses unknown #fragment tag "${rawUrl}" — add it to fragmentMappings, deferredFragmentTags, or orphanedFragmentTags`
                );
            }
            report.mappedFragments++;
            if (mapping.warning) {
                report.warnings.push(`SMH rule "${label}" (${rawUrl}): ${mapping.warning}`);
            }
            for (const urlFilter of mapping.urlFilters) {
                addHeaderToTarget(urlFilter, mapping.resourceTypes, applyOn, headerInfo, label);
            }
            continue;
        }

        const parts = rawUrl.split(";");
        for (const rawPart of parts) {
            const part = rawPart.trim();
            if (!part) {
                throw new Error(`SMH rule "${label}" has empty segment in url_contains: ${rawUrl}`);
            }
            if (droppedDeadPatterns.has(part)) {
                report.droppedDead++;
                continue;
            }

            const override = patternOverrides[part];
            if (isCsp) {
                addHeaderToTarget(part, DOCUMENT_RESOURCE_TYPES, applyOn, headerInfo, label);
            } else if (override) {
                for (const urlFilter of override.urlFilters) {
                    addHeaderToTarget(
                        urlFilter,
                        override.resourceTypes,
                        applyOn,
                        headerInfo,
                        label
                    );
                }
            } else {
                addHeaderToTarget(part, inferResourceTypes(part), applyOn, headerInfo, label);
            }
        }
    }

    const sortedBuckets = [...buckets.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, bucket]) => bucket);

    const rules: DnrModifyHeadersRule[] = sortedBuckets.map((bucket, index) => {
        const requestHeaders = [...bucket.requestHeaders.values()].sort((a, b) =>
            a.header.localeCompare(b.header)
        );
        const responseHeaders = [...bucket.responseHeaders.values()].sort((a, b) =>
            a.header.localeCompare(b.header)
        );
        return {
            id: index + 1,
            priority: bucket.priority,
            action: {
                type: "modifyHeaders",
                ...(requestHeaders.length ? { requestHeaders } : {}),
                ...(responseHeaders.length ? { responseHeaders } : {})
            },
            condition: {
                urlFilter: bucket.urlFilter,
                resourceTypes: bucket.resourceTypes
            }
        };
    });

    report.outputRules = rules.length;
    return { rules, report };
}
