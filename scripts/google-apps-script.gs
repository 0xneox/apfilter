/**
 * Optional zero-GCP-console Google Sheets sync bridge.
 * 1. Open any blank Google Sheet in your Google Drive.
 * 2. Go to Extensions -> Apps Script and paste this code.
 * 3. Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
 * 4. Copy the Web App URL into `.env` as `GOOGLE_SHEETS_WEBHOOK_URL=...`.
 */
function doPost(e) {
  const payload = JSON.parse(e.postData.contents);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ds = payload.datasets || {};

  const appendedCounts = {
    overallReport: upsertByLinkTab(
      ss,
      "Overall Report",
      [
        "Sr No.",
        "Links",
        "Platform",
        "Channel Name",
        "Followers",
        "Views",
        "Current Status",
        "Strike Date",
        "Removal Date",
        "Nature",
        "SS",
        "Category",
        "Severity Tier",
        "AI Summary",
        "Evidence & Timestamps",
        "Comment",
        "Billing Comment",
      ],
      1,
      (ds.overallReport || []).map((r) => [
        "=ROW()-1",
        r.link,
        r.platform,
        r.channelName,
        r.followers,
        r.views,
        r.currentStatus,
        r.strikeDate,
        r.removalDate,
        r.nature,
        r.ss,
        r.category,
        r.severityTier,
        r.aiSummary,
        r.evidence,
        r.comment,
        r.billingComment,
      ]),
    ),
    scanning: upsertByLinkTab(
      ss,
      "Scanning",
      [
        "Date",
        "Links",
        "Platform",
        "ID",
        "Followers",
        "Views",
        "Description",
        "Approval Date",
        "Approval",
        "Comment",
        "AI Category",
        "Severity Tier",
        "AI Summary",
        "Evidence & Timestamps",
      ],
      1,
      (ds.scanning || []).map((r) => [
        r.date,
        r.link,
        r.platform,
        r.id,
        r.followers,
        r.views,
        r.description,
        r.approvalDate,
        r.approval,
        r.comment,
        r.aiCategory,
        r.severityTier,
        r.aiSummary,
        r.evidence,
      ]),
    ),
    pafSubmission: upsertByLinkTab(
      ss,
      "PAF Submission",
      [
        "Links",
        "Platform",
        "ID",
        "Followers",
        "Views",
        "Reported",
        "Removed",
        "SS",
        "Comment",
        "AI Category",
        "AI Summary",
      ],
      0,
      (ds.pafSubmission || []).map((r) => [
        r.link,
        r.platform,
        r.id,
        r.followers,
        r.views,
        r.reported,
        r.removed,
        r.ss,
        r.comment,
        r.aiCategory,
        r.aiSummary,
      ]),
    ),
  };

  replaceTab(
    ss,
    "360 Scan",
    ["Link", "Description", "Channel Name", "Platform", "Channel Type", "AI Category", "Target Match", "Views"],
    (ds.scan360 || []).map((r) => [
      r.link,
      r.description,
      r.channelName,
      r.platform,
      r.channelType,
      r.aiCategory,
      r.targetMatch,
      r.views,
    ]),
  );

  replaceTab(
    ss,
    "Repeat Channels",
    ["Channel / Handle", "Platform", "Followers", "Adverse Video Count", "Total Views", "Categories", "Top Video Link"],
    (ds.repeatChannels || []).map((r) => [
      r.channelName,
      r.platform,
      r.followers,
      r.adverseCount,
      r.totalViews,
      r.categories,
      r.topVideoLink,
    ]),
  );

  replaceTab(
    ss,
    "Official Channel",
    ["Platform", "Channel", "Type", "Language", "Link"],
    (ds.officialChannels || []).map((r) => [r.platform, r.channel, r.type, r.language, r.link]),
  );

  return ContentService.createTextOutput(
    JSON.stringify({
      ok: true,
      spreadsheetId: ss.getId(),
      spreadsheetUrl: ss.getUrl(),
      appendedCounts,
    }),
  ).setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateTab(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setBackground("#0000FF").setFontColor("#FFFFFF").setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function normalizeUrl(u) {
  return String(u || "").trim().toLowerCase().replace(/\/+$/, "");
}

function upsertByLinkTab(ss, name, headers, linkColIndex, rows) {
  const sheet = getOrCreateTab(ss, name, headers);
  const lastRow = sheet.getLastRow();
  const existing = new Set();
  if (lastRow > 1) {
    const vals = sheet.getRange(2, linkColIndex + 1, lastRow - 1, 1).getValues();
    vals.forEach((r) => {
      if (r[0]) existing.add(normalizeUrl(r[0]));
    });
  }
  const toAppend = rows.filter((r) => !existing.has(normalizeUrl(r[linkColIndex])));
  if (toAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, headers.length).setValues(toAppend);
  }
  return toAppend.length;
}

function replaceTab(ss, name, headers, rows) {
  const sheet = getOrCreateTab(ss, name, headers);
  sheet.clearContents();
  sheet.appendRow(headers);
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setBackground("#0000FF").setFontColor("#FFFFFF").setFontWeight("bold");
  sheet.setFrozenRows(1);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }
}
