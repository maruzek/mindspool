export const sampleRubrics = {
  labels: [{ name: "Research" }, { name: "Ideas" }],
};

export const examples = [
  {
    inputType: "url" as const,
    originalInput: "https://example.org/research",
    title: "Example research link",
  },
  {
    inputType: "text" as const,
    originalInput:
      "Idea: use labels as overlapping collections. One saved item can belong to Research and Ideas.",
    title: "An idea with two labels",
  },
  {
    inputType: "url" as const,
    originalInput: "https://example.org/visual-notes",
    title: "Example with a screenshot reference",
  },
];
