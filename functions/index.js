const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentCreated, onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const animaFunctions = require("./services/animaFunctions");
const { defineSecret } = require("firebase-functions/params");
const { getProvider, listProviders } = require("./providers/providerFactory");
const { syncProvider } = require("./services/deviceSyncService");
const { publishEvent } = require("./services/eventBus");
const { getSyntheticPackDocument } = require("./config/clinflowSyntheticPack");
const { clinFlowEnabledFor, documentsEnabledFor, statementsEnabledFor, statementsSwitchedOn } = require("./services/moduleAccess");
const statements = require("./services/statementService");
const proofreading = require("./services/proofreadService");
const documentIntake = require("./services/documentIntakeService");
const actionPlans = require("./services/actionPlanService");
const { raiseComplianceAlert } = require("./services/complianceAlertService");
const sensorService = require("./services/sensorService");
const { sendPushForNotification, sendTestAlert } = require("./services/pushService");
const speechService = require("./services/speechService");
const { runTrainingReminders } = require("./services/trainingReminderService");
const complianceReminders = require("./services/complianceReminderService");
const { rolesToTell } = require("./services/fridgeAlertService");
const { API_VERSION, MODEL_ID, analyzeDocument, summariseAnalyzeResult } = require("./services/azureDocumentIntelligenceService");
const { extractClinicalFacts } = require("./services/azureOpenAiExtractionService");
const { appendGovernedAuditEvent } = require("./services/governedAuditService");
const { reportRoomIssue } = require("./services/roomIssueService");
const { recordSensePresenceTap } = require("./services/sensePresenceService");
const { createUserAccount, setUserActive, deleteUserAccount, createPasswordLink, resetUserMfa, setTemporaryPassword } = require("./services/userAccountService");
const { applyExceptions, getEffectiveCapabilities, hasCapability } = require("./services/roleCapabilities");
const { notifySarAssignment } = require("./services/notificationService");
const { listStaffDirectory } = require("./services/staffDirectoryService");
const { listSarsToChase, sendSarReminder } = require("./services/sarReminderService");
const { checkText: checkPatientText } = require("./services/patientGuard.cjs");
const { listRecipients, sendQualityOpportunity, updateQualityOpportunity } = require("./services/qualityOpportunityService");
const { sendDueNotifications } = require("./services/dueNotificationService");
const { sendKitNotification, replaceKitItemBatch } = require("./services/kitCheckService");
const { recordUsage } = require("./services/usageService");
const { routeQuestion, countRequest } = require("./services/orbRouterService");
const { phraseAnswer } = require("./services/orbPhraseService");
const { reviewSummary, staffWords } = require("./services/rotaReviewService");
const { rotaRequest } = require("./services/rotaRequestService");
const { runRetention } = require("./services/retentionService");
const { sendTeamMessage, findColleagues } = require("./services/teamMessageService");
const { sendTeamReport } = require("./services/teamReportService");
const { replyToMessage } = require("./services/messageReplyService");
const { raiseFridgeAlert } = require("./services/fridgeAlertService");
const { getOrbCapabilities } = require("./services/orbScope");
const { notifySignificantEvent } = require("./services/significantEventNotify");
const { runStockReview } = require("./services/stockReviewService");
const { buildAuditEntry } = require("./services/timesheetAuditService");
const { queryAuditEntry, queryNotices, enrichment } = require("./services/timesheetQueryService");
const { notifyIssueReport } = require("./services/issueReportNotify");
const { runTimesheetReminders, statusNotice, deliver: deliverNotices } = require("./services/timesheetReminderService");

initializeApp();
const db = getFirestore();

const TUYA_SECRETS = [
  "TUYA_ACCESS_ID",
  "TUYA_ACCESS_SECRET",
  "TUYA_TEST_DEVICE_ID",
];

const AZURE_DOCUMENT_INTELLIGENCE_KEY = defineSecret("AZURE_DOCUMENT_INTELLIGENCE_KEY");
const AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT = defineSecret("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT");
const AZURE_OPENAI_KEY = defineSecret("AZURE_OPENAI_KEY");
const AZURE_OPENAI_ENDPOINT = defineSecret("AZURE_OPENAI_ENDPOINT");
const AZURE_OPENAI_DEPLOYMENT = defineSecret("AZURE_OPENAI_DEPLOYMENT");
const CLINFLOW_MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

function assertSignedIn(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Sign in is required to use Primovex cloud services.");
  }
}

// These used to check profile.permissions (a nested-map shape the app never
// actually writes onto users/{uid} — capabilities are computed client-side
// from the user's role, see capabilities.js's getCapabilitiesForProfile), so
// every role except the literal "System Admin" was silently denied here
// regardless of what their role actually grants — same bug class fixed in
// firestore.rules' hasPermission() after Craig hit it on SARs. Fixed to
// derive capabilities from role the same way, via roleCapabilities.js.
async function assertConnectManager(request) {
  assertSignedIn(request);
  const profile = await db.collection("users").doc(request.auth.uid).get();
  const data = profile.data() || {};
  if (data.role === "System Admin") return;
  const capabilities = await getEffectiveCapabilities(db, data.role, data);
  if (!hasCapability(capabilities, "connect.manageDevices")) {
    throw new HttpsError("permission-denied", "Connect device management permission is required.");
  }
}

// Returns the caller's role once admin.access is confirmed, so callers that
// need to know whether the caller is a *real* System Admin (not just
// admin.access-capable — e.g. createUserAccount granting the System Admin
// role itself) don't need a second profile read.
async function assertAdmin(request) {
  assertSignedIn(request);
  const profile = await db.collection("users").doc(request.auth.uid).get();
  const data = profile.data() || {};
  if (data.role === "System Admin") return data.role;
  const capabilities = await getEffectiveCapabilities(db, data.role, data);
  if (!hasCapability(capabilities, "admin.access")) {
    throw new HttpsError("permission-denied", "Admin access is required.");
  }
  return data.role;
}

async function requireClinFlowCapture(request) {
  assertSignedIn(request);
  // ClinFlow sends documents to an outside processor, so the practice's switch is enforced here, not just on screen
  const config = await db.collection("practice_config").doc("main").get();
  if (!clinFlowEnabledFor(config.data(), request.auth.uid)) {
    throw new HttpsError("permission-denied", "ClinFlow is switched off for this practice.");
  }
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  const profile = snapshot.data() || {};
  if (profile.role !== "System Admin") {
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    if (!hasCapability(capabilities, "clinflow.capture")) {
      throw new HttpsError("permission-denied", "ClinFlow capture permission is required.");
    }
  }
  return profile;
}

// Document intake: the practice's switch (Practice Admin > Module Access > Document reading, off unless deliberately turned on) and the documents.intake permission are both enforced here,
// because the document goes to an outside processor (Azure) and must not depend on a screen hiding the button.
async function requireDocumentIntake(request, kind = "auto") {
  assertSignedIn(request);
  const config = await db.collection("practice_config").doc("main").get();
  if (!documentsEnabledFor(config.data(), request.auth.uid)) {
    throw new HttpsError("permission-denied", "Document reading is switched off for this practice.");
  }
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  const profile = snapshot.data() || {};
  if (profile.role !== "System Admin") {
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    // an action plan goes into the audit and assurance calendar: only whoever manages that calendar may have one read
    if (kind === "actionplan") {
      if (!hasCapability(capabilities, "assurance.manage")) throw new HttpsError("permission-denied", "Only whoever manages the audit and assurance calendar can read a document into it.");
      return profile;
    }
    // documents.intake reads any kind; whoever can change stock (inventory.write) may read a delivery note and nothing else (see intakeAccess)
    const access = documentIntake.intakeAccess({ kind, hasIntake: hasCapability(capabilities, "documents.intake"), hasStockWrite: hasCapability(capabilities, "inventory.write") });
    if (!access.allowed) throw new HttpsError("permission-denied", access.message);
  }
  return profile;
}

// Send to Anima: the drop box for scanned letters and the work PC that saves them into the Anima folder (functions/services/animaFunctions.js)
Object.assign(exports, animaFunctions({ db, onCall, onSchedule, HttpsError, assertSignedIn, getEffectiveCapabilities, hasCapability }));

const DOCUMENT_INTAKE_DAILY_LIMIT = 60; // a few a day is normal; this only stops a runaway

