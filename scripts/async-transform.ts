import { parse } from "acorn";
import { generate } from "astring";

const MAP_ASYNC_HELPER = "__imagusMapAsync";
const FOREACH_ASYNC_HELPER = "__imagusForEachAsync";
const MAX_PASSES = 20;

interface AstNode {
    type: string;
    async?: boolean;
    computed?: boolean;
    name?: string;
    id?: AstNode | null;
    callee?: AstNode;
    object?: AstNode;
    property?: AstNode;
    arguments?: AstNode[];
    [key: string]: unknown;
}

const PARSE_OPTIONS = {
    ecmaVersion: "latest" as const,
    sourceType: "module" as const,
    allowAwaitOutsideFunction: true,
    allowReturnOutsideFunction: true
};

function isFunctionNode(node: AstNode): boolean {
    return (
        node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression"
    );
}

function isNodeAwaited(parent: AstNode | null, grandparent: AstNode | null): boolean {
    return (
        parent?.type === "AwaitExpression" ||
        (parent?.type === "ChainExpression" && grandparent?.type === "AwaitExpression")
    );
}

function wrapAwait(expr: AstNode): AstNode {
    return {
        type: "AwaitExpression",
        argument: expr
    };
}

function recordAsyncFunctionName(
    fn: AstNode,
    parent: AstNode | null,
    asyncFuncNames: Set<string>
): void {
    if (fn.id?.name) {
        asyncFuncNames.add(fn.id.name);
    } else if (
        parent?.type === "VariableDeclarator" &&
        parent.id?.type === "Identifier" &&
        parent.id.name
    ) {
        asyncFuncNames.add(parent.id.name);
    }
}

/**
 * Transforms synchronous-XHR sieve JS into valid async/await code via AST mutation
 * and `astring` code generation, eliminating string-offset and ASI hazards.
 */
