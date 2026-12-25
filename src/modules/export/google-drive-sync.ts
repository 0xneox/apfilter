import crypto from "node:crypto";
import { getServerEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import type { EnrichedDiscoveryItem } from "@/modules/discovery/queries";
import {
  buildOrmTrackerDatasets,
  buildOrmTrackerXlsxBuffer,
} from "@/modules/export/orm-tracker";

const logger = createLogger("google-drive-sync");

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface GoogleSyncReport {
  synced: boolean;
  mode: "service_account" | "apps_script_webhook" | "unconfigured";
  spreadsheetId: string | null;
  spreadsheetUrl: string | null;
  driveFileId: string | null;
  driveFileUrl: string | null;
  appendedCounts: {
    overallReport: number;
    scanning: number;
    pafSubmission: number;
  };
  updatedExistingCounts: {
    overallReport: number;
    scanning: number;
    pafSubmission: number;
  };
  message: string;
}

function parseServiceAccountJson(raw: string): ServiceAccountKey {
  const trimmed = raw.trim();
  const decoded = trimmed.startsWith("{")
    ? trimmed
    : Buffer.from(trimmed, "base64").toString("utf8");
  const parsed = JSON.parse(decoded) as Partial<ServiceAccountKey>;
  if (!parsed.client_email || !parsed.private_key) {
    throw new AppError(
      "GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key.",
      { code: "CONFIGURATION_ERROR", statusCode: 500 },
    );
  }
  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key.replaceAll("\\n", "\n"),
    token_uri: parsed.token_uri ?? "https://oauth2.googleapis.com/token",
  };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function fetchGoogleAccessToken(key: ServiceAccountKey): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: key.client_email,
      scope:
        "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file",
      aud: key.token_uri ?? "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    }),
  );

  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  const signature = base64UrlEncode(signer.sign(key.private_key));
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetch(
    key.token_uri ?? "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
      cache: "no-store",
    },
  );

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new AppError(
      tokenJson.error_description ?? "Failed to obtain Google OAuth access token.",
      { code: "GOOGLE_AUTH_ERROR", statusCode: 502 },
    );
  }

  return tokenJson.access_token;
}

export interface GoogleSyncCredentialVerification {
  ok: boolean;
  mode: "service_account" | "apps_script_webhook" | "unconfigured";
  message: string;
}

/**
 * Verifies the configured Google sync credentials without performing a sync.
 * For `service_account` mode this exchanges a JWT for an access token, which
 * proves the key is valid and the target scopes are granted.
 */
export async function verifyGoogleSyncCredentials(): Promise<GoogleSyncCredentialVerification> {
  const env = getServerEnv();

  if (env.GOOGLE_SHEETS_WEBHOOK_URL && !env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return {
      ok: true,
      mode: "apps_script_webhook",
      message: "Apps Script webhook is configured (reachability is only proven on sync).",
    };
  }

  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return {
      ok: false,
      mode: "unconfigured",
      message:
        "Configure GOOGLE_SHEETS_WEBHOOK_URL or GOOGLE_SERVICE_ACCOUNT_JSON (+ GOOGLE_SPREADSHEET_ID / GOOGLE_DRIVE_FOLDER_ID) to enable Google Drive/Sheets sync.",
    };
  }

  try {
    const key = parseServiceAccountJson(env.GOOGLE_SERVICE_ACCOUNT_JSON);
    await fetchGoogleAccessToken(key);
    return {
      ok: true,
      mode: "service_account",
      message: "Service account authenticated and access token obtained.",
    };
  } catch (error) {
    return {
      ok: false,
      mode: "service_account",
      message: error instanceof Error ? error.message : "Credential verification failed.",
    };
  }
}

function normalizeLinkKey(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, "");
}