// Reads a dropped certificate, COSHH safety data sheet or delivery note and suggests the register fields (or the stock to book in) from it. Suggestion only: the person checks and saves on the normal form.
// Stored: who, when, what kind, the file's size and fingerprint, and whether it worked. NOT stored: the document or anything read from it.
exports.readDocumentForRegister = onCall(
  {
    region: "europe-west2",
    timeoutSeconds: 150,
    memory: "512MiB",
    maxInstances: 3,
    concurrency: 1,
    secrets: [AZURE_DOCUMENT_INTELLIGENCE_KEY, AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT, AZURE_OPENAI_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT],
  },
  async (request) => {
    const wanted = String(request.data?.kind || "auto");
    if (!["auto", "certificate", "coshh", "delivery", "actionplan"].includes(wanted)) throw new HttpsError("invalid-argument", "Unknown kind of document.");
    await requireDocumentIntake(request, wanted);
    let upload;
    try { upload = documentIntake.decodeUpload(request.data || {}); } catch (problem) { throw new HttpsError("invalid-argument", problem.message); }

    // a simple daily cap per person (equality filters only, so no extra index is needed)
    const dayKey = new Date().toISOString().slice(0, 10);
    const today = await db.collection("document_intake_events").where("actorUid", "==", request.auth.uid).where("dayKey", "==", dayKey).count().get();
    if (today.data().count >= DOCUMENT_INTAKE_DAILY_LIMIT) throw new HttpsError("resource-exhausted", "That is the most documents one person can read in a day. Try again tomorrow.");

    const eventRef = db.collection("document_intake_events").doc();
    await eventRef.set({
      schemaVersion: 1,
      status: "submitted",
      requestedKind: wanted,
      fileKind: upload.kind,
      fileSha256: upload.sha256,
      fileBytes: upload.bytes.length,
      actorUid: request.auth.uid,
      dayKey,
      documentStored: false,
      extractedTextStored: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    try {
      const analysed = await analyzeDocument({
        endpoint: AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT.value(),
        key: AZURE_DOCUMENT_INTELLIGENCE_KEY.value(),
        base64Source: upload.base64,
        pages: upload.canLimitPages ? (wanted === "actionplan" ? "1-20" : "1-6") : undefined,
      });
      const ocrText = String(analysed?.analyzeResult?.content || "");
      const pageCount = (analysed?.analyzeResult?.pages || []).length;
      if (ocrText.replace(/\s+/g, "").length < 40) {
        await eventRef.set({ status: "unreadable", pageCount, completedAt: FieldValue.serverTimestamp() }, { merge: true });
        throw new HttpsError("failed-precondition", "I could not read any text from that. Try a clearer photo or the PDF itself.");
      }
      if (wanted === "actionplan") {
        const existing = (await db.collection("assurance_items").get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((i) => i.active !== false);
        const guarded = actionPlans.withoutPeople(ocrText, staffWords(await listStaffDirectory({ db })));
        const plan = await actionPlans.extractActionPlan({
          endpoint: AZURE_OPENAI_ENDPOINT.value(), key: AZURE_OPENAI_KEY.value(), deployment: AZURE_OPENAI_DEPLOYMENT.value(), ocrText: guarded.text, existing,
        });
        if (guarded.removed) plan.warnings.push(`${guarded.removed} detail${guarded.removed === 1 ? "" : "s"} that could identify someone (a name, number or address) ${guarded.removed === 1 ? "was" : "were"} blanked before it was read.`);
        await eventRef.set({ status: "succeeded", kind: "actionplan", pageCount, completedAt: FieldValue.serverTimestamp() }, { merge: true });
        return { ok: true, analysisId: eventRef.id, kind: "actionplan", fileName: upload.fileName, pageCount, ...plan };
      }
      const result = await documentIntake.extractDocumentFields({
        endpoint: AZURE_OPENAI_ENDPOINT.value(),
        key: AZURE_OPENAI_KEY.value(),
        deployment: AZURE_OPENAI_DEPLOYMENT.value(),
        ocrText,
        kind: wanted,
        options: request.data?.options,
      });
      await eventRef.set({ status: "succeeded", kind: result.kind, pageCount, completedAt: FieldValue.serverTimestamp() }, { merge: true });
      // A Word, Excel or PowerPoint file, or a photo the app could not turn into a PDF, cannot be kept as the record (the registers only hold PDFs), so the text that was read is
      // handed back to the same person to make a clearly labelled text copy from. Nothing is kept here.
      const textCopy = upload.needsTextCopy ? ocrText.slice(0, 24000) : "";
      return { ok: true, analysisId: eventRef.id, fileName: upload.fileName, fileSha256: upload.sha256, pageCount, fileKind: upload.kind, textCopy, ...result };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      console.error("Document intake failed", { eventId: eventRef.id, message: error?.message });
      await eventRef.set({ status: "failed", failureCategory: "provider_error", completedAt: FieldValue.serverTimestamp() }, { merge: true });
      throw new HttpsError("internal", "That document could not be read just now. Try again, or fill the form in by hand.");
    }
  }
);

exports.recordGovernedAuditEvent = onCall(
  { region: "europe-west2", timeoutSeconds: 15, memory: "256MiB" },
  async (request) => {
    assertSignedIn(request);
    const profileSnapshot = await db.collection("users").doc(request.auth.uid).get();
    if (!profileSnapshot.exists) {
      throw new HttpsError("failed-precondition", "A Primovex user profile is required for governed audit logging.");
    }
    return appendGovernedAuditEvent({
      db,
      auth: request.auth,
      data: request.data,
      profile: profileSnapshot.data() || {},
    });
  }
);

function decodeApprovedSyntheticPdf(data) {
  if (data?.dataMode !== "synthetic" || data?.syntheticAttestation !== true) {
    throw new HttpsError("failed-precondition", "Confirm that this is synthetic test data before analysis.");
  }
  const base64 = String(data?.documentBase64 || "");
  if (!base64 || base64.length > Math.ceil(CLINFLOW_MAX_DOCUMENT_BYTES * 4 / 3) + 16) {
    throw new HttpsError("invalid-argument", "Choose a PDF no larger than 4 MB.");
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new HttpsError("invalid-argument", "The document encoding is invalid.");
  }
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > CLINFLOW_MAX_DOCUMENT_BYTES || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new HttpsError("invalid-argument", "Only a valid PDF up to 4 MB can be analysed.");
  }
   const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const packDocument = getSyntheticPackDocument(sha256) || { id: "attested-upload", title: "Attested anonymised document", expected: [] };
  return { base64, bytes, sha256, packDocument, isKnownPackDocument: Boolean(getSyntheticPackDocument(sha256)) };
}

function safeFileName(value) {
  return String(value || "synthetic-document.pdf").replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 140);
}

exports.clinFlowDocumentIntelligenceHealth = onCall(
  {
    region: "europe-west2",
    secrets: [AZURE_DOCUMENT_INTELLIGENCE_KEY, AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT],
  },
  async (request) => {
    await requireClinFlowCapture(request);
    return {
      ok: true,
      mode: "synthetic-pack-only",
      provider: "Azure AI Document Intelligence",
      modelId: MODEL_ID,
      apiVersion: API_VERSION,
      configured: Boolean(AZURE_DOCUMENT_INTELLIGENCE_KEY.value() && AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT.value()),
      limits: { maxBytes: CLINFLOW_MAX_DOCUMENT_BYTES, maxPages: 2 },
      checkedAt: new Date().toISOString(),
    };
  }
);

exports.analyzeSyntheticClinFlowDocument = onCall(
  {
    region: "europe-west2",
    timeoutSeconds: 120,
    memory: "512MiB",
    // Letters now arrive from the Incoming scans folder as well as by hand, so a few can be read at once: up to 3 at a time, each on its own instance
    maxInstances: 3,
    concurrency: 1,
    secrets: [AZURE_DOCUMENT_INTELLIGENCE_KEY, AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT, AZURE_OPENAI_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT],
  },
  async (request) => {
    const profile = await requireClinFlowCapture(request);
    const decoded = decodeApprovedSyntheticPdf(request.data || {});
    const fileName = safeFileName(request.data?.fileName);
    const practiceId = String(profile.practiceId || profile.organisationId || profile.organizationId || "primary");
    const siteId = String(profile.siteId || "SITE-MAIN");
    const eventRef = db.collection("clinflow_analysis_events").doc();

    await eventRef.set({
      schemaVersion: 1,
      dataMode: "synthetic",
      provider: "azure-document-intelligence",
      modelId: MODEL_ID,
      apiVersion: API_VERSION,
      status: "submitted",
      fileName,
      fileSha256: decoded.sha256,
      packDocumentId: decoded.packDocument.id,
      fileBytes: decoded.bytes.length,
      practiceId,
      siteId,
      actorUid: request.auth.uid,
      retentionClass: "synthetic_analysis_metadata_only",
      documentStored: false,
      extractedTextStored: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    try {
      const providerResult = await analyzeDocument({
        endpoint: AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT.value(),
        key: AZURE_DOCUMENT_INTELLIGENCE_KEY.value(),
        base64Source: decoded.base64,
      });
      const result = summariseAnalyzeResult(providerResult, decoded.packDocument);
      // The 5 bundled sample letters already have a hand-verified extraction
      // path client-side (ClinFlow's known-answer demo). Anything else is a
      // real attested document with no pre-written answers, so this is where
      // actual document understanding happens — everything it returns is
      // still routed through ClinFlow's existing "suggestion only, human
      // review required" workflow, unchanged.
      if (!decoded.isKnownPackDocument) {
        try {
          result.llmExtraction = await extractClinicalFacts({
            endpoint: AZURE_OPENAI_ENDPOINT.value(),
            key: AZURE_OPENAI_KEY.value(),
            deployment: AZURE_OPENAI_DEPLOYMENT.value(),
            ocrText: result.content,
          });
        } catch (extractionError) {
          console.error("ClinFlow LLM extraction failed", { eventId: eventRef.id, message: extractionError?.message });
          result.llmExtractionError = extractionError?.message || "Extraction was unavailable.";
        }
      }
      await eventRef.set({
        status: "succeeded",
        pageCount: result.pageCount,
        wordCount: result.wordCount,
        averageConfidence: result.averageConfidence,
        groundTruthScore: result.groundTruthScore,
        completedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { ok: true, analysisId: eventRef.id, fileName, fileSha256: decoded.sha256, result };
    } catch (error) {
      console.error("ClinFlow Azure analysis failed", { eventId: eventRef.id, message: error?.message });
      await eventRef.set({
        status: "failed",
        failureCategory: "provider_error",
        completedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      throw new HttpsError("unavailable", error?.message || "Azure Document Intelligence is unavailable.");
    }
  }
);

exports.connectCloudHealth = onCall({ region: "europe-west2", secrets: TUYA_SECRETS }, async (request) => {
  assertSignedIn(request);
  const providerId = request.data?.providerId || "simulator";
  const provider = getProvider(providerId);
  const health = await provider.getHealth(request.data?.settings || {});
  return {
    status: "online",
    service: "MedTrak Connect Cloud",
    version: "0.9.30",
    provider: providerId,
    providerHealth: health,
    providers: listProviders(),
    checkedAt: new Date().toISOString(),
  };
});

exports.syncConnectProvider = onCall({ region: "europe-west2", secrets: TUYA_SECRETS }, async (request) => {
  await assertConnectManager(request);
  const providerId = request.data?.providerId || "simulator";
  const result = await syncProvider(providerId, request.data?.settings || {});
  return {
    ok: true,
    ...result,
  };
});

exports.ingestConnectReading = onCall({ region: "europe-west2" }, async (request) => {
  // The equivalent client-side write (connect_device_readings' Firestore
  // rule) requires connect.manageDevices — this Cloud Function bypasses
  // Firestore rules via the Admin SDK, so it must enforce the same capability
  // itself, or any signed-in user (any role) could inject fabricated
  // cold-chain readings (e.g. a fake "in range" vaccine fridge temperature).
  await assertConnectManager(request);
  const reading = request.data?.reading;
  if (!reading?.deviceId) {
    throw new HttpsError("invalid-argument", "reading.deviceId is required.");
  }
  await db.collection("connect_device_readings").add({
    ...reading,
    source: reading.source || "manual-cloud-ingest",
    recordedAt: FieldValue.serverTimestamp(),
  });
  await publishEvent("connect.reading.ingested", {
    provider: reading.provider || "manual",
    deviceId: reading.deviceId,
    summary: `Reading received for ${reading.deviceId}.`,
    severity: "info",
  });
  return { ok: true };
});

exports.reportRoomIssue = onCall({ region: "europe-west2" }, async (request) => {
  assertSignedIn(request);
  const { roomId, roomName, note } = request.data || {};
  if (!String(note || "").trim()) {
    throw new HttpsError("invalid-argument", "Add a short note describing the issue.");
  }
  const profileSnap = await db.collection("users").doc(request.auth.uid).get();
  const profile = profileSnap.data() || {};
  const practiceId = profile.practiceId || profile.organisationId || profile.organizationId || null;
  const reporterName = profile.displayName || request.auth.token?.name || request.auth.token?.email || "Cleaning team";

  const result = await reportRoomIssue(db, {
    roomId,
    roomName,
    note: String(note).trim(),
    reporterUid: request.auth.uid,
    reporterName,
    practiceId,
  });

  if (!result.notifiedCount) {
    throw new HttpsError("failed-precondition", "No Caretaker or Practice Manager is set up to receive this yet — ask an admin to add one in Practice Admin.");
  }
  return result;
});

// Called by the invisible native NfcSightingActivity (Android) when a Sense
// room tag is tapped with Primovex closed, using a cached ID token rather
// than a live client SDK session — see AuthContext.jsx's onIdTokenChanged
// bridge and NfcSightingActivity.kt.
exports.recordSensePresenceTap = onCall({ region: "europe-west2", timeoutSeconds: 15, memory: "256MiB" }, async (request) => {
  assertSignedIn(request);
  const profileSnapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!profileSnapshot.exists) {
    throw new HttpsError("failed-precondition", "A Primovex user profile is required to record a location.");
  }
  return recordSensePresenceTap({
    db,
    auth: request.auth,
    data: request.data,
    profile: profileSnapshot.data() || {},
  });
});

exports.createUserAccount = onCall({ region: "europe-west2" }, async (request) => {
  const callerRole = await assertAdmin(request);
  const { displayName, email, signInName, role } = request.data || {};
  // admin.access (granted to Practice Manager, not just System Admin) is
  // enough to add ordinary staff accounts, but minting another System Admin
  // is a strictly higher-trust action reserved for an actual System Admin —
  // otherwise admin.access alone becomes a path to self-escalate.
  if (role === "System Admin" && callerRole !== "System Admin") {
    throw new HttpsError("permission-denied", "Only a System Admin can create another System Admin account.");
  }
  const result = await createUserAccount({ displayName, email, signInName, role, creatorUid: request.auth.uid });
  if (result.temporaryPassword) {
    try {
      const callerProfile = await db.collection("users").doc(request.auth.uid).get();
      await appendGovernedAuditEvent({ db, auth: request.auth, profile: callerProfile.data() || {}, data: { action: "admin.user.created-without-email", module: "administration", targetType: "user", targetId: result.uid, summary: "Account created with a sign-in name and a temporary password", classification: "security" } });
    } catch (error) {
      console.error("No-email account audit event failed", { message: error?.message });
    }
  }
  return result;
});

// A new temporary password for someone with no email address (the person must choose their own at their next sign-in).
exports.setTemporaryPassword = onCall({ region: "europe-west2" }, async (request) => {
  const callerRole = await assertAdmin(request);
  const { uid } = request.data || {};
  const result = await setTemporaryPassword({ uid, callerRole });
  try {
    const callerProfile = await db.collection("users").doc(request.auth.uid).get();
    await appendGovernedAuditEvent({ db, auth: request.auth, profile: callerProfile.data() || {}, data: { action: "admin.user.temporary-password-set", module: "administration", targetType: "user", targetId: result.uid, summary: "New temporary password set for an account with no email address", classification: "security" } });
  } catch (error) {
    console.error("Temporary-password audit event failed", { message: error?.message });
  }
  return result;
});

exports.createPasswordLink = onCall({ region: "europe-west2" }, async (request) => {
  const callerRole = await assertAdmin(request);
  const { uid } = request.data || {};
  const result = await createPasswordLink({ uid, callerRole });

  // Issuing a credential-setting link is exactly the kind of action an audit
  // trail exists for. Best-effort: a failed audit write must not leave an
  // administrator unable to get someone back into the system.
  try {
    const callerProfile = await db.collection("users").doc(request.auth.uid).get();
    await appendGovernedAuditEvent({
      db,
      auth: request.auth,
      profile: callerProfile.data() || {},
      data: {
        action: "admin.user.password-link-created",
        module: "administration",
        targetType: "user",
        targetId: result.uid,
        summary: "Password reset link generated for a user account",
        classification: "security",
      },
    });
  } catch (error) {
    console.error("Password-link audit event failed", { message: error?.message });
  }

  return result;
});

exports.resetUserMfa = onCall({ region: "europe-west2" }, async (request) => {
  const callerRole = await assertAdmin(request);
  const { uid } = request.data || {};
  const result = await resetUserMfa({ uid, callerUid: request.auth.uid, callerRole });

  // Removing someone's second factor is exactly what the audit ledger is for.
  // Best-effort: a failed audit write must not leave a locked-out person stuck.
  try {
    const callerProfile = await db.collection("users").doc(request.auth.uid).get();
    await appendGovernedAuditEvent({
      db,
      auth: request.auth,
      profile: callerProfile.data() || {},
      data: {
        action: "admin.user.mfa-reset",
        module: "administration",
        targetType: "user",
        targetId: result.uid,
        summary: "Two-step sign-in reset for a user account",
        classification: "security",
        metadata: { removed: result.removed },
      },
    });
  } catch (error) {
    console.error("MFA-reset audit event failed", { message: error?.message });
  }

  return result;
});

// Tells the person a SAR has been assigned to that it has. The app used to try
// to write this notification straight from the browser, which the Firestore
// rules refuse (clients can't create notifications), so no one ever received
// one. The content is built here from the SAR itself; the caller only names
// the SAR, and must be on the SAR team (the same people the rules let assign one).
exports.notifySarAssignment = onCall({ region: "europe-west2" }, async (request) => {
  assertSignedIn(request);
  const callerProfile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  if (callerProfile.role !== "System Admin") {
    const capabilities = await getEffectiveCapabilities(db, callerProfile.role, callerProfile);
    if (!hasCapability(capabilities, "governance.manageSars")) {
      throw new HttpsError("permission-denied", "SAR management permission is required.");
    }
  }
  const { sarId } = request.data || {};
  return notifySarAssignment({
    db,
    callerUid: request.auth.uid,
    callerName: callerProfile.displayName || callerProfile.email || "Primovex",
    sarId,
  });
});

// The SAR reminder bell. The Practice Manager, and the line manager of the person a SAR is assigned to, can remind that person
// that it needs prioritising. Both calls decide who the caller is from their own account and the organisation chart, never from
// anything the app sends (see services/sarReminderService.js).
exports.listSarsToChase = onCall({ region: "europe-west2" }, async (request) => {
  assertSignedIn(request);
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  return listSarsToChase({ db, uid: request.auth.uid, profile });
});

exports.sendSarReminder = onCall({ region: "europe-west2" }, async (request) => {
  assertSignedIn(request);
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  const { sarId } = request.data || {};
  return sendSarReminder({ db, uid: request.auth.uid, profile, sarId });
});

// Tells people about a significant event: the team when one is reported, a lead when assigned,
// reviewers when asked, an action's owner. The content is built here from the real records; the
// caller only names the event and the kind (see services/significantEventNotify.js).
exports.notifySignificantEvent = onCall({ region: "europe-west2", timeoutSeconds: 30 }, async (request) => {
  assertSignedIn(request);
  const callerProfile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  const capabilities = await getEffectiveCapabilities(db, callerProfile.role, callerProfile);
  const data = request.data || {};
  return notifySignificantEvent({
    db,
    callerUid: request.auth.uid,
    callerName: callerProfile.displayName || callerProfile.email || "Primovex",
    callerIsTeam: hasCapability(capabilities, "governance.seTeam"),
    seId: data.seId,
    kind: data.kind,
    targetUids: data.targetUids,
    actionId: data.actionId,
  });
});

// The staff list behind the SAR "Assigned To" / "Manager for Escalation"
// pickers. A SAR team member who isn't an administrator can't read the users
// collection directly (the rules keep email addresses and roles private), so
// they got an empty list; this returns just an id, a name and the role, to the
// people who need to pick someone.
exports.listStaffDirectory = onCall({ region: "europe-west2" }, async (request) => {
  assertSignedIn(request);
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  if (profile.role !== "System Admin") {
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    const allowed = hasCapability(capabilities, "governance.manageSars")
      || hasCapability(capabilities, "governance.concernsTeam")
      || hasCapability(capabilities, "governance.seTeam") // picking leads, reviewers and action owners for a significant event
      || hasCapability(capabilities, "admin.access")
      || hasCapability(capabilities, "inventory.verify") // choosing a colleague to message from a kit check
      || hasCapability(capabilities, "temperature.write") // naming who took a reading or opened an incident
      || hasCapability(capabilities, "temperature.resolveIncident") // naming who resolved a fridge incident
      || hasCapability(capabilities, "training.manage") // linking staff training records to accounts
      || hasCapability(capabilities, "training.manageClinical")
      || hasCapability(capabilities, "timesheets.manage") // linking timesheet staff to accounts and choosing line managers
      || hasCapability(capabilities, "itAssets.manage") // choosing who a laptop is assigned or lent to
      || hasCapability(capabilities, "rota.manage") // choosing the reception team for the rota
      || hasCapability(capabilities, "assurance.manage") // naming owners and deputies on the audit and assurance calendar
      || hasCapability(capabilities, "assurance.lead") // so a colleague's name in a review note is not taken for a patient's
      || hasCapability(capabilities, "audit.read"); // "Who's in today?" in Ask Primovex lists everyone with an account, with their last sign-in
    if (!allowed) throw new HttpsError("permission-denied", "You need SAR, concerns, fridge, admin or stock-verification access to list staff.");
  }
  return { staff: await listStaffDirectory({ db }) };
});

// Whoever does the kit checks (the people who can verify stock) - and System Admin.
async function assertCanVerifyStock(request) {
  assertSignedIn(request);
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  if (profile.role !== "System Admin") {
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    if (!hasCapability(capabilities, "inventory.verify")) {
      throw new HttpsError("permission-denied", "Stock verification permission is required.");
    }
  }
  return profile;
}

// A message to a colleague, or a reminder to yourself, from the phone's kit check.
// Delivered into the in-app inbox; clients can't create notifications themselves,
// and the content is built here from the real kit and the sender's own name.
exports.sendKitNotification = onCall({ region: "europe-west2" }, async (request) => {
  const profile = await assertCanVerifyStock(request);
  return sendKitNotification({
    db,
    callerUid: request.auth.uid,
    callerName: profile.displayName || profile.email || "A colleague",
    data: request.data || {},
  });
});

// The patient-identity guard for everything that goes to an AI: text that looks like it names a patient (or carries an NHS number, phone number,
// email, postcode or address) is refused before it is sent, whatever the app did. Colleagues' names are allowed. Audited by kind and count only,
// never the text. The rules are shared with the app (src/ai/guard/patientGuard.js, bundled to services/patientGuard.cjs).
let guardStaffCache = { at: 0, names: [] };
async function staffNamesForGuard() {
  if (Date.now() - guardStaffCache.at > 5 * 60 * 1000) {
    try { guardStaffCache = { at: Date.now(), names: (await listStaffDirectory({ db })).map((row) => row.label) }; } catch { /* keep the old list */ }
  }
  return guardStaffCache.names;
}
async function refuseIdentifiers({ request, profile, text, path }) {
  const guard = checkPatientText(String(text || ""), { allow: await staffNamesForGuard() });
  if (guard.ok) return false;
  appendGovernedAuditEvent({
    db, auth: request.auth, profile,
    data: {
      action: "orb.ai.blocked", module: "orb", targetType: "orb_request", classification: "operational",
      summary: "Ask Primovex refused text that looked like it could identify a patient",
      metadata: { path, kinds: [...new Set(guard.problems.map((p) => p.kind))], count: guard.problems.length },
    },
  }).catch((error) => console.error("Orb guard audit failed", { message: error?.message }));
  return true;
}

// The Orb's language layer: works out which approved read-only lookup a question in
// ordinary words is asking for. The model sees only the (scrubbed) question and the
// lookups this person may use, never any practice data; the lookup then runs in the
// app under their own permissions. Off unless an administrator turns it on
// (settings/orb.aiRouting), limited per person and per day.
exports.orbRoute = onCall(
  {
    region: "europe-west2",
    timeoutSeconds: 20,
    memory: "256MiB",
    secrets: [AZURE_OPENAI_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT],
  },
  async (request) => {
    assertSignedIn(request);
    const snapshot = await db.collection("users").doc(request.auth.uid).get();
    if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
    const profile = snapshot.data() || {};
    const capabilities = await getOrbCapabilities(db, profile);
    const startedAt = Date.now();
    if (await refuseIdentifiers({ request, profile, text: request.data?.question, path: "route" })) return { enabled: true, toolId: null, reason: "blocked-identifier", redactions: 0 };
    const result = await routeQuestion({
      db,
      uid: request.auth.uid,
      capabilities,
      question: request.data?.question,
      azure: { endpoint: AZURE_OPENAI_ENDPOINT.value(), key: AZURE_OPENAI_KEY.value(), deployment: AZURE_OPENAI_DEPLOYMENT.value() },
    });
    if (result.enabled && result.reason !== "empty" && result.reason !== "no-tools") {
      // Which lookup was chosen, never the question's words.
      appendGovernedAuditEvent({
        db,
        auth: request.auth,
        profile,
        data: {
          action: "orb.ai.route",
          module: "orb",
          targetType: "orb_request",
          summary: result.toolId ? "Orb language assistant chose a lookup" : "Orb language assistant found no matching lookup",
          classification: "operational",
          metadata: { tool: result.toolId || "none", reason: result.reason || "matched", redactions: result.redactions || 0, ms: Date.now() - startedAt },
        },
      }).catch((error) => console.error("Orb AI audit failed", { message: error?.message }));
    }
    // The client needs only the decision.
    const { detail, ...decision } = result;
    if (detail) console.warn("Orb language assistant unavailable", { detail });
    return decision;
  }
);

// The Orb's wording layer: puts an answer into friendlier words. Separate switch
// (settings/orb.aiPhrasing), off unless a System Admin turns it on. Sends the answer's
// facts (item, room and fridge names and counts) to the model, only for lookups cleared
// for it; any reply that changes a figure or drops a warning is discarded.
exports.orbPhrase = onCall(
  {
    region: "europe-west2",
    timeoutSeconds: 20,
    memory: "256MiB",
    secrets: [AZURE_OPENAI_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT],
  },
  async (request) => {
    assertSignedIn(request);
    const snapshot = await db.collection("users").doc(request.auth.uid).get();
    if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
    const profile = snapshot.data() || {};
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    const startedAt = Date.now();
    if (await refuseIdentifiers({ request, profile, text: request.data?.question, path: "phrase" })) return { enabled: true, text: null, reason: "blocked-identifier", redactions: 0 };
    const result = await phraseAnswer({
      db,
      uid: request.auth.uid,
      capabilities,
      toolId: String(request.data?.toolId || ""),
      question: request.data?.question,
      facts: request.data?.facts,
      azure: { endpoint: AZURE_OPENAI_ENDPOINT.value(), key: AZURE_OPENAI_KEY.value(), deployment: AZURE_OPENAI_DEPLOYMENT.value() },
    });
    if (result.enabled && result.reason !== "not-allowed" && result.reason !== "empty") {
      // Which lookup and whether the wording was used; never the text.
      appendGovernedAuditEvent({
        db,
        auth: request.auth,
        profile,
        data: {
          action: "orb.ai.phrase",
          module: "orb",
          targetType: "orb_request",
          summary: result.text ? "Orb language assistant reworded an answer" : "Orb language assistant's wording was not used",
          classification: "operational",
          metadata: { tool: String(request.data?.toolId || "").slice(0, 60), reason: result.reason || "reworded", redactions: result.redactions || 0, ms: Date.now() - startedAt },
        },
      }).catch((error) => console.error("Orb AI phrase audit failed", { message: error?.message }));
    }
    const { detail, ...decision } = result;
    if (detail) console.warn("Orb language assistant wording unavailable", { detail });
    return decision;
  }
);

// The reception rota check's written summary. Separate switch (settings/orb.aiRotaReview), off unless a System Admin turns it on, and only for the person who builds the rota or an administrator. The app
// sends the findings of its own check with every name replaced by "Person A", "Person B" ...; this refuses to call the model if a real staff name is still in them, and throws away a reply that is not
// faithful to the findings. Audited by counts only (never the findings or the summary).
exports.rotaReviewSummary = onCall(
  {
    region: "europe-west2",
    timeoutSeconds: 30,
    memory: "256MiB",
    secrets: [AZURE_OPENAI_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT],
  },
  async (request) => {
    assertSignedIn(request);
    const snapshot = await db.collection("users").doc(request.auth.uid).get();
    if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
    const profile = snapshot.data() || {};
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    const startedAt = Date.now();
    const result = await reviewSummary({
      db,
      uid: request.auth.uid,
      isAdmin: profile.role === "System Admin",
      capabilities,
      payload: request.data,
      azure: { endpoint: AZURE_OPENAI_ENDPOINT.value(), key: AZURE_OPENAI_KEY.value(), deployment: AZURE_OPENAI_DEPLOYMENT.value() },
    });
    if (result.enabled && result.reason !== "not-allowed") {
      appendGovernedAuditEvent({
        db,
        auth: request.auth,
        profile,
        data: {
          action: "rota.ai.review",
          module: "rota",
          targetType: "reception_rota",
          summary: result.ok ? "The reception rota check was summarised by the AI" : "The AI summary of the reception rota check was not used",
          classification: "operational",
          metadata: { findings: result.count || 0, reason: result.ok ? "summarised" : result.reason || "unknown", ms: Date.now() - startedAt },
        },
      }).catch((error) => console.error("Rota AI review audit failed", { message: error?.message }));
    }
    const { detail, ...decision } = result;
    if (detail) console.warn("Rota AI review unavailable", { detail });
    return decision;
  }
);

// The reception team's requests (swap a shift with a colleague, ask for an adjustment) and the coordinator's answers. Every step is made here because only the server can see everyone's rules and
// time off, check a swap against them and change the rota. Switched on by the Practice Manager (settings/rota.teamAccess). Audited by kind and count, never the details.
exports.rotaRequest = onCall(
  { region: "europe-west2", timeoutSeconds: 60, memory: "256MiB" },
  async (request) => {
    assertSignedIn(request);
    const snapshot = await db.collection("users").doc(request.auth.uid).get();
    if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
    const profile = snapshot.data() || {};
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    const result = await rotaRequest({ db, uid: request.auth.uid, profile, capabilities, isAdmin: profile.role === "System Admin", data: request.data || {} });
    if (result.audit) {
      appendGovernedAuditEvent({
        db,
        auth: request.auth,
        profile,
        data: { action: result.audit.action, module: "rota", targetType: "reception_rota_request", summary: result.audit.summary, classification: "operational", metadata: result.audit.metadata },
      }).catch((error) => console.error("Rota request audit failed", { message: error?.message }));
    }
    const { audit, ...decision } = result;
    return decision;
  }
);

// A short message to everyone with a role ("tell the HCA team BD blue needles need ordering"),
// started from the Orb after the person confirms it. Only someone who can write stock; refuses
// anything that looks like a patient identifier; limited per person; audited by team and count.
exports.orbTeamMessage = onCall({ region: "europe-west2", timeoutSeconds: 30 }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  const capabilities = await getOrbCapabilities(db, profile);
  const result = await sendTeamMessage({
    db,
    callerUid: request.auth.uid,
    callerName: profile.displayName || profile.email || "A colleague",
    capabilities,
    data: { role: request.data?.role, toUid: request.data?.toUid, text: request.data?.text, actionUrl: request.data?.actionUrl },
  });
  appendGovernedAuditEvent({
    db,
    auth: request.auth,
    profile,
    data: {
      action: "orb.team.message",
      module: "inventory",
      targetType: "team",
      targetId: String(result.role || "person").slice(0, 60),
      summary: result.role ? "A message was sent to a team through the Orb" : "A message was sent to a colleague through the Orb",
      classification: "operational",
      metadata: { role: result.role || null, recipients: result.sent },
    },
  }).catch((error) => console.error("Team message audit failed", { message: error?.message }));
  return result;
});

// "Report an issue" on the phone for anything but the building: into the Inbox of the team for that area.
// Refuses patient details; limited per person; audited by area and count, never the words.
exports.reportToTeam = onCall({ region: "europe-west2", timeoutSeconds: 30 }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  if (profile.active === false) throw new HttpsError("permission-denied", "This account is not active.");
  const result = await sendTeamReport({
    db,
    callerUid: request.auth.uid,
    callerName: profile.displayName || profile.email || "A colleague",
    data: { area: request.data?.area, title: request.data?.title, note: request.data?.note, dueOn: request.data?.dueOn },
  });
  appendGovernedAuditEvent({
    db,
    auth: request.auth,
    profile,
    data: {
      action: "issue.team.report",
      module: "operations",
      targetType: "team",
      targetId: String(result.area).slice(0, 60),
      summary: "An issue was reported to a team",
      classification: "operational",
      metadata: { area: result.area, recipients: result.sent },
    },
  }).catch((error) => console.error("Team report audit failed", { message: error?.message }));
  return result;
});

// ---- Clinician statements for a concern -------------------------------------------------------------------------------------
// The concerns team asks (signed in, with the concerns-team permission, and the practice's switch on for them); the clinician writes from a link with no login (open and save); signing and sending needs
// a signed-in Primovex user. Off unless the practice has switched it on, enforced here and not only on the screens.
async function requireStatementsTeam(request) {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  if (profile.active === false) throw new HttpsError("permission-denied", "This account is not active.");
  const config = await db.collection("practice_config").doc("main").get();
  if (!statementsEnabledFor(config.data(), request.auth.uid)) throw new HttpsError("permission-denied", "Staff statements are switched off for this practice.");
  if (profile.role !== "System Admin") {
    const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
    if (!hasCapability(capabilities, "governance.concernsTeam")) throw new HttpsError("permission-denied", "You need concerns team access to ask for a statement.");
  }
  return { profile, name: profile.displayName || profile.email || "A colleague" };
}
async function requireStatementsOn() {
  const config = await db.collection("practice_config").doc("main").get();
  if (!statementsSwitchedOn(config.data())) throw new HttpsError("failed-precondition", "Staff statements are not switched on for this practice.");
}

// Spelling and grammar help while writing a statement (never changes what is said). Off unless the practice turns it on; no login, only the statement link. See services/proofreadService.js.
exports.statementProofread = onCall(
  { region: "europe-west2", timeoutSeconds: 60, memory: "256MiB", maxInstances: 5, secrets: [AZURE_OPENAI_KEY, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_DEPLOYMENT] },
  async (request) => {
    await requireStatementsOn();
    return proofreading.proofread({
      db, token: request.data?.token, text: request.data?.text,
      azure: { endpoint: AZURE_OPENAI_ENDPOINT.value(), key: AZURE_OPENAI_KEY.value(), deployment: AZURE_OPENAI_DEPLOYMENT.value() },
    });
  }
);

exports.createStatementRequest = onCall({ region: "europe-west2", timeoutSeconds: 30 }, async (request) => {
  const { name } = await requireStatementsTeam(request);
  const d = request.data || {};
  return statements.createRequest({ db, callerUid: request.auth.uid, callerName: name, data: { concernId: d.concernId, clinicianUid: d.clinicianUid, clinicianName: d.clinicianName, concerns: d.concerns, dueOn: d.dueOn } });
});

exports.withdrawStatementRequest = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  const { name } = await requireStatementsTeam(request);
  return statements.withdrawRequest({ db, callerUid: request.auth.uid, callerName: name, requestId: request.data?.requestId });
});

// no sign-in: the link is the key
exports.statementOpen = onCall({ region: "europe-west2", timeoutSeconds: 20, maxInstances: 5 }, async (request) => {
  await requireStatementsOn();
  const view = await statements.openStatement({ db, token: request.data?.token });
  const config = await db.collection("practice_config").doc("main").get();
  return { ...view, aiHelp: config.data()?.statementAiHelp === true };
});

exports.statementSave = onCall({ region: "europe-west2", timeoutSeconds: 20, maxInstances: 5 }, async (request) => {
  await requireStatementsOn();
  return statements.saveStatement({ db, token: request.data?.token, content: request.data?.content });
});

// signed in: whoever signs is recorded
exports.statementSend = onCall({ region: "europe-west2", timeoutSeconds: 30, maxInstances: 5 }, async (request) => {
  assertSignedIn(request);
  await requireStatementsOn();
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  const d = request.data || {};
  return statements.sendStatement({
    db, token: d.token, content: d.content, method: d.method === "typed" ? "typed" : "drawn", signature: d.signature, typedName: d.typedName, confirmedNoNames: d.confirmedNoNames === true, callerUid: request.auth.uid,
    // the signing is written to the audit log first: no audit entry, no signature
    audit: ({ requestId, method, namesChecked }) => appendGovernedAuditEvent({
      db, auth: request.auth, profile,
      data: { action: "governance.statement.signed", module: "governance", targetType: "concern_statement", targetId: requestId, summary: `A staff statement was signed and sent (${method === "typed" ? "typed name and date" : "drawn signature"})`, classification: "governance", metadata: { method, namesChecked } },
    }),
  });
});

// A reply to a message from a colleague, sent from the message card. Goes back to whoever sent that message;
// refuses patient details; limited per person; audited without the words.
exports.replyToMessage = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  if (profile.active === false) throw new HttpsError("permission-denied", "This account is not active.");
  const result = await replyToMessage({
    db,
    callerUid: request.auth.uid,
    callerName: profile.displayName || profile.email || "A colleague",
    data: { notificationId: request.data?.notificationId, quick: request.data?.quick, text: request.data?.text },
  });
  appendGovernedAuditEvent({
    db,
    auth: request.auth,
    profile,
    data: {
      action: "message.reply",
      module: "inventory",
      targetType: "message",
      targetId: String(request.data?.notificationId || "").slice(0, 60),
      summary: "A reply to a colleague's message was sent",
      classification: "operational",
      metadata: { quick: request.data?.quick ? String(request.data.quick).slice(0, 30) : null },
    },
  }).catch((error) => console.error("Message reply audit failed", { message: error?.message }));
  return result;
});

