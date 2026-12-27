interface AceOop {
    inherits(ctor: unknown, superCtor: unknown): void;
}

interface AceHighlightRule {
    token?: string;
    defaultToken?: string;
    regex?: string | RegExp;
    next?: string;
}

interface RegexHighlightRulesInstance {
    $rules: Record<string, AceHighlightRule[]>;
    normalizeRules(): void;
}

interface ModePrototype {
    $id: string;
}

interface ModeInstance {
    HighlightRules: unknown;
    $behaviour: unknown;
}

type AceCtor = new (...args: unknown[]) => unknown;

ace.define(
    "ace/mode/regex_highlight_rules",
    ["require", "exports", "module", "ace/lib/oop", "ace/mode/text_highlight_rules"],
    function (require, exports, _module) {
        "use strict";
        const oop = require("../lib/oop") as unknown as AceOop;
        const TextHighlightRules = require("./text_highlight_rules").TextHighlightRules;
        const RegexHighlightRules = function (
            this: RegexHighlightRulesInstance,
            _options?: unknown
        ) {
            this.$rules = {
                start: [
                    {
                        token: "string.regexp",
                        regex: "^",
                        next: "regex"
                    }
                ],
                regex: [
                    {
                        token: "keyword",
                        regex: "\\\\(?:u[\\da-fA-F]{4}|x[\\da-fA-F]{2}|.)"
                    },
                    {
                        token: "invalid",
                        regex: /\{\d+\b,?\d*\}[+*]|[+*$^?][+*]|[$^][?]|\?{3,}/
                    },
                    {
                        token: "variable.language",
                        regex: /\(\?[:=!]|\)|\{\d+\b,?\d*\}|[+*]\?|[()$^+*?.]/
                    },
                    {
                        token: "constant.language.delimiter",
                        regex: /\|/
                    },
                    {
                        token: "constant.language.escape",
                        regex: /\[\^?/,
                        next: "regex_character_class"
                    },
                    {
                        defaultToken: "string.regexp"
                    }
                ],
                regex_character_class: [
                    {
                        token: "regexp.charclass.keyword.operator",
                        regex: "\\\\(?:u[\\da-fA-F]{4}|x[\\da-fA-F]{2}|.)"
                    },
                    {
                        token: "constant.language.escape",
                        regex: "]",
                        next: "regex"
                    },
                    {
                        token: "constant.language.escape",
                        regex: "-"
                    },
                    {
                        defaultToken: "string.regexp.charachterclass"
                    }
                ]
            };
            this.normalizeRules();
        };
        oop.inherits(RegexHighlightRules, TextHighlightRules);
        exports.RegexHighlightRules = RegexHighlightRules;
    }
);

ace.define(
    "ace/mode/regex",
    [
        "require",
        "exports",
        "module",
        "ace/lib/oop",
        "ace/mode/text",
        "ace/mode/regex_highlight_rules",
        "ace/mode/behaviour/cstyle"
    ],
    function (require, exports, _module) {
        "use strict";
        const oop = require("../lib/oop") as unknown as AceOop;
        const TextMode = require("./text").Mode;
        const RegexHighlightRules = require("./regex_highlight_rules").RegexHighlightRules;
        const CstyleBehaviour = require("./behaviour/cstyle").CstyleBehaviour as AceCtor;
        const Mode = function (this: ModeInstance) {
            this.HighlightRules = RegexHighlightRules;
            this.$behaviour = new CstyleBehaviour();
        };
        oop.inherits(Mode, TextMode);
        (function (this: ModePrototype) {
            this.$id = "ace/mode/regex";
        }).call(Mode.prototype as ModePrototype);
        exports.Mode = Mode;
    }
);
ace.require(["ace/mode/regex"]);
