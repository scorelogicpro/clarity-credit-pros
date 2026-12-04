/**
 * Three-Bureau Credit Report Audit Checklist (published 2026-11-25).
 * Same content as the printable PDF at
 * public/resources/credit-report-audit-checklist.pdf.
 */
export const CHECKLIST_TITLE = "Three-Bureau Credit Report Audit Checklist";
export const CHECKLIST_SUB = "Compare your Experian, Equifax and TransUnion reports line by line, spot what reports wrong, and document it before you dispute.";
export const CHECKLIST_INTRO: string[] = [
  "Get all three reports first. Free reports are available from each bureau through AnnualCreditReport.com, the site authorized under the Fair Credit Reporting Act (15 U.S.C. §1681j). Checking your own report never affects your score.",
  "Work one bureau column at a time. Tick a box when that item is correct on that report. Anything you can't tick goes in the Findings log on the last page."
];
export const CHECKLIST_SECTIONS: { title: string; items: { label: string; detail: string }[] }[] = [
  {
    "title": "1. Personal information",
    "items": [
      {
        "label": "Name",
        "detail": "Every name and spelling listed is yours. No unknown names or nicknames you never used."
      },
      {
        "label": "Addresses",
        "detail": "Every current and former address is one you lived at."
      },
      {
        "label": "Social Security number",
        "detail": "Shown digits match yours. More than one SSN variation is a red flag for a mixed file."
      },
      {
        "label": "Date of birth",
        "detail": "Matches yours."
      },
      {
        "label": "Employers",
        "detail": "Listed employers are yours. Outdated is fine; unknown is not."
      }
    ]
  },
  {
    "title": "2. Each account (repeat for every tradeline)",
    "items": [
      {
        "label": "Ownership",
        "detail": "The account is yours. ECOA designation (individual, joint, authorized user) is correct."
      },
      {
        "label": "Creditor and account number",
        "detail": "Creditor name and the partial account number match your records."
      },
      {
        "label": "Date opened",
        "detail": "Same date on all three reports."
      },
      {
        "label": "Account status",
        "detail": "Open, closed, paid, charged off or in collection, and the same on all three reports."
      },
      {
        "label": "Balance and past-due amount",
        "detail": "Match your last statement. A paid or settled account shows a $0 balance and $0 past due."
      },
      {
        "label": "Credit limit or high credit",
        "detail": "Correct. A missing limit on a credit card can raise your reported utilization."
      },
      {
        "label": "Payment history grid",
        "detail": "Each late mark (30, 60, 90, 120+ days) matches what actually happened, month by month."
      },
      {
        "label": "Date of last payment",
        "detail": "Correct, and consistent across bureaus."
      },
      {
        "label": "Date closed",
        "detail": "Present and correct for closed accounts, including who closed it if shown."
      },
      {
        "label": "Dispute comment",
        "detail": "An account you disputed shows it as disputed while the dispute is open (Metro 2 compliance codes XB or XC; furnisher duty under 15 U.S.C. §1681s-2(a)(3))."
      }
    ]
  },
  {
    "title": "3. Collections and charge-offs",
    "items": [
      {
        "label": "Date of first delinquency",
        "detail": "Present, and the same on every report. It must not move later when the debt is sold or re-reported (15 U.S.C. §1681s-2(a)(5))."
      },
      {
        "label": "Seven-year limit",
        "detail": "The item drops off 7 years after the delinquency began, plus 180 days (15 U.S.C. §1681c(a)(4) and (c)). Count from the date of first delinquency, not the date the collector bought the debt."
      },
      {
        "label": "Original creditor",
        "detail": "A collection account names the original creditor."
      },
      {
        "label": "No double balance",
        "detail": "The original account and the collection for the same debt don't both show a balance owed."
      },
      {
        "label": "Duplicates",
        "detail": "The same collection isn't listed twice, for example once by each of two collectors."
      },
      {
        "label": "Paid status",
        "detail": "A paid or settled collection or charge-off shows as paid, with a $0 balance."
      }
    ]
  },
  {
    "title": "4. Public records and inquiries",
    "items": [
      {
        "label": "Bankruptcy",
        "detail": "Chapter and filing date are correct, and the item drops off after 10 years from the order for relief (15 U.S.C. §1681c(a)(1))."
      },
      {
        "label": "Accounts in bankruptcy",
        "detail": "Accounts included in a discharged bankruptcy show a $0 balance and say discharged or included in bankruptcy."
      },
      {
        "label": "Hard inquiries",
        "detail": "You applied for credit with every company listed. Each needs a permissible purpose (15 U.S.C. §1681b)."
      }
    ]
  },
  {
    "title": "5. Across all three reports",
    "items": [
      {
        "label": "Missing accounts",
        "detail": "Note any account that appears on one or two reports but not the third. Missing is not an error by itself, but different balances or statuses for the same account are worth checking."
      },
      {
        "label": "Same account, different facts",
        "detail": "For each account on more than one report, the dates, status, balance and late marks match. Mismatches usually mean at least one report is wrong."
      },
      {
        "label": "Mixed file",
        "detail": "Accounts, addresses or inquiries belonging to someone with a similar name or SSN."
      },
      {
        "label": "Reinsertion",
        "detail": "An item deleted after an earlier dispute has not reappeared. If it did, the bureau must notify you in writing within 5 business days (15 U.S.C. §1681i(a)(5)(B))."
      }
    ]
  },
  {
    "title": "6. Before you dispute",
    "items": [
      {
        "label": "Copies",
        "detail": "Save a dated copy of each report you reviewed."
      },
      {
        "label": "Proof",
        "detail": "Gather statements, payment confirmations, settlement letters, discharge orders or ID theft reports that show the correct information."
      },
      {
        "label": "One item, one reason",
        "detail": "For each item, write what the report says, why it's wrong and what the correct information is."
      },
      {
        "label": "Send and track",
        "detail": "Send each dispute in a way you can prove, such as certified mail. Record the date the bureau received it."
      },
      {
        "label": "Deadlines",
        "detail": "The bureau generally has 30 days to complete its reinvestigation, up to 15 more if you send new information during that time (15 U.S.C. §1681i(a)(1)). Results are due within 5 business days after it finishes (§1681i(a)(6))."
      }
    ]
  }
];
export const CHECKLIST_LOG_COLUMNS: string[] = ["Bureau", "Account / item", "What the report says", "What is correct", "Proof you have", "Date sent", "Due by"];
export const CHECKLIST_FOOTER = "Published by Clarity Credit Pros (Score Logic Pro LLC), claritycreditpros.com. Free to print, share and link. Statute references: Fair Credit Reporting Act, 15 U.S.C. §1681 et seq.";