// An out-of-range fridge reading: tells the roles ticked under Practice Admin (the Practice Manager by default)
// so the person who recorded it does not have to go looking. Only the person who opened the incident can ask,
// once per incident.
exports.raiseFridgeAlert = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  if (profile.active === false) throw new HttpsError("permission-denied", "This account is not active.");
  return raiseFridgeAlert({ db, callerUid: request.auth.uid, data: { incidentId: request.data?.incidentId } });
});

// A failed compliance check: tells the caretaker and the practice manager so the person who recorded it does not have
// to go looking. Only the person who opened the incident can ask, once per incident.
exports.raiseComplianceAlert = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  if (profile.active === false) throw new HttpsError("permission-denied", "This account is not active.");
  return raiseComplianceAlert({ db, callerUid: request.auth.uid, data: { incidentId: request.data?.incidentId } });
});

// Which colleague a first name (or first and last name) means, so the Orb can show who a message is going to
// before it is sent. Returns names and roles only.
exports.orbFindColleague = onCall({ region: "europe-west2", timeoutSeconds: 15 }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  const capabilities = await getOrbCapabilities(db, profile);
  return findColleagues({ db, callerUid: request.auth.uid, capabilities, words: request.data?.words });
});

// Weekly tidy-up so records about how people use the system are not kept indefinitely:
// sign-in sessions for 12 months, the Orb's request counters for 60 days. The audit ledger
// is not touched.
exports.scheduledRetention = onSchedule(
  { region: "europe-west2", schedule: "every sunday 03:30", timeZone: "Europe/London" },
  async () => {
    const result = await runRetention({ db });
    console.log("Retention clean-up", result);
  }
);

