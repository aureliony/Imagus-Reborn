import { parse } from "acorn";

interface AstNode {
    type: string;
    start: number;
    end: number;
    async?: boolean;
    method?: boolean;
    static?: boolean;
    computed?: boolean;
    name?: string;
    id?: AstNode | null;
    key?: AstNode;
    callee?: AstNode;
    object?: AstNode;
    property?: AstNode;
    arguments?: AstNode[];
    _insertAsyncAt?: number;
    _varName?: string;
    [key: string]: unknown;
}

export function transformToAsync(code: string): string {
    const asyncFuncNames = new Set<string>();
    let transformed = code;
    let changed = true;
    let iterations = 0;

    function wrapAwait(expr: string, parent: AstNode | null): string {
        // Avoid leading `(` on statement-level awaits so ASI still terminates the previous line.
        return parent?.type === "ExpressionStatement" ? `await ${expr}` : `(await ${expr})`;
    }

    function isNodeAwaited(parent: AstNode | null, grandparent: AstNode | null): boolean {
        return (
            parent?.type === "AwaitExpression" ||
            (parent?.type === "ChainExpression" && grandparent?.type === "AwaitExpression")
        );
    }

    // Helper: walk AST nodes keeping track of parent, grandparent, and closest enclosing function
    function walk(
        node: AstNode | null | undefined,
        visitor: (
            node: AstNode,
            parent: AstNode | null,
            grandparent: AstNode | null,
            currentFunc: AstNode | null
        ) => void,
        parent: AstNode | null = null,
        grandparent: AstNode | null = null,
        currentFunc: AstNode | null = null
    ): void {
        if (!node || typeof node !== "object") return;

        const isFunc =
            node.type === "FunctionDeclaration" ||
            node.type === "FunctionExpression" ||
            node.type === "ArrowFunctionExpression";

        // If this node is a function, it becomes the enclosing function for its children
        if (isFunc) {
            if (parent?.type === "Property" && parent.method) {
                node._insertAsyncAt = parent.start;
            } else if (parent?.type === "MethodDefinition") {
                node._insertAsyncAt = parent.static
                    ? parent.computed
                        ? transformed.lastIndexOf("[", parent.key!.start)
                        : parent.key!.start
                    : parent.start;
            } else {
                node._insertAsyncAt = node.start;
            }
        }
        const enclosing = isFunc ? node : currentFunc;

        visitor(node, parent, grandparent, currentFunc);

        for (const key of Object.keys(node)) {
            if (key === "parent") continue;
            const child = node[key];
            if (Array.isArray(child)) {
                for (const c of child) {
                    if (c && typeof c === "object" && "type" in c) {
                        walk(c as AstNode, visitor, node, parent, enclosing);
                    }
                }
            } else if (child && typeof child === "object" && "type" in child) {
                walk(child as AstNode, visitor, node, parent, enclosing);
            }
        }
    }

    while (changed && iterations++ < 20) {
        changed = false;

        // 1. Parse AST with Acorn
        const ast = parse(transformed, {
            ecmaVersion: "latest",
            sourceType: "module",
            allowAwaitOutsideFunction: true,
            allowReturnOutsideFunction: true,
            ranges: true
        }) as unknown as AstNode;

        // Collect string edits: [{ start, end, replacement }]
        const edits: Array<{ start: number; end: number; replacement: string }> = [];
        const funcsToMakeAsync = new Set<AstNode>();

        // Helper: when introducing an `await`, ensure the enclosing function is made async in this same pass
        function makeEnclosingAsync(enclosingFunc: AstNode | null): void {
            if (enclosingFunc && !enclosingFunc.async && !funcsToMakeAsync.has(enclosingFunc)) {
                funcsToMakeAsync.add(enclosingFunc);

                // Insert `async ` before the function (or method name for shorthand/class methods)
                const insertAt = enclosingFunc._insertAsyncAt ?? enclosingFunc.start;
                edits.push({
                    start: insertAt,
                    end: insertAt,
                    replacement: "async "
                });

                // Record name so callers can be awaited in the next iteration
                if (enclosingFunc.id?.name) {
                    asyncFuncNames.add(enclosingFunc.id.name);
                } else if (enclosingFunc._varName) {
                    asyncFuncNames.add(enclosingFunc._varName);
                }
            }
        }

        // 2. Walk AST to find targets
        walk(ast, (node, parent, grandparent, enclosingFunc) => {
            // Track variable names assigned to anonymous functions for caller detection: const foo = () => {}
            if (
                parent?.type === "VariableDeclarator" &&
                parent.id?.type === "Identifier" &&
                parent.id.name &&
                (node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression")
            ) {
                node._varName = parent.id.name;
            }

            // A. Convert `X.send(...)` to `(await X.send(...))`, exclude Port.send()
            if (
                node.type === "CallExpression" &&
                node.callee?.type === "MemberExpression" &&
                !node.callee.computed &&
                node.callee.property?.name === "send" &&
                !(
                    node.callee.object?.type === "Identifier" && node.callee.object.name === "Port"
                ) &&
                !isNodeAwaited(parent, grandparent)
            ) {
                edits.push({
                    start: node.start,
                    end: node.end,
                    replacement: wrapAwait(transformed.slice(node.start, node.end), parent)
                });
                makeEnclosingAsync(enclosingFunc);
                return;
            }

            // B. Convert .map() and .forEach() with async callbacks to (await .mapAsync()) / (await .forEachAsync())
            if (
                node.type === "CallExpression" &&
                node.callee?.type === "MemberExpression" &&
                !node.callee.computed &&
                node.callee.property?.name &&
                ["map", "forEach"].includes(node.callee.property.name)
            ) {
                const arg = node.arguments?.[0];
                const isAsyncCallback =
                    (arg &&
                        (arg.type === "ArrowFunctionExpression" ||
                            arg.type === "FunctionExpression") &&
                        (arg.async || funcsToMakeAsync.has(arg))) ||
                    (arg && arg.type === "Identifier" && arg.name && asyncFuncNames.has(arg.name));

                if (isAsyncCallback) {
                    const method = node.callee.property.name;
                    const methodStart = node.callee.property.start;
                    const methodEnd = node.callee.property.end;

                    if (isNodeAwaited(parent, grandparent)) {
                        edits.push({
                            start: methodStart,
                            end: methodEnd,
                            replacement: `${method}Async`
                        });
                    } else {
                        const newCall =
                            transformed.slice(node.start, methodStart) +
                            `${method}Async` +
                            transformed.slice(methodEnd, node.end);
                        edits.push({
                            start: node.start,
                            end: node.end,
                            replacement: wrapAwait(newCall, parent)
                        });
                    }
                    makeEnclosingAsync(enclosingFunc);
                    return;
                }
            }

            // C. Convert calls to known async functions to `(await func(...))`
            if (
                node.type === "CallExpression" &&
                node.callee?.type === "Identifier" &&
                node.callee.name &&
                asyncFuncNames.has(node.callee.name) &&
                !isNodeAwaited(parent, grandparent)
            ) {
                edits.push({
                    start: node.start,
                    end: node.end,
                    replacement: wrapAwait(transformed.slice(node.start, node.end), parent)
                });
                makeEnclosingAsync(enclosingFunc);
            }
        });

        // 3. Apply edits from back-to-front so offsets don't shift
        if (edits.length > 0) {
            edits.sort((a, b) => b.start - a.start);
            // Deduplicate overlapping edits if any
            let lastStart = Infinity;
            for (const edit of edits) {
                if (edit.end <= lastStart) {
                    transformed =
                        transformed.slice(0, edit.start) +
                        edit.replacement +
                        transformed.slice(edit.end);
                    lastStart = edit.start;
                    changed = true;
                }
            }
        }
    }

    return transformed;
}
