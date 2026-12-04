/**
 * Landing page content and SAMPLE data.
 *
 * Everything under SAMPLE_* is invented for demonstration: the
 * creditors, account numbers, amounts and dates are not anyone's file.
 * Every surface that renders it labels it "Sample data". Explanations
 * describe what a field is and why a difference may warrant review —
 * never that a difference is a violation.
 */

export type Bureau = "equifax" | "experian" | "transunion";
export const BUREAUS: { id: Bureau; name: string }[] = [
  { id: "equifax", name: "Equifax" },
  { id: "experian", name: "Experian" },
  { id: "transunion", name: "TransUnion" },
];

export type FieldId =
  | "status"
  | "balance"
  | "creditLimit"
  | "originalAmount"
  | "pastDue"
  | "opened"
  | "closed"
  | "lastReported"
  | "lastActivity"
  | "dofd"
  | "accountType"
  | "paymentHistory";

/** 24 months, newest first. "C" current, "1" 30 days late, "2" 60 days,
 *  "–" no data reported. */
export type History = string;

export interface SampleAccount {
  id: string;
  name: string;
  mask: string;
  kind: string;
  /** Per-bureau values; null means the bureau doesn't report the field. */
  values: Record<FieldId, Record<Bureau, string | null>>;
  /** Fields that differ or are missing, with a one-line sample note. */
  flags: Partial<Record<FieldId, string>>;
}

const same = (v: string): Record<Bureau, string> => ({ equifax: v, experian: v, transunion: v });

export const SAMPLE_ACCOUNTS: SampleAccount[] = [
  {
    id: "auto",
    name: "SAMPLE AUTO FINANCE",
    mask: "••••0000",
    kind: "Auto loan",
    values: {
      status: { equifax: "30 days late", experian: "Current", transunion: "Current" },
      balance: { equifax: "$12,480", experian: "$12,480", transunion: "$11,960" },
      creditLimit: same("—"),
      originalAmount: same("$24,500"),
      pastDue: { equifax: "$412", experian: "$0", transunion: "$0" },
      opened: same("06/2022"),
      closed: same("—"),
      lastReported: { equifax: "08/2026", experian: "10/2026", transunion: "10/2026" },
      lastActivity: same("09/2026"),
      dofd: same("—"),
      accountType: same("Installment"),
      paymentHistory: {
        equifax: "CC1CCCCCCCCCCCCCCCCCCCCC",
        experian: "CCCCCCCCCCCCCCCCCCCCCCCC",
        transunion: "CCCCCCCCCCCCCCCCCCCCCCCC",
      },
    },
    flags: {
      status: "One bureau reports a late status the other two don't.",
      balance: "Balances differ by $520 across bureaus.",
      pastDue: "A past-due amount appears on one bureau only.",
      lastReported: "Equifax was last updated two months earlier.",
      paymentHistory: "A 30-day late in month 3 appears on one bureau only.",
    },
  },
  {
    id: "card",
    name: "SAMPLE BANK CARD",
    mask: "••••1111",
    kind: "Credit card",
    values: {
      status: same("Current"),
      balance: same("$1,840"),
      creditLimit: { equifax: "$5,000", experian: "$5,000", transunion: null },
      originalAmount: same("—"),
      pastDue: same("$0"),
      opened: { equifax: "02/2019", experian: "02/2019", transunion: "02/2020" },
      closed: same("—"),
      lastReported: same("10/2026"),
      lastActivity: same("10/2026"),
      dofd: same("—"),
      accountType: same("Revolving"),
      paymentHistory: same("CCCCCCCCCCCCCCCCCCCCCCCC"),
    },
    flags: {
      creditLimit: "TransUnion reports no credit limit for this card.",
      opened: "TransUnion's open date is a year later than the others.",
    },
  },
  {
    id: "collection",
    name: "SAMPLE COLLECTION AGENCY",
    mask: "••••2222",
    kind: "Collection (orig. SAMPLE MEDICAL GROUP)",
    values: {
      status: same("Collection"),
      balance: { equifax: "$684", experian: "$684", transunion: "$712" },
      creditLimit: same("—"),
      originalAmount: same("$684"),
      pastDue: { equifax: "$684", experian: "$684", transunion: "$712" },
      opened: { equifax: "05/2023", experian: "05/2023", transunion: "01/2024" },
      closed: { equifax: null, experian: "—", transunion: "—" },
      lastReported: same("10/2026"),
      lastActivity: same("—"),
      dofd: { equifax: "03/2021", experian: "03/2021", transunion: "11/2021" },
      accountType: same("Open / collection"),
      paymentHistory: same("––––––––––––––––––––––––"),
    },
    flags: {
      dofd: "First-delinquency dates differ by eight months.",
      balance: "Balances differ by $28 across bureaus.",
      opened: "Open dates differ by eight months.",
      closed: "Equifax leaves the closed-date field out entirely.",
    },
  },
];

