export interface WhatsNewEntry {
  id: string;
  date: string; // ISO, YYYY-MM-DD
  items: string[]; // translation keys
}

// Newest first. Add an entry + translations (en/ru/uk) per release.
export const whatsNew: WhatsNewEntry[] = [
  {
    id: "2026-12-02-hdr",
    date: "2026-12-02",
    items: [
      "whatsNew_2026_12_02_hdr_1",
      "whatsNew_2026_12_02_hdr_2",
      "whatsNew_2026_12_02_hdr_3",
    ],
  },
];
