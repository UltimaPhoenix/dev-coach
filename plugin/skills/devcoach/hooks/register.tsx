// Paints the lesson card in devcoach's own colour, where Claude Code lets a plugin draw.
//
// The model writes the card as one markdown quote (see SKILL.md, "Lesson format"). Claude Code
// draws any quote with a grey rail and italics. This hook draws the same card with a teal rail
// (`quote-color`) or inside a teal frame (`boxed`), a teal label and upright text. Only the
// drawing changes: the stored message stays as written, and where this file is not loaded the
// card is simply the quote.
import type { Register } from "claude-code";

import { accentFor, formatIn, paintFor, splitCard } from "./card";

const LABEL = "🎓 devcoach";

// devcoach's tools as the plugin names them, and as a plain MCP entry does. Their results say
// which lesson format the user chose.
const FORMAT_TOOLS = [
  "mcp__plugin_devcoach_devcoach__log_lesson",
  "mcp__plugin_devcoach_devcoach__get_briefing",
  "mcp__devcoach__log_lesson",
  "mcp__devcoach__get_briefing",
];

export const register: Register = (on) => {
  // The format of the last lesson saved or briefing read in this session. Until one arrives
  // (a shared lesson shown, a resumed session) the card gets the default paint.
  let format: string | null = null;

  on("tool.call", { tool: FORMAT_TOOLS }, async ($, e, next) => {
    const ran = await next(e);
    format = formatIn(ran.result) ?? format;
    return ran;
  });

  on("ui.render", { component: "AssistantMessage" }, async ($, e, next) => {
    const paint = paintFor(format);
    const card = paint === "none" || e.props.isSummary ? null : splitCard(e.props.text);
    if (!card) return next(e);

    const { Box, Text, Markdown } = $.ui.resolve(e);
    const theme = (await $.config.list()).find((row) => row.key === "theme");
    const accent = accentFor(String(theme?.value ?? ""));
    const isBox = paint === "box";
    const reply = card.before
      ? await next({ ...e, props: { ...e.props, text: card.before } })
      : null;

    return (
      <Box flexDirection="column">
        {reply}
        <Box
          flexDirection="column"
          borderStyle={isBox ? "round" : "quote"}
          borderColor={accent}
          paddingLeft={1}
          paddingRight={isBox ? 1 : 0}
          marginLeft={2}
          marginTop={isBox && card.before ? 1 : 0}
        >
          <Text>
            <Text color={accent} bold>
              {LABEL}
            </Text>
            <Text dimColor> {card.meta}</Text>
          </Text>
          <Text> </Text>
          <Markdown text={card.body} />
        </Box>
        {card.after ? (
          <Box marginLeft={2} marginTop={isBox ? 1 : 0}>
            <Markdown text={card.after} />
          </Box>
        ) : null}
      </Box>
    );
  });
};
