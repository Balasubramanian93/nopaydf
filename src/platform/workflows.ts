export type WorkflowStep = { tool: string; options: Record<string, string | number | boolean> };
export const templates: { id: string; name: string; steps: WorkflowStep[]; editor?: boolean }[] = [
  {
    id: "contract",
    name: "Prepare contract for signing",
    steps: [
      { tool: "edit-metadata", options: { strip: true } },
      {
        tool: "add-page-numbers",
        options: { start: 1, size: 10, format: "n-of", position: "bottom-right" },
      },
    ],
    editor: true,
  },
  {
    id: "anonymize",
    name: "Anonymize document",
    steps: [
      { tool: "redact-pdf", options: { terms: "", emails: true, numbers: true } },
      { tool: "edit-metadata", options: { strip: true } },
    ],
  },
  {
    id: "searchable",
    name: "Searchable archive",
    steps: [
      { tool: "ocr-pdf", options: { lang: "eng", output: "pdf" } },
      { tool: "edit-metadata", options: { strip: true } },
    ],
  },
  {
    id: "review",
    name: "Prepare review copy",
    steps: [
      {
        tool: "watermark-pdf",
        options: { text: "DRAFT", size: 48, color: "#777777", angle: 45, opacity: 20 },
      },
      {
        tool: "add-page-numbers",
        options: { start: 1, size: 10, format: "n-of", position: "bottom-right" },
      },
    ],
  },
];