// The same clean-up, run on demand by an administrator (for example straight after the activity tracking stopped recording time, to remove the time already stored without waiting for Sunday).
exports.runRetentionNow = onCall({ region: "europe-west2", timeoutSeconds: 120 }, async (request) => {
  await assertAdmin(request);
  return runRetention({ db, rota: false }); // activity records only: the rota's records are cleaned up by the weekly job
});

// Sign-in and activity reporting: the app tells us which area of it a person is in
// and for how long. Identity and every time come from the server, and what is
// stored is areas of the app only. Read back by administrators and audit readers.
exports.recordUsage = onCall({ region: "europe-west2", timeoutSeconds: 15, memory: "256MiB" }, async (request) => {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  return recordUsage({ db, callerUid: request.auth.uid, profile: snapshot.data() || {}, data: request.data || {} });
});

// Swapping an item in a kit for a new batch during a check. Kits can only be edited
// directly by administrators, so this is the narrow route for the people doing the
// check: it changes one item's expected batch and expiry, nothing else, and is audited.
exports.replaceKitItemBatch = onCall({ region: "europe-west2" }, async (request) => {
  const profile = await assertCanVerifyStock(request);
  const callerName = profile.displayName || profile.email || "A colleague";
  const result = await replaceKitItemBatch({ db, callerUid: request.auth.uid, callerName, data: request.data || {} });

  try {
    await appendGovernedAuditEvent({
      db,
      auth: request.auth,
      profile,
      data: {
        action: "inventory.kit.item-replaced",
        module: "inventory",
        targetType: String(request.data?.collection || "kit"),
        targetId: String(request.data?.kitId || ""),
        summary: `Kit item replaced: ${result.itemName}`,
        classification: "operational",
        metadata: { itemId: String(request.data?.itemId || ""), previousBatch: result.previous.batch_number, newBatch: result.now.batch_number, newExpiry: result.now.expiry_date },
      },
    });
  } catch (error) {
    console.error("Kit replacement audit event failed", { message: error?.message });
  }
  return result;
});