export interface FieldInfo {
  id: FieldId;
  label: string;
  /** 1. What it means. */
  means: string;
  /** 2. Where it appears on a report. */
  where: string;
  /** 3. Why accuracy matters. */
  matters: string;
  /** 4. What can be compared. */
  compare: string;
  /** 5. Documents that can help clarify a difference. */
  documents: string;
}

export const FIELDS: FieldInfo[] = [
  {
    id: "status",
    label: "Account status",
    means: "The account's current condition: current, late by 30/60/90+ days, charged off, in collection, paid or closed.",
    where: "Top of each account block, often labelled \"Status\" or \"Pay status\".",
    matters: "Lenders read status first. A late or derogatory status weighs heavily in most scoring models.",
    compare: "Whether all three bureaus show the same status for the same month.",
    documents: "Recent statements or payment confirmations showing the account was current.",
  },
  {
    id: "paymentHistory",
    label: "Payment history",
    means: "A month-by-month grid of how the account was paid, usually 24 to 84 months.",
    where: "The grid or row of codes under each account (OK, 30, 60, 90, CO).",
    matters: "Payment history is the largest factor in common scoring models. One reported late can matter for years.",
    compare: "The same month across all three bureaus, and each late against the statement for that month.",
    documents: "Bank records or receipts showing the payment date for the month in question.",
  },
  {
    id: "balance",
    label: "Current balance",
    means: "What the creditor says is owed as of the last report date.",
    where: "Account details, labelled \"Balance\" with a reported-as-of date.",
    matters: "Balances drive utilization on cards and the total debt lenders see.",
    compare: "Balance and its as-of date across bureaus. Different dates can explain different balances.",
    documents: "The latest statement or payoff letter.",
  },
  {
    id: "originalAmount",
    label: "Original balance",
    means: "The amount borrowed on a loan, or the amount placed with a collector.",
    where: "Account details, labelled \"Original amount\" or \"High credit\".",
    matters: "It sets the starting point for the debt. A collection balance above it needs an explanation.",
    compare: "Original amount against current balance, and across bureaus.",
    documents: "The loan agreement, or the original creditor's final statement.",
  },
  {
    id: "creditLimit",
    label: "Credit limit",
    means: "The maximum a revolving account allows.",
    where: "Account details, labelled \"Credit limit\" or \"High credit\".",
    matters: "A missing limit can make a card look maxed out, raising reported utilization.",
    compare: "Whether each bureau shows a limit, and whether it matches.",
    documents: "A statement or account screen showing the limit.",
  },
  {
    id: "opened",
    label: "Date opened",
    means: "When the account was opened, or when a collector says it acquired the debt.",
    where: "Account details, labelled \"Date opened\".",
    matters: "It affects the average age of your accounts and helps identify which account is which.",
    compare: "The open date across bureaus. Collectors' open dates often differ from the original account's.",
    documents: "The account agreement or first statement.",
  },
  {
    id: "closed",
    label: "Date closed",
    means: "When the account was closed, by you or the creditor.",
    where: "Account details, labelled \"Date closed\".",
    matters: "A closed account still showing open — or the reverse — changes how the account is read.",
    compare: "Whether each bureau reports the field at all, and the same date.",
    documents: "The closure confirmation letter or final statement.",
  },
  {
    id: "lastReported",
    label: "Last reported",
    means: "The last month the creditor updated the account with that bureau.",
    where: "Account details, labelled \"Date reported\" or \"Last updated\".",
    matters: "Stale data can show an old balance or status that has since changed.",
    compare: "Update dates across bureaus. A gap explains many balance and status differences.",
    documents: "A current statement showing today's balance and status.",
  },
  {
    id: "lastActivity",
    label: "Last activity",
    means: "The last payment or charge on the account.",
    where: "Account details, labelled \"Last payment\" or \"Last activity\".",
    matters: "It helps show whether an account is active and supports the timeline of a delinquency.",
    compare: "The activity date against your own payment records.",
    documents: "Bank statements showing the last payment.",
  },
  {
    id: "dofd",
    label: "First delinquency date",
    means: "The month the account first went delinquent and never caught back up.",
    where: "Account details on collections and charge-offs, labelled \"Date of first delinquency\".",
    matters:
      "Under 15 U.S.C. § 1681c(a) and (c), most negative items can be reported for seven years, counted from 180 days after this date. A later date keeps an item on file longer.",
    compare: "The date across bureaus, and against the original creditor's records.",
    documents: "The original creditor's statements around the first missed payment.",
  },
  {
    id: "accountType",
    label: "Account type",
    means: "Installment, revolving, open or mortgage — how the account works.",
    where: "Account details, labelled \"Type\" or \"Classification\".",
    matters: "Type affects how balances and limits are read and what credit mix looks like.",
    compare: "The same type on every bureau.",
    documents: "The account agreement.",
  },
  {
    id: "pastDue",
    label: "Past-due amount",
    means: "How much is overdue as of the report date.",
    where: "Account details, labelled \"Amount past due\".",
    matters: "A past-due amount signals active delinquency, even on an account that otherwise looks current.",
    compare: "Past-due against status: a current account usually shows $0 past due.",
    documents: "A statement showing $0 past due for that month.",
  },
];

