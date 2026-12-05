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
// More rows than a card ever has; the box that holds the column cuts it at the lesson's height.
const RAIL = "┃\n".repeat(400);

// devcoach's two tools whose results say which lesson format the user chose, as the plugin
// names its server (`plugin_devcoach_devcoach`) and as a plain MCP entry does (`devcoach`).
const FORMAT_TOOLS = /^mcp__(plugin_devcoach_devcoach|devcoach)__(log_lesson|get_briefing)$/;

export const register: Register = (on) => {
  // The format of the last lesson saved or briefing read in this session. Until one arrives
  // (a shared lesson shown, a resumed session) the card gets the default paint.
  let format: string | null = null;

  // It only listens: the call runs as it would without this hook, also when the hook fails.
  on("tool.call", { tool: FORMAT_TOOLS }, async ($, e, next) => {
    const ran = await next(e);
    format = formatIn(ran.result) ?? format;
    return ran;
  }).catch(($, e, next) => next(e));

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

    const lesson = (
      <Box flexDirection="column">
        <Text>
          <Text color={accent} bold>
            {LABEL}
          </Text>
          <Text dimColor> {card.meta}</Text>
        </Text>
        <Text> </Text>
        <Markdown text={card.body} />
      </Box>
    );
    // The frame around the lesson. In the terminal the rail is a column of heavy line
    // characters: the quote border's own glyph (a quarter block) leaves a gap between rows in
    // terminals that do not draw block glyphs themselves (Apple Terminal), and a heavy line
    // closes most of it. The column is placed over the box and cut at its height, so it is as
    // tall as the lesson whatever the wrapping. Other surfaces draw a border of their own.
    let framed = (
      <Box
        flexDirection="column"
        borderStyle="quote"
        borderColor={accent}
        paddingLeft={1}
        marginLeft={2}
      >
        {lesson}
      </Box>
    );
    if (isBox) {
      framed = (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={accent}
          paddingLeft={1}
          paddingRight={1}
          marginLeft={2}
          marginTop={card.before ? 1 : 0}
        >
          {lesson}
        </Box>
      );
    } else if (e.surface === "terminal") {
      framed = (
        <Box flexDirection="row" overflow="hidden" marginLeft={2} marginTop={1} marginBottom={1}>
          <Box position="absolute" top={0} left={0}>
            <Text color={accent}>{RAIL}</Text>
          </Box>
          <Box paddingLeft={2} flexDirection="column">
            {lesson}
          </Box>
        </Box>
      );
    }

    return (
      <Box flexDirection="column">
        {reply}
        {framed}
        {card.after ? (
          <Box marginLeft={2} marginTop={isBox ? 1 : 0}>
            <Markdown text={card.after} />
          </Box>
        ) : null}
      </Box>
    );
  });
};