// Passing a quality or register opportunity found in a ClinFlow letter to a colleague, or to everyone with a role such as the business team. The records and
// notifications are written here because clients can never create them; the notification carries no patient details (the record, which only the sender and
// the recipient can read, does). The audit trail names the kind of opportunity, the role and the count, never the patient.
async function opportunityCaller(request) {
  assertSignedIn(request);
  const snapshot = await db.collection("users").doc(request.auth.uid).get();
  if (!snapshot.exists) throw new HttpsError("failed-precondition", "A Primovex user profile is required.");
  const profile = snapshot.data() || {};
  if (profile.active === false) throw new HttpsError("permission-denied", "This account is not active.");
  const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
  return { profile, capabilities };
}

exports.listOpportunityRecipients = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  const { capabilities } = await opportunityCaller(request);
  return listRecipients({ db, callerUid: request.auth.uid, capabilities });
});

exports.sendQualityOpportunity = onCall({ region: "europe-west2", timeoutSeconds: 30 }, async (request) => {
  const { profile, capabilities } = await opportunityCaller(request);
  const result = await sendQualityOpportunity({ db, callerUid: request.auth.uid, callerName: profile.displayName || profile.email || "A colleague", capabilities, data: request.data || {} });
  try {
    await appendGovernedAuditEvent({
      db, auth: request.auth, profile,
      data: {
        action: "clinflow.opportunity.send", module: "clinflow", targetType: "quality_opportunity", targetId: result.groupId,
        summary: `${result.kind === "triage" ? "A triage item" : result.kind === "task" ? "A task" : "A quality opportunity"} was sent to ${result.toName ? "a colleague" : `the ${result.role} team`}`,
        classification: "operational",
        metadata: { kind: result.kind || "quality", recipients: result.sent, role: result.role || "", domain: result.domain || "", withDetails: Boolean(result.hadPatient), automatedTransmission: false },
      },
    });
  } catch (error) {
    console.error("Quality opportunity audit event failed", { message: error?.message });
  }
  return { sent: result.sent, role: result.role, toName: result.toName || null };
});