async function ensureSpreadsheetTabs(options: {
  token: string;
  spreadsheetId: string;
  requiredTabs: string[];
}): Promise<Map<string, number>> {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${options.spreadsheetId}?fields=sheets.properties`,
    {
      headers: { Authorization: `Bearer ${options.token}` },
      cache: "no-store",
    },
  );
  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
    error?: { message?: string };
  };

  if (!metaRes.ok || metaJson.error) {
    throw new AppError(
      metaJson.error?.message ?? `Failed to inspect Google Spreadsheet (${metaRes.status})`,
      { code: "GOOGLE_SHEETS_ERROR", statusCode: metaRes.status },
    );
  }

  const sheetIdByTitle = new Map<string, number>();
  for (const s of metaJson.sheets ?? []) {
    if (s.properties?.title && typeof s.properties.sheetId === "number") {
      sheetIdByTitle.set(s.properties.title, s.properties.sheetId);
    }
  }

  const missingTabs = options.requiredTabs.filter((t) => !sheetIdByTitle.has(t));
  if (missingTabs.length > 0) {
    const batchRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${options.spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      },
    );
    const batchJson = (await batchRes.json()) as {
      replies?: Array<{ addSheet?: { properties?: { sheetId?: number; title?: string } } }>;
    };
    for (const reply of batchJson.replies ?? []) {
      const p = reply.addSheet?.properties;
      if (p?.title && typeof p.sheetId === "number") {
        sheetIdByTitle.set(p.title, p.sheetId);
      }
    }
  }

  return sheetIdByTitle;
}

async function readSheetValues(
  token: string,
  spreadsheetId: string,
  tabName: string,
): Promise<string[][]> {
  const range = encodeURIComponent(`'${tabName}'!A:Z`);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    },
  );
  if (!res.ok) return [];
  const json = (await res.json()) as { values?: string[][] };
  return json.values ?? [];
}

async function writeRangeValues(options: {
  token: string;
  spreadsheetId: string;
  range: string;
  values: Array<Array<string | number>>;
}): Promise<void> {
  if (options.values.length === 0) return;
  const encodedRange = encodeURIComponent(options.range);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${options.spreadsheetId}/values/${encodedRange}?valueInputOption=USER_ENTERED`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${options.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: options.values }),
    },
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new AppError(`Google Sheets write failed: ${errText}`, {
      code: "GOOGLE_SHEETS_WRITE_ERROR",
      statusCode: res.status,
    });
  }
}

async function appendSheetValues(options: {
  token: string;
  spreadsheetId: string;
  tabName: string;
  values: Array<Array<string | number>>;
}): Promise<void> {
  if (options.values.length === 0) return;
  const encodedRange = encodeURIComponent(`'${options.tabName}'!A1`);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${options.spreadsheetId}/values/${encodedRange}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: options.values }),
    },
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new AppError(`Google Sheets append failed: ${errText}`, {
      code: "GOOGLE_SHEETS_APPEND_ERROR",
      statusCode: res.status,
    });
  }
}

async function styleHeaderBlue(options: {
  token: string;
  spreadsheetId: string;
  sheetId: number;
  columnCount: number;
}): Promise<void> {
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${options.spreadsheetId}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requests: [
          {
            repeatCell: {
              range: {
                sheetId: options.sheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: options.columnCount,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0, green: 0, blue: 1 },
                  textFormat: {
                    foregroundColor: { red: 1, green: 1, blue: 1 },
                    bold: true,
                  },
                },
              },
              fields: "userEnteredFormat(backgroundColor,textFormat)",
            },
          },
          {
            updateSheetProperties: {
              properties: {
                sheetId: options.sheetId,
                gridProperties: { frozenRowCount: 1 },
              },
              fields: "gridProperties.frozenRowCount",
            },
          },
        ],
      }),
    },
  );
}

