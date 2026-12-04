import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "..");

function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

// 2026-11-19: tapping upload opened the phone camera directly. Cause:
// the wizard's file inputs had capture="environment", which tells iOS
// to go straight to the camera. The picker must offer Files, Photos,
// or camera instead — never camera-only.
describe("Upload picker — Files app choice, never camera-only", () => {
  it("no file input forces the camera (no capture attribute anywhere)", () => {
    for (const rel of [
      "app/onboarding/page.tsx",
      "lib/marketing/report-upload.tsx",
    ]) {
      expect(src(rel), `${rel}: no capture attribute on file inputs`).not.toMatch(
        /capture\s*=/,
      );
    }
  });

  it("reports accept PDFs (Files app) on the home page and in the wizard; the wizard's identity inputs accept images only", () => {
    // Reports are PDFs — uploaded on the home page and, restored
    // 2026-11-20, in the wizard's Documents step too. P2-7 adds
    // plain text (.txt) and Word (.docx) to both report surfaces.
    expect(src("lib/marketing/report-upload.tsx")).toContain(".pdf");
    expect(src("lib/marketing/report-upload.tsx")).toContain(".txt,.docx");
    expect(src("app/onboarding/page.tsx")).toContain(
      'accept="application/pdf,image/png,image/jpeg,image/webp,.txt,.docx"',
    );
    // The wizard's license + bill boxes stay image-only (the
    // identity backend is image-only: JPEG/PNG/WebP).
    expect(src("app/onboarding/page.tsx")).toContain("image/jpeg,image/png,image/webp");
  });

  it("upload copy tells the user they can choose from Files", () => {
    expect(src("app/onboarding/page.tsx")).toContain(
      "Files, Photos, or your camera",
    );
    expect(src("lib/marketing/report-upload.tsx")).toContain(
      "Files, Photos, or your camera",
    );
  });
});

// 2026-11-22 (fix round 4): a live walk's click on the upload area
// did not open a file picker, though upload via the page's file
// input worked first try. Verified by code reading: both drop zones
// wire onClick to the hidden input's click() (plus Enter/Space), the
// hidden inputs exist with matching refs and onChange handlers, and
// there is no pointer-events/disabled/overlay blocking the click —
// the walk's click was a browser-automation quirk (the native
// chooser is not observable in the DOM). These tests pin the wiring
// so a later refactor cannot silently break it.
describe("Upload drop zones — click wires to the hidden file input", () => {
  it("the merged drop zone clicks the merged hidden input; the separate drop zone clicks the separate one", () => {
    const page = src("app/onboarding/page.tsx");
    expect(page).toContain("onClick={() => mergedInputRef.current?.click()}");
    expect(page).toContain("onClick={() => fileInputRef.current?.click()}");
    expect(page).toContain('ref={mergedInputRef}');
    expect(page).toContain('ref={fileInputRef}');
  });

  it("both hidden inputs have onChange handlers that start the upload", () => {
    const page = src("app/onboarding/page.tsx");
    expect(page).toContain('type="file"');
    expect(page).toContain("if (file) void uploadFile(file, true);");
    expect(page).toContain("if (file) void uploadFile(file);");
  });

  it("both drop zones are keyboard-operable (Enter/Space opens the picker)", () => {
    const page = src("app/onboarding/page.tsx");
    expect(page).toContain(
      'if (e.key === "Enter" || e.key === " ") mergedInputRef.current?.click();',
    );
    expect(page).toContain(
      'if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();',
    );
  });
});
