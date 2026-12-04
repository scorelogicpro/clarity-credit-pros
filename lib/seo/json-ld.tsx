import { FAQ_ITEMS } from "@/lib/marketing/content";

/**
 * JSON-LD for public pages (SEO audit P2-8, 2026-11-28). Every value
 * mirrors copy that is visible on the page it is rendered on; nothing
 * here claims more than the page does. `<` is escaped so the payload
 * can never close the script tag.
 */
export function JsonLd({ data }: { data: object | object[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

/** FAQPage built from the FAQ list that /faq and /pricing render. */
export function faqPageLd(items: { question: string; answer: string }[] = FAQ_ITEMS) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((i) => ({
      "@type": "Question",
      name: i.question,
      acceptedAnswer: { "@type": "Answer", text: i.answer },
    })),
  };
}