async function uploadOrReplaceXlsxInDrive(options: {
  token: string;
  folderId: string;
  fileName: string;
  xlsxBuffer: Buffer;
}): Promise<{ fileId: string; webViewLink: string }> {
  const q = encodeURIComponent(
    `name = '${options.fileName.replaceAll("'", "\\'")}' and '${options.folderId}' in parents and trashed = false`,
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${options.token}` },
      cache: "no-store",
    },
  );
  const searchJson = (await searchRes.json()) as {
    files?: Array<{ id: string; webViewLink?: string }>;
  };
  const existingFileId = searchJson.files?.[0]?.id ?? null;

  const boundary = `rie_boundary_${Date.now()}`;
  const metadata = existingFileId
    ? { name: options.fileName }
    : { name: options.fileName, parents: [options.folderId] };

  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata,
    )}\r\n--${boundary}\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
    "utf8",
  );
  const closing = Buffer.from(`\r\n--${boundary}--`, "utf8");
  const body = Buffer.concat([preamble, options.xlsxBuffer, closing]);

  const uploadUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true";

  const uploadRes = await fetch(uploadUrl, {
    method: existingFileId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  const uploadJson = (await uploadRes.json()) as {
    id?: string;
    webViewLink?: string;
    error?: { message?: string };
  };
  if (!uploadRes.ok || !uploadJson.id) {
    throw new AppError(
      uploadJson.error?.message ?? "Failed to upload ORM Tracker XLSX to Google Drive.",
      { code: "GOOGLE_DRIVE_UPLOAD_ERROR", statusCode: uploadRes.status },
    );
  }

  return {
    fileId: uploadJson.id,
    webViewLink:
      uploadJson.webViewLink ?? `https://drive.google.com/file/d/${uploadJson.id}/view`,
  };
}

