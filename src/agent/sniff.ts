/**
 * Does pasted plain text look like markdown worth converting? Only block
 * syntax counts (headings, lists, checkboxes, fences, quotes, tables), so a
 * pasted sentence with an asterisk stays a sentence.
 */
export const looksLikeMarkdown = (text: string) =>
  /^(#{1,6} |\s*[-*+] \[[ xX]\] |\s*[-*+] |\s*\d+[.)] |```|> |\|.+\|\s*$)/m.test(text) && /\n/.test(text.trim())
