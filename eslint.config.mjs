import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
    {
        ignores: ["build/", "node_modules/", "patches/"]
    },
    js.configs.recommended,
    ...tseslint.configs.recommended.map((cfg) => ({
        ...cfg,
        files: ["**/*.ts", "**/*.d.ts"]
    })),
    {
        files: ["**/*.ts", "**/*.d.ts"],
        rules: {
            "@typescript-eslint/no-explicit-any": "warn",
            "@typescript-eslint/no-unused-vars": [
                "error",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                    caughtErrors: "all",
                    caughtErrorsIgnorePattern: "^_"
                }
            ]
        }
    },
    {
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: {
                ...globals.browser,
                ...globals.webextensions,
                ...globals.es2021
            }
        },
        rules: {
            "no-control-regex": "off",
            "no-restricted-syntax": [
                "error",
                {
                    selector: "ImportNamespaceSpecifier",
                    message:
                        "Wildcard imports (import * as ...) are not allowed. Use named or default imports instead."
                }
            ],
            "no-unused-vars": [
                "error",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                    caughtErrors: "all",
                    caughtErrorsIgnorePattern: "^_"
                }
            ],
            eqeqeq: ["error", "always", { null: "ignore" }],
            "no-eval": "error",
            "no-implied-eval": "error",
            "no-caller": "error",
            "no-extend-native": "error",
            "no-extra-bind": "error",
            "no-floating-decimal": "error",
            "no-iterator": "error",
            "no-lone-blocks": "error",
            "no-multi-str": "error",
            "no-new-wrappers": "error",
            "no-octal-escape": "error",
            "no-proto": "error",
            "no-return-assign": ["error", "except-parens"],
            "no-self-compare": "error",
            "no-sequences": "error",
            "no-throw-literal": "error",
            "no-unneeded-ternary": "error",
            "no-useless-call": "error",
            "no-useless-concat": "error",
            "no-useless-return": "error",
            "no-with": "error",
            radix: "error",
            "prefer-promise-reject-errors": "error",
            "no-empty": ["error", { allowEmptyCatch: false }]
        }
    },
    {
        files: [
            "src/content/async_request.js",
            "src/content/main_world.js",
            "src/options/options-init.js",
            "src/options/ace-mode-regex.js"
        ],
        languageOptions: {
            sourceType: "script"
        }
    },
    {
        files: ["src/content/async_request.js"],
        rules: {
            "no-extend-native": "off",
            "no-redeclare": "off",
            "no-unused-vars": "off"
        }
    },
    {
        files: ["src/content/video.ts"],
        languageOptions: {
            globals: {
                videojs: "readonly"
            }
        }
    },
    {
        files: ["src/options/SieveUI.ts", "src/options/ace-mode-regex.js"],
        languageOptions: {
            globals: {
                ace: "readonly"
            }
        }
    },
    {
        files: ["src/background/**/*.ts"],
        languageOptions: {
            globals: {
                ...globals.serviceworker
            }
        }
    },
    {
        files: ["build.mjs", "eslint.config.mjs", "test/**/*.mjs"],
        languageOptions: {
            globals: {
                ...globals.node
            }
        }
    }
];