exports.updateQualityOpportunity = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  const { profile } = await opportunityCaller(request);
  const result = await updateQualityOpportunity({ db, callerUid: request.auth.uid, data: request.data || {} });
  try {
    await appendGovernedAuditEvent({
      db, auth: request.auth, profile,
      data: {
        action: "clinflow.opportunity.update", module: "clinflow", targetType: "quality_opportunity", targetId: result.id,
        summary: `${result.kind === "triage" ? "A triage item" : result.kind === "task" ? "A task" : "A quality opportunity"} was marked ${result.status}`, classification: "operational",
        metadata: { kind: result.kind || "quality", status: result.status, domain: result.domain || "", automatedTransmission: false },
      },
    });
  } catch (error) {
    console.error("Quality opportunity update audit event failed", { message: error?.message });
  }
  return { id: result.id, status: result.status };
});

exports.setUserActive = onCall({ region: "europe-west2" }, async (request) => {
  await assertAdmin(request);
  const { uid, active } = request.data || {};
  return setUserActive({ uid, active, actorUid: request.auth.uid });
});

exports.deleteUserAccount = onCall({ region: "europe-west2" }, async (request) => {
  await assertAdmin(request);
  const { uid } = request.data || {};
  return deleteUserAccount({ uid, actorUid: request.auth.uid });
});

