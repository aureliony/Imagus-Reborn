export type MutableGlobals = Record<string, unknown> & {
    window?: unknown;
    chrome?: unknown;
    navigator?: unknown;
    alert?: unknown;
    prompt?: unknown;
    XMLSerializer?: unknown;
    Element?: unknown;
};

export const testGlobals = globalThis as unknown as MutableGlobals;