export async function syncOrmTrackerToGoogleDrive(options: {
  targetSlug: string;
  targetName: string;
  items: EnrichedDiscoveryItem[];
}): Promise<GoogleSyncReport> {
  const env = getServerEnv();
  const datasets = buildOrmTrackerDatasets(options.items, options.targetSlug);

  if (env.GOOGLE_SHEETS_WEBHOOK_URL && !env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    const webhookRes = await fetch(env.GOOGLE_SHEETS_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetSlug: options.targetSlug,
        targetName: options.targetName,
        syncedAt: new Date().toISOString(),
        datasets,
      }),
    });

    if (!webhookRes.ok) {
      const errText = await webhookRes.text();
      throw new AppError(`Google Sheets webhook returned ${webhookRes.status}: ${errText}`, {
        code: "GOOGLE_WEBHOOK_ERROR",
        statusCode: webhookRes.status,
      });
    }

    const webhookData = (await webhookRes.json().catch(() => ({}))) as {
      spreadsheetId?: string;
      spreadsheetUrl?: string;
      appendedCounts?: { overallReport?: number; scanning?: number; pafSubmission?: number };
    };

    return {
      synced: true,
      mode: "apps_script_webhook",
      spreadsheetId: webhookData.spreadsheetId ?? null,
      spreadsheetUrl: webhookData.spreadsheetUrl ?? null,
      driveFileId: null,
      driveFileUrl: null,
      appendedCounts: {
        overallReport: webhookData.appendedCounts?.overallReport ?? datasets.overallReport.length,
        scanning: webhookData.appendedCounts?.scanning ?? datasets.scanning.length,
        pafSubmission: webhookData.appendedCounts?.pafSubmission ?? datasets.pafSubmission.length,
      },
      updatedExistingCounts: { overallReport: 0, scanning: 0, pafSubmission: 0 },
      message: "Synced ORM Tracker datasets to Google Sheets via Apps Script webhook.",
    };
  }

  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    return {
      synced: false,
      mode: "unconfigured",
      spreadsheetId: null,
      spreadsheetUrl: null,
      driveFileId: null,
      driveFileUrl: null,
      appendedCounts: { overallReport: 0, scanning: 0, pafSubmission: 0 },
      updatedExistingCounts: { overallReport: 0, scanning: 0, pafSubmission: 0 },
      message:
        "Configure GOOGLE_SHEETS_WEBHOOK_URL or GOOGLE_SERVICE_ACCOUNT_JSON (+ GOOGLE_SPREADSHEET_ID / GOOGLE_DRIVE_FOLDER_ID) to enable live Google Drive/Sheets sync.",
    };
  }

  const key = parseServiceAccountJson(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const token = await fetchGoogleAccessToken(key);

  let spreadsheetId = env.GOOGLE_SPREADSHEET_ID ?? null;
  let driveFileId: string | null = null;
  let driveFileUrl: string | null = null;

  // Create spreadsheet if GOOGLE_SPREADSHEET_ID isn't provided
  if (!spreadsheetId) {
    const createRes = await fetch("https://sheets.googleapis.com/v4/spreadsheets", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        properties: { title: `${options.targetName} — ORM Tracker (Live)` },
      }),
    });
    const createJson = (await createRes.json()) as {
      spreadsheetId?: string;
      error?: { message?: string };
    };
    if (!createRes.ok || !createJson.spreadsheetId) {
      throw new AppError(
        createJson.error?.message ?? "Failed to create Google Spreadsheet.",
        { code: "GOOGLE_SHEETS_ERROR", statusCode: createRes.status },
      );
    }
    spreadsheetId = createJson.spreadsheetId;

    if (env.GOOGLE_DRIVE_FOLDER_ID) {
      await fetch(
        `https://www.googleapis.com/drive/v3/files/${spreadsheetId}?addParents=${encodeURIComponent(
          env.GOOGLE_DRIVE_FOLDER_ID,
        )}&supportsAllDrives=true`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
    }
  }

  const tabNames = [
    "Overall Report",
    "Scanning",
    "Manual Submissions",
    "360 Scan",
    "Repeat Channels",
    "Official Channel",
  ];
  const sheetIds = await ensureSpreadsheetTabs({
    token,
    spreadsheetId,
    requiredTabs: tabNames,
  });

  // Incremental upsert for Overall Report (preserving manual columns G, H, I, K, P, Q)
  const overallHeaders = [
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
  ];
  const existingOverall = await readSheetValues(token, spreadsheetId, "Overall Report");
  if (existingOverall.length === 0) {
    await writeRangeValues({
      token,
      spreadsheetId,
      range: "'Overall Report'!A1:Q1",
      values: [overallHeaders],
    });
    const sid = sheetIds.get("Overall Report");
    if (typeof sid === "number") {
      await styleHeaderBlue({ token, spreadsheetId, sheetId: sid, columnCount: overallHeaders.length });
    }
  }
  const existingOverallByLink = new Map<string, number>();
  for (let i = 1; i < existingOverall.length; i += 1) {
    const linkVal = existingOverall[i]?.[1];
    if (linkVal) existingOverallByLink.set(normalizeLinkKey(linkVal), i + 1);
  }
  const overallToAppend: Array<Array<string | number>> = [];
  for (const r of datasets.overallReport) {
    const keyLink = normalizeLinkKey(r.link);
    if (!existingOverallByLink.has(keyLink)) {
      overallToAppend.push([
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
      ]);
    }
  }
  await appendSheetValues({
    token,
    spreadsheetId,
    tabName: "Overall Report",
    values: overallToAppend,
  });

  // Incremental upsert for Scanning (preserving manual Approval / Comment)
  const scanningHeaders = [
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
  ];
  const existingScanning = await readSheetValues(token, spreadsheetId, "Scanning");
  if (existingScanning.length === 0) {
    await writeRangeValues({
      token,
      spreadsheetId,
      range: "'Scanning'!A1:N1",
      values: [scanningHeaders],
    });
    const sid = sheetIds.get("Scanning");
    if (typeof sid === "number") {
      await styleHeaderBlue({ token, spreadsheetId, sheetId: sid, columnCount: scanningHeaders.length });
    }
  }
  const existingScanningLinks = new Set<string>();
  for (let i = 1; i < existingScanning.length; i += 1) {
    const linkVal = existingScanning[i]?.[1];
    if (linkVal) existingScanningLinks.add(normalizeLinkKey(linkVal));
  }
  const scanningToAppend = datasets.scanning
    .filter((r) => !existingScanningLinks.has(normalizeLinkKey(r.link)))
    .map((r) => [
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
    ]);
  await appendSheetValues({
    token,
    spreadsheetId,
    tabName: "Scanning",
    values: scanningToAppend,
  });

  // Incremental upsert for manual submissions
  const pafHeaders = [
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
  ];
  const existingPaf = await readSheetValues(token, spreadsheetId, "Manual Submissions");
  if (existingPaf.length === 0) {
    await writeRangeValues({
      token,
      spreadsheetId,
      range: "'Manual Submissions'!A1:K1",
      values: [pafHeaders],
    });
    const sid = sheetIds.get("Manual Submissions");
    if (typeof sid === "number") {
      await styleHeaderBlue({ token, spreadsheetId, sheetId: sid, columnCount: pafHeaders.length });
    }
  }
  const existingPafLinks = new Set<string>();
  for (let i = 1; i < existingPaf.length; i += 1) {
    const linkVal = existingPaf[i]?.[0];
    if (linkVal) existingPafLinks.add(normalizeLinkKey(linkVal));
  }
  const pafToAppend = datasets.pafSubmission
    .filter((r) => !existingPafLinks.has(normalizeLinkKey(r.link)))
    .map((r) => [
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
    ]);
  await appendSheetValues({
    token,
    spreadsheetId,
    tabName: "Manual Submissions",
    values: pafToAppend,
  });

  // Refresh reference/snapshot tabs (360 Scan, Repeat Channels, Official Channel)
  await writeRangeValues({
    token,
    spreadsheetId,
    range: "'360 Scan'!A1",
    values: [
      [
        "Link",
        "Description",
        "Channel Name",
        "Platform",
        "Channel Type",
        "AI Category",
        "Target Match",
        "Views",
      ],
      ...datasets.scan360.map((r) => [
        r.link,
        r.description,
        r.channelName,
        r.platform,
        r.channelType,
        r.aiCategory,
        r.targetMatch,
        r.views,
      ]),
    ],
  });
  const sid360 = sheetIds.get("360 Scan");
  if (typeof sid360 === "number") {
    await styleHeaderBlue({ token, spreadsheetId, sheetId: sid360, columnCount: 8 });
  }

  await writeRangeValues({
    token,
    spreadsheetId,
    range: "'Repeat Channels'!A1",
    values: [
      [
        "Channel / Handle",
        "Platform",
        "Followers",
        "Adverse Video Count",
        "Total Views",
        "Categories",
        "Top Video Link",
      ],
      ...datasets.repeatChannels.map((r) => [
        r.channelName,
        r.platform,
        r.followers,
        r.adverseCount,
        r.totalViews,
        r.categories,
        r.topVideoLink,
      ]),
    ],
  });
  const sidRepeat = sheetIds.get("Repeat Channels");
  if (typeof sidRepeat === "number") {
    await styleHeaderBlue({ token, spreadsheetId, sheetId: sidRepeat, columnCount: 7 });
  }

  await writeRangeValues({
    token,
    spreadsheetId,
    range: "'Official Channel'!A1",
    values: [
      ["Platform", "Channel", "Type", "Language", "Link"],
      ...datasets.officialChannels.map((r) => [
        r.platform,
        r.channel,
        r.type,
        r.language,
        r.link,
      ]),
    ],
  });
  const sidOfficial = sheetIds.get("Official Channel");
  if (typeof sidOfficial === "number") {
    await styleHeaderBlue({ token, spreadsheetId, sheetId: sidOfficial, columnCount: 5 });
  }

  if (env.GOOGLE_DRIVE_FOLDER_ID) {
    const xlsxBuffer = await buildOrmTrackerXlsxBuffer(
      options.items,
      [],
      options.targetSlug,
    );
    const uploaded = await uploadOrReplaceXlsxInDrive({
      token,
      folderId: env.GOOGLE_DRIVE_FOLDER_ID,
      fileName: `${options.targetSlug}-orm-tracker-latest.xlsx`,
      xlsxBuffer,
    });
    driveFileId = uploaded.fileId;
    driveFileUrl = uploaded.webViewLink;
  }

  logger.info("Synced ORM Tracker to Google Drive / Sheets", {
    spreadsheetId,
    driveFileId,
    overallAppended: overallToAppend.length,
    scanningAppended: scanningToAppend.length,
    pafAppended: pafToAppend.length,
  });

  return {
    synced: true,
    mode: "service_account",
    spreadsheetId,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    driveFileId,
    driveFileUrl,
    appendedCounts: {
      overallReport: overallToAppend.length,
      scanning: scanningToAppend.length,
      pafSubmission: pafToAppend.length,
    },
    updatedExistingCounts: {
      overallReport: existingOverallByLink.size,
      scanning: existingScanningLinks.size,
      pafSubmission: existingPafLinks.size,
    },
    message: `Synced to Google Sheets (+${overallToAppend.length} Overall Report, +${scanningToAppend.length} Scanning, +${pafToAppend.length} Manual Submissions).`,
  };
}