// Due-soon and overdue notifications for SARs and concerns, into each person's
// in-app inbox, every morning at 07:30 London time. The person a SAR/concern is
// assigned to is told when it is due within two days and again when it goes
// overdue; a SAR's escalation manager is told only once it is overdue. Each
// notification is created once (a fixed id per record, person and due date), so
// running every day never repeats one. See services/dueNotificationService.js.
// A daily look at the stock: items nobody has touched for six months (the person who last handled
// each is asked to do a stock take), and items that look like too much or too little for how fast
// they are really used (a summary to the stock controllers on Mondays). Writes the result the
// Alerts page shows. See services/stockReviewService.js.
exports.scheduledStockReview = onSchedule(
  {
    region: "europe-west2",
    schedule: "45 6 * * *",
    timeZone: "Europe/London",
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async () => {
    const result = await runStockReview({ db });
    console.log("Stock review", result);
  }
);

// "Refresh" on the Alerts page: re-works the list now. Sends no messages (the daily run does that).
exports.runStockReviewNow = onCall({ region: "europe-west2", timeoutSeconds: 120, memory: "512MiB" }, async (request) => {
  assertSignedIn(request);
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  const capabilities = await getEffectiveCapabilities(db, profile.role, profile);
  if (!hasCapability(capabilities, "inventory.write") && !hasCapability(capabilities, "inventory.verify")) {
    throw new HttpsError("permission-denied", "Stock permission is required.");
  }
  return runStockReview({ db, notify: false });
});

exports.scheduledDueNotifications = onSchedule(
  {
    region: "europe-west2",
    schedule: "30 7 * * *",
    timeZone: "Europe/London",
    timeoutSeconds: 120,
  },
  async () => {
    const result = await sendDueNotifications({ db });
    console.log("Due-date notifications", result);
  }
);

// The same job, run on demand by an administrator (Admin > Notifications), so
// the schedule can be tried without waiting for the morning.
exports.sendDueNotificationsNow = onCall({ region: "europe-west2", timeoutSeconds: 120 }, async (request) => {
  await assertAdmin(request);
  return sendDueNotifications({ db });
});

// ---------------------------------------------------------------------------
// Primovex's own temperature sensors (see services/sensorService.js).
// ---------------------------------------------------------------------------
const SENSOR_REPORT_URL = "https://europe-west2-medtrak-b1cad.cloudfunctions.net/sensorReport";

// The address to paste into the sensor's webhook. ${...} are filled in by the Shelly itself each time it reports.
const sensorWebhookUrl = (id, key) =>
  `${SENSOR_REPORT_URL}?d=${id}&k=${key}&t=\${status["temperature:0"].tC}&h=\${status["humidity:0"].rh}&b=\${status["devicepower:0"].battery.percent}&r=\${status.wifi.rssi}`;

// Add a sensor, change it, give it a new key, or remove it. The key is only ever shown in the reply to a create or a rotate.
exports.manageSensor = onCall({ region: "europe-west2", timeoutSeconds: 30 }, async (request) => {
  await assertConnectManager(request);
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  const result = await sensorService.manageSensor({ db, callerUid: request.auth.uid, callerName: profile.displayName || profile.email || "", data: request.data || {} });
  return result.key ? { ...result, webhookUrl: sensorWebhookUrl(result.id, result.key) } : result;
});

// What a sensor calls each time it reports. Open to the internet, so it answers little and trusts only a matching key.
exports.sensorReport = onRequest({ region: "europe-west2", cors: false, maxInstances: 10, timeoutSeconds: 30 }, async (req, res) => {
  if (req.method !== "GET" && req.method !== "POST") { res.status(405).send("No"); return; }
  const parsed = sensorService.parseReport({ ...(req.query || {}), ...(typeof req.body === "object" && req.body ? req.body : {}) });
  if (!parsed.ok) { res.status(parsed.error === "Unknown sensor." ? 401 : 400).send(parsed.error); return; }
  try {
    const keyDoc = await db.collection("sensor_keys").doc(parsed.id).get();
    if (!keyDoc.exists || !sensorService.keyMatches(parsed.key, keyDoc.data()?.keyHash)) { res.status(401).send("Unknown sensor."); return; }
    const result = await sensorService.applyReport({ db, id: parsed.id, report: parsed.value, roles: await rolesToTell(db) });
    res.status(200).send(result.recorded ? "ok" : "ok (ignored)");
  } catch (error) {
    console.error("sensorReport failed", error?.message);
    res.status(500).send("Try again.");
  }
});

// Every ten minutes: tell the right people about any sensor that has stopped reporting.
exports.scheduledSensorWatch = onSchedule(
  { region: "europe-west2", schedule: "every 10 minutes", timeZone: "Europe/London" },
  async () => {
    await sensorService.checkSilentSensors({ db, roles: await rolesToTell(db) });
  }
);

// A new notification for someone (only ever written here, on the server): tell their phone. Each phone they turned alerts on
// for gets a short alert (see services/pushService.js for what is and is not shown).
exports.pushOnNotification = onDocumentCreated({ document: "users/{uid}/notifications/{nid}", region: "europe-west2" }, async (event) => {
  const snapshot = event.data;
  if (!snapshot) return;
  try {
    const { getMessaging } = require("firebase-admin/messaging");
    await sendPushForNotification({ db, messaging: getMessaging(), uid: event.params.uid, notificationId: event.params.nid, notification: snapshot.data() });
  } catch (error) {
    // an alert that could not be sent must never stop the notification itself
    console.error("pushOnNotification failed", error?.message);
  }
});

// A member of staff sent a problem or an idea through the Orb: tell the System Admin (see services/issueReportNotify.js).
exports.notifyIssueReport = onDocumentCreated({ document: "issue_reports/{reportId}", region: "europe-west2" }, async (event) => {
  const snapshot = event.data;
  if (!snapshot) return;
  try {
    await notifyIssueReport({ db, FieldValue, reportId: event.params.reportId, report: snapshot.data() });
  } catch (error) {
    // the report itself is already saved: a notice that could not be sent must not lose it
    console.error("notifyIssueReport failed", error?.message);
  }
});

// An administrator sends a test alert to one person's phone(s) to check alerts are working for them.
exports.sendTestAlert = onCall({ region: "europe-west2", timeoutSeconds: 20 }, async (request) => {
  await assertAdmin(request);
  const caller = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  try {
    return await sendTestAlert({ db, FieldValue, uid: request.data?.uid, callerName: caller.displayName || caller.email || "" });
  } catch (error) {
    throw new HttpsError("failed-precondition", error?.message || "Could not send the test alert.");
  }
});

// A spoken question turned into words (see services/speechService.js). Signed-in people only, and limited per person and per day.
exports.transcribeSpeech = onCall({ region: "europe-west2", timeoutSeconds: 30, memory: "512MiB" }, async (request) => {
  assertSignedIn(request);
  const checked = speechService.checkRecording(request.data?.audio);
  if (!checked.ok) throw new HttpsError("invalid-argument", checked.error);
  await countRequest({ db, uid: request.auth.uid, now: new Date(), prefix: "stt_", hourlyLimit: speechService.HOURLY_LIMIT, dailyLimit: speechService.DAILY_LIMIT });
  try {
    const { SpeechClient } = require("@google-cloud/speech");
    // the EU endpoint, so the audio is processed within the EU
    const client = new SpeechClient({ apiEndpoint: "eu-speech.googleapis.com" });
    return await speechService.transcribe({ client, base64: request.data.audio, phrases: request.data?.phrases });
  } catch (error) {
    console.error("transcribeSpeech failed", String(error?.message || "").slice(0, 200));
    throw new HttpsError("unavailable", "The microphone couldn't be turned into words just now. Type your question instead.");
  }
});

// Every morning: tell people whose training has just come within 60 days of running out, or has run out (once for each date), and
// on Mondays send the people who look after staff training a count. See services/trainingReminderService.js.
// Every change to a timesheet is written to timesheet_audit, which no browser can write to (see timesheetAuditService.js).
exports.auditTimesheets = onDocumentWritten({ document: "timesheets/{timesheetId}", region: "europe-west2" }, async (event) => {
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const entry = buildAuditEntry(before, after, { id: event.params.timesheetId });
  if (entry) {
    await db.collection("timesheet_audit").add({ ...entry, at: FieldValue.serverTimestamp() });
    // a person is told at once, with the reason, when their timesheet is declined or returned
    const notice = statusNotice(entry, after);
    if (notice) await deliverNotices(db, FieldValue, [notice]);
  }
  // the payroll team may not read the staff register, so the person's teams, job title and line manager's name are copied onto the
  // timesheet here (the copy is not a change anyone needs audited, and a second pass finds nothing left to copy)
  if (after?.staffId) {
    const patch = await timesheetDetails(after);
    if (patch) await event.data.after.ref.update(patch);
  }
});

// What to copy onto one timesheet from the staff register (null when it is already there)
async function timesheetDetails(sheet) {
  const person = await db.collection("timesheet_staff").doc(sheet.staffId).get();
  if (!person.exists) return null;
  const staffById = new Map([[sheet.staffId, person.data()]]);
  const managerId = person.data().managerId;
  if (managerId) { const manager = await db.collection("timesheet_staff").doc(managerId).get(); if (manager.exists) staffById.set(managerId, manager.data()); }
  return enrichment(sheet, staffById);
}

// A payroll query is a thread of messages nobody can change. Each one is written to the timesheet's audit trail, and the other side is told.
exports.auditTimesheetQueries = onDocumentCreated({ document: "timesheet_query_messages/{messageId}", region: "europe-west2" }, async (event) => {
  const message = event.data?.data();
  if (!message?.queryId) return;
  const queryDoc = await db.collection("timesheet_queries").doc(message.queryId).get();
  if (!queryDoc.exists) return;
  const query = queryDoc.data();
  const sheetDoc = await db.collection("timesheets").doc(query.timesheetId).get();
  const entry = queryAuditEntry(message, query, sheetDoc.exists ? sheetDoc.data() : null, { id: message.queryId });
  if (entry) await db.collection("timesheet_audit").add({ ...entry, at: FieldValue.serverTimestamp() });
  await deliverNotices(db, FieldValue, queryNotices(message, query, event.params.messageId));
});

// Every morning: reminders to staff who have not sent their timesheet (5 and 2 days before, the day, then daily when overdue), the line
// managers' sign-off counts, overdue lists for whoever manages timesheets, and the payroll team's count. See timesheetReminderService.js.
exports.scheduledTimesheetReminders = onSchedule({ region: "europe-west2", schedule: "every day 08:00", timeZone: "Europe/London", timeoutSeconds: 180 }, async () => {
  const users = await db.collection("users").get();
  const capabilitiesByRole = new Map();
  const managerUids = [];
  const payrollUids = [];
  for (const user of users.docs) {
    const data = user.data() || {};
    if (data.active === false || !data.role) continue;
    if (!capabilitiesByRole.has(data.role)) capabilitiesByRole.set(data.role, await getEffectiveCapabilities(db, data.role));
    const capabilities = applyExceptions(capabilitiesByRole.get(data.role), data);
    // named in the role itself: a System Admin's "everything" does not make them the payroll team
    if (Array.isArray(capabilities) && capabilities.includes("timesheets.manage")) managerUids.push(user.id);
    if (Array.isArray(capabilities) && capabilities.includes("timesheets.payroll")) payrollUids.push(user.id);
  }
  await runTimesheetReminders({ db, FieldValue, managerUids, payrollUids });
  // timesheets made before their teams and line manager's name were copied onto them
  const [staffSnap, sheetsSnap] = await Promise.all([db.collection("timesheet_staff").get(), db.collection("timesheets").get()]);
  const staffById = new Map(staffSnap.docs.map((d) => [d.id, d.data()]));
  for (const sheet of sheetsSnap.docs) {
    const patch = enrichment({ id: sheet.id, ...sheet.data() }, staffById);
    if (patch) await sheet.ref.update(patch);
  }
});

exports.scheduledTrainingReminders = onSchedule({ region: "europe-west2", schedule: "every day 07:40", timeZone: "Europe/London", timeoutSeconds: 180 }, async () => {
  const users = await db.collection("users").get();
  const capabilitiesByRole = new Map();
  const managers = [];
  for (const user of users.docs) {
    const data = user.data() || {};
    if (data.active === false || !data.role) continue;
    if (!capabilitiesByRole.has(data.role)) capabilitiesByRole.set(data.role, await getEffectiveCapabilities(db, data.role));
    const capabilities = applyExceptions(capabilitiesByRole.get(data.role), data);
    if (hasCapability(capabilities, "training.manage")) managers.push({ uid: user.id, scope: "all" });
    else if (hasCapability(capabilities, "training.manageClinical")) managers.push({ uid: user.id, scope: "clinical" });
  }
  await runTrainingReminders({ db, FieldValue, managers });
});

// Fire, water and other tagged checks: the caretaker is told each weekday morning what is due; the practice manager on
// Mondays what has gone red (see services/complianceReminderService.js).
exports.scheduledComplianceReminders = onSchedule({ region: "europe-west2", schedule: "every day 07:50", timeZone: "Europe/London", timeoutSeconds: 120 }, async () => {
  const uidsFor = async (role) => (await db.collection("users").where("role", "==", role).get()).docs.filter((d) => d.data()?.active !== false).map((d) => d.id);
  const [caretakers, managers] = await Promise.all([uidsFor(complianceReminders.CARETAKER_ROLE), uidsFor(complianceReminders.MANAGER_ROLE)]);
  const told = await complianceReminders.runComplianceReminders({ db, FieldValue, caretakers, managers });
  console.log("Compliance reminders", told);
});

exports.scheduledConnectSimulatorSync = onSchedule(
  {
    region: "europe-west2",
    schedule: "every 15 minutes",
    timeZone: "Europe/London",
  },
  async () => {
    await syncProvider("simulator", {});
  }
);
