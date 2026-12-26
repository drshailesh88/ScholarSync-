/** Text as it stands in a line of the profile that the planner reads. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").replaceAll("|", "/").trim();
}
