/**
 * Credit reporting glossary terms rendered at /learn/glossary.
 * Alphabetical. Every legal reference points at the section that
 * creates the rule.
 */
export interface GlossaryTerm {
  term: string;
  definition: string;
}

export const GLOSSARY: GlossaryTerm[] = [
  { term: "Account Status", definition: "The Metro 2 code for where an account stands as of the Date of Account Information: current, a number of days past due, paid, charged off, in collection and so on." },
  { term: "ACDV (Automated Credit Dispute Verification)", definition: "The electronic form a bureau sends a furnisher through e-OSCAR when you dispute an account. The furnisher answers on it by verifying, changing or deleting what it reported." },
  { term: "AnnualCreditReport.com", definition: "The centralized website the three nationwide bureaus run, under CFPB rules (12 C.F.R. § 1022.136), for the free disclosures the FCRA requires from each of them (15 U.S.C. § 1681j(a)). The bureaus now offer free reports there every week." },
  { term: "Authorized user", definition: "Someone allowed to use another person's credit card without being responsible for the debt. Metro 2 reports this with ECOA Code 3." },
  { term: "Charge-off", definition: "An account the creditor has written off as a loss, usually after 120 to 180 days without payment. The debt is still owed and can be sold or placed for collection." },
  { term: "Collection account", definition: "A debt reported by a collection agency or debt buyer, or by the original creditor's own collection department, after the original account went unpaid." },
  { term: "Compliance Condition Code", definition: "The Metro 2 field that reports a consumer dispute, such as XB while an FCRA dispute is under investigation and XC when it's resolved and the consumer disagrees with the outcome." },
  { term: "Consumer Data Industry Association (CDIA)", definition: "The trade association for the consumer reporting industry. It maintains the Metro 2 Format and publishes the Credit Reporting Resource Guide." },
  { term: "Consumer Financial Protection Bureau (CFPB)", definition: "The federal agency that writes most FCRA rules (Regulation V), supervises the largest bureaus and furnishers, and takes consumer complaints about credit reporting." },
  { term: "Consumer reporting agency", definition: "The FCRA's term for a credit bureau: a company that assembles information on consumers to furnish consumer reports to third parties (§ 1681a(f)). Equifax, Experian and TransUnion are the nationwide ones." },
  { term: "Credit Reporting Resource Guide (CRRG)", definition: "CDIA's manual of Metro 2 rules: what every field means, which codes are valid, and how to report situations like disputes, bankruptcies and transfers." },
  { term: "Date of Account Information", definition: "The Metro 2 date that the rest of an account's record describes. If it's months old, the record is stale." },
  { term: "Date of First Delinquency", definition: "The month and year the delinquency that led to collection or charge-off began. The seven-year reporting period runs from 180 days after it (§ 1681c(c)(1)), and furnishers must report it (§ 1681s-2(a)(5))." },
  { term: "Direct dispute", definition: "A dispute you send to the furnisher instead of the bureau. The furnisher must investigate it in the same time a bureau would have (§ 1681s-2(a)(8); 12 C.F.R. § 1022.43)." },
  { term: "Dispute", definition: "Your notice to a bureau or furnisher that information on your report is inaccurate or incomplete, which starts a reinvestigation (§ 1681i) or an investigation (§ 1681s-2)." },
  { term: "ECOA Code", definition: "The Metro 2 field for your relationship to an account: individual, joint, authorized user, co-signer, deceased and others. It decides whose debt the account is reported as." },
  { term: "e-OSCAR", definition: "The online system the bureaus and furnishers use to exchange disputes (as ACDVs) and update accounts between monthly reporting cycles." },
  { term: "Fair Credit Reporting Act (FCRA)", definition: "The federal law that governs credit reports, at 15 U.S.C. § 1681 et seq. It sets accuracy duties for bureaus (§ 1681e(b)) and furnishers (§ 1681s-2), your right to dispute (§ 1681i), and how long items can be reported (§ 1681c)." },
  { term: "Fraud alert", definition: "A notice on your file telling lenders to verify your identity before opening credit. An initial alert lasts one year and an extended alert for identity theft victims lasts seven (§ 1681c-1)." },
  { term: "Frivolous or irrelevant dispute", definition: "A dispute a bureau decides not to investigate, for example because it lacks enough information. The bureau must tell you within five business days and say what it needs (§ 1681i(a)(3))." },
  { term: "Furnisher", definition: "A lender, collector, landlord or other company that sends information about your accounts to the bureaus. Its accuracy and investigation duties are in § 1681s-2." },
  { term: "Hard inquiry", definition: "A record that a lender pulled your report because you applied for credit. Each bureau records only the inquiries made to it." },
  { term: "Identity theft block", definition: "A bureau's block of information that resulted from identity theft, which it must apply within four business days of receiving your identity theft report and proof of identity (§ 1681c-2)." },
  { term: "Metro 2 Format", definition: "The standard data format furnishers use to report accounts to Equifax, Experian, TransUnion and Innovis, maintained by CDIA." },
  { term: "Mixed file", definition: "A credit file that contains another person's information, often because of a similar name, Social Security number or address." },
  { term: "Obsolete information", definition: "Negative information older than the FCRA's reporting limits: seven years for most items and ten years for bankruptcies (§ 1681c(a))." },
  { term: "Payment History Profile", definition: "The Metro 2 field holding up to 24 months of payment marks for an account. It appears on your report as the late-payment grid." },
  { term: "Portfolio Type", definition: "The Metro 2 field for the kind of credit: line of credit, installment, mortgage, open or revolving." },
  { term: "Reinsertion", definition: "Putting back information that was deleted after a dispute. A bureau can reinsert it only if the furnisher certifies it's accurate, and must notify you within five business days (§ 1681i(a)(5)(B))." },
  { term: "Reinvestigation", definition: "The bureau's investigation of your dispute. It must finish within 30 days, or 45 in some cases, and send you the results within five business days of finishing (§ 1681i(a)(1), (a)(6))." },
  { term: "Security freeze", definition: "A block on new lenders seeing your report, which stops most new accounts from being opened in your name. It's free to place and lift (§ 1681c-1(i))." },
  { term: "Special Comment Code", definition: "The Metro 2 field that adds context to an account, such as closed at the consumer's request, settled for less than the full balance, or transferred to another lender." },
  { term: "Tradeline", definition: "One account as it appears on your credit report, built from the furnisher's Metro 2 record." },
];

