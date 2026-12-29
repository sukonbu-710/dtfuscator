pub const KEYWORDS: &[&str] = &[
    "and",
    "break",
    "do",
    "else",
    "elseif",
    "end",
    "export",
    "false",
    "for",
    "function",
    "if",
    "in",
    "local",
    "nil",
    "not",
    "or",
    "repeat",
    "return",
    "then",
    "true",
    "until",
    "while",
];

pub const SOFT_KEYWORDS: &[&str] = &["type"];

pub const TYPE_KEYWORDS: &[&str] = &["read", "write", "typeof"];

pub const MULTI_CHAR_OPERATORS: &[&str] = &[
    "//=",
    "..=",
    "...",
    "//",
    "..",
    "->",
    "::",
    "<=",
    ">=",
    "==",
    "~=",
    "+=",
    "-=",
    "*=",
    "/=",
    "%=",
    "^=",
];

pub const SINGLE_CHAR_OPERATORS: &str = "+-*/%^<>=.,;:()[]{}|&?@#~";
