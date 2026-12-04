/**
 * DEMO ONLY (MFSN_DEMO=true): an in-process stand-in for api.myfreescorenow.com.
 *
 * Auth flow, endpoints and the response envelope (success, message,
 * data.providerViews[], summary.id, summary.reportGenerated) match the
 * partner portal. Everything inside each view below `summary` is
 * SYNTHETIC sample data — MFSN has not published its full 3B field
 * dictionary — and every view is labelled SYNTHETIC so nothing
 * downstream can mistake it for a real report.
 *
 * Any member email works, except one containing "notfound", which
 * returns MFSN's documented 404 USER_NOT_FOUND.
 */

type Line = Record<string, string | number | null>;

const acct = (o: Line): Line => ({
  creditorName: null, accountNumber: null, accountType: null, accountStatus: null, paymentStatus: null,
  balance: null, pastDue: null, highCredit: null, creditLimit: null, dateOpened: null, dateClosed: null,
  dateReported: null, dateOfFirstDelinquency: null, lastPaymentDate: null, remarks: null, ...o,
});

function views(generatedAt: number) {
  const id = `3BR:demo-${generatedAt.toString(36)}`;
  const subject = { firstName: "SAMPLE", lastName: "CONSUMER", middleName: null, ssn: "XXX-XX-0000", dateOfBirth: "1985", currentAddress: "100 SAMPLE ST, SAMPLE CITY, AL 36542" };
  const tl = {
    EFX: [
      acct({ creditorName: "SAMPLE AUTO FINANCE", accountNumber: "XXXXXXXX0000", accountType: "Installment - Auto", accountStatus: "Open", paymentStatus: "30 days past due", balance: 12480, pastDue: 412, highCredit: 24500, dateOpened: "06/2022", dateReported: "08/2026", lastPaymentDate: "06/2026" }),
      acct({ creditorName: "SAMPLE BANK CARD", accountNumber: "XXXXXXXXXXXX1111", accountType: "Revolving - Credit card", accountStatus: "Open", paymentStatus: "Pays as agreed", balance: 1840, pastDue: 0, creditLimit: 5000, dateOpened: "02/2019", dateReported: "08/2026" }),
      acct({ creditorName: "SAMPLE COLLECTION AGENCY", accountNumber: "XXXX2222", accountType: "Collection", accountStatus: "Open", paymentStatus: "Collection account", balance: 684, pastDue: 684, dateOpened: "05/2023", dateReported: "07/2026", dateOfFirstDelinquency: "03/2021", remarks: "Original creditor: SAMPLE MEDICAL GROUP" }),
    ],
    EXP: [
      acct({ creditorName: "SAMPLE AUTO FINANCE", accountNumber: "XXXXXXXX0000", accountType: "Installment - Auto", accountStatus: "Open", paymentStatus: "Current", balance: 12480, pastDue: 0, highCredit: 24500, dateOpened: "06/2022", dateReported: "08/2026", lastPaymentDate: "07/2026" }),
      acct({ creditorName: "SAMPLE BANK CARD", accountNumber: "XXXXXXXXXXXX1111", accountType: "Revolving - Credit card", accountStatus: "Open", paymentStatus: "Pays as agreed", balance: 1840, pastDue: 0, creditLimit: 5000, dateOpened: "02/2019", dateReported: "08/2026" }),
      acct({ creditorName: "SAMPLE COLLECTION AGENCY", accountNumber: "XXXX2222", accountType: "Collection", accountStatus: "Open", paymentStatus: "Collection account", balance: 684, pastDue: 684, dateOpened: "05/2023", dateReported: "07/2026", dateOfFirstDelinquency: "03/2021", remarks: "Original creditor: SAMPLE MEDICAL GROUP" }),
    ],
    TU: [
      acct({ creditorName: "SAMPLE AUTO FINANCE", accountNumber: "XXXXXXXX0000", accountType: "Installment - Auto", accountStatus: "Open", paymentStatus: "30 days past due", balance: 12611, pastDue: 412, highCredit: 24500, dateOpened: "07/2022", dateReported: "08/2026", lastPaymentDate: "06/2026" }),
      acct({ creditorName: "SAMPLE BANK CARD", accountNumber: "XXXXXXXXXXXX1111", accountType: "Revolving - Credit card", accountStatus: "Open", paymentStatus: "Pays as agreed", balance: 1840, pastDue: 0, creditLimit: 5000, dateOpened: "02/2019", dateReported: "08/2026" }),
      acct({ creditorName: "SAMPLE COLLECTION AGENCY", accountNumber: "XXXX2222", accountType: "Collection", accountStatus: "Open", paymentStatus: "Collection account", balance: 712, pastDue: 712, dateOpened: "01/2024", dateReported: "08/2026", dateOfFirstDelinquency: "11/2021", remarks: "Original creditor: SAMPLE MEDICAL GROUP" }),
    ],
  } as const;
  const scores = { EFX: 612, EXP: 634, TU: 598 } as const;
  return (Object.keys(tl) as Array<keyof typeof tl>).map((b) => ({
    provider: b,
    synthetic: "SYNTHETIC DEMO DATA — NOT A REAL CREDIT REPORT",
    summary: { id: `${id}-${b}`, reportGenerated: generatedAt, creditFileSecurityFreezeFlag: false },
    subject: { provider: b, ...subject },
    score: { model: "VantageScore 3.0", value: scores[b] },
    tradelines: tl[b],
    inquiries: b === "EXP" ? [{ subscriberName: "SAMPLE AUTO LENDER", inquiryDate: "05/2026", inquiryType: "Hard" }] : [],
    publicRecords: [],
  }));
}

export function createDemoMfsnFetch(latencyMs = 400): typeof fetch {
  const tokens = new Set<string>();
  let seq = 0;
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  return async (input, init) => {
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    const path = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const bearer = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer ", "");
    if (path === "/api/auth/login") {
      const token = `${++seq}|demo${seq}`;
      tokens.add(token);
      return reply(200, { success: true, message: "Login successful", token });
    }
    if (!tokens.has(bearer)) return reply(401, { success: false, error: "TOKEN_INVALID", message: "The provided credentials are invalid" });
    if (path === "/api/auth/logout") {
      tokens.delete(bearer);
      return reply(200, { success: true, message: "Successfully logged out." });
    }
    if (path === "/api/auth/fetch-3B-json") {
      if (String(body.email ?? "").includes("notfound")) {
        return reply(404, { success: false, error: "USER_NOT_FOUND", message: "The user is not enrolled yet." });
      }
      // Stable per UTC day, so a same-day re-pull is recognised as the same report.
      const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
      return reply(200, { success: true, message: "Report fetched successfully", data: { providerViews: views(day) } });
    }
    return reply(404, { success: false, error: "NOT_FOUND" });
  };
}