export const FIELD_BY_ID: Record<FieldId, FieldInfo> = Object.fromEntries(FIELDS.map((f) => [f.id, f])) as Record<FieldId, FieldInfo>;

/** Fields shown in the comparison chamber and simulator, in order. */
export const COMPARE_FIELDS: FieldId[] = ["status", "balance", "creditLimit", "pastDue", "opened", "closed", "lastReported", "dofd", "paymentHistory"];

export const HEADLINES = {
  control: "Your credit report deserves to be questioned.",
  whole_story: "What if your credit report isn't telling the whole story?",
  investigate: "Stop guessing. Start investigating.",
  every_account: "Every account has a story. Every data point deserves scrutiny.",
  three_bureaus: "Three bureaus. Thousands of data points. One intelligent analysis.",
} as const;
export type HeadlineVariant = keyof typeof HEADLINES;

export const CTA_LABEL = "Start your free credit review";

export interface Topic {
  id: string;
  label: string;
  question: string;
  look: string;
  helps: string;
  anchor: string;
  anchorLabel: string;
}

export const TOPICS: Topic[] = [
  {
    id: "inaccurate",
    label: "Potentially inaccurate accounts",
    question: "Is every account on your report reported the way it actually happened?",
    look: "Status, balance, payment history and dates on each account — the fields that most often carry errors.",
    helps: "The audit reads every account on all three reports and flags fields that don't line up, account by account.",
    anchor: "#simulator",
    anchorLabel: "Try the simulator",
  },
  {
    id: "bureaus",
    label: "Differences between bureaus",
    question: "Are Equifax, Experian and TransUnion reporting the same account the same way?",
    look: "The same field side by side on all three reports — status, balance, dates.",
    helps: "Every account is lined up across the three bureaus so differences show at a glance.",
    anchor: "#chamber",
    anchorLabel: "Open the comparison",
  },
  {
    id: "collections",
    label: "Collection accounts",
    question: "Does each collection match the original debt, and is the first delinquency date consistent?",
    look: "Original creditor, original amount, balance and first delinquency date.",
    helps: "Collections are checked for balance changes and first-delinquency dates that differ across bureaus.",
    anchor: "#knowledge",
    anchorLabel: "Learn the fields",
  },
  {
    id: "history",
    label: "Payment history",
    question: "Does every late payment on your report match your own records?",
    look: "The month-by-month grid on each account, and each late against your statements.",
    helps: "Payment grids are compared month by month across bureaus, so a late reported by only one bureau stands out.",
    anchor: "#chamber",
    anchorLabel: "See a payment grid compared",
  },
  {
    id: "balances",
    label: "Account balances",
    question: "Are your balances current, and do the limits on your cards show up?",
    look: "Balance, credit limit, and the date the balance was reported.",
    helps: "Balances and limits are compared across bureaus; missing limits are called out.",
    anchor: "#simulator",
    anchorLabel: "Try the simulator",
  },
  {
    id: "dates",
    label: "Reporting dates",
    question: "Are the dates on your accounts the right ones?",
    look: "Date opened, last reported, last activity and first delinquency.",
    helps: "Dates are compared across bureaus and against each other, where a mismatch can change how long an item stays.",
    anchor: "#knowledge",
    anchorLabel: "Learn the fields",
  },
  {
    id: "organize",
    label: "Credit report organization",
    question: "Do you know what's on all three of your reports right now?",
    look: "One list of every account, inquiry and personal detail across the three bureaus.",
    helps: "Your three reports become one organized file, with a card for every account.",
    anchor: "#command",
    anchorLabel: "Preview the Command Center",
  },
  {
    id: "disputes",
    label: "Dispute preparation",
    question: "If something is wrong, how do you put it in writing?",
    look: "The specific field, what's reported, why it's wrong, and what supports you.",
    helps: "Letters are drafted from the facts you confirm, cite 15 U.S.C. § 1681i(a), and wait for your approval.",
    anchor: "#workflow",
    anchorLabel: "See the workflow",
  },
];

