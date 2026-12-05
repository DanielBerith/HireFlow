export const Formats = {
  join(items: readonly string[], conjunction = "and"): string {
    if (items.length <= 1) {
      return items[0] ?? "";
    }
    return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
  },
};
