/**
 * "The short version": the narration of the matching Clarity Credit Pros
 * explainer reel, as plain text, so each guide opens with the same
 * 60-second summary the video gives. Source: the reels' caption files
 * (Clarity Credit Pros Videos, Drive, 2026-11-28), with the closing
 * brand line left off.
 */
export const SHORT_VERSIONS: Record<string, { reel: string; text: string }> = {
  "/learn/compare-three-credit-reports": {
    reel: "Three bureaus",
    text: "You don't have one credit report. You have at least three. Equifax, Experian, and TransUnion each keep their own file on you. And they don't always match. A lender may report to one bureau and not another. So an account, a balance, or a date can look different depending on which report you pull.",
  },
  "/learn/how-to-audit-a-credit-report": {
    reel: "What's on your report",
    text: "What's actually on a credit report? Four things. Your personal information: names, addresses, employers. Your accounts: who you owe, balances, limits, and payment history. Inquiries: a record of who has pulled your credit. And collections and public records, like bankruptcies.",
  },
  "/learn/identify-credit-reporting-errors": {
    reel: "How long items stay",
    text: "Most accurate negative items, like late payments and collections, can be reported for generally up to seven years. Bankruptcies can stay for up to ten years. That's why the dates on your report matter. If a date looks wrong, that's something worth a closer look.",
  },
  "/learn/document-credit-report-errors": {
    reel: "Paper trail",
    text: "If it isn't documented, it's hard to prove. Keep a record of what you sent and when you sent it. Keep what came back. Keep the statements and letters that support your side. When a response shows up weeks later, you'll know exactly what it's answering.",
  },
  "/learn/fcra-dispute-rights": {
    reel: "How disputes work",
    text: "Here's how a credit dispute actually works. One: you tell the bureau which information you believe is inaccurate or incomplete, and why. Two: the bureau has to reinvestigate, generally within thirty days. Three: you get the results in writing. The item may be verified, corrected, or removed. No outcome is guaranteed.",
  },
  "/learn/what-is-credit-enforcement": {
    reel: "Four-step routine",
    text: "Step one: pull your reports from all three bureaus. Step two: read every line, not just the score. Step three: flag anything that looks inaccurate or that you don't recognize. Step four: track every follow-up, so nothing slips. Do it a few times a year, and nothing on your report surprises you.",
  },
};
