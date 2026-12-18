// Topics of the examples and tasks: filter chips and grouped lists. Pure, no DOM.
// German labels: "topic.<id>" in i18n/de-AT.js; the ids are fixed (schema/demo-index.schema.json).

export const TOPICS = ["select", "join", "group", "subquery", "dml", "ddl"];
/** Group for a topic that is not one of TOPICS (e.g. free text in a teacher's own task set). */
export const OTHER = "other";
export const FILTER_ALL = "all";
export const FILTER_ERRORS = "errors";
export const FILTER_KEY = "sqlbuehne.exampleFilter.v1";

export const topicOf = (topic) => (TOPICS.includes(topic) ? topic : OTHER);

/** Filter chips that make sense for these examples: "all", the topics that have examples, "errors" if any. */
export function availableFilters(examples) {
  const present = new Set(examples.map((e) => topicOf(e.topic)));
  return [
    FILTER_ALL,
    ...TOPICS.filter((t) => present.has(t)),
    ...(present.has(OTHER) ? [OTHER] : []),
    ...(examples.some((e) => e.error) ? [FILTER_ERRORS] : []),
  ];
}

/** A stored filter, or "all" if it is unknown or has no examples any more. */
export const parseFilter = (text, available) => (available.includes(text) ? text : FILTER_ALL);

export function filterExamples(examples, filter) {
  if (filter === FILTER_ALL) return examples;
  if (filter === FILTER_ERRORS) return examples.filter((e) => e.error);
  return examples.filter((e) => topicOf(e.topic) === filter);
}

/**
 * Items grouped by topic, in the order of TOPICS (then OTHER); inside a group the given order is kept.
 * @returns {{topic:string, items:any[]}[]} only groups with items
 */
export function groupByTopic(items, topicFn = (x) => x.topic) {
  const groups = new Map([...TOPICS, OTHER].map((t) => [t, []]));
  for (const item of items) groups.get(topicOf(topicFn(item))).push(item);
  return [...groups].filter(([, list]) => list.length).map(([topic, list]) => ({ topic, items: list }));
}
