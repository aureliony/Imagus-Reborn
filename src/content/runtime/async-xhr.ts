"use strict";

type XhrCallback = (() => unknown) | null | undefined;

export function createAsyncXhrClass(win: Pick<typeof globalThis, "XMLHttpRequest">) {
    return class AsyncXMLHttpRequest {
        #xhr: XMLHttpRequest;
        #onerrorCb: ((err: unknown) => unknown) | null | undefined;
        #onloadCb: XhrCallback;
        #onloadendCb: XhrCallback;

        constructor() {
            this.#xhr = new win.XMLHttpRequest();
        }

        open(
            method: string,
            url: string | URL,
            _async?: boolean,
            user?: string | null,
            password?: string | null
        ) {
            this.#xhr.open(method, url, true, user, password);
        }

        setRequestHeader(header: string, value: string) {
            this.#xhr.setRequestHeader(header, value);
        }

        async send(data?: Document | XMLHttpRequestBodyInit | null) {
            try {
                await new Promise<unknown>((resolve, reject) => {
                    this.#xhr.onloadend = resolve;
                    this.#xhr.onerror = reject;
                    this.#xhr.onabort = reject;
                    this.#xhr.ontimeout = reject;
                    this.#xhr.send(data);
                });
                await this.#onloadCb?.();
            } catch (error) {
                console.error("Imagus XMLHttpRequest:", error);
                try {
                    await this.#onerrorCb?.(error);
                } catch (cbError) {
                    console.error("Imagus XMLHttpRequest:", cbError);
                }
            } finally {
                await this.#onloadendCb?.();
            }
            this.#onerrorCb = this.#onloadCb = this.#onloadendCb = undefined;
        }

        set onerror(callback: ((err: unknown) => unknown) | null | undefined) {
            this.#onerrorCb = callback;
        }
        set onload(callback: XhrCallback) {
            this.#onloadCb = callback;
        }
        set onloadend(callback: XhrCallback) {
            this.#onloadendCb = callback;
        }

        set timeout(value: number) {
            this.#xhr.timeout = value;
        }
        set withCredentials(value: boolean) {
            this.#xhr.withCredentials = value;
        }

        get status() {
            return this.#xhr.status;
        }
        get statusText() {
            return this.#xhr.statusText;
        }
        get readyState() {
            return this.#xhr.readyState;
        }
        get response() {
            return this.#xhr.response;
        }
        get responseType() {
            return this.#xhr.responseType;
        }
        set responseType(value: XMLHttpRequestResponseType) {
            this.#xhr.responseType = value;
        }
        get responseText() {
            return this.#xhr.responseText;
        }
        get responseXML() {
            return this.#xhr.responseXML;
        }
    };
}

export async function mapAsync<T, R>(
    items: readonly T[],
    callback: (item: T, index: number, list: readonly T[]) => Promise<R> | R
): Promise<R[]> {
    return Promise.all(items.map(callback));
}

export async function forEachAsync<T>(
    items: readonly T[],
    callback: (item: T, index: number, list: readonly T[]) => Promise<unknown> | unknown
): Promise<void> {
    await Promise.all(items.map(callback));
}
