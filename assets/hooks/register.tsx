// Paints the lesson card in devcoach's own colour, where Claude Code lets a plugin draw.
//
// The model writes the card as one markdown quote (see SKILL.md, "Lesson format"). Claude Code
// draws any quote with a grey rail and italics. This hook draws the same card with a teal rail,
// a teal label and upright text. Only the drawing changes: the stored message stays as written,
// and where this file is not loaded the card is simply the quote.
import type { Register } from "claude-code";

import { accentFor, splitCard } from "./card";

const LABEL = "🎓 devcoach";

export const register: Register = (on) => {
  on("ui.render", { component: "AssistantMessage" }, async ($, e, next) => {
    const card = e.props.isSummary ? null : splitCard(e.props.text);
    if (!card) return next(e);

    const { Box, Text, Markdown } = $.ui.resolve(e);
    const theme = (await $.config.list()).find((row) => row.key === "theme");
    const accent = accentFor(String(theme?.value ?? ""));
    const reply = card.before
      ? await next({ ...e, props: { ...e.props, text: card.before } })
      : null;

    return (
      <Box flexDirection="column">
        {reply}
        <Box
          flexDirection="column"
          borderStyle="quote"
          borderColor={accent}
          paddingLeft={1}
          marginLeft={2}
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
          <Box marginLeft={2}>
            <Markdown text={card.after} />
          </Box>
        ) : null}
      </Box>
    );
  });
};