export function transformToAsync(code: string): string {
    const ast = parse(code, PARSE_OPTIONS) as unknown as AstNode;
    const asyncFuncNames = new Set<string>();
    const asyncFuncs = new Set<AstNode>();

    const makeEnclosingAsync = (fn: AstNode | null, fnParent: AstNode | null): boolean => {
        if (!fn) return false;
        let changed = false;
        if (!fn.async) {
            fn.async = true;
            changed = true;
        }
        if (!asyncFuncs.has(fn)) {
            asyncFuncs.add(fn);
            recordAsyncFunctionName(fn, fnParent, asyncFuncNames);
            changed = true;
        }
        return changed;
    };

    const replaceInParent = (
        parent: AstNode | null,
        key: string | null,
        index: number | null,
        nextNode: AstNode
    ): boolean => {
        if (!parent || key === null) return false;
        if (index !== null) {
            const arr = parent[key];
            if (!Array.isArray(arr)) return false;
            arr[index] = nextNode;
            return true;
        }
        parent[key] = nextNode;
        return true;
    };

    let converged = false;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        let changed = false;

        const visit = (
            node: AstNode,
            parent: AstNode | null,
            grandparent: AstNode | null,
            key: string | null,
            index: number | null,
            enclosingFunc: AstNode | null,
            enclosingFuncParent: AstNode | null
        ): void => {
            const isFunc = isFunctionNode(node);
            if (isFunc && node.async && !asyncFuncs.has(node)) {
                asyncFuncs.add(node);
                recordAsyncFunctionName(node, parent, asyncFuncNames);
            }

            const nextFunc = isFunc ? node : enclosingFunc;
            const nextFuncParent = isFunc ? parent : enclosingFuncParent;

            // Recurse into children first so inner callbacks become async before
            // enclosing `.map()` / `.forEach()` calls are checked in the same pass.
            for (const prop of Object.keys(node)) {
                if (prop === "loc" || prop === "range") continue;
                const child = node[prop];
                if (Array.isArray(child)) {
                    for (let i = 0; i < child.length; i++) {
                        const item = child[i];
                        if (item && typeof item === "object" && "type" in item) {
                            visit(item as AstNode, node, parent, prop, i, nextFunc, nextFuncParent);
                        }
                    }
                } else if (child && typeof child === "object" && "type" in child) {
                    visit(child as AstNode, node, parent, prop, null, nextFunc, nextFuncParent);
                }
            }

            if (node.type !== "CallExpression" || !node.callee) return;

            // A. Convert `X.send(...)` (excluding `Port.send()`) to `await X.send(...)`.
            if (
                node.callee.type === "MemberExpression" &&
                !node.callee.computed &&
                node.callee.property?.name === "send" &&
                !(
                    node.callee.object?.type === "Identifier" && node.callee.object.name === "Port"
                ) &&
                !isNodeAwaited(parent, grandparent)
            ) {
                if (replaceInParent(parent, key, index, wrapAwait(node))) {
                    changed = true;
                    if (makeEnclosingAsync(enclosingFunc, enclosingFuncParent)) {
                        changed = true;
                    }
                }
                return;
            }

            // B. Rewrite `.map(asyncCb)` / `.forEach(asyncCb)` to injected helper calls.
            if (
                node.callee.type === "MemberExpression" &&
                !node.callee.computed &&
                node.callee.property?.name &&
                (node.callee.property.name === "map" || node.callee.property.name === "forEach")
            ) {
                const cb = node.arguments?.[0];
                const isAsyncCb =
                    (cb && isFunctionNode(cb) && (cb.async || asyncFuncs.has(cb))) ||
                    (cb &&
                        cb.type === "Identifier" &&
                        typeof cb.name === "string" &&
                        asyncFuncNames.has(cb.name));

                if (isAsyncCb && node.callee.object) {
                    const helperName =
                        node.callee.property.name === "map"
                            ? MAP_ASYNC_HELPER
                            : FOREACH_ASYNC_HELPER;
                    const helperCall: AstNode = {
                        type: "CallExpression",
                        callee: { type: "Identifier", name: helperName },
                        arguments: [node.callee.object, ...(node.arguments ?? [])],
                        optional: false
                    };
                    const replacement = isNodeAwaited(parent, grandparent)
                        ? helperCall
                        : wrapAwait(helperCall);
                    if (replaceInParent(parent, key, index, replacement)) {
                        changed = true;
                        if (!isNodeAwaited(parent, grandparent)) {
                            if (makeEnclosingAsync(enclosingFunc, enclosingFuncParent)) {
                                changed = true;
                            }
                        }
                    }
                    return;
                }
            }

            // C. Await calls to functions made async in earlier passes.
            if (
                node.callee.type === "Identifier" &&
                typeof node.callee.name === "string" &&
                asyncFuncNames.has(node.callee.name) &&
                !isNodeAwaited(parent, grandparent)
            ) {
                if (replaceInParent(parent, key, index, wrapAwait(node))) {
                    changed = true;
                    if (makeEnclosingAsync(enclosingFunc, enclosingFuncParent)) {
                        changed = true;
                    }
                }
            }
        };

        visit(ast, null, null, null, null, null, null);
        if (!changed) {
            converged = true;
            break;
        }
    }

    if (!converged) {
        throw new Error(`async-transform failed to converge after ${MAX_PASSES} passes`);
    }

    const output = generate(ast as unknown as Parameters<typeof generate>[0]);
    // Validate emitted JS round-trips cleanly through acorn.
    parse(output, PARSE_OPTIONS);
    return output;
}

function walkAst(node: AstNode, fn: (n: AstNode) => void): void {
    fn(node);
    for (const prop of Object.keys(node)) {
        if (prop === "loc" || prop === "range") continue;
        const child = node[prop];
        if (Array.isArray(child)) {
            for (const item of child) {
                if (item && typeof item === "object" && "type" in item) {
                    walkAst(item as AstNode, fn);
                }
            }
        } else if (child && typeof child === "object" && "type" in child) {
            walkAst(child as AstNode, fn);
        }
    }
}

export function needsAsyncTransform(code: string): boolean {
    if (!/\bXMLHttpRequest\b/.test(code)) return false;
    const ast = parse(code, PARSE_OPTIONS) as unknown as AstNode;
    let hasXhr = false;
    let hasThreeArgOpen = false;
    walkAst(ast, (node) => {
        if (node.type === "Identifier" && node.name === "XMLHttpRequest") {
            hasXhr = true;
        } else if (
            node.type === "CallExpression" &&
            node.callee?.type === "MemberExpression" &&
            !node.callee.computed &&
            node.callee.property?.name === "open" &&
            (node.arguments?.length ?? 0) >= 3
        ) {
            hasThreeArgOpen = true;
        }
    });
    return hasXhr && hasThreeArgOpen;
}
