// The code blocks' colours. prism-react-renderer's `github` (light) and `dracula` (dark) themes,
// changed in two ways.
//
// Every colour that read under WCAG AA (4.5:1) on its own background is moved, along its hue,
// until it does: in light the numbers / properties (#36acaa, 2.6:1), keywords (#00a4db, 2.7:1),
// comments (#999988, 2.7:1), strings (#e3116c, 4.3:1) and tags / functions (#d73a49, 4.3:1); in
// dark the comments (#6272a4, 3.0:1).
//
// Every kind of token Prism's languages share (https://prismjs.com/tokens.html) has a style in
// both themes. The originals left some out, and a block made of those was plain: in dark a YAML
// or JSON block showed only its quoted strings, because keys (`atrule`, `property`), numbers and
// booleans had no colour. The dark theme takes them from Dracula's own palette: its cyan, unused
// until now, for keys, at-rules and URLs; purple for numbers and booleans, with the constants;
// orange for `important` (a YAML anchor, a shell redirect, `!important`) and regular expressions;
// yellow for class and type names. The light theme lacked the built-ins (teal, with the
// constants), class and type names (the purple it already had) and `important` (a brown, its one
// new colour).
//
// src/css/tokens.test.ts holds every colour here at 4.5:1 and every standard token to a style.
import type { PrismTheme } from "prism-react-renderer";

export const lightCodeTheme: PrismTheme = {
  plain: { color: "#393A34", backgroundColor: "#f6f8fa" },
  styles: [
    { types: ["comment", "prolog", "doctype", "cdata"], style: { color: "#6e6e61", fontStyle: "italic" } },
    // 0.7 in the original: 4.49:1 for the plain colour.
    { types: ["namespace"], style: { opacity: 0.75 } },
    { types: ["string", "char", "attr-value"], style: { color: "#d01064" } },
    { types: ["punctuation", "operator"], style: { color: "#393A34" } },
    {
      types: ["entity", "url", "symbol", "number", "boolean", "variable", "constant", "builtin", "property", "regex", "inserted"],
      style: { color: "#237473" },
    },
    { types: ["atrule", "keyword", "attr-name", "selector"], style: { color: "#00739a" } },
    { types: ["function", "deleted", "tag"], style: { color: "#c53543" } },
    { types: ["function-variable", "class-name"], style: { color: "#6f42c1" } },
    { types: ["tag", "selector", "keyword"], style: { color: "#00009f" } },
    { types: ["important"], style: { color: "#953800" } },
    { types: ["bold"], style: { fontWeight: "bold" } },
    { types: ["italic"], style: { fontStyle: "italic" } },
  ],
};

export const darkCodeTheme: PrismTheme = {
  plain: { color: "#F8F8F2", backgroundColor: "#282A36" },
  styles: [
    { types: ["prolog", "constant", "builtin", "number", "boolean", "entity"], style: { color: "rgb(189, 147, 249)" } },
    { types: ["inserted", "function"], style: { color: "rgb(80, 250, 123)" } },
    { types: ["deleted"], style: { color: "rgb(255, 85, 85)" } },
    { types: ["changed", "important", "regex"], style: { color: "rgb(255, 184, 108)" } },
    { types: ["punctuation", "symbol", "operator"], style: { color: "rgb(248, 248, 242)" } },
    { types: ["string", "char", "tag", "selector", "attr-value"], style: { color: "rgb(255, 121, 198)" } },
    { types: ["keyword", "variable"], style: { color: "rgb(189, 147, 249)", fontStyle: "italic" } },
    { types: ["comment", "doctype", "cdata"], style: { color: "rgb(140, 152, 190)" } },
    { types: ["attr-name", "class-name"], style: { color: "rgb(241, 250, 140)" } },
    { types: ["atrule", "property", "url"], style: { color: "rgb(139, 233, 253)" } },
    { types: ["namespace"], style: { opacity: 0.75 } },
    { types: ["bold"], style: { fontWeight: "bold" } },
    { types: ["italic"], style: { fontStyle: "italic" } },
  ],
};