export interface Stage {
  n: number;
  title: string;
  body: string;
  /** Whether the step needs the customer (true) or runs on its own. */
  you: boolean;
}

/** The real workflow of the application, in order. */
export const WORKFLOW: Stage[] = [
  { n: 1, title: "Upload credit reports", body: "Add your Experian, Equifax and TransUnion reports — PDFs or photos. Free copies come from annualcreditreport.com.", you: true },
  { n: 2, title: "Extract reporting information", body: "Each report is read into structured data: every account, inquiry and personal detail, field by field.", you: false },
  { n: 3, title: "Analyze account data", body: "Every account is checked for internal consistency — status against past due, balance against original amount, dates against each other.", you: false },
  { n: 4, title: "Compare bureau reporting", body: "The same account is lined up across the three bureaus so each field can be compared side by side.", you: false },
  { n: 5, title: "Identify potential inconsistencies", body: "Fields that differ, are missing or don't fit together are flagged on the account's card — as items to review, not conclusions.", you: false },
  { n: 6, title: "Review supporting evidence", body: "You answer a short question on each flagged item and add documents you have. Your answers decide what moves forward.", you: true },
  { n: 7, title: "Prepare dispute materials", body: "Letters are drafted from the facts you confirmed, with your own statement and a citation to 15 U.S.C. § 1681i(a).", you: false },
  { n: 8, title: "Review and approve", body: "Read every letter before anything goes out. Edit it or leave it out. Nothing is sent without your approval.", you: true },
  { n: 9, title: "Send on your terms", body: "Approved letters go out by USPS mail through our delivery partner, LetterStream. You pay the postage, and the cost is shown before anything is sent.", you: true },
  { n: 10, title: "Track responses", body: "Each bureau's 30-day reinvestigation clock under § 1681i(a)(1) is tracked. Log responses as they arrive and review the results.", you: true },
];

/** Drip campaign themes → a line of continuity in the hero. */
export const CAMPAIGN_THEMES: { from: number; to: number; theme: string }[] = [
  { from: 1, to: 7, theme: "your dispute rights" },
  { from: 8, to: 14, theme: "time limits on reporting" },
  { from: 15, to: 21, theme: "what furnishers must report" },
  { from: 22, to: 28, theme: "bureau accuracy duties" },
  { from: 29, to: 35, theme: "protecting your identity" },
  { from: 36, to: 40, theme: "collector rules" },
  { from: 41, to: 45, theme: "enforcing your rights" },
];
