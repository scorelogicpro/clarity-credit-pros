/** Vitest setup: registers the synthetic-finding fixture so the
 *  downstream tests (letters, cards, game plan, tracking) get findings
 *  without the model. Production never loads this file. */
import { __setFindingSourceForTests } from "@/lib/audit/finding-source";
import { runChecks } from "./checks";
import { classifyLeads } from "./classification";
import type { AuditLead } from "@/lib/audit/types";

__setFindingSourceForTests({
  run({ documents, asOf, accounts, comparison, accountIdsByMatchKey, options }) {
    const leads = runChecks({
      documents,
      asOf,
      legalName: options.legalName ?? null,
      expectedBankruptcyChapter: options.expectedBankruptcyChapter ?? null,
      identityTheftBlockRequests: options.identityTheftBlockRequests,
      freezeConfirmations: options.freezeConfirmations,
    });
    return { leads, findings: classifyLeads(leads, comparison, accounts, { accountIdsByMatchKey, ...options }) };
  },
  reclassify(run, storedLeads, options) {
    const leads: AuditLead[] =
      storedLeads.length > 0
        ? storedLeads
        : run.findings
            .filter((f) => f.section !== "6.8")
            .map((f) => ({ section: f.section, tag: f.tag, itemPermanentId: f.itemPermanentId, accountPermanentId: f.accountPermanentId, bureau: f.bureau, fieldName: f.fieldName, reportedValue: f.reportedValue, detail: f.detail, exhibit: f.exhibit, exhibitCitation: f.exhibitCitation, needsConfirmation: f.needsConfirmation, faceOfReport: f.faceOfReport }));
    return classifyLeads(leads, run.comparison, run.accounts, options);
  },
});
